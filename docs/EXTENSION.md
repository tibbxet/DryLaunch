# DryLaunch Relay Chrome extension

`apps/extension` is the **DryLaunch Relay**, a Manifest V3 Chrome extension that lets Ghost Users drive a real Chrome tab without downloading Chromium or Playwright on the server. It is the zero-download browser backend for browser tests.

## How it works

1. You pair the extension with a running DryLaunch server using a one-time pairing code.
2. The extension opens a dedicated background tab and attaches Chrome's DevTools Protocol (`chrome.debugger`) to it.
3. While paired, its service worker long-polls the DryLaunch server for commands (navigate, click, fill, press, select, scroll, evaluate, screenshot, wait, flush events) and sends back results and page events.
4. Ghost Users runs in `extension` or `auto` mode send their browser actions through this relay. Each run's authorized domains are enforced inside the tab with the Fetch domain: out-of-scope hosts and non-web schemes are blocked before a request leaves Chrome.
5. The extension reports console messages, page errors, failed network requests, dialogs, navigation and screenshots as evidence. Findings and reports are produced by Ghost Users exactly as with server-side Playwright.

There is no build step and no external dependency: the folder is plain JavaScript, HTML and CSS.

## Install (unpacked, per Chrome profile)

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `apps/extension` folder from the DryLaunch checkout.
3. Pin **DryLaunch Relay** to the toolbar so its popup is easy to open.

Updating the extension is a matter of reloading it from `chrome://extensions` after pulling changes.

## Pair with a DryLaunch server

1. In the DryLaunch dashboard open **Settings → Browser Relay** (or **Ghost Users → Browser Relay**) and click **Create pairing code**. Codes look like `ABCDE-FGHIJ` and are valid for 10 minutes and single use.
2. Open the **DryLaunch Relay** popup, enter the server URL (for example `http://localhost:8787` or your HTTPS deployment URL) and the pairing code, then click **Connect**.
3. The popup shows **Connected** with the session ID, relay tab and protocol version. The extension stores the server URL, session ID and relay token in `chrome.storage.local`; the server stores only hashes of the pairing code and relay token.
4. Pairing opens a dedicated background tab. Keep that tab open — closing it detaches the debugger and marks the relay offline, and you reconnect from the popup.

The popup's **Reconnect** re-establishes the relay tab and polling loop; **Disconnect** tells the server the relay is going away. Sessions can also be disconnected or deleted from the dashboard.

## Use it in a run

- Dashboard: start a Ghost Users run with browser mode **Chrome extension relay** (or **auto**, which prefers an online relay).
- CLI: `drylaunch ghost run --url https://staging.example.com --objective "Sign up" --browser extension` (add `--relay ses_...` to select a specific paired session).
- If the run requests `extension` mode and no relay is online, DryLaunch returns `relay_offline` (HTTP 409 / CLI exit 1) with instructions instead of pretending to work.

## Permissions

| Permission | Why it is needed |
| --- | --- |
| `debugger` | Attaches the DevTools Protocol to the dedicated relay tab to drive pages and capture screenshots/console/network events. |
| `tabs` | Opens and tracks the dedicated relay tab; reads tab title/URL for status. |
| `storage` | Remembers the server URL, session, relay token and tab ID across service-worker restarts. |
| `alarms` | Keeps the MV3 service worker alive while paired so the long-poll loop continues. |
| `<all_urls>` | The user chooses which staging or production site Ghost Users should test; the run's allowed domains are enforced at runtime. |

Chrome shows a "DryLaunch Relay started debugging this browser" infobar while the debugger is attached. Close DevTools on the relay tab if attaching fails, then click **Reconnect** in the popup.

## Security notes

- Pairing codes are single use and expire after 10 minutes. Relay tokens are random, stored hashed on the server, and sent to the relay endpoints as `x-relay-token` (never with the user's session cookie).
- The relay HTTP endpoints (`/api/browser/relay/pair` and `/api/browser/relay/:id/*`) are authenticated by the pairing code or per-session relay token, not by a user session.
- Allowed domains come from the Ghost Users run and are enforced in the tab. A relay can only act on the tab it created.
- Serve DryLaunch over HTTPS (`DRYLAUNCH_SECURE_COOKIES=1`) when pairing across networks; the pairing code and relay token should not travel over plain HTTP outside localhost.
- Disconnect or delete a relay session when you are done with it. Removing the extension from `chrome://extensions` revokes its access to Chrome.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| "Could not attach Chrome debugger to the relay tab" | Close DevTools on the relay tab, then click **Reconnect**. |
| Popup says **Offline** | The server may be stopped, the network changed, or the relay tab was closed. Check the server URL and click **Reconnect**. |
| `relay_offline` when starting a run | Open the extension popup and confirm it shows **Connected**; or pair a new session under **Settings → Browser Relay**. |
| Pairing code rejected | Codes are single use and expire after 10 minutes. Create a new code in the dashboard. |
| Ghost Users still uses Playwright | The run's browser mode is `playwright`, or no relay is online in `auto` mode. Use `--browser extension` or confirm the popup is connected. |

## Verification status

The relay protocol, pairing, scope blocking and Ghost Users flow are covered by automated tests using a mock extension (`tests/fixtures/mock-extension.mjs`). The real unpacked extension in `apps/extension` has also been verified in Chrome by pairing it to a DryLaunch server and completing a Ghost Users run through the relay. Server-side Playwright remains an optional fallback when `npx playwright install chromium` (or `DRYLAUNCH_CHROMIUM_PATH`) is available.