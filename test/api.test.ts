/**
 * API contract tests for the hackathon endpoints. Runs against the real app
 * (Express + SQLite) on an ephemeral port, with an in-memory database.
 *
 * Env must be set BEFORE importing the app so the DB singleton uses
 * ":memory:" instead of the on-disk default.
 */
process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "error";
process.env.DATABASE_PATH = ":memory:";

import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import Database from "better-sqlite3";

const { createApp } = await import("../src/app.js");
const { closeDb, getDb } = await import("../src/db/connection.js");
const { migrate } = await import("../src/db/schema.js");
const { contentService } = await import("../src/modules/content/content.service.js");
const { memoryService } = await import("../src/modules/memory/memory.service.js");
const { createTopic } = await import("../src/modules/topic/topic.repository.js");
const { setPostStatus } = await import("../src/modules/content/post.repository.js");

migrate(getDb());

const server = createApp().listen(0);
await once(server, "listening");
const address = server.address() as AddressInfo;
const baseUrl = `http://127.0.0.1:${address.port}`;

after(async () => {
  const closed = once(server, "close");
  server.close();
  await closed;
  closeDb();
});

function api(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${baseUrl}${path}`, init);
}

function postJson(body: unknown): Promise<Response> {
  return api("/api/agent/init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** POST /api/agent/init with the exact contract shape; returns the agentId. */
async function initAgent(
  name = "Nova the Space Writer",
  domain = "space exploration",
): Promise<string> {
  const res = await postJson({ persona: { name, domain } });
  assert.equal(res.status, 201);
  const body = (await res.json()) as { agentId?: unknown };
  assert.equal(typeof body.agentId, "string");
  return body.agentId as string;
}

test("POST /api/agent/init returns ONLY { agentId } for a valid persona", async () => {
  const res = await postJson({ persona: { name: "Nova", domain: "space" } });
  assert.equal(res.status, 201);
  const body = (await res.json()) as Record<string, unknown>;
  assert.deepEqual(Object.keys(body), ["agentId"]);
  assert.match(body.agentId as string, /^agt_/);
});

test("POST /api/agent/init rejects a missing persona object", async () => {
  const res = await postJson({});
  assert.equal(res.status, 400);
  const body = (await res.json()) as { error: { code: string } };
  assert.equal(body.error.code, "VALIDATION_ERROR");
});

test("POST /api/agent/init rejects the old flat persona shape", async () => {
  const res = await postJson({ personaName: "Nova", domain: "space" });
  assert.equal(res.status, 400);
});

test("POST /api/agent/init rejects a persona without name", async () => {
  const res = await postJson({ persona: { domain: "space" } });
  assert.equal(res.status, 400);
});

test("POST /api/agent/init rejects a persona without domain", async () => {
  const res = await postJson({ persona: { name: "Nova" } });
  assert.equal(res.status, 400);
});

test("POST /api/agent/init rejects whitespace-only name/domain", async () => {
  const res = await postJson({ persona: { name: "   ", domain: " \t " } });
  assert.equal(res.status, 400);
});

test("GET /api/agent/feed returns ONLY { posts: [] } for an agent with no posts", async () => {
  const agentId = await initAgent();
  const res = await api(`/api/agent/feed?agentId=${agentId}`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, unknown>;
  assert.deepEqual(Object.keys(body), ["posts"]);
  assert.deepEqual(body.posts, []);
});

test("GET /api/agent/feed returns contract-shaped posts, newest first", async () => {
  const agentId = await initAgent();

  const older = contentService.recordDraft({
    agentId,
    title: "Older post",
    body: "older text",
    rationale: "older rationale",
    sources: ["https://example.com/older"],
  });
  const newer = contentService.recordDraft({
    agentId,
    title: "Newer post",
    body: "newer text",
    rationale: "newer rationale",
    sources: ["https://example.com/newer", "https://example.com/ref"],
  });

  // Pin distinct timestamps so ordering is deterministic regardless of insert speed.
  const db = getDb();
  db.prepare("UPDATE posts SET created_at = ? WHERE id = ?").run(
    "2026-08-08T00:00:00.000Z",
    older.id,
  );
  db.prepare("UPDATE posts SET created_at = ? WHERE id = ?").run(
    "2026-08-08T01:00:00.000Z",
    newer.id,
  );

  const res = await api(`/api/agent/feed?agentId=${agentId}`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    posts: Array<Record<string, unknown>>;
  };
  assert.deepEqual(Object.keys(body), ["posts"]);
  assert.equal(body.posts.length, 2);

  // Newest first: the 01:00 post must come before the 00:00 post.
  assert.equal(body.posts[0]?.id, newer.id);
  assert.equal(body.posts[1]?.id, older.id);

  // Each post exposes exactly the five contract fields, nothing else.
  for (const post of body.posts) {
    assert.deepEqual(Object.keys(post).sort(), [
      "createdAt",
      "id",
      "rationale",
      "sources",
      "text",
    ]);
  }
  assert.equal(body.posts[0]?.text, "newer text");
  assert.equal(body.posts[0]?.rationale, "newer rationale");
  assert.deepEqual(body.posts[0]?.sources, [
    "https://example.com/newer",
    "https://example.com/ref",
  ]);
  assert.equal(typeof body.posts[0]?.createdAt, "string");
});

test("GET /api/agent/feed never triggers the autonomous pipeline", async () => {
  const agentId = await initAgent();
  const db = getDb();
  const countTopics = () =>
    (
      db
        .prepare("SELECT COUNT(*) AS c FROM topics WHERE agent_id = ?")
        .get(agentId) as { c: number }
    ).c;
  const countPosts = () =>
    (
      db
        .prepare("SELECT COUNT(*) AS c FROM posts WHERE agent_id = ?")
        .get(agentId) as { c: number }
    ).c;

  // Init registers an autonomous schedule, but nothing has run yet.
  const sched = db
    .prepare("SELECT run_count FROM agent_schedules WHERE agent_id = ?")
    .get(agentId) as { run_count: number } | undefined;
  assert.ok(sched, "init must register the agent for autonomous cycles");
  assert.equal(sched.run_count, 0);
  assert.equal(countTopics(), 0);

  // Reading the feed must NOT discover, generate, or publish anything.
  const res = await api(`/api/agent/feed?agentId=${agentId}`);
  assert.equal(res.status, 200);
  assert.equal(countTopics(), 0, "feed reads must not run topic discovery");
  assert.equal(countPosts(), 0, "feed reads must not generate or publish");
  const after = db
    .prepare("SELECT run_count FROM agent_schedules WHERE agent_id = ?")
    .get(agentId) as { run_count: number } | undefined;
  assert.equal(after?.run_count, 0, "feed reads must not run a cycle");
});

test("GET /api/agent/feed returns 404 for an unknown agent", async () => {
  const res = await api("/api/agent/feed?agentId=agt_doesnotexist");
  assert.equal(res.status, 404);
  const body = (await res.json()) as { error: { code: string } };
  assert.equal(body.error.code, "NOT_FOUND");
});

// --- GET /api/agent/dashboard (Prompt 11, read-only) -------------------------

test("GET /api/agent/dashboard returns the full read-only dashboard shape for a fresh agent", async () => {
  const agentId = await initAgent("Nova the AI Curator", "machine learning and AI");
  const res = await api(`/api/agent/dashboard?agentId=${agentId}`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, unknown>;

  // Top-level shape.
  assert.deepEqual(
    Object.keys(body).sort(),
    ["agent", "generatedAt", "memory", "posts", "schedule", "topics"],
  );

  // Identity: persona comes from /init, dynamically.
  const agent = body.agent as { agentId: string; persona: { name: string; domain: string } };
  assert.equal(agent.agentId, agentId);
  assert.equal(agent.persona.name, "Nova the AI Curator");
  assert.equal(agent.persona.domain, "machine learning and AI");

  // Schedule exists (init registers it), pending first cycle.
  const schedule = body.schedule as {
    runCount: number;
    running: boolean;
    lastStatus: string | null;
    intervalMs: number | null;
  };
  assert.equal(schedule.runCount, 0);
  assert.equal(schedule.running, false);
  assert.equal(schedule.lastStatus, null);
  assert.ok((schedule.intervalMs ?? 0) > 0);

  // Empty real state: zeros, empty arrays, no fake numbers.
  const topics = body.topics as Record<string, unknown>;
  assert.equal(topics.total, 0);
  assert.equal(topics.discovered, 0);
  assert.equal(topics.discovered24h, 0);
  assert.equal(topics.selected, 0);
  assert.equal(topics.used24h, 0);
  assert.equal(topics.rejected24h, 0);
  assert.ok(Array.isArray(topics.byDay) && topics.byDay.length === 7);

  const posts = body.posts as { published: number; drafts: number; latest: unknown[] };
  assert.equal(posts.published, 0);
  assert.equal(posts.drafts, 0);
  assert.deepEqual(posts.latest, []);

  const memory = body.memory as Record<string, number>;
  assert.equal(memory.total, 0);
  assert.equal(memory.publishedTopics, 0);
  assert.equal(memory.rejections, 0);
  assert.equal(memory.errors, 0);
  assert.equal(memory.cycles, 0);
  assert.equal(typeof body.generatedAt, "string");
});

test("GET /api/agent/dashboard reflects real published posts, topics, and memory", async () => {
  const agentId = await initAgent();
  const db = getDb();

  // Publish a real post through the existing pipeline services.
  const draft = contentService.recordDraft({
    agentId,
    title: "Shipped post",
    body: "Real body text",
    rationale: "Real rationale",
    sources: ["https://example.com/source"],
  });
  setPostStatus(db, draft.id, "published", "2026-08-08T02:00:00.000Z");  contentService.recordDraft({
    agentId,
    title: "Draft post",
    body: "Not published yet",
    rationale: null,
    sources: [],
  });

  // Real topics + real memory records (published fact, rejection, error, cycle).
  createTopic(db, {
    id: "top_dash_1",
    agentId,
    title: "New machine learning model released",
    description: null,
    source: "discovery",
    status: "discovered",
  });
  createTopic(db, {
    id: "top_dash_2",
    agentId,
    title: "Second topic",
    description: null,
    source: "discovery",
    status: "selected",
  });
  createTopic(db, {
    id: "top_dash_3",
    agentId,
    title: "Third topic",
    description: null,
    source: "discovery",
    status: "used",
  });
  memoryService.add({
    agentId,
    kind: "fact",
    key: "published:topic:top_dash_1",
    content: "{}",
    metadata: { title: "New machine learning model released" },
  });
  memoryService.add({
    agentId,
    kind: "note",
    key: "editorial:reject:top_dash_rej",
    content: "{}",
    metadata: { decision: "reject" },
  });
  memoryService.add({
    agentId,
    kind: "note",
    key: "scheduler:error:job1:top1",
    content: "boom",
  });
  memoryService.add({
    agentId,
    kind: "event",
    key: "scheduler:cycle:job1",
    content: "{}",
  });

  const res = await api(`/api/agent/dashboard?agentId=${agentId}`);
  const body = (await res.json()) as {
    topics: {
      total: number;
      discovered: number;
      selected: number;
      rejected24h: number;
    };
    posts: { published: number; drafts: number; latest: Array<{ text: string }> };
    memory: Record<string, number>;
  };

  assert.equal(body.topics.total, 3);
  assert.equal(body.topics.discovered, 1);
  assert.equal(body.topics.selected, 1);
  assert.equal(body.topics.rejected24h, 1);
  assert.equal(body.posts.published, 1);
  assert.equal(body.posts.drafts, 1);
  assert.equal(body.posts.latest.length, 1);
  assert.equal(body.posts.latest[0]?.text, "Real body text");
  assert.equal(body.memory.total, 4);
  assert.equal(body.memory.publishedTopics, 1);
  assert.equal(body.memory.rejections, 1);
  assert.equal(body.memory.errors, 1);
  assert.equal(body.memory.cycles, 1);
  // The draft must never appear in the published list.
  assert.ok(!body.posts.latest.some((p) => p.text === "Not published yet"));
});

test("GET /api/agent/dashboard never triggers the autonomous pipeline", async () => {
  const agentId = await initAgent();
  const db = getDb();
  const countTopics = () =>
    (db.prepare("SELECT COUNT(*) AS c FROM topics WHERE agent_id = ?").get(agentId) as { c: number }).c;
  const countPosts = () =>
    (db.prepare("SELECT COUNT(*) AS c FROM posts WHERE agent_id = ?").get(agentId) as { c: number }).c;
  const runCount = () =>
    (db.prepare("SELECT run_count FROM agent_schedules WHERE agent_id = ?").get(agentId) as { run_count: number }).run_count;

  assert.equal(countTopics(), 0);
  assert.equal(countPosts(), 0);
  assert.equal(runCount(), 0);

  const res = await api(`/api/agent/dashboard?agentId=${agentId}`);
  assert.equal(res.status, 200);
  assert.equal(countTopics(), 0, "dashboard reads must not discover topics");
  assert.equal(countPosts(), 0, "dashboard reads must not generate or publish");
  assert.equal(runCount(), 0, "dashboard reads must not run a cycle");
});

test("GET /api/agent/dashboard validates the agentId and 404s unknown agents", async () => {
  const missing = await api("/api/agent/dashboard");
  assert.equal(missing.status, 400);
  const body = (await missing.json()) as { error: { code: string } };
  assert.equal(body.error.code, "VALIDATION_ERROR");

  const unknown = await api("/api/agent/dashboard?agentId=agt_doesnotexist");
  assert.equal(unknown.status, 404);
  const unknownBody = (await unknown.json()) as { error: { code: string } };
  assert.equal(unknownBody.error.code, "NOT_FOUND");
});

test("migrate() adds rationale/sources columns to a legacy posts table", () => {
  const dir = mkdtempSync(join(tmpdir(), "aac-migrate-"));
  const dbPath = join(dir, "legacy.db");
  try {
    // Simulate a database created before Prompt 4 (no rationale/sources).
    const legacy = new Database(dbPath);
    legacy.exec(`
      CREATE TABLE posts (
        id            TEXT PRIMARY KEY,
        agent_id      TEXT NOT NULL,
        topic_id      TEXT,
        title         TEXT NOT NULL,
        body          TEXT NOT NULL,
        status        TEXT NOT NULL DEFAULT 'draft',
        scheduled_for TEXT,
        published_at  TEXT,
        created_at    TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
    legacy.close();

    const db = new Database(dbPath);
    migrate(db);
    const cols = (db.prepare("PRAGMA table_info(posts)").all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    assert.ok(cols.includes("rationale"));
    assert.ok(cols.includes("sources"));
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
