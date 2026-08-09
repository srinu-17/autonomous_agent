import type { Db } from "../../db/connection.js";
import { NotFoundError } from "../../lib/errors.js";
import type { Persona } from "../../types/index.js";

interface PersonaRow {
  id: string;
  agent_id: string;
  name: string;
  domain: string;
  description: string | null;
  tone: string | null;
  created_at: string;
}

function toPersona(row: PersonaRow): Persona {
  return {
    id: row.id,
    agentId: row.agent_id,
    name: row.name,
    domain: row.domain,
    description: row.description,
    tone: row.tone,
    createdAt: row.created_at,
  };
}

const SELECT_COLUMNS =
  "id, agent_id, name, domain, description, tone, created_at";

export interface CreatePersonaData {
  id: string;
  agentId: string;
  name: string;
  domain: string;
  description: string | null;
  tone: string | null;
}

export function createPersona(db: Db, data: CreatePersonaData): Persona {
  const row = db
    .prepare(
      `INSERT INTO personas (id, agent_id, name, domain, description, tone)
       VALUES (@id, @agentId, @name, @domain, @description, @tone)
       RETURNING ${SELECT_COLUMNS}`,
    )
    .get(data) as PersonaRow;
  return toPersona(row);
}

export function getPersonaByAgentId(db: Db, agentId: string): Persona | null {
  const row = db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM personas WHERE agent_id = ?`)
    .get(agentId) as PersonaRow | undefined;
  return row ? toPersona(row) : null;
}

export interface UpdatePersonaData {
  name: string;
  domain: string;
  description: string | null;
  tone: string | null;
}

export function updatePersona(
  db: Db,
  personaId: string,
  data: UpdatePersonaData,
): Persona {
  const row = db
    .prepare(
      `UPDATE personas
       SET name = @name, domain = @domain, description = @description, tone = @tone
       WHERE id = @id
       RETURNING ${SELECT_COLUMNS}`,
    )
    .get({ id: personaId, ...data }) as PersonaRow | undefined;
  if (!row) {
    throw new NotFoundError(`Persona not found: ${personaId}`);
  }
  return toPersona(row);
}
