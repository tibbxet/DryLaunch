# MCP server

DryLaunch exposes a stateless **streamable HTTP** MCP endpoint at `POST /mcp` on the same port as the dashboard. Responses are JSON-RPC 2.0 JSON; no SSE stream is offered.

## Connect in three steps

1. **Copy the URL** from **Integrations → MCP server**: `http://<server-ip>:8787/mcp`. The dashboard shows this machine's LAN IP instead of `localhost`, so desktop MCP clients, containers and other devices can reach it. Both `/mcp` and `/mcp/` work. The server logs the same URL at startup, and authenticated `GET /api/mcp/info` returns it as JSON. If no LAN address is detected, or `DRYLAUNCH_PUBLIC_URL` is set, that value is used. A loopback `DRYLAUNCH_PUBLIC_URL` is ignored when the client itself connected over a non-loopback address, so OAuth metadata never points a remote client back at localhost.
2. **Choose authentication**: browser sign-in (OAuth, nothing to paste) or a bearer token created right on the same page.
3. **Test the connection** with the button on that page; it calls `tools/list` and lists the returned tools.

The server must listen on an address other than loopback for other devices to connect (`HOST=0.0.0.0` is the default).

## Connecting from ChatGPT or another hosted client

ChatGPT, Claude web and similar hosted clients connect from the internet, not from your browser. They reject private addresses such as `http://192.168.x.x:8787/mcp` and any plain `http://` URL ("Some app settings were rejected"). Expose DryLaunch over public HTTPS first:

1. Start an HTTPS tunnel or reverse proxy to port 8787, for example `cloudflared tunnel --url http://localhost:8787` or `ngrok http 8787`.
2. Start DryLaunch with `DRYLAUNCH_PUBLIC_URL` set to that HTTPS address (for example `DRYLAUNCH_PUBLIC_URL=https://drylaunch.example.com`) so OAuth metadata, discovery and the consent page all use the same public origin. If a tunnel forwards `X-Forwarded-Proto: https` and `X-Forwarded-Host`, those are honoured as well; set `DRYLAUNCH_SECURE_COOKIES=1` for HTTPS.
3. In ChatGPT, add the app with **Server URL** `https://drylaunch.example.com/mcp` and **Authentication** OAuth. Do not use the LAN URL. DryLaunch supports dynamic client registration for any `https://` callback, including ChatGPT's, PKCE S256, the RFC 9207 `iss` parameter and path-specific discovery endpoints for both `/mcp` and `/mcp/`.

Clients that cannot do OAuth on a hosted deployment can use a bearer token from **Settings → API tokens** if the client supports custom headers. The MCP panel warns when the shown URL is not HTTPS.

## Transport and authentication

Clients that support OAuth 2.1 can simply add the MCP URL and press continue: they discover the metadata below, register themselves, and the browser opens a DryLaunch sign-in and consent page. The issued access token is sent as `Authorization: Bearer …`.

- `GET /.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp` — protected resource metadata (RFC 9728).
- `GET /.well-known/oauth-authorization-server` (and `/.well-known/oauth-authorization-server/mcp`, `/.well-known/openid-configuration`) — authorization server metadata (RFC 8414).
- `POST /oauth/register` — dynamic client registration (RFC 7591). Public clients (`token_endpoint_auth_method: "none"`) and confidential clients are supported. Redirect URIs must be https, an http loopback address, or a native app scheme.
- `GET /oauth/authorize` — browser sign-in and consent page. PKCE (`S256`) is required. If there is no session yet, the page asks for the DryLaunch email and password first.
- `POST /oauth/token` — `authorization_code` (with `code_verifier`) and `refresh_token` grants. Access tokens last 1 hour; refresh tokens last 30 days and rotate on every use.
- `POST /oauth/revoke` — revoke an access or refresh token (RFC 7009).
- OAuth-issued access tokens appear in **Settings → API tokens** as `MCP via client name`. Deleting one revokes the whole connection, including refresh tokens.

API keys keep working for clients that only accept a header: send `Authorization: Bearer dl_…` with a token from **Settings → API tokens** (or `POST /api/auth/tokens`). Session cookies also work for browser-based clients.

- Unauthenticated `POST /mcp` returns HTTP **401** with `WWW-Authenticate: Bearer resource_metadata="http://…/.well-known/oauth-protected-resource/mcp"` and a JSON-RPC error `{ "jsonrpc":"2.0", "id":…, "error": { "code": -32001, "message": "Unauthorized…" } }`.
- `GET /mcp` — public Markdown documentation of the endpoint and tools (no authentication; useful for humans and agent discovery). With `Accept: text/event-stream` or an `MCP-Protocol-Version` header it returns **405**, because no SSE stream is offered. `DELETE /mcp` also returns 405 (sessions are stateless).
- Notifications (messages without `id`, e.g. `notifications/initialized`) return HTTP **202** with an empty body. A batch containing only notifications also returns 202.
- CORS: `/api/browser/relay*`, `/mcp`, `/oauth/*` and `/.well-known/*` send `Access-Control-Allow-Origin: *` for token-authenticated browser clients.

Supported methods: `initialize`, `notifications/*` (anything starting with `notifications/` is accepted with 202), `ping`, `tools/list`, `tools/call`, `resources/list`, `prompts/list`, plus batched arrays. Unknown methods return `-32601`; malformed JSON returns `-32700`; an invalid `jsonrpc` version returns `-32600`; invalid parameters return `-32602`; tool failures return a normal result with `isError: true` and explanatory text.

`initialize` echoes the requested protocol version (for example `2025-03-26` or `2025-06-18`) and reports `serverInfo: { name: "drylaunch", version: "0.1.0" }` with the `tools` capability.

## Quick check

Replace the URL with the network URL shown in Integrations → MCP server (for example `http://192.168.1.20:8787/mcp`).

```bash
TOKEN=dl_…
curl -s http://192.168.1.20:8787/mcp \
  -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Or use the CLI bridge (spawned by MCP clients that only support stdio):

```bash
drylaunch mcp serve
```

## Tools

| Tool | Required | Optional | Returns |
| --- | --- | --- | --- |
| `ghost_list_personas` | — | `projectId` | Preset and custom tester personas. |
| `ghost_request_test` | `projectId`, `objective`, `startUrl` | `allowedDomains`, `browserMode` (`auto`/`extension`/`playwright`), `relaySessionId`, `personaId`, `name`, `boundaries`, `maxSteps`, `mode` (`auto`/`ai`/`heuristic`), `credentials` | Queued Ghost Users run + job. `browserMode: "extension"` requires an online relay and fails with actionable text otherwise. |
| `ghost_get_test` | `runId` | — | Run status, summary, checkpoints, findings, evidence references. |
| `ghost_list_tests` | — | `projectId`, `limit` | Recent Ghost Users runs, newest first. |
| `list_projects` | — | — | All projects. |
| `list_findings` | — | `projectId`, `module`, `severity`, `status`, `confidence`, `limit` | Findings from all four modules plus counts. |
| `review_local_diff` | `projectId` + (`diff` or `files`) | `command` (`review`/`describe`/`improve`/`ask`), `question`, `title` | Queued review run id and job id; poll `GET /api/review/runs/:id` or use `get_report`. |
| `simulate_community` | `projectId` + (`interviewId` or `mode: "scenario"` + `scenarioBrief`) | `title`, `populationSize` (10–1000), `seed`, `features`, `launchChannels`, `scenarioFacts`, `productName`, `maxAiCalls`, `maxDurationMinutes` (≤30), `useGhostUsers`, `ghostRunId`, `ghostUrl` | Created simulation + job id. Poll the run or call `get_report` with `simulationId`. |
| `get_report` | one of `reportId`, `simulationId`, `projectId` | — | Full report (Markdown + structured content) for `reportId`/`simulationId`, or the recent report list for `projectId`. |

Tool inputs are validated with JSON Schema (type `object`). Tool results use the standard MCP content array with a single `text` item containing JSON. Tool errors set `isError: true` and explain what to fix (for example: no online Chrome extension relay — pair it in Settings → Browser Relay).

## Example: ask for a Ghost Users test

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "method": "tools/call",
  "params": {
    "name": "ghost_request_test",
    "arguments": {
      "projectId": "prj_…",
      "objective": "Sign up for a free trial and confirm the welcome email screen",
      "startUrl": "https://staging.example.com/",
      "allowedDomains": ["staging.example.com"],
      "browserMode": "extension"
    }
  }
}
```

Then poll `ghost_get_test` with the returned `runId` until its status is terminal. While a relay run is active, keep the paired Chrome window open.

## Resources and prompts

`resources/list` and `prompts/list` return empty arrays — DryLaunch exposes its capabilities as tools and reports rather than static resources.
