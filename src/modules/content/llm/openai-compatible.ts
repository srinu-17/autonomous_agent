import type { LLMProvider } from "./types.js";

export interface OpenAiCompatibleConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Per-request timeout (ms). Defaults to 30s. */
  timeoutMs?: number;
  /** Retries for transient failures (network, timeout, 408/429/5xx). Default 2. */
  maxRetries?: number;
  /** Base backoff between retries (ms); doubles per attempt. Default 300. */
  retryDelayMs?: number;
  /** Injectable fetch — defaults to the global fetch; lets tests stub the network. */
  fetchImpl?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 300;

/** HTTP statuses worth retrying (transient gateway/rate-limit errors). */
const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

interface ChatResponse {
  choices?: Array<{ message?: { content?: unknown } }>;
}

/**
 * A provider-call failure. Carries the HTTP status when the gateway answered
 * and an explicit `retryable` flag so the retry policy can tell transient
 * errors (retry) from permanent ones (auth, bad request, empty content)
 * without ever touching the API key.
 */
class LlmCallError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "LlmCallError";
  }
}

function isRetryable(error: unknown): boolean {
  if (error instanceof LlmCallError) {
    return error.retryable;
  }
  // fetch network failures surface as TypeError; aborts as TimeoutError.
  return error instanceof TypeError || error instanceof Error && error.name === "TimeoutError";
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * OpenAI-compatible chat-completions provider (works with OpenAI and any
 * OpenAI-compatible gateway, including Google Gemini's OpenAI-compatible
 * endpoint at https://generativelanguage.googleapis.com/v1beta/openai).
 * Uses Node's built-in fetch (injectable for tests). A missing API key fails
 * loudly at call time so a misconfigured env never crashes boot.
 *
 * The API key is only ever sent in the Authorization header — it is never
 * logged, included in error messages, or printed by any tooling.
 */
export class OpenAiCompatibleProvider implements LLMProvider {
  readonly name = "openai-compatible";

  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryDelayMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly config: OpenAiCompatibleConfig) {
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = config.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.retryDelayMs = config.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async complete(request: { system: string; user: string }): Promise<string> {
    const { apiKey } = this.config;
    if (!apiKey.trim()) {
      throw new Error("LLM provider misconfigured: LLM_API_KEY is required");
    }

    for (let attempt = 0; ; attempt++) {
      try {
        return await this.requestOnce(request);
      } catch (error) {
        if (!isRetryable(error) || attempt >= this.maxRetries) {
          throw this.describe(error);
        }
        // Exponential backoff with jitter so concurrent agents don't hit the
        // gateway in lockstep.
        await sleep(this.retryDelayMs * 2 ** attempt * (0.5 + Math.random() * 0.5));
      }
    }
  }

  private async requestOnce(request: { system: string; user: string }): Promise<string> {
    const { baseUrl, model, apiKey } = this.config;
    const res = await this.fetchImpl(
      `${baseUrl.replace(/\/+$/, "")}/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.7,
          messages: [
            { role: "system", content: request.system },
            { role: "user", content: request.user },
          ],
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      },
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new LlmCallError(
        `LLM provider HTTP ${res.status}${detail ? `: ${this.redact(detail).slice(0, 300)}` : ""}`,
        res.status,
        RETRYABLE_STATUS.has(res.status),
      );
    }
    const data = (await res.json().catch(() => {
      throw new LlmCallError("LLM provider returned a non-JSON response", 200, false);
    })) as ChatResponse;
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== "string" || content.trim().length === 0) {
      throw new LlmCallError("LLM provider returned empty content", 200, false);
    }
    return content;
  }

  /** Turn low-level errors into stable, key-free messages. */
  private describe(error: unknown): Error {
    if (error instanceof LlmCallError) return error;
    if (error instanceof Error && error.name === "TimeoutError") {
      return new Error(
        `LLM provider timed out after ${this.timeoutMs}ms (provider: ${this.name}, model: ${this.config.model})`,
      );
    }
    const message = error instanceof Error ? error.message : String(error);
    return new Error(`LLM provider request failed: ${this.redact(message)}`);
  }

  /** Scrub the API key from anything that could end up in an error message. */
  private redact(value: string): string {
    const { apiKey } = this.config;
    return apiKey && value.includes(apiKey) ? value.split(apiKey).join("[REDACTED]") : value;
  }
}
