import type { Topic } from "../../types/index.js";

export interface ParsedGenerationOutput {
  text: string;
  rationale: string;
}

const JSON_FENCE_RE = /^```(?:json)?\s*([\s\S]*?)\s*```$/;

/**
 * Parse the provider's raw output into { text, rationale }. Prefers strict
 * JSON (with or without a ```json fence); falls back to treating the whole
 * output as text with a deterministic rationale when the model ignores the
 * JSON instruction. Throws on empty output.
 */
export function parseGenerationOutput(raw: string, topic: Topic): ParsedGenerationOutput {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("LLM provider returned empty output");
  }

  const maybeJson = extractJson(trimmed);
  if (maybeJson) {
    try {
      const parsed = JSON.parse(maybeJson) as { text?: unknown; rationale?: unknown };
      if (typeof parsed.text === "string" && parsed.text.trim().length > 0) {
        return {
          text: parsed.text.trim(),
          rationale:
            typeof parsed.rationale === "string" && parsed.rationale.trim().length > 0
              ? parsed.rationale.trim()
              : defaultRationale(topic),
        };
      }
    } catch {
      // Not JSON — fall through to plain-text handling.
    }
  }
  return { text: trimmed, rationale: defaultRationale(topic) };
}

/**
 * Locate a JSON object in the provider's output: an exact or fenced object
 * first, then the first "{...}" span anywhere in the text (tolerates prose
 * wrapped around the JSON). Returns null when there is no JSON to parse.
 */
function extractJson(raw: string): string | null {
  const fenced = JSON_FENCE_RE.exec(raw);
  const fencedBody = fenced?.[1]?.trim();
  if (fencedBody) return fencedBody;

  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start !== -1 && end > start) {
    return raw.slice(start, end + 1);
  }
  return null;
}

function defaultRationale(topic: Topic): string {
  return `Generated from the selected topic: ${topic.title}`;
}
