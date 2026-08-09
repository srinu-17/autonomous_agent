import { fetchText } from "../http.js";
import { normalizeSummary, toIsoDate } from "../normalize.js";
import { parseFeedXml } from "../rssParser.js";
import { ARXIV_MAX_RESULTS, ARXIV_QUERY } from "../sources.js";
import type { SourceAdapter, TopicCandidate } from "../types.js";

/**
 * arXiv adapter: the export API returns an Atom feed, so it reuses the same
 * feed parser as the RSS adapter. Queries the most recent cs.AI / cs.LG
 * preprints (live API, no key required).
 */
export class ArxivAdapter implements SourceAdapter {
  readonly id = "arxiv";
  readonly name = "arXiv (AI & ML preprints)";

  async fetchCandidates(): Promise<TopicCandidate[]> {
    const params = new URLSearchParams({
      search_query: ARXIV_QUERY,
      sortBy: "submittedDate",
      sortOrder: "descending",
      max_results: String(ARXIV_MAX_RESULTS),
    });
    const xml = await fetchText(`https://export.arxiv.org/api/query?${params.toString()}`);
    return parseFeedXml(xml).map<TopicCandidate>((entry) => ({
      title: entry.title || "arXiv paper",
      summary: normalizeSummary(entry.summary),
      url: entry.link,
      sourceId: "arxiv:cs-ai-lang",
      sourceName: this.name,
      publishedAt: toIsoDate(entry.publishedAt),
    }));
  }
}
