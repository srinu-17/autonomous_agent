/**
 * Content generation tests: persona-aware prompt building, output parsing,
 * and the generate() flow (selected-topic gate, source preservation,
 * publishing-layer persistence, provider failure). In-memory SQLite and a
 * fake LLM provider — no network, no real API calls.
 *
 * Env must be set BEFORE importing modules so the DB singleton uses
 * ":memory:" instead of the on-disk default.
 */
process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "error";
process.env.DATABASE_PATH = ":memory:";

import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Topic } from "../src/types/index.js";

const { closeDb, getDb } = await import("../src/db/connection.js");
const { migrate } = await import("../src/db/schema.js");
const { ContentService } = await import("../src/modules/content/content.service.js");
const { parseGenerationOutput } = await import("../src/modules/content/parse.js");
const { buildGenerationPrompt } = await import("../src/modules/content/prompt.js");
const { listPostsByAgent } = await import(
  "../src/modules/content/post.repository.js",
);
const { createTopic, getTopicById } = await import(
  "../src/modules/topic/topic.repository.js",
);

const db = getDb();
migrate(db);

// Shared agent for the pure prompt/parse tests (topics require an agent row).
insertAgent("agt_1", "Nova the Space Writer", "space exploration", "curious and accessible");

after(() => closeDb());

const SOURCE_URL = "https://openai.com/news/some-model";

function insertAgent(agentId: string, name: string, domain: string, tone?: string): void {
  db.prepare("INSERT INTO agents (id) VALUES (?)").run(agentId);
  db.prepare(
    "INSERT INTO personas (id, agent_id, name, domain, description, tone) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(`prs_${agentId}`, agentId, name, domain, "Explains complex topics simply.", tone ?? null);
}

function insertTopic(agentId: string, overrides: Partial<Topic>): Topic {
  return createTopic(db, {
    id: overrides.id ?? `top_${Math.random().toString(36).slice(2, 8)}`,
    agentId,
    title: overrides.title ?? "OpenAI releases a new reasoning model",
    description: overrides.description ?? "A fresh model with improved benchmarks.",
    source: "discovery",
    status: overrides.status ?? "selected",
    sourceUrl: overrides.sourceUrl === undefined ? SOURCE_URL : overrides.sourceUrl,
  });
}

/**
 * Controllable provider that records every request (for persona-consistency
 * assertions) and can be told to fail.
 */
class FakeProvider {
  readonly name = "fake";
  readonly requests: Array<{ system: string; user: string }> = [];

  constructor(
    private readonly reply: string,
    private readonly failWith: Error | null = null,
  ) {}

  async complete(request: { system: string; user: string }): Promise<string> {
    this.requests.push(request);
    if (this.failWith) throw this.failWith;
    return this.reply;
  }
}

// --- Pure: persona-aware prompt ---------------------------------------------

test("buildGenerationPrompt injects the persona's name, domain, and voice", () => {
  const persona = {
    id: "prs_1",
    agentId: "agt_1",
    name: "Nova the Space Writer",
    domain: "space exploration",
    description: "Explains complex topics simply.",
    tone: "curious and accessible",
    createdAt: "2026-08-08T00:00:00.000Z",
  };
  const topic = insertTopic("agt_1", { id: "top_prompt", agentId: "agt_1" });

  const { system, user } = buildGenerationPrompt(persona, topic);

  assert.match(system, /Nova the Space Writer/);
  assert.match(system, /space exploration/);
  assert.match(system, /curious and accessible/);
  assert.match(system, /consistent voice/);
  assert.match(system, /Never invent/);
  assert.match(user, new RegExp(topic.title));
  assert.match(user, /Source: https:\/\/openai\.com\/news\/some-model/);
});

// --- Pure: output parsing ----------------------------------------------------

test("parseGenerationOutput extracts text and rationale from JSON", () => {
  const topic = insertTopic("agt_1", { id: "top_parse", agentId: "agt_1" });
  const out = parseGenerationOutput(
    '{"text": "Hello world.", "rationale": "Why."}',
    topic,
  );
  assert.equal(out.text, "Hello world.");
  assert.equal(out.rationale, "Why.");
});

test("parseGenerationOutput handles a ```json fenced block", () => {
  const topic = insertTopic("agt_1", { id: "top_parse2", agentId: "agt_1" });
  const out = parseGenerationOutput(
    '```json\n{"text": "Fenced.", "rationale": "R."}\n```',
    topic,
  );
  assert.equal(out.text, "Fenced.");
  assert.equal(out.rationale, "R.");
});

test("parseGenerationOutput falls back to plain text with a default rationale", () => {
  const topic = insertTopic("agt_1", { id: "top_parse3", agentId: "agt_1" });
  const out = parseGenerationOutput("Just a plain sentence.", topic);
  assert.equal(out.text, "Just a plain sentence.");
  assert.equal(out.rationale, `Generated from the selected topic: ${topic.title}`);
});

test("parseGenerationOutput throws on empty output", () => {
  const topic = insertTopic("agt_1", { id: "top_parse4", agentId: "agt_1" });
  assert.throws(() => parseGenerationOutput("   ", topic), /empty output/);
});

// --- generate() flow ---------------------------------------------------------

test("generate() returns text/rationale/sources and persists via publishing", async () => {
  const agentId = "agt_gen_1";
  insertAgent(agentId, "Nova the Space Writer", "space exploration", "curious and accessible");
  const topic = insertTopic(agentId, { id: "top_gen_1" });

  const provider = new FakeProvider(
    "{\"text\": \"OpenAI shipped a new reasoning model today.\", \"rationale\": \"Fresh AI release for Nova's audience.\"}",
  );
  const content = new ContentService(db, provider);
  const post = await content.generate(agentId, topic.id);

  // Required fields: text, rationale, sources (plus the post identity).
  assert.match(post.id, /^pst_/);
  assert.equal(post.text, "OpenAI shipped a new reasoning model today.");
  assert.equal(post.rationale, "Fresh AI release for Nova's audience.");
  assert.deepEqual(post.sources, [SOURCE_URL]);
  assert.equal(typeof post.createdAt, "string");

  // Persisted through the publishing layer as a draft linked to the topic.
  const posts = listPostsByAgent(db, agentId);
  assert.equal(posts.length, 1);
  const row = db
    .prepare("SELECT topic_id, title, status FROM posts WHERE id = ?")
    .get(post.id) as { topic_id: string | null; title: string; status: string };
  assert.equal(row.topic_id, topic.id);
  assert.equal(row.title, topic.title);
  assert.equal(row.status, "draft");

  // The topic is retired after generation so it can never be generated twice.
  assert.equal(getTopicById(db, topic.id)?.status, "used");
  await assert.rejects(content.generate(agentId, topic.id), /not selected/);
  assert.equal(listPostsByAgent(db, agentId).length, 1);

  // Persona consistency: the prompt the provider received carries the persona.
  assert.equal(provider.requests.length, 1);
  const sent = provider.requests[0];
  assert.ok(sent);
  assert.match(sent.system, /Nova the Space Writer/);
  assert.match(sent.system, /space exploration/);
  assert.match(sent.system, /curious and accessible/);
  assert.match(sent.user, /OpenAI releases a new reasoning model/);
  assert.match(sent.user, /Source: https:\/\/openai\.com\/news\/some-model/);
});

test("generate() preserves an absent source as an empty sources array", async () => {
  const agentId = "agt_gen_2";
  insertAgent(agentId, "Nova", "space");
  const topic = insertTopic(agentId, { id: "top_gen_2", sourceUrl: null });

  const provider = new FakeProvider('{"text": "No link.", "rationale": "R."}');
  const post = await new ContentService(db, provider).generate(agentId, topic.id);
  assert.equal(post.text, "No link.");
  assert.deepEqual(post.sources, []);
});

test("generate() accepts plain-text provider output as a fallback", async () => {
  const agentId = "agt_gen_3";
  insertAgent(agentId, "Nova", "space");
  const topic = insertTopic(agentId, { id: "top_gen_3" });

  const provider = new FakeProvider("Just a plain sentence without JSON.");
  const post = await new ContentService(db, provider).generate(agentId, topic.id);
  assert.equal(post.text, "Just a plain sentence without JSON.");
  assert.equal(post.rationale, `Generated from the selected topic: ${topic.title}`);
  assert.deepEqual(post.sources, [SOURCE_URL]);
});

test("generate() rejects topics not marked selected and writes nothing", async () => {
  const agentId = "agt_gen_4";
  insertAgent(agentId, "Nova", "space");
  const topic = insertTopic(agentId, { id: "top_gen_4", status: "discovered" });

  const provider = new FakeProvider('{"text": "x", "rationale": "y"}');
  const content = new ContentService(db, provider);
  await assert.rejects(content.generate(agentId, topic.id), /not selected/);
  assert.equal(listPostsByAgent(db, agentId).length, 0);
});

test("generate() rejects an unknown topic", async () => {
  const agentId = "agt_gen_5";
  insertAgent(agentId, "Nova", "space");
  const content = new ContentService(db, new FakeProvider('{"text": "x", "rationale": "y"}'));
  await assert.rejects(content.generate(agentId, "top_does_not_exist"), /not found/);
});

test("generate() surfaces provider failures and persists nothing", async () => {
  const agentId = "agt_gen_6";
  insertAgent(agentId, "Nova", "space");
  const topic = insertTopic(agentId, { id: "top_gen_6" });

  const provider = new FakeProvider("", new Error("LLM provider HTTP 500: boom"));
  const content = new ContentService(db, provider);
  await assert.rejects(content.generate(agentId, topic.id), /HTTP 500/);

  // No post persisted, and the topic is untouched (still selected).
  assert.equal(listPostsByAgent(db, agentId).length, 0);
  assert.equal(getTopicById(db, topic.id)?.status, "selected");
});

test("generate() reports a clear error when no LLM provider is configured", async () => {
  const agentId = "agt_gen_7";
  insertAgent(agentId, "Nova", "space");
  const topic = insertTopic(agentId, { id: "top_gen_7" });

  const content = new ContentService(db, null);
  await assert.rejects(content.generate(agentId, topic.id), /not configured/);
  assert.equal(listPostsByAgent(db, agentId).length, 0);
});
