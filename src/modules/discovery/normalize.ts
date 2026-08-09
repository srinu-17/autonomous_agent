import type { TopicCandidate } from "./types.js";

const HTML_TAG_RE = /<[^>]*>/g;
const WHITESPACE_RE = /\s+/g;
const TRAILING_PUNCT_RE = /[.!?\s]+$/;
const MAX_SUMMARY_LENGTH = 400;

/**
 * Strip HTML tags and collapse whitespace (RSS descriptions are often HTML).
 * A closing tag can leave a space before punctuation ("<em>x</em>."), which
 * is removed so summaries read naturally.
 */
export function stripHtml(input: string): string {
  return input
    .replace(HTML_TAG_RE, " ")
    .replace(WHITESPACE_RE, " ")
    .replace(/\s+([.,!?;:])/g, "$1")
    .trim();
}

/**
 * Canonical dedupe key: lowercase, single-spaced, trailing punctuation removed.
 * "GPT-5 is out!" and "gpt-5 is out" collapse to the same key.
 */
export function normalizeTitle(title: string): string {
  return title.trim().replace(WHITESPACE_RE, " ").replace(TRAILING_PUNCT_RE, "").toLowerCase();
}

/** Normalize a candidate's free-text fields so output is clean and uniform. */
export function normalizeCandidate(candidate: TopicCandidate): TopicCandidate {
  return {
    ...candidate,
    title: candidate.title.trim().replace(WHITESPACE_RE, " "),
    summary: normalizeSummary(candidate.summary),
  };
}

/** Strip HTML from a summary, collapse whitespace, and cap its length. */
export function normalizeSummary(summary: string | null): string | null {
  if (!summary) return null;
  const cleaned = stripHtml(summary);
  if (!cleaned) return null;
  return cleaned.length > MAX_SUMMARY_LENGTH
    ? `${cleaned.slice(0, MAX_SUMMARY_LENGTH - 1)}…`
    : cleaned;
}

/** Parse any date-ish string to an ISO-8601 UTC string; null when unparseable. */
export function toIsoDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Dedupe a batch of candidates by normalized title, keeping the first
 * occurrence (source order = priority). Empty titles are dropped.
 */
export function dedupeCandidates(candidates: TopicCandidate[]): TopicCandidate[] {
  const seen = new Set<string>();
  const deduped: TopicCandidate[] = [];
  for (const candidate of candidates) {
    const key = normalizeTitle(candidate.title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(candidate);
  }
  return deduped;
}
