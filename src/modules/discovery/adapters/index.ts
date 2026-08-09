import type { SourceAdapter } from "../types.js";
import { ArxivAdapter } from "./arxiv.adapter.js";
import { GithubAdapter } from "./github.adapter.js";
import { HackerNewsAdapter } from "./hackernews.adapter.js";
import { RssAdapter } from "./rss.adapter.js";

export { ArxivAdapter } from "./arxiv.adapter.js";
export { GithubAdapter } from "./github.adapter.js";
export { HackerNewsAdapter } from "./hackernews.adapter.js";
export { RssAdapter } from "./rss.adapter.js";

/** The real, live source set used by the default discovery service. */
export function buildDefaultAdapters(): SourceAdapter[] {
  return [new RssAdapter(), new ArxivAdapter(), new GithubAdapter(), new HackerNewsAdapter()];
}
