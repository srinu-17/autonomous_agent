import { getDb, type Db } from "../../db/connection.js";
import { NotFoundError } from "../../lib/errors.js";
import type { Topic } from "../../types/index.js";
import { logger } from "../../lib/logger.js";
import { listRecentPostTitles } from "../content/post.repository.js";
import {
  memoryService,
  PUBLISHED_MEMORY_PREFIX,
  type MemoryService,
} from "../memory/memory.service.js";
import { getPersonaByAgentId } from "../persona/persona.repository.js";
import { listTopicsByAgent, setTopicStatus } from "../topic/topic.repository.js";
import {
  compositeScore,
  priorityFor,
  scoreFreshness,
  scoreNovelty,
  scoreRelevance,
  scoreSignificance,
  scoreUsefulness,
} from "./scoring.js";
import {
  NOVELTY_GATE,
  PUBLISH_SCORE_THRESHOLD,
  REJECTION_MEMORY_PREFIX,
  RELEVANCE_GATE,
  type EditorialCriteria,
  type EditorialDecision,
  type EditorialVerdict,
} from "./types.js";

/** Inputs a single topic is judged against. */
export interface EvaluateTopicContext {
  /** Persona's content domain, e.g. "space exploration". */
  domain: string;
  /** Titles of the agent's recent posts, newest first (novelty check). */
  recentTitles?: readonly string[];
  /** Evaluation timestamp (ISO). Pass it for fully deterministic runs. */
  now?: string;
}

export interface EvaluateAgentOptions {
  /** Evaluation timestamp (ISO) for deterministic runs. */
  now?: string;
  /** How many recent post titles to consider for novelty. */
  recentTitlesLimit?: number;
}

/** Result of judging every discovered topic of an agent. */
export interface AgentEditorialReport {
  agentId: string;
  evaluatedAt: string;
  verdicts: EditorialVerdict[];
  counts: { evaluated: number; publish: number; reject: number };
}

/**
 * Editorial judgment. For each discovered topic it computes a deterministic,
 * explainable publish/reject decision from five criteria (relevance,
 * freshness, significance, usefulness, novelty). Publishing verdicts mark the
 * topic 'selected' for content generation; rejections are recorded in agent
 * memory for audit. This module never creates posts, so rejected topics can
 * never enter the published feed, and it stays independent of discovery,
 * content generation, and publishing. Pass `now` to evaluateTopic/
 * evaluateAgent for fully deterministic, re-runnable decisions.
 */
export class EditorialService {
  constructor(
    private readonly db: Db = getDb(),
    private readonly memory: MemoryService = memoryService,
  ) {}

  /** Judge a single topic. Pure with respect to its inputs → deterministic. */
  evaluateTopic(topic: Topic, ctx: EvaluateTopicContext): EditorialVerdict {
    const now = ctx.now ?? new Date().toISOString();
    const recentTitles = ctx.recentTitles ?? [];

    const relevance = scoreRelevance(topic.title, topic.description, ctx.domain);
    const freshness = scoreFreshness(topic.createdAt, now);
    const significance = scoreSignificance(topic.title, topic.description);
    const usefulness = scoreUsefulness(topic.title, topic.description);
    const novelty = scoreNovelty(topic.title, recentTitles);

    const criteria: EditorialCriteria = {
      relevance: relevance.score,
      freshness: freshness.score,
      significance: significance.score,
      usefulness: usefulness.score,
      novelty: novelty.score,
    };
    const score = compositeScore(criteria);

    const reasons = [
      relevance.reason,
      freshness.reason,
      significance.reason,
      usefulness.reason,
      novelty.reason,
    ];
    const decision = this.decide(score, criteria, reasons);

    return {
      topicId: topic.id,
      title: topic.title,
      decision,
      score: round(score),
      // Priority only matters for topics that will be published.
      priority: decision === "reject" ? "low" : priorityFor(score),
      reasons,
      criteria: roundCriteria(criteria),
      evaluatedAt: now,
    };
  }

  /** Judge every discovered topic of an agent and persist the outcomes. */
  evaluateAgent(agentId: string, options: EvaluateAgentOptions = {}): AgentEditorialReport {
    const now = options.now ?? new Date().toISOString();
    const persona = getPersonaByAgentId(this.db, agentId);
    if (!persona) {
      throw new NotFoundError(`Persona not found for agent: ${agentId}`);
    }
    const topics = listTopicsByAgent(this.db, agentId).filter(
      (topic) => topic.status === "discovered",
    );
    // Novelty compares against everything the agent has already covered:
    // recent posts (DB) plus previous content remembered in memory (published
    // topics and earlier rejections), so continuity survives restarts.
    const recentTitles = listRecentPostTitles(
      this.db,
      agentId,
      options.recentTitlesLimit ?? 20,
    );
    const coveredTitles = this.collectCoveredTitles(agentId, recentTitles);

    const verdicts = topics.map((topic) => {
      const verdict = this.evaluateTopic(topic, { domain: persona.domain, recentTitles: coveredTitles, now });
      
      logger.info("EDITORIAL_DECISION", {
        agentId,
        topicId: topic.id,
        title: topic.title,
        domain: persona.domain,
        relevance: verdict.criteria.relevance,
        freshness: verdict.criteria.freshness,
        significance: verdict.criteria.significance,
        usefulness: verdict.criteria.usefulness,
        novelty: verdict.criteria.novelty,
        compositeScore: verdict.score,
        decision: verdict.decision,
        rejectionReason: verdict.decision === "reject" ? verdict.reasons[verdict.reasons.length - 1] : undefined,
      });

      if (verdict.decision === "publish") {
        // Handoff to content generation: the topic is now selected, not rejected.
        setTopicStatus(this.db, topic.id, "selected");
      } else {
        this.recordRejection(agentId, topic, verdict);
      }
      return verdict;
    });

    return {
      agentId,
      evaluatedAt: now,
      verdicts,
      counts: {
        evaluated: verdicts.length,
        publish: verdicts.filter((v) => v.decision === "publish").length,
        reject: verdicts.filter((v) => v.decision === "reject").length,
      },
    };
  }

  /** Deterministic gate + threshold decision with an appended reason. */
  private decide(
    score: number,
    criteria: EditorialCriteria,
    reasons: string[],
  ): EditorialDecision {
    if (criteria.relevance < RELEVANCE_GATE) {
      reasons.push(
        `Reject: relevance ${criteria.relevance.toFixed(2)} is below the gate of ${RELEVANCE_GATE} (off-domain)`,
      );
      return "reject";
    }
    if (criteria.novelty < NOVELTY_GATE) {
      reasons.push(
        `Reject: novelty ${criteria.novelty.toFixed(2)} is below the gate of ${NOVELTY_GATE} (repeats recent coverage)`,
      );
      return "reject";
    }
    if (score < PUBLISH_SCORE_THRESHOLD) {
      reasons.push(
        `Reject: composite score ${score.toFixed(2)} is below the threshold of ${PUBLISH_SCORE_THRESHOLD}`,
      );
      return "reject";
    }
    reasons.push(`Publish: composite score ${score.toFixed(2)} meets the threshold of ${PUBLISH_SCORE_THRESHOLD}`);
    return "publish";
  }

  /**
   * Titles the agent has already covered: recent posts (DB) plus previously
   * PUBLISHED topics remembered in memory (`published:topic:*`,
   * metadata.title). Rejection notes are deliberately NOT a decision input —
   * they exist for audit only — so evaluateAgent stays deterministic for a
   * given database state (published records are written after evaluation).
   * Deduplicated; order does not matter because novelty uses set similarity.
   */
  private collectCoveredTitles(
    agentId: string,
    recentTitles: readonly string[],
  ): string[] {
    const covered = new Set(recentTitles);
    for (const memory of this.memory.listByAgent(agentId)) {
      if (!memory.key.startsWith(PUBLISHED_MEMORY_PREFIX)) continue;
      const title = memory.metadata.title;
      if (typeof title === "string" && title.trim().length > 0) {
        covered.add(title);
      }
    }
    return [...covered];
  }

  /** Persist a rejection as an auditable note in the agent's memory. */
  private recordRejection(agentId: string, topic: Topic, verdict: EditorialVerdict): void {
    this.memory.add({
      agentId,
      kind: "note",
      key: `${REJECTION_MEMORY_PREFIX}${topic.id}`,
      content: JSON.stringify({
        topicId: topic.id,
        title: topic.title,
        decision: verdict.decision,
        score: verdict.score,
        priority: verdict.priority,
        criteria: verdict.criteria,
        reasons: verdict.reasons,
        evaluatedAt: verdict.evaluatedAt,
      }),
      metadata: { decision: "reject", score: verdict.score, topicTitle: topic.title },
    });
  }
}

function round(n: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}

function roundCriteria(criteria: EditorialCriteria): EditorialCriteria {
  return {
    relevance: round(criteria.relevance),
    freshness: round(criteria.freshness),
    significance: round(criteria.significance),
    usefulness: round(criteria.usefulness),
    novelty: round(criteria.novelty),
  };
}

export const editorialService = new EditorialService();
