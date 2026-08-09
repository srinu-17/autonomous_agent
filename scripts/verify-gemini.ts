/**
 * Live end-to-end verification of the Gemini configuration through the
 * existing OpenAI-compatible provider.
 *
 * Reads the EXISTING .env (LLM_PROVIDER, LLM_API_KEY, LLM_BASE_URL,
 * LLM_MODEL), pings the model, then runs one full persona-aware generation
 * for a selected topic and asserts the feed contract: text, rationale, and
 * the preserved source URL.
 *
 * SECURITY: the API key is only ever sent in the Authorization header — it is
 * never printed. Any error output is redacted as a safety net.
 *
 * Run: npm run verify:gemini
 */
process.env.DATABASE_PATH = ":memory:";
process.env.LOG_LEVEL = "error";

import assert from "node:assert/strict";

const { env } = await import("../src/config/env.js");
const { getDb, closeDb } = await import("../src/db/connection.js");
const { migrate } = await import("../src/db/schema.js");
const { createLlmProvider } = await import(
  "../src/modules/content/llm/registry.js",
);
const { ContentService } = await import(
  "../src/modules/content/content.service.js",
);
const { createTopic, getTopicById } = await import(
  "../src/modules/topic/topic.repository.js",
);
const { listPostsByAgent } = await import(
  "../src/modules/content/post.repository.js",
);

const SOURCE_URL = "https://blog.google/technology/ai/gemini/";
const FEED_KEYS = ["id", "createdAt", "text", "rationale", "sources"];

/** Safety net: scrub the key from anything we ever print. */
function redact(message: string): string {
  const key = env.LLM_API_KEY;
  return key ? message.split(key).join("[REDACTED]") : message;
}

function fail(message: string): never {
  console.error(`\n✗ ${redact(message)}`);
  process.exit(1);
}

async function main(): Promise<void> {
  console.log("Verifying Gemini through the OpenAI-compatible provider…");
  console.log(`  LLM_PROVIDER  : ${env.LLM_PROVIDER}`);
  console.log(`  LLM_BASE_URL  : ${env.LLM_BASE_URL}`);
  console.log(`  LLM_MODEL     : ${env.LLM_MODEL}`);
  console.log(`  LLM_API_KEY   : ${env.LLM_API_KEY ? `[set, ${env.LLM_API_KEY.length} chars — never printed]` : "[not set]"}`);

  const provider = createLlmProvider();
  if (!provider) {
    fail("LLM_PROVIDER=none — set LLM_PROVIDER=openai-compatible in .env");
  }
  if (!env.LLM_API_KEY.trim()) {
    fail("LLM_API_KEY is empty — add your Gemini API key to .env");
  }

  // [1/2] Provider ping — proves the key, base URL, and model work. This also
  // exercises the timeout + retry path against the real gateway.
  console.log("\n[1/2] Pinging the model…");
  const ping = await provider.complete({
    system: "You are a helpful assistant.",
    user: "Reply with exactly: OK",
  });
  console.log(`      Model replied: ${ping.trim().slice(0, 80)}`);

  // [2/2] Full persona-aware generation for a selected topic, end-to-end, on
  // an in-memory database (nothing touches the real data/ DB).
  console.log("\n[2/2] Generating a persona-aware post for a selected topic…");
  const db = getDb();
  migrate(db);

  const agentId = "agt_verify";
  db.prepare("INSERT INTO agents (id) VALUES (?)").run(agentId);
  db.prepare(
    "INSERT INTO personas (id, agent_id, name, domain, description, tone) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(
    "prs_verify",
    agentId,
    "Nova the AI Curator",
    "AI and machine learning",
    "Explains complex topics simply.",
    "clear and enthusiastic",
  );
  const topic = createTopic(db, {
    id: "top_verify",
    agentId,
    title: "Gemini: a new family of multimodal AI models",
    description:
      "Google DeepMind announces Gemini, a multimodal model family built for scale.",
    source: "discovery",
    status: "selected",
    sourceUrl: SOURCE_URL,
  });

  const content = new ContentService(db, provider);
  const post = await content.generate(agentId, topic.id);

  const rationale = post.rationale ?? "";

  // Feed contract: exactly the five required fields, all populated.
  assert.ok(post.id.startsWith("pst_"), "post id has wrong shape");
  assert.equal(typeof post.createdAt, "string", "createdAt missing");
  assert.ok(post.text.trim().length > 0, "post text is empty");
  assert.ok(rationale.trim().length > 0, "post rationale is empty");
  assert.deepEqual(post.sources, [SOURCE_URL], "source URL was not preserved");
  assert.deepEqual(
    Object.keys(post).sort(),
    [...FEED_KEYS].sort(),
    "feed response fields changed from the contract",
  );

  // Pipeline invariants: topic retired, post persisted as a draft via the
  // publishing layer, and only one post exists.
  assert.equal(getTopicById(db, topic.id)?.status, "used", "topic not retired after generation");
  const rows = listPostsByAgent(db, agentId);
  assert.equal(rows.length, 1, "expected exactly one persisted post");
  const stored = db
    .prepare("SELECT status, topic_id FROM posts WHERE id = ?")
    .get(post.id) as { status: string; topic_id: string };
  assert.equal(stored.status, "draft", "post should be a draft before publishing");
  assert.equal(stored.topic_id, topic.id, "post not linked to the topic");

  console.log(`      topic     : ${topic.title}`);
  console.log(`      text      : "${post.text.trim().slice(0, 200)}${post.text.trim().length > 200 ? "…" : ""}"`);
  console.log(`      rationale : ${rationale.trim().slice(0, 160)}`);
  console.log(`      sources   : ${JSON.stringify(post.sources)}`);
  console.log(`      feed keys : ${Object.keys(post).sort().join(", ")}`);

  closeDb();
  console.log("\n✓ Gemini verified end-to-end — source URL, rationale, and feed fields preserved.");
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  fail(`Verification failed: ${message}`);
});
