# Contributing to DryLaunch

Thanks for helping improve DryLaunch. This guide covers local setup, conventions and what a good pull request looks like.

## Setup

Requirements: **Node.js 22.5+** (24 recommended) and npm.

```bash
npm ci
npm run build          # web dashboard + CLI
npm run typecheck
npm test
npm run test:e2e       # production smoke test (requires npm run build)
```

Useful commands:

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server (port 5173) + API server with hot reload. |
| `npm run dev:server` / `npm run dev:web` | Run one side only. |
| `npm start` | Serve the built API + dashboard on `http://localhost:8787`. |
| `npm run start:api` | API only (`DRYLAUNCH_ROLE=api`). |
| `npm run worker` | Background job worker (same data dir as the API). |
| `npm test` | Unit, integration, CLI, worker and GitHub Action tests. |
| `npm run test:e2e` | Separate production server + built CLI smoke test. |
| `npm run build` | Production builds for `apps/web` and `apps/cli`. |

Data created while running locally lives in `./data` (SQLite, evidence, uploads, videos); it is gitignored. Never commit secrets, tokens, `.env` files or evidence from real targets.

## Project layout

- `apps/server/src` — Fastify API, auth, `node:sqlite` schema (`db.ts`), job queue (`jobs.ts`), worker entrypoint (`worker.ts`), AI gateway and engine modules under `engines/`.
- `apps/server/src/routes` — REST route handlers.
- `apps/web` — React + Vite dashboard.
- `apps/cli` — dependency-free `drylaunch` CLI (built with `tsc`).
- `apps/extension` — MV3 Chrome relay extension (plain JS, no build step).
- `packages/shared` — shared contracts, module IDs and AI task list.
- `action.yml` + `action/index.mjs` — GitHub Action (dependency-free Node 20 runner).
- `tests` — `node:test` suites; `helpers.ts` boots the real app on a temp data dir.
- `docs` — architecture, API contract, CLI, deployment, extension, security, roadmap.

## Conventions

- **No native dependencies** and keep runtime dependencies minimal; the server uses Node's built-in `node:sqlite` and the CLI/action use Node built-ins only.
- **Honest results**: every engine must have a deterministic baseline with no AI provider configured and must state clearly when AI was not used or when output is unverified/synthetic. Never fabricate findings or browser results.
- **Schema changes**: add tables/columns in `initDb()` with `CREATE TABLE IF NOT EXISTS` / `ensureColumn` migrations that also upgrade existing databases. Do not drop user data.
- **Jobs**: register handlers in the engine module and call the `register*Handlers()` function from `app.ts` and `worker.ts`; enqueue work with `enqueueJob` and respect cancellation/timeouts. Job execution must work in both single-process and split API/worker modes.
- **Routes**: keep `/api/*` authenticated by default. If a route is public, add it explicitly to `isPublicRequest` with a comment explaining why (and validate signatures/tokens inside the handler). Return the standard `{ error: { code, message } }` shape.
- **Secrets**: redact before persisting or logging; never return stored provider keys or GitHub tokens from the API.
- **UI**: match the existing dashboard design tokens/components; verify responsive layout for significant UI changes.
- **Extension**: keep `apps/extension` build-free and minimal-permission; document any manifest permission change.
- **Docs**: update the README and relevant `docs/` pages when behaviour, configuration or commands change. Keep `skill.md` accurate for AI agents.

## Tests

- Add or update tests for behaviour changes. The integration suite boots the real Fastify app over HTTP; use `tests/helpers.ts` and temp directories.
- Worker changes: `tests/worker.test.ts` spawns API (`DRYLAUNCH_ROLE=api`) and worker processes against a shared temp database.
- GitHub Action changes: `tests/action.test.ts` runs `action/index.mjs` against a test server and a mock GitHub comments API.
- Run `npm run typecheck && npm test && npm run build && npm run test:e2e` before opening a pull request.

## Pull requests

1. Keep changes focused and explain **what** changed and **why**, including user-visible behaviour and any migration/configuration notes.
2. Include tests and doc updates, and note anything you could not verify locally (for example a live external integration).
3. Ensure CI passes (typecheck, build, unit/integration/e2e tests, Docker build and health check).
4. By contributing you agree your work is licensed under the repository's [Apache-2.0 License](../LICENSE).