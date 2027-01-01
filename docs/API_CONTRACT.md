# API Contract

Base URL: `/api`. Authentication: session cookie (`dl_session`, HttpOnly) or `Authorization: Bearer dl_...` API token.
All mutating JSON endpoints validate input with Zod. Errors use `{ "error": { "code", "message", "details"? } }` with HTTP 400 for validation errors, 401 for auth, 404 for missing resources and 409 for state conflicts. Unknown `/api/*` routes return a JSON 404.

## System & Auth
- `GET /api/health` — liveness/version.
- `GET /api/system/status` — queue counts, module readiness (Ghost browser backends: extension relay online count + Playwright availability), AI task routes, resources.
- `POST /api/auth/setup` — create the first owner account `{email,name?,password}` (409 `already_initialized` after first run).
- `POST /api/auth/login` — `{email,password}`; `POST /api/auth/logout`; `GET /api/auth/me`.
- `GET/POST /api/auth/tokens`, `DELETE /api/auth/tokens/:id` — API tokens (`dl_...`) shown once on creation.

## AI Gateway
- `GET/POST /api/ai/providers`, `PATCH/DELETE /api/ai/providers/:id` — kinds: `openai`, `anthropic`, `gemini`, `ollama`, `openai_compatible`.
- `POST /api/ai/providers/:id/test` — verify connectivity/model; `POST /api/ai/providers/:id/discover` — list remote models.
- `GET/PUT /api/ai/routes` — task → `{providerId, model, fallbackProviderId?, fallbackModel?}` for the 11 tasks.
- `POST /api/ai/complete` — run a routed completion (`{task?, projectId?, prompt?, messages?, temperature?, maxTokens?, json?}`). Returns 400 `ai_not_configured` when the task has no route, 502 `ai_provider_error` with the provider message on upstream failure.

## Projects & Shared Records
- `GET/POST /api/projects`, `GET/PATCH/DELETE /api/projects/:id`.
- `GET /api/findings?projectId=&module=&severity=&status=&confidence=&jobId=&limit=`, `POST /api/findings` (manual), `PATCH /api/findings/:id` (status, severity, confidence, notes, assignment), `POST /api/findings/:id/retest` (marks `needs_verification`; module queues a retest when supported).
- `GET /api/evidence?projectId=&module=&jobId=`, `GET /api/evidence/:id`, `GET /api/evidence/:id/content` (raw file or inline text, stored MIME type).
- `GET /api/reports?projectId=&module=&type=`, `POST /api/reports/unified` `{projectId, title?}` (cross-module unified report), `GET /api/reports/:id`, `GET /api/reports/:id/export?format=md|json|html`, `DELETE /api/reports/:id`.
- Every engine persists a module report: type `review`, `ghost`, `security`, `community` (+ `community_comparison` for comparisons) and `unified`.
- `GET /api/jobs?projectId=&module=&status=&limit=`, `GET /api/jobs/:id`, `POST /api/jobs/:id/cancel`, `GET /api/jobs/:id/events` (SSE: `snapshot`, `event`, `done`; heartbeats).
- `GET /api/audit?projectId=&action=&limit=`.

## Review
- `GET/POST /api/github/connections` (verifies repo/token; returns generated `webhookSecret` once), `PATCH/DELETE /api/github/connections/:id`, `POST /api/github/connections/:id/rotate-secret`, `POST /api/github/connections/:id/sync`.
- `POST /api/webhooks/github` — HMAC-SHA256 verified (`x-hub-signature-256`), delivery dedupe, auto-queues reviews with `autoPost` for `opened|synchronize|reopened|ready_for_review`.
- `GET /api/review/runs?projectId=`, `POST /api/review/runs`, `GET /api/review/runs/:id` (includes `findings`, `job`, `reportId`), `DELETE /api/review/runs/:id`, `POST /api/review/runs/:id/post` (posts a GitHub review).
- `POST /api/review/commands` — `{projectId, command: review|describe|improve|ask, source: {kind: local|github, diff?, files?, connectionId?, prNumber?, repo?}, question?, config?}`. Local reviews accept `diff` (unified diff) or `files[]`; GitHub reviews require a connection + PR number.

## Ghost Users
- `GET/POST /api/ghost/personas`, `PATCH/DELETE /api/ghost/personas/:id` — presets + custom personas.
- `GET /api/ghost/runs?projectId=`, `POST /api/ghost/runs` — `{projectId, objective, startUrl, personaId?, name?, allowedDomains?, boundaries?, maxSteps?, mode?: auto|ai|heuristic, browserMode?: auto|playwright|extension, relaySessionId?, credentials?}`.
  - `browserMode: "extension"` requires an online relay for the user: 409 `relay_offline` / 404 `relay_not_found` / 400 `relay_project_mismatch`. `auto` prefers an online relay, otherwise Playwright (which requires an installed Chromium; otherwise the run fails with an actionable message).
  - Run fields: `browserBackend` (`extension` | `playwright` | null), `browserMode`, `relaySessionId`, `result` (steps, checkpoints, signals, findings, goalMet, etc.).
- `GET /api/ghost/runs/:id` (run + evidence + findings + job), `POST /api/ghost/runs/:id/cancel`, `DELETE /api/ghost/runs/:id`, `GET /api/ghost/runs/:id/evidence`.
- Evidence kinds include screenshots, console logs, page errors, network log, dialogs, JSON/Markdown artifacts (served via `/api/evidence/:id/content`).

### Browser Relay (zero-download Chrome extension backend)
- `POST /api/browser/relay/sessions` `{label?, projectId?}` → creates a pairing session and returns a single-use pairing code (`ABCDE-FGHIJ`, 10-minute expiry) + instructions.
- `GET /api/browser/relay/sessions?projectId=` → `{sessions, extension}` (`extension.folder = apps/extension`, install instructions/capabilities).
- `POST /api/browser/relay/sessions/:id/disconnect`, `DELETE /api/browser/relay/sessions/:id`.
- Extension-facing endpoints (CORS enabled; authenticate with `x-relay-token`):
  - `POST /api/browser/relay/pair` `{code, label?, browser?}` → exchanges code for a relay token (stored hashed).
  - `POST /api/browser/relay/:id/poll` → long-poll command delivery; `POST /api/browser/relay/:id/result`; `POST /api/browser/relay/:id/events`; `POST /api/browser/relay/:id/disconnect`.
- Commands executed by the extension over `chrome.debugger` (CDP): `reset`, `setScope`, `navigate`, `evaluate`, `title`, `click`, `fill`, `press`, `selectOption`, `wheel`, `waitReady`, `screenshot`, `flushEvents`, `release`. Events: `console`, `pageerror`, `response`, `requestfailed`, `blocked`, `dialog`. Out-of-scope hosts are failed at the network layer via `Fetch.enable`/`Fetch.failRequest`.
- A session is online when `status = connected` and `last_seen_at` is under 45 seconds old.

## Security
- `GET /api/security/techniques` — technique catalogue with `risky` flags.
- `GET /api/security/assessments?projectId=`, `POST /api/security/assessments` `{projectId, name?, riskApproved?, scope}`. `scope.authorized` must be `true` (400 `authorization_required`).
- `GET /api/security/assessments/:id`, `DELETE /api/security/assessments/:id`.
- `POST /api/security/assessments/:id/approve` `{approver?}` — human approval for risky techniques (assessment pauses in `phase: awaiting_approval`).
- `POST /api/security/assessments/:id/stop` — stop and keep a partial report.
- `GET /api/security/assessments/:id/report?format=json|md`.
- Assessment fields: `status`, `phase`, `riskApproved`, `approvedBy`, `summary`, `coverage` (per-technique status + requests), `positives` (verified controls), `findings`, `evidence`, `reportId`, `job`.
- Scope: `targetUrl`, `authorizedDomains`, `apiEndpoints`, `environment`, `excludedPaths`, `testAccounts` (bounded login testing only with supplied accounts), `authenticationMethods`, `permissions`, `allowedTechniques`, `timeBudgetMinutes` (1–30), `requestBudget` (10–500), `authorized`, `authorizedBy`. Scope is enforced below the AI in the HTTP client (hard-denied paths, cloud metadata, out-of-scope redirects).

## Community
- Interviews: `GET/POST /api/community/interviews`, `GET/PATCH/DELETE /api/community/interviews/:id`, `POST .../:id/answer` `{questionId, answer}` (may return `followUp` + `nextQuestion`), `POST .../:id/complete` (400 `incomplete_interview` with `details.missing`). 12 fixed questions; completion percentage returned.
- Sources: `GET /api/community/sources?projectId=&interviewId=`, `GET /api/community/sources/:id` (includes `extractedText`), `POST /api/community/sources` (JSON `{projectId, title?, kind?, url?, text?, interviewId?}` or multipart with `file` ≤ 25 MB), `DELETE /api/community/sources/:id`. URLs are saved as references only — never fetched.
- Simulations:
  - `GET /api/community/simulations?projectId=&status=&limit=`, `POST /api/community/simulations` `{projectId, mode?: product_launch|scenario, interviewId?, title?, scenarioBrief?, scenarioFacts?, productName?, populationSize (10–1000), seed?, launchChannels?, features?, useGhostUsers?, ghostRunId?, ghostUrl?, ghostObjective?, maxAiCalls?, maxDurationMinutes? (≤30)}`.
  - `GET /api/community/simulations/:id`, `DELETE /api/community/simulations/:id`, `POST .../:id/cancel`.
  - `POST /api/community/simulations/:id/replay` `{title?, seed?, useGhostUsers?}` — creates a new simulation with `replayOf` set; same seed reproduces identical population/metrics.
  - `POST /api/community/simulations/compare` `{simulationIds: string[] (2–5)}` — returns deltas/metrics/verdict and persists a `community_comparison` report.
  - `GET .../:id/people?page=&pageSize=&segment=&q=&controller=&state=&label=` (paginated; 1,000-person runs supported), `GET .../:id/people/:personId` (full persona + relationships + recent events), `POST .../:id/people/:personId/chat` `{message}` → `{reply, mode: ai|deterministic, model, notice, chat}`.
  - `GET .../:id/events?after=&limit=&phase=&type=&personId=&controller=&order=`, `GET .../:id/timeline`, `GET .../:id/discussions`, `GET .../:id/controllers` (max 5, planned count, each ≤200 people), `GET .../:id/groups`.
  - `GET .../:id/report` (markdown + content JSON), `GET .../:id/report/export?format=md|json|content&download=1`.
  - Limits: population 10–1,000; controllers `min(5, max(1, ceil(population/200)))`; hard simulation deadline 30 minutes including report; deterministic engine seeded from `seed`, selective AI enrichment only when a `community_controller` route is configured.

## MCP
- `POST /mcp` and `POST /mcp/` — JSON-RPC 2.0 (session cookie, OAuth access token or bearer token). Supports `initialize`, `notifications/*` (202 empty), `ping`, `tools/list`, `tools/call`, `resources/list`, `prompts/list`, and JSON-RPC batches. Unauthenticated POST returns a JSON-RPC error `-32001` (HTTP 401) with a `WWW-Authenticate` header. Unknown methods `-32601`; invalid requests `-32600`.
- Tools (9): `ghost_list_personas`, `ghost_request_test`, `ghost_get_test`, `ghost_list_tests`, `list_projects`, `list_findings`, `review_local_diff`, `simulate_community`, `get_report`.
- `GET /mcp` and `GET /mcp/` — public Markdown capability document.
- `GET /api/mcp/info` — authenticated. Returns `mcpUrl` (uses `DRYLAUNCH_PUBLIC_URL`, the request host, or the detected LAN IP), `localUrl`, `port`, `lanAddress`, `lanOrigin`, `override`, `secure`, `boundHost`, `boundLoopback`, `toolCount` and `tools`. OAuth discovery honours `X-Forwarded-Proto: https` and `X-Forwarded-Host` from tunnels/reverse proxies.
- OAuth metadata: `/.well-known/oauth-protected-resource` (and `/mcp`, `/mcp/`), `/.well-known/oauth-authorization-server` (and `/mcp`, `/mcp/`), `/.well-known/openid-configuration` (and `/mcp`). AS metadata advertises `authorization_response_iss_parameter_supported: true`; authorization responses include `iss`. Dynamic registration accepts any `https://` redirect URI plus loopback http and native schemes.
