# DryLaunch Architecture

## Product
DryLaunch is an open-source, self-hostable AI engineering platform with four independently executable engines on one shared project foundation: Review, Ghost Users, Security and Community. The product answers one question: *is this product ready to launch?*

## Guiding constraints
- Provider-independent AI gateway: OpenAI-compatible, Anthropic, Gemini and Ollama endpoints. No provider is mandatory.
- Real evidence only: findings must be backed by static analysis, browser observations, scoped HTTP exchanges or simulation events. Unknowns and untested areas are reported explicitly.
- Modular monolith: one deployable Node.js application with explicit engine boundaries, shared SQLite storage and a persistent job queue. A separate worker entrypoint can run background jobs.
- Local-first: SQLite database, content-addressed evidence files under the data directory, Playwright-managed Chromium, and a CLI + `skill.md` agent interface.
- Safe by default: Security enforces target scope below the AI layer, requires explicit authorization and approvals for risky probes, and supports immediate cancellation.

## Repository layout
- `apps/server` — Fastify REST API, auth, job runner, AI gateway, engine implementations and the built web dashboard.
- `apps/web` — React + Vite single-page dashboard with a shared design system.
- `apps/cli` — `drylaunch` command-line client and AI-agent interface (`up`, `open`, `skill`, review, ghost, security, community, findings, reports).
- `packages/shared` — shared TypeScript contracts and constants.
- `docs` — architecture, API, CLI, roadmap and deployment documentation.
- `docker/` and `Dockerfile` — container deployment.
- `tests` — integration and unit tests.

## Shared platform
- **Projects** own runs, findings, reports, evidence and settings. Every resource is scoped by `project_id`.
- **Findings** share severity, confidence, status, evidence references, explanation, remediation and module-specific `details`. Correlation keys link related findings without merging unrelated ones.
- **Evidence** is stored as files with metadata; secrets are redacted before persistence.
- **Jobs** are persisted, queued, cancellable, timeout-aware and recovered after restart. Progress and logs are appended as events.
- **Reports** are persisted JSON + Markdown/HTML exports and can aggregate findings across modules.

## Engine boundaries
### Review
GitHub App/token integration + signed webhooks, changed-file retrieval, deterministic static analyzers, context-aware diff chunking, cached AI analysis, inline review comments and summaries, four commands (`review`, `describe`, `improve`, `ask`), CLI and GitHub Actions support.

### Ghost Users
Fresh Playwright browser contexts per tester run, reusable personas, AI-driven or heuristic exploratory loops, full evidence (screenshots, video, console, network, navigation, interaction history, checkpoints), CLI commands for coding agents and a testing inbox.

### Security
A central orchestrator with typed capability modules: recon, headers/configuration, exposure, input handling, authentication/rate-limit, CSRF/CORS and report generation. Every outbound request passes through the scope-enforcing HTTP client. Validation separates confirmed, likely, potential, false positive and not-reproducible outcomes. Verified protections are reported separately.

### Community
Discovery interview, source library, grounded population generation (10–1,000 lightweight entities), a hard maximum of five controllers (200 people each) plus an orchestrator, deterministic state transitions, selective batched inference, social interactions, launch stages, a strict 30-minute wall-clock deadline, replayable events, persona chat, reports, comparisons and optional real product use through Ghost Users.

## Data model (core tables)
users, sessions, api_tokens, ai_providers, model_routes, projects, jobs, job_events, findings, evidence, reports, recommendations, personas, ghost_runs, github_connections, review_runs, security_assessments, community_interviews, community_sources, simulations, simulated_people, simulation_events, discussions, simulation_relationships, audit_log.

## Security architecture
- Password hashing with scrypt; HttpOnly SameSite=Lax session cookies; hashed API tokens.
- Provider keys and GitHub tokens encrypted with AES-256-GCM using a key derived from `DRYLAUNCH_SECRET`.
- Security network enforcement in `ScopedHttpClient`, not in prompts: authorized hosts only, excluded paths, request budget, timeout budget, redirect re-validation, private/metadata network guard, recorded exchanges and redaction.
- Risky probes require explicit per-assessment approval; emergency stop cancels the job and aborts in-flight work.
- Docker runs as a non-root user with persistent volumes.
