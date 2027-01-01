import dns from 'node:dns/promises';
import net from 'node:net';
import type { ScopeConfig } from '@drylaunch/shared';
import { normalizeDomain, redact } from '../../util.ts';

export class ScopeError extends Error {
  code: string;
  constructor(message: string, code = 'out_of_scope') { super(message); this.name = 'ScopeError'; this.code = code; }
}
export class BudgetError extends Error {
  code: string;
  constructor(message: string, code = 'budget_exhausted') { super(message); this.name = 'BudgetError'; this.code = code; }
}

export const HARD_DENY_PATHS = ['/logout', '/signout', '/sign-out', '/delete-account', '/account/delete', '/shutdown'];

export function normalizeScope(input: Partial<ScopeConfig>): ScopeConfig {
  const target = String(input.targetUrl ?? '').trim();
  if (!target) throw Object.assign(new Error('A target URL is required'), { statusCode: 400 });
  let t: URL;
  try { t = new URL(target); } catch { throw Object.assign(new Error('targetUrl must be a valid URL'), { statusCode: 400 }); }
  if (!['http:', 'https:'].includes(t.protocol)) throw Object.assign(new Error('Only http and https targets are allowed'), { statusCode: 400 });
  const domains = [...new Set([t.hostname.toLowerCase(), ...(input.authorizedDomains ?? []).map(normalizeDomain).filter(Boolean)])];
  return {
    targetUrl: t.toString(),
    authorizedDomains: domains,
    apiEndpoints: [...new Set((input.apiEndpoints ?? []).map(s => String(s).trim()).filter(Boolean))],
    environment: ['test', 'staging', 'production'].includes(String(input.environment)) ? input.environment as ScopeConfig['environment'] : 'test',
    excludedPaths: [...new Set((input.excludedPaths ?? []).map(s => String(s).trim()).filter(Boolean))],
    testAccounts: (input.testAccounts ?? []).filter(a => a && (a.email || a.username)),
    authenticationMethods: input.authenticationMethods ?? [],
    permissions: input.permissions ?? ['read-only-http', 'browser-navigation'],
    allowedTechniques: [...new Set(input.allowedTechniques ?? [])],
    approvedRiskyTechniques: [...new Set(input.approvedRiskyTechniques ?? [])],
    timeBudgetMinutes: Math.max(1, Math.min(60, Number(input.timeBudgetMinutes ?? 10))),
    requestBudget: Math.max(5, Math.min(500, Number(input.requestBudget ?? 120))),
    authorized: Boolean(input.authorized),
    authorizedBy: input.authorizedBy,
  };
}

function globPathRegex(pattern: string): RegExp {
  const esc = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '§').replace(/\*/g, '[^/]*').replace(/§/g, '.*');
  return new RegExp(`^${esc}(?:/.*)?$`);
}

export function pathExcluded(pathname: string, scope: ScopeConfig): string | null {
  let p = pathname || '/';
  try { p = decodeURIComponent(p); } catch { /* keep raw */ }
  if (p.includes('\0') || p.includes('..')) return 'invalid path';
  for (const deny of HARD_DENY_PATHS) if (p === deny || p.startsWith(deny + '/')) return `hard-denied destructive path (${deny})`;
  for (const ex of scope.excludedPaths) {
    if (ex.endsWith('/**')) { if (p === ex.slice(0, -3) || p.startsWith(ex.slice(0, -2))) return `excluded path pattern ${ex}`; }
    else if (ex.includes('*')) { if (globPathRegex(ex).test(p)) return `excluded path pattern ${ex}`; }
    else if (p === ex || p.startsWith(ex.replace(/\/$/, '') + '/')) return `excluded path ${ex}`;
  }
  return null;
}

export function hostAllowed(hostname: string, scope: ScopeConfig): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  return scope.authorizedDomains.some(d => h === d || h.endsWith('.' + d));
}

export function isUrlInScope(raw: string, scope: ScopeConfig): { ok: boolean; url?: URL; reason?: string } {
  let u: URL;
  try { u = new URL(raw); } catch { return { ok: false, reason: 'Malformed URL' }; }
  if (!['http:', 'https:'].includes(u.protocol)) return { ok: false, reason: `Scheme ${u.protocol} is not allowed` };
  if (u.username || u.password) return { ok: false, reason: 'URLs with embedded credentials are not allowed' };
  if (!hostAllowed(u.hostname, scope)) return { ok: false, reason: `Host ${u.hostname} is outside the authorized domains` };
  const excluded = pathExcluded(u.pathname, scope);
  if (excluded) return { ok: false, reason: excluded };
  return { ok: true, url: u };
}

function ipv4ToInt(ip: string): number { return ip.split('.').reduce((n, o) => (n << 8) + Number(o), 0) >>> 0; }
function isBlockedIp(ip: string): string | null {
  if (net.isIPv4(ip)) {
    const n = ipv4ToInt(ip);
    if (ip === '169.254.169.254' || ip === '100.100.100.200') return 'cloud metadata address';
    if ((n & 0xffff0000) === (169.254 << 16)) return 'link-local address';
    if ((n >>> 24) === 0) return 'unspecified address';
    if (ip.startsWith('224.') || ip.startsWith('239.')) return 'multicast address';
    if (ip === '255.255.255.255') return 'broadcast address';
  } else if (net.isIPv6(ip)) {
    const lo = ip.toLowerCase();
    if (lo === 'fd00:ec2::254' || lo === 'fe80::' || lo.startsWith('fe80:')) return 'link-local/metadata address';
    if (lo === '::') return 'unspecified address';
  }
  return null;
}
function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const n = ipv4ToInt(ip);
    return (n >>> 24) === 10 || (n & 0xfff00000) === (172 << 20) || (n & 0xffff0000) === (192 << 16) || (n >>> 24) === 127;
  }
  const lo = ip.toLowerCase();
  return lo === '::1' || lo.startsWith('fc') || lo.startsWith('fd') || lo.startsWith('::ffff:127.') || lo.startsWith('::ffff:10.') || lo.startsWith('::ffff:192.168.');
}

export async function assertNetworkAllowed(u: URL, scope: ScopeConfig): Promise<void> {
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'metadata.google.internal' || host.endsWith('.metadata.google.internal')) throw new ScopeError('Cloud metadata hostnames are never allowed', 'metadata_blocked');
  const literal = net.isIP(host) ? host : null;
  if (literal) {
    const blocked = isBlockedIp(literal); if (blocked) throw new ScopeError(`Blocked address (${blocked})`, 'address_blocked');
    if (isPrivateIp(literal) && !hostAllowed(literal, scope)) throw new ScopeError('Private address is not explicitly authorized', 'private_address_blocked');
    return;
  }
  if (host === 'localhost') return; // loopback is permitted only for an explicitly authorized localhost target
  let records: { address: string; family: number }[] = [];
  try { records = await dns.lookup(host, { all: true, verbatim: true }); } catch { return; } // resolution errors surface during fetch
  for (const r of records) {
    const blocked = isBlockedIp(r.address); if (blocked) throw new ScopeError(`Host resolves to a blocked address (${blocked})`, 'address_blocked');
    if (isPrivateIp(r.address)) throw new ScopeError('Host resolves to a private address; authorize the IP literal or use localhost for local targets', 'private_address_blocked');
  }
}

export interface ExchangeRecord {
  seq: number; timestamp: string; method: string; url: string; status: number | null; durationMs: number;
  requestHeaders: Record<string, string>; requestBody?: string; responseHeaders: Record<string, string>;
  setCookies: string[]; bodySnippet: string; bodyLength: number; error?: string; redirectTo?: string;
}

const SENSITIVE_REQ = /authorization|cookie|x-api-key|token|secret/i;
const SENSITIVE_RES = /set-cookie|authorization|x-api-key|token|secret/i;

function sanitizeReqHeaders(h: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) out[k] = SENSITIVE_REQ.test(k) ? '[redacted]' : redact(v).slice(0, 300);
  return out;
}
function sanitizeResHeaders(h: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  h.forEach((v, k) => { if (!SENSITIVE_RES.test(k) && k !== 'set-cookie') out[k] = redact(v).slice(0, 600); });
  return out;
}
function sanitizeSetCookies(list: string[]): string[] {
  return list.map(c => c.replace(/^([^=;\s]+)=[^;]*/, '$1=[redacted]').slice(0, 500));
}

export interface ScopedRequestOptions {
  method?: string; headers?: Record<string, string>; body?: string; allowPost?: boolean;
  followRedirects?: boolean; maxRedirects?: number; timeoutMs?: number; maxBodyBytes?: number;
}

export class ScopedHttpClient {
  scope: ScopeConfig;
  exchanges: ExchangeRecord[] = [];
  requestsUsed = 0;
  maxRequests: number;
  startedAt: number;
  deadlineMs: number;
  signal?: AbortSignal;
  private seq = 0;

  constructor(scope: ScopeConfig, opts: { signal?: AbortSignal; deadlineMs?: number } = {}) {
    this.scope = scope; this.maxRequests = scope.requestBudget; this.startedAt = Date.now();
    this.deadlineMs = opts.deadlineMs ?? scope.timeBudgetMinutes * 60000; this.signal = opts.signal;
  }

  get elapsedMs() { return Date.now() - this.startedAt; }
  get remainingMs() { return Math.max(0, this.deadlineMs - this.elapsedMs); }
  get remainingRequests() { return Math.max(0, this.maxRequests - this.requestsUsed); }

  checkBudget() {
    if (this.signal?.aborted) throw Object.assign(new Error('Assessment stopped'), { name: 'AbortError' });
    if (this.elapsedMs >= this.deadlineMs) throw new BudgetError('Assessment time budget exhausted', 'time_budget_exhausted');
    if (this.requestsUsed >= this.maxRequests) throw new BudgetError('Assessment request budget exhausted', 'request_budget_exhausted');
  }

  async request(rawUrl: string, opts: ScopedRequestOptions = {}): Promise<{ url: string; status: number; headers: Record<string, string>; setCookies: string[]; bodyText: string; finalExchange: ExchangeRecord; exchangeStart: number }> {
    const method = (opts.method ?? 'GET').toUpperCase();
    if (!['GET', 'HEAD', 'OPTIONS', 'POST'].includes(method)) throw new ScopeError(`HTTP method ${method} is not permitted by the security engine`, 'method_blocked');
    if (method === 'POST' && !opts.allowPost) throw new ScopeError('POST requests require an explicit bounded check allowance', 'method_blocked');
    const exchangeStart = this.exchanges.length;
    const visited = new Set<string>();
    let current = rawUrl;
    const maxRedirects = opts.followRedirects === false ? 0 : Math.min(5, opts.maxRedirects ?? 5);
    for (let hop = 0; hop <= maxRedirects; hop++) {
      this.checkBudget();
      const v = isUrlInScope(current, this.scope);
      if (!v.ok || !v.url) throw new ScopeError(v.reason ?? 'URL is out of scope');
      await assertNetworkAllowed(v.url, this.scope);
      this.requestsUsed++;
      const headers: Record<string, string> = { 'user-agent': 'DryLaunch-Security/0.1 (authorized assessment)', accept: '*/*', ...(opts.headers ?? {}) };
      const started = Date.now();
      const rec: ExchangeRecord = {
        seq: ++this.seq, timestamp: new Date().toISOString(), method, url: v.url.toString(), status: null, durationMs: 0,
        requestHeaders: sanitizeReqHeaders(headers), requestBody: opts.body ? redact(opts.body).slice(0, 1500) : undefined,
        responseHeaders: {}, setCookies: [], bodySnippet: '', bodyLength: 0,
      };
      let res: Response;
      try {
        const perRequest = Math.min(15000, Math.max(1000, this.remainingMs));
        res = await fetch(v.url, { method, headers, body: method === 'POST' ? opts.body : undefined, redirect: 'manual', signal: AbortSignal.any([AbortSignal.timeout(perRequest), ...(this.signal ? [this.signal] : [])]) });
      } catch (e: any) {
        if (this.signal?.aborted) throw Object.assign(new Error('Assessment stopped'), { name: 'AbortError' });
        rec.durationMs = Date.now() - started; rec.error = redact(String(e?.message ?? e)).slice(0, 300);
        this.exchanges.push(rec);
        throw new ScopeError(`Request failed: ${rec.error}`, 'network_error');
      }
      const rawBuf = Buffer.from(await res.arrayBuffer());
      rec.status = res.status; rec.durationMs = Date.now() - started; rec.responseHeaders = sanitizeResHeaders(res.headers);
      rec.setCookies = sanitizeSetCookies(((res.headers as any).getSetCookie?.() ?? []) as string[]);
      rec.bodyLength = rawBuf.length;
      const contentType = res.headers.get('content-type') ?? '';
      const text = /text|json|xml|javascript|html|css/i.test(contentType) || !contentType ? rawBuf.toString('utf8') : '';
      const snippet = text ? redact(text).slice(0, 8000) : '';
      rec.bodySnippet = snippet;
      this.exchanges.push(rec);
      const plainHeaders: Record<string, string> = {}; res.headers.forEach((v, k) => { plainHeaders[k.toLowerCase()] = k.toLowerCase() === 'set-cookie' ? '[redacted]' : v; });
      const location = res.headers.get('location');
      if ([301, 302, 303, 307, 308].includes(res.status) && location) {
        let next: string | null = null; try { next = new URL(location, v.url).toString(); } catch { next = null; }
        if (next) rec.redirectTo = next;
        // When the caller explicitly asked not to follow redirects (e.g. the open-redirect check),
        // the redirect target is never requested, so it is safe to return the Location header for
        // inspection. Scope enforcement still applies to every request actually made.
        if (opts.followRedirects === false) {
          return { url: v.url.toString(), status: res.status, headers: plainHeaders, setCookies: ((res.headers as any).getSetCookie?.() ?? []) as string[], bodyText: text, finalExchange: rec, exchangeStart };
        }
        if (!next) throw new ScopeError('Invalid redirect target');
        const nv = isUrlInScope(next, this.scope);
        if (!nv.ok) throw new ScopeError(`Redirect blocked: ${nv.reason}`, 'redirect_out_of_scope');
        if (visited.has(next)) throw new ScopeError('Redirect loop detected', 'redirect_loop');
        visited.add(v.url.toString());
        current = next;
        if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) opts = { ...opts, method: 'GET', body: undefined };
        continue;
      }
      return { url: v.url.toString(), status: res.status, headers: plainHeaders, setCookies: ((res.headers as any).getSetCookie?.() ?? []) as string[], bodyText: text, finalExchange: rec, exchangeStart };
    }
    throw new ScopeError('Too many redirects', 'redirect_limit');
  }
}

export function parseSetCookie(header: string): { name: string; value: string; attributes: Record<string, string | true> } {
  const parts = header.split(';').map(s => s.trim());
  const [nv, ...attrs] = parts;
  const eq = nv.indexOf('=');
  const name = eq >= 0 ? nv.slice(0, eq) : nv;
  const value = eq >= 0 ? nv.slice(eq + 1) : '';
  const attributes: Record<string, string | true> = {};
  for (const a of attrs) { const i = a.indexOf('='); if (i >= 0) attributes[a.slice(0, i).toLowerCase()] = a.slice(i + 1); else if (a) attributes[a.toLowerCase()] = true; }
  return { name, value, attributes };
}

export function cookieHeaderFromSetCookies(setCookies: string[]): string {
  return setCookies.map(c => { const p = parseSetCookie(c); return `${p.name}=${p.value}`; }).join('; ');
}

export function mergeCookieJar(jar: Map<string, string>, setCookies: string[]): void {
  for (const c of setCookies) { const p = parseSetCookie(c); if (p.name) jar.set(p.name, p.value); }
}
export function cookieHeader(jar: Map<string, string>): string {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}
