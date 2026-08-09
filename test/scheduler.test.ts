/**
 * Autonomous scheduler tests: scheduling, full pipeline cycles, repeated
 * cycles, failure recovery, overlap prevention, and multi-agent isolation.
 * Runs against in-memory SQLite with fake discovery adapters and a fake LLM
 * provider — no network access, no real API calls.
 *
 * Env must be set BEFORE importing modules so the DB singleton uses
 * ":memory:" instead of the on-disk default.
 */
process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "error";
process.env.DATABASE_PATH = ":memory:";

import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { TopicCandidate } from "../src/modules/discovery/types.js";

const { closeDb, getDb } = await import("../src/db/connection.js");
const { migrate } = await import("../src/db/schema.js");
const { SchedulerService } = await import(
  "../src/modules/scheduler/scheduler.service.js",
);
const { getSchedule, listAllSchedules } = await import(
  "../src/modules/scheduler/agentSchedule.repository.js",
);
const { DiscoveryService } = await import(
  "../src/modules/discovery/discovery.service.js",
);
const { EditorialService } = await import(
  "../src/modules/editorial/editorial.service.js",
);
const { ContentService } = await import(
  "../src/modules/content/content.service.js",
);
const { PublishingService } = await import(
  "../src/modules/publishing/publishing.service.js",
);
const { MemoryService } = await import(
  "../src/modules/memory/memory.service.js",
);
const { listPostsByAgent } = await import(
  "../src/modules/content/post.repository.js",
);
const { listTopicsByAgent } = await import(
  "../src/modules/topic/topic.repository.js",
);
const { listMemoriesByAgent } = await import(
  "../src/modules/memory/memory.repository.js",
);
const { agentService } = await import("../src/modules/agent/agent.service.js");

const db = getDb();
migrate(db);

const NOW = new Date().toISOString();
const INTERVAL_MS = 60_000;

after(() => closeDb());

/**
 * Distinct strong topics for the ML/AI domain. Each independently passes the
 * editorial engine (relevance 1, significance/usefulness markers), and they
 * are mutually novel — so later cycles are not rejected as repeats of
 * already-published posts.
 */
const TOPIC_POOL = [
  {
    title:
      "New open source machine learning framework for AI agents ships with benchmarking tools",
    summary: "A guide with code examples comparing the framework to existing tools.",
  },
  {
    title:
      "OpenAI announces a new machine learning model for AI assistants with benchmark results and a step-by-step guide",
    summary:
      "A hands-on guide with code examples and a comparison of the new model to prior releases.",
  },
  {
    title:
      "Hugging Face releases an open source dataset for machine learning and AI evaluation with code examples",
    summary: "A tutorial showing how to use the dataset with open source tooling and example code.",
  },
  {
    title:
      "DeepMind publishes a new study showing large machine learning models outperform on AI reasoning benchmarks",
    summary: "A walkthrough of the study's results with comparison tables and practical takeaways.",
  },
  {
    title:
      "A practical tutorial: how to build machine learning pipelines for AI applications with open source tools",
    summary: "A step-by-step guide with code examples for production pipelines.",
  },
];

/** A strong topic at index `id` of the pool (id is also the unique source ref). */
function strongCandidate(id: number): TopicCandidate {
  const topic = TOPIC_POOL[id % TOPIC_POOL.length];
  if (!topic) throw new Error("empty topic pool");
  return {
    title: topic.title,
    summary: topic.summary,
    url: `https://example.com/topic-${id}`,
    sourceId: `test:${id}`,
    sourceName: "Test Source",
    publishedAt: NOW,
  };
}

/** Controllable discovery adapter — counts calls and can delay or fail. */
class FakeAdapter {
  fetchCount = 0;
  readonly id = "fake";
  readonly name = "Fake Source";
  failWith: Error | null;
  constructor(
    private candidates: TopicCandidate[],
    private readonly delayMs = 0,
    failWith: Error | null = null,
  ) {
    this.failWith = failWith;
  }

  async fetchCandidates(): Promise<TopicCandidate[]> {
    this.fetchCount += 1;
    if (this.failWith) throw this.failWith;
    if (this.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    }
    return this.candidates;
  }

  setCandidates(candidates: TopicCandidate[]): void {
    this.candidates = candidates;
  }
}

const GOOD_REPLY = JSON.stringify({
  text: "A fresh open source framework for building AI agents shipped with benchmarks today.",
  rationale: "Fresh, relevant AI release for the persona's audience.",
});

/** Controllable LLM provider — succeeds unless told to fail a number of times. */
class FakeProvider {
  callCount = 0;
  readonly name = "fake";
  constructor(
    private readonly reply: string,
    private failRemaining = 0,
  ) {}

  async complete(): Promise<string> {
    this.callCount += 1;
    if (this.failRemaining > 0) {
      this.failRemaining -= 1;
      throw new Error("LLM provider HTTP 500: boom");
    }
    return this.reply;
  }
}

/**
 * Provider that fails only for one persona (its name appears in the system
 * prompt) and succeeds for everyone else — deterministic per-agent isolation
 * even when many agents share one scheduler poll.
 */
class SelectiveProvider {
  callCount = 0;
  readonly name = "selective";
  constructor(private readonly failingPersonaName: string) {}

  async complete(request: { system: string; user: string }): Promise<string> {
    this.callCount += 1;
    if (request.system.includes(this.failingPersonaName)) {
      throw new Error("LLM provider HTTP 500: boom");
    }
    return GOOD_REPLY;
  }
}

function insertAgent(agentId: string, domain: string): void {
  db.prepare("INSERT INTO agents (id) VALUES (?)").run(agentId);
  db.prepare(
    "INSERT INTO personas (id, agent_id, name, domain) VALUES (?, ?, ?, ?)",
  ).run(`prs_${agentId}`, agentId, `Persona ${agentId}`, domain);
}

type TestProvider = FakeProvider | SelectiveProvider;

interface Harness {
  scheduler: InstanceType<typeof SchedulerService>;
  publishing: InstanceType<typeof PublishingService>;
  provider: TestProvider;
  adapter: FakeAdapter;
  content: InstanceType<typeof ContentService>;
  discovery: InstanceType<typeof DiscoveryService>;
}

function buildHarness(options: {
  adapter?: FakeAdapter;
  provider?: TestProvider;
} = {}): Harness {
  const publishing = new PublishingService(db);
  const provider = options.provider ?? new FakeProvider(GOOD_REPLY);
  const content = new ContentService(db, provider, publishing);
  const adapter = options.adapter ?? new FakeAdapter([]);
  const discovery = new DiscoveryService([adapter], db);
  const editorial = new EditorialService(db);
  const memory = new MemoryService(db);
  const scheduler = new SchedulerService(db, {
    discovery,
    editorial,
    content,
    publishing,
    memory,
  });
  return { scheduler, publishing, provider, adapter, content, discovery };
}

const ML_DOMAIN = "machine learning and AI";

// --- Scheduling -------------------------------------------------------------

test("agent init registers a persistent schedule that is due immediately", () => {
  const agentId = `agt_sched_${Date.now()}`;
  insertAgent(agentId, ML_DOMAIN);

  const result = agentService.init({
    persona: { name: "Test Persona", domain: ML_DOMAIN },
  });
  const schedule = getSchedule(db, result.agentId);
  assert.ok(schedule, "init must register an autonomous schedule");
  assert.equal(schedule.runCount, 0);
  assert.ok(Date.parse(schedule.nextRunAt) <= Date.now());
  assert.ok(schedule.intervalMs > 0);
});

test("a cycle advances next_run_at by the interval and records run_count/last_status", async () => {
  const agentId = `agt_schedadv_${Date.now()}`;
  insertAgent(agentId, ML_DOMAIN);
  const { scheduler } = buildHarness({
    adapter: new FakeAdapter([strongCandidate(1), strongCandidate(2)]),
  });
  scheduler.scheduleAgent(agentId, INTERVAL_MS);

  const before = getSchedule(db, agentId);
  assert.ok(before);
  assert.equal(before.runCount, 0);

  const report = await scheduler.runCycleForAgent(agentId, { now: NOW });
  assert.equal(report.skipped, false);
  assert.equal(report.published, 2);

  const after = getSchedule(db, agentId);
  assert.ok(after);
  assert.equal(after.runCount, 1);
  assert.equal(after.lastStatus, "completed");
  assert.equal(after.lastError, null);
  // next_run_at advances by exactly the interval from the cycle start time.
  assert.equal(Date.parse(after.nextRunAt), Date.parse(NOW) + INTERVAL_MS);
  assert.ok(!after.runningJobId, "in-flight marker must be released after the cycle");
});

// --- Full pipeline ----------------------------------------------------------

test("one cycle runs discover → editorial → generate → publish end to end", async () => {
  const agentId = `agt_pipeline_${Date.now()}`;
  insertAgent(agentId, ML_DOMAIN);
  const { scheduler, provider, adapter } = buildHarness({
    adapter: new FakeAdapter([strongCandidate(1), strongCandidate(2)]),
  });
  scheduler.scheduleAgent(agentId, INTERVAL_MS);

  const report = await scheduler.runCycleForAgent(agentId, { now: NOW });

  // Discovery persisted both topics and editorial selected them.
  assert.deepEqual(report.discovery, {
    candidates: 2,
    persisted: 2,
    failedSources: 0,
  });
  assert.deepEqual(report.editorial, { evaluated: 2, selected: 2, rejected: 0 });
  assert.equal(report.generated, 2);
  assert.equal(report.published, 2);
  assert.equal(report.failed, 0);
  assert.equal(provider.callCount, 2);
  assert.equal(adapter.fetchCount, 1);

  // Posts are persisted through publishing and marked published.
  const posts = listPostsByAgent(db, agentId);
  assert.equal(posts.length, 2);
  const statuses = db
    .prepare("SELECT status FROM posts WHERE agent_id = ?")
    .all(agentId) as Array<{ status: string }>;
  assert.deepEqual(statuses.map((s) => s.status).sort(), ["published", "published"]);
  const sources = posts.flatMap((p) => p.sources);
  assert.ok(sources.some((s) => s.includes("example.com/topic-1")));

  // Topics used by generation are retired; everything ran for this agent only.
  const topics = listTopicsByAgent(db, agentId);
  assert.equal(topics.filter((t) => t.status === "used").length, 2);

  // The cycle is audited in agent memory.
  const memories = listMemoriesByAgent(db, agentId);
  assert.equal(memories.filter((m) => m.kind === "event").length, 1);
});

// --- Repeated cycles --------------------------------------------------------

test("repeated ticks run repeated cycles and never duplicate posts", async () => {
  const agentId = `agt_repeat_${Date.now()}`;
  insertAgent(agentId, ML_DOMAIN);
  const adapter = new FakeAdapter([strongCandidate(1)]);
  const { scheduler, adapter: sameAdapter } = buildHarness({ adapter });
  scheduler.scheduleAgent(agentId, INTERVAL_MS);

  const first = await scheduler.runCycleForAgent(agentId, { now: NOW });
  assert.equal(first.published, 1);

  // Second cycle: same candidates are deduplicated by discovery, so no new
  // topics or posts — but the cycle still runs and the schedule advances.
  const secondAt = new Date(Date.parse(NOW) + INTERVAL_MS).toISOString();
  const second = await scheduler.runCycleForAgent(agentId, { now: secondAt });
  assert.equal(second.discovery?.persisted, 0);
  assert.equal(second.published, 0);
  assert.equal(second.skipped, false);

  const schedule = getSchedule(db, agentId);
  assert.ok(schedule);
  assert.equal(schedule.runCount, 2);
  assert.equal(Date.parse(schedule.nextRunAt) - Date.parse(secondAt), INTERVAL_MS);
  assert.equal(sameAdapter.fetchCount, 2);
  assert.equal(listPostsByAgent(db, agentId).length, 1);
});

test("new candidates discovered on a later cycle are picked up", async () => {
  const agentId = `agt_newcand_${Date.now()}`;
  insertAgent(agentId, ML_DOMAIN);
  const adapter = new FakeAdapter([strongCandidate(1)]);
  const { scheduler } = buildHarness({ adapter });
  scheduler.scheduleAgent(agentId, INTERVAL_MS);

  await scheduler.runCycleForAgent(agentId, { now: NOW });
  // Genuinely new, mutually distinct strong topics for the second cycle.
  adapter.setCandidates([strongCandidate(2), strongCandidate(3)]);
  const secondAt = new Date(Date.parse(NOW) + INTERVAL_MS).toISOString();
  const report = await scheduler.runCycleForAgent(agentId, { now: secondAt });

  assert.equal(report.discovery?.persisted, 2);
  assert.equal(report.published, 2);
  assert.equal(listPostsByAgent(db, agentId).length, 3);
});

test("repeated autonomous cycles never publish the same topic twice (exact or near-duplicate)", async () => {
  const agentId = `agt_nodup_${Date.now()}`;
  insertAgent(agentId, ML_DOMAIN);
  const original = strongCandidate(0);
  const adapter = new FakeAdapter([original]);
  const { scheduler } = buildHarness({ adapter });
  scheduler.scheduleAgent(agentId, INTERVAL_MS);

  // Cycle 1 publishes the story once.
  const first = await scheduler.runCycleForAgent(agentId, { now: NOW });
  assert.equal(first.published, 1);
  assert.equal(listPostsByAgent(db, agentId).length, 1);

  // Cycle 2 feeds back the exact same candidate (skipped by discovery) plus a
  // near-duplicate of the same story with different wording — new enough to
  // pass discovery's title dedupe, similar enough that editorial novelty
  // (posts table + published-topic memory) must reject it.
  adapter.setCandidates([
    original,
    {
      title:
        "New open source machine learning framework for AI agents ships with benchmarking tools and sample code",
      summary: "A guide with code examples comparing the framework to existing tools.",
      url: "https://example.com/topic-0-dup",
      sourceId: "test:0dup",
      sourceName: "Test Source",
      publishedAt: NOW,
    },
  ]);
  const secondAt = new Date(Date.parse(NOW) + INTERVAL_MS).toISOString();
  const second = await scheduler.runCycleForAgent(agentId, { now: secondAt });
  assert.equal(
    second.discovery?.persisted,
    1,
    "the near-duplicate is genuinely new to discovery",
  );
  assert.equal(second.editorial?.selected, 0);
  assert.equal(second.editorial?.rejected, 1);
  assert.equal(second.published, 0, "no duplicate topic may be published");
  assert.equal(listPostsByAgent(db, agentId).length, 1, "the feed grows by zero");

  // The published story is remembered per agent, and the near-duplicate's
  // rejection is audited — both in the same agent's memory.
  const memories = listMemoriesByAgent(db, agentId);
  const publishedNotes = memories.filter((m) => m.key.startsWith("published:topic:"));
  assert.equal(publishedNotes.length, 1);
  assert.equal(publishedNotes[0]?.metadata.title, original.title);
  const rejectionNotes = memories.filter((m) => m.key.startsWith("editorial:reject:"));
  assert.equal(rejectionNotes.length, 1);
});

// --- Failure recovery -------------------------------------------------------

test("generation failures are recorded but never stop the agent or its schedule", async () => {
  const agentId = `agt_fail_${Date.now()}`;
  insertAgent(agentId, ML_DOMAIN);
  // Fail the first 2 generation calls, then succeed.
  const provider = new FakeProvider(GOOD_REPLY, 2);
  const { scheduler } = buildHarness({
    adapter: new FakeAdapter([strongCandidate(1), strongCandidate(2)]),
    provider,
  });
  scheduler.scheduleAgent(agentId, INTERVAL_MS);

  const first = await scheduler.runCycleForAgent(agentId, { now: NOW });
  assert.equal(first.failed, 2);
  assert.equal(first.generated, 0);
  assert.equal(first.published, 0);
  assert.equal(first.error, null, "per-topic failures must not abort the cycle");

  // The agent keeps its schedule and the failures are recorded in memory.
  const schedule = getSchedule(db, agentId);
  assert.ok(schedule);
  assert.equal(schedule.runCount, 1);
  assert.equal(schedule.lastStatus, "completed");
  const errorNotes = listMemoriesByAgent(db, agentId).filter((m) =>
    m.key.startsWith("scheduler:error:"),
  );
  assert.equal(errorNotes.length, 2);

  // Topics stay selected, so the next cycle retries and succeeds.
  const secondAt = new Date(Date.parse(NOW) + INTERVAL_MS).toISOString();
  const second = await scheduler.runCycleForAgent(agentId, { now: secondAt });
  assert.equal(second.generated, 2);
  assert.equal(second.published, 2);
  assert.equal(listPostsByAgent(db, agentId).length, 2);
  const after = getSchedule(db, agentId);
  assert.equal(after?.runCount, 2);
});

test("a pipeline-level failure is recorded and the agent is still rescheduled", async () => {
  const agentId = `agt_abort_${Date.now()}`;
  insertAgent(agentId, ML_DOMAIN);
  const { scheduler } = buildHarness({
    adapter: new FakeAdapter([strongCandidate(1)]),
  });
  scheduler.scheduleAgent(agentId, INTERVAL_MS);

  // Editorial cannot judge topics without a persona — a pipeline-level abort.
  db.prepare("DELETE FROM personas WHERE agent_id = ?").run(agentId);

  const report = await scheduler.runCycleForAgent(agentId, { now: NOW });
  assert.match(report.error ?? "", /Persona not found/);
  assert.equal(report.published, 0);

  const schedule = getSchedule(db, agentId);
  assert.ok(schedule);
  assert.equal(schedule.lastStatus, "failed");
  assert.match(schedule.lastError ?? "", /Persona not found/);
  assert.equal(schedule.runCount, 1);

  // Restore the persona; a later cycle runs normally and even picks up the
  // topic discovered before the abort.
  db.prepare(
    "INSERT INTO personas (id, agent_id, name, domain) VALUES (?, ?, ?, ?)",
  ).run(`prs_${agentId}`, agentId, `Persona ${agentId}`, ML_DOMAIN);
  const secondAt = new Date(Date.parse(NOW) + INTERVAL_MS).toISOString();
  const second = await scheduler.runCycleForAgent(agentId, { now: secondAt });
  assert.equal(second.published, 1);
  assert.equal(getSchedule(db, agentId)?.lastStatus, "completed");
});

// --- Overlap prevention -----------------------------------------------------

test("concurrent cycles for the same agent never overlap", async () => {
  const agentId = `agt_overlap_${Date.now()}`;
  insertAgent(agentId, ML_DOMAIN);
  const { scheduler } = buildHarness({
    adapter: new FakeAdapter([strongCandidate(1)], 50),
  });
  scheduler.scheduleAgent(agentId, INTERVAL_MS);

  const [first, second] = await Promise.all([
    scheduler.runCycleForAgent(agentId, { now: NOW }),
    scheduler.runCycleForAgent(agentId, { now: NOW }),
  ]);

  assert.equal(first.skipped, false);
  assert.equal(second.skipped, true);
  const schedule = getSchedule(db, agentId);
  assert.ok(schedule);
  assert.equal(schedule.runCount, 1, "only one cycle may run per agent");
  assert.equal(listPostsByAgent(db, agentId).length, 1);
});

test("a stale in-flight marker from a crashed process is reclaimed", async () => {
  const agentId = `agt_stale_${Date.now()}`;
  insertAgent(agentId, ML_DOMAIN);
  const { scheduler } = buildHarness({
    adapter: new FakeAdapter([strongCandidate(1)]),
  });
  scheduler.scheduleAgent(agentId, INTERVAL_MS);

  // Simulate a crash mid-run: the marker is set but the process died.
  const crashedAt = new Date(Date.now() - 10 * 60_000).toISOString();
  db.prepare(
    "UPDATE agent_schedules SET running_job_id = 'job_dead', running_since = ? WHERE agent_id = ?",
  ).run(crashedAt, agentId);

  const report = await scheduler.runCycleForAgent(agentId, { now: NOW });
  assert.equal(report.skipped, false, "stale marker must be reclaimed and the cycle run");
  assert.equal(report.published, 1);
  assert.equal(getSchedule(db, agentId)?.runCount, 1);
});

// --- Multiple agents --------------------------------------------------------

test("agents run independently and one agent's failure does not block another", async () => {
  const failing = `agt_multi_a_${Date.now()}`;
  const healthy = `agt_multi_b_${Date.now()}`;
  insertAgent(failing, ML_DOMAIN);
  insertAgent(healthy, ML_DOMAIN);

  const { scheduler } = buildHarness({
    adapter: new FakeAdapter([strongCandidate(1)]),
    provider: new SelectiveProvider(`Persona ${failing}`),
  });
  scheduler.scheduleAgent(failing, INTERVAL_MS);
  scheduler.scheduleAgent(healthy, INTERVAL_MS);

  // Real "now": both schedules were created with next_run_at = now, so a
  // single poll claims and runs them. (Other agents scheduled earlier in the
  // shared test DB may also be due — filter to the two under test.)
  const reports = await scheduler.tick();
  const failingReport = reports.find((r) => r.agentId === failing);
  const healthyReport = reports.find((r) => r.agentId === healthy);
  assert.ok(failingReport && healthyReport, "both agents must run in the same poll");
  assert.equal(failingReport.failed, 1);
  assert.equal(healthyReport.published, 1);
  assert.equal(failingReport.error, null);

  const a = getSchedule(db, failing);
  const b = getSchedule(db, healthy);
  assert.equal(a?.runCount, 1);
  assert.equal(b?.runCount, 1);
  // No cross-contamination: each agent has exactly its own posts/topics.
  assert.equal(listPostsByAgent(db, failing).length, 0);
  assert.equal(listPostsByAgent(db, healthy).length, 1);
});

// --- Feed guard -------------------------------------------------------------

test("reading the feed never triggers the autonomous pipeline", async () => {
  const agentId = `agt_feed_${Date.now()}`;
  insertAgent(agentId, ML_DOMAIN);
  const { scheduler } = buildHarness();
  scheduler.scheduleAgent(agentId, INTERVAL_MS);

  // A feed read (what GET /api/agent/feed does) only lists posts.
  const posts = listPostsByAgent(db, agentId);
  assert.deepEqual(posts, []);
  const topics = db
    .prepare("SELECT COUNT(*) AS c FROM topics WHERE agent_id = ?")
    .get(agentId) as { c: number };
  assert.equal(topics.c, 0, "feed reads must not run discovery");

  const schedule = getSchedule(db, agentId);
  assert.equal(schedule?.runCount, 0, "feed reads must not run a cycle");
  assert.equal(listAllSchedules(db).filter((s) => s.agentId === agentId).length, 1);
});

// --- Polling loop wiring ----------------------------------------------------

test("start()/stop() drive the polling loop, are idempotent, and run due agents without manual tick()", async () => {
  const agentId = `agt_loop_${Date.now()}`;
  insertAgent(agentId, ML_DOMAIN);
  const { scheduler } = buildHarness({
    adapter: new FakeAdapter([strongCandidate(1)]),
  });
  scheduler.scheduleAgent(agentId, INTERVAL_MS);
  assert.equal(getSchedule(db, agentId)?.runCount, 0);

  // The configurable interval loop: short tick, then let it run by itself.
  scheduler.start(25);
  scheduler.start(25); // idempotent — must not create a second timer
  try {
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && (getSchedule(db, agentId)?.runCount ?? 0) === 0) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const schedule = getSchedule(db, agentId);
    assert.ok(
      schedule && schedule.runCount >= 1,
      "the polling loop must run a due agent's cycle automatically",
    );
    assert.equal(listPostsByAgent(db, agentId).length, 1);
    assert.ok(!schedule.runningJobId, "marker released after the loop-driven cycle");
  } finally {
    scheduler.stop();
  }

  // After stop(), no more cycles fire.
  const afterStop = getSchedule(db, agentId)?.runCount ?? 0;
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(getSchedule(db, agentId)?.runCount, afterStop);
});
