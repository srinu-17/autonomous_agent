import { randomUUID } from "node:crypto";

/**
 * Prefixed, URL-safe-ish unique id, e.g. newId("agt") -> "agt_9f3c...".
 * Keeps ids readable when they show up in logs or API responses.
 */
export function newId(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}
