import type { Db } from "../../db/connection.js";
import type { Agent, AgentStatus } from "../../types/index.js";

interface AgentRow {
  id: string;
  status: AgentStatus;
  config: string;
  created_at: string;
  updated_at: string;
}

function toAgent(row: AgentRow): Agent {
  return {
    id: row.id,
    status: row.status,
    config: JSON.parse(row.config) as Record<string, unknown>,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SELECT_COLUMNS = "id, status, config, created_at, updated_at";

export interface CreateAgentData {
  id: string;
  status: AgentStatus;
  config: Record<string, unknown>;
}

export function createAgent(db: Db, data: CreateAgentData): Agent {
  const row = db
    .prepare(
      `INSERT INTO agents (id, status, config)
       VALUES (@id, @status, @config)
       RETURNING ${SELECT_COLUMNS}`,
    )
    .get({
      id: data.id,
      status: data.status,
      config: JSON.stringify(data.config),
    }) as AgentRow;
  return toAgent(row);
}

export function getAgentById(db: Db, id: string): Agent | null {
  const row = db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM agents WHERE id = ?`)
    .get(id) as AgentRow | undefined;
  return row ? toAgent(row) : null;
}
