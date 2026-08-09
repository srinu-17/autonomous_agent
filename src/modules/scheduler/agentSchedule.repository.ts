import type { Db } from "../../db/connection.js";
import type { AgentSchedule } from "../../types/index.js";

interface ScheduleRow {
  agent_id: string;
  interval_ms: number;
  next_run_at: string;
  last_run_at: string | null;
  last_status: "completed" | "failed" | null;
  last_error: string | null;
  run_count: number;
  running_job_id: string | null;
  running_since: string | null;
  created_at: string;
  updated_at: string;
}

function toSchedule(row: ScheduleRow): AgentSchedule {
  return {
    agentId: row.agent_id,
    intervalMs: row.interval_ms,
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at,
    lastStatus: row.last_status,
    lastError: row.last_error,
    runCount: row.run_count,
    runningJobId: row.running_job_id,
    runningSince: row.running_since,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SELECT_COLUMNS =
  "agent_id, interval_ms, next_run_at, last_run_at, last_status, last_error, run_count, running_job_id, running_since, created_at, updated_at";

export interface UpsertScheduleData {
  agentId: string;
  intervalMs: number;
  nextRunAt: string;
}

/** Create or reset an agent's cycle schedule (used at agent init). */
export function upsertSchedule(db: Db, data: UpsertScheduleData): AgentSchedule {
  const row = db
    .prepare(
      `INSERT INTO agent_schedules (agent_id, interval_ms, next_run_at)
       VALUES (@agentId, @intervalMs, @nextRunAt)
       ON CONFLICT (agent_id) DO UPDATE SET
         interval_ms = excluded.interval_ms,
         next_run_at = excluded.next_run_at,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       RETURNING ${SELECT_COLUMNS}`,
    )
    .get(data) as ScheduleRow;
  return toSchedule(row);
}

export function getSchedule(db: Db, agentId: string): AgentSchedule | null {
  const row = db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM agent_schedules WHERE agent_id = ?`)
    .get(agentId) as ScheduleRow | undefined;
  return row ? toSchedule(row) : null;
}

/** Schedules due right now (next_run_at <= now) for agents still active. */
export function listDueSchedules(db: Db, nowIso: string): AgentSchedule[] {
  const rows = db
    .prepare(
      `SELECT s.${SELECT_COLUMNS.replaceAll(", ", ", s.")}
       FROM agent_schedules s
       JOIN agents a ON a.id = s.agent_id
       WHERE s.next_run_at <= ? AND a.status = 'active'
       ORDER BY s.next_run_at ASC`,
    )
    .all(nowIso) as ScheduleRow[];
  return rows.map(toSchedule);
}

export function listAllSchedules(db: Db): AgentSchedule[] {
  const rows = db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM agent_schedules ORDER BY next_run_at ASC`)
    .all() as ScheduleRow[];
  return rows.map(toSchedule);
}

export interface UpdateScheduleResultData {
  nextRunAt: string;
  lastRunAt: string;
  lastStatus: "completed" | "failed";
  lastError: string | null;
}

/**
 * Record the outcome of a finished cycle and advance the next run. Returns
 * the updated schedule, or null when the row no longer exists.
 */
export function updateScheduleResult(
  db: Db,
  agentId: string,
  data: UpdateScheduleResultData,
): AgentSchedule | null {
  const row = db
    .prepare(
      `UPDATE agent_schedules
       SET next_run_at = @nextRunAt,
           last_run_at = @lastRunAt,
           last_status = @lastStatus,
           last_error = @lastError,
           run_count = run_count + 1,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE agent_id = @agentId
       RETURNING ${SELECT_COLUMNS}`,
    )
    .get({ agentId, ...data }) as ScheduleRow | undefined;
  return row ? toSchedule(row) : null;
}

/**
 * Atomically claim the right to run a cycle for an agent: only succeeds when
 * no other cycle is in flight for that agent (conditional UPDATE, so a second
 * process cannot claim it either). Returns the number of rows changed — 0
 * means the claim was refused.
 */
export function claimRun(
  db: Db,
  agentId: string,
  runningJobId: string,
  nowIso: string,
): { changes: number } {
  return db
    .prepare(
      `UPDATE agent_schedules
       SET running_job_id = @runningJobId,
           running_since = @nowIso,
           updated_at = @nowIso
       WHERE agent_id = @agentId AND running_job_id IS NULL`,
    )
    .run({ agentId, runningJobId, nowIso });
}

/** Clear an agent's in-flight marker (after the cycle finished or was reclaimed). */
export function releaseRun(db: Db, agentId: string): void {
  db.prepare(
    `UPDATE agent_schedules
     SET running_job_id = NULL,
         running_since = NULL,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE agent_id = ?`,
  ).run(agentId);
}

/** Reclaim in-flight markers older than `staleBefore` (process crashed mid-run). */
export function clearStaleRuns(db: Db, staleBeforeIso: string): number {
  return db
    .prepare(
      `UPDATE agent_schedules
       SET running_job_id = NULL,
           running_since = NULL,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE running_since IS NOT NULL AND running_since < ?`,
    )
    .run(staleBeforeIso).changes;
}
