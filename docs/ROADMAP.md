# DryLaunch Implementation Roadmap

> **Status:** phases 1–7 are implemented. Review includes the GitHub Action (`action.yml` + `action/index.mjs`); Ghost Users includes the verified Chrome extension relay; the separate worker process (`DRYLAUNCH_ROLE=api` + `npm run worker`) and the extension, deployment, security and contributing docs are in place. Remaining ideas are tracked under “Not done yet” and “Future plans” in the README.

## Phase 1 — Investigation
Workspace is empty. Environment: Node 26, npm 11, Python 3, Docker, graphify. No existing code to preserve.

## Phase 2 — Contracts
Define shared types, database schema, REST API, AI gateway abstraction, job protocol, scope enforcer contract and UI design tokens before parallel work.

## Phase 3 — Shared foundation
Server bootstrap, SQLite migrations, auth, projects, settings, AI providers + task routing + fallback, persistent job queue, findings/evidence/reports, audit log, SSE job events.

## Phase 4 — Engines
1. Review: static analyzers, AI chunk review, GitHub API/webhook, commands, CLI, Action.
2. Ghost Users: persona bank, Playwright runs, evidence capture, AI and heuristic testers, CLI + skill.md agent interface.
3. Security: scope client, recon, safe active checks, validation, approvals, positive findings, reports.
4. Community: interview, research library, seeded population, <=5 controllers, social engine, launch stages, 30-minute deadline, replay, chat, reports, compare.

## Phase 5 — Frontend
Design system and all ten navigation destinations, project workspace, wizards, evidence viewers, persona explorer with pagination, timeline replay and report exports.

## Phase 6 — Quality
Unit tests for scope, controllers, population and deadline; integration smoke tests over HTTP; browser test; engine baseline runs; build verification; Docker check.

## Phase 7 — Docs and release
README, API/CLI/deployment/security/contributing docs, examples, license, CI, issue templates.

## Key risks
- No AI key in default environment: every engine must provide honest non-AI baseline analysis and clearly label its mode; AI paths are optional and tested with mocks.
- 1,000-person efficiency: lightweight profiles + <=5 controllers, paginated APIs and selective batched inference.
- Scope enforcement cannot depend on prompts: enforce in HTTP client and validate every redirect/URL.
- Browser availability: Playwright Chromium installed at setup; graceful, explicit error if unavailable.
