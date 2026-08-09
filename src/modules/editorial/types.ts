/**
 * Editorial judgment — shared types and the tunable knobs (weights, gates)
 * that make every decision deterministic and explainable. All criteria scores
 * are normalized to [0, 1].
 */

export type EditorialDecision = "publish" | "reject";

export type EditorialPriority = "high" | "medium" | "low";

/** Per-criterion scores, each in [0, 1]. */
export interface EditorialCriteria {
  /** Overlap between the topic and the persona's domain. */
  relevance: number;
  /** Recency of the topic relative to `now` (age decay). */
  freshness: number;
  /** Strength of significance signals (releases, breakthroughs, numbers…). */
  significance: number;
  /** Actionable/educational signals (guides, benchmarks, code…). */
  usefulness: number;
  /** 1 minus the topic's similarity to the agent's recent post titles. */
  novelty: number;
}

/** The explainable outcome of judging a single topic. */
export interface EditorialVerdict {
  topicId: string;
  /** Topic title copied in for readable audit records. */
  title: string;
  decision: EditorialDecision;
  /** Weighted composite of the criteria, in [0, 1]. */
  score: number;
  priority: EditorialPriority;
  /** One human-readable reason per criterion plus a final decision reason. */
  reasons: string[];
  criteria: EditorialCriteria;
  /** ISO-8601 timestamp of the decision (explicit input → deterministic). */
  evaluatedAt: string;
}

/** Criterion weights — sum to 1. Composite = Σ weight × score. */
export const EDITORIAL_WEIGHTS = {
  relevance: 0.3,
  freshness: 0.15,
  significance: 0.2,
  usefulness: 0.2,
  novelty: 0.15,
} as const;

/** Publish when the composite score meets this threshold. */
export const PUBLISH_SCORE_THRESHOLD = 0.55;

/** Hard gate: below this relevance the topic is rejected regardless of score. */
export const RELEVANCE_GATE = 0.5;

/** Hard gate: below this novelty the topic is rejected as a near-duplicate. */
export const NOVELTY_GATE = 0.25;

/** Priority bands on the composite score. */
export const PRIORITY_BANDS = { high: 0.75, medium: 0.55 } as const;

/** Namespace for rejection audit records in agent memory. */
export const REJECTION_MEMORY_PREFIX = "editorial:reject:";
