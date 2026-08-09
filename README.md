# Autonomous AI Creator

Hackathon foundation for an autonomous agent that discovers topics, plans
editorial calendars, generates content, and publishes it — driven by a
persona defined at runtime.

> **Phase 1 (this repo):** clean, runnable architecture + persistent DB +
> agent/persona/feed API. No AI behavior, no fake data, no auth yet.
> **Phase 2:** live topic discovery (Prompt 5), deterministic editorial
> judgment (Prompt 6), persona-aware content generation (Prompt 7), the
> persistent autonomous scheduler loop (Prompt 8), memory/continuity
> (Prompt 10), and the live dashboard UI (Prompt 11) are done.

## Stack

- **Node.js 20+** (built/tested on 22), **TypeScript** (strict, ESM)
- **Express 5** — HTTP API
- **better-sqlite3** — persistent SQLite (WAL mode), zero-config
- **zod** — runtime validation (env, request bodies, query params)
- **dotenv** — environment variables
- **tsx** — dev runner (hot reload)
- **node:test** — dependency-free API tests (`npm test`)

## Quick start

```bash
npm install
npm run dev          # dev server on http://localhost:4000 (hot reload)
npm run build        # compile to dist/
npm start            # run the compiled server
npm run typecheck    # tsc --noEmit (src + tests)
npm test             # API contract + module tests (in-memory SQLite)
npm run verify:gemini # live end-to-end check of your LLM config (needs a key)
```

Open **http://localhost:4000** for the dashboard — create a persona, and the
agent's live state (running status, topics, published posts, memory) streams
in automatically.

No `.env` needed to run — everything has safe defaults. Copy `.env.example`
to `.env` to override:

| Variable         | Default           | Description                          |
| ---------------- | ----------------- | ------------------------------------ |
| `NODE_ENV`       | `development`     | `development` \| `test` \| `production` |
| `PORT`           | `4000`            | HTTP port                            |
| `DATABASE_PATH`  | `data/creator.db` | SQLite file (dirs auto-created)      |
| `LOG_LEVEL`      | `info`            | `debug` \| `info` \| `warn` \| `error` |
| `LLM_PROVIDER`   | `none`            | `none` \| `openai-compatible`         |
| `LLM_API_KEY`    | *(empty)*         | Key for the LLM provider (when set)   |
| `LLM_BASE_URL`   | `https://api.openai.com/v1` | OpenAI-compatible base URL    |
| `LLM_MODEL`      | `gpt-4o-mini`     | Model used for generation             |

> **Gemini:** Google's Gemini API exposes an OpenAI-compatible endpoint, so the
> same provider works unchanged — set
> `LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai` and
> `LLM_MODEL=gemini-flash-latest` (the "latest" alias — the now-retired
> `gemini-2.5-flash` is unavailable to new projects), then run
> `npm run verify:gemini` to confirm. The API key lives only in `.env`
> (gitignored) and is never logged or shown in errors.
| `AGENT_SCHEDULER_TICK_MS` | `5000`      | Scheduler poll interval (ms)          |
| `AGENT_CYCLE_INTERVAL_MS` | `3600000`   | Default ms between an agent's cycles  |

## API

### `POST /api/agent/init`

Creates an agent **and** its persona atomically. The persona is a nested
object whose name and domain are supplied by the caller — nothing is
hardcoded.

```bash
curl -X POST http://localhost:4000/api/agent/init \
  -H "Content-Type: application/json" \
  -d '{"persona":{"name":"Nova the Space Writer","domain":"space exploration"}}'
```

Returns **only** the created agent id (HTTP 201):

```json
{ "agentId": "agt_..." }
```

Invalid payloads (missing `persona`, missing `name`/`domain`, wrong shape)
return `400` with `{ "error": { "code": "VALIDATION_ERROR", "message": "..." } }`.

### `GET /api/agent/feed?agentId=...`

Returns **only** the agent's posts, newest first (HTTP 200). Each post
contains exactly five fields: `id`, `createdAt`, `text`, `rationale`,
`sources`. An empty feed returns `{ "posts": [] }`. No agent or persona
fields are included.

```json
{
  "posts": [
    {
      "id": "pst_...",
      "createdAt": "2026-08-08T05:00:00.000Z",
      "text": "Post body text.",
      "rationale": "Why this post was written.",
      "sources": ["https://example.com/source"]
    }
  ]
}
```

```bash
curl "http://localhost:4000/api/agent/feed?agentId=agt_..."
```

### `GET /api/agent/dashboard?agentId=...`

Read-only aggregate backing the dashboard UI (new in Prompt 11). Returns
**only** real, persisted state — identity, autonomous schedule, topic
activity, published posts, and memory/continuity — and never triggers the
pipeline or mutates anything. Unknown agents return `404`, missing `agentId`
returns `400`.

```json
{
  "agent": {
    "agentId": "agt_...",
    "persona": { "name": "...", "domain": "...", "description": null, "tone": null }
  },
  "schedule": {
    "intervalMs": 3600000, "nextRunAt": "...", "lastRunAt": null,
    "lastStatus": null, "lastError": null, "runCount": 0, "running": false
  },
  "topics": {
    "total": 0, "discovered": 0, "discovered24h": 0, "selected": 0,
    "used24h": 0, "rejected24h": 0,
    "byDay": [ { "date": "2026-08-08", "discovered": 0, "rejected": 0 } ]
  },
  "posts": { "published": 0, "drafts": 0, "latest": [] },
  "memory": { "total": 0, "publishedTopics": 0, "rejections": 0, "errors": 0, "cycles": 0 },
  "generatedAt": "..."
}
```

### `GET /health`

Liveness probe: `{"status":"ok","service":"autonomous-ai-creator","uptimeSec":N}`

## Topic discovery (internal service)

`TopicService.discover(agentId)` (backed by `DiscoveryService`) queries live
sources through a pluggable `SourceAdapter` interface:

- **AI-blog RSS/Atom feeds** — OpenAI, Anthropic, DeepMind, Google AI, Hugging
  Face, Meta AI
- **arXiv** — recent `cs.AI` / `cs.LG` preprints (export API, Atom feed)
- **GitHub releases** — Transformers, LangChain, vLLM, PyTorch
- **Hacker News** — top stories, keyword-filtered to AI/tech

Every source is normalized into a uniform `TopicCandidate`, deduplicated by
normalized title (also against topics already stored for the agent), and
persisted with `source='discovery'`. Each source is isolated: a failed feed or
API is logged and reported in the returned `DiscoveryReport` instead of
failing the run. This is an internal service — no endpoint exposes it; it is
wired for the autonomous scheduler loop.

## Editorial judgment (internal service)

`EditorialService.evaluateAgent(agentId)` scores every discovered topic on
five deterministic criteria — relevance to the persona's domain, freshness,
significance, usefulness, and novelty vs. previous content — and returns an
`EditorialVerdict` per topic: `decision` (publish/reject), `score`, `priority`
(high/medium/low), per-criterion scores, and human-readable `reasons`
(weights and gates are documented constants, so any decision can be
re-derived). Novelty compares the candidate against everything the agent has
already covered — recent posts **plus** previously published topics remembered
in memory — so meaningfully similar stories are rejected instead of being
published again across cycles. Relevance matching is robust to how sources
actually write: a curated alias table connects the common abbreviations to
their meanings (`ai` ↔ artificial/intelligence/gpt/chatgpt, `ml` ↔ machine
learning, `llm`, `nlp`, `genai`) and compound tokens are matched too
("machine-learning", "chatgpt"), so an "AI" persona recognizes a "GPT-5 in
ChatGPT" story instead of scoring it off-domain (still fully deterministic
and explainable — it is a fixed table). Publishing verdicts promote the topic
to `selected` (the handoff to content generation); rejected topics are
recorded in the agent's memory as auditable notes. The module never creates
posts, so rejected topics can never enter the published feed. Internal only —
no endpoint.

## Content generation (internal service)

`ContentService.generate(agentId, topicId)` writes a post **only** for a topic
the editorial engine marked `selected`. It builds a persona-aware prompt from
the agent's dynamic persona (name, domain, tone — the voice), instructs the
model to stay on AI/technology and avoid unsupported claims, and requires the
topic's preserved source URL. The prompt is answered by an
environment-configured LLM provider behind a small `LLMProvider` abstraction
(`LLM_PROVIDER=openai-compatible` + `LLM_API_KEY`/`LLM_BASE_URL`/`LLM_MODEL`;
`none` disables generation with a clear error). Output is parsed as strict
JSON (`text`, `rationale`) with a plain-text fallback, and the post is
persisted **only** through the publishing layer's `publishDraft()` —
generation never writes to the posts table itself. Internal only — no
endpoint.

**Provider hardening** — every provider call has a 30s timeout and retries
transient failures (HTTP 408/409/425/429/5xx, network errors, timeouts) up to
2 times with exponential backoff; permanent failures (auth, empty content) fail
fast. The API key is sent only in the `Authorization` header — it is never
logged, hardcoded, or included in error messages (tested).

**Live verification** — `npm run verify:gemini` (`scripts/verify-gemini.ts`)
reads your existing `.env`, pings the configured model, then runs one full
persona-aware generation for a selected topic on an in-memory database and
asserts that the source URL, rationale, and the five feed fields
(`id`, `createdAt`, `text`, `rationale`, `sources`) survive end-to-end. It
prints only non-secret configuration — never the API key.

## Autonomous scheduler (internal service)

`POST /api/agent/init` registers the new agent in the persistent
`agent_schedules` table (interval from `AGENT_CYCLE_INTERVAL_MS`, next run
immediately due), and `SchedulerService.start()` — launched at boot — polls
every `AGENT_SCHEDULER_TICK_MS`. Each due agent runs one full autonomous
cycle, with no further human request or frontend activity:

1. **Discover** live topics (discovery module, source adapters).
2. **Judge** every discovered topic (editorial module; rejections audited in
   memory, winners marked `selected`).
3. **Generate** content for each selected topic (content module, LLM
   provider).
4. **Publish** valid posts (`PublishingService.publish` validates non-empty
   body and flips the post to `published` in the agent's feed).
5. **Record failures without stopping** — per-topic failures are written to
   agent memory (`scheduler:error:...` notes) and the cycle continues; each
   cycle also writes a full audit report (`scheduler:cycle:...` event) with
   counts, and the schedule row records `last_status`/`last_error`.

The schedule is persistent: after every cycle `next_run_at` advances by the
agent's interval, so the loop survives process restarts (and stale in-flight
markers from a crashed run are reclaimed automatically). Overlapping runs for
the same agent are prevented both in-process (a running set) and across
processes (an atomic DB claim on the schedule row). Agents run independently:
one agent's failures never block another. Each successful publish is also
remembered in agent memory (`published:topic:{topicId}`), so later cycles —
even with near-duplicate stories — never publish the same topic twice. Reading
`GET /api/agent/feed` only lists posts — it never triggers the pipeline.

## Agent memory & continuity (internal service)

`MemoryService` is a durable, per-agent key/value store on SQLite (keys are
namespaced by agent, so each agent's memory is isolated and survives process
restarts — it is just rows in the persistent database). It records:

- **Published topics/posts** — after every successful publish the scheduler
  writes a `published:topic:{topicId}` fact (title, post id, sources,
  timestamp); the editorial engine reads these titles when judging novelty,
  which is what stops repeated cycles from republishing the same story.
- **Auditable decisions & failures** — `editorial:reject:{topicId}` verdicts
  (full explainable score/reasons), `scheduler:error:` per-topic failures,
  and `scheduler:cycle:` audit events.

Secrets never enter memory: the configured LLM API key (or any explicitly
configured secret) is scrubbed to `[REDACTED]` at the write boundary, so a
failure message that happens to contain a credential is stored sanitized.

## Dashboard UI (Prompt 11)

A dependency-free, single-page dashboard at **http://localhost:4000/** (static
files in `public/`, served by Express). It talks **only** to the real API:
`POST /api/agent/init` to create a persona and `GET /api/agent/dashboard`
(polled every 8s) for everything else — no fake posts, no hardcoded
statistics. It shows:

- **Agent identity** — persona name, domain, tone.
- **Autonomous status** — running/awaiting/failed pill, cycle countdown, cycle
  interval, last cycle time, and the last error (if any).
- **Latest published posts** — each with its text, rationale, and source
  links, with expand/collapse for long posts.
- **Recent topic counts** — discovered (24h), selected (generation queue),
  published total, rejected (24h), plus a 7-day discovered-vs-rejected chart.
- **Memory & continuity indicators** — published stories remembered, rejections
  audited, failures recorded, cycle events.

Loading skeletons, per-section empty states, an error banner with retry, and a
responsive layout (mobile → 1 column) round it out.

## Project layout

```
src/
  index.ts                 # bootstrap: env → db → migrate → listen → graceful shutdown
  app.ts                   # Express app assembly (separated for testability)
  config/env.ts            # zod-validated environment
  db/
    connection.ts          # SQLite singleton (WAL, FK on), Db type
    schema.ts              # idempotent CREATE TABLE IF NOT EXISTS + column migration
  lib/
    errors.ts              # AppError hierarchy (→ structured HTTP errors)
    logger.ts              # leveled logger (LOG_LEVEL)
    ids.ts                 # prefixed ids (agt_..., prs_..., pst_...)
    handler.ts             # async route wrapper
    validate.ts            # zod parse → ValidationError
  middleware/              # request logging, 404, error handler
  routes/                  # central router; agent routes only (no extra public endpoints)
  modules/                 # one folder per capability (repo + service)
    agent/                 # agent lifecycle + feed
    dashboard/             # read-only aggregate for the dashboard UI (Prompt 11)
    persona/               # persona CRUD (dynamic name/domain)
    topic/                 # INTERNAL service — manual topics + discover() entry point
    discovery/             # INTERNAL service — live topic discovery (source adapters)
    editorial/             # INTERNAL service — deterministic publish/reject judgment
    memory/                # INTERNAL service — per-agent keyed memory (upsert)
    content/               # INTERNAL service — persona-aware generation (LLM provider)
    publishing/            # INTERNAL service — the only writer of posts (publishDraft/publish)
    scheduler/             # INTERNAL service — autonomous loop (persistent per-agent schedules)
      agentSchedule.repository.ts  # agent_schedules persistence + claim/release
  types/index.ts           # shared domain types
test/
  api.test.ts              # API contract tests (node:test + fetch)
  discovery.test.ts        # discovery pipeline tests (stubbed fetch, no network)
  editorial.test.ts        # editorial judgment tests (deterministic timestamps)
  content.test.ts          # content generation tests (fake LLM provider)
  scheduler.test.ts        # scheduler tests (cycles, recovery, overlap, multi-agent)
  llm.test.ts              # provider tests (timeout, retries, errors, key secrecy)
  memory.test.ts           # memory tests (isolation, restart persistence, redaction)
public/
  index.html               # dashboard UI shell (setup + dashboard views)
  styles.css               # dark responsive design system
  app.js                   # polling client (init + dashboard API only)
scripts/
  verify-gemini.ts         # live end-to-end LLM config check (npm run verify:gemini)
PROMPTS.md                 # AI usage log (Prompts 1–12 recorded)
```

Discovery, memory, topic, editorial, content, publishing, and scheduler are
internal services — they are not exposed as HTTP endpoints.

## Database

SQLite at `DATABASE_PATH` (default `data/creator.db`), WAL journaling,
foreign keys enforced. Tables: `agents`, `personas`, `topics`, `memories`,
`posts`, `schedule_jobs`, `agent_schedules` — each with an index on its hot
query path. Schema bootstrap is idempotent (`CREATE TABLE IF NOT EXISTS`);
missing columns on pre-existing databases are added non-destructively at
startup.

## Error handling & logging

- Known errors return `{ "error": { "code", "message" } }` with a proper
  status (400 validation, 404 missing agent/route, 501 not-yet-implemented,
  400 malformed JSON).
- Unexpected errors → 500 with a generic message; full detail goes to the log.
- Every request is logged with method, path, status, and duration; the DB
  connection and server lifecycle log at startup/shutdown.
#   A u t o n o m o u s - A I - C r e a t o r  
 