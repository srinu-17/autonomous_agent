import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const apiKey = process.env.GEMINI_API_KEY || process.env.LLM_API_KEY || "";
const rawProvider = process.env.LLM_PROVIDER;
const defaultProvider = rawProvider || (apiKey ? "gemini" : "demo");
const defaultBaseUrl =
  process.env.LLM_BASE_URL ||
  (process.env.GEMINI_API_KEY || rawProvider === "gemini" || defaultProvider === "gemini"
    ? "https://generativelanguage.googleapis.com/v1beta/openai/"
    : "https://api.openai.com/v1");
const defaultModel =
  process.env.LLM_MODEL ||
  (process.env.GEMINI_API_KEY || rawProvider === "gemini" || defaultProvider === "gemini"
    ? "gemini-2.5-flash"
    : "gpt-4o-mini");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_PATH: z.string().min(1).default("data/creator.db"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  /** LLM provider for content generation: "none", "openai-compatible", "demo", or "gemini". */
  LLM_PROVIDER: z
    .enum(["none", "openai-compatible", "demo", "gemini"])
    .default(defaultProvider as "none" | "openai-compatible" | "demo" | "gemini"),
  LLM_API_KEY: z.string().default(apiKey),
  LLM_BASE_URL: z.string().default(defaultBaseUrl),
  LLM_MODEL: z.string().default(defaultModel),
  /** Autonomous scheduler: how often the loop polls for due agent cycles (ms). */
  AGENT_SCHEDULER_TICK_MS: z.coerce.number().int().min(100).default(5000),
  /** Autonomous scheduler: default interval between cycles for each agent (ms). */
  AGENT_CYCLE_INTERVAL_MS: z.coerce.number().int().min(100).default(3_600_000),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Parsed, validated environment. Fails fast at startup if a variable is invalid.
 */
export const env: Env = (() => {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `"${issue.path.join(".")}": ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
})();
