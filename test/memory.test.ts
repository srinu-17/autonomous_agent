/**
 * Agent memory tests: per-agent isolation, persistence across a database
 * restart (reopen), and secret redaction at the write boundary. Uses explicit
 * better-sqlite3 connections (including a temp file for the reopen test) so
 * the app's DB singleton is never touched.
 *
 * Env is set before importing app modules so the DB singleton, if ever
 * touched, uses ":memory:" instead of the on-disk default.
 */
process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "error";
process.env.DATABASE_PATH = ":memory:";

import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";

const { migrate } = await import("../src/db/schema.js");
const { MemoryService } = await import(
  "../src/modules/memory/memory.service.js",
);
const { getMemory, listMemoriesByAgent } = await import(
  "../src/modules/memory/memory.repository.js",
);

const tempDirs: string[] = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function openMemoryService(secret = ""): {
  db: Database.Database;
  memory: InstanceType<typeof MemoryService>;
} {
  const db = new Database(":memory:");
  migrate(db);
  db.pragma("foreign_keys = ON");
  return { db, memory: new MemoryService(db, secret) };
}

function insertAgent(db: Database.Database, agentId: string): void {
  db.prepare("INSERT INTO agents (id) VALUES (?)").run(agentId);
}

// --- Isolation + upsert ------------------------------------------------------

test("memory is upserted per agent and never leaks between agents", () => {
  const { db, memory } = openMemoryService();
  insertAgent(db, "agt_mem_a");
  insertAgent(db, "agt_mem_b");

  memory.add({
    agentId: "agt_mem_a",
    kind: "fact",
    key: "pref",
    content: "A-only",
  });
  assert.equal(memory.get("agt_mem_a", "pref")?.content, "A-only");
  assert.equal(memory.get("agt_mem_b", "pref"), null, "memory must be isolated per agent");

  // Upsert updates the same (agent_id, key) row instead of duplicating it.
  memory.add({ agentId: "agt_mem_a", kind: "fact", key: "pref", content: "A-updated" });
  assert.equal(listMemoriesByAgent(db, "agt_mem_a").length, 1);
  assert.equal(memory.get("agt_mem_a", "pref")?.content, "A-updated");
});

// --- Persistence across restart ---------------------------------------------

test("memory persists across a database restart", () => {
  const dir = mkdtempSync(join(tmpdir(), "aac-memory-"));
  tempDirs.push(dir);
  const file = join(dir, "memory.db");

  // First "process": write a published-topic record, then close.
  const first = new Database(file);
  migrate(first);
  first.pragma("foreign_keys = ON");
  insertAgent(first, "agt_restart");
  new MemoryService(first).add({
    agentId: "agt_restart",
    kind: "fact",
    key: "published:topic:top_1",
    content: JSON.stringify({
      topicId: "top_1",
      title: "A remembered post",
      postId: "pst_1",
    }),
    metadata: { title: "A remembered post" },
  });
  first.close();

  // Simulate a process restart: a brand-new connection to the same file.
  const second = new Database(file);
  migrate(second);
  second.pragma("foreign_keys = ON");
  const mem = getMemory(second, "agt_restart", "published:topic:top_1");
  assert.ok(mem, "memory must survive a process restart");
  assert.equal(mem?.content, JSON.stringify({
    topicId: "top_1",
    title: "A remembered post",
    postId: "pst_1",
  }));
  assert.equal(mem?.metadata.title, "A remembered post");
  second.close();
});

// --- Secret redaction --------------------------------------------------------

test("memory scrubs configured secrets from notes and metadata", () => {
  const { db, memory } = openMemoryService("sk-fake-topsecret");
  insertAgent(db, "agt_secret");

  memory.add({
    agentId: "agt_secret",
    kind: "note",
    key: "scheduler:error:job1:top1",
    content: "generation failed with sk-fake-topsecret in the message",
    metadata: { title: "sk-fake-topsecret", count: 3 },
  });

  const mem = memory.get("agt_secret", "scheduler:error:job1:top1");
  assert.ok(mem);
  assert.equal(mem?.content, "generation failed with [REDACTED] in the message");
  assert.equal(mem?.metadata.title, "[REDACTED]", "string metadata values are scrubbed too");
  assert.equal(mem?.metadata.count, 3, "non-string metadata is untouched");
  assert.ok(
    !JSON.stringify(mem).includes("sk-fake-topsecret"),
    "no stored trace of the secret",
  );
});
