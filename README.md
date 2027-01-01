# DryLaunch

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
- **Four engines** — Review, Ghost Users, Security and Community are implemented end to end and wired into the dashboard, CLI and MCP server.
- **Dashboard** — React + Vite SPA covering every module, wizards, evidence viewers, persona explorer, timeline replay and report exports.
- **CLI** — `drylaunch` with login, review, ask, ghost, security (risky scans pause at `awaiting_approval`, exit code 2), community, findings, reports and a stdio MCP bridge.
- **Zero-download Chrome extension relay** — MV3 "DryLaunch Relay" extension drives your own Chrome over `chrome.debugger`; no Chromium download on the server.
- **MCP server** — stateless streamable HTTP JSON-RPC endpoint with 9 tools, OAuth 2.1 (PKCE, dynamic client registration, consent, refresh tokens) and bearer-token auth. Works on your LAN and can be exposed to hosted clients through an HTTPS tunnel.
- **Packaging & CI** — Dockerfile, docker-compose, GitHub Actions CI workflow, Apache-2.0 license.
- **Tests** — `npm run typecheck`, `npm test` (21 unit/integration/CLI tests, ~13 s) and `npm run test:e2e` (production smoke over a built server, UI and CLI) pass per the takeover report. See [docs/PROJECT_TAKEOVER_REPORT.md](docs/PROJECT_TAKEOVER_REPORT.md).

### Not done yet

- **GitHub Action** — no `action.yml` yet; the Review engine cannot be dropped into another repo's workflow as an action.
- **Missing docs** — `docs/EXTENSION.md`, `docs/DEPLOYMENT.md` and the security/contributing docs referenced by the layout are not written yet.
- **Separate worker process** — jobs run in-process in the API server; the worker entrypoint described in `ARCHITECTURE.md` does not exist.
- **Real-browser verification** — the extension relay is tested against a mock extension; the real extension still needs a manual pass in Chrome. Server-side Playwright needs a Chromium binary and is an optional fallback.
- **Live integrations** — GitHub App/webhooks and third-party AI providers are tested with mocks or unconfigured providers, never against live services.
- **Docker image build** — not exercised by the automated tests.
- **Accessibility / browser testing of the UI** — not yet covered.

### Future plans

- Ship a **GitHub Action** for pull-request review.
- Write the remaining docs: extension, deployment, security and contributing guides.
- **Live end-to-end verification**: real Chrome extension run, live GitHub App install, live AI provider smoke tests, Docker build check.
- **UI accessibility and real-browser testing**.
- **Stable public MCP address** for hosted clients via a named Cloudflare tunnel or your own domain with HTTPS (free tunnel hostnames change on reconnect).

---

## Quick start (from source)

Requirements: **Node.js 22.5 or newer** (Node 24+ recommended; the server uses the built-in `node:sqlite`, so there is no native database dependency) and npm.

```bash
npm install
npm run build          # builds the web dashboard and the CLI
npm start              # serves API + web dashboard on http://localhost:8787
```

Open http://localhost:8787 and create the owner account (email, name, password). Then:

1. **Create a project** in **Projects** (name, app URL and optional repo URL).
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
- **Integrations**: connect GitHub and configure the MCP server.
- **Settings**: API tokens, Browser Relay pairing, job queue, audit log and system status.

### The zero-download Chrome extension relay

Ghost Users can test your product through your own Chrome, with no Chromium or Playwright download on the server:

1. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select `apps/extension`.
2. In DryLaunch open **Settings → Browser Relay** and click **Create pairing code**.
3. Open the **DryLaunch Relay** extension, enter the server URL and the one-time code (format `ABCDE-FGHIJ`, valid 10 minutes), then click **Connect**.
4. Start a Ghost Users run with browser mode **Chrome extension relay** (or `auto`, which prefers an online relay).

The extension opens a dedicated background tab and controls it over Chrome's debugger protocol: navigate, click, fill, press, select, scroll, evaluate, screenshots, console messages, page errors, network failures, dialogs and multiple tabs. The run's authorized domains are enforced inside the tab. Pairing codes are single-use, relay tokens are stored hashed, and sessions can be disconnected or deleted at any time.

Server-side Playwright remains available as an optional fallback (requires a Chromium binary via `npx playwright install chromium` or `DRYLAUNCH_CHROMIUM_PATH`). If Playwright is missing and no relay is online, the run fails with an actionable message instead of pretending to work.

---

## MCP server

DryLaunch runs a stateless **streamable HTTP** MCP server on the same port as the dashboard. It speaks JSON-RPC 2.0 and returns plain JSON (no SSE stream). Both `/mcp` and `/mcp/` work.

### Step 1: get the URL

Open **Integrations → MCP server** in the dashboard and copy the URL shown in step 1:

- On this machine or your local network, the panel shows `http://<LAN-IP>:8787/mcp` (for example `http://192.168.8.20:8787/mcp`). It uses the machine's real network IP, not `localhost`, so desktop apps, containers and other devices on the same network can reach it.
- If you set `DRYLAUNCH_PUBLIC_URL`, that address is used instead.
- Hosted clients such as ChatGPT, Claude web and other cloud services need a **public HTTPS** URL. See [Connecting ChatGPT and other hosted clients](#connecting-chatgpt-and-other-hosted-clients).

The server also prints the dashboard and MCP network URLs in its startup log. Scripts can call the authenticated endpoint `GET /api/mcp/info`, which returns `mcpUrl`, `localUrl`, `port`, `lanAddress`, `secure` and the tool list.

> The server must listen on an address other than loopback for other devices to reach it. `HOST=0.0.0.0` is the default.

### Step 2: choose authentication

Both options use the same URL. Pick whichever your client supports.

**Option A: OAuth 2.1 (browser sign-in, nothing to paste)**

Add the MCP URL in your client and continue. The client discovers DryLaunch, registers itself, and opens a DryLaunch sign-in and consent page in your browser. It receives its own access token automatically and sends it as `Authorization: Bearer ...`. Approved connections appear under **Settings → API tokens** as `MCP via client name`. Revoking one disconnects that client, including refresh tokens.

**Option B: bearer token (header)**

If your client only lets you set headers, create a token right on **Integrations → MCP server → Bearer token** (or under **Settings → API tokens**) and send:

```
Authorization: Bearer dl_...
```

The token value is shown once. Only a hash and prefix are stored. Treat it like a password. Session cookies also work for browser-based clients.

### Step 3: test the connection

On the MCP page click **Test tools/list**. It calls `tools/list` through the endpoint and reports the returned tools (or a clear 401/error message). From a terminal you can do the same:

```bash
# With a bearer token (use your network or public URL)
curl -s http://<your-host>:8787/mcp \
  -H "Authorization: Bearer $TOKEN" \
  -H "content-type: application/json" \
  -H "accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

A browser or plain `curl http://<host>:8787/mcp` returns the Markdown capability document.

### Client configuration examples

OAuth (for example Claude Code CLI):

```bash
claude mcp add --transport http drylaunch http://<your-host>:8787/mcp
```

Generic JSON config for clients that use `mcpServers`:

```json
{
  "mcpServers": {
    "drylaunch": {
      "type": "http",
      "url": "http://<your-host>:8787/mcp"
    }
  }
}
```

With a bearer token:

```json
{
  "mcpServers": {
    "drylaunch": {
      "type": "http",
      "url": "http://<your-host>:8787/mcp",
      "headers": { "Authorization": "Bearer dl_YOUR_API_TOKEN" }
    }
  }
}
```

MCP clients that only support stdio can use the built-in bridge, which forwards stdio to the HTTP endpoint:

```bash
drylaunch mcp serve
```

### Exposing the MCP server to the internet (SSH tunnel or Cloudflare Tunnel)

Hosted clients such as ChatGPT, Claude web and similar services connect from the internet, not from your browser. Pick either a Cloudflare Tunnel (`cloudflared`, not a Worker script) or an SSH reverse tunnel, then point the client at the resulting `https://` URL.

ChatGPT, Claude web and similar hosted clients connect from the internet, not from your browser. They reject private addresses such as `http://192.168.x.x:8787/mcp` and any plain `http://` URL, and show a message like "Some app settings were rejected. Check the server URL or tunnel ID, icon, and authentication settings." That means the URL is not reachable over public HTTPS.

1. **Start an HTTPS tunnel or reverse proxy to port 8787.** Keep it running for as long as the client needs access.

   **Cloudflare Tunnel (cloudflared quick tunnel)** — download once, no sudo, no Cloudflare account needed:

   ```bash
   curl -L -o ~/.local/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64
   chmod +x ~/.local/bin/cloudflared
   cloudflared tunnel --url http://localhost:8787
   ```

   **Or an SSH reverse tunnel** with localhost.run (create a key once, then connect):

   ```bash
   ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519 -N ""
   ssh -o ServerAliveInterval=30 -o ExitOnForwardFailure=yes -i ~/.ssh/id_ed25519 -R 80:localhost:8787 nokey@localhost.run
   ```

   Either tool prints an `https://...` URL. Copy that host.

2. **Start DryLaunch with the HTTPS URL** so OAuth metadata, discovery, the consent page and generated links all use the public origin:

   ```bash
   cd /path/to/DryLaunch
   DRYLAUNCH_PUBLIC_URL=https://<your-public-host> npm run dev
   ```

   If DryLaunch is already running, stop it first (`fuser -k 8787/tcp 5173/tcp` or Ctrl+C in its terminal) and start it again with the variable set. For a production build use the same variable with `npm start`. Set `DRYLAUNCH_SECURE_COOKIES=1` when serving over HTTPS.

3. **Check the public URL from outside**, without logging in:

   ```bash
   curl -s https://<your-public-host>/.well-known/oauth-protected-resource/mcp
   ```

   You should see `"resource":"https://<your-public-host>/mcp"` and `"authorization_servers":["https://<your-public-host>"]`. If you get "This tunnel isn't connected", the tunnel dropped and must be reconnected. If you see `http://` or `localhost`, `DRYLAUNCH_PUBLIC_URL` is not set correctly.

4. **In ChatGPT** open **Plugins → Add** and fill in:
   - **Name**: DryLaunch
   - **Connection**: Server URL `https://<your-public-host>/mcp`
   - **Authentication**: OAuth (leave Advanced OAuth settings at defaults)

   Click **Create as a plugin**. ChatGPT registers itself, opens the DryLaunch sign-in and consent page, and after you approve, the tools become available.

5. **Client-side notes**
   - The tunnel and DryLaunch must both stay running while the client uses the server.
   - Free tunnels get a new hostname whenever they reconnect. Update `DRYLAUNCH_PUBLIC_URL`, restart DryLaunch, and update the Server URL in ChatGPT if the host changes. Use a named Cloudflare tunnel or your own domain for a stable address.
   - If ChatGPT still rejects the app, confirm the public URL works from a mobile hotspot or another network, and check that `/.well-known/oauth-authorization-server` on that host reports the same HTTPS issuer.
   - DryLaunch accepts dynamic client registration for any `https://` callback (including ChatGPT's), PKCE S256, the RFC 9207 `iss` parameter, forwarded `X-Forwarded-Proto` / `X-Forwarded-Host` headers, and discovery paths for both `/mcp` and `/mcp/`.
   - Clients that cannot do OAuth on a hosted deployment can use a bearer token if they support custom headers inside the plugin request.

### Tools

| Tool | Required | Optional | What it does |
| --- | --- | --- | --- |
| `ghost_list_personas` | none | `projectId` | List preset and custom tester personas. |
| `ghost_request_test` | `projectId`, `objective`, `startUrl` | `allowedDomains`, `personaId`, `mode`, `browserMode`, `relaySessionId`, `maxSteps`, `boundaries` | Queue a Ghost Users browser test. `browserMode` is `auto`, `extension` or `playwright`. Returns a run id to poll. |
| `ghost_get_test` | `runId` | none | Get a run with status, summary, checkpoints, findings and evidence. |
| `ghost_list_tests` | none | `projectId` | List Ghost Users runs, newest first. |
| `list_projects` | none | none | List all projects. |
| `list_findings` | none | `projectId`, `module`, `severity`, `status` | Query the shared findings ledger. |
| `review_local_diff` | `projectId` plus `diff` or `files` | `command`, `question` | Queue a deterministic plus optional AI review. Returns a run id to poll. |
| `simulate_community` | `projectId` plus `interviewId` or `mode: "scenario"` with `scenarioBrief` | `title`, `populationSize`, `seed`, `productName`, `useGhostUsers`, `ghostRunId`, `maxDurationMinutes` | Start a Community simulation (10 to 1,000 simulated people, 30-minute cap). |
| `get_report` | one of `reportId`, `simulationId`, `projectId` | none | Fetch a report or list recent reports for a project. |

Example tool call:

```bash
curl -s http://<your-host>:8787/mcp \
  -H "Authorization: Bearer $TOKEN" \
  -H "content-type: application/json" \
  -H "accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_projects","arguments":{}}}'
```

Example asking a Ghost Users test:

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "method": "tools/call",
  "params": {
    "name": "ghost_request_test",
    "arguments": {
      "projectId": "prj_...",
      "objective": "Sign up for a free trial and confirm the welcome email screen",
      "startUrl": "https://staging.example.com/",
      "allowedDomains": ["staging.example.com"],
      "browserMode": "extension"
    }
  }
}
```

Then poll `ghost_get_test` with the returned `runId` until it reaches a terminal status.

### Protocol and OAuth details

- **Methods**: `initialize`, `notifications/*` (HTTP 202 with empty body), `ping`, `tools/list`, `tools/call`, `resources/list`, `prompts/list`, and JSON-RPC batches. Unknown methods return `-32601`, malformed JSON `-32700`, invalid requests `-32600`, invalid params `-32602`. Tool failures return a normal result with `isError: true` and a readable message.
- **Auth**: OAuth 2.1 with PKCE (`S256` required), dynamic client registration, browser sign-in and consent, refresh tokens (30 days, rotating), or `Authorization: Bearer dl_...`. OAuth access tokens last 1 hour.
- **Unauthenticated POST /mcp** returns HTTP 401 with `WWW-Authenticate: Bearer realm="drylaunch", resource_metadata="<base>/.well-known/oauth-protected-resource/mcp", scope="mcp:tools"` and a JSON-RPC error `-32001`.
- **Discovery**:
  - `GET /.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp` (plus `/mcp/`) for protected resource metadata (RFC 9728).
  - `GET /.well-known/oauth-authorization-server` (plus `/mcp`, `/mcp/`), `/.well-known/openid-configuration` and `/openid-configuration/mcp` for authorization server metadata (RFC 8414).
  - `POST /oauth/register` (RFC 7591), `GET/POST /oauth/authorize`, `POST /oauth/token`, `POST /oauth/revoke`.
- **GET /mcp**: public Markdown documentation for humans and agents. With `Accept: text/event-stream` or an `MCP-Protocol-Version` header it returns 405 because no SSE stream is offered. `DELETE /mcp` also returns 405 (sessions are stateless).
- **CORS**: `/mcp`, `/oauth/*`, `/.well-known/*` and the browser relay paths send `Access-Control-Allow-Origin: *` for token-authenticated clients.
- **Audit**: state-changing tool calls (starting tests, reviews, simulations) are recorded in the audit log under the authenticated user.

Full command and protocol reference: [docs/MCP.md](docs/MCP.md) and [docs/API_CONTRACT.md](docs/API_CONTRACT.md).

---

## CLI

Build once (`npm run build`). Use `npm run cli -- <args>` from the repo, `node apps/cli/dist/index.js <args>`, or put it on your PATH with `npm link -w @drylaunch/cli` (then just `drylaunch`):

```bash
npm run cli -- login --server http://localhost:8787 --email you@example.com --password '...'

drylaunch status
drylaunch projects create "Acme App"
drylaunch review --diff ./change.patch --json
drylaunch ask --diff ./change.patch --question "What security issues does this introduce?"
drylaunch ghost run --url https://staging.example.com --objective "Sign up and upload a file" --browser extension
drylaunch security scan --url https://staging.example.com --domains staging.example.com --techniques tls,headers,exposure
drylaunch community simulate --mode scenario --population 250 --seed 42 --brief "Launch of Acme Notes on LinkedIn and Reddit"
drylaunch findings --json
drylaunch reports unified
drylaunch mcp serve
```

Risky security scans pause at `awaiting_approval` and exit with code 2 (also with `--json`) until approved with `drylaunch security approve <id> --approver "Name"`. Full command reference: [docs/CLI.md](docs/CLI.md).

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
| `DRYLAUNCH_PUBLIC_URL` | auto (request host / LAN IP) | Optional fixed public URL for links, OAuth and MCP. Set it to your HTTPS tunnel or reverse proxy address for hosted clients. Loopback values are ignored for non-loopback requests. |
| `DRYLAUNCH_SECURE_COOKIES` | `0` | Set to `1` when serving over HTTPS. |
| `DRYLAUNCH_TRUST_PROXY` | `0` | Trust `X-Forwarded-*` for client IPs behind a reverse proxy. |
| `DRYLAUNCH_CONCURRENCY` | `3` | Concurrent background jobs. |
| `DRYLAUNCH_CHROMIUM_PATH` | none | Chromium executable for optional Playwright fallback. |
| `DRYLAUNCH_LOG` | `1` | Set to `0` to disable request logs. |
| `DRYLAUNCH_CONFIG` (CLI) | `~/.config/drylaunch/config.json` | CLI config file (mode 600). |

---

## Tests

```bash
npm run typecheck      # shared + server + web + CLI
npm test               # unit + integration + CLI tests (in-process server, real HTTP, mock relay)
npm run build          # web + CLI production builds
npm run test:e2e       # production smoke: separate server process with built UI and built CLI binary
```

The suite covers scope enforcement below the network layer, review analyzers, seeded population determinism at 1,000 people, controller limits, the 30-minute deadline fields, the extension relay protocol via a mock extension, security approvals/positives/redaction, community replay/compare/reports, findings/retest, unified reports, MCP JSON-RPC and OAuth (including forwarded HTTPS tunnel headers), error shapes, the CLI (including exit code 2 on approval pause) and the built artifacts.

---

## Repository layout

```
apps/server      Fastify API, SQLite, job queue, AI gateway, engines, MCP, OAuth, relay hub
apps/web         React + Vite dashboard
apps/cli         drylaunch CLI (no runtime dependencies, tsc build)
apps/extension   MV3 "DryLaunch Relay" Chrome extension (zero-download browser backend)
packages/shared  Shared contracts
docs/            Architecture, API contract, CLI, MCP, roadmap, takeover report
tests/           Unit, integration, CLI and production smoke tests
```

More documentation:

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) describes the server, engines, data model and job system.
- [docs/API_CONTRACT.md](docs/API_CONTRACT.md) documents the REST, MCP and OAuth endpoints.
- [docs/CLI.md](docs/CLI.md) is the full CLI reference.
- [docs/MCP.md](docs/MCP.md) covers the MCP transport, OAuth and tools in detail.
- [docs/ROADMAP.md](docs/ROADMAP.md) lists planned work.

---

## Honest limitations

- **Chrome extension**: the relay protocol and Ghost Users flow are tested end to end with a mock extension; the real MV3 extension in `apps/extension` requires a manual check in Chrome.
- **Playwright**: not installed by default. Runs fail with an actionable message when neither a relay nor Chromium is available.
- **AI providers**: tested against unconfigured or unreachable providers and deterministic fallbacks; no live third-party provider is called in the test suite.
- **GitHub**: connection, webhook verification, PR fetch and review posting are implemented and tested with mocks; a live GitHub App installation is not exercised by the tests.
- **Community** is a model-driven simulation of synthetic personas. It is directional input, not a survey of real customers, and every report says so.
- **Security** checks are bounded and conservative and are not a replacement for a full penetration test. Only test systems you are authorized to test.
- **Tunnels**: free tunnel hostnames change when they reconnect. For a permanent MCP address for hosted clients, use a named tunnel or your own domain with HTTPS.

## License

Apache-2.0. See [LICENSE](LICENSE).
