# DryLaunch CLI

The `drylaunch` CLI is a zero-runtime-dependency Node client for the DryLaunch REST API and the AI-agent interface for DryLaunch — it starts the server + website (`drylaunch up`) and serves `skill.md` to agents. It is built with `tsc` to `apps/cli/dist/index.js`.

## Installing / running

```bash
npm run build                    # builds web + CLI
npm run cli -- help              # run from source through tsx
node apps/cli/dist/index.js help # run the built binary
npm link -w @drylaunch/cli       # optional: puts `drylaunch` on your PATH
```

## Authentication and configuration

Config precedence: command flags → environment (`DRYLAUNCH_URL`, `DRYLAUNCH_TOKEN`) → config file.

```bash
drylaunch login --server http://localhost:8787 --email you@example.com --password '…'
drylaunch login --server http://localhost:8787 --token dl_…
drylaunch login --server http://localhost:8787 --email … --password … --with-token   # reuse DRYLAUNCH_TOKEN
drylaunch whoami
drylaunch status
```

`login` with email/password exchanges the session cookie for a named CLI API token (`dl_…`) and saves it with the selected server URL and project in `~/.config/drylaunch/config.json` (mode `600`; override path with `DRYLAUNCH_CONFIG`). The token is shown once by the server and stored only in that file.

Global flags:

| Flag | Meaning |
| --- | --- |
| `--server URL` | DryLaunch server (default `http://localhost:8787`). Also `DRYLAUNCH_URL`. |
| `--token TOKEN` | API token; also `DRYLAUNCH_TOKEN`. |
| `--project ID` | Project context (or select once with `projects use`). |
| `--json` | Machine-readable JSON on stdout (progress goes to stderr). |
| `--no-color` | Disable ANSI colours (`NO_COLOR` is also respected). |
| `--no-wait` | Return immediately after queuing work instead of polling to completion. |

`--url` always means the **target** URL for `ghost run` and `security scan`; use `--server` for the DryLaunch server (the `login` command accepts either).

Exit codes: `0` success, `1` error or run did not complete successfully, `2` security scan paused at `awaiting_approval` (also in `--json` mode).

## Running DryLaunch and AI agents

```bash
drylaunch up                                 # start server + website on port 8787 (foreground)
drylaunch up --port 9000 --open              # custom port, open the website in your browser
drylaunch open                               # open the running website in your browser
drylaunch skill                              # print skill.md (the agent skill)
drylaunch skill --path                       # print the skill.md path or URL
drylaunch skill --json                       # { path, content }
```

`up` runs `npm start -w @drylaunch/server` from the DryLaunch checkout (building the web dashboard on first run if `apps/web/dist/index.html` is missing), waits for `/api/health`, prints clickable local and network URLs plus the `/skill.md` URL, and stays in the foreground until Ctrl+C. If DryLaunch is already running at the target URL it just reports the URL. `--json` prints `{ running, url, lanUrl }`.

AI agents read `skill.md` — served publicly at `GET http://localhost:8787/skill.md` while DryLaunch runs — and work only through the CLI. There is no MCP endpoint.

## Projects

```bash
drylaunch projects list
drylaunch projects create "Acme App" --description "Marketing site + app"
drylaunch projects use prj_…
drylaunch projects current
```

`projects create` and `projects use` update the saved default project.

## Review

```bash
drylaunch review --diff change.patch                 # unified diff file, or `-` for stdin
git diff | drylaunch review --diff -
drylaunch review --file src/a.ts --file src/b.ts     # whole files
drylaunch review --pr 42 --connection cnn_…          # GitHub pull request
drylaunch describe --diff change.patch               # PR-style description
drylaunch improve --diff change.patch                # concrete improvements
drylaunch ask --diff change.patch --question "What security issues does this change introduce?"
drylaunch review list
drylaunch review status <runId>
drylaunch review post <runId>                        # post the stored review to GitHub
```

Static analyzers always run; AI analysis runs only when a Review route is configured (otherwise the run says so explicitly). Every run persists a `review` report and promotes findings to the shared register.

## Ghost Users

```bash
drylaunch ghost personas
drylaunch ghost run --url https://staging.example.com --objective "Sign up and create a project" \
    --browser extension --persona per_… --mode heuristic
drylaunch ghost list
drylaunch ghost status <runId>
drylaunch ghost cancel <runId>
```

`--browser auto|extension|playwright` (default `auto`). `auto` uses an online Chrome extension relay if one is connected, otherwise Playwright. `extension` requires an online relay (`relay_offline`, HTTP 409, with instructions). `--relay ses_…` selects a specific relay session. Pair the extension in **Settings → Browser Relay** (or **Ghost Users → Browser Relay**).

## Security

Only scan systems you own or have explicit written authorization to test.

```bash
drylaunch security techniques
drylaunch security scan --url https://staging.example.com \
    --domains staging.example.com --techniques tls,headers,exposure \
    --accounts accounts.json --env staging --exclude /logout \
    --time 10 --budget 80
drylaunch security list
drylaunch security status <assessmentId>
drylaunch security approve <assessmentId> --approver "Your Name"
drylaunch security stop <assessmentId>
```

- Scope requires an explicit target, authorized domains (defaults to the target hostname) and an authorized flag (the CLI always sends `authorized: true`; `--authorized-by "Name"` records the approver).
- Risky techniques (`xss`, `sqli`, `csrf`, `auth_ratelimit`, `open_redirect`) pause the scan at `phase: awaiting_approval`. The CLI exits **2** and prints the approve command. `--yes --approver "Name"` pre-approves in one step only when you are the approver; `--risk-approved` records risk approval on creation and the scan still pauses for a human.
- `--accounts accounts.json` supplies test accounts as `[{"label":"QA","email":"qa@example.com","password":"…","role":"user"}]`. Login testing is bounded to these accounts and never attempts credential stuffing.
- `--exclude /path` adds excluded paths on top of the built-in hard-deny list (`/logout`, `/signout`, `/delete-account`, `/shutdown`, …).
- Every request is checked against the scope inside the network client, including redirects; out-of-scope hosts are never contacted.

## Community

```bash
# Product-launch mode requires a completed 12-question interview in the project
drylaunch community simulate --interview int_… --population 250 --seed 42 \
    --title "Acme Notes launch" --features "offline mode,shared notebooks" \
    --channels linkedin,reddit

# Scenario mode works without an interview
drylaunch community simulate --mode scenario --population 60 --seed 7 \
    --title "Pricing change" --brief "Acme Notes raises its price from $8 to $29 per seat…" \
    --facts "41% would only pay under $15|Competitor charges $29"

drylaunch community list
drylaunch community status <simulationId>
drylaunch community report <simulationId> --format md|json
drylaunch community replay <simulationId> --seed 99
drylaunch community compare <id1> <id2> [<id3> …]
```

Options include `--mode product_launch|scenario`, `--population 10..1000`, `--seed`, `--brief`, `--product`, `--facts "a|b"`, `--features "a,b"`, `--channels "linkedin,x"`, `--duration` (≤30 minutes), `--ghost-run ghr_…` / `--ghost-url` for optional real Ghost Users evidence, and `--md` to print the report after completion. The simulation runs to completion regardless of who started it; closing the CLI does not stop the job unless you cancel it from the UI/API.

## Findings, reports and unified report

```bash
drylaunch findings --module review --severity high --status open --json
drylaunch reports
drylaunch reports unified --title "Launch readiness"
drylaunch report <reportId> --format md|json|html
```
