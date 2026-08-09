import { Router } from "express";
import { z } from "zod";
import { handler } from "../lib/handler.js";
import { validate } from "../lib/validate.js";
import { AgentService, initAgentSchema } from "../modules/agent/agent.service.js";
import { dashboardService } from "../modules/dashboard/dashboard.service.js";

const feedQuerySchema = z.object({
  agentId: z.string().trim().min(1).max(200),
});

export function createAgentRouter(agentService: AgentService): Router {
  const router = Router();

  /**
   * POST /api/agent/init
   * Body: { "persona": { "name": string, "domain": string } }
   * Creates an agent + persona atomically. Returns 201 with:
   *   { "agentId": "agt_..." }
   * Persona data is always dynamic — it comes from this request body,
   * never from code.
   */
  router.post(
    "/init",
    handler((req, res) => {
      const input = validate(initAgentSchema, req.body);
      res.status(201).json(agentService.init(input));
    }),
  );

  /**
   * GET /api/agent/feed?agentId=...
   * Returns ONLY: { "posts": [ { "id", "createdAt", "text", "rationale",
   * "sources" } ] } — newest first, {"posts":[]} when empty. No agent or
   * persona fields in the response.
   */
  router.get(
    "/feed",
    handler((req, res) => {
      const { agentId } = validate(feedQuerySchema, req.query);
      res.json(agentService.getFeed(agentId));
    }),
  );

  /**
   * GET /api/agent/dashboard?agentId=...
   * Read-only aggregate for the dashboard UI: agent/persona identity, the
   * autonomous schedule (running state, last cycle, last error), recent topic
   * activity, published post counts + latest posts, and memory/continuity
   * indicators. Never mutates state and never triggers the pipeline. This is
   * the only new endpoint (Prompt 11); /init, /feed, and /health are
   * unchanged, and this endpoint never runs discovery or a cycle.
   */
  router.get(
    "/dashboard",
    handler((req, res) => {
      const { agentId } = validate(feedQuerySchema, req.query);
      res.json(dashboardService.getDashboard(agentId));
    }),
  );

  return router;
}
