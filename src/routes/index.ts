import { Router } from "express";
import { agentService } from "../modules/agent/agent.service.js";
import { createAgentRouter } from "./agent.routes.js";

/** Mounts all versioned API routers under /api. */
export function createApiRouter(): Router {
  const api = Router();
  api.use("/agent", createAgentRouter(agentService));
  // Future modules mount here: api.use("/topic", ...), api.use("/memory", ...), etc.
  return api;
}
