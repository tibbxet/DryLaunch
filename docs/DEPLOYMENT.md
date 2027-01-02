# Deploying DryLaunch

DryLaunch is a self-hostable Node.js application: a Fastify API + static dashboard, SQLite via Node's built-in `node:sqlite`, and a persistent job queue. It can run as one process or split into an API process and a worker process.

## Requirements

- **Node.js 22.5 or newer** (Node 24 recommended). No native database or build toolchain is needed.
- npm.
- A browser backend for Ghost Users: either the paired Chrome extension relay (`apps/extension`, see [EXTENSION.md](EXTENSION.md)) or Chromium for the optional server-side Playwright fallback (`npx playwright install chromium` or `DRYLAUNCH_CHROMIUM_PATH`).
- Optional: Docker / Docker Compose.

## Run from source

```bash
npm ci
npm run build            # builds the web dashboard and the drylaunch CLI
DRYLAUNCH_SECRET="$(openssl rand -hex 32)" npm start
```

Open `http://localhost:8787` and create the owner account. The server serves the API and the built dashboard on one port and stores everything under `DRYLAUNCH_DATA_DIR` (default `./data`).

For a background service, run the built server with a process manager or systemd:

```ini
[Service]
WorkingDirectory=/opt/drylaunch
Environment=DRYLAUNCH_DATA_DIR=/var/lib/drylaunch
Environment=DRYLAUNCH_SECRET=<long-random-secret>
Environment=DRYLAUNCH_SECURE_COOKIES=1
ExecStart=/usr/bin/npm start
Restart=on-failure
User=drylaunch
```

## Process roles: single process or API + worker

`DRYLAUNCH_ROLE` controls what a process does:

| Value | Behaviour |
| --- | --- |
| `all` (default) | API + job runner in one process. Best for local use and small single-node deployments. |
| `api` | Serves the REST API and dashboard only. Enqueues jobs into SQLite but does not execute them. |
| `worker` | Runs background engine jobs only; no HTTP server. |

To split the workload:

```bash
# terminal 1 — API only
DRYLAUNCH_ROLE=api DRYLAUNCH_DATA_DIR=/var/lib/drylaunch DRYLAUNCH_SECRET=... npm start

# terminal 2 — worker (same data dir / DB, same DRYLAUNCH_SECRET)
DRYLAUNCH_DATA_DIR=/var/lib/drylaunch DRYLAUNCH_SECRET=... npm run worker
```

Or with the convenience scripts: `npm run start:api` and `npm run worker`.

Notes:

- Both processes must point at the **same local data directory or `DRYLAUNCH_DB_PATH`** and share the same `DRYLAUNCH_SECRET` (needed for decrypting provider/GitHub secrets). SQLite runs in WAL mode with a busy timeout, which is fine on a local disk; avoid network filesystems for the data directory.
- The worker polls the queue every `DRYLAUNCH_WORKER_POLL_MS` milliseconds (default 1000). On startup it marks any `running` jobs left by a previous worker as `interrupted` and resumes queued jobs.
- Run **one worker process per database**. Multi-worker HA is not implemented (no distributed lock/broker).
- If the API runs with `DRYLAUNCH_ROLE=api` and no worker is running, queued jobs stay `queued` until a worker starts.
- With `DRYLAUNCH_ROLE=api`, signal handling and graceful shutdown still close the HTTP server; the worker aborts in-flight jobs and exits on `SIGINT`/`SIGTERM`.

## Configuration reference

All configuration is environment variables (see [.env.example](../.env.example)):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` / `HOST` | `8787` / `0.0.0.0` | API listen address. |
| `DRYLAUNCH_SECRET` | dev placeholder | **Set in production.** Encrypts stored AI provider keys and GitHub tokens and signs sessions. Generate with `openssl rand -hex 32`. Changing it invalidates stored encrypted secrets and sessions. |
| `DRYLAUNCH_DATA_DIR` | `<repo>/data` | Root for SQLite, evidence, uploads and videos. |
| `DRYLAUNCH_DB_PATH` | `<dataDir>/drylaunch.db` | Optional explicit SQLite path. |
| `DRYLAUNCH_ROLE` | `all` | `all`, `api` or `worker` (see above). |
| `DRYLAUNCH_WORKER_POLL_MS` | `1000` | Worker queue poll interval. |
| `DRYLAUNCH_CONCURRENCY` | `3` | Concurrent jobs a runner (in-process or worker) may execute. |
| `DRYLAUNCH_SECURE_COOKIES` | `0` | Set to `1` when served over HTTPS so the session cookie has `Secure`. |
| `DRYLAUNCH_TRUST_PROXY` | `0` | Set to `1` behind a reverse proxy so client IPs and rate limits use `X-Forwarded-For`. Only enable when a trusted proxy strips incoming forwarding headers. |
| `DRYLAUNCH_CHROMIUM_PATH` | none | Chromium executable for optional Playwright fallback. |
| `DRYLAUNCH_LOG` | `1` | Set to `0` to disable request/job logs (the worker's startup/shutdown lines also respect it). |
| `DRYLAUNCH_DEBUG` | unset | Set to `1` to include stack traces in 5xx responses (development only). |
| `DRYLAUNCH_CONFIG` | `~/.config/drylaunch/config.json` | CLI config path. |
| `DRYLAUNCH_URL` / `DRYLAUNCH_TOKEN` | — | CLI server URL / API token overrides. |

## Docker

```bash
docker compose up --build
# or
docker build -t drylaunch .
docker run -d --name drylaunch -p 8787:8787 \
  -v drylaunch-data:/data \
  -e DRYLAUNCH_SECRET="$(openssl rand -hex 32)" \
  drylaunch
```

The image serves the API and built UI on port 8787, stores state in `/data`, runs as the non-root `node` user and does not bundle Chromium. Use the Chrome extension relay, or extend the image with a Chromium binary and set `DRYLAUNCH_CHROMIUM_PATH`.

To run the split API + worker topology with the same image and volume:

```yaml
services:
  api:
    build: .
    environment:
      DRYLAUNCH_ROLE: api
      DRYLAUNCH_DATA_DIR: /data
      DRYLAUNCH_SECRET: ${DRYLAUNCH_SECRET:?set a long random secret}
    ports: ["8787:8787"]
    volumes: ["drylaunch-data:/data"]
    restart: unless-stopped
  worker:
    build: .
    command: ["npm", "run", "worker", "-w", "@drylaunch/server"]
    environment:
      DRYLAUNCH_ROLE: worker
      DRYLAUNCH_DATA_DIR: /data
      DRYLAUNCH_SECRET: ${DRYLAUNCH_SECRET:?set a long random secret}
    volumes: ["drylaunch-data:/data"]
    restart: unless-stopped
volumes:
  drylaunch-data:
```

Only the `api` service exposes a port. Scale the API horizontally only if all replicas share the same local SQLite data directory — for most deployments one API and one worker on one host is the intended shape.

## HTTPS and reverse proxy

Terminate TLS at a reverse proxy (Caddy, nginx, Traefik, or a platform load balancer) and forward to the API port:

- Set `DRYLAUNCH_SECURE_COOKIES=1` and `DRYLAUNCH_TRUST_PROXY=1`.
- Keep `HOST=0.0.0.0` inside the container/host and restrict port 8787 at the firewall so only the proxy reaches it.
- The GitHub Action and the Chrome extension need a URL they can reach. For GitHub-hosted runners that must be a public HTTPS URL (or use a self-hosted runner with access to an internal address).
- Do not expose the SQLite data directory or worker port (the worker has no HTTP listener).

## Upgrades and backups

- **Upgrade**: pull the new revision, run `npm ci && npm run build`, then restart the API and worker. Schema creation/migrations run automatically on startup (`initDb`).
- **Backup**: back up the entire `DRYLAUNCH_DATA_DIR` (`drylaunch.db`, `drylaunch.db-wal`, `drylaunch.db-shm`, `evidence/`, `uploads/`, `videos/`). For a consistent snapshot stop the API and worker first, or use `sqlite3 drylaunch.db ".backup backup.db"` while running. Backups contain encrypted provider keys and plain evidence — protect them like production data.
- Keep `DRYLAUNCH_SECRET` stable across restores and replicas.

## GitHub Action

The repository root contains `action.yml` with a dependency-free Node runner in `action/index.mjs`. Point it at a reachable DryLaunch server and an API token stored as a repository secret:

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
          server-url: https://drylaunch.example.com
          api-token: ${{ secrets.DRYLAUNCH_API_TOKEN }}
          project: prj_...
          fail-on: high
```

Create the API token in **Settings → API tokens** (or `drylaunch login` creates one) and add it as `DRYLAUNCH_API_TOKEN` in the target repository. The action sends the PR diff (or whole files) to DryLaunch, polls the review run, writes a job summary, posts or updates one PR comment, sets outputs and optionally fails on a severity threshold. See the README and `action.yml` for every input and output.

## Health check

`GET /api/health` returns `{ "ok": true, ... }` without authentication. Use it for container and load-balancer checks. `GET /api/system/status` reports queue, module readiness and relay state (with authentication).

## Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| Jobs stay `queued` | API is running with `DRYLAUNCH_ROLE=api` and no worker is running; start `npm run worker` with the same data directory. |
| `database is locked` | Data directory is on a network filesystem or another process holds long write locks; use local disk and WAL (default). |
| Login cookie not sent over HTTPS | Set `DRYLAUNCH_SECURE_COOKIES=1` only when actually serving HTTPS; behind a proxy set `DRYLAUNCH_TRUST_PROXY=1`. |
| Provider keys/GitHub tokens fail to decrypt after restart | `DRYLAUNCH_SECRET` changed; restore the original secret and re-save the affected credentials if needed. |
| Ghost Users run fails with missing browser | Pair the Chrome extension relay or install Chromium (`npx playwright install chromium`) and set `DRYLAUNCH_CHROMIUM_PATH` if needed. |
| Action cannot reach the server | The server URL must be reachable from the runner (public HTTPS or a self-hosted runner). Check `server-url`. |