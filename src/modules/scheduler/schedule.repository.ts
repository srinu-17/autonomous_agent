/**
 * One-off `schedule_jobs` store (Prompt 1 scaffold). The autonomous loop does
 * NOT use these rows — it schedules recurring per-agent cycles through
 * `agentSchedule.repository.ts` (agent_schedules). This file is preserved for
 * future one-off job types (kind IN topic_discovery/content_generation/
 * publishing) and should not be deleted while schedule_jobs exists.
 */
import type { Db } from "../../db/connection.js";
import type { JobKind, JobStatus, ScheduleJob } from "../../types/index.js";

interface JobRow {
  id: string;
  agent_id: string;
  kind: JobKind;
  run_at: string;
  status: JobStatus;
  attempts: number;
  last_error: string | null;
  created_at: string;
}

function toJob(row: JobRow): ScheduleJob {
  return {
    id: row.id,
    agentId: row.agent_id,
    kind: row.kind,
    runAt: row.run_at,
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error,
    createdAt: row.created_at,
  };
}

const SELECT_COLUMNS =
  "id, agent_id, kind, run_at, status, attempts, last_error, created_at";

export interface CreateJobData {
  id: string;
  agentId: string;
  kind: JobKind;
  runAt: string;
}

export function createJob(db: Db, data: CreateJobData): ScheduleJob {
  const row = db
    .prepare(
      `INSERT INTO schedule_jobs (id, agent_id, kind, run_at)
       VALUES (@id, @agentId, @kind, @runAt)
       RETURNING ${SELECT_COLUMNS}`,
    )
    .get(data) as JobRow;
  return toJob(row);
}

/** Jobs that are scheduled and due by `nowIso`, oldest first. */
export function listDueJobs(db: Db, nowIso: string, limit = 100): ScheduleJob[] {
  const rows = db
    .prepare(
      `SELECT ${SELECT_COLUMNS}
       FROM schedule_jobs
       WHERE status = 'scheduled' AND run_at <= ?
       ORDER BY run_at ASC
       LIMIT ?`,
    )
    .all(nowIso, limit) as JobRow[];
  return rows.map(toJob);
}

/**
 * Transition a job's status. Attempts increments only when entering 'running'
 * so retries are countable. lastError is written when provided.
 */
export function setJobStatus(
  db: Db,
  id: string,
  status: JobStatus,
  lastError: string | null = null,
): void {
  db.prepare(
    `UPDATE schedule_jobs
     SET status = @status,
         last_error = @lastError,
         attempts = attempts + CASE WHEN @status = 'running' THEN 1 ELSE 0 END
     WHERE id = @id`,
  ).run({ id, status, lastError });
}
