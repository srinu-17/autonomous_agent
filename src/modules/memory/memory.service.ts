import { env } from "../../config/env.js";
import { getDb, type Db } from "../../db/connection.js";
import { newId } from "../../lib/ids.js";
import type { Memory, MemoryKind } from "../../types/index.js";
import {
  getMemory,
  listMemoriesByAgent,
  upsertMemory,
} from "./memory.repository.js";

export interface AddMemoryInput {
  agentId: string;
  kind: MemoryKind;
  key: string;
  content: string;
  metadata?: Record<string, unknown>;
}

/**
 * Memory namespace for the durable record of everything an agent published.
 * Editorial reads these titles (plus the posts table) when judging novelty,
 * so an agent never repeats topics it has already covered — even across
 * restarts. Scheduler writes these after each successful publish.
 */
export const PUBLISHED_MEMORY_PREFIX = "published:topic:";

/**
 * Agent memory: an append/upsert store of durable facts, preferences, and
 * notes. Keys are namespaced per agent so each agent has its own memory.
 *
 * Secrets are scrubbed at the write boundary: if the configured LLM API key
 * ever shows up in a note (e.g. inside a failure message), it is replaced
 * with "[REDACTED]" before persistence so memory never stores credentials.
 * Pass an explicit `secret` in tests; production defaults to LLM_API_KEY.
 */
export class MemoryService {
  constructor(
    private readonly db: Db = getDb(),
    private readonly secret: string = env.LLM_API_KEY,
  ) {}

  add(input: AddMemoryInput): Memory {
    return upsertMemory(this.db, {
      id: newId("mem"),
      agentId: input.agentId,
      kind: input.kind,
      key: input.key,
      content: this.redact(input.content),
      metadata: this.redactMetadata(input.metadata ?? {}),
    });
  }

  /** Replace any occurrence of the configured secret with a redaction marker. */
  private redact(value: string): string {
    if (!this.secret || !value.includes(this.secret)) return value;
    return value.split(this.secret).join("[REDACTED]");
  }

  private redactMetadata(metadata: Record<string, unknown>): Record<string, unknown> {
    const safe: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(metadata)) {
      safe[key] = typeof value === "string" ? this.redact(value) : value;
    }
    return safe;
  }

  get(agentId: string, key: string): Memory | null {
    return getMemory(this.db, agentId, key);
  }

  listByAgent(agentId: string): Memory[] {
    return listMemoriesByAgent(this.db, agentId);
  }
}

export const memoryService = new MemoryService();
