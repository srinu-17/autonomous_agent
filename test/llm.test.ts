/**
 * OpenAI-compatible provider tests: timeouts, retries, HTTP errors, empty and
 * non-JSON responses, missing API key, and — critically — that the API key
 * never leaks into error messages. Uses an injected fake fetch; no network.
 *
 * Env is set before importing app modules so nothing touches the on-disk DB.
 */
process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "error";
process.env.DATABASE_PATH = ":memory:";

import assert from "node:assert/strict";
import { test } from "node:test";

const { OpenAiCompatibleProvider } = await import(
  "../src/modules/content/llm/openai-compatible.js"
);

// A distinctive key so we can prove it never shows up in error messages.
const API_KEY = "sk-gemini-secret-abc123-do-not-leak";
const BASE_URL = "https://api.example.com/v1";
const MODEL = "gemini-test-flash";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

interface RecordedRequest {
  url: string;
  init: RequestInit;
}

/**
 * Fake fetch that records each request and answers per call. `handler` can
 * return a Response or throw (to simulate a network failure).
 */
function fakeFetch(
  handler: (call: number, init: RequestInit) => Response | Promise<Response>,
): { fetchImpl: typeof fetch; calls: RecordedRequest[] } {
  const calls: RecordedRequest[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return handler(calls.length - 1, init ?? {});
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function makeProvider(
  overrides: Partial<ConstructorParameters<typeof OpenAiCompatibleProvider>[0]> = {},
) {
  return new OpenAiCompatibleProvider({
    baseUrl: BASE_URL,
    apiKey: API_KEY,
    model: MODEL,
    retryDelayMs: 1,
    maxRetries: 2,
    ...overrides,
  });
}

const REQ = { system: "You are a test.", user: "Say OK." };

// --- Happy path --------------------------------------------------------------

test("complete() returns the assistant content and sends a well-formed request", async () => {
  const { fetchImpl, calls } = fakeFetch(() =>
    jsonResponse({ choices: [{ message: { content: "Hello from the model." } }] }),
  );
  const provider = makeProvider({ fetchImpl });

  const out = await provider.complete(REQ);
  assert.equal(out, "Hello from the model.");

  assert.equal(calls.length, 1);
  const { url, init } = calls[0]!;
  assert.equal(url, `${BASE_URL}/chat/completions`);
  assert.equal(init.method, "POST");
  const headers = init.headers as Record<string, string>;
  assert.equal(headers["Authorization"], `Bearer ${API_KEY}`);
  const body = JSON.parse(String(init.body)) as {
    model: string;
    messages: Array<{ role: string; content: string }>;
  };
  assert.equal(body.model, MODEL);
  assert.equal(body.messages[0]?.role, "system");
  assert.equal(body.messages[0]?.content, REQ.system);
  assert.equal(body.messages[1]?.role, "user");
  assert.equal(body.messages[1]?.content, REQ.user);
});

test("complete() tolerates a trailing slash on the base URL", async () => {
  const { fetchImpl, calls } = fakeFetch(() =>
    jsonResponse({ choices: [{ message: { content: "OK" } }] }),
  );
  const provider = makeProvider({ baseUrl: "https://api.example.com/v1/", fetchImpl });
  await provider.complete(REQ);
  assert.equal(calls[0]?.url, "https://api.example.com/v1/chat/completions");
  assert.ok(!calls[0]?.url.includes("//chat"));
});

// --- Missing key -------------------------------------------------------------

test("complete() fails loudly with a clear message when the API key is missing", async () => {
  const { fetchImpl, calls } = fakeFetch(() =>
    jsonResponse({ choices: [{ message: { content: "OK" } }] }),
  );
  const provider = makeProvider({ apiKey: "   ", fetchImpl });
  await assert.rejects(provider.complete(REQ), /LLM_API_KEY is required/);
  assert.equal(calls.length, 0); // no request was attempted
});

// --- HTTP errors -------------------------------------------------------------

test("complete() does not retry auth errors (401) and reports the status", async () => {
  const { fetchImpl, calls } = fakeFetch(() =>
    new Response('{"error":{"message":"Invalid API key"}}', { status: 401 }),
  );
  const provider = makeProvider({ fetchImpl });
  await assert.rejects(provider.complete(REQ), /LLM provider HTTP 401/);
  assert.equal(calls.length, 1); // no retry for 4xx auth failures
});

test("complete() retries transient 5xx errors and eventually fails", async () => {
  const { fetchImpl, calls } = fakeFetch(() => new Response("boom", { status: 503 }));
  const provider = makeProvider({ fetchImpl });
  await assert.rejects(provider.complete(REQ), /LLM provider HTTP 503/);
  assert.equal(calls.length, 3); // initial attempt + 2 retries
});

test("complete() succeeds after a transient 500 (flaky gateway)", async () => {
  const { fetchImpl, calls } = fakeFetch((call) => {
    if (call === 0) return new Response("retry me", { status: 500 });
    return jsonResponse({ choices: [{ message: { content: "Recovered." } }] });
  });
  const provider = makeProvider({ fetchImpl });
  const out = await provider.complete(REQ);
  assert.equal(out, "Recovered.");
  assert.equal(calls.length, 2);
});

test("complete() retries rate limits (429) and succeeds when the quota frees up", async () => {
  const { fetchImpl, calls } = fakeFetch((call) => {
    if (call < 2) return jsonResponse({ error: { message: "rate limited" } }, 429);
    return jsonResponse({ choices: [{ message: { content: "Finally." } }] });
  });
  const provider = makeProvider({ fetchImpl });
  const out = await provider.complete(REQ);
  assert.equal(out, "Finally.");
  assert.equal(calls.length, 3);
});

// --- Network / timeout -------------------------------------------------------

test("complete() retries network failures and reports a clear error", async () => {
  const { fetchImpl, calls } = fakeFetch(() => {
    throw new TypeError("fetch failed");
  });
  const provider = makeProvider({ fetchImpl });
  await assert.rejects(provider.complete(REQ), /LLM provider request failed: fetch failed/);
  assert.equal(calls.length, 3);
});

test("complete() reports a clear timeout error when the request exceeds timeoutMs", async () => {
  // A fetch that never resolves but rejects with a TimeoutError when the
  // provider's AbortSignal.timeout fires — exactly what Node's fetch does.
  // AbortSignal.timeout's internal timer is unref'd, so keep the loop alive
  // with our own handle until the abort actually fires (like a real socket).
  const { fetchImpl } = fakeFetch((_call, init) =>
    new Promise<Response>((_resolve, reject) => {
      const keepAlive = setTimeout(() => {}, 1000);
      init.signal?.addEventListener("abort", () => {
        clearTimeout(keepAlive);
        reject(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
      });
    }),
  );
  const provider = makeProvider({ fetchImpl, timeoutMs: 20 });
  await assert.rejects(provider.complete(REQ), /LLM provider timed out after 20ms/);
});

// --- Malformed responses -----------------------------------------------------

test("complete() rejects a non-JSON response body", async () => {
  const { fetchImpl } = fakeFetch(() => new Response("<html>not json</html>", { status: 200 }));
  const provider = makeProvider({ fetchImpl });
  await assert.rejects(provider.complete(REQ), /non-JSON response/);
});

test("complete() rejects empty assistant content", async () => {
  const { fetchImpl } = fakeFetch(() =>
    jsonResponse({ choices: [{ message: { content: "  " } }] }),
  );
  const provider = makeProvider({ fetchImpl });
  await assert.rejects(provider.complete(REQ), /empty content/);
});

test("complete() rejects a response with no usable choices content", async () => {
  const { fetchImpl } = fakeFetch(() => jsonResponse({}));
  const provider = makeProvider({ fetchImpl });
  await assert.rejects(provider.complete(REQ), /empty content/);
});

// --- Key secrecy -------------------------------------------------------------

test("error messages never contain the API key", async () => {
  const cases: Array<{
    name: string;
    fetchImpl: typeof fetch;
    extra?: Partial<ConstructorParameters<typeof OpenAiCompatibleProvider>[0]>;
  }> = [
    {
      name: "auth error whose body echoes the key",
      fetchImpl: fakeFetch(() =>
        new Response(JSON.stringify({ error: { message: `bad key ${API_KEY}` } }), { status: 401 }),
      ).fetchImpl,
    },
    {
      name: "server error",
      fetchImpl: fakeFetch(() => new Response("boom", { status: 503 })).fetchImpl,
    },
    {
      name: "network failure",
      fetchImpl: fakeFetch(() => {
        throw new TypeError(`connect failed with ${API_KEY}`);
      }).fetchImpl,
    },
    {
      name: "timeout",
      fetchImpl: fakeFetch((_call, init) =>
        new Promise<Response>((_resolve, reject) => {
          const keepAlive = setTimeout(() => {}, 1000);
          init.signal?.addEventListener("abort", () => {
            clearTimeout(keepAlive);
            reject(new DOMException(`aborted with ${API_KEY}`, "TimeoutError"));
          });
        }),
      ).fetchImpl,
      extra: { timeoutMs: 20 },
    },
  ];

  for (const c of cases) {
    const provider = makeProvider({ fetchImpl: c.fetchImpl, ...c.extra });
    await assert.rejects(
      provider.complete(REQ),
      (err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        assert.ok(
          !message.includes(API_KEY),
          `[${c.name}] error message leaked the API key: ${message}`,
        );
        return true;
      },
      `expected [${c.name}] to reject`,
    );
  }
});
