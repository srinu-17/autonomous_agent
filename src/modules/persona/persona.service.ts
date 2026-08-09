import { getDb, type Db } from "../../db/connection.js";
import { NotFoundError } from "../../lib/errors.js";
import type { Persona } from "../../types/index.js";
import {
  getPersonaByAgentId,
  updatePersona,
} from "./persona.repository.js";

export interface UpdatePersonaInput {
  name?: string;
  domain?: string;
  description?: string | null;
  tone?: string | null;
}

/** Persona management: read + mutate a persona belonging to an agent. */
export class PersonaService {
  constructor(private readonly db: Db = getDb()) {}

  getByAgentId(agentId: string): Persona {
    const persona = getPersonaByAgentId(this.db, agentId);
    if (!persona) {
      throw new NotFoundError(`Persona not found for agent: ${agentId}`);
    }
    return persona;
  }

  update(agentId: string, patch: UpdatePersonaInput): Persona {
    const existing = this.getByAgentId(agentId);
    return updatePersona(this.db, existing.id, {
      name: patch.name ?? existing.name,
      domain: patch.domain ?? existing.domain,
      description:
        patch.description === undefined ? existing.description : patch.description,
      tone: patch.tone === undefined ? existing.tone : patch.tone,
    });
  }
}

export const personaService = new PersonaService();
