import { getDb, type Db } from "../../db/connection.js";
import { NotFoundError } from "../../lib/errors.js";
import type { Post } from "../../types/index.js";
import { getAgentById } from "../agent/agent.repository.js";
import { listPostsByAgent } from "../content/post.repository.js";
import { listMemoriesByAgent } from "../memory/memory.repository.js";
import { getPersonaByAgentId } from "../persona/persona.repository.js";
import { getSchedule } from "../scheduler/agentSchedule.repository.js";
import { listTopicsByAgent } from "../topic/topic.repository.js";

/** Recent-activity window for the "recent" topic/rejection counts (24h). */
const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;
/** How many latest published posts to include. */
const LATEST_POSTS_LIMIT = 10;
/** Days of activity history for the dashboard chart. */
const ACTIVITY_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Memory key namespaces used for the continuity indicators. */
const MEMORY_PREFIXES = {
  published: "published:topic:",
  rejections: "editorial:reject:",
  errors: "scheduler:error:",
  cycles: "scheduler:cycle:",
} as const;

export interface DashboardPersona {
  name: string;
  domain: string;
  description: string | null;
  tone: string | null;
}

export interface DashboardTopicCounts {
  total: number;
  /** Topics currently in the discovered queue (not yet judged/promoted). */
  discovered: number;
  /** All topics discovered in the last 24h (any status). */
  discovered24h: number;
  /** Topics currently selected for generation (the content queue). */
  selected: number;
  /** Topics generated in the last 24h (status 'used'). */
  used24h: number;
  /** Editorial rejections recorded in the last 24h. */
  rejected24h: number;
  /** Per-day discovered vs rejected counts for the last ACTIVITY_DAYS. */
  byDay: Array<{ date: string; discovered: number; rejected: number }>;
}

export interface DashboardMemory {
  total: number;
  /** Published topics remembered (continuity input for editorial novelty). */
  publishedTopics: number;
  /** Rejection verdicts audited. */
  rejections: number;
  /** Failures recorded. */
  errors: number;
  /** Cycle audit events logged. */
  cycles: number;
}

/**
 * Response of GET /api/agent/dashboard — a read-only aggregate of the agent's
 * real state (identity, autonomous schedule, topic activity, published posts,
 * memory/continuity). It never mutates anything and never triggers the
 * pipeline; unknown agents 404 exactly like /feed.
 */
export interface DashboardData {
  agent: {
    agentId: string;
    persona: DashboardPersona | null;
  };
  schedule: {
    intervalMs: number | null;
    nextRunAt: string | null;
    lastRunAt: string | null;
    lastStatus: "completed" | "failed" | null;
    lastError: string | null;
    runCount: number;
    /** True while a cycle is in flight for this agent. */
    running: boolean;
  };
  topics: DashboardTopicCounts;
  posts: {
    published: number;
    drafts: number;
    latest: Post[];
  };
  memory: DashboardMemory;
  generatedAt: string;
}

/**
 * Read-only dashboard aggregation. Queries only (agent/persona/schedule/
 * topics/posts/memories) — same data the rest of the app persists, so every
 * number is real and the UI never needs fake statistics.
 */
export class DashboardService {
  constructor(private readonly db: Db = getDb()) {}

  getDashboard(agentId: string): DashboardData {
    const agent = getAgentById(this.db, agentId);
    if (!agent) {
      throw new NotFoundError(`Agent not found: ${agentId}`);
    }

    const persona = getPersonaByAgentId(this.db, agentId);
    const schedule = getSchedule(this.db, agentId);
    const now = new Date().toISOString();
    const windowStart = new Date(Date.now() - RECENT_WINDOW_MS).toISOString();

    const topics = listTopicsByAgent(this.db, agentId);
    const memories = listMemoriesByAgent(this.db, agentId);

    return {
      agent: {
        agentId,
        persona: persona
          ? {
              name: persona.name,
              domain: persona.domain,
              description: persona.description,
              tone: persona.tone,
            }
          : null,
      },
      schedule: {
        intervalMs: schedule?.intervalMs ?? null,
        nextRunAt: schedule?.nextRunAt ?? null,
        lastRunAt: schedule?.lastRunAt ?? null,
        lastStatus: schedule?.lastStatus ?? null,
        lastError: schedule?.lastError ?? null,
        runCount: schedule?.runCount ?? 0,
        running: schedule?.runningSince != null,
      },
      topics: this.topicCounts(topics, memories, now, windowStart),
      posts: {
        published: this.countRows(
          "SELECT COUNT(*) AS c FROM posts WHERE agent_id = ? AND status = 'published'",
          [agentId],
        ),
        drafts: this.countRows(
          "SELECT COUNT(*) AS c FROM posts WHERE agent_id = ? AND status = 'draft'",
          [agentId],
        ),
        latest: listPostsByAgent(this.db, agentId, {
          status: "published",
          limit: LATEST_POSTS_LIMIT,
        }),
      },
      memory: this.memoryCounts(memories),
      generatedAt: now,
    };
  }

  private topicCounts(
    topics: ReturnType<typeof listTopicsByAgent>,
    memories: ReturnType<typeof listMemoriesByAgent>,
    now: string,
    windowStart: string,
  ): DashboardTopicCounts {
    const discovered = topics.filter((t) => t.status === "discovered");
    const used = topics.filter((t) => t.status === "used");
    const rejections = memories.filter((m) => m.key.startsWith(MEMORY_PREFIXES.rejections));

    const byDay: DashboardTopicCounts["byDay"] = [];
    for (let i = ACTIVITY_DAYS - 1; i >= 0; i -= 1) {
      const date = new Date(Date.parse(now) - i * DAY_MS).toISOString().slice(0, 10);
      byDay.push({
        date,
        discovered: topics.filter((t) => t.createdAt.slice(0, 10) === date).length,
        rejected: rejections.filter((m) => m.createdAt.slice(0, 10) === date).length,
      });
    }

    return {
      total: topics.length,
      discovered: discovered.length,
      discovered24h: topics.filter((t) => t.createdAt >= windowStart).length,
      selected: topics.filter((t) => t.status === "selected").length,
      used24h: used.filter((t) => t.createdAt >= windowStart).length,
      rejected24h: rejections.filter((m) => m.createdAt >= windowStart).length,
      byDay,
    };
  }

  private memoryCounts(
    memories: ReturnType<typeof listMemoriesByAgent>,
  ): DashboardMemory {
    const count = (prefix: (typeof MEMORY_PREFIXES)[keyof typeof MEMORY_PREFIXES]): number =>
      memories.filter((m) => m.key.startsWith(prefix)).length;
    return {
      total: memories.length,
      publishedTopics: count(MEMORY_PREFIXES.published),
      rejections: count(MEMORY_PREFIXES.rejections),
      errors: count(MEMORY_PREFIXES.errors),
      cycles: count(MEMORY_PREFIXES.cycles),
    };
  }

  private countRows(sql: string, params: unknown[]): number {
    return (this.db.prepare(sql).get(...params) as { c: number }).c;
  }
}

export const dashboardService = new DashboardService();
