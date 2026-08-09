/**
 * Deterministic, explainable scoring for editorial judgment. Every function
 * is pure: identical inputs always produce identical scores and reasons, so
 * a decision can be re-derived and audited. Each scorer returns a [0, 1]
 * score plus a human-readable reason.
 */
import {
  EDITORIAL_WEIGHTS,
  type EditorialCriteria,
  type EditorialPriority,
  PRIORITY_BANDS,
} from "./types.js";

/** Small function words that carry no topical signal. */
const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "for", "of", "in", "on", "to", "with",
  "at", "from", "by", "it", "its", "is", "are", "was", "were", "be",
  "been", "being", "that", "this", "these", "those", "as", "our", "you",
  "your", "we", "what", "how", "why", "more", "most", "all", "can",
]);

/** Age half-life for freshness decay (hours). */
const FRESHNESS_HALF_LIFE_HOURS = 72;
const UNKNOWN_AGE_SCORE = 0.3;

/** Phrases that mark a topic as significant news rather than churn. */
const SIGNIFICANCE_SIGNALS = [
  "new", "release", "releases", "released", "launch", "launches", "launched",
  "announce", "announces", "announced", "breakthrough", "study", "found",
  "discover", "discovered", "ships", "shipping", "introduce", "introduces",
  "introduced", "major", "first", "largest", "gpt", "benchmark", "result",
  "results", "improve", "improves", "improved", "outperform", "outperforms",
  "surpasses", "wins", "reveals", "details",
];

/** Phrases that make a topic useful/actionable for an audience. */
const USEFULNESS_MARKERS = [
  "how to", "how-to", "guide", "guides", "tutorial", "tutorials", "tips",
  "best practice", "practices", "benchmark", "benchmarks", "comparison",
  "compare", "vs", "versus", "open source", "opensource", "dataset",
  "datasets", "api", "code", "example", "examples", "walkthrough", "learn",
  "learning", "step-by-step", "checklist", "tool", "tools", "framework",
  "frameworks", "faq",
];

export interface ScoredCriterion {
  score: number;
  reason: string;
}

/** Lowercase, split on non-alphanumerics, drop stopwords and empties. */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0 && !STOPWORDS.has(token));
}

/**
 * Curated synonym/abbreviation expansions for common domains. When a persona
 * domain term (like "artificial" or "intelligence") belongs to a domain group,
 * a topic matching ANY word in that group counts as a match for that domain term.
 * This ensures "Artificial Intelligence" domain correctly recognizes "AI", "GPT",
 * "ChatGPT", "LLM", "OpenAI", "Claude", etc.
 */
const ALIAS_GROUPS: readonly (readonly string[])[] = [
  ["ai", "artificial", "intelligence", "gpt", "chatgpt", "genai", "llm", "openai", "gemini", "claude", "model", "models", "agent", "agents", "neural", "anthropic", "deepmind"],
  ["ml", "machine", "learning", "deep", "neural", "algorithm", "algorithms", "training", "dataset", "datasets"],
  ["llm", "large", "language", "model", "models", "nlp", "natural", "processing", "transformer", "transformers"],
  ["tech", "technology", "software", "developer", "development", "code", "coding", "web", "cloud", "api"],
  ["security", "cybersecurity", "vulnerability", "breach", "auth", "crypto", "hack"],
];

function getExpandedWords(term: string): string[] {
  const words = new Set<string>([term]);
  for (const group of ALIAS_GROUPS) {
    if (group.includes(term)) {
      for (const w of group) {
        words.add(w);
      }
    }
  }
  return [...words];
}

/**
 * A domain term matches when it — or any of its curated aliases — appears in
 * the topic text. Short terms (≤ 2 chars, e.g. "ai") must match as a whole
 * token so "ai" is not found inside "train" or "domain"; longer terms also
 * match as a substring of a compound token, so "machine" matches
 * "machine-learning" and "gpt" matches "chatgpt". Pure and deterministic.
 */
function domainTermMatches(term: string, contentTokens: readonly string[]): boolean {
  const words = getExpandedWords(term);
  return words.some((word) =>
    contentTokens.some(
      (token) => token === word || (word.length >= 3 && token.includes(word)),
    ),
  );
}

/** Keep only the longest of overlapping matched signals ("release"/"released"). */
function dedupeSignals(matched: readonly string[]): string[] {
  return matched.filter(
    (signal) => !matched.some((other) => other !== signal && other.includes(signal)),
  );
}

/** Jaccard similarity of two token sets. */
function jaccard(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  const aSet = new Set(a);
  const bSet = new Set(b);
  let intersection = 0;
  for (const token of aSet) if (bSet.has(token)) intersection += 1;
  const union = aSet.size + bSet.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function fmt(n: number): string {
  return n.toFixed(2);
}

/** Overlap between the topic text and the persona's domain terms. */
export function scoreRelevance(
  title: string,
  summary: string | null,
  domain: string,
): ScoredCriterion {
  const domainTokens = tokenize(domain);
  if (domainTokens.length === 0) {
    return { score: 0, reason: "Relevance: no domain terms to match against → 0.00" };
  }
  const contentTokens = [...tokenize(title), ...tokenize(summary ?? "")];
  const matched = domainTokens.filter((term) => domainTermMatches(term, contentTokens));
  const score = matched.length / domainTokens.length;
  const quoted = matched.length > 0 ? ` ('${matched.join("', '")}')` : "";
  return {
    score,
    reason: `Relevance: ${matched.length}/${domainTokens.length} domain terms matched${quoted} → ${fmt(score)}`,
  };
}

/** Recency decay: 1.0 at age 0, 0.5 at one half-life, asymptotic to 0. */
export function scoreFreshness(
  publishedAt: string | null,
  now: string,
): ScoredCriterion {
  if (!publishedAt) {
    return { score: UNKNOWN_AGE_SCORE, reason: "Freshness: no publish date → 0.30" };
  }
  const published = Date.parse(publishedAt);
  if (Number.isNaN(published)) {
    return { score: UNKNOWN_AGE_SCORE, reason: "Freshness: unparseable publish date → 0.30" };
  }
  const nowMs = Date.parse(now);
  if (Number.isNaN(nowMs)) {
    return { score: UNKNOWN_AGE_SCORE, reason: "Freshness: unparseable evaluation time → 0.30" };
  }
  const ageHours = Math.max(0, (nowMs - published) / 3_600_000);
  const score = 1 / (1 + ageHours / FRESHNESS_HALF_LIFE_HOURS);
  const ageLabel = ageHours < 1 ? `${Math.round(ageHours * 60)}m` : `${Math.round(ageHours)}h`;
  // Topics store their discovery time (created_at); item-level publish dates
  // are not persisted yet, so this measures recency of discovery.
  return { score, reason: `Freshness: created ${ageLabel} ago → ${fmt(score)}` };
}

/** Count of significance signals found in the title (unique, substring-free). */
export function scoreSignificance(
  title: string,
  summary: string | null,
): ScoredCriterion {
  const haystack = `${title} ${summary ?? ""}`.toLowerCase();
  const matched = dedupeSignals(
    SIGNIFICANCE_SIGNALS.filter((signal) => haystack.includes(signal)),
  );
  const score = Math.min(1, 0.2 + 0.2 * matched.length);
  const quoted = matched.length > 0 ? ` ('${matched.join("', '")}')` : "";
  return {
    score,
    reason: `Significance: ${matched.length} signal${matched.length === 1 ? "" : "s"}${quoted} → ${fmt(score)}`,
  };
}

/** Actionable/educational markers plus a bonus for having a description. */
export function scoreUsefulness(
  title: string,
  summary: string | null,
): ScoredCriterion {
  const haystack = `${title} ${summary ?? ""}`.toLowerCase();
  const matched = dedupeSignals(
    USEFULNESS_MARKERS.filter((marker) => haystack.includes(marker)),
  );
  const descriptionBonus = summary && summary.trim().length > 0 ? 0.1 : 0;
  const score = Math.min(1, 0.2 + 0.15 * matched.length + descriptionBonus);
  const quoted = matched.length > 0 ? ` ('${matched.join("', '")}')` : "";
  return {
    score,
    reason: `Usefulness: ${matched.length} actionable marker${matched.length === 1 ? "" : "s"}${quoted}${descriptionBonus ? " + description" : ""} → ${fmt(score)}`,
  };
}

/** 1 minus the topic's highest similarity to the agent's recent post titles. */
export function scoreNovelty(
  title: string,
  recentTitles: readonly string[],
): ScoredCriterion {
  if (recentTitles.length === 0) {
    return { score: 1, reason: "Novelty: no recent posts to compare against → 1.00" };
  }
  const topicTokens = tokenize(title);
  let maxSimilarity = 0;
  let closest: string | null = null;
  for (const recent of recentTitles) {
    const similarity = jaccard(topicTokens, tokenize(recent));
    if (similarity > maxSimilarity) {
      maxSimilarity = similarity;
      closest = recent;
    }
  }
  const score = 1 - maxSimilarity;
  const compared = closest ? `most similar to "${closest}" (${fmt(maxSimilarity)})` : "";
  return { score, reason: `Novelty: ${compared} → ${fmt(score)}` };
}

/** Weighted composite of the five criteria. */
export function compositeScore(criteria: EditorialCriteria): number {
  return (
    EDITORIAL_WEIGHTS.relevance * criteria.relevance +
    EDITORIAL_WEIGHTS.freshness * criteria.freshness +
    EDITORIAL_WEIGHTS.significance * criteria.significance +
    EDITORIAL_WEIGHTS.usefulness * criteria.usefulness +
    EDITORIAL_WEIGHTS.novelty * criteria.novelty
  );
}

/** Priority band for a composite score. */
export function priorityFor(score: number): EditorialPriority {
  if (score >= PRIORITY_BANDS.high) return "high";
  if (score >= PRIORITY_BANDS.medium) return "medium";
  return "low";
}
