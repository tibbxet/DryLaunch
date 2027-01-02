---
name: drylaunch
description: Use the DryLaunch CLI to review code, run Ghost Users browser tests, run authorized security scans, simulate community feedback, and read findings/reports from a local DryLaunch instance. Use when a user asks to test, review, audit, or validate their product with DryLaunch.
---

# DryLaunch via the CLI

DryLaunch is a self-hosted AI engineering platform with four engines: **Review**, **Ghost Users**, **Security**, and **Community**. Drive it from your terminal with the `drylaunch` CLI. There is no MCP server; the CLI is the agent interface, and the DryLaunch website/dashboard runs locally alongside it.

## Rule 0 — start DryLaunch first

The CLI only works while the DryLaunch server is running. Start it (this serves the API and the website on the same port) before doing anything else:

```bash
drylaunch up --open
```

- `drylaunch up` starts the server and the website, prints clickable local and network URLs, and keeps running until you stop it. `--open` opens the dashboard in your browser. Use `--port 8787` to change the port.
- If the CLI is not on your PATH yet, run `npm run cli -- up --open` from the DryLaunch repo root, or `node apps/cli/dist/index.js up --open`.
- If a server is already running, `drylaunch up` just reports the URL.
- The user can open the website at `http://localhost:8787` (or the printed LAN IP) while the server is running. Results, evidence, reports and settings are all visible there.
- Never start the server in the background and forget it; keep it running for the whole agent session.

## Connect the CLI (once per machine)

```bash
drylaunch login --server http://localhost:8787 --email you@example.com --password '…'
# or store an existing API token from Settings → API tokens:
drylaunch login --server http://localhost:8787 --token dl_…
```

The token is saved to `~/.config/drylaunch/config.json` (mode 600). Check with `drylaunch whoami`. Never print, echo or paste tokens into chat or logs.

## Pick a project

Most commands need a project. Create or select one:

```bash
drylaunch projects list
drylaunch projects create "Acme App" --description "Marketing site" --url https://staging.example.com
drylaunch projects use "Acme App"
drylaunch projects current
```

Pass `--project <id>` to any command to override the selected project. Add `--json` to most commands to get machine-readable output; prefer it and parse the JSON instead of scraping tables. Use `--no-color` for logs.

## Engines

### Review
```bash
drylaunch review --diff ./change.patch
drylaunch review --file src/app.ts --file src/lib.ts
drylaunch describe --diff ./change.patch
drylaunch improve --diff ./change.patch
drylaunch ask --diff ./change.patch --question "What security issues does this introduce?"
drylaunch review status <runId>
drylaunch review post <runId>        # post review to a connected GitHub PR
drylaunch review list
```
Deterministic analyzers always run; AI review runs only when a route is configured. Read the returned findings and summarise severity, confidence, file and line. Never claim AI output is verified truth.

### Ghost Users (browser testing)
```bash
drylaunch ghost personas
drylaunch ghost run --url https://staging.example.com --objective "Sign up and create a project" \
  --browser auto --allowed-domains staging.example.com
drylaunch ghost status <runId>
drylaunch ghost list
drylaunch ghost cancel <runId>
```
- The project must have an App URL (website) before Ghost Users accepts runs. If it has none, ask the user to add one in Projects; do not retry blindly.
- `--browser auto` prefers a paired Chrome extension relay, then Playwright.
- Chrome relay must be paired by the user in the dashboard: **Settings → Browser Relay → Create pairing code**, then connect the DryLaunch Relay extension.
- If the run fails asking for a relay or Chromium, tell the user to pair the extension or run `npx playwright install chromium`, and only then retry. Do not fabricate results.

### Security (authorized targets only)
```bash
drylaunch security techniques
drylaunch security scan --url https://staging.example.com --domains staging.example.com \
  --techniques tls,headers,exposure
drylaunch security status <assessmentId>
drylaunch security approve <assessmentId> --approver "Human Name"
drylaunch security stop <assessmentId>
drylaunch security list
```
- Only scan systems the user is explicitly authorized to test. If authorization is unclear, stop and ask.
- Safe checks run immediately. Risky techniques pause at `awaiting_approval` and the CLI exits with code **2**. Do not auto-approve on the user's behalf; ask the user, and only if they are the approver run `security approve` (or `--yes --approver "Name"` when they explicitly confirm).
- Summarise verified positives separately from unverified signals, and redact secrets from your reply.

### Community (simulated audience feedback)
```bash
drylaunch community simulate --mode product_launch --population 250 --seed 42 \
  --title "Launch feedback" --product "Acme App" --brief "…"
drylaunch community simulate --mode scenario --brief "…" --population 100
drylaunch community status <simId>
drylaunch community report <simId> --format md
drylaunch community compare <simId1> <simId2>
drylaunch community replay <simId> --seed N
drylaunch community list
```
Community output is synthetic persona feedback, not a survey of real customers. Say so when reporting it.

## Findings and reports
```bash
drylaunch findings --project <id> --module review|ghost|security|community --severity high --status open
drylaunch reports --project <id>
drylaunch reports unified --project <id>
drylaunch report <reportId> --format md|json|html
```
Link the user to the dashboard pages (for example `http://localhost:8787/review/<runId>`) when sharing detailed evidence.

## Discovery
```bash
drylaunch help                 # full command reference
drylaunch status               # server health, queue, AI routes, relay status
drylaunch skill                # print this skill file
```
You can also fetch this file from a running server: `GET http://localhost:8787/skill.md`.

## Exit codes and failure handling
- `0` — success
- `1` — error or failed run
- `2` — security scan paused awaiting human approval

If the CLI reports it cannot reach DryLaunch, start `drylaunch up` first. If authentication fails, ask the user to run `drylaunch login` (never ask them to paste a password or token into chat). Keep replies about DryLaunch focused on what the CLI returned, and include real run/report IDs and evidence.
