# DryLaunch — Project Takeover Report

Date: 2026-12-31
Prepared by: incoming engineering agent (verification pass only — no product code changed)

Scope of this pass: read the repository, verify claims against code, run safe checks, refresh the Graphify graph, and write this report. The only files written were the Graphify outputs and this report.

---

## 1. Executive summary

DryLaunch is far more complete than a typical mid-project hand-off. The repository contains a working modular-monolith platform:

- **Backend** (Fastify + Node built-in SQLite): auth, sessions, API tokens, persistent job queue with cancellation/timeouts/recovery, AI provider gateway with encryption and routing, evidence storage with redaction, findings with retest, unified reports + MD/JSON/HTML export, audit log, REST API, and an MCP JSON-RPC endpoint with 9 tools.
- **Four engines** implemented as real code: Review, Ghost Users, Security, Community — all sharing projects/jobs/findings/evidence/reports.
- **Frontend**: a React + Vite SPA with 16 routes covering all engines, wizards, evidence viewers, persona explorer, timeline replay and report exports. It builds cleanly.
- **CLI**: a 837-line `drylaunch` client with login, review, ask, ghost, security (approval pause exit code 2), community, findings, reports, MCP stdio bridge.
- **Chrome extension**: an MV3 "DryLaunch Relay" extension (`apps/extension`) that drives the user's real Chrome over `chrome.debugger`; paired to the server with a one-time code and long-poll protocol.
- **Tests**: 21 unit/integration/CLI tests, all passing (~13 s); a production smoke test passes; TypeScript typecheck is clean in all 4 workspaces.

Verified test results (this pass):

| Check | Result |
| --- | --- |
| `npm run typecheck` (shared, server, web, cli) | PASS — no errors |
| `npm test` | PASS — 21/21, 0 failed (~13.5 s) |
| `npm run test:e2e` (built web + built server + built CLI) | PASS — "SMOKE PASS" |
| Build artifacts fresh vs sources | Yes — `apps/web/dist` (20:22) newer than latest web source (19:50); `apps/cli/dist` (20:22) newer than CLI source (20:21) |

What is **not** verified here (and why): server-side Playwright (no Chromium binaries installed in this environment), the real Chrome extension inside Chrome (only a protocol mock is exercised), live GitHub API/webhooks, live third-party AI providers, and the Docker image build (Docker binary exists, image build skipped to respect limited bandwidth).

What is genuinely **missing**: a user-facing GitHub Action (`action.yml`), four documentation files referenced by the README (`docs/EXTENSION.md`, `docs/DEPLOYMENT.md`, plus security/contributing docs claimed in the layout), and a separate worker entrypoint claimed in ARCHITECTURE.md. There is no Git repository / history in this working copy.

Overall: the core product is functional and unusually well tested; the remaining work is concentrated in docs/CI packaging, real-browser and live-integration verification, the GitHub Action, and UI accessibility/browser testing.

---

## 2. Current development stage

The project appears to be at the **"feature-complete implementation, verification and packaging"** stage — roughly Phase 6–7 of `docs/ROADMAP.md`:

- Phase 1 (Investigation), 2 (Contracts), 3 (Shared foundation), 4 (Engines), 5 (Frontend) — code exists and is exercised by automated tests.
- Phase 6 (Quality) — unit, integration, CLI and production smoke tests exist and pass; browser test and Docker check are **not** evidenced.
- Phase 7 (Docs & release) — README, API/MCP/CLI docs, LICENSE, CI workflow exist; several docs referenced by the README are missing; there is no Git history or remote in this copy.

There is **no Git repository** (`git status` → "not a git repository"), so commit history cannot be used to reconstruct the previous agent's step-by-step work. Recovery below relies on file contents and modification timestamps.

---

## 3. Verified project architecture

Monorepo with npm workspaces (`apps/*`, `packages/*`):

```
apps/server      Fastify API, SQLite, job queue, AI gateway, engines, MCP, relay hub
apps/web         React + Vite SPA (16 routes, shared design system)
apps/cli         drylaunch CLI (tsc build, no runtime deps)
apps/extension   MV3 Chrome extension "DryLaunch Relay" (CDP over chrome.debugger)
packages/shared  Shared TypeScript contracts and constants
docs/            API_CONTRACT, ARCHITECTURE, CLI, MCP, ROADMAP
tests/           unit, integration, cli, smoke, fixtures (mock extension, targets)
```

### Server entry points (`apps/server/src`)

- `index.ts` — process bootstrap: `buildApp()`, `listen()`, `recoverJobs()`, graceful shutdown. **Jobs run in-process**; there is no separate worker entrypoint.
- `app.ts` — `buildApp()`: DB init, auth hook with public-route allowlist (`isPublicRequest`), static web serving + SPA fallback, engine handler registration, REST route registration, MCP, CORS for relay endpoints.
- `db.ts` — SQLite via `node:sqlite`; `initDb()`, `all`, `get`, `run`, `tx`, `insert`, `updateRow`, `audit`. **29 tables**: meta, users, sessions, api_tokens, ai_providers, model_routes, projects, jobs, job_events, findings, evidence, reports, recommendations, audit_log, review_cache, github_connections, review_runs, personas, ghost_runs, security_assessments, community_interviews, community_sources, simulations, simulated_people, simulation_events, discussions, simulation_controllers, simulation_relationships, browser_relay_sessions.
- `auth.ts` — `hashPassword`/`verifyPassword` (scrypt), sessions, `authenticate`, `requireAuth`, `createApiToken` (hashed).
- `jobs.ts` — persistent queue: `enqueueJob`, `cancelJob`, `registerHandler`, `appendEvent`, `recoverJobs`, `shutdownJobs`, `schedule`; abort signal per job via `JobContext`.
- `ai.ts` — `complete`, `callProvider`, `listRemoteModels`, `testProvider`, `aiConfiguredFor`, `AiNotConfiguredError`; providers openai, openai_compatible, anthropic, gemini, ollama; key encryption via `encryptSecret`/`decryptSecret` in `util.ts`.
- `evidence.ts` — `addEvidence`, `addJsonEvidence`, `readEvidence`, content-addressed files under the data dir.
- `findings.ts` — `createFinding`, `updateFinding`, `retestFinding`, `dedupeKey`, `findingCounts`.
- `mcp.ts` — `registerMcpRoutes`; JSON-RPC 2.0 over `POST /mcp`; 9 tools in `API_MCP_TOOLS` (`packages/shared/src/index.ts`).
- `relay.ts` — relay hub: `createRelaySession`, `pairRelay`, `relayPoll`, `ingestRelayEvents`, `relayResult`, `relayCommand`, `getOnlineRelaySession`, `relayDisconnect`.
- `routes/`: `core.ts`, `review.ts`, `ghost.ts`, `security.ts`, `community.ts`, `unified.ts` (`createUnifiedReport`), `helpers.ts`.

### Engines

**Review** (`apps/server/src/engines/review`)
- `analyzers.ts`: `parseUnifiedDiff`, `addedLines`, `staticAnalyze`, `staticAnalyzeFile`, `defaultReviewConfig`, placeholder-aware secret detection.
- `github.ts`: `GitHubClient`, `verifyWebhookSignature`, `splitRepo`.
- `index.ts`: `createReviewRun`, `postReviewToGitHub`, `registerReviewHandlers`, `reviewRunDTO`, `listReviewRuns`; commands review/describe/improve/ask; chunking + `review_cache`.

**Ghost Users** (`apps/server/src/engines/ghost`)
- `personas.ts`: presets + CRUD (`ensurePresetPersonas`, `createPersona`, `personaPromptBlock`).
- `index.ts`: `createGhostRun`, `executeGhost`, `captureCheckpoint`, `snapshotInteractive`, `pageContext`, `collectSuccessAfter`, `registerGhostHandlers`. Playwright backend and relay backend share the same loop; screenshots, console, network, page errors, dialogs, steps, checkpoints, optional video.
- `relay.ts`: `RelayPage` (relay-backed page adapter), `applyRelayEvents`.
- `apps/extension/`: `background.js` (795 lines, CDP commands), `popup.html/js/css`, `manifest.json` (MV3, debugger/tabs/storage/alarms).

**Security** (`apps/server/src/engines/security`)
- `scope.ts`: `normalizeScope`, `isUrlInScope`, `hostAllowed`, `pathExcluded`, `ScopedHttpClient`, `assertNetworkAllowed` (DNS/private/metadata guard), redirect re-validation, budgets, `ScopeError`, `BudgetError`.
- `checks.ts`: `runRecon`, `runHeaders`, `runExposure`, `runXss`, `runSqli`, `runCors`, `runCsrf`, `runOpenRedirect`, `runAuthRateLimit`; verified positives; findings drafts.
- `index.ts`: `createAssessment`, `approveAssessment`, `stopAssessment`, `registerSecurityHandlers`; approval gate, stop with partial report.

**Community** (`apps/server/src/engines/community`)
- `data.ts`: `INTERVIEW_QUESTIONS` (12), `SEGMENTS`, `generatePopulation`, `buildPopulationContext`, `parseList`.
- `model.ts`: `POP_MIN=10`, `POP_MAX=1000`, `MAX_CONTROLLERS=5`, `STAGES`, `analyzeOffer`, `seedToState`, `computeFit`, `channelReach`, `buildQuote`, `objectionFor`.
- `engine.ts`: `registerCommunityHandlers` — simulation runtime, controllers ≤5 (≤200 people each), batched AI, hard deadline checks (`hardDeadline`, `deadlineAt`, skip notes when < time remains), Ghost integration.
- `report.ts`: `computeMetrics`, `buildReportContent`, `buildReportMarkdown`.
- `index.ts`: interviews, sources (multipart ≤25 MB, URLs saved not fetched), `createSimulation`, `replaySimulation`, `compareSimulations`, `chatWithPerson`, `deterministicPersonaReply`, `listPeople`, `getPerson`, `listEvents`, `getTimeline`, `listDiscussions`, `listControllers`, `getGroups`, `getSimulationReport`.

### Frontend routes (`apps/web/src/App.tsx`)

`/`, `/projects`, `/review`, `/review/:runId`, `/ghost`, `/ghost/:runId`, `/security`, `/security/:assessmentId`, `/community`, `/community/interviews/:interviewId`, `/community/simulations/:simId`, `/findings`, `/reports`, `/reports/:reportId`, `/ai`, `/integrations`, `/settings`.

---

## 4. What the previous agent was working on

Recovered from file modification timestamps and content (no Git history, no notes/log files found; `.freebuff/` only contains a project ID):

1. **~17:59–19:50** — Server, engines, shared contracts, web UI, Graphify graph built. `graphify-out/graph.json` (1,066 nodes / 4,110 edges) and a stale `GRAPH_REPORT.md` (17 nodes, "3 files · ~1,200 words") written at 19:50.
2. **19:51–19:58** — `apps/server/src/app.ts` and `config.ts` touched (public-route allowlist, relay CORS, static serving); workspace `package.json` scripts finalized; test harness (`tests/helpers.ts`), fixtures (`mock-extension`, `targets`) written.
3. **20:02–20:16** — `tests/unit.test.ts` and `tests/integration.test.ts` written/expanded (the 21-test suite).
4. **20:21–20:23** — `apps/cli/src/index.ts` finished; `tests/cli.test.ts`, `tests/smoke.ts`; production builds produced (`apps/web/dist`, `apps/cli/dist`); CLI README, `.dockerignore`, `.env.example`, `.gitignore`.
5. **20:24–20:26** — Dockerfile, docker-compose.yml, GitHub Actions CI (`.github/workflows/ci.yml`), LICENSE, README, `docs/CLI.md`, `docs/MCP.md`.

**Immediately before stopping**, the previous agent was on **documentation and packaging**: README and CLI/MCP docs were being written (20:25–20:26). The README references `docs/EXTENSION.md` and `docs/DEPLOYMENT.md` that were never created, and a "user guide" endpoint/section that does not exist. The final activity in the workspace (20:33) is the Freebuff project-id file, not code.

**Conclusion:** the previous agent completed the implementation and automated test pass and stopped partway through the docs/packaging phase. No partially-written source files or half-migrated schemas were found; no TODO/FIXME markers exist in product code.

---

## 5. Completed features and verification status

States used: Not started / Planned / Partially implemented / Implemented but untested / Smoke-tested / Integration-tested / Production-ready.

### Shared backend

| Feature | State | Evidence |
| --- | --- | --- |
| Auth: setup, login/logout, `/api/auth/me`, scrypt passwords, session cookie | Integration-tested | `tests/integration.test.ts` "auth, projects, tokens and bearer auth"; `apps/server/src/auth.ts` |
| API tokens (`dl_…`, hashed, bearer auth) | Integration-tested | same test |
| SQLite persistence & migrations (29 tables) | Integration-tested + Smoke-tested | `db.ts`; every suite boots fresh DB; smoke boots real process |
| Job queue: enqueue, cancel, timeout, events, restart recovery | Integration-tested | `jobs.ts`; `waitForJob`; cancel/timeout asserts in integration tests; recovery via `recoverJobs()` |
| AI provider gateway, encrypted keys, 11 task routes, fallback, honest `ai_not_configured` | Integration-tested (unconfigured/error paths) | "AI gateway is honest when no provider is configured"; `ai.ts`; **no live provider call tested** |
| Evidence storage + MIME serving + redaction helpers | Integration-tested | evidence endpoints + unified/findings test; `evidence.ts`, `util.ts:redact/redactObject` |
| Findings: list/filter/create/patch/retest, unified report | Integration-tested | "findings workflow, unified report, exports, audit and large multipart rejection" |
| Report exports MD/JSON/HTML; audit log | Integration-tested | same |
| REST API + error envelope + validation | Integration-tested | across suite |
| MCP JSON-RPC (initialize, ping, tools/list, 9 tools, batch, auth errors) | Integration-tested | "MCP: JSON-RPC protocol, auth, nine tools and batch" |
| Persisted queue with separate worker process | Not started | ARCHITECTURE.md claims a "separate worker entrypoint"; only in-process exists |
| Reliable SSE job events / heartbeat | Integration-tested (via polling; SSE endpoint exists) | `routes/core.ts`: `GET /api/jobs/:id/events` |

### Review

| Feature | State | Evidence |
| --- | --- | --- |
| Local diff / file review, deterministic static analyzers | Integration-tested | "review: local diff, deterministic findings, report and ask fallback"; `analyzers.ts` |
| Commands review/describe/improve/ask; AI fallback notices | Integration-tested (deterministic path) | same test; `engines/review/index.ts` |
| GitHub client, PR fetch, inline comments, webhook HMAC verify, dedupe | Implemented but untested against live GitHub; unit/integration with mocks | `github.ts`, `routes/review.ts`; README acknowledges mocks only |
| Chunking + cached AI analysis (`review_cache`) | Implemented but untested with a live provider | `review_cache` table; chunk/cache code in `engines/review/index.ts` |
| CLI + web UI | Smoke-tested / Integration-tested | `tests/cli.test.ts`, `tests/smoke.ts` |
| **GitHub Action** | **Not started** | No `action.yml` anywhere; README/ARCHITECTURE/ROADMAP claim it |

### Ghost Users

| Feature | State | Evidence |
| --- | --- | --- |
| Persona bank (presets + CRUD) | Integration-tested | personas endpoints across tests; `personas.ts` |
| Heuristic exploration + AI mode (with deterministic fallback) | Integration-tested (heuristic; AI fallback path) | integration test runs heuristic with mock relay |
| Chrome extension relay protocol (pair, long-poll, commands, events, disconnect) | Integration-tested via **mock extension** | "ghost users: chrome extension relay behaves like Playwright over HTTP long-poll"; `tests/fixtures/mock-extension.mjs` |
| Real MV3 extension in Chrome | Implemented but untested | `apps/extension/*`; this environment has no Chrome/Chromium; README states manual check required |
| Scope enforcement (allowed domains, blocked external origins) | Integration-tested (mock) | relay test; `engines/ghost/relay.ts`, extension `Fetch.failRequest` |
| Screenshots / console / network / page errors / checkpoints / steps / video | Integration-tested (evidence kinds asserted via mock) | `engines/ghost/index.ts` lines ~547–651 |
| Partial reports + cancellation + actionable failure messaging | Integration-tested (no-relay failure asserted; cancel covered by job cancel) | integration test asserts `/Chrome extension relay|Playwright/` message |
| Server-side Playwright backend | Implemented but untested | `playwright` package present in `node_modules`; **no browser binaries** in `~/.cache/ms-playwright` and no chromium on PATH |

### Security

| Feature | State | Evidence |
| --- | --- | --- |
| Authorization required (`scope.authorized === true`) | Integration-tested | "security: authorization, scope, approval, verified positives and reports" |
| Scope enforcement below AI: host allowlist, excluded paths, hard-deny paths, budgets, redirect re-validation, SSRF/private/metadata guard | Integration + unit-tested | `tests/unit.test.ts` (4 scope tests) and integration; `scope.ts` |
| Safe checks (headers, exposure, recon, xss, sqli, cors, csrf, open-redirect, auth rate-limit) | Integration-tested locally | integration test + `checks.ts`; run against local fixtures |
| Approval gate for risky techniques + awaiting_approval phase | Integration-tested | integration test; CLI exit-code-2 test |
| Stop with partial report | Integration-tested | integration test |
| Verified positives listed separately | Integration-tested | same test; `positives` field |
| Evidence + redaction | Integration-tested | same |
| Remaining detection gaps | Acknowledged | README "Honest limitations"; checks are bounded/conservative |

### Community

| Feature | State | Evidence |
| --- | --- | --- |
| 12-question interview + follow-ups + completion | Integration-tested | "community: interview, research, simulation, replay, chat and reports"; unit test for questions |
| Sources (text, JSON, multipart ≤25 MB; URLs saved not fetched) | Integration-tested | integration + multipart rejection test |
| Population generation 10–1,000, seeded/deterministic | Integration + unit-tested | unit determinism test; "250 and 1,000-person runs stay under 5 controllers and finish quickly" (689 ms) |
| Max 5 controllers, ≤200 people each | Integration + unit-tested | same tests; `model.ts` constants |
| Simulation stages, social interactions, events, timeline, replay, compare | Integration-tested | replay/compare assertions in community test |
| Chat with simulated people (AI + deterministic fallback) | Integration-tested | community test asserts `mode` |
| 30-minute hard deadline | Integration-tested for **fields/enforcement logic**; not wall-clock exhausted | unit "deadline fields" claim; engine checks at 45 s/180 s/120 s margins; no 30-min wait test (reasonable) |
| Optional real Ghost probe inside simulation | Implemented, partially tested | integration test covers ghost-run linkage where feasible; concurrency/deadline skip logic in `engine.ts` |
| Reports and exports (md/json/content/download) | Integration-tested | community test |
| Real 30-minute runtime soak | Not done | no evidence of an actual long-running AI-enabled simulation |

### Frontend, CLI, extension, ops

| Feature | State | Evidence |
| --- | --- | --- |
| React SPA: 16 routes, all engines, wizards, evidence viewers, replay, exports | Built + Smoke-tested (served & asset loading, deep-link fallback) | `npm run build` artifacts fresh; `tests/smoke.ts` asserts shell, hashed asset, SPA deep link |
| Frontend interactive behaviour / visual QA / browser e2e | Implemented but untested | no Playwright/browser test; no screenshots; no a11y audit |
| CLI (login, projects, review, ask, ghost, security approve, community, findings, reports, mcp serve) | Integration-tested + Smoke-tested | `tests/cli.test.ts` (2 tests incl. exit code 2), `tests/smoke.ts` |
| Chrome extension MV3 (pairing, CDP commands, event capture, scope blocking) | Implemented but untested in real Chrome | `apps/extension/background.js` (795 lines), `manifest.json` |
| Dockerfile (multi-stage, non-root) + docker-compose.yml | Implemented but untested | files present; CI workflow includes a docker build + health check job; **not run in this pass** |
| CI workflow (`.github/workflows/ci.yml`): typecheck/build/test/smoke + docker | Implemented but untested (no git repo/remote here) | workflow file present |
| Container serving built UI | Implemented but untested | Dockerfile copies whole app; smoke test proves built UI is served by `app.ts` |

---

## 6. Partially completed features

1. **Documentation set** — README's repository layout promises `docs/` = "Architecture, API contract, CLI, MCP, deployment, security, extension, contributing". Only `API_CONTRACT.md`, `ARCHITECTURE.md`, `CLI.md`, `MCP.md`, `ROADMAP.md` exist. Broken links:
   - `README.md:25` and `:130` → `docs/EXTENSION.md` (missing)
   - `README.md:91` → `docs/DEPLOYMENT.md` (missing)
   - `README.md:124` layout lists security and contributing docs (missing)
   - `README.md:33` says the server "serves API + web UI + user guide" — no user-guide route/page exists in `app.ts` or `apps/web/src`.
2. **GitHub Actions / Review automation** — webhooks and CI workflow exist; the end-user composite/Docker **GitHub Action** ("Action" in ROADMAP Phase 4.1, "GitHub Action" in README) does not exist.
3. **Playwright backend** — code path complete, dependency installed, but no browser binary is provisioned. Ghost runs fail with an actionable error (by design) unless the Chrome relay is used. No Playwright-path test exists.
4. **AI-enabled paths** — every engine has deterministic fallbacks tested; actual provider calls (and chunk caching, controller enrichment, interview follow-ups, review AI comments) are only exercised in unconfigured/fallback mode.
5. **Security live validation** — checks are exercised against local test fixtures; a real authorized target has not been assessed.
6. **Graphify report** — the graph was stale relative to code; refreshed in this pass (see §10). Doc nodes for `API_CONTRACT.md` and `ROADMAP.md` remain isolated (no edges) in the graph.

---

## 7. Missing features

1. **GitHub Action** (`action.yml` at repo root or in a dedicated folder) — not present. Files involved: none yet; would call `POST /api/review/commands` or use the CLI. Verification: run `act` or a real workflow with the action on a sample PR.
2. **`docs/EXTENSION.md`** — referenced twice by README. Should document install (`chrome://extensions` → Load unpacked → `apps/extension`), pairing, protocol, security model, manual test checklist. Verify links resolve and steps match `apps/extension/popup.js`.
3. **`docs/DEPLOYMENT.md`** — referenced by README. Should cover env vars (already in `.env.example`), Docker/compose, reverse proxy, HTTPS cookie settings, backups of the data dir, Chromium/Playwright note, upgrade notes. Verify by following it on a clean host.
4. **`docs/SECURITY.md`** and **`docs/CONTRIBUTING.md`** — listed in README's docs layout; absent. Verify presence and accurate reporting contact / dev workflow.
5. **Separate worker entrypoint** — ARCHITECTURE.md claims one "can run background jobs"; none exists. `apps/server/package.json` even defines `"worker": "tsx src/worker.ts"`, but `apps/server/src/worker.ts` does not exist, so `npm run worker -w @drylaunch/server` fails. Either add (e.g. `apps/server/src/worker.ts` reusing `register*` handlers + `enqueueJob` consumers) or remove the script and correct the architecture doc. Verification: start worker without HTTP, see jobs drain from SQLite.
6. **User guide** (README claim) — either implement a `/guide` route/page or reword README line 33.
7. **Real-browser verification assets** — no browser-driven UI test (Playwright test or manual checklist), no accessibility audit, no screenshots. No `playwright install` script/doc; README only mentions the command inline.
8. **Real Chrome extension test** — no documented manual test plan or evidence. README admits it. Needs a checklist in `docs/EXTENSION.md`.
9. **Docker build verification** — no recorded result. CI YAML includes it, but no local evidence. Needs `docker build .` + `docker run` health check (once bandwidth permits) or CI run.
10. **Formal long-run tests** — no soak test for a 30-minute deadline simulation with AI enabled, no timeout/cancel test that actually waits for the deadline, no restart-recovery integration test that kills a process mid-job, no concurrent-job load test.
11. **Live integration tests** — GitHub (token + PR), AI providers (mock server could test non-fallback paths without internet!), SMTP/notifications (not a feature). High value: a local mock OpenAI-compatible server to exercise AI review/community enrichment paths.
12. **Deployment artifacts** — no example reverse-proxy config, systemd unit, or Helm/manifest; compose present. Not strictly required for v0.1.
13. **Performance/reliability evidence** — 1,000-person simulation completes in <1 s deterministic (good); no page-size stress tests at 1,000 beyond the 250/1,000 test; no SSE reconnection test.

---

## 8. Known bugs and technical risks

Verified issues (documentation/consistency):

- **Broken README links** to `docs/EXTENSION.md` and `docs/DEPLOYMENT.md`; README docs layout overstates `docs/`.
- **README "user guide" claim** not backed by a route/page.
- **ARCHITECTURE "separate worker entrypoint"** claim not backed by code (jobs run in-process in `apps/server/src/index.ts` → `recoverJobs()`).
- **README/ARCHITECTURE "GitHub Action"** claim not backed by an `action.yml`.
- **Dead npm script**: `apps/server/package.json` → `worker: tsx src/worker.ts` points at a nonexistent file.
- **Auth screen misleads when the API is unreachable**: `apps/web/src/state.tsx` `refreshMe()` catches a failed `/api/auth/me` and leaves `needsSetup` at its default `false`, so a fresh instance whose backend is down shows "Welcome back / Sign in" instead of an error or the setup screen (seen live when Vite ran without the API server on :8787). Fix: explicit `apiUnreachable` state with an error and retry.
- **Graphify `GRAPH_REPORT.md` was stale** (17 nodes/3 files) versus `graph.json` (1,066 nodes) before this pass — now regenerated.
- **No Git repository**: no history, no provenance, no rollback path; CI workflow cannot have been exercised here. Recommend `git init` before further work (a process risk, not a code bug).
- **Graphify environment warning**: installed skill is 0.9.137 but package is 0.9.130 (older); `watchdog` is not installed so `graphify watch` cannot run. The project's `graph:update` script silently swallows errors (`2>/dev/null || true`), which would hide failures.

Technical risks / untested surfaces:

- **Playwright is not provisioned** in this environment (no browser binaries found). Any Ghost run relying on it fails by design. Tests cover only relay-via-mock. Real extension code (`background.js`, 795 lines) has never been executed against real Chrome here — highest residual risk area along with Docker.
- **AI-enabled paths untested** against any provider, including the Anthropic/Gemini/OpenAI request/response mapping in `ai.ts` (only unconfigured/error paths exercised). A local OpenAI-compatible mock would close most of this gap.
- **GitHub paths** (token auth, pagination, inline review posting, webhook payload variants) are mocked at the unit level only; a malformed live payload could break webhook handling.
- **SSRF guard**: `assertNetworkAllowed` performs DNS/private-range checks — unit-tested for scope-blocking, but DNS-rebinding/TOCTOU behavior is not tested; the check-then-connect pattern in `ScopedHttpClient` is worth a targeted review. Only authorized targets are in scope.
- **Security probes** are intentionally conservative and limited; they are not a substitute for a full pentest (README states this). Do not expand to unauthorized targets.
- **Secret handling**: `DRYLAUNCH_SECRET` defaults to a dev placeholder — Docker compose warns to replace it; README table flags it. Ensure any deployment sets it.
- **Security/authorization**: relay pair endpoint is public by design (single-use code, 10-min expiry, token hashed) — acceptable, but rate limiting on `/api/browser/relay/pair` should be confirmed in `routes/ghost.ts`.
- **Accessibility**: only 13 `aria-*`/`role=` occurrences across the SPA and 3 media queries; no a11y testing. Dialog/modal focus trapping and keyboard navigation are unverified.
- **Web bundle**: single 1-file bundle built successfully; bundle size not reviewed. Performance on low-end devices not measured.
- **No rate limiting observed** on auth/login beyond default — check `routes/core.ts` before exposing publicly (could not confirm a limiter in this pass).
- **Community deadline**: engine reserves margins (45 s/120 s/180 s) and job timeout clamps to ≤30 min; actual wall-clock honoring depends on job runner. Deterministic runs finish in <1 s; AI-enabled runs with slow providers could hit the deadline path — that path has not been executed end to end.
- **Evidence on disk**: stored under the data dir as content-addressed files; no retention/cleanup policy exists (disk growth risk on long-lived instances).
- **Backups**: no backup/restore script or doc; SQLite + files must be copied together.

---

## 9. Current build and test results

Environment: Node **v26.13.1**, npm **11.20.0**, Linux; 146 packages in root `node_modules`; `tsx`, `typescript`, `vite`, `playwright`, `playwright-core` installed. No Chromium/Chrome on PATH; no `~/.cache/ms-playwright`. `graphify` at `/home/miles/.local/bin/graphify` (0.9.130). `docker` at `/usr/bin/docker`.

| Command | Result |
| --- | --- |
| `npm run typecheck` | **PASS** — shared, server, web, cli all clean |
| `npm test` | **PASS** — 21 tests, 21 pass, 0 fail, ~13.45 s |
| `npm run test:e2e` | **PASS** — "SMOKE PASS — built web app served … built CLI review run … with 1 finding(s), report … persisted." |
| `npm run build` | Not re-run — existing `apps/web/dist` and `apps/cli/dist` are newer than all sources; smoke test validated them |
| Docker build/run | **Not run** (avoids large base-image download on limited bandwidth) |
| Playwright browser install | Not present; not attempted (large download) |

Existing test inventory (all passing):

- `tests/unit.test.ts` (10): security scope URL rules, ScopedHttpClient pre-network blocking, redirect handling, `normalizeScope`, review diff parsing + static findings + placeholder no-false-positive, community 12 questions/segments, seeded population determinism, offer analysis, shared contracts (4 modules, 11 AI tasks).
- `tests/integration.test.ts` (10): auth/projects/tokens, AI gateway unconfigured honesty, review local diff/ask fallback, ghost relay via mock extension (offline error, pairing, long-poll, scope, evidence, auto mode, disconnect), security authz/scope/approval/positives/reports, community interview→simulation→replay→chat→reports, 250/1,000-person controller limits + speed, findings workflow/unified report/exports/audit/multipart reject, MCP JSON-RPC + 9 tools + batch.
- `tests/cli.test.ts` (2): CLI login/projects/review/community/findings/MCP stdio bridge; security scan approval-pause exit code 2 + approve.
- `tests/smoke.ts`: real server process + built SPA + built CLI binary.

Graphify: see §10.

---

## 10. Graphify status

Before this pass:

- `graphify-out/graph.json`: 1,066 nodes / 4,110 edges (AST extraction of code, 1,017 code + 35 concept + 14 document nodes), written 19:50 — **predated** test/CLI/script changes made up to 20:21.
- `graphify-out/GRAPH_REPORT.md`: stale — claimed "3 files · ~1,200 words", "17 nodes · 35 edges · 5 communities", "Review Engine / Ghost Users / Security" only; did not reflect the code graph; listed `Report Infrastructure`, `Authentication and Encryption`, `Security Scope Enforcer`, `Five-Controller Cap`, `30-Minute Deadline` as isolated because it was built from docs only.
- `watch.log`: watchdog not installed; skill/package version mismatch warnings.

Actions taken in this pass (backup saved to `/tmp/opencode/graph-backup/`):

1. `graphify update . --no-cluster` → rebuilt code graph: **1,297 nodes, 4,556 edges** (90 files, 81 re-extracted AST; 1 file yielded no symbols: `apps/web/vite.config.ts`).
2. `graphify cluster-only . --no-label --no-viz` → **42 communities** (38 shown, 4 thin omitted), 98% EXTRACTED / 2% INFERRED; `GRAPH_REPORT.md` and `graph.json` regenerated (final: 1,297 nodes / 4,450 edges after clustering). `--no-label` used so communities remain "Community N" rather than LLM-generated names (no LLM configured); `--no-viz` skipped `graph.html`.

Post-update analysis:

- Coverage: **71/71** source `.ts/.tsx/.js/.mjs` files (excluding `.d.ts`) are represented in the graph.
- Isolated nodes: only 2 — document nodes `docs/API_CONTRACT.md` and `docs/ROADMAP.md`. No code module is disconnected. (`docs/ARCHITECTURE.md` links to code nodes via concept extraction; the other two docs have no edges.)
- No fabricated nodes/edges were added; the update is purely AST + graph algorithms.
- Remaining Graphify housekeeping: install `watchdog` if file-watching is wanted; consider upgrading the graphify package to match the 0.9.137 skill; the report's community labels are generic ("Community N") until run with an LLM labeler; re-cluster after significant future code changes.

Pending structural relationships worth noting (present in code, not explicitly modeled in docs): `apps/extension/background.js` ↔ `apps/server/src/relay.ts` (poll/result/events protocol) ↔ `apps/server/src/engines/ghost/relay.ts` (`RelayPage`). The graph links relay code through files; documenting the protocol in `docs/EXTENSION.md` will also improve the doc layer.

---

## 11. Remaining tasks in priority order

Legend: each item lists **what / why / where / depends on / verification**.

### P0 — Close the gaps that make existing claims false

1. **Write `docs/EXTENSION.md`**
   - What: installation, pairing flow, protocol reference (endpoints, commands/events), scope enforcement model, permissions rationale, manual verification checklist.
   - Why: README links to it twice; the extension is the zero-download core of Ghost Users and its real-browser path is unverified — a checklist is needed for a human to verify.
   - Where: new `docs/EXTENSION.md`; source of truth `apps/extension/background.js`, `popup.js`, `apps/server/src/relay.ts`, `docs/API_CONTRACT.md` §Browser Relay.
   - Depends on: nothing.
   - Verify: all Markdown links resolve; a person follows it in Chrome and completes one paired Ghost run; compare commands list against `relay.ts`/`background.js`.
2. **Write `docs/DEPLOYMENT.md`**
   - What: env vars, compose, reverse proxy/TLS (`DRYLAUNCH_SECURE_COOKIES`, `DRYLAUNCH_TRUST_PROXY`, `DRYLAUNCH_PUBLIC_URL`), data-dir layout/backup/restore, Chromium optional install, upgrade steps, security hardening checklist.
   - Why: README links it; operators need backup/secret guidance; no backup story exists today.
   - Where: new `docs/DEPLOYMENT.md`; facts in `.env.example`, `Dockerfile`, `docker-compose.yml`, `apps/server/src/config.ts`.
   - Verify: document matches `.env.example` and `config.ts`; ideally run the documented commands in a clean container.
3. **Add GitHub Action (`action.yml`) for Review**
   - What: composite action that installs/uses the CLI, calls `review` on the PR diff, optionally `ask`, optionally posts via `/api/review/runs/:id/post`; inputs for server URL, API token, command, question.
   - Why: claimed in README/ARCHITECTURE/ROADMAP; closes the Review integration story without requiring GitHub App setup.
   - Where: new `action.yml` (+ `docs` usage section); uses `apps/cli/src/index.ts` commands `review`/`ask` and `POST /api/review/runs/:id/post`.
   - Depends on: built CLI or `npx`/node entry; server reachable or local mode.
   - Verify: run the action in a test repo/PR (or `act`) and confirm a review run is created and findings returned.
4. **Fix README/ARCHITECTURE accuracy** (or implement what they claim)
   - What: either add a user-guide route/page or reword README line 33; correct docs layout list (line 124); add `docs/SECURITY.md` and `docs/CONTRIBUTING.md` or remove them from the layout; either add `apps/server/src/worker.ts` or amend ARCHITECTURE's "separate worker entrypoint" sentence.
   - Why: prevents future agents/users from trusting nonexistent features.
   - Verify: script link check (grep `docs/…` references exist); review against §6/§7 of this report.

### P1 — Verification that requires external binaries/live services

5. **Provision Chromium and test the Playwright Ghost path**
   - What: `npx playwright install chromium` (documented download; several hundred MB — confirm with owner before downloading) or set `DRYLAUNCH_CHROMIUM_PATH`; add an integration test that runs one heuristic run against the local fixture target via Playwright and asserts screenshots/console/evidence; keep relay tests as-is.
   - Why: the fallback browser backend is completely untested at runtime; `executeGhost` Playwright branch (`engines/ghost/index.ts` ~lines 240–660) is unproven.
   - Where: `tests/integration.test.ts` (guard with browser availability), CI step, docs.
   - Depends on: Chromium download.
   - Verify: new test passes locally/CI; `GET /api/system/status` reports Playwright available.
6. **Verify Docker build + runtime** (bandwidth permitting)
   - What: `docker build -t drylaunch .`; run with `DRYLAUNCH_SECRET`; hit `/api/health`, `/`, create owner, run a review against a local diff; confirm `/data` volume persistence and non-root user.
   - Why: deployment story is unproven; CI has a docker job but it has never run here.
   - Where: `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`.
   - Verify: health returns ok; SPA loads; data survives container restart; image runs as `node` user.
7. **Add a local mock OpenAI-compatible provider test for AI-enabled paths**
   - What: test with a tiny HTTP stub implementing `/v1/chat/completions` (+ Anthropic/Gemini shape stubs if desired); configure provider + routes via API; run review AI chunk analysis (cache second run), community research/controller enrichment/interview follow-up, `POST /api/ai/complete`, fallback on 500.
   - Why: all AI branches in `ai.ts`, `engines/review/index.ts` (chunking/cache), `engines/community/engine.ts` (AI enrichment, deadline reserve), `engines/ghost/index.ts` (AI mode) are currently exercised only in fallback/none mode. No internet needed.
   - Where: new test fixture + integration test; `apps/server/src/ai.ts`.
   - Verify: assertions on `mode: ai`, cache hits in `review_cache`, fallback notes on provider error, and `ai_not_configured` when route removed.
8. **GitHub integration verification**
   - What: test `GitHubClient` against a mock HTTP server (base URL override) covering PR file fetch, diff retrieval, comment posting, pagination, 401/404 errors, webhook signature variants and delivery dedupe.
   - Why: live path unverified; webhook is the security-sensitive surface.
   - Where: `engines/review/github.ts`, `routes/review.ts`, tests.
   - Verify: new tests pass; optionally one real PR with a fine-grained token (owner-supplied).
9. **Run Playwright/Chromium real-extension manual check**
   - What: execute the `docs/EXTENSION.md` checklist in real Chrome (load unpacked, pair, run Ghost heuristic + one AI run, verify scope blocking, disconnect).
   - Why: `background.js` is fully untested in Chrome.
   - Verify: recorded checklist results + any fixes.

### P2 — Quality, hardening, polish

10. **Formal automated tests for the requested areas still light**: job restart recovery (kill/restart mid-job), timeout/cancel waiting paths, SSE stream semantics (heartbeat, done), concurrent job limit enforcement, auth rate limiting / lockout (confirm existence first), review cache invalidation, findings retest job path where supported. Files: `tests/integration.test.ts`, `apps/server/src/jobs.ts`, `routes/core.ts`.
11. **Frontend browser tests + accessibility**: add Playwright-driven UI smoke (login → project → start review), keyboard/focus checks for modals (`apps/web/src/components/ui.tsx`), labels/aria on inputs, contrast check, responsive layout check (only 3 media queries currently). Verify with automated a11y tooling (axe) and screenshots.
12. **30-minute deadline runtime test**: a controllable fast-path test that forces `hardDeadline` close (via `maxDurationMinutes` min 0.5) and asserts a partial report is still written and status is terminal; a long soak with an AI stub is optional.
13. **Evidence retention/cleanup**: add policy + maintenance command (e.g. delete evidence older than N days or on project deletion — confirm project DELETE removes evidence files and DB rows consistently). Files: `apps/server/src/evidence.ts`, `routes/core.ts`.
14. **Security hardening review**: `ScopedHttpClient` DNS-rebinding check-then-connect, rate limit on public relay pair endpoint and login, verify `DRYLAUNCH_SECRET` warning/refusal to start with placeholder in production mode (consider), cookie flags in production, request body limits per route. Files: `engines/security/scope.ts`, `relay.ts`, `auth.ts`, `config.ts`.
15. **Performance & reliability**: measure 1,000-person simulation with AI stub for batch sizes/DB writes; pagination consistency under concurrent inserts; verify SQLite WAL/journal mode and busy-timeout in `db.ts`.
16. **Graphify housekeeping**: install `watchdog` or rely on manual `graphify update . --no-cluster`; upgrade graphify package to 0.9.137 to match skill; run `cluster-only` with labels when an LLM backend is available; remove `|| true` from `graph:update` so failures surface; re-run after code changes.
17. **Git initialization & release hygiene**: `git init`, first commit, tag `v0.1.0`; issue/PR templates; changelog; verify CI on a real remote.

---

## 12. Recommended next implementation steps

1. **Do not touch working engine code.** The implementation and tests are consistent; the highest-value work now is making claims true.
2. **First task: documentation truth-up** — add `docs/EXTENSION.md` and `docs/DEPLOYMENT.md` (P0 items 1–2), and correct the false/overstated README/ARCHITECTURE statements (item 4). This is low-risk, verifiable, and unblocks an operator/human tester for the extension and Docker.
3. **Second: implement the GitHub Action** (item 3) as a thin composite wrapper on the existing CLI/API — it is the only product feature that is entirely absent from code.
4. **Third: close the untested-path risk with local tests that need no internet**: mock OpenAI-compatible provider tests (item 7) and mock-GitHub tests (item 8). These cover the largest volume of unexecuted code (AI branches, chunk cache, GitHub client) without downloads.
5. **Then, with owner approval for bandwidth**: provision Chromium and run the Playwright Ghost test (item 5); build and health-check the Docker image (item 6); perform the real-Chrome extension check (item 9).
6. **Then quality pass**: job recovery/SSE/timeout tests, frontend browser + a11y checks, deadline fast-path test, evidence retention, hardening review, Graphify follow-up and Git initialization.

Each step should end with the cheapest relevant check (typecheck, targeted test, then full `npm test` + `npm run test:e2e`).

---

## 13. Overall progress estimate (realistic)

| Area | Weight | Estimate |
| --- | --- | --- |
| Shared backend (auth, DB, queue, AI gateway, findings/evidence/reports, MCP) | 25% | ~90% — implemented, integration-tested; worker split absent, AI live paths untested |
| Review engine | 12% | ~85% — local path tested; GitHub mocked; Action missing |
| Ghost Users engine + relay + extension | 15% | ~75% — engine/relay protocol tested via mock; Playwright backend untested; real extension unverified |
| Security engine | 13% | ~85% — enforced scope/approval/stop/positives tested locally; conservative checks by design; live-target untested |
| Community engine | 15% | ~85% — deterministic runtime tested incl. 1,000 people; AI-enabled runtime and true deadline soak untested |
| Frontend | 10% | ~75% — all pages build and serve; no browser/a11y/interaction tests |
| CLI | 5% | ~90% — built, integration + smoke tested |
| Docs, packaging, CI, deployment | 5% | ~55% — README/CLI/MCP/API/ARCH present; referenced docs missing; Docker unverified; no Git history |

**Overall: ~82–85% complete** for a v0.1 self-hostable release. The remaining ~15–18% is verification and packaging rather than core implementation: documentation gaps, the GitHub Action, real-browser/real-extension/Docker verification, AI-path tests, and quality hardening.

---

## Appendix A — Verification commands run

```bash
git status                                   # fatal: not a git repository
node -v && npm -v                            # v26.13.1 / 11.20.0
ls ~/.cache/ms-playwright                    # absent; no chromium on PATH
npm run typecheck                            # PASS (shared, server, web, cli)
npm test                                     # PASS 21/21 (~13.45s)
npm run test:e2e                             # PASS — SMOKE PASS
graphify update . --no-cluster               # 1297 nodes, 4556 edges (backup in /tmp/opencode/graph-backup)
graphify cluster-only . --no-label --no-viz  # 42 communities; GRAPH_REPORT.md regenerated (1297 nodes / 4450 edges)
```

## Appendix B — Facts vs assumptions

**Verified facts** (directly observed in files/tool output): all commands/results in §9; file inventory; missing docs/action.yml; table list; function names; graph counts; test names; timestamp ordering; missing Playwright browsers; no git repo; README/ARCHITECTURE claims cited by line.

**Assumptions / inferences** (not directly executed):
- That `apps/web/dist` matches current web source (inferred from mtimes and successful smoke test; a fresh `npm run build` was not run).
- That the Dockerfile builds and runs correctly (not executed; CI job exists).
- That the real MV3 extension works in Chrome (only protocol mock executed).
- That GitHub and AI provider integrations behave correctly against live services (only fallbacks/mocks exercised; mock-server tests do not exist yet).
- The progress percentages in §13 are judgement estimates weighted by module size, not measured metrics.
