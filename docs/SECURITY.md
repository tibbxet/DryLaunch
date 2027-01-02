# Security Policy

## Supported versions

DryLaunch is pre-1.0 (`0.1.x`). Security fixes land on `main`; run the latest revision of `main` or a tagged release.

## Reporting a vulnerability

Please report security issues **privately** using GitHub's private vulnerability reporting on the repository:

1. Open `https://github.com/tibbxet/DryLaunch/security/advisories/new` (or the **Security** tab → **Report a vulnerability**).
2. Describe the issue, affected component, impact and reproduction steps.
3. Do not open a public issue, discussion or pull request with exploit details before a fix is available.

Include the minimum proof needed to reproduce. **Never paste real credentials, API tokens, session cookies or customer data** into a report; use dummy values and redact logs. Maintainers will acknowledge the report, coordinate a fix and credit reporters who want attribution.

There is no bug bounty program. Only test systems you own or have explicit written permission to test. Do not run DryLaunch's Security module or any other probe against third-party systems.

## Security model and operator responsibilities

DryLaunch is self-hosted software; the operator is responsible for the deployment. Key controls in the codebase:

- **Authentication** — owner account with scrypt password hashing, HttpOnly SameSite=Lax session cookies and hashed API tokens (`dl_...`). All `/api/*` routes require authentication unless explicitly listed as public (`/api/health`, `/api/system/status`, auth endpoints, the GitHub webhook endpoint verified by HMAC, and token-authenticated relay endpoints). Non-API GET/HEAD requests serve the SPA and public `/skill.md`.
- **Secrets at rest** — AI provider API keys and GitHub tokens are encrypted with AES-256-GCM using a key derived from `DRYLAUNCH_SECRET`. Rotating that value makes stored secrets unreadable; generate it with `openssl rand -hex 32` and keep it out of source control and logs.
- **Logs and evidence** — job messages and logs are redacted before persistence; evidence is stored under the data directory with metadata and hashes. Treat the data directory as sensitive.
- **GitHub integration** — webhook payloads are verified with HMAC-SHA256 (`x-hub-signature-256`) per connection secret and deduplicated by delivery ID. Tokens are scoped to what you grant the GitHub connection.
- **Chrome extension relay** — pairing codes are single use, expire after 10 minutes and are stored hashed; relay tokens are random, stored hashed and sent as `x-relay-token`. Pairing and relay endpoints never accept session cookies. Runs enforce their authorized domains inside the relay tab. See [EXTENSION.md](EXTENSION.md).
- **Security engine** — target scope (allowed hosts, excluded paths, deny list, request/time budgets, redirect re-validation, private/metadata network blocking) is enforced in `ScopedHttpClient` below the AI layer, not in prompts. Risky probes require explicit per-assessment human approval, and an emergency stop cancels the job and aborts in-flight requests. Verified positives are stored with redacted evidence.
- **AI boundary** — diffs, page content and other untrusted inputs are passed to models as untrusted data with instructions not to follow embedded prompts. Every engine has a deterministic baseline and labels AI-derived findings as unconfirmed.
- **Container** — the image runs as the non-root `node` user with a persistent `/data` volume.

Operator checklist for production:

1. Set a strong random `DRYLAUNCH_SECRET`; never use the development placeholder.
2. Serve over HTTPS and set `DRYLAUNCH_SECURE_COOKIES=1`; enable `DRYLAUNCH_TRUST_PROXY=1` only behind a trusted reverse proxy that overwrites forwarding headers.
3. Restrict network access to the API port and keep SQLite/data directories private.
4. Use least-privilege GitHub tokens (only what the Review integration needs) and create dedicated DryLaunch API tokens for CI/actions; revoke tokens you no longer use.
5. Keep Node.js and npm dependencies updated (`npm audit`, Dependabot) and review changes to the Chrome extension's permissions.
6. Back up the data directory securely and test restores.
7. Run the Security engine only against systems you are authorized to test.

## Known limitations

- DryLaunch is not a substitute for a professional penetration test or code audit; deterministic analyzers and the Security module are bounded, conservative checks.
- The automated test suite mocks external services (GitHub API, AI providers, Chrome relay); live deployments should verify their own network and credential configuration.
- Multi-worker HA is not implemented; run one worker per database to avoid competing recovery of running jobs.