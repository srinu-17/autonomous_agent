import type { Topic } from "../../types/index.js";

/**
 * A normalized topic candidate surfaced by a live source adapter. This is the
 * single, uniform shape every adapter produces, so the rest of the pipeline
 * never has to know about RSS vs. JSON vs. Atom specifics.
 */
export interface TopicCandidate {
  /** Clean, human-readable title (dedupe key = normalized form). */
  title: string;
  /** Short plain-text summary, HTML stripped and truncated; null when absent. */
  summary: string | null;
  /** Canonical URL for the item; null when the source gave none. */
  url: string | null;
  /** Stable source identifier, e.g. "rss:openai" or "hn:123456". */
  sourceId: string;
  /** Human-readable source label, e.g. "OpenAI News". */
  sourceName: string;
  /** ISO-8601 UTC timestamp when the source provided one. */
  publishedAt: string | null;
}

/**
 * A single live source of candidate topics. Adapters are the boundary of the
 * discovery pipeline: each one knows how to talk to one external service and
 * is expected to fail loudly (throw) so the service can isolate the failure
 * without losing the other sources.
 */
export interface SourceAdapter {
  readonly id: string;
  readonly name: string;
  fetchCandidates(): Promise<TopicCandidate[]>;
}

/** Per-source outcome of a discovery run (failures included, never thrown). */
export interface DiscoverySourceResult {
  adapterId: string;
  adapterName: string;
  ok: boolean;
  error: string | null;
  candidateCount: number;
  durationMs: number;
}

/** Result of a full discovery run. */
export interface DiscoveryReport {
  agentId: string;
  startedAt: string;
  durationMs: number;
  /** Normalized + deduplicated candidates from this run (pre-persistence). */
  candidates: TopicCandidate[];
  /** Duplicates dropped: same-title repeats within the run or already stored. */
  skippedDuplicates: number;
  /** Topics persisted with source='discovery'. */
  persisted: Topic[];
  /** One entry per configured adapter, including failed ones. */
  sources: DiscoverySourceResult[];
}
