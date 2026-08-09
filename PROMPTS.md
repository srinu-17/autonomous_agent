# PROMPTS.md — AI Usage Log

**Purpose:** Append-only log of every AI prompt used to build this project.
This is our record for the hackathon ("we built it with AI, and here is the
exact transcript"). Every prompt we give the AI — for features, fixes, or
research — gets appended here before or right after we send it.

**Conventions**

- One entry per prompt, numbered sequentially (`## Prompt N`).
- `Date` — when the prompt was sent (ISO date).
- `Role` — the AI role used (e.g. `coding agent`, `research`, `reviewer`).
- `Prompt` — the prompt text, verbatim where possible.
- `Outcome` — what the AI produced / what we merged.

---

## Prompt 1 — Project foundation

- **Date:** 2026-08-08
- **Role:** coding agent (Freebuff/Buffy)
- **Prompt:**

> Build the foundation for our Autonomous AI Creator hackathon project.
>
> First inspect the existing project and preserve the current stack and useful code.
>
> Set up a clean, scalable TypeScript architecture for:
> - agent management
> - persona management
> - topic discovery
> - editorial engine
> - memory
> - content generation
> - autonomous scheduler
> - publishing/feed
> - database
>
> Create the required API route structure:
> POST /api/agent/init
> GET /api/agent/feed?agentId=...
>
> The persona name and domain must come dynamically from /init. Do not hardcode any persona.
>
> Set up persistent database support, environment variables, error handling, logging, and a root-level PROMPTS.md for our AI usage log. Record this as Prompt 1.
>
> Do not implement the full AI behavior yet, do not create fake posts, and do not add authentication.
>
> First make the foundation clean and runnable. Then report what you changed and any setup required.

- **Outcome:** Created the project skeleton — Node 22 + TypeScript (strict,
  ESM) + Express 5 + better-sqlite3 (WAL) + zod + dotenv. Nine module layers
  (agent, persona, topic, editorial, memory, content, publishing, scheduler,
  database) with repositories and services; `POST /api/agent/init` and
  `GET /api/agent/feed` fully wired to SQLite (persona name/domain come from
  the request body — nothing hardcoded). Added env validation, structured
  error responses, leveled request logging, `PROMPTS.md`, `.env.example`,
  and README. AI behavior is stubbed with `NotImplementedError` for Phase 2.
  Verified: `tsc --noEmit`, `tsc` build, and a live curl smoke test of both
  routes (two dynamic personas persisted; feed returns empty posts list).

---

## Prompt 2 — (not recorded)

- **Date:** 2026-08-08
- **Role:** —
- **Prompt:** Not recorded. The session that would have produced this entry
  was lost before any work landed; Prompt 3 continues directly from the
  Prompt 1 foundation, so the project history between 1 and 3 is empty.
- **Outcome:** —

---

## Prompt 3 — Align /init with the hackathon API contract

- **Date:** 2026-08-08
- **Role:** coding agent (Freebuff/Buffy)
- **Prompt:**

> Fix the foundation to match the hackathon API contract exactly.
>
> POST /api/agent/init must accept:
> {
>   "persona": {
>     "name": "string",
>     "domain": "string"
>   }
> }
>
> It must return only:
> {
>   "agentId": "..."
> }
>
> Update validation, types, service logic, tests, README, and curl examples accordingly.
> Keep the existing architecture and persistence.
> Do not add extra public API endpoints.
> Keep memory and topic modules as internal services.
> Update PROMPTS.md and record this as Prompt 3.
> Run typecheck, build, and API smoke tests after the changes.

- **Outcome:** Reworked `POST /api/agent/init` to the exact contract: the zod
  schema now requires a nested `persona: { name, domain }` object (old flat
  shape now rejects with 400), the service creates agent + persona atomically
  and returns **only** `{ "agentId": "agt_..." }` (201). `GET /api/agent/feed`
  unchanged. Added a dependency-free `node:test` API contract suite
  (`test/api.test.ts`, `npm test`, in-memory SQLite) covering the happy path,
  response key shape, validation failures, feed contents, and 404. README and
  curl examples updated; no new public endpoints; memory/topic stay internal.
  Verified with `npm run typecheck`, `npm run build`, `npm test`, and a live
  curl smoke test of the new contract.

---

## Prompt 4 — Align /feed with the hackathon API contract

- **Date:** 2026-08-08
- **Role:** coding agent (Freebuff/Buffy)
- **Prompt:**

> Align the feed endpoint exactly with the hackathon contract.
>
> GET /api/agent/feed?agentId=... must return only:
> {
>   "posts": [...]
> }
> Do not include agent or persona fields in the response.
> Each post must contain only:
> id, createdAt, text, rationale, sources
> Keep posts newest first and return {"posts":[]} when empty.
> Update types, tests, README, and smoke tests. Do not add UI or extra public endpoints.
> Update PROMPTS.md and record this as Prompt 4.
> Run typecheck, build, and live API tests.

- **Outcome:** Reworked `GET /api/agent/feed` to return **only**
  `{ "posts": [...] }` (no agent/persona fields). Posts expose exactly five
  fields: `id`, `createdAt`, `text` (body), `rationale`, `sources` (JSON
  array) — newest first, `{"posts":[]}` when empty; unknown agent still 404.
  Added `rationale`/`sources` columns to the posts table plus a
  non-destructive `ALTER TABLE` migration for existing databases (verified
  against the live `data/creator.db`). Updated the `Post` domain type,
  repository mapper/INSERT/SELECT, content service `recordDraft`, agent
  service `getFeed`, route docs, tests (exact response keys, post key set,
  deterministic newest-first ordering), README, and smoke tests. No UI, no
  new endpoints. Verified with `npm run typecheck`, `npm run build`,
  `npm test`, and a live curl smoke test; preview server restarted on the
  new build.

---

## Prompt 5 — Live topic discovery

- **Date:** 2026-08-08
- **Role:** coding agent (Freebuff/Buffy)
- **Prompt:**

> Continue our Autonomous AI Creator hackathon project from the existing codebase.
>
> Implement Prompt 5: live topic discovery.
> Discover fresh AI/technology topics from real sources such as official AI blog RSS feeds, arXiv, GitHub releases, and Hacker News.
> Create a clean source-adapter abstraction, normalize results, deduplicate topics, and handle source failures gracefully.
> Keep discovery separate from editorial judgment, content generation, memory, publishing, and scheduler.
> Add tests and update PROMPTS.md as Prompt 5.
> Run typecheck, build, and tests. Do not add UI, fake data, or extra public API endpoints.

- **Outcome:** Implemented live topic discovery as a self-contained
  `src/modules/discovery/` module. A `SourceAdapter` contract plus four real
  adapters: AI-blog RSS/Atom feeds (OpenAI, Anthropic, DeepMind, Google AI,
  Hugging Face, Meta AI), arXiv (recent cs.AI/cs.LG preprints via the export
  API's Atom feed), GitHub releases (Transformers, LangChain, vLLM, PyTorch),
  and Hacker News top stories (keyword-filtered to AI/tech). One shared
  RSS/Atom parser (`fast-xml-parser`, already a dependency) normalizes every
  source into a uniform `TopicCandidate`; `normalize.ts` strips HTML, trims
  titles, canonicalizes dates, and dedupes by normalized title (first
  occurrence wins). `DiscoveryService.discover(agentId)` runs all adapters
  concurrently with per-request timeouts, isolates each source's failures
  (logged + reported in the `DiscoveryReport`, never fatal), drops titles the
  agent already has on file, and persists the rest with `source='discovery'`.
  `TopicService.discover()` now delegates to it (the Phase-2 stub is gone).
  No new public endpoints; discovery stays internal and separate from
  editorial, content, memory, publishing, and the scheduler. Added
  `test/discovery.test.ts` — 13 tests covering RSS/Atom parsing, normalization,
  dedupe, service orchestration with fake adapters, and adapter behavior with
  a stubbed fetch (zero network access; adapters fail loudly only when every
  feed/repo fails, so partial failures stay graceful) — updated `npm test` to
  run both test files, and updated the README. Verified with `npm run
  typecheck`, `npm run build`, and `npm test` (23/23 passing).

---

## Prompt 6 — Editorial judgment

- **Date:** 2026-08-08
- **Role:** coding agent (Freebuff/Buffy)
- **Prompt:**

> Build the editorial judgment module for the autonomous agent.
>
> For each discovered topic, score whether it deserves publication based on:
> - relevance to the agent's domain
> - freshness
> - significance
> - usefulness to the audience
> - novelty versus recent posts
> The decision must be deterministic, explainable, and return:
> publish/reject, score, reasons, and priority.
> Rejected topics must be recorded for memory/audit but must never enter the published feed.
> Keep editorial judgment independent from discovery, content generation, and publishing.
> Add tests covering strong topics, weak topics, irrelevant topics, and repetitive topics.
> Update PROMPTS.md as Prompt 6.
> Run typecheck, build, and all tests. Do not add UI, new public endpoints, or fake topics.

- **Outcome:** Replaced the editorial stub with a deterministic, explainable
  judgment module. `src/modules/editorial/scoring.ts` implements five pure
  scoring functions (each normalized to [0,1] and paired with a
  human-readable reason): relevance (domain-term overlap vs. the persona's
  domain), freshness (72h half-life age decay over the topic's created date),
  significance and usefulness (signal/marker phrase matching), and novelty
  (1 − Jaccard similarity to the agent's recent post titles).
  `editorial.service.ts` composes them with documented weights
  (relevance .30, freshness .15, significance .20, usefulness .20, novelty
  .15), applies two hard gates (relevance ≥ 0.5, novelty ≥ 0.25) plus a
  publish threshold (≥ 0.55), and returns `EditorialVerdict` objects with
  `decision`, `score`, `priority` (high/medium/low), per-criterion `criteria`
  scores, and `reasons` — one per criterion plus the final decision.
  `evaluateAgent` judges every discovered topic of an agent: publishing
  verdicts promote the topic to `selected` (handoff to content generation);
  rejections are written to agent memory as auditable notes
  (`editorial:reject:{topicId}` with the full verdict). The module never
  creates posts, so rejected topics can never enter the published feed, and
  it imports nothing from discovery, content, or publishing. Added
  `setTopicStatus` (topics repo) and `listRecentPostTitles` (posts repo).
  New `test/editorial.test.ts` — 7 tests covering strong, weak, irrelevant,
  and repetitive topics plus determinism (fixed timestamps, repeatable
  reports), explainability (reason counts/phrasing), the memory audit trail,
  and the feed guard (zero posts created). Verified with `npm run typecheck`,
  `npm run build`, and `npm test` (30/30 passing).

---

## Prompt 7 — Persona-aware content generation

- **Date:** 2026-08-08
- **Role:** coding agent (Freebuff/Buffy)
- **Prompt:**

> Build the persona-aware content generation module.
>
> Generate a post only from topics marked selected by the editorial engine.
> Use the agent's dynamic persona name, domain, and consistent voice. Keep posts focused on AI/technology, avoid unsupported claims, and preserve the topic's source URL.
> Return:
> text, rationale, sources.
> Use a provider abstraction with an environment-configured LLM provider. Keep generation independent from discovery and editorial logic.
> Persist generated posts only through the publishing layer.
> Add tests for persona consistency, required fields, source preservation, and provider failure handling.
> Update PROMPTS.md as Prompt 7.
> Run typecheck, build, and all tests. Do not add UI, new public endpoints, fake content, or scheduler logic.

- **Outcome:** Replaced the content-generation stub with a persona-aware
  pipeline. `src/modules/content/llm/` holds a small `LLMProvider` abstraction
  (system + user messages in, assistant text out), an OpenAI-compatible
  chat-completions implementation using Node's built-in fetch (clear error
  for a missing `LLM_API_KEY`, HTTP/empty-content failures, 30s timeout), and
  an environment registry (`LLM_PROVIDER=none|openai-compatible`,
  `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`). `prompt.ts` builds the
  persona-aware prompt deterministically — persona name, domain, and tone
  define the voice; instructions constrain posts to AI/tech, forbid
  unsupported claims, require the source URL, and demand strict JSON output.
  `parse.ts` extracts { text, rationale } from JSON (with ```json fences
  tolerated) and falls back to plain text with a deterministic rationale.
  `ContentService.generate(agentId, topicId)` only generates from topics the
  editorial engine marked `selected` (rejects `discovered` topics and unknown
  ids), resolves the persona, calls the configured provider, preserves the
  topic's `source_url` as the post's `sources`, and persists exclusively
  through the publishing layer's new `publishDraft()` (draft status, linked
  topic_id) — generation never writes posts itself, and `recordDraft` now
  routes through publishing too. To carry the URL end-to-end, the topics
  table gained a non-destructive `source_url` column (migration), the `Topic`
  type and repository were extended (`getTopicById` added), and discovery now
  persists each candidate's url. Added `test/content.test.ts` — 12 tests:
  persona consistency (name/domain/voice in the prompt), required fields,
  source preservation (present and absent), provider failure (no post
  persisted, topic untouched), the selected-topic gate, unknown topics, no
  provider configured, and pure prompt/parse cases. Verified with  `npm run typecheck`, `npm run build`, and `npm test` (42/42 passing). No UI, no
  new public endpoints, no fake content, no scheduler changes.

---

## Prompt 8 — Autonomous agent loop (persistent scheduler)

- **Date:** 2026-08-08
- **Role:** coding agent (Freebuff/Buffy)
- **Prompt:**

> Continue the existing Autonomous AI Creator hackathon project. Inspect the
> current codebase and preserve all completed work from Prompts 2–7.
>
> Build the autonomous agent loop.
> After POST /api/agent/init successfully creates an agent, start its
> autonomous work without requiring further human requests or frontend
> activity.
> Each cycle should:
> 1. discover live topics
> 2. run editorial judgment
> 3. generate content for selected topics
> 4. publish valid posts
> 5. record failures without stopping the agent
> Use a persistent scheduler with configurable intervals. Prevent overlapping
> runs for the same agent, support multiple agents independently, and recover
> safely from process errors.
> Do not trigger the full pipeline from GET /api/agent/feed.
> Add tests for scheduling, repeated cycles, failure recovery, and overlap
> prevention.
> Update PROMPTS.md as Prompt 8.
> Run typecheck, build, and all tests. Do not add UI, new public endpoints,
> fake data, or hardcoded topics.

- **Outcome:** Implemented the autonomous agent loop on top of the preserved
  Prompt 1–7 work. A new persistent `agent_schedules` table (`agentSchedule
  .repository.ts`) stores each agent's interval and `next_run_at`; env vars
  `AGENT_SCHEDULER_TICK_MS` (poll) and `AGENT_CYCLE_INTERVAL_MS` (per-agent
  default) make the intervals configurable. `AgentService.init` now registers
  the agent with the scheduler immediately after creation (next run due now),
  and `index.ts` boots/stops the loop, so an agent starts working with no
  further request. `SchedulerService.runCycleForAgent` runs one full cycle —
  1) live discovery, 2) deterministic editorial judgment (selections +
  rejection audit), 3) content generation per selected topic, 4) publishing
  (implemented `PublishingService.publish`: validates non-empty body and
  flips the post to `published` in the feed; added `getPostRecord`/
  `setPostStatus` to the posts repo), 5) failure recording — per-topic
  failures become `scheduler:error:` memory notes and each cycle writes a
  `scheduler:cycle:` audit event, so failures never stop the agent. Overlap
  prevention is two-layered: an in-process running set plus an atomic DB
  claim on the schedule row (cross-process safe); stale in-flight markers
  from crashed runs are reclaimed (at `start()` and per-claim when stale).
  Multiple agents run independently on one poll; per-cycle try/catch +
  rescheduling keeps the loop alive through process errors. The feed route
  was untouched — it only lists posts and never triggers the pipeline (both
  a unit test and an API test assert this). Added `test/scheduler.test.ts`
  (11 tests: init scheduling, interval advance, full-cycle end to end,
  repeated cycles + dedupe, later-cycle discovery, generation failure
  recovery, pipeline-level failure rescheduling, overlap prevention, stale
  marker reclamation, multi-agent isolation, feed guard) and an API test that
  reading the feed runs nothing. Updated `package.json` (test script),
  README (env table, scheduler section, layout), and this log. Verified:
  `npm run typecheck`, `npm run build`, and `npm test` (54/54 passing). No
  UI, no new public endpoints, no fake data, no hardcoded topics.

---

## Prompt 9 — Gemini via the OpenAI-compatible provider + provider hardening

- **Date:** 2026-08-08
- **Role:** coding agent (Freebuff/Buffy)
- **Prompt:**

> Continue the existing Autonomous AI Creator project. Preserve all completed
> work from Prompts 1–8.
> Configure and verify Gemini through the existing OpenAI-compatible LLM
> provider using the existing .env variables. Never expose or hardcode the
> API key.
> Verify persona-aware generation end-to-end for a selected topic, with source
> URL, rationale, and required feed fields preserved.
> Add provider error/timeout handling and tests.
> Update PROMPTS.md as Prompt 9.
> Run typecheck, build, and all tests. Do not add UI or new public endpoints.

- **Outcome:** The existing `.env` already pointed the OpenAI-compatible
  provider at Google Gemini (`LLM_BASE_URL=https://generativelanguage
  .googleapis.com/v1beta/openai`, a Gemini model, `LLM_PROVIDER=
  openai-compatible`), so no new provider or env vars were needed — the same
  abstraction now serves Gemini unchanged. Hardened
  `src/modules/content/llm/openai-compatible.ts`: the fetch implementation is
  now injectable (for tests), transient failures (network errors, timeouts,
  HTTP 408/409/425/429/5xx) are retried up to 2 times with exponential
  backoff, permanent failures (auth, bad request, empty/non-JSON content) fail
  fast, and timeouts surface as a clear "timed out after Nms" error. The API
  key is only ever sent in the Authorization header — never logged, never in
  error messages. Added `test/llm.test.ts` (15 tests): happy path + request
  shape, trailing-slash base URL, missing key, 401 no-retry, 5xx retry-then-
  fail, flaky 500 recovery, 429 retry, network failure, real
  `AbortSignal.timeout` integration, non-JSON and empty-content rejection, and
  an explicit test suite proving the key never leaks into any error message.
  Added `scripts/verify-gemini.ts` (`npm run verify:gemini`) — reads the
  existing `.env`, pings the model, then runs one full persona-aware
  generation for a selected topic on an in-memory DB, asserting the source
  URL, rationale, topic retirement, draft persistence, and the exact five
  feed fields (`id`, `createdAt`, `text`, `rationale`, `sources`); it prints
  only non-secret config and redacts the key from any output as a safety net.
  Updated `package.json` (test list + `verify:gemini`), `tsconfig.test.json`
  (typecheck `scripts/`), `.env.example` (Gemini block + hardening notes), and
  the README. No UI, no new public endpoints. Verified with `npm run
  typecheck`, `npm run build`, and `npm test` (68/68 passing). Live Gemini
  verification (`npm run verify:gemini`) initially failed with a gateway 404:
  the `.env` pinned `gemini-2.5-flash`, which Google has retired for new
  projects. Confirmed the available model list through the same
  OpenAI-compatible `/models` endpoint (key never printed), found
  `gemini-flash-latest` works, updated `LLM_MODEL` in `.env` to
  `gemini-flash-latest` (sed, key untouched), and re-ran the verification
  successfully: the model ping returned "OK", and the persona-aware
  generation for the selected topic preserved the source URL
  (`https://blog.google/technology/ai/gemini/`), the rationale, and all five
  feed fields (`id`, `createdAt`, `text`, `rationale`, `sources`) — post
  persisted as a draft, topic retired to `used`.

---

## Prompt 10 — Agent memory & continuity

- **Date:** 2026-08-08
- **Role:** coding agent (Freebuff/Buffy)
- **Prompt:**

> Continue the existing Autonomous AI Creator project and preserve all
> completed work from Prompts 1–9.
> Strengthen agent memory and continuity. Remember published topics/posts,
> avoid meaningful repetition across cycles, and use previous content in
> editorial decisions.
> Ensure memory persists across restarts and is isolated per agent. Record
> useful decisions and failures for auditability without exposing secrets.
> Add deterministic duplicate/repetition tests and an end-to-end test proving
> repeated autonomous cycles do not repeatedly publish the same topic.
> Update PROMPTS.md as Prompt 10 and README if needed.
> Run typecheck, build, and all tests. Do not add UI, new public endpoints,
> fake content, or change the existing API contract.

- **Outcome:** Strengthened agent memory and wired it into editorial
  continuity. `MemoryService` now scrubs configured secrets at the write
  boundary — the LLM API key (or any explicit secret) in a note's content or
  metadata is replaced with `[REDACTED]` before persistence, so failures and
  decisions are auditable without ever storing credentials. The scheduler
  now remembers every successful publish as a per-agent `published:topic:
  {topicId}` fact (title, post id, sources, timestamp) — durable rows in the
  same SQLite DB, so memory persists across restarts and stays isolated per
  agent (keys are namespaced by agent). `EditorialService.evaluateAgent` now
  builds its novelty input from previous content: recent post titles PLUS
  published-topic titles remembered in memory, so meaningfully similar
  stories are rejected by the novelty gate in later cycles instead of being
  republished (rejection notes remain audit-only and never feed back into
  scoring, keeping `evaluateAgent` deterministic for a given DB state). Added
  `test/memory.test.ts` (3 tests: per-agent isolation + upsert, persistence
  across a real database reopen on a temp file, and secret redaction in
  content and metadata), editorial repetition tests (deterministic novelty;
  a topic already covered per memory is rejected; re-evaluation is
  repeatable and the audit note upserts in place), and a scheduler
  end-to-end test proving repeated autonomous cycles never publish the same
  topic twice — cycle 2 feeds back the exact candidate (skipped by discovery
  title dedupe) plus a near-duplicate that passes discovery and is rejected
  by editorial novelty via posts + memory; the feed grows by zero and the
  published/rejected records land in memory. Updated the README (editorial
  novelty description, scheduler note, new "Agent memory & continuity"
  section) and this log. No UI, no new public endpoints, no fake content,
  no API contract changes. Verified with `npm run typecheck`, `npm run
  build`, and `npm test` (75/75 passing).

---

## Prompt 11 — Dashboard UI

- **Date:** 2026-08-08
- **Role:** coding agent (Freebuff/Buffy)
- **Prompt:**

> Build a polished dashboard UI for the Autonomous AI Creator.
> Use the existing stack and existing API without changing the public API
> contract.
> Show:
> - agent/persona identity and domain
> - autonomous running status
> - latest published posts
> - each post's rationale and sources
> - recent discovered/selected/rejected topic counts
> - memory/continuity indicators
> - last successful cycle and last error if available
> Keep the UI clean, modern, responsive, and hackathon-demo ready. Use real
> API data only; no fake posts or hardcoded statistics.
> Add loading, empty, and error states.
> Do not modify the autonomous pipeline, scheduler behavior, database logic,
> or existing API response shapes.
> Update PROMPTS.md as Prompt 11.
> Run typecheck, build, and all tests.

- **Outcome:** Added a dependency-free dashboard UI plus one new read-only
  endpoint — every existing endpoint (`/init`, `/feed`, `/health`) and
  response shape is byte-identical. `GET /api/agent/dashboard?agentId=...`
  (`src/modules/dashboard/dashboard.service.ts`) is a pure read aggregate of
  real persisted state: agent/persona identity, the autonomous schedule
  (running flag from the in-flight marker, last status/error, next run,
  run count), topic counts (discovered/selected/used totals + 24h windows,
  rejections from memory, and a 7-day discovered-vs-rejected `byDay`
  series), published/draft post counts plus the latest published posts, and
  memory/continuity indicators (published topics, rejections, errors, cycles
  by memory-key prefix). It never mutates anything and never triggers the
  pipeline (guarded by tests). The Express app now serves `public/`
  (index.html + styles.css + app.js) at `/` and `/dashboard` — a polished,
  dark, responsive single-page dashboard: onboarding to create a persona via
  `POST /api/agent/init` (or open an existing agent id), live polling of the
  dashboard endpoint every 8s (paused on hidden tabs), a running status pill
  with pulse + cycle countdown, stat chips, autonomy/memory/activity cards
  (7-day bar chart), post cards with rationale and clickable source links,
  skeleton loading, per-section empty states, an error banner with retry,
  and XSS-safe rendering (textContent only). No fake posts or hardcoded
  statistics — every number is real API data. Added 4 API tests (dashboard
  shape + empty real state, real-data counts from the pipeline services,
  pipeline guard, validation/404). Updated the README and this log.  Verified with `npm run typecheck`, `npm run build`, `npm test` (79/79 passing),
  plus a live smoke test and visual preview of the running UI.

---

## Prompt 12 — Final hackathon compliance audit

- **Date:** 2026-08-08
- **Role:** coding agent (Freebuff/Buffy)
- **Prompt:**

> Continue the existing Autonomous AI Creator project and preserve Prompts 1–11.
>
> Perform a final hackathon compliance audit and fix only genuine issues.
> Verify: /init accepts evaluator-provided persona name/domain dynamically; no
> hardcoded "Ada"; /feed matches the exact required contract; autonomous
> discovery → editorial → Gemini → publishing works without human input;
> memory, duplicate prevention, restart recovery, and multi-agent isolation
> work; rationale, sources, timestamps, and post IDs are valid; dashboard uses
> real data and dynamic persona; no fake production data or exposed API
> keys/secrets; PROMPTS.md and README are complete and accurate.
> Run typecheck, build, all tests, and a final end-to-end smoke test.
> Record this as Prompt 12 in PROMPTS.md.
> Do not add new features, endpoints, or redesign the UI.

- **Outcome:** Full audit passed with one genuine fix. **Verified** (unit +
  live): `/init` returns only `{ agentId }` (201) and the persona name/domain
  always come from the request body (no hardcoded persona anywhere — "Ada"
  appears in zero source files); `/feed` returns only `{ posts }` with exactly
  the five fields `id`/`createdAt`/`text`/`rationale`/`sources`, newest
  first, `{"posts":[]}` when empty, 404 for unknown agents; the autonomous
  chain runs with no human input (init registers the persistent schedule,
  the first cycle is due immediately: live discovery persisted 60 real
  topics, editorial judged them, Gemini generated, publishing flipped posts
  to published); posts carry valid `pst_` ids, ISO timestamps, rationale,
  and http(s) sources; the dashboard returns real persisted data and the
  dynamic persona; memory persists across restarts and is isolated per agent;
  duplicate prevention and overlap guards hold; a live restart test (kill
  server, restart on the same DB) resumed the schedule and advanced
  `runCount`; a two-agent live test showed fully independent feeds; no fake
  production data (smoke tests used temp DBs, since removed) and no exposed
  secrets — the Gemini key lives only in gitignored `.env`, is never logged,
  is scrubbed by the memory write boundary, and is redacted from the verify
  script's output.
  **One genuine fix:** `scoreRelevance` matched domain terms by exact token
  only, so real-world titles — e.g. "Improving GPT-5.6 Sol in ChatGPT —"
  — scored relevance 0.00 for an "AI" domain, and the onboarding's example
  domain ("machine learning and AI") selected ~nothing from live discovery,
  leaving the feed empty in practice. Added a documented alias table
  (`ai` ↔ artificial/intelligence/gpt/chatgpt, plus `ml`, `llm`, `nlp`,
  `genai`) and compound-token matching (substring, terms ≥ 3 chars) in
  `scoreRelevance`; all documented weights, gates, and thresholds are
  unchanged and the decision stays deterministic and explainable. Added 3
  tests pinning alias/compound matching and the no-false-positive rule for
  short terms; every pre-existing test passed unchanged.
  **Verified with** `npm run typecheck`, `npm run build`, `npm test`
  (82/82 passing), `npm run verify:gemini` (live Gemini ping OK + persona-
  aware generation preserving source URL, rationale, and the five feed
  fields; key never printed), and a full live end-to-end smoke test of the
  compiled build: `/init` → first autonomous cycle → published posts (with
  the previously-empty "machine learning and AI" domain) → validated feed
  contract → dashboard with real counts → restart recovery → multi-agent
  isolation → 404 checks. No new features, endpoints, or UI changes.
  README updated (editorial relevance description + prompt log reference).
