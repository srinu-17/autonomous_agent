import { getDb, type Db } from "../../db/connection.js";
import { errorMessage } from "../../lib/errors.js";
import { newId } from "../../lib/ids.js";
import { logger } from "../../lib/logger.js";
import type { Topic } from "../../types/index.js";
import { createTopic, listTopicsByAgent } from "../topic/topic.repository.js";
import { buildDefaultAdapters } from "./adapters/index.js";
import { dedupeCandidates, normalizeCandidate, normalizeTitle } from "./normalize.js";
import type {
  DiscoveryReport,
  DiscoverySourceResult,
  SourceAdapter,
  TopicCandidate,
} from "./types.js";

interface AdapterRun {
  source: DiscoverySourceResult;
  candidates: TopicCandidate[];
}

/**
 * Live topic discovery. Orchestrates the source adapters, normalizes and
 * deduplicates their output, and persists fresh topics (source='discovery').
 *
 * Deliberately isolated from editorial, content, memory, publishing and the
 * scheduler: this module only talks to external sources and the topics table.
 * Adapter failures are contained per-source and reported, never fatal.
 */
export class DiscoveryService {
  private readonly log = logger.child("discovery");

  constructor(
    private readonly adapters: SourceAdapter[] = buildDefaultAdapters(),
    private readonly db: Db = getDb(),
  ) {}

  /** Run every adapter, normalize + dedupe, and persist new topics. */
  async discover(agentId: string): Promise<DiscoveryReport> {
    const startedAt = new Date().toISOString();
    const runStarted = Date.now();

    const runs = await Promise.all(this.adapters.map((adapter) => this.runAdapter(adapter)));

    const sources = runs.map((run) => run.source);
    const normalized = runs.flatMap((run) => run.candidates).map(normalizeCandidate);
    const deduped = dedupeCandidates(normalized);

    // Never re-persist a title this agent already has on file.
    const knownTitles = new Set(
      listTopicsByAgent(this.db, agentId).map((topic) => normalizeTitle(topic.title)),
    );
    const fresh = deduped.filter((candidate) => !knownTitles.has(normalizeTitle(candidate.title)));
    const skippedDuplicates = normalized.length - fresh.length;

    const persisted = this.persist(agentId, fresh);

    this.log.info("discovery run finished", {
      agentId,
      okSources: sources.filter((s) => s.ok).length,
      failedSources: sources.filter((s) => !s.ok).length,
      candidates: deduped.length,
      skippedDuplicates,
      persisted: persisted.length,
    });

    return {
      agentId,
      startedAt,
      durationMs: Date.now() - runStarted,
      candidates: deduped,
      skippedDuplicates,
      persisted,
      sources,
    };
  }

  private async runAdapter(adapter: SourceAdapter): Promise<AdapterRun> {
    const adapterStarted = Date.now();
    let candidates: TopicCandidate[] = [];
    let error: string | null = null;
    try {
      candidates = await adapter.fetchCandidates();
    } catch (err) {
      error = errorMessage(err);
      this.log.warn(`source adapter failed: ${adapter.id}`, { error });
    }
    return {
      source: {
        adapterId: adapter.id,
        adapterName: adapter.name,
        ok: error === null,
        error,
        candidateCount: candidates.length,
        durationMs: Date.now() - adapterStarted,
      },
      candidates,
    };
  }

  private persist(agentId: string, candidates: TopicCandidate[]): Topic[] {
    return candidates.map((candidate) =>
      createTopic(this.db, {
        id: newId("top"),
        agentId,
        title: candidate.title,
        description: candidate.summary,
        source: "discovery",
        status: "discovered",
        // Preserve the source URL so generated posts can cite it.
        sourceUrl: candidate.url,
      }),
    );
  }
}

export const discoveryService = new DiscoveryService();
