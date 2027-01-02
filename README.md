# DryLaunch

**Website: [drylaunch.zenu.workers.dev](https://drylaunch.zenu.workers.dev/)**

![DryLaunch launch film](docs/launch-film.webp)

[Full-resolution launch film (MP4, 39 MB)](DryLaunch_Launch_Film.mp4)

**Open-source, self-hostable AI engineering platform that answers one question: is this product ready to launch?**

DryLaunch puts four working engines on one shared project, job queue, AI gateway, findings ledger, evidence store and report system:

| Engine | What it does |
| --- | --- |
| **Review** | Reviews local diffs/files and GitHub pull requests. Deterministic static analyzers always run; AI review runs when a model route is configured. Commands: `review`, `describe`, `improve`, `ask`. Inline PR comments, webhooks, CLI and a GitHub Action. |
| **Ghost Users** | Drives a real browser as a reusable persona to test your product, capturing screenshots, console logs, network failures, page errors, dialogs and step-by-step checkpoints, then writes findings and a report. |
| **Security** | Authorized, scoped web security assessments. Scope is enforced below the AI layer in the HTTP client. Safe checks run immediately; risky checks pause for human approval. Verified positives and redacted evidence are reported. |
| **Community** | 12-question discovery interview, research library, 10 to 1,000 distinct simulated people under at most 5 controllers, launch stages A to H, persona chat, replay, comparisons and a comprehensive report, all inside a strict 30-minute wall-clock deadline. |

No AI provider is required. Every engine has an honest deterministic baseline and says explicitly when AI was not used. AI findings are never presented as confirmed without evidence.

---

## What's done, what's not done yet, and future plans

### Done

- **Platform foundation** — Fastify API with Node's built-in `node:sqlite` (no native database dependency), owner auth, sessions, hashed API tokens, persistent job queue with cancellation/timeouts/recovery, encrypted AI provider keys with per-task primary/fallback routing, findings ledger with retest, evidence store with redaction, audit log, and unified Markdown/JSON/HTML reports.
- **Four engines** — Review, Ghost Users, Security and Community are implemented end to end and wired into the dashboard and CLI.
- **Dashboard** — React + Vite SPA covering every module, wizards, evidence viewers, persona explorer, timeline replay and report exports.
- **CLI** — `drylaunch` with `up`/`open`/`skill`, login, review, ask, ghost, security (risky scans pause at `awaiting_approval`, exit code 2), community, findings and reports.
- **Zero-download Chrome extension relay** — MV3 "DryLaunch Relay" extension drives your own Chrome over `chrome.debugger`; no Chromium download on the server. Verified end to end in real Chrome and covered by the mock-extension protocol tests; see [docs/EXTENSION.md](docs/EXTENSION.md).
- **AI-agent interface** — the `drylaunch` CLI plus a public `skill.md` (served at `/skill.md`) that teaches agents to start DryLaunch, authenticate and run all four engines safely. No MCP server or OAuth flow to expose.
- **GitHub Action** — [`action.yml`](action.yml) with a dependency-free Node runner (`action/index.mjs`) reviews a pull request diff or files through a DryLaunch server, writes a job summary, posts/updates one PR comment, exposes outputs and can fail the check on a severity threshold.
- **Separate worker process** — run the API with `DRYLAUNCH_ROLE=api` and a dedicated worker (`npm run worker`) against the same SQLite data directory; the default single-process mode still runs both. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
- **Documentation** — README, architecture, API contract, CLI, extension, deployment, security, contributing and roadmap guides.
- **Packaging & CI** — Dockerfile, docker-compose, GitHub Actions CI workflow, Apache-2.0 license.
- **Tests** — `npm run typecheck`, `npm test` (23 unit/integration/CLI/worker/Action tests) and `npm run test:e2e` (production smoke over a built server, UI and CLI) pass. See [docs/PROJECT_TAKEOVER_REPORT.md](docs/PROJECT_TAKEOVER_REPORT.md).

### Not done yet

- **Live integrations** — GitHub App/webhooks and third-party AI providers are tested with mocks or unconfigured providers, never against live services; the GitHub Action is tested against the in-process server and a mock GitHub comments API, not yet from a GitHub-hosted runner in this repository's CI.
- **Multi-worker scaling** — one worker process per database; there is no distributed lock or external queue broker yet (single API + one worker is supported).
- **Accessibility / browser testing of the UI** — not yet covered.
- **Docker image build** — built and health-checked in CI, but not part of the local `npm test` suite.

### Future plans

- **Live end-to-end verification**: live GitHub App install, live AI provider smoke tests, GitHub-hosted Action run.
- **Multi-worker and queue scaling**.
- **UI accessibility and real-browser testing**.

---

## Quick start (from source)

Requirements: **Node.js 22.5 or newer** (Node 24+ recommended; the server uses the built-in `node:sqlite`, so there is no native database dependency) and npm.

```bash
npm install
npm run build          # builds the web dashboard and the CLI
npm start              # serves API + web dashboard on http://localhost:8787
```

Open http://localhost:8787 and create the owner account (email, name, password). Then:

1. **Create a project** in **Projects** (name, optional repo URL, and tell it whether the project has a website; adding an app URL enables Ghost Users).
2. Pick a module from the sidebar:
   - **Review**: paste a diff or upload files, or connect a GitHub repo.
   - **Ghost Users**: choose a persona, give a start URL and an objective, run a browser test.
   - **Security**: enter an authorized target and domains, run safe checks, approve risky ones when needed.
   - **Community**: answer the 12-question interview or supply a scenario brief, then start a simulation.
3. Read results in **Findings** and **Reports**. A unified cross-module report can be generated from the Reports page.

Development mode with hot reload (Vite on 5173, API and server on 8787):

```bash
npm run dev
```

The production dashboard at http://localhost:8787 is served by the Node server from `apps/web/dist`; run `npm run build` again after changing the web app.

### Docker

```bash
docker compose up --build
# or
docker build -t drylaunch .
docker run -p 8787:8787 -v drylaunch-data:/data -e DRYLAUNCH_SECRET="$(openssl rand -hex 32)" drylaunch
```

The container serves the API and built UI on port 8787 and stores SQLite, evidence, uploads and videos in `/data`. It does not bundle Chromium. Use the Chrome extension relay, or extend the image if you need server-side Playwright.

---

## Using the dashboard

- **Overview**: project health, recent runs, findings and queue activity.
- **Projects**: create and switch projects. Most modules operate on the selected project.
- **Review**: local diff/file review plus GitHub integration for pull requests and webhooks.
- **Ghost Users**: personas, browser tests, checkpoints and evidence (screenshots, console, network, dialogs).
- **Security**: scoped scans with approval gates for risky techniques and verified-positive reporting.
- **Community**: discovery interview, simulations, replay, persona chat and reports.
- **Findings**: the shared ledger across all modules, with retest and status workflow.
- **Reports**: module and unified reports, exportable as Markdown or JSON.
- **AI Gateway**: add providers and route each of the 11 AI tasks to a primary and fallback model.
- **Integrations**: connect GitHub and set up AI agents with the CLI and `skill.md`.
- **Settings**: API tokens, Browser Relay pairing, job queue, audit log and system status.

### The zero-download Chrome extension relay

Ghost Users can test your product through your own Chrome, with no Chromium or Playwright download on the server. The extension has been verified in real Chrome by pairing it and running a Ghost Users run through the relay; full details are in [docs/EXTENSION.md](docs/EXTENSION.md).

1. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select `apps/extension`.
2. In DryLaunch open **Settings → Browser Relay** and click **Create pairing code**.
3. Open the **DryLaunch Relay** extension, enter the server URL and the one-time code (format `ABCDE-FGHIJ`, valid 10 minutes), then click **Connect**.
4. Start a Ghost Users run with browser mode **Chrome extension relay** (or `auto`, which prefers an online relay).

The extension opens a dedicated background tab and controls it over Chrome's debugger protocol: navigate, click, fill, press, select, scroll, evaluate, screenshots, console messages, page errors, network failures, dialogs and multiple tabs. The run's authorized domains are enforced inside the tab. Pairing codes are single-use, relay tokens are stored hashed, and sessions can be disconnected or deleted at any time.

Server-side Playwright remains available as an optional fallback (requires a Chromium binary via `npx playwright install chromium` or `DRYLAUNCH_CHROMIUM_PATH`). If Playwright is missing and no relay is online, the run fails with an actionable message instead of pretending to work.

---

## AI agents (CLI + skill.md)

DryLaunch has no MCP server. The `drylaunch` CLI is the AI-agent interface, and the dashboard and REST API run on the same local server that the CLI starts.

### 1. Start DryLaunch with the CLI

```bash
npm run build          # once: builds the dashboard and CLI
npm run cli -- up --open
# or, once the CLI is on your PATH (npm link -w @drylaunch/cli):
drylaunch up --open
```

`drylaunch up` starts the API server and serves the built website on the same port, prints clickable local (`http://localhost:8787`) and network (`http://<LAN-IP>:8787`) URLs, and stays in the foreground until you press Ctrl+C. `--open` launches your browser; `--port` changes the port. If the website has not been built yet it builds it on first run. While it runs you can open the printed URL to watch runs, findings, evidence and reports; AI agents talk to DryLaunch only through the CLI.

### 2. Point your agent at skill.md

The repository root contains [`skill.md`](skill.md), a compact skill that teaches an agent how to start DryLaunch, sign in, pick a project and drive all four engines safely. It is served publicly from the running server:

- `GET http://localhost:8787/skill.md` (also `/SKILL.md`)
- `drylaunch skill` prints it (`--path` prints the file path or URL, `--json` returns JSON)

Install it for Claude Code:

```bash
mkdir -p .claude/skills/drylaunch
curl -fsSL http://localhost:8787/skill.md -o .claude/skills/drylaunch/SKILL.md
```

Or tell any agent: “Read http://localhost:8787/skill.md (or run `drylaunch skill`) and use the DryLaunch CLI to test this project.”

### 3. Sign the CLI in once

```bash
drylaunch login --server http://localhost:8787 --email you@example.com --password '...'
# or reuse a token from Settings → API tokens:
drylaunch login --server http://localhost:8787 --token dl_...
```

Tokens are stored in `~/.config/drylaunch/config.json` (mode 600), treated like passwords and revocable under **Settings → API tokens**. There is no OAuth flow, no `/mcp` endpoint and no `.well-known` metadata to expose or tunnel.

The dashboard shows the same setup and a live render of `skill.md` under **Integrations → AI agents (CLI)**.

---
## CLI

Build once (`npm run build`). Use `npm run cli -- <args>` from the repo, `node apps/cli/dist/index.js <args>`, or put it on your PATH with `npm link -w @drylaunch/cli` (then just `drylaunch`):

```bash
npm run cli -- login --server http://localhost:8787 --email you@example.com --password '...'

drylaunch status
drylaunch projects create "Acme App" --url https://staging.example.com
drylaunch review --diff ./change.patch --json
drylaunch ask --diff ./change.patch --question "What security issues does this introduce?"
drylaunch ghost run --url https://staging.example.com --objective "Sign up and upload a file" --browser extension
drylaunch security scan --url https://staging.example.com --domains staging.example.com --techniques tls,headers,exposure
drylaunch community simulate --mode scenario --population 250 --seed 42 --brief "Launch of Acme Notes on LinkedIn and Reddit"
drylaunch findings --json
drylaunch reports unified
drylaunch up --open
drylaunch skill
```

Risky security scans pause at `awaiting_approval` and exit with code 2 (also with `--json`) until approved with `drylaunch security approve <id> --approver "Name"`. Full command reference: [docs/CLI.md](docs/CLI.md).

---

## GitHub Action

The repository is also a GitHub Action. It sends the pull request diff (or whole files) to a DryLaunch server, waits for the review run, writes a job summary, posts or updates one PR comment and can fail the check on a severity threshold:

```yaml
name: DryLaunch Review
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: tibbxet/DryLaunch@main
        with:
          server-url: https://drylaunch.example.com   # any DryLaunch server reachable from the runner
          api-token: ${{ secrets.DRYLAUNCH_API_TOKEN }} # DryLaunch API token (Settings → API tokens)
          project: prj_...                            # project ID or exact name
          fail-on: high                               # critical | high | medium | low | none
```

Inputs: `server-url`, `api-token`, `project`, `command` (`review|describe|improve|ask`), `question`, `diff-file`, `base-ref`, `files`, `strictness`, `fail-on`, `post-comment`, `pr-number`, `github-token`, `timeout-seconds`. Outputs: `run-id`, `status`, `findings`, `highest-severity`, `failed`. See [`action.yml`](action.yml) for descriptions and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for server reachability and token notes.

---

## AI providers

Configure providers and per-task routes in the UI (**AI Gateway** page) or via `POST /api/ai/providers` and `PUT /api/ai/routes`. Supported provider kinds: `openai`, `openai_compatible` (for example vLLM, LM Studio, LiteLLM), `anthropic`, `gemini`, `ollama`. Keys are encrypted at rest with a key derived from `DRYLAUNCH_SECRET` and are never returned by the API.

Any of the 11 tasks can be routed to a primary and a fallback model. Unconfigured tasks return `400 ai_not_configured`, upstream failures return `502 ai_provider_error`, and each engine falls back to its deterministic mode with an explicit note.

---

## Configuration

All settings are environment variables (see [.env.example](.env.example)):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` / `HOST` | `8787` / `0.0.0.0` | Listen address. Use `0.0.0.0` so other devices and tunnels can reach the server. |
| `DRYLAUNCH_SECRET` | dev placeholder | Encrypts stored provider keys and signs sessions. Set this in production. Generate with `openssl rand -hex 32`. |
| `DRYLAUNCH_DATA_DIR` | `<repo>/data` | SQLite DB, evidence, uploads and videos. |
| `DRYLAUNCH_SECURE_COOKIES` | `0` | Set to `1` when serving over HTTPS. |
| `DRYLAUNCH_TRUST_PROXY` | `0` | Trust `X-Forwarded-*` for client IPs behind a reverse proxy. |
| `DRYLAUNCH_CONCURRENCY` | `3` | Concurrent background jobs per runner (in-process or worker). |
| `DRYLAUNCH_ROLE` | `all` | `all` (API + jobs), `api` (HTTP only) or `worker` (jobs only). |
| `DRYLAUNCH_WORKER_POLL_MS` | `1000` | Worker queue poll interval in milliseconds. |
| `DRYLAUNCH_CHROMIUM_PATH` | none | Chromium executable for optional Playwright fallback. |
| `DRYLAUNCH_LOG` | `1` | Set to `0` to disable request logs. |
| `DRYLAUNCH_CONFIG` (CLI) | `~/.config/drylaunch/config.json` | CLI config file (mode 600). |

### Separate worker process

By default one process serves the API and runs jobs. To split them, run the API with `DRYLAUNCH_ROLE=api` and a separate worker against the same data directory:

```bash
DRYLAUNCH_ROLE=api DRYLAUNCH_DATA_DIR=/var/lib/drylaunch DRYLAUNCH_SECRET=... npm start
DRYLAUNCH_DATA_DIR=/var/lib/drylaunch DRYLAUNCH_SECRET=... npm run worker
# or: npm run start:api  +  npm run worker
```

The worker polls the shared SQLite queue, recovers interrupted jobs on startup and executes all engine job types. Run one worker per database; see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for Docker, systemd and backup guidance.

---

## Tests

```bash
npm run typecheck      # shared + server + web + CLI
npm test               # unit + integration + CLI tests (in-process server, real HTTP, mock relay)
npm run build          # web + CLI production builds
npm run test:e2e       # production smoke: separate server process with built UI and built CLI binary
```

The suite covers scope enforcement below the network layer, review analyzers, seeded population determinism at 1,000 people, controller limits, the 30-minute deadline fields, the extension relay protocol via a mock extension, security approvals/positives/redaction, community replay/compare/reports, findings/retest, unified reports, public `/skill.md` serving and 404s for removed MCP/OAuth routes, error shapes, the CLI (including exit code 2 on approval pause), the split API/worker topology (`DRYLAUNCH_ROLE=api` + worker process), the GitHub Action against a mock GitHub comments API, and the built artifacts.

---

## Repository layout

```
apps/server      Fastify API, SQLite, job queue, AI gateway, engines, relay hub
apps/web         React + Vite dashboard
apps/cli         drylaunch CLI (no runtime dependencies, tsc build)
apps/extension   MV3 "DryLaunch Relay" Chrome extension (zero-download browser backend)
packages/shared  Shared contracts
action.yml       GitHub Action metadata; action/index.mjs is the dependency-free runner
docs/            Architecture, API contract, CLI, deployment, extension, security, contributing, roadmap, takeover report
tests/           Unit, integration, CLI, worker, Action and production smoke tests
```

More documentation:

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) describes the server, engines, data model and job system.
- [docs/API_CONTRACT.md](docs/API_CONTRACT.md) documents the REST endpoints.
- [docs/CLI.md](docs/CLI.md) is the full CLI reference.
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) covers deployment, Docker, the split API + worker mode, HTTPS and backups.
- [docs/EXTENSION.md](docs/EXTENSION.md) covers the Chrome extension relay: pairing, permissions, security and troubleshooting.
- [docs/SECURITY.md](docs/SECURITY.md) explains how to report vulnerabilities and the security model.
- [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) covers local setup, conventions and pull requests.
- [skill.md](skill.md) is the agent skill the CLI serves at `/skill.md`.
- [docs/ROADMAP.md](docs/ROADMAP.md) lists planned work.

---

## Honest limitations

- **Chrome extension**: Chrome/Chromium only (MV3 + `chrome.debugger`). The real unpacked extension has been verified in Chrome and the relay protocol is covered by a mock extension; other Chromium forks are untested.
- **Playwright**: not installed by default. Runs fail with an actionable message when neither a relay nor Chromium is available.
- **AI providers**: tested against unconfigured or unreachable providers and deterministic fallbacks; no live third-party provider is called in the test suite.
- **GitHub**: connection, webhook verification, PR fetch and review posting are implemented and tested with mocks; the GitHub Action is tested locally with a mock comments API. A live GitHub App installation and a GitHub-hosted Action run are not exercised by the tests.
- **Workers**: the split API/worker mode supports one worker per SQLite database; jobs are not distributed across multiple workers.
- **Community** is a model-driven simulation of synthetic personas. It is directional input, not a survey of real customers, and every report says so.
- **Security** checks are bounded and conservative and are not a replacement for a full penetration test. Only test systems you are authorized to test.

## License

Apache-2.0. See [LICENSE](LICENSE).
