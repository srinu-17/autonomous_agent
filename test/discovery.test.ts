/**
 * Discovery pipeline tests. Pure functions (feed parsing, normalization,
 * dedupe) plus service orchestration against in-memory SQLite using fake
 * adapters and a stubbed global fetch — no real network access.
 *
 * Env must be set BEFORE importing the app so the DB singleton uses
 * ":memory:" instead of the on-disk default.
 */
process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "error";
process.env.DATABASE_PATH = ":memory:";

import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { SourceAdapter, TopicCandidate } from "../src/modules/discovery/types.js";

const { closeDb, getDb } = await import("../src/db/connection.js");
const { migrate } = await import("../src/db/schema.js");
const { DiscoveryService } = await import(
  "../src/modules/discovery/discovery.service.js",
);
const { HackerNewsAdapter } = await import(
  "../src/modules/discovery/adapters/hackernews.adapter.js",
);
const { RssAdapter } = await import("../src/modules/discovery/adapters/rss.adapter.js");
const {
  dedupeCandidates,
  normalizeTitle,
  stripHtml,
} = await import("../src/modules/discovery/normalize.js");
const { parseFeedXml } = await import("../src/modules/discovery/rssParser.js");
const { createTopic, listTopicsByAgent } = await import(
  "../src/modules/topic/topic.repository.js",
);

const db = getDb();
migrate(db);

after(() => closeDb());

function insertAgent(agentId: string): void {
  db.prepare("INSERT INTO agents (id) VALUES (?)").run(agentId);
}

function candidate(overrides: Partial<TopicCandidate>): TopicCandidate {
  return {
    title: "Untitled",
    summary: null,
    url: null,
    sourceId: "test",
    sourceName: "Test",
    publishedAt: null,
    ...overrides,
  };
}

/**
 * Minimal controllable adapter for service-level tests.
 */
class FakeAdapter implements SourceAdapter {
  constructor(
    readonly id: string,
    readonly name: string,
    private readonly candidates: TopicCandidate[],
    private readonly failWith: Error | null = null,
  ) {}

  async fetchCandidates(): Promise<TopicCandidate[]> {
    if (this.failWith) throw this.failWith;
    return this.candidates;
  }
}

/** Swap globalThis.fetch for the duration of `fn` (tests never touch the net). */
async function withStubbedFetch(
  handler: (url: string) => Response,
  fn: () => Promise<void>,
): Promise<void> {
  const original = globalThis.fetch;
  globalThis.fetch = (async (...args: unknown[]): Promise<Response> =>
    handler(String(args[0]))) as unknown as typeof fetch;
  try {
    await fn();
  } finally {
    globalThis.fetch = original;
  }
}

// --- Pure functions ---------------------------------------------------------

test("parseFeedXml parses RSS 2.0 feeds", () => {
  const xml = `<?xml version="1.0"?>
<rss version="2.0"><channel>
  <title>Example AI Blog</title>
  <item>
    <title>GPT-5 released</title>
    <link>https://example.com/gpt5</link>
    <description>&lt;p&gt;A &lt;b&gt;big&lt;/b&gt; model.&lt;/p&gt;</description>
    <pubDate>Thu, 06 Aug 2026 12:00:00 GMT</pubDate>
  </item>
  <item>
    <title>Second post</title>
    <link>https://example.com/two</link>
    <description>Plain text.</description>
    <pubDate>Fri, 07 Aug 2026 12:00:00 GMT</pubDate>
  </item>
</channel></rss>`;
  const entries = parseFeedXml(xml);
  assert.equal(entries.length, 2);
  assert.equal(entries[0]?.title, "GPT-5 released");
  assert.equal(entries[0]?.link, "https://example.com/gpt5");
  assert.equal(entries[0]?.summary, "<p>A <b>big</b> model.</p>");
  assert.equal(entries[0]?.publishedAt, "Thu, 06 Aug 2026 12:00:00 GMT");
  assert.equal(entries[1]?.title, "Second post");
});

test("parseFeedXml parses Atom feeds (arXiv-style)", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>arXiv Query</title>
  <entry>
    <id>http://arxiv.org/abs/2608.00001v1</id>
    <updated>2026-08-07T00:00:00Z</updated>
    <published>2026-08-06T00:00:00Z</published>
    <title>Scaling Laws for Autonomous Agents</title>
    <summary>We study how agent performance scales.</summary>
    <link href="http://arxiv.org/abs/2608.00001v1" rel="alternate" type="text/html"/>
    <link href="http://arxiv.org/pdf/2608.00001v1" rel="related" type="application/pdf"/>
  </entry>
</feed>`;
  const entries = parseFeedXml(xml);
  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.title, "Scaling Laws for Autonomous Agents");
  assert.equal(entries[0]?.link, "http://arxiv.org/abs/2608.00001v1");
  assert.equal(entries[0]?.summary, "We study how agent performance scales.");
  assert.equal(entries[0]?.publishedAt, "2026-08-06T00:00:00Z");
});

test("parseFeedXml returns [] for non-feed documents", () => {
  assert.deepEqual(parseFeedXml("this is not xml"), []);
  assert.deepEqual(parseFeedXml("<html><body>hi</body></html>"), []);
  assert.deepEqual(parseFeedXml(""), []);
});

test("stripHtml removes tags and collapses whitespace", () => {
  assert.equal(stripHtml("<p>Hello <b>world</b>   there</p>"), "Hello world there");
  assert.equal(stripHtml("plain text"), "plain text");
});

test("normalizeTitle produces a stable dedupe key", () => {
  assert.equal(normalizeTitle("  GPT-5 Is Out!!  "), "gpt-5 is out");
  assert.equal(normalizeTitle("GPT-5 is out."), "gpt-5 is out");
  assert.equal(normalizeTitle("a  b\n\tc"), "a b c");
});

test("dedupeCandidates keeps the first occurrence by normalized title", () => {
  const a = candidate({ title: "OpenAI ships new model", url: "https://a", sourceId: "src:a" });
  const b = candidate({ title: "OpenAI ships new model.", url: "https://b", sourceId: "src:b" });
  const c = candidate({ title: "Totally different", url: "https://c", sourceId: "src:c" });
  const out = dedupeCandidates([a, b, c]);
  assert.equal(out.length, 2);
  assert.equal(out[0]?.sourceId, "src:a");
  assert.equal(out[1]?.sourceId, "src:c");
});

// --- Service orchestration --------------------------------------------------

test("discover() persists normalized candidates and isolates a failing adapter", async () => {
  const agentId = "agt_discovery_svc_1";
  insertAgent(agentId);

  const good = new FakeAdapter("good", "Good Source", [
    candidate({
      title: "  Agents everywhere! ",
      summary: "<p>News</p>",
      url: "https://good/1",
      sourceId: "good:1",
      sourceName: "Good Source",
      publishedAt: "2026-08-06T00:00:00Z",
    }),
    candidate({ title: "Second topic", sourceId: "good:2", sourceName: "Good Source" }),
  ]);
  const bad = new FakeAdapter("bad", "Bad Source", [], new Error("boom"));

  const service = new DiscoveryService([good, bad], db);
  const report = await service.discover(agentId);

  // Persisted: both good candidates, normalized; none from the bad adapter.
  // (Match by title — same-timestamp rows have no guaranteed order.)
  assert.equal(report.persisted.length, 2);
  const topics = listTopicsByAgent(db, agentId);
  assert.equal(topics.length, 2);
  const first = topics.find((t) => t.title === "Agents everywhere!");
  assert.equal(first?.source, "discovery");
  assert.equal(first?.status, "discovered");
  assert.equal(first?.description, "News");
  const second = topics.find((t) => t.title === "Second topic");
  assert.equal(second?.source, "discovery");

  // The failing adapter is reported, not fatal.
  assert.equal(report.sources.length, 2);
  const badResult = report.sources.find((s) => s.adapterId === "bad");
  assert.equal(badResult?.ok, false);
  assert.match(badResult?.error ?? "", /boom/);
  const goodResult = report.sources.find((s) => s.adapterId === "good");
  assert.equal(goodResult?.ok, true);
  assert.equal(goodResult?.candidateCount, 2);
});

test("discover() dedupes across adapters and skips already-persisted topics", async () => {
  const agentId = "agt_discovery_svc_2";
  insertAgent(agentId);

  // Pre-existing topic — must not be re-persisted.
  createTopic(db, {
    id: "top_known",
    agentId,
    title: "Already covered",
    description: null,
    source: "manual",
    status: "discovered",
  });

  const dupA = candidate({ title: "Same story from two sources", url: "https://a", sourceId: "src:a" });
  const dupB = candidate({ title: "Same story from two sources", url: "https://b", sourceId: "src:b" });
  const known = candidate({ title: "Already covered", url: "https://known", sourceId: "src:known" });
  const fresh = candidate({ title: "Brand new topic", summary: "S", url: "https://new", sourceId: "src:new" });

  const service = new DiscoveryService(
    [new FakeAdapter("a", "A", [dupA, known, fresh]), new FakeAdapter("b", "B", [dupB])],
    db,
  );
  const report = await service.discover(agentId);

  assert.equal(report.candidates.length, 3); // dupA + known + fresh
  assert.equal(report.skippedDuplicates, 2); // dupB (in-batch) + known (already stored)
  assert.equal(report.persisted.length, 2);

  const titles = listTopicsByAgent(db, agentId).map((t) => t.title);
  assert.ok(titles.includes("Same story from two sources"));
  assert.ok(titles.includes("Brand new topic"));
  // Only one copy of the duplicated story was stored.
  assert.equal(
    titles.filter((t) => t === "Same story from two sources").length,
    1,
  );
});

test("discover() keeps duplicates out of the report when nothing is fresh", async () => {
  const agentId = "agt_discovery_svc_3";
  insertAgent(agentId);

  const service = new DiscoveryService([new FakeAdapter("empty", "Empty", [])], db);
  const report = await service.discover(agentId);
  assert.equal(report.persisted.length, 0);
  assert.equal(report.skippedDuplicates, 0);
});

// --- Adapters (stubbed fetch) ------------------------------------------------

test("RssAdapter maps feed entries to candidates", async () => {
  const xml = `<?xml version="1.0"?>
<rss version="2.0"><channel>
  <item>
    <title>Feed story</title>
    <link>https://feed.example/story</link>
    <description>&lt;p&gt;Some &lt;em&gt;detail&lt;/em&gt;.&lt;/p&gt;</description>
    <pubDate>Fri, 07 Aug 2026 10:00:00 GMT</pubDate>
  </item>
</channel></rss>`;
  await withStubbedFetch(() => new Response(xml, { status: 200 }), async () => {
    const adapter = new RssAdapter([{ id: "test", name: "Test Feed", url: "https://feed.example/rss" }]);
    const out = await adapter.fetchCandidates();
    assert.equal(out.length, 1);
    assert.equal(out[0]?.title, "Feed story");
    assert.equal(out[0]?.url, "https://feed.example/story");
    assert.equal(out[0]?.summary, "Some detail.");
    assert.equal(out[0]?.publishedAt, "2026-08-07T10:00:00.000Z");
    assert.equal(out[0]?.sourceId, "rss:test");
    assert.equal(out[0]?.sourceName, "Test Feed");
  });
});

test("RssAdapter fails loudly when every feed fails", async () => {
  await withStubbedFetch(() => new Response("nope", { status: 500 }), async () => {
    const adapter = new RssAdapter([{ id: "test", name: "Test Feed", url: "https://feed.example/rss" }]);
    await assert.rejects(adapter.fetchCandidates(), /all 1 RSS feeds failed/);
  });
});

test("RssAdapter keeps working feeds when only some fail", async () => {
  const goodXml = `<?xml version="1.0"?>
<rss version="2.0"><channel><item><title>Working feed story</title></item></channel></rss>`;
  await withStubbedFetch((url) => {
    if (url.includes("good")) return new Response(goodXml, { status: 200 });
    return new Response("nope", { status: 500 });
  }, async () => {
    const adapter = new RssAdapter([
      { id: "good", name: "Good Feed", url: "https://feed.example/good/rss" },
      { id: "bad", name: "Bad Feed", url: "https://feed.example/bad/rss" },
    ]);
    const out = await adapter.fetchCandidates();
    assert.equal(out.length, 1);
    assert.equal(out[0]?.title, "Working feed story");
  });
});

test("HackerNewsAdapter filters top stories to AI/tech", async () => {
  const items: Record<number, object | null> = {
    1: { id: 1, title: "Show HN: Open source AI agent framework", url: "https://github.com/x/y" },
    2: { id: 2, title: "Local restaurant review", url: null },
    3: { id: 3, title: "SQLite: a database that scales to the moon", url: "https://sqlite.org" },
  };
  await withStubbedFetch((url) => {
    if (url.endsWith("topstories.json")) {
      return new Response(JSON.stringify([1, 2, 3]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    const id = Number((url.split("/").pop() ?? "").replace(".json", ""));
    return new Response(JSON.stringify(items[id] ?? null), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }, async () => {
    const out = await new HackerNewsAdapter().fetchCandidates();
    assert.equal(out.length, 2);
    assert.equal(out[0]?.title, "Show HN: Open source AI agent framework");
    assert.equal(out[0]?.url, "https://github.com/x/y");
    assert.equal(out[1]?.title, "SQLite: a database that scales to the moon");
    assert.equal(out[1]?.sourceId, "hn:3");
  });
});
