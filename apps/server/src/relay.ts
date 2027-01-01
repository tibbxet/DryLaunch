import crypto from 'node:crypto';
import { all, get, insert, run, updateRow } from './db.ts';
import { id, isoPlus, now, randomToken, sha256 } from './util.ts';

/**
 * Chrome-extension browser relay.
 *
 * DryLaunch never needs a bundled browser when the user connects the DryLaunch Relay Chrome
 * extension. The extension owns a tab, drives it through chrome.debugger (CDP) and exchanges
 * commands, results and captured browser signals with this module over authenticated HTTP
 * long-polling. All command execution happens in the user's browser; the server only queues
 * commands for the paired extension session and waits for correlated results.
 */

export interface RelayCommand { id: string; type: string; [key: string]: unknown }
export interface RelayEvent { type: string; [key: string]: unknown }

interface PendingCommand { resolve: (value: any) => void; reject: (err: Error) => void; timer: NodeJS.Timeout; type: string }
interface PollWaiter { done: (payload: any) => void; timer: NodeJS.Timeout }
interface RuntimeSession { queue: RelayCommand[]; pending: Map<string, PendingCommand>; poll?: PollWaiter; eventHandler?: (ev: RelayEvent) => void; buffer: RelayEvent[]; seq: number }

const runtime = new Map<string, RuntimeSession>();
function rt(sessionId: string): RuntimeSession {
  let s = runtime.get(sessionId);
  if (!s) { s = { queue: [], pending: new Map(), buffer: [], seq: 0 }; runtime.set(sessionId, s); }
  return s;
}
function relayErr(message: string, statusCode: number, code: string) {
  return Object.assign(new Error(message), { statusCode, code });
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makePairCode(): string {
  const bytes = crypto.randomBytes(10); let out = '';
  for (let i = 0; i < 10; i++) { if (i === 5) out += '-'; out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length]; }
  return out;
}
function normalizeCode(code: string): string { return String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function hashCode(code: string): string { return sha256(normalizeCode(code)); }

const ONLINE_WINDOW_MS = 45000;

export function relayRowOnline(row: any): boolean {
  if (!row || row.status !== 'connected' || !row.last_seen_at) return false;
  return Date.now() - new Date(row.last_seen_at).getTime() < ONLINE_WINDOW_MS;
}

export function relaySessionDTO(row: any) {
  const online = relayRowOnline(row);
  const effective = online ? 'connected' : row.status === 'connected' ? 'offline' : row.status;
  return {
    id: row.id, label: row.label, projectId: row.project_id, status: effective, online,
    browser: JSON.parse(row.browser_json || '{}'), tabInfo: JSON.parse(row.tab_info_json || '{}'),
    connectedAt: row.connected_at, lastSeenAt: row.last_seen_at, expiresAt: row.expires_at, createdAt: row.created_at,
  };
}

export function createRelaySession(userId: string, input: { label?: string; projectId?: string | null } = {}) {
  if (input.projectId && !get('SELECT id FROM projects WHERE id=?', input.projectId)) throw relayErr('Project not found', 404, 'project_not_found');
  // Expire stale pairing codes for this user to keep the awaiting list small.
  run("UPDATE browser_relay_sessions SET status='expired', pair_code_hash=NULL WHERE user_id=? AND status='awaiting' AND pair_code_expires_at < ?", userId, now());
  const sessionId = id('brs');
  const pairCode = makePairCode();
  const t = now();
  insert('browser_relay_sessions', {
    id: sessionId, user_id: userId, project_id: input.projectId ?? null, label: (input.label ?? '').trim().slice(0, 80) || 'Chrome relay',
    pair_code_hash: hashCode(pairCode), pair_code_expires_at: isoPlus(10 * 60000), status: 'awaiting', browser_json: '{}', tab_info_json: '{}', created_at: t,
  });
  const row = get<any>('SELECT * FROM browser_relay_sessions WHERE id=?', sessionId);
  return {
    session: relaySessionDTO(row), pairCode, pairExpiresAt: row.pair_code_expires_at,
    instructions: 'Open the DryLaunch Relay Chrome extension, enter this server URL and the pairing code, then click Connect. The code is single-use and expires in 10 minutes.',
  };
}

export function listRelaySessions(userId: string, projectId?: string) {
  const rows = projectId
    ? all<any>('SELECT * FROM browser_relay_sessions WHERE user_id=? AND (project_id=? OR project_id IS NULL) ORDER BY created_at DESC LIMIT 30', userId, projectId)
    : all<any>('SELECT * FROM browser_relay_sessions WHERE user_id=? ORDER BY created_at DESC LIMIT 30', userId);
  return rows.map(relaySessionDTO);
}

export function getRelayRow(sessionId: string): any | undefined { return get<any>('SELECT * FROM browser_relay_sessions WHERE id=?', sessionId); }

export function getOnlineRelaySession(userId: string, projectId?: string | null, preferredId?: string | null): any | null {
  if (preferredId) {
    const row = get<any>('SELECT * FROM browser_relay_sessions WHERE id=?', preferredId);
    if (!row || row.user_id !== userId) throw relayErr('Relay session not found', 404, 'relay_not_found');
    if (!relayRowOnline(row)) throw relayErr('That Chrome extension relay session is not connected. Open the extension popup and click Connect.', 409, 'relay_offline');
    return row;
  }
  const rows = all<any>("SELECT * FROM browser_relay_sessions WHERE user_id=? AND status='connected' ORDER BY last_seen_at DESC LIMIT 10", userId);
  const online = rows.find(relayRowOnline);
  if (online) return online;
  return projectId ? null : null;
}

// ---------------------------------------------------------------------------
// Pairing (extension side, unauthenticated but code protected)
// ---------------------------------------------------------------------------
const pairAttempts = new Map<string, { count: number; resetAt: number }>();
function checkPairRate(ip: string): void {
  const nowMs = Date.now(); const entry = pairAttempts.get(ip);
  if (!entry || entry.resetAt < nowMs) { pairAttempts.set(ip, { count: 1, resetAt: nowMs + 10 * 60000 }); return; }
  entry.count++;
  if (entry.count > 30) throw relayErr('Too many pairing attempts. Wait a few minutes and create a fresh pairing code.', 429, 'rate_limited');
}

export function pairRelay(input: { code: string; label?: string; browser?: { name?: string; version?: string } }, ip = 'unknown') {
  checkPairRate(ip);
  const hash = hashCode(input.code);
  if (!hash || normalizeCode(input.code).length < 8) throw relayErr('Enter the pairing code shown in DryLaunch Settings → Browser Relay.', 400, 'invalid_pairing_code');
  const rows = all<any>("SELECT * FROM browser_relay_sessions WHERE status='awaiting' AND pair_code_hash IS NOT NULL AND pair_code_expires_at > ?", now());
  const row = rows.find(r => r.pair_code_hash === hash);
  if (!row) throw relayErr('That pairing code is invalid, already used, or expired. Create a new code in DryLaunch.', 400, 'invalid_pairing_code');
  const token = randomToken(32);
  const t = now();
  run('UPDATE browser_relay_sessions SET status=?, token_hash=?, pair_code_hash=NULL, pair_code_expires_at=NULL, connected_at=?, last_seen_at=?, expires_at=?, label=?, browser_json=? WHERE id=?',
    'connected', sha256(token), t, t, isoPlus(7 * 86400000), (input.label ?? '').trim().slice(0, 80) || row.label, JSON.stringify({ name: input.browser?.name ?? 'Chrome', version: input.browser?.version ?? '' }), row.id);
  return { sessionId: row.id, relayToken: token, expiresAt: isoPlus(7 * 86400000), pollIntervalMs: 20000 };
}

export function authenticateRelay(sessionId: string, token: string): any {
  const row = getRelayRow(sessionId);
  if (!row) throw relayErr('Relay session not found', 404, 'relay_not_found');
  if (!row.token_hash || !token || sha256(String(token)) !== row.token_hash) throw relayErr('Invalid relay token', 401, 'relay_unauthorized');
  if (row.status === 'disconnected' || row.status === 'expired' || row.status === 'deleted') throw relayErr('This relay session was disconnected. Create a new pairing code and reconnect the extension.', 410, 'relay_disconnected');
  if (row.expires_at && row.expires_at < now()) {
    run("UPDATE browser_relay_sessions SET status='expired' WHERE id=?", sessionId);
    throw relayErr('This relay session expired. Create a new pairing code and reconnect the extension.', 410, 'relay_expired');
  }
  return row;
}

function touch(sessionId: string, extra: Record<string, unknown> = {}) {
  const fields: Record<string, unknown> = { last_seen_at: now(), ...extra };
  updateRow('browser_relay_sessions', sessionId, fields);
}

export function relayPoll(sessionId: string, token: string, body: { waitMs?: number; tabInfo?: unknown; events?: RelayEvent[]; browser?: unknown }) {
  const row = authenticateRelay(sessionId, token);
  const s = rt(sessionId);
  touch(sessionId, { status: 'connected', ...(body.tabInfo ? { tab_info_json: JSON.stringify(body.tabInfo) } : {}), ...(body.browser ? { browser_json: JSON.stringify(body.browser) } : {}) });
  if (Array.isArray(body.events) && body.events.length) ingestRelayEvents(sessionId, body.events);
  if (s.queue.length) return { ok: true, command: s.queue.shift() };
  const waitMs = Math.max(0, Math.min(25000, Number(body.waitMs ?? 20000)));
  if (!waitMs) return { ok: true, command: null };
  return new Promise<any>((resolve) => {
    if (s.poll) { const old = s.poll; s.poll = undefined; clearTimeout(old.timer); old.done({ ok: true, command: null, replaced: true }); }
    const done = (payload: any) => { clearTimeout(timer); if (s.poll && s.poll.done === done) s.poll = undefined; resolve(payload); };
    const timer = setTimeout(() => done({ ok: true, command: null, heartbeat: true, serverTime: now() }), waitMs);
    s.poll = { done, timer };
    void row;
  });
}

export function ingestRelayEvents(sessionId: string, events: RelayEvent[]): void {
  if (!Array.isArray(events) || !events.length) return;
  const s = rt(sessionId);
  const clean = events.filter(e => e && typeof e.type === 'string').slice(0, 300);
  if (s.eventHandler) { for (const ev of clean) { try { s.eventHandler(ev); } catch { /* listener errors must not break the relay */ } } }
  else { s.buffer.push(...clean); if (s.buffer.length > 600) s.buffer.splice(0, s.buffer.length - 600); }
  touch(sessionId);
}

export function relayResult(sessionId: string, token: string, body: { id: string; ok?: boolean; result?: unknown; error?: string }): { ok: boolean } {
  authenticateRelay(sessionId, token);
  touch(sessionId);
  const s = rt(sessionId);
  const pending = s.pending.get(String(body.id ?? ''));
  if (!pending) return { ok: false };
  s.pending.delete(String(body.id ?? ''));
  clearTimeout(pending.timer);
  if (body.ok === false) pending.reject(Object.assign(new Error(String(body.error ?? 'Browser relay command failed').slice(0, 800)), { relayError: true }));
  else pending.resolve(body.result ?? {});
  return { ok: true };
}

export function relayDisconnect(sessionId: string, token: string, reason?: string): { ok: boolean } {
  try { authenticateRelay(sessionId, token); } catch (e: any) { if (e?.code !== 'relay_disconnected') throw e; }
  markDisconnected(sessionId, 'extension', reason);
  return { ok: true };
}

function markDisconnected(sessionId: string, by: 'user' | 'extension' | 'deleted', reason?: string) {
  const row = getRelayRow(sessionId);
  if (!row) return;
  if (row.status !== 'connected' && row.status !== 'awaiting') return;
  run("UPDATE browser_relay_sessions SET status=? WHERE id=?", by === 'deleted' ? 'deleted' : 'disconnected', sessionId);
  const s = runtime.get(sessionId);
  if (s) {
    if (s.poll) { const p = s.poll; s.poll = undefined; clearTimeout(p.timer); p.done({ ok: false, disconnected: true, reason: reason ?? `Disconnected by ${by}` }); }
    for (const [cid, pending] of s.pending) { clearTimeout(pending.timer); s.pending.delete(cid); pending.reject(relayErr(`Relay session disconnected (${by}${reason ? `: ${reason}` : ''}).`, 409, 'relay_disconnected')); }
    s.queue = [];
    s.eventHandler = undefined; s.buffer = [];
  }
}

export function disconnectRelaySession(userId: string, sessionId: string): { ok: boolean } {
  const row = getRelayRow(sessionId);
  if (!row || row.user_id !== userId) throw relayErr('Relay session not found', 404, 'relay_not_found');
  markDisconnected(sessionId, 'user');
  return { ok: true };
}

export function deleteRelaySession(userId: string, sessionId: string): { ok: boolean } {
  const row = getRelayRow(sessionId);
  if (!row || row.user_id !== userId) throw relayErr('Relay session not found', 404, 'relay_not_found');
  markDisconnected(sessionId, 'deleted');
  run('DELETE FROM browser_relay_sessions WHERE id=?', sessionId);
  runtime.delete(sessionId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Engine side (server driver)
// ---------------------------------------------------------------------------
export function resetRelayEventBuffer(sessionId: string): void {
  const s = rt(sessionId); s.buffer = []; s.eventHandler = undefined;
}
export function setRelayEventHandler(sessionId: string, handler: (ev: RelayEvent) => void): void {
  const s = rt(sessionId); s.eventHandler = handler;
  const buffered = s.buffer.splice(0);
  for (const ev of buffered) { try { handler(ev); } catch { /* ignore */ } }
}

export async function relayCommand(sessionId: string, command: Record<string, unknown> & { type: string }, timeoutMs = 20000): Promise<any> {
  const row = getRelayRow(sessionId);
  if (!row) throw relayErr('Chrome extension relay session not found. Create a new pairing code in Settings → Browser Relay.', 404, 'relay_not_found');
  if (!relayRowOnline(row)) throw relayErr('Chrome extension relay is not connected. Open Chrome with the DryLaunch Relay extension and connect it in Settings → Browser Relay.', 409, 'relay_offline');
  const s = rt(sessionId);
  const cmdId = `c${++s.seq}_${Date.now().toString(36)}`;
  const cmd: RelayCommand = { ...command, id: cmdId };
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      s.pending.delete(cmdId); s.queue = s.queue.filter(c => c.id !== cmdId);
      reject(relayErr(`Chrome extension did not answer "${command.type}" within ${Math.round(timeoutMs / 1000)}s. Check that the relay tab is open and the extension is still connected.`, 504, 'relay_timeout'));
    }, timeoutMs);
    s.pending.set(cmdId, { resolve, reject, timer, type: command.type });
    if (s.poll) {
      const p = s.poll; s.poll = undefined; clearTimeout(p.timer);
      p.done({ ok: true, command: cmd });
    } else s.queue.push(cmd);
  });
}

export function relayPendingCount(sessionId: string): number { return runtime.get(sessionId)?.pending.size ?? 0; }
