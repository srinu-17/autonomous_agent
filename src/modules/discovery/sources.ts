/** Curated live sources for topic discovery: real public feeds and APIs. */

export interface RssFeedConfig {
  id: string;
  name: string;
  url: string;
}

/** Official AI-lab / AI-company blogs with public RSS or Atom feeds. */
export const RSS_FEEDS: RssFeedConfig[] = [
  { id: "openai", name: "OpenAI News", url: "https://openai.com/news/rss.xml" },
  { id: "anthropic", name: "Anthropic News", url: "https://www.anthropic.com/news/rss.xml" },
  { id: "deepmind", name: "Google DeepMind Blog", url: "https://deepmind.google/blog/rss.xml" },
  { id: "google-ai", name: "Google AI Blog", url: "https://blog.google/technology/ai/rss/" },
  { id: "huggingface", name: "Hugging Face Blog", url: "https://huggingface.co/blog/feed.xml" },
  { id: "meta-ai", name: "Meta AI Blog", url: "https://ai.meta.com/blog/rss/" },
];

export interface GitHubRepoConfig {
  id: string;
  name: string;
  owner: string;
  repo: string;
}

/** Active open-source AI projects whose GitHub releases are newsworthy. */
export const GITHUB_REPOS: GitHubRepoConfig[] = [
  { id: "transformers", name: "Hugging Face Transformers", owner: "huggingface", repo: "transformers" },
  { id: "langchain", name: "LangChain", owner: "langchain-ai", repo: "langchain" },
  { id: "vllm", name: "vLLM", owner: "vllm-project", repo: "vllm" },
  { id: "pytorch", name: "PyTorch", owner: "pytorch", repo: "pytorch" },
];

/** arXiv API query: recent AI + machine learning preprints. */
export const ARXIV_QUERY = "cat:cs.AI OR cat:cs.LG";
export const ARXIV_MAX_RESULTS = 15;

/** Hacker News: how many top stories to inspect, and how many to keep. */
export const HN_INSPECT_ITEMS = 30;
export const HN_MAX_CANDIDATES = 12;
