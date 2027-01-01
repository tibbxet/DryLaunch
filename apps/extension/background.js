/*
 * DryLaunch Relay — Chrome extension service worker.
 *
 * This extension is the browser backend for DryLaunch Ghost Users. It owns one dedicated tab,
 * drives it over chrome.debugger (Chrome DevTools Protocol) and long-polls the DryLaunch server
 * for commands. It implements the Playwright-like operations Ghost runs need — navigate, click,
 * fill, press, select, scroll, evaluate, screenshot, wait, flush events — plus scope enforcement
 * (Fetch domain), console/page error/network/dialog capture, and pairing with a server session.
 *
 * There is no build step and no external dependency. Load this folder unpacked in Chrome.
 */

const PROTOCOL_VERSION = '1.3';
const POLL_WAIT_MS = 20000;
const KEEPALIVE_ALARM = 'drylaunch-relay-keepalive';
const BLOCKED_SCHEMES = ['data:', 'blob:', 'about:', 'chrome:', 'chrome-extension:', 'devtools:', 'javascript:', 'view-source:'];

let scopeDomains = [];
let currentUrl = 'about:blank';
let currentTitle = '';
let eventQueue = [];
let blockedRequestIds = new Set();
let requestMeta = new Map();
let flushTimer = null;
let flushing = null;
let lastFlushAt = 0;
let polling = false;
let pollGeneration = 0;
let lastError = '';
let currentStatus = 'disconnected';
let attachedTabId = null;
let initializedTabId = null;
let lastPollAt = 0;

// ---------------------------------------------------------------------------
// Storage helpers
// ---------------------------------------------------------------------------
async function getStored(keys) {
  return chrome.storage.local.get(keys);
}
async function setStored(values) {
  return chrome.storage.local.set(values);
}

async function loadConfig() {
  const st = await getStored(['serverUrl', 'sessionId', 'relayToken', 'tabId', 'connected', 'label', 'scopeDomains']);
  try { scopeDomains = JSON.parse(st.scopeDomains || '[]'); } catch { scopeDomains = []; }
  return st;
}

async function saveRuntime(patch) {
  await setStored(patch);
}

// ---------------------------------------------------------------------------
// Events: queue, persist, flush to server
// ---------------------------------------------------------------------------
function pushEvent(ev) {
  if (!ev || !ev.type) return;
  eventQueue.push(ev);
  if (eventQueue.length > 500) eventQueue.splice(0, eventQueue.length - 500);
  if (!flushTimer) {
    flushTimer = setTimeout(() => { flushTimer = null; flushEvents().catch(() => {}); }, 180);
  }
}

async function flushEvents() {
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
  if (flushing) { await flushing.catch(() => {}); }
  if (!eventQueue.length) return;
  // Allow overlapping flushes to be sequenced, not lost.
  flushing = (async () => {
    const st = await getStored(['serverUrl', 'sessionId', 'relayToken']);
    if (!st.sessionId || !st.relayToken || !st.serverUrl) return;
    // Take a snapshot so events produced while the request is in flight are kept for the next batch.
    const batches = [];
    while (eventQueue.length) batches.push(eventQueue.splice(0, 100));
    const remaining = [];
    let firstError = null;
    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i];
      try {
        const res = await fetch(`${st.serverUrl}/api/browser/relay/${encodeURIComponent(st.sessionId)}/events`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-relay-token': st.relayToken },
          body: JSON.stringify({ events: batch }),
        });
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          if (res.status === 401 || res.status === 404 || res.status === 410) {
            await handleServerDisconnect(`Event delivery rejected (${res.status}): ${safeDetail(text)}`);
            return;
          }
          throw new Error(`HTTP ${res.status} ${safeDetail(text)}`);
        }
        lastFlushAt = Date.now();
      } catch (e) {
        firstError = e;
        // Keep unsent events (and any later batches) for a retry unless the queue is already huge.
        remaining.push(...batch, ...batches.slice(i + 1).flat());
        break;
      }
    }
    if (remaining.length) {
      eventQueue = [...remaining, ...eventQueue].slice(-500);
      if (!firstError) lastError = '';
      else lastError = `Event delivery failed: ${firstError.message || firstError}`;
      throw firstError || new Error('Event delivery failed');
    }
  })();
  try { await flushing; } finally { flushing = null; }
}

function safeDetail(text) {
  try {
    const parsed = JSON.parse(text);
    return parsed?.error?.message || parsed?.message || String(text).slice(0, 200);
  } catch { return String(text || '').slice(0, 200); }
}

// ---------------------------------------------------------------------------
// Tab + debugger lifecycle
// ---------------------------------------------------------------------------
async function ensureDedicatedTab() {
  const st = await getStored(['tabId']);
  if (st.tabId) {
    try {
      const tab = await chrome.tabs.get(st.tabId);
      if (tab && tab.id) return tab.id;
    } catch { /* tab was closed; create a fresh one */ }
  }
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
  if (!tab.id) throw new Error('Could not create the dedicated relay tab');
  await setStored({ tabId: tab.id });
  return tab.id;
}

async function attachDebugger(tabId) {
  try {
    await chrome.debugger.attach({ tabId }, PROTOCOL_VERSION);
  } catch (e) {
    const msg = String(e?.message || e);
    if (/already attached/i.test(msg)) return; // attached from a previous service-worker wake-up
    // Stale attachment owned by this extension after a worker restart: detach and retry once.
    try {
      await chrome.debugger.detach({ tabId });
      await chrome.debugger.attach({ tabId }, PROTOCOL_VERSION);
      return;
    } catch {
      throw new Error(`Could not attach Chrome debugger to the relay tab: ${msg}. Close DevTools on the relay tab and try again.`);
    }
  }
}

async function sendCmd(method, params = {}) {
  const tabId = attachedTabId ?? await ensureDedicatedTab();
  if (attachedTabId !== tabId) { await attachDebugger(tabId); attachedTabId = tabId; }
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

async function initCdp(tabId) {
  await attachDebugger(tabId);
  attachedTabId = tabId;
  await sendCmd('Page.enable');
  await sendCmd('Runtime.enable');
  await sendCmd('Network.enable', { maxPostDataSize: 0 });
  await sendCmd('Log.enable');
  await sendCmd('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
  initializedTabId = tabId;
}

async function teardownTab() {
  const st = await getStored(['tabId']);
  const tabId = st.tabId;
  if (tabId) {
    try { await chrome.debugger.detach({ tabId }); } catch { /* already detached */ }
  }
  attachedTabId = null;
  initializedTabId = null;
}

// ---------------------------------------------------------------------------
// CDP event listeners (registered top-level so Chrome can wake the worker)
// ---------------------------------------------------------------------------
chrome.debugger.onEvent.addListener((source, method, params) => {
  if (source.tabId !== attachedTabId) return;
  try { handleCdpEvent(method, params || {}); } catch (e) { lastError = `CDP event error: ${e?.message || e}`; }
});

function handleCdpEvent(method, params) {
  if (method === 'Runtime.consoleAPICalled') {
    const level = String(params.type || 'log').toLowerCase();
    if (level === 'error' || level === 'warning' || level === 'warn') {
      const text = (params.args || []).map(a => {
        if (a.value !== undefined) return typeof a.value === 'string' ? a.value : JSON.stringify(a.value);
        return a.description || a.unserializableValue || a.type || '';
      }).join(' ').trim();
      if (text) pushEvent({ type: 'console', level: level === 'warn' ? 'warning' : level, text, url: currentUrl });
    }
  } else if (method === 'Runtime.exceptionThrown') {
    const d = params.exceptionDetails || {};
    const desc = d.exception?.description || d.exception?.value || d.text || 'Uncaught exception';
    pushEvent({ type: 'pageerror', message: String(desc).split('\n')[0].slice(0, 500), url: d.url || currentUrl });
  } else if (method === 'Log.entryAdded') {
    const entry = params.entry || {};
    const level = String(entry.level || '').toLowerCase();
    if (level === 'error' || level === 'warning') {
      pushEvent({ type: 'console', level, text: String(entry.text || '').slice(0, 500), url: entry.url || currentUrl });
    }
  } else if (method === 'Network.requestWillBeSent') {
    const req = params.request || {};
    requestMeta.set(params.requestId, { url: req.url || '', method: req.method || 'GET' });
    if (requestMeta.size > 600) { const first = requestMeta.keys().next().value; if (first) requestMeta.delete(first); }
  } else if (method === 'Network.responseReceived') {
    const res = params.response || {};
    const meta = requestMeta.get(params.requestId) || {};
    if (Number(res.status) >= 400) {
      pushEvent({
        type: 'response', url: res.url || meta.url || '', status: Number(res.status), method: meta.method || 'GET',
        resourceType: params.type || 'other',
      });
    }
  } else if (method === 'Network.loadingFailed') {
    if (blockedRequestIds.has(params.requestId)) { blockedRequestIds.delete(params.requestId); return; }
    if (params.canceled === true) return;
    const meta = requestMeta.get(params.requestId) || {};
    const url = meta.url || '';
    let scheme = '';
    try { scheme = new URL(url).protocol; } catch {}
    if (!url || BLOCKED_SCHEMES.includes(scheme)) return;
    pushEvent({
      type: 'requestfailed', url, method: meta.method || 'GET', resourceType: params.type || 'other',
      failure: params.errorText || params.blockedReason || 'failed',
    });
  } else if (method === 'Fetch.requestPaused') {
    void handleRequestPaused(params).catch(e => { lastError = `Scope handler error: ${e?.message || e}`; });
  } else if (method === 'Page.javascriptDialogOpening') {
    pushEvent({ type: 'dialog', dialogType: params.type || 'alert', message: String(params.message || '').slice(0, 240) });
    sendCmd('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
  } else if (method === 'Page.frameNavigated') {
    const frame = params.frame || {};
    if (!frame.parentId) {
      currentUrl = frame.url || currentUrl;
      currentTitle = frame.name || '';
    }
  } else if (method === 'Page.loadEventFired') {
    // no-op: waitReady polls document.readyState
  }
}

function hostAllowed(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (!['http:', 'https:'].includes(u.protocol)) return true;
  const host = u.hostname.toLowerCase();
  return scopeDomains.some(d => {
    const dom = String(d || '').toLowerCase().replace(/^\*\./, '').replace(/^\./, '');
    return dom && (host === dom || host.endsWith('.' + dom));
  });
}

async function handleRequestPaused(params) {
  const requestId = params.requestId;
  const url = params.request?.url || '';
  const resourceType = params.resourceType || 'other';
  let scheme = '';
  try { scheme = new URL(url).protocol; } catch {}
  if (BLOCKED_SCHEMES.includes(scheme)) { await sendCmd('Fetch.continueRequest', { requestId }); return; }
  if (hostAllowed(url)) { await sendCmd('Fetch.continueRequest', { requestId }); return; }
  blockedRequestIds.add(requestId);
  pushEvent({ type: 'blocked', url: url.slice(0, 500), resourceType });
  try { await sendCmd('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }); } catch { /* request may be gone */ }
}

chrome.debugger.onDetach.addListener(async (source, reason) => {
  if (source.tabId !== attachedTabId) return;
  if (reason === 'target_closed') return; // handled by tabs.onRemoved
  attachedTabId = null; initializedTabId = null;
  await handleServerDisconnect(`Chrome debugger detached (${reason}). Reconnect in the extension popup.`, false);
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  if (tabId !== attachedTabId) return;
  attachedTabId = null; initializedTabId = null;
  await handleServerDisconnect('The dedicated relay tab was closed. Reconnect in the extension popup to open a new one.', false);
});

// ---------------------------------------------------------------------------
// Server communication
// ---------------------------------------------------------------------------
async function postJson(url, token, body, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { 'x-relay-token': token } : {}) },
      body: JSON.stringify(body ?? {}),
      signal: controller.signal,
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    return { ok: res.ok, status: res.status, data, text };
  } finally { clearTimeout(timer); }
}

async function handleServerDisconnect(reason, notifyServer = true) {
  const wasPolling = polling;
  pollGeneration++;
  polling = false;
  currentStatus = 'disconnected';
  lastError = reason;
  const st = await getStored(['serverUrl', 'sessionId', 'relayToken']);
  if (notifyServer && st.sessionId && st.relayToken && st.serverUrl) {
    postJson(`${st.serverUrl}/api/browser/relay/${encodeURIComponent(st.sessionId)}/disconnect`, st.relayToken, { reason }, 5000).catch(() => {});
  }
  await saveRuntime({ connected: false, lastError: reason, status: 'disconnected' });
  void wasPolling;
}

async function pairWithServer({ serverUrl, code, label }) {
  let base = String(serverUrl || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) base = 'http://' + base;
  if (!/^https?:\/\//i.test(base)) throw new Error('Enter a valid DryLaunch server URL, e.g. http://localhost:8787');
  const cleanCode = String(code || '').trim().toUpperCase();
  if (cleanCode.replace(/[^A-Z0-9]/g, '').length < 8) throw new Error('Enter the pairing code shown in DryLaunch Settings → Browser Relay.');
  lastError = '';
  currentStatus = 'pairing';
  const ua = navigator.userAgent || '';
  const version = (ua.match(/Chrome\/([\d.]+)/) || [])[1] || (ua.match(/Chromium\/([\d.]+)/) || [])[1] || '';
  const res = await postJson(`${base}/api/browser/relay/pair`, null, {
    code: cleanCode, label: String(label || '').trim().slice(0, 80),
    browser: { name: /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : 'Chrome', version },
  }, 15000);
  if (!res.ok || !res.data?.sessionId || !res.data?.relayToken) {
    currentStatus = 'disconnected';
    throw new Error(safeDetail(res.text) || `Pairing failed (HTTP ${res.status})`);
  }
  const { sessionId, relayToken } = res.data;
  await setStored({ serverUrl: base, sessionId, relayToken, connected: true, lastError: '' });
  currentStatus = 'connected';
  await resumeRelay();
  return { sessionId };
}

async function resumeRelay() {
  const st = await getStored(['serverUrl', 'sessionId', 'relayToken', 'connected']);
  if (!st.sessionId || !st.relayToken || st.connected === false) return { ok: false, error: 'Not paired' };
  currentStatus = 'connected';
  pollGeneration++;
  const gen = pollGeneration;
  polling = false;
  try {
    const tabId = await ensureDedicatedTab();
    if (initializedTabId !== tabId) await initCdp(tabId);
    lastError = '';
    await setStored({ connected: true, lastError: '' });
  } catch (e) {
    lastError = String(e?.message || e);
    currentStatus = 'error';
    await setStored({ lastError });
    return { ok: false, error: lastError };
  }
  startPolling(gen);
  chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 }).catch(() => {});
  return { ok: true };
}

function startPolling(gen) {
  if (polling) return;
  polling = true;
  (async () => {
    while (polling && gen === pollGeneration) {
      lastPollAt = Date.now();
      try {
        const st = await getStored(['serverUrl', 'sessionId', 'relayToken', 'connected']);
        if (!st.sessionId || !st.relayToken || st.connected === false) break;
        const tabId = attachedTabId ?? (await getStored(['tabId'])).tabId;
        let tabInfo = {};
        if (tabId) {
          try { const tab = await chrome.tabs.get(tabId); tabInfo = { id: tab.id, title: tab.title || '', url: tab.url || currentUrl }; } catch {}
        }
        const res = await postJson(`${st.serverUrl}/api/browser/relay/${encodeURIComponent(st.sessionId)}/poll`, st.relayToken, {
          waitMs: POLL_WAIT_MS, tabInfo,
          browser: { name: 'Chrome', version: (navigator.userAgent.match(/Chrome\/([\d.]+)/) || [])[1] || '' },
        }, POLL_WAIT_MS + 10000);
        if (res.status === 401 || res.status === 404 || res.status === 410) {
          await handleServerDisconnect(safeDetail(res.text) || `Server closed the relay (HTTP ${res.status})`, false);
          break;
        }
        if (!res.ok) throw new Error(`Poll failed (HTTP ${res.status})`);
        const cmd = res.data?.command;
        if (cmd && cmd.id) await handleCommand(cmd, st);
      } catch (e) {
        lastError = `Relay poll error: ${e?.name === 'AbortError' ? 'request timed out' : (e?.message || e)}`;
        await setStored({ lastError }).catch(() => {});
        // Back off briefly, then keep trying while paired; transient network blips should not unpair.
        await new Promise(r => setTimeout(r, 1500));
        if (!polling) break;
      }
    }
    if (gen === pollGeneration) polling = false;
  })();
}

async function handleCommand(cmd, st) {
  let ok = true; let result = {}; let error = '';
  try {
    result = await executeCommand(cmd);
  } catch (e) {
    ok = false; error = String(e?.message || e).slice(0, 800);
  }
  // Deliver events produced by the command before reporting its result.
  await flushEvents().catch(() => {});
  try {
    await postJson(`${st.serverUrl}/api/browser/relay/${encodeURIComponent(st.sessionId)}/result`, st.relayToken, {
      id: cmd.id, ok, result: ok ? result : undefined, error: ok ? undefined : error,
    }, 15000);
  } catch (e) {
    lastError = `Could not deliver command result: ${e?.message || e}`;
  }
}

// ---------------------------------------------------------------------------
// In-page helpers + command implementations
// ---------------------------------------------------------------------------
const PAGE_HELPERS = `
  const __dl = {};
  __dl.visible = (el) => {
    const st = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return st.display !== 'none' && st.visibility !== 'hidden' && (r.width > 0 || r.height > 0);
  };
  __dl.resolve = (selector, visibleOnly) => {
    const forceVisible = selector.endsWith(':visible');
    const base = forceVisible ? selector.slice(0, -8) : selector;
    let list;
    try { list = Array.from(document.querySelectorAll(base)); } catch (e) { throw new Error('Invalid selector: ' + base); }
    const els = (forceVisible || visibleOnly) ? list.filter(__dl.visible) : list;
    if (!els.length) throw new Error((visibleOnly ? 'Element not found or not visible: ' : 'Element not found: ') + selector);
    return els[0];
  };
`;

function expressionWithHelpers(body, args) {
  const list = (Array.isArray(args) ? args : [args]).map(a => (a === undefined ? 'undefined' : JSON.stringify(a))).join(', ');
  return `(() => { ${PAGE_HELPERS}\n return (function(sel, value, option, extra) { ${body} })(${list}); })()`;
}

async function evaluate(expression, awaitPromise = true) {
  const res = await sendCmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise, userGesture: true });
  if (res?.exceptionDetails) {
    const d = res.exceptionDetails;
    const msg = d.exception?.description || d.exception?.value || d.text || 'Evaluation failed';
    throw new Error(String(msg).split('\n')[0].replace(/^Uncaught\s*/, ''));
  }
  return res?.result?.value;
}

async function evalInPage(body, ...args) {
  return evaluate(expressionWithHelpers(body, args), true);
}

async function readPageState() {
  try {
    const info = await evaluate(`({ url: location.href, title: document.title, readyState: document.readyState })`, false);
    if (info && typeof info === 'object') {
      if (typeof info.url === 'string' && info.url) currentUrl = info.url;
      if (typeof info.title === 'string') currentTitle = info.title;
      return info;
    }
  } catch { /* execution context may be mid-navigation */ }
  return { url: currentUrl, title: currentTitle, readyState: 'loading' };
}

async function waitReady(timeoutMs = 5000) {
  const deadline = Date.now() + Math.max(0, Math.min(Number(timeoutMs) || 5000, 30000));
  let state = 'loading';
  while (Date.now() < deadline) {
    try {
      state = await evaluate('document.readyState', false);
      if (state === 'complete' || state === 'interactive') {
        // Give late scripts a moment to run after DOMContentLoaded.
        await new Promise(r => setTimeout(r, 120));
        return state;
      }
    } catch { /* navigation in progress */ }
    await new Promise(r => setTimeout(r, 120));
  }
  return state;
}

const KEY_INFO = {
  Enter: { code: 'Enter', vk: 13, text: '\r' },
  Escape: { code: 'Escape', vk: 27, text: '' },
  Tab: { code: 'Tab', vk: 9, text: '' },
  Backspace: { code: 'Backspace', vk: 8, text: '' },
  Delete: { code: 'Delete', vk: 46, text: '' },
  ArrowDown: { code: 'ArrowDown', vk: 40, text: '' },
  ArrowUp: { code: 'ArrowUp', vk: 38, text: '' },
  ArrowLeft: { code: 'ArrowLeft', vk: 37, text: '' },
  ArrowRight: { code: 'ArrowRight', vk: 39, text: '' },
  ' ': { code: 'Space', vk: 32, text: ' ' },
};

function keyInfo(key) {
  if (KEY_INFO[key]) return KEY_INFO[key];
  if (key.length === 1) {
    const upper = key.toUpperCase();
    return { code: /[A-Z]/.test(upper) ? 'Key' + upper : /[0-9]/.test(key) ? 'Digit' + key : '', vk: upper.charCodeAt(0), text: key };
  }
  return { code: key, vk: 0, text: '' };
}

async function dispatchKey(key) {
  const info = keyInfo(String(key || 'Enter'));
  const base = { key: String(key), code: info.code, windowsVirtualKeyCode: info.vk, nativeVirtualKeyCode: info.vk };
  await sendCmd('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base, text: info.text || undefined });
  if (info.text && info.text.length === 1) await sendCmd('Input.dispatchKeyEvent', { type: 'char', text: info.text, ...base });
  await sendCmd('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

async function findClickPoint(selector, timeoutMs) {
  const deadline = Date.now() + Math.max(200, Math.min(Number(timeoutMs) || 6000, 20000));
  let lastErr = '';
  while (Date.now() < deadline) {
    try {
      const point = await evalInPage(`
        const el = __dl.resolve(sel, true);
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) throw new Error('Element has no layout box');
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, tag: el.tagName.toLowerCase() };
      `, selector);
      if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) return point;
    } catch (e) { lastErr = String(e?.message || e); }
    await new Promise(r => setTimeout(r, 140));
  }
  throw new Error(lastErr || `Element not found or not visible: ${selector}`);
}

async function executeCommand(cmd) {
  const type = cmd.type;
  if (type === 'reset') {
    eventQueue = [];
    blockingStateReset();
    await saveRuntime({ eventQueue: [] }).catch(() => {});
    try { await sendCmd('Page.navigate', { url: 'about:blank' }); } catch { /* ignore */ }
    await new Promise(r => setTimeout(r, 200));
    currentUrl = 'about:blank'; currentTitle = '';
    requestMeta = new Map(); blockedRequestIds = new Set();
    return { ok: true, url: 'about:blank', title: '' };
  }
  if (type === 'setScope') {
    scopeDomains = Array.isArray(cmd.allowedDomains) ? cmd.allowedDomains.map(d => String(d).toLowerCase()).filter(Boolean) : [];
    await saveRuntime({ scopeDomains: JSON.stringify(scopeDomains) });
    return { ok: true, domains: scopeDomains };
  }
  if (type === 'navigate') {
    const url = String(cmd.url || '');
    if (!/^https?:\/\//i.test(url)) throw new Error('Only http and https navigation is allowed');
    if (!hostAllowed(url)) throw new Error(`Navigation target ${url} is outside the authorized scope`);
    const timeout = Math.max(1000, Math.min(Number(cmd.timeout) || 20000, 45000));
    const nav = await sendCmd('Page.navigate', { url });
    if (nav?.errorText) throw new Error(`Navigation failed: ${nav.errorText}`);
    await waitReady(timeout);
    await new Promise(r => setTimeout(r, 150));
    const state = await readPageState();
    return { url: state.url || url, title: state.title || '', status: 200 };
  }
  if (type === 'evaluate') {
    const res = await sendCmd('Runtime.evaluate', { expression: String(cmd.expression || ''), returnByValue: true, awaitPromise: cmd.awaitPromise !== false, userGesture: true });
    if (res?.exceptionDetails) {
      const d = res.exceptionDetails;
      const msg = d.exception?.description || d.exception?.value || d.text || 'Evaluation failed';
      throw new Error(String(msg).split('\n')[0].replace(/^Uncaught\s*/, ''));
    }
    const value = res?.result?.value;
    if (value && typeof value === 'object') {
      if (typeof value.url === 'string' && value.url) currentUrl = value.url;
      if (typeof value.title === 'string') currentTitle = value.title;
    }
    return { value: value === undefined ? null : value };
  }
  if (type === 'title') {
    const state = await readPageState();
    return { title: state.title || '' };
  }
  if (type === 'click') {
    const selector = String(cmd.selector || '');
    const point = await findClickPoint(selector, cmd.timeout ?? 6000);
    await sendCmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, button: 'none', buttons: 0 });
    await sendCmd('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
    await sendCmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
    await new Promise(r => setTimeout(r, 220));
    await waitReady(4000).catch(() => {});
    const state = await readPageState();
    return { url: state.url || currentUrl, title: state.title || '', target: point.tag };
  }
  if (type === 'fill') {
    const selector = String(cmd.selector || '');
    const value = String(cmd.value ?? '');
    const deadline = Date.now() + 4000;
    let lastErr = '';
    while (Date.now() < deadline) {
      try {
        const res = await evalInPage(`
          const el = __dl.resolve(sel, true);
          el.scrollIntoView({ block: 'center', inline: 'nearest' });
          if (el.isContentEditable) {
            el.focus();
            el.textContent = value;
            el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
            return { tag: el.tagName.toLowerCase() };
          }
          if (!('value' in el)) throw new Error('Element is not fillable: ' + sel);
          el.focus();
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value') && Object.getOwnPropertyDescriptor(proto, 'value').set;
          if (setter) setter.call(el, value); else el.value = value;
          el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return { tag: el.tagName.toLowerCase() };
        `, selector, value);
        void res;
        const state = await readPageState();
        return { url: state.url || currentUrl, title: state.title || '' };
      } catch (e) { lastErr = String(e?.message || e); await new Promise(r => setTimeout(r, 140)); }
    }
    throw new Error(lastErr || `Element not found or not fillable: ${selector}`);
  }
  if (type === 'press') {
    const selector = String(cmd.selector || '');
    const key = String(cmd.key || 'Enter');
    const focused = await evalInPage(`
      const el = __dl.resolve(sel, true);
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      el.focus();
      return { tag: el.tagName.toLowerCase() };
    `, selector).catch(() => null);
    if (!focused) throw new Error(`Element not found or not focusable: ${selector}`);
    await dispatchKey(key);
    await new Promise(r => setTimeout(r, 200));
    await waitReady(5000).catch(() => {});
    const state = await readPageState();
    return { url: state.url || currentUrl, title: state.title || '' };
  }
  if (type === 'selectOption') {
    const selector = String(cmd.selector || '');
    const option = cmd.option;
    const res = await evalInPage(`
      const el = __dl.resolve(sel, true);
      if (el.tagName.toLowerCase() !== 'select') throw new Error('Element is not a select: ' + sel);
      let wanted = '';
      const opts = Array.from(el.options || []);
      if (option && typeof option === 'object') {
        if (option.value !== undefined && option.value !== null) {
          const v = String(option.value);
          if (!opts.some(o => o.value === v) && option.label) {
            const byLabel = opts.find(o => (o.label || o.textContent || '').trim() === String(option.label));
            wanted = byLabel ? byLabel.value : v;
          } else wanted = v;
        } else if (option.label !== undefined) {
          const byLabel = opts.find(o => (o.label || o.textContent || '').trim() === String(option.label));
          wanted = byLabel ? byLabel.value : String(option.label);
        }
      } else {
        const s = String(option ?? '');
        if (opts.some(o => o.value === s)) wanted = s;
        else {
          const byLabel = opts.find(o => (o.label || o.textContent || '').trim() === s);
          wanted = byLabel ? byLabel.value : s;
        }
      }
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      setter.call(el, wanted);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { value: el.value };
    `, selector, option);
    const state = await readPageState();
    return { url: state.url || currentUrl, title: state.title || '', selected: res?.value ?? null };
  }
  if (type === 'wheel') {
    await sendCmd('Input.dispatchMouseEvent', {
      type: 'mouseWheel', x: 640, y: 400, deltaX: Number(cmd.deltaX ?? 0), deltaY: Number(cmd.deltaY ?? 600), button: 'none', buttons: 0,
    });
    await new Promise(r => setTimeout(r, 120));
    return { ok: true };
  }
  if (type === 'waitReady') {
    const state = await waitReady(Number(cmd.timeout) || 5000);
    const info = await readPageState();
    return { url: info.url || currentUrl, title: info.title || '', readyState: state };
  }
  if (type === 'screenshot') {
    const format = cmd.format === 'jpeg' ? 'jpeg' : 'png';
    const res = await sendCmd('Page.captureScreenshot', { format, fromSurface: true, captureBeyondViewport: false });
    if (!res?.data) throw new Error('Chrome returned an empty screenshot');
    const state = await readPageState();
    return { data: res.data, format, url: state.url || currentUrl, title: state.title || '' };
  }
  if (type === 'flushEvents') {
    await flushEvents();
    return { ok: true };
  }
  if (type === 'release') {
    await flushEvents().catch(() => {});
    const state = await readPageState();
    return { url: state.url || currentUrl, title: state.title || '' };
  }
  throw new Error(`Unsupported relay command: ${type}`);
}

function blockingStateReset() {
  requestMeta = new Map();
  blockedRequestIds = new Set();
}

// ---------------------------------------------------------------------------
// Messages from popup
// ---------------------------------------------------------------------------
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (msg?.type === 'pair') {
        const r = await pairWithServer(msg);
        sendResponse({ ok: true, ...r });
      } else if (msg?.type === 'resume') {
        const r = await resumeRelay();
        sendResponse(r);
      } else if (msg?.type === 'disconnect') {
        const st = await getStored(['serverUrl', 'sessionId', 'relayToken', 'tabId']);
        pollGeneration++; polling = false; currentStatus = 'disconnected';
        if (st.sessionId && st.relayToken && st.serverUrl) {
          await postJson(`${st.serverUrl}/api/browser/relay/${encodeURIComponent(st.sessionId)}/disconnect`, st.relayToken, { reason: 'Disconnected from extension popup' }, 5000).catch(() => {});
        }
        if (st.tabId) { try { await chrome.debugger.detach({ tabId: st.tabId }); } catch {} }
        attachedTabId = null; initializedTabId = null;
        await chrome.storage.local.remove(['sessionId', 'relayToken', 'connected', 'lastError', 'scopeDomains']);
        await setStored({ connected: false });
        eventQueue = [];
        sendResponse({ ok: true });
      } else if (msg?.type === 'status') {
        const st = await getStored(['serverUrl', 'sessionId', 'relayToken', 'connected', 'label', 'tabId', 'lastError']);
        let tabInfo = null;
        if (st.tabId) {
          try { const t = await chrome.tabs.get(st.tabId); tabInfo = { id: t.id, title: t.title || '', url: t.url || '', active: t.active }; } catch {}
        }
        sendResponse({
          ok: true, paired: Boolean(st.sessionId && st.relayToken), connected: st.connected !== false && Boolean(st.sessionId && st.relayToken),
          status: currentStatus, serverUrl: st.serverUrl || '', sessionId: st.sessionId || '', label: st.label || '',
          tabInfo, lastError: st.lastError || lastError || '', lastPollAt, eventBacklog: eventQueue.length, protocol: PROTOCOL_VERSION,
        });
      } else if (msg?.type === 'keepalive') {
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false, error: 'Unknown message' });
      }
    } catch (e) {
      sendResponse({ ok: false, error: String(e?.message || e) });
    }
  })();
  return true;
});

// ---------------------------------------------------------------------------
// Service-worker lifecycle
// ---------------------------------------------------------------------------
async function boot() {
  const st = await getStored(['sessionId', 'relayToken', 'connected', 'lastError']);
  lastError = st.lastError || '';
  if (st.sessionId && st.relayToken && st.connected !== false) {
    await resumeRelay();
  } else {
    currentStatus = 'disconnected';
  }
}

chrome.runtime.onInstalled.addListener(() => { void boot(); });
chrome.runtime.onStartup.addListener(() => { void boot(); });

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== KEEPALIVE_ALARM) return;
  (async () => {
    const st = await getStored(['sessionId', 'relayToken', 'connected']);
    if (!st.sessionId || !st.relayToken || st.connected === false) return;
    // Long-poll may have been suspended when the service worker went idle — restart it.
    if (!polling || Date.now() - lastPollAt > 45000) await resumeRelay();
  })();
});

// Chrome may start the worker on browser startup with an existing alarm; boot when loaded.
void boot();
