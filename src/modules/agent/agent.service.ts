import { z } from "zod";
import { getDb, type Db } from "../../db/connection.js";
import { NotFoundError } from "../../lib/errors.js";
import { newId } from "../../lib/ids.js";
import type { Post } from "../../types/index.js";
import { createAgent, getAgentById } from "./agent.repository.js";
import { createPersona } from "../persona/persona.repository.js";
import { listPostsByAgent } from "../content/post.repository.js";
import { schedulerService } from "../scheduler/scheduler.service.js";

/**
 * POST /api/agent/init payload — hackathon contract. The persona is a nested
 * object and its name/domain are ALWAYS supplied dynamically by the caller;
 * nothing persona-related is hardcoded anywhere.
 *
 *   { "persona": { "name": string, "domain": string } }
 */
export const initAgentSchema = z.object({
  persona: z.object({
    name: z.string().trim().min(1).max(120),
    domain: z.string().trim().min(1).max(120),
  }),
});

export type InitAgentInput = z.infer<typeof initAgentSchema>;

/** Response contract: only the created agent's id. */
export interface InitAgentResult {
  agentId: string;
}

/**
 * Response contract for GET /api/agent/feed: ONLY the posts array — no
 * agent or persona fields leak through.
 */
export interface AgentFeed {
  posts: Post[];
}

export class AgentService {
  constructor(private readonly db: Db = getDb()) {}

  /**
   * Create an agent + its persona atomically and return only the new agent id
   * (matches the hackathon API contract for /init).
   */
  init(input: InitAgentInput): InitAgentResult {
    const agentId = newId("agt");
    const personaId = newId("prs");

    this.db.transaction(() => {
      createAgent(this.db, {
        id: agentId,
        status: "active",
        config: { initializedAt: new Date().toISOString() },
      });
      createPersona(this.db, {
        id: personaId,
        agentId,
        name: input.persona.name,
        domain: input.persona.domain,
        description: null,
        tone: null,
      });
    })();

    // Kick off the agent's autonomous work: the persistent scheduler will run
    // discover → editorial → generate → publish cycles from now on, without
    // any further human request or frontend activity.
    schedulerService.scheduleAgent(agentId);

    return { agentId };
  }

  /** Feed of an agent's posts, newest first; {"posts": []} when empty. */
  getFeed(agentId: string): AgentFeed {
    const agent = getAgentById(this.db, agentId);
    if (!agent) {
      throw new NotFoundError(`Agent not found: ${agentId}`);
    }
    return { posts: listPostsByAgent(this.db, agentId) };
  }
}

export const agentService = new AgentService();
