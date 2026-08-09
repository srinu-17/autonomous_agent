import type { Db } from "./connection.js";

/**
 * Idempotent schema bootstrap. Run once at startup; CREATE TABLE IF NOT EXISTS
 * means existing databases are left untouched (no destructive migration yet).
 *
 * All timestamps default to ISO-8601 UTC with millisecond precision
 * (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) so they sort consistently and
 * match the ISO strings the services write via new Date().toISOString().
 */
export function migrate(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agents (
      id         TEXT PRIMARY KEY,
      status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','archived')),
      config     TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS personas (
      id          TEXT PRIMARY KEY,
      agent_id    TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      name        TEXT NOT NULL,
      domain      TEXT NOT NULL,
      description TEXT,
      tone        TEXT,
      created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      UNIQUE (agent_id)
    );

    CREATE TABLE IF NOT EXISTS topics (
      id          TEXT PRIMARY KEY,
      agent_id    TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      title       TEXT NOT NULL,
      description TEXT,
      source      TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','discovery','editorial')),
      status      TEXT NOT NULL DEFAULT 'discovered' CHECK (status IN ('discovered','selected','used')),
      created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS idx_topics_agent_status ON topics(agent_id, status);

    CREATE TABLE IF NOT EXISTS memories (
      id         TEXT PRIMARY KEY,
      agent_id   TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      kind       TEXT NOT NULL CHECK (kind IN ('fact','preference','note','event')),
      key        TEXT NOT NULL,
      content    TEXT NOT NULL,
      metadata   TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      UNIQUE (agent_id, key)
    );

    CREATE TABLE IF NOT EXISTS posts (
      id            TEXT PRIMARY KEY,
      agent_id      TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      topic_id      TEXT REFERENCES topics(id) ON DELETE SET NULL,
      title         TEXT NOT NULL,
      body          TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','scheduled','published','failed')),
      scheduled_for TEXT,
      published_at  TEXT,
      rationale     TEXT,
      sources       TEXT NOT NULL DEFAULT '[]',
      created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS idx_posts_agent_status ON posts(agent_id, status, created_at DESC);

    CREATE TABLE IF NOT EXISTS schedule_jobs (
      id         TEXT PRIMARY KEY,
      agent_id   TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      kind       TEXT NOT NULL CHECK (kind IN ('topic_discovery','content_generation','publishing')),
      run_at     TEXT NOT NULL,
      status     TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','running','completed','failed')),
      attempts   INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS idx_jobs_due ON schedule_jobs(status, run_at);

    -- Persistent per-agent autonomous cycle schedule. next_run_at drives the
    -- loop; running_job_id/running_since are the in-flight marker that
    -- prevents overlapping cycles for the same agent.
    CREATE TABLE IF NOT EXISTS agent_schedules (
      agent_id       TEXT PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
      interval_ms    INTEGER NOT NULL,
      next_run_at    TEXT NOT NULL,
      last_run_at    TEXT,
      last_status    TEXT CHECK (last_status IN ('completed','failed')),
      last_error     TEXT,
      run_count      INTEGER NOT NULL DEFAULT 0,
      running_job_id TEXT,
      running_since  TEXT,
      created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS idx_schedules_due ON agent_schedules(next_run_at);
  `);

  // Non-destructive migration for databases created before a column existed:
  // add the column when PRAGMA table_info shows it is missing.
  ensureColumn(db, "posts", "rationale", "rationale TEXT");
  ensureColumn(db, "posts", "sources", "sources TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, "topics", "source_url", "source_url TEXT");
}

/**
 * Add a column to an existing table when missing. `table`, `column` and `ddl`
 * are ALWAYS internal constants (never user input), so string interpolation
 * into the SQL is safe here.
 */
function ensureColumn(db: Db, table: string, column: string, ddl: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}
