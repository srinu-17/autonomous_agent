import { env } from "../../config/env.js";
import { getDb, type Db } from "../../db/connection.js";
import { NotFoundError, errorMessage } from "../../lib/errors.js";
import { newId } from "../../lib/ids.js";
import { logger } from "../../lib/logger.js";
import type { AgentSchedule, Post, Topic } from "../../types/index.js";
import { getAgentById } from "../agent/agent.repository.js";
import {
  contentService,
  type ContentService,
} from "../content/content.service.js";
import { getPostRecord } from "../content/post.repository.js";
import {
  discoveryService,
  type DiscoveryService,
} from "../discovery/discovery.service.js";
import {
  editorialService,
  type EditorialService,
} from "../editorial/editorial.service.js";
import {
  memoryService,
  PUBLISHED_MEMORY_PREFIX,
  type MemoryService,
} from "../memory/memory.service.js";
import {
  publishingService,
  type PublishingService,
} from "../publishing/publishing.service.js";
import {
  getTopicById,
  listTopicsByAgent,
  setTopicStatus,
} from "../topic/topic.repository.js";
import {
  claimRun,
  clearStaleRuns,
  getSchedule,
  listAllSchedules,
  listDueSchedules,
  releaseRun,
  updateScheduleResult,
  upsertSchedule,
} from "./agentSchedule.repository.js";

/** What one autonomous cycle did for an agent (also written to memory as an audit note). */
export interface CycleReport {
  agentId: string;
  jobId: string;
  startedAt: string;
  durationMs: number;
  /** True when the cycle was skipped because another run was in flight. */
  skipped: boolean;
  discovery: {
    candidates: number;
    persisted: number;
    failedSources: number;
  } | null;
  editorial: {
    evaluated: number;
    selected: number;
    rejected: number;
  } | null;
  generated: number;
  published: number;
  /** Topics whose generation/publish failed — recorded, never fatal. */
  failed: number;
  /** Pipeline-level error, when the whole cycle aborted. */
  error: string | null;
}

/** Optional service overrides (tests inject fakes; production uses singletons). */
export interface SchedulerDeps {
  discovery?: DiscoveryService;
  editorial?: EditorialService;
  content?: ContentService;
  publishing?: PublishingService;
  memory?: MemoryService;
}

/**
 * Autonomous agent loop. Each agent gets a persistent `agent_schedules` row
 * (interval + next_run_at); a polling loop claims due agents and runs the full
 * cycle — 1. discover live topics, 2. editorial judgment, 3. generate content
 * for selected topics, 4. publish valid posts, 5. record failures without
 * stopping. Runs for different agents are independent; a running agent is
 * never re-entered (in-memory set + atomic DB claim), and process errors are
 * contained per cycle so the loop survives them.
 */
export class SchedulerService {
  private readonly log = logger.child("scheduler");
  private readonly defaultIntervalMs = env.AGENT_CYCLE_INTERVAL_MS;
  private readonly discovery: DiscoveryService;
  private readonly editorial: EditorialService;
  private readonly content: ContentService;
  private readonly publishing: PublishingService;
  private readonly memory: MemoryService;
  /** Agents with a cycle in flight in THIS process. */
  private readonly running = new Set<string>();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: Db = getDb(),
    deps: SchedulerDeps = {},
  ) {
    this.discovery = deps.discovery ?? discoveryService;
    this.editorial = deps.editorial ?? editorialService;
    this.content = deps.content ?? contentService;
    this.publishing = deps.publishing ?? publishingService;
    this.memory = deps.memory ?? memoryService;
  }

  /**
   * Register an agent for autonomous cycles. Used right after /init so the
   * agent starts working without any further human request: next_run_at is
   * set to now, making the first cycle due on the next poll.
   */
  scheduleAgent(
    agentId: string,
    intervalMs: number = this.defaultIntervalMs,
  ): AgentSchedule {
    const agent = getAgentById(this.db, agentId);
    if (!agent) {
      throw new NotFoundError(`Agent not found: ${agentId}`);
    }
    return upsertSchedule(this.db, {
      agentId,
      intervalMs,
      nextRunAt: new Date().toISOString(),
    });
  }

  /** Start the polling loop (idempotent). Clears stale in-flight markers from a previous process first. */
  start(tickMs: number = env.AGENT_SCHEDULER_TICK_MS): this {
    if (this.timer) return this;
    // Single-process recovery: any marker left behind by a crashed run is stale.
    clearStaleRuns(this.db, new Date().toISOString());
    this.timer = setInterval(() => {
      void this.tick().catch((error) => {
        this.log.error("scheduler tick failed", { error: errorMessage(error) });
      });
    }, tickMs);
    this.timer.unref?.();
    this.log.info("autonomous scheduler started", { tickMs });
    return this;
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      this.log.info("autonomous scheduler stopped");
    }
  }

  /**
   * Run one poll: claim every due agent and execute its cycle. Waits for all
   * launched cycles so callers/tests can observe the outcome deterministically.
   */
  async tick(nowIso: string = new Date().toISOString()): Promise<CycleReport[]> {
    const due = listDueSchedules(this.db, nowIso);
    if (due.length === 0) return [];
    this.log.info("scheduler tick: due agent cycles", {
      agents: due.map((s) => s.agentId),
    });
    const settled = await Promise.allSettled(
      due.map((schedule) => this.runCycleForAgent(schedule.agentId, { now: nowIso })),
    );
    const reports: CycleReport[] = [];
    for (const result of settled) {
      if (result.status === "fulfilled") {
        reports.push(result.value);
      } else {
        // runCycleForAgent never rejects by design; this is a safety net.
        this.log.error("agent cycle threw unexpectedly", {
          error: errorMessage(result.reason),
        });
      }
    }
    return reports;
  }

  getSchedule(agentId: string): AgentSchedule | null {
    return getSchedule(this.db, agentId);
  }

  listSchedules(): AgentSchedule[] {
    return listAllSchedules(this.db);
  }

  /**
   * Run one full cycle for an agent. Never rejects: every failure path is
   * recorded and the agent is rescheduled, so the loop keeps going.
   */
  async runCycleForAgent(
    agentId: string,
    options: { now?: string } = {},
  ): Promise<CycleReport> {
    if (this.running.has(agentId)) {
      return this.skippedReport(agentId, options.now);
    }
    this.running.add(agentId);

    const startedAt = options.now ?? new Date().toISOString();
    const jobId = newId("job");

    // DB-level overlap guard (works across processes) with stale-run recovery.
    // A refused claim means another run (this or another process) owns the
    // agent right now — skip without recording anything.
    if (!this.claim(agentId, jobId, startedAt)) {
      this.running.delete(agentId);
      return this.skippedReport(agentId, startedAt);
    }

    const report: CycleReport = {
      agentId,
      jobId,
      startedAt,
      durationMs: 0,
      skipped: false,
      discovery: null,
      editorial: null,
      generated: 0,
      published: 0,
      failed: 0,
      error: null,
    };

    try {
      // 1. Discover live topics.
      const discovery = await this.discovery.discover(agentId);
      report.discovery = {
        candidates: discovery.candidates.length,
        persisted: discovery.persisted.length,
        failedSources: discovery.sources.filter((source) => !source.ok).length,
      };

      // 2. Editorial judgment — selects worthy topics, audits rejections in memory.
      const editorial = this.editorial.evaluateAgent(agentId, { now: startedAt });
      report.editorial = {
        evaluated: editorial.counts.evaluated,
        selected: editorial.counts.publish,
        rejected: editorial.counts.reject,
      };

      // 3 + 4. Generate + publish every selected topic. A failure on one topic
      // is recorded and the agent moves on — it never stops the cycle.
      const selected = listTopicsByAgent(this.db, agentId).filter(
        (topic) => topic.status === "selected",
      );
      for (const topic of selected) {
        try {
          this.log.info("GENERATION_STARTED", { agentId, jobId, topicId: topic.id, title: topic.title });
          const post = await this.content.generate(agentId, topic.id);
          try {
            this.publishing.publish(post.id);
          } catch (pubErr) {
            setTopicStatus(this.db, topic.id, "selected");
            throw pubErr;
          }
          report.generated += 1;
          report.published += 1;
          this.log.info("PUBLISH_SUCCEEDED", { agentId, jobId, topicId: topic.id, postId: post.id, title: topic.title });
          // Remember what was published so later cycles can avoid repeating it.
          this.recordPublished(agentId, topic, post);
        } catch (error) {
          report.failed += 1;
          this.recordFailure(agentId, jobId, topic.id, topic.title, error);
        }
      }
    } catch (error) {
      // Pipeline-level failure (discovery/editorial/db): record and reschedule.
      report.error = errorMessage(error);
      this.log.error("agent cycle aborted", { agentId, jobId, error: report.error });
    } finally {
      report.durationMs = Date.now() - Date.parse(startedAt);
      // Release the in-flight marker unconditionally FIRST, so a failing
      // bookkeeping step can never leave the agent stuck as "running".
      this.running.delete(agentId);
      try {
        releaseRun(this.db, agentId);
      } catch (error) {
        this.log.error("failed to release run marker", {
          agentId,
          jobId,
          error: errorMessage(error),
        });
      }
      try {
        this.finish(
          agentId,
          startedAt,
          report.error === null ? "completed" : "failed",
          report.error,
        );
      } catch (error) {
        this.log.error("failed to update schedule after cycle", {
          agentId,
          jobId,
          error: errorMessage(error),
        });
      }
    }

    // 5. Audit note in agent memory — the persistent record of every cycle.
    this.recordCycle(agentId, jobId, report);
    return report;
  }

  /** Advance the schedule (the in-flight marker is released by the caller). */
  private finish(
    agentId: string,
    startedAt: string,
    lastStatus: "completed" | "failed",
    lastError: string | null,
  ): void {
    const schedule = getSchedule(this.db, agentId);
    if (!schedule) return;
    const nextRunAt = new Date(Date.parse(startedAt) + schedule.intervalMs).toISOString();
    updateScheduleResult(this.db, agentId, {
      nextRunAt,
      lastRunAt: startedAt,
      lastStatus,
      lastError,
    });
  }

  /**
   * Claim the right to run a cycle. Atomic conditional UPDATE — a second
   * process (or an overlapping run) gets 0 changes and is refused. A marker
   * left by a crashed/hung process is reclaimed once it is clearly stale.
   */
  private claim(agentId: string, jobId: string, now: string): boolean {
    if (claimRun(this.db, agentId, jobId, now).changes === 1) return true;
    const schedule = getSchedule(this.db, agentId);
    if (schedule?.runningSince) {
      const staleMs = Math.max(60_000, schedule.intervalMs * 2);
      const ageMs = Date.now() - Date.parse(schedule.runningSince);
      if (ageMs > staleMs) {
        releaseRun(this.db, agentId);
        return claimRun(this.db, agentId, jobId, now).changes === 1;
      }
    }
    return false;
  }

  private skippedReport(agentId: string, now?: string): CycleReport {
    return {
      agentId,
      jobId: "",
      startedAt: now ?? new Date().toISOString(),
      durationMs: 0,
      skipped: true,
      discovery: null,
      editorial: null,
      generated: 0,
      published: 0,
      failed: 0,
      error: null,
    };
  }

  /**
   * Remember a published post as a durable per-agent fact. Editorial reads
   * these records (key `published:topic:{topicId}`, metadata.title) when
   * judging novelty, so meaningfully similar topics are rejected in later
   * cycles instead of being published again.
   */
  private recordPublished(agentId: string, topic: Topic, post: Post): void {
    try {
      // The post was just published; record the real published_at when
      // available (the contract Post only carries created_at).
      const record = getPostRecord(this.db, post.id);
      const publishedAt = record?.publishedAt ?? post.createdAt;
      this.memory.add({
        agentId,
        kind: "fact",
        key: `${PUBLISHED_MEMORY_PREFIX}${topic.id}`,
        content: JSON.stringify({
          topicId: topic.id,
          title: topic.title,
          postId: post.id,
          publishedAt,
          sources: post.sources,
        }),
        metadata: {
          postId: post.id,
          title: topic.title,
          publishedAt,
        },
      });
    } catch (err) {
      this.log.error("failed to record published post in memory", {
        error: errorMessage(err),
      });
    }
  }

  /** Persist a per-topic failure as a memory note so the agent keeps a trail. */
  private recordFailure(
    agentId: string,
    jobId: string,
    topicId: string,
    title: string,
    error: unknown,
  ): void {
    const message = errorMessage(error);
    this.log.warn("topic generation/publish failed; continuing", {
      agentId,
      jobId,
      topicId,
      title,
      error: message,
    });
    try {
      this.memory.add({
        agentId,
        kind: "note",
        key: `scheduler:error:${jobId}:${topicId}`,
        content: message,
        metadata: { jobId, topicId, title, stage: "generate/publish" },
      });
    } catch (err) {
      this.log.error("failed to record cycle failure in memory", {
        error: errorMessage(err),
      });
    }
  }

  /** Write the full cycle report to agent memory as an audit event. */
  private recordCycle(agentId: string, jobId: string, report: CycleReport): void {
    try {
      this.memory.add({
        agentId,
        kind: "event",
        key: `scheduler:cycle:${jobId}`,
        content: JSON.stringify(report),
        metadata: {
          jobId,
          status: report.error ? "failed" : "completed",
          published: report.published,
          failed: report.failed,
        },
      });
    } catch (err) {
      this.log.error("failed to record cycle audit note", {
        error: errorMessage(err),
      });
    }
  }
}

export const schedulerService = new SchedulerService();
