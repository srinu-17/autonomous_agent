import { env, type Env } from "../../../config/env.js";
import { logger } from "../../../lib/logger.js";
import { DemoProvider } from "./demo.js";
import { OpenAiCompatibleProvider } from "./openai-compatible.js";
import type { LLMProvider } from "./types.js";

/**
 * A provider wrapper that delegates to a primary LLM provider (e.g. OpenAI-compatible / Gemini)
 * and safely falls back to a demo provider if the primary provider fails (e.g., rate-limited, quota exceeded, invalid key, or network error).
 */
export class FallbackLlmProvider implements LLMProvider {
  readonly name: string;

  constructor(
    private readonly primary: LLMProvider,
    private readonly fallback: LLMProvider = new DemoProvider(),
  ) {
    this.name = primary.name;
  }

  async complete(request: { system: string; user: string }): Promise<string> {
    try {
      return await this.primary.complete(request);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      logger.warn("Primary LLM provider failed, falling back to demo provider", {
        provider: "demo",
        fallback: true,
        reason,
      });
      return await this.fallback.complete(request);
    }
  }
}

/**
 * Build the LLM provider from the environment.
 * If external provider fails or has no key, gracefully falls back to DemoProvider so topics
 * can still be generated and published reliably.
 */
export function createLlmProvider(
  cfg: Pick<Env, "LLM_PROVIDER" | "LLM_API_KEY" | "LLM_BASE_URL" | "LLM_MODEL"> = env,
): LLMProvider {
  const apiKey = (cfg.LLM_API_KEY || process.env.GEMINI_API_KEY || "").trim();

  switch (cfg.LLM_PROVIDER) {
    case "gemini":
    case "openai-compatible": {
      if (!apiKey) {
        logger.warn("LLM API key not configured, using demo provider fallback", {
          provider: "demo",
          fallback: true,
          reason: "external LLM unavailable",
        });
        return new DemoProvider();
      }
      const primary = new OpenAiCompatibleProvider({
        baseUrl: cfg.LLM_BASE_URL || "https://generativelanguage.googleapis.com/v1beta/openai/",
        apiKey,
        model: cfg.LLM_MODEL || "gemini-2.5-flash",
      });
      return new FallbackLlmProvider(primary, new DemoProvider());
    }
    case "demo":
      return new DemoProvider();
    default: {
      if (apiKey) {
        const primary = new OpenAiCompatibleProvider({
          baseUrl: cfg.LLM_BASE_URL || "https://generativelanguage.googleapis.com/v1beta/openai/",
          apiKey,
          model: cfg.LLM_MODEL || "gemini-2.5-flash",
        });
        return new FallbackLlmProvider(primary, new DemoProvider());
      }
      logger.info("Using demo LLM provider", { provider: "demo", fallback: false });
      return new DemoProvider();
    }
  }
}
