import type { Db } from "../../db/connection.js";
import type { Memory, MemoryKind } from "../../types/index.js";

interface MemoryRow {
  id: string;
  agent_id: string;
  kind: MemoryKind;
  key: string;
  content: string;
  metadata: string;
  created_at: string;
}

function toMemory(row: MemoryRow): Memory {
  return {
    id: row.id,
    agentId: row.agent_id,
    kind: row.kind,
    key: row.key,
    content: row.content,
    metadata: JSON.parse(row.metadata) as Record<string, unknown>,
    createdAt: row.created_at,
  };
}

const SELECT_COLUMNS = "id, agent_id, kind, key, content, metadata, created_at";

export interface UpsertMemoryData {
  id: string;
  agentId: string;
  kind: MemoryKind;
  key: string;
  content: string;
  metadata: Record<string, unknown>;
}

/** Upsert by (agent_id, key): a memory is a mutable fact/preference keyed per agent. */
export function upsertMemory(db: Db, data: UpsertMemoryData): Memory {
  const row = db
    .prepare(
      `INSERT INTO memories (id, agent_id, kind, key, content, metadata)
       VALUES (@id, @agentId, @kind, @key, @content, @metadata)
       ON CONFLICT (agent_id, key) DO UPDATE SET
         kind = excluded.kind,
         content = excluded.content,
         metadata = excluded.metadata
       RETURNING ${SELECT_COLUMNS}`,
    )
    .get({
      id: data.id,
      agentId: data.agentId,
      kind: data.kind,
      key: data.key,
      content: data.content,
      metadata: JSON.stringify(data.metadata),
    }) as MemoryRow;
  return toMemory(row);
}

export function getMemory(db: Db, agentId: string, key: string): Memory | null {
  const row = db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM memories WHERE agent_id = ? AND key = ?`)
    .get(agentId, key) as MemoryRow | undefined;
  return row ? toMemory(row) : null;
}

export function listMemoriesByAgent(db: Db, agentId: string): Memory[] {
  const rows = db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM memories WHERE agent_id = ? ORDER BY created_at DESC`)
    .all(agentId) as MemoryRow[];
  return rows.map(toMemory);
}
