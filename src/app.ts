import express from "express";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { env } from "./config/env.js";
import { errorHandler } from "./middleware/error.js";
import { notFoundHandler } from "./middleware/notFound.js";
import { requestLogger } from "./middleware/requestLog.js";
import { createApiRouter } from "./routes/index.js";

/**
 * Root-relative dashboard UI directory. Resolves the same way from src/ (tsx)
 * and dist/ (compiled), so `public/` is served in dev and production.
 */
const publicDir = fileURLToPath(new URL("../public", import.meta.url));

/** Assemble the Express app (kept separate from the server for testability). */
export function createApp(): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json());
  app.use(requestLogger());

  app.get("/health", (_req, res) => {
    const isLlmConfigured =
      env.LLM_PROVIDER === "demo" ||
      (env.LLM_PROVIDER !== "none" && Boolean(env.LLM_API_KEY || process.env.GEMINI_API_KEY));

    res.json({
      status: "ok",
      service: "autonomous-ai-creator",
      uptimeSec: Math.round(process.uptime()),
      llm: {
        provider: env.LLM_PROVIDER,
        model: env.LLM_MODEL,
        configured: isLlmConfigured,
      },
    });
  });

  // Dashboard UI (Prompt 11): static assets plus the /dashboard route.
  app.use(express.static(publicDir));
  app.get("/dashboard", (_req, res) => {
    res.sendFile(join(publicDir, "index.html"));
  });

  app.use("/api", createApiRouter());

  app.use(notFoundHandler());
  app.use(errorHandler());
  return app;
}
