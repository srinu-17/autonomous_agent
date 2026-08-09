import { errorMessage } from "../../../lib/errors.js";
import { logger } from "../../../lib/logger.js";
import { fetchText, mapWithConcurrency } from "../http.js";
import { normalizeSummary, toIsoDate } from "../normalize.js";
import { parseFeedXml } from "../rssParser.js";
import { RSS_FEEDS, type RssFeedConfig } from "../sources.js";
import type { SourceAdapter, TopicCandidate } from "../types.js";

const MAX_ITEMS_PER_FEED = 5;

/**
 * Generic RSS/Atom adapter. Fetches each configured feed, parses its entries
 * into candidates, and isolates per-feed failures: a dead feed is logged and
 * skipped instead of failing the whole adapter.
 */
export class RssAdapter implements SourceAdapter {
  readonly id = "rss";
  readonly name = "AI Blog RSS";
  private readonly log = logger.child("discovery:rss");

  constructor(private readonly feeds: RssFeedConfig[] = RSS_FEEDS) {}

  async fetchCandidates(): Promise<TopicCandidate[]> {
    let failures = 0;
    let lastError: string | null = null;
    const batches = await mapWithConcurrency(this.feeds, 4, async (feed) => {
      try {
        const xml = await fetchText(feed.url);
        const entries = parseFeedXml(xml);
        return entries.slice(0, MAX_ITEMS_PER_FEED).map<TopicCandidate>((entry) => ({
          title: entry.title || feed.name,
          summary: normalizeSummary(entry.summary),
          url: entry.link,
          sourceId: `rss:${feed.id}`,
          sourceName: feed.name,
          publishedAt: toIsoDate(entry.publishedAt),
        }));
      } catch (error) {
        failures += 1;
        lastError = errorMessage(error);
        this.log.warn(`feed failed: ${feed.url}`, { error: lastError });
        return [];
      }
    });
    const candidates = batches.flat();
    // A source that lost every one of its feeds is a failed source, not a
    // healthy-but-empty one — surface it so the report is truthful.
    if (this.feeds.length > 0 && failures === this.feeds.length && candidates.length === 0) {
      throw new Error(`all ${this.feeds.length} RSS feeds failed (last error: ${lastError})`);
    }
    return candidates;
  }
}
