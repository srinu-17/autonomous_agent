/**
 * Shared domain types. Each module re-exports / narrows these as needed.
 * All timestamps are stored as ISO-8601 UTC strings in SQLite.
 */

export type AgentStatus = "active" | "paused" | "archived";

export type PostStatus = "draft" | "scheduled" | "published" | "failed";

export type TopicStatus = "discovered" | "selected" | "used";

export type TopicSource = "manual" | "discovery" | "editorial";

export type MemoryKind = "fact" | "preference" | "note" | "event";

export type JobKind = "topic_discovery" | "content_generation" | "publishing";

export type JobStatus = "scheduled" | "running" | "completed" | "failed";

export interface Agent {
  id: string;
  status: AgentStatus;
  /** Free-form JSON config; persona lives in the personas table. */
  config: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface Persona {
  id: string;
  agentId: string;
  /** Persona name — always provided dynamically at agent init, never hardcoded. */
  name: string;
  /** Content domain the persona writes about — also dynamic. */
  domain: string;
  description: string | null;
  tone: string | null;
  createdAt: string;
}

export interface Topic {
  id: string;
  agentId: string;
  title: string;
  description: string | null;
  source: TopicSource;
  status: TopicStatus;
  /** Canonical source URL preserved from discovery (cited in generated posts). */
  sourceUrl: string | null;
  createdAt: string;
}

export interface Memory {
  id: string;
  agentId: string;
  kind: MemoryKind;
  key: string;
  content: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

/**
 * A feed post — the exact shape returned by GET /api/agent/feed (hackathon
 * contract). Only these five fields; nothing else leaks through the API.
 */
export interface Post {
  id: string;
  createdAt: string;
  /** Body text of the post. */
  text: string;
  /** Why this post was written (filled in by the editorial/content pipeline). */
  rationale: string | null;
  /** Source URLs/references backing the post. */
  sources: string[];
}

export interface ScheduleJob {
  id: string;
  agentId: string;
  kind: JobKind;
  runAt: string;
  status: JobStatus;
  attempts: number;
  lastError: string | null;
  createdAt: string;
}

/**
 * Persistent recurrence record for one agent's autonomous cycle. The
 * scheduler loop polls rows whose next_run_at is due, runs the cycle for that
 * agent, and advances next_run_at by interval_ms — surviving process
 * restarts. The running_job_id/running_since markers prevent overlapping
 * cycles for the same agent and are reclaimed when stale.
 */
export interface AgentSchedule {
  agentId: string;
  intervalMs: number;
  nextRunAt: string;
  lastRunAt: string | null;
  lastStatus: "completed" | "failed" | null;
  lastError: string | null;
  runCount: number;
  runningJobId: string | null;
  runningSince: string | null;
  createdAt: string;
  updatedAt: string;
}
