import { fetchJson, mapWithConcurrency } from "../http.js";
import { HN_INSPECT_ITEMS, HN_MAX_CANDIDATES } from "../sources.js";
import type { SourceAdapter, TopicCandidate } from "../types.js";

interface HnItem {
  id: number;
  title?: string;
  url?: string | null;
  score?: number;
  time?: number;
}

/**
 * Light source-level curation: HN top stories are mostly tech, but this
 * keyword filter stops obviously non-tech links (politics, sports, …) from
 * flooding the pipeline. Relevance to a persona is editorial's job, not ours.
 */
const HN_TOPIC_RE =
  /\b(ai|llm|llms|gpt|chatgpt|claude|machine learning|deep learning|deepmind|openai|anthropic|neural|transformer|model|agent|robotics|robot|autonomous|open source|software|programming|developer|code|computer|chip|hardware|startup|data|cloud|database|security|encryption|research|scientist|math|physics)\b/i;

/**
 * Hacker News adapter: top stories via the Firebase API, filtered to
 * AI/tech, with individual item failures skipped.
 */
export class HackerNewsAdapter implements SourceAdapter {
  readonly id = "hackernews";
  readonly name = "Hacker News";

  async fetchCandidates(): Promise<TopicCandidate[]> {
    const storyIds = await fetchJson<number[]>(
      "https://hacker-news.firebaseio.com/v0/topstories.json",
    );
    const items = await mapWithConcurrency(storyIds.slice(0, HN_INSPECT_ITEMS), 6, async (id) => {
      try {
        return await fetchJson<HnItem>(
          `https://hacker-news.firebaseio.com/v0/item/${id}.json`,
        );
      } catch {
        return null;
      }
    });
    return items
      .filter((item): item is HnItem => item !== null && !!item.title && HN_TOPIC_RE.test(item.title))
      .slice(0, HN_MAX_CANDIDATES)
      .map<TopicCandidate>((item) => ({
        title: item.title ?? "",
        summary: null,
        url: item.url ?? `https://news.ycombinator.com/item?id=${item.id}`,
        sourceId: `hn:${item.id}`,
        sourceName: "Hacker News",
        publishedAt: item.time ? new Date(item.time * 1000).toISOString() : null,
      }));
  }
}
