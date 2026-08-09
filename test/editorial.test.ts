/**
 * Editorial judgment tests: strong/weak/irrelevant/repetitive topics plus
 * determinism, explainability, and the audit/feed guards. Runs against
 * in-memory SQLite; all timestamps are fixed so scores are reproducible.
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
const { EditorialService } = await import(
  "../src/modules/editorial/editorial.service.js",
);
const { MemoryService } = await import(
  "../src/modules/memory/memory.service.js",
);
const { listMemoriesByAgent } = await import(
  "../src/modules/memory/memory.repository.js",
);
const { listRecentPostTitles } = await import(
  "../src/modules/content/post.repository.js",
);
const { createTopic, listTopicsByAgent } = await import(
  "../src/modules/topic/topic.repository.js",
);
const { NOVELTY_GATE, PUBLISH_SCORE_THRESHOLD, RELEVANCE_GATE } = await import(
  "../src/modules/editorial/types.js",
);

const db = getDb();
migrate(db);

/** Fixed "now" so every decision is reproducible. */
const NOW = "2026-08-08T00:00:00.000Z";
const TWO_HOURS_AGO = "2026-08-07T22:00:00.000Z";
const TWENTY_DAYS_AGO = "2026-07-19T00:00:00.000Z";

const editorial = new EditorialService(db);

after(() => closeDb());

function insertAgent(agentId: string, domain: string): void {
  db.prepare("INSERT INTO agents (id) VALUES (?)").run(agentId);
  db.prepare(
    "INSERT INTO personas (id, agent_id, name, domain) VALUES (?, ?, ?, ?)",
  ).run(`prs_${agentId}`, agentId, "Test Persona", domain);
}

function insertDiscoveredTopic(
  agentId: string,
  overrides: Partial<Topic>,
): Topic {
  return createTopic(db, {
    id: `top_${overrides.id ?? Math.random().toString(36).slice(2, 8)}`,
    agentId,
    title: overrides.title ?? "Untitled topic",
    description: overrides.description ?? null,
    source: "discovery",
    status: "discovered",
  });
}

function topic(overrides: Partial<Topic>): Topic {
  return {
    id: "top_test",
    agentId: "agt_test",
    title: "Untitled topic",
    description: null,
    source: "discovery",
    status: "discovered",
    sourceUrl: null,
    createdAt: TWO_HOURS_AGO,
    ...overrides,
  };
}

const ML_DOMAIN = "machine learning and AI";
const SPACE_DOMAIN = "space exploration";

// --- Strong topic ------------------------------------------------------------

test("strong topic is published with a high score and high priority", () => {
  const verdict = editorial.evaluateTopic(
    topic({
      id: "top_strong",
      title:
        "New open source machine learning framework for AI agents ships with benchmarking tools",
      description: "A guide with code examples comparing the framework to existing tools.",
      createdAt: TWO_HOURS_AGO,
    }),
    { domain: ML_DOMAIN, now: NOW },
  );

  assert.equal(verdict.decision, "publish");
  assert.equal(verdict.priority, "high");
  assert.ok(verdict.score >= 0.75, `expected high score, got ${verdict.score}`);
  assert.ok(verdict.score <= 1);
  assert.equal(verdict.criteria.relevance, 1);
  assert.ok(verdict.criteria.novelty >= 0.9);
  // Explainability: one reason per criterion plus the final decision.
  assert.equal(verdict.reasons.length, 6);
  assert.match(verdict.reasons[0] ?? "", /^Relevance:/);
  assert.ok(verdict.reasons.some((r) => r.startsWith("Publish:")));
});

// --- Weak topic --------------------------------------------------------------

test("weak topic is rejected for falling below the score threshold", () => {
  const verdict = editorial.evaluateTopic(
    topic({
      id: "top_weak",
      title: "Space conference schedule updated",
      description: null,
      createdAt: TWENTY_DAYS_AGO,
    }),
    { domain: SPACE_DOMAIN, now: NOW },
  );

  assert.equal(verdict.decision, "reject");
  assert.ok(verdict.score < PUBLISH_SCORE_THRESHOLD);
  // Meets the relevance gate but is stale, low-signal, and not actionable.
  assert.equal(verdict.criteria.relevance, 0.5);
  assert.ok(verdict.criteria.freshness < 0.2);
  assert.ok(verdict.reasons.some((r) => r.startsWith("Reject:")));
});

// --- Irrelevant topic --------------------------------------------------------

test("irrelevant topic is rejected by the relevance gate even when strong", () => {
  const verdict = editorial.evaluateTopic(
    topic({
      id: "top_irrelevant",
      title:
        "New open source AI framework for agents released with benchmark results",
      description: "A guide to the new model.",
      createdAt: TWO_HOURS_AGO,
    }),
    { domain: SPACE_DOMAIN, now: NOW },
  );

  assert.equal(verdict.decision, "reject");
  assert.equal(verdict.criteria.relevance, 0);
  assert.ok(
    verdict.reasons.some(
      (r) => r.includes("gate") && r.includes(String(RELEVANCE_GATE)),
    ),
  );
});

// --- Relevance matching (Prompt 12: alias + compound-word matching) --------

test("an AI-domain topic written as ChatGPT/GPT is relevant via alias matching", () => {
  const verdict = editorial.evaluateTopic(
    topic({
      id: "top_alias",
      title:
        "Improving GPT-5.6 Sol in ChatGPT — and expanding access to GPT-5.6 Luna",
      description: "An OpenAI model release with broader availability.",
      createdAt: TWO_HOURS_AGO,
    }),
    { domain: "AI", now: NOW },
  );
  assert.equal(verdict.criteria.relevance, 1, "GPT/ChatGPT stories are on-domain for AI");
  assert.equal(verdict.decision, "publish");
});

test("ML domain matches abbreviation tokens and compound words", () => {
  // "ml" is an exact token; "learning" is found inside the compound "deeplearning".
  const verdict = editorial.evaluateTopic(
    topic({
      id: "top_compound",
      title:
        "Deeplearning framework ships with new ML benchmark results and step-by-step guide",
      description: null,
      createdAt: TWO_HOURS_AGO,
    }),
    { domain: "ML", now: NOW },
  );
  assert.equal(verdict.criteria.relevance, 1);
});

test("short domain terms never substring-match inside unrelated words", () => {
  // "ai" must not match "train", "chain", or "generation" — only whole
  // tokens (or curated aliases), so off-domain text stays off-domain.
  const verdict = editorial.evaluateTopic(
    topic({
      id: "top_shortterm",
      title: "Training the next generation of chain-of-thought reasoning",
      description: null,
      createdAt: TWO_HOURS_AGO,
    }),
    { domain: "AI", now: NOW },
  );
  assert.equal(verdict.criteria.relevance, 0);
});

// --- Repetitive topic --------------------------------------------------------

test("repetitive topic is rejected by the novelty gate", () => {
  const recent = ["New open source machine learning framework for AI agents"];
  const verdict = editorial.evaluateTopic(
    topic({
      id: "top_repeat",
      title:
        "New open source machine learning framework for AI agents — benchmark results",
      description: null,
      createdAt: TWO_HOURS_AGO,
    }),
    { domain: ML_DOMAIN, recentTitles: recent, now: NOW },
  );

  assert.equal(verdict.decision, "reject");
  assert.ok(verdict.criteria.novelty < NOVELTY_GATE, `novelty=${verdict.criteria.novelty}`);
  // It was rejected for repetition, not relevance.
  assert.equal(verdict.criteria.relevance, 1);
  assert.ok(
    verdict.reasons.some(
      (r) => r.includes("gate") && r.includes("repeats recent coverage"),
    ),
  );
});

// --- Determinism -------------------------------------------------------------

test("evaluateAgent is deterministic and repeatable", () => {
  const agentId = "agt_det";
  insertAgent(agentId, SPACE_DOMAIN);
  insertDiscoveredTopic(agentId, {
    id: "det_weak",
    title: "Space conference schedule updated",
    description: null,
  });

  const first = editorial.evaluateAgent(agentId, { now: NOW });
  const second = editorial.evaluateAgent(agentId, { now: NOW });

  assert.deepEqual(second, first);
  assert.deepEqual(first.counts, { evaluated: 1, publish: 0, reject: 1 });
});

// --- Audit + feed guard ------------------------------------------------------

test("evaluateAgent selects strong topics, audits rejections in memory, and never writes to the feed", () => {
  const agentId = "agt_audit";
  insertAgent(agentId, ML_DOMAIN);

  const strong = insertDiscoveredTopic(agentId, {
    id: "audit_strong",
    title:
      "New open source machine learning framework for AI agents ships with benchmarking tools",
    description: "A guide with code examples comparing the framework to existing tools.",
  });
  const weak = insertDiscoveredTopic(agentId, {
    id: "audit_weak",
    title: "Machine learning event schedule updated",
    description: null,
  });
  // Pin the weak topic to an old date so it rejects on score, not on domain.
  db.prepare("UPDATE topics SET created_at = ? WHERE id = ?").run(
    TWENTY_DAYS_AGO,
    weak.id,
  );

  const report = editorial.evaluateAgent(agentId, { now: NOW });

  assert.deepEqual(report.counts, { evaluated: 2, publish: 1, reject: 1 });

  const topics = listTopicsByAgent(db, agentId);
  const strongRow = topics.find((t) => t.id === strong.id);
  const weakRow = topics.find((t) => t.id === weak.id);
  assert.equal(strongRow?.status, "selected");
  assert.equal(weakRow?.status, "discovered"); // never promoted

  // Rejection is recorded in agent memory with the full explainable verdict.
  const memories = listMemoriesByAgent(db, agentId);
  assert.equal(memories.length, 1);
  const note = memories[0];
  assert.ok(note);
  assert.equal(note.kind, "note");
  assert.equal(note.key, `editorial:reject:${weak.id}`);
  const recorded = JSON.parse(note.content) as {
    decision: string;
    score: number;
    reasons: string[];
  };
  assert.equal(recorded.decision, "reject");
  assert.equal(typeof recorded.score, "number");
  assert.ok(Array.isArray(recorded.reasons) && recorded.reasons.length >= 6);

  // Guard: rejected topics never enter the published feed — no posts at all.
  assert.deepEqual(listRecentPostTitles(db, agentId), []);
  const postCount = db
    .prepare("SELECT COUNT(*) AS c FROM posts WHERE agent_id = ?")
    .get(agentId) as { c: number };
  assert.equal(postCount.c, 0);
});

// --- Edge case ----------------------------------------------------------------

test("evaluateAgent returns an empty report when there are no discovered topics", () => {
  const agentId = "agt_none";
  insertAgent(agentId, ML_DOMAIN);

  const report = editorial.evaluateAgent(agentId, { now: NOW });
  assert.deepEqual(report.counts, { evaluated: 0, publish: 0, reject: 0 });
  assert.deepEqual(report.verdicts, []);
});

// --- Memory-driven continuity (Prompt 10) -----------------------------------

test("novelty is deterministic for identical inputs", () => {
  const recent = [
    "New open source machine learning framework for AI agents ships with benchmarking tools",
  ];
  const candidate = topic({
    id: "top_detnov",
    title:
      "New open source machine learning framework for AI agents ships with benchmarking tools and sample code",
    description: "A guide with code examples.",
    createdAt: TWO_HOURS_AGO,
  });

  const first = editorial.evaluateTopic(candidate, {
    domain: ML_DOMAIN,
    recentTitles: recent,
    now: NOW,
  });
  const second = editorial.evaluateTopic(candidate, {
    domain: ML_DOMAIN,
    recentTitles: recent,
    now: NOW,
  });
  assert.deepEqual(second, first);
  assert.ok(first.criteria.novelty < NOVELTY_GATE);
  assert.equal(first.decision, "reject");
});

test("evaluateAgent rejects a topic the agent already covered per memory (published record)", () => {
  const agentId = "agt_memcov";
  insertAgent(agentId, ML_DOMAIN);
  // The agent previously published a post on this story — remembered in memory.
  const coveredTitle =
    "New open source machine learning framework for AI agents ships with benchmarking tools";
  new MemoryService(db).add({
    agentId,
    kind: "fact",
    key: "published:topic:top_old",
    content: JSON.stringify({
      topicId: "top_old",
      title: coveredTitle,
      postId: "pst_old",
    }),
    metadata: { title: coveredTitle },
  });
  const dup = insertDiscoveredTopic(agentId, {
    id: "memcov_dup",
    title:
      "New open source machine learning framework for AI agents ships with benchmarking tools and sample code",
    description: "A guide with code examples comparing the framework to existing tools.",
  });

  const report = editorial.evaluateAgent(agentId, { now: NOW });
  assert.deepEqual(report.counts, { evaluated: 1, publish: 0, reject: 1 });
  assert.equal(report.verdicts[0]?.decision, "reject");
  assert.ok(
    (report.verdicts[0]?.criteria.novelty ?? 1) < NOVELTY_GATE,
    "must be rejected for repeating previously covered content",
  );
  // The covered topic is never promoted to selected.
  const topics = listTopicsByAgent(db, agentId);
  assert.equal(topics.find((t) => t.id === dup.id)?.status, "discovered");
});

test("re-evaluating a weak topic rejects it again and the audit note updates in place", () => {
  const agentId = "agt_memrej";
  insertAgent(agentId, SPACE_DOMAIN);
  insertDiscoveredTopic(agentId, {
    id: "memrej_weak",
    title: "Space conference schedule updated",
    description: null,
  });

  const first = editorial.evaluateAgent(agentId, { now: NOW });
  const second = editorial.evaluateAgent(agentId, { now: NOW });
  // Same database state → identical decisions (rejection notes are audit-only
  // and never feed back into scoring).
  assert.deepEqual(second, first);
  assert.deepEqual(first.counts, { evaluated: 1, publish: 0, reject: 1 });
  // The rejection trail stays one upserted note per topic, latest verdict wins.
  const rejects = listMemoriesByAgent(db, agentId).filter((m) =>
    m.key.startsWith("editorial:reject:"),
  );
  assert.equal(rejects.length, 1);
  assert.equal(
    (JSON.parse(rejects[0]?.content ?? "{}") as { decision: string }).decision,
    "reject",
  );
});
