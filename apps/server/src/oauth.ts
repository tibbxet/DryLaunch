import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { audit, get, insert, run } from './db.ts';
import { config } from './config.ts';
import { createSession, setSessionCookie, verifyPassword } from './auth.ts';
import { id, isoPlus, now, randomToken, sha256 } from './util.ts';

const ACCESS_TTL_MS = 60 * 60 * 1000;
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const AUTH_CODE_TTL_MS = 10 * 60 * 1000;
const SCOPE = 'mcp:tools';
const AUTH_PARAM_KEYS = ['response_type', 'client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method', 'scope', 'resource'] as const;

function hostnameOf(hostHeader: string): string {
  const h = hostHeader.trim().toLowerCase();
  if (h.startsWith('[')) { const end = h.indexOf(']'); return end > 0 ? h.slice(1, end) : h; }
  return h.split(':')[0] ?? h;
}

/** True for localhost/127.0.0.0/8/::1/0.0.0.0 host headers (with or without a port). */
export function isLoopbackHost(hostHeader: string): boolean {
  const h = hostnameOf(hostHeader);
  return h === 'localhost' || h === '::1' || h === '0.0.0.0' || h === '::' || /^127\./.test(h);
}

function headerFirst(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return String(raw ?? '').split(',')[0].trim();
}

/** Public-facing scheme: upgrades to https when a TLS-terminating tunnel or proxy says so. */
export function requestProto(request: FastifyRequest): string {
  const forwarded = headerFirst(request.headers['x-forwarded-proto']).toLowerCase();
  if (forwarded === 'https') return 'https';
  return request.protocol || 'http';
}

/** Public-facing host: prefers X-Forwarded-Host (tunnels and reverse proxies), then Host. */
export function requestHost(request: FastifyRequest): string {
  const forwarded = headerFirst(request.headers['x-forwarded-host']);
  return forwarded || String(request.headers.host || '');
}

/** Base URL the client used to reach this server. Honours DRYLAUNCH_PUBLIC_URL when set. */
export function publicBaseUrl(request: FastifyRequest): string {
  const env = process.env.DRYLAUNCH_PUBLIC_URL?.trim().replace(/\/+$/, '');
  const host = requestHost(request);
  const proto = requestProto(request);
  if (env) {
    // A loopback DRYLAUNCH_PUBLIC_URL (often copied from .env.example) breaks clients that reach
    // the server by LAN IP: discovery metadata would send them back to localhost. When the client
    // clearly used a non-loopback address, answer with that address instead.
    try {
      const envHost = new URL(env).hostname.toLowerCase().replace(/^\[|\]$/g, '');
      const envIsLoopback = envHost === 'localhost' || envHost === '::1' || envHost === '0.0.0.0' || /^127\./.test(envHost);
      if (envIsLoopback && host && !isLoopbackHost(host)) return `${proto}://${host}`;
    } catch { /* keep the configured value even if malformed */ }
    return env;
  }
  const safeHost = host || `localhost:${config.port}`;
  return `${proto}://${safeHost}`;
}

type Fields = Record<string, string>;

function str(value: unknown): string {
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : '';
  return typeof value === 'string' ? value : '';
}

function pick(source: unknown, keys: readonly string[]): Fields {
  const src = (source ?? {}) as Record<string, unknown>;
  const out: Fields = {};
  for (const k of keys) { const v = str(src[k]); if (v) out[k] = v; }
  return out;
}

function fieldsOf(request: FastifyRequest): Fields {
  const body = request.body;
  const out: Fields = {};
  if (body && typeof body === 'object') {
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) { const s = str(v); if (s) out[k] = s; }
  }
  const query = request.query;
  if (query && typeof query === 'object') {
    for (const [k, v] of Object.entries(query as Record<string, unknown>)) { if (!out[k]) { const s = str(v); if (s) out[k] = s; } }
  }
  return out;
}

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c));
}

function sendRedirect(reply: FastifyReply, location: string, code = 302) {
  reply.header('cache-control', 'no-store');
  return reply.code(code).header('location', location).send();
}

function redirectWith(reply: FastifyReply, redirectUri: string, params: Record<string, string | undefined>) {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') url.searchParams.set(k, v);
  return sendRedirect(reply, url.toString());
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const BLOCKED_SCHEMES = new Set(['javascript', 'data', 'file', 'vbscript', 'blob', 'about']);

function isAllowedRedirectUri(raw: string): boolean {
  if (typeof raw !== 'string' || !raw || raw.length > 1000 || /[\s\x00-\x1f]/.test(raw)) return false;
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  if (url.hash) return false;
  const scheme = url.protocol.slice(0, -1).toLowerCase();
  if (scheme === 'http') return LOOPBACK_HOSTS.has(url.hostname.toLowerCase());
  if (scheme === 'https') return Boolean(url.hostname);
  if (BLOCKED_SCHEMES.has(scheme)) return false;
  if (!/^[a-z][a-z0-9+.-]*$/.test(scheme)) return false;
  return Boolean(url.hostname || url.pathname.length > 1);
}

function clientById(clientId: string): any | undefined {
  if (!clientId) return undefined;
  return get<any>('SELECT * FROM oauth_clients WHERE id=?', clientId);
}

function redirectAllowedForClient(client: any, redirectUri: string): boolean {
  if (!redirectUri || !isAllowedRedirectUri(redirectUri)) return false;
  let list: string[] = [];
  try { const parsed = JSON.parse(client.redirect_uris_json || '[]'); if (Array.isArray(parsed)) list = parsed.filter((x: unknown) => typeof x === 'string'); } catch { list = []; }
  if (list.includes(redirectUri)) return true;
  // RFC 8252: loopback redirect URIs may use any port at runtime.
  try {
    const a = new URL(redirectUri);
    if (a.protocol !== 'http:' || !LOOPBACK_HOSTS.has(a.hostname.toLowerCase())) return false;
    return list.some(r => {
      try {
        const b = new URL(r);
        return b.protocol === 'http:' && b.hostname.toLowerCase() === a.hostname.toLowerCase() && b.pathname === a.pathname && b.search === a.search;
      } catch { return false; }
    });
  } catch { return false; }
}

function normalizeResource(value: string): string {
  return value.replace(/\/+$/, '');
}

function checkAuthorizeParams(p: Fields, base: string): { error: string; description: string } | null {
  if (p.response_type !== 'code') return { error: 'unsupported_response_type', description: 'Only response_type=code is supported.' };
  if (!p.code_challenge) return { error: 'invalid_request', description: 'PKCE code_challenge is required.' };
  if (p.code_challenge_method && p.code_challenge_method !== 'S256') return { error: 'invalid_request', description: 'code_challenge_method must be S256.' };
  if (!p.code_challenge_method) return { error: 'invalid_request', description: 'code_challenge_method=S256 is required.' };
  if (p.code_challenge.length < 43 || p.code_challenge.length > 128) return { error: 'invalid_request', description: 'code_challenge has an invalid length.' };
  if (p.resource) {
    const r = normalizeResource(p.resource);
    if (r !== base && r !== `${base}/mcp`) return { error: 'invalid_target', description: 'resource must be the DryLaunch MCP endpoint.' };
  }
  return null;
}

function verifyClientSecret(client: any, secret: string): boolean {
  if (!client.secret_hash) return client.token_endpoint_auth_method === 'none';
  return Boolean(secret) && sha256(secret) === client.secret_hash;
}

function clientCredentials(request: FastifyRequest, b: Fields): { clientId: string; secret: string } {
  let clientId = b.client_id ?? '';
  let secret = b.client_secret ?? '';
  const auth = request.headers.authorization;
  if (auth && /^Basic /i.test(auth)) {
    try {
      const decoded = Buffer.from(auth.slice(6).trim(), 'base64').toString('utf8');
      const idx = decoded.indexOf(':');
      if (idx >= 0) {
        clientId = decodeURIComponent(decoded.slice(0, idx).replace(/\+/g, ' '));
        secret = decodeURIComponent(decoded.slice(idx + 1).replace(/\+/g, ' '));
      }
    } catch { /* ignore malformed basic auth */ }
  }
  return { clientId, secret };
}

function oauthError(reply: FastifyReply, status: number, error: string, description: string) {
  reply.header('cache-control', 'no-store');
  return reply.code(status).send({ error, error_description: description });
}

function verifyPkce(verifier: string, challenge: string): boolean {
  if (!verifier || verifier.length < 43 || verifier.length > 128) return false;
  return crypto.createHash('sha256').update(verifier).digest('base64url') === challenge;
}

function revokeGrant(grantId: string): void {
  run('UPDATE oauth_grants SET revoked_at=? WHERE id=? AND revoked_at IS NULL', now(), grantId);
  run('UPDATE oauth_refresh_tokens SET revoked_at=? WHERE grant_id=? AND revoked_at IS NULL', now(), grantId);
  run('DELETE FROM api_tokens WHERE oauth_grant_id=?', grantId);
}

function issueTokens(client: any, userId: string, grantId: string, scope: string) {
  const accessToken = 'dl_oa_' + randomToken(32);
  const refreshToken = 'rt_' + randomToken(32);
  const t = now();
  run('DELETE FROM api_tokens WHERE oauth_grant_id=?', grantId);
  insert('api_tokens', {
    id: id('tok'), user_id: userId, name: `MCP via ${client.name}`.slice(0, 100), token_hash: sha256(accessToken), prefix: accessToken.slice(0, 11),
    created_at: t, last_used_at: null, expires_at: isoPlus(ACCESS_TTL_MS), oauth_client_id: client.id, oauth_grant_id: grantId, scope,
  });
  insert('oauth_refresh_tokens', {
    id: id('ort'), token_hash: sha256(refreshToken), grant_id: grantId, client_id: client.id, user_id: userId, scope,
    expires_at: isoPlus(REFRESH_TTL_MS), revoked_at: null, created_at: t,
  });
  return { access_token: accessToken, token_type: 'Bearer', expires_in: Math.floor(ACCESS_TTL_MS / 1000), refresh_token: refreshToken, scope };
}

// Inline lockup so the OAuth consent page is self-contained even without built web assets.
const BRAND_LOCKUP_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 694 153" role="img" aria-label="DryLaunch" class="brand-logo"><path fill="#F5F3EF" d="M71 26.6 L105.2 50.1 L91 65.2 L71 52 L45 70.2 L45 86.6 L92.2 124.9 L121 104.3 L121 86 L135.3 70.4 L142 75.9 L142 115.1 L90.6 151.4 L34 104.6 L34 78 L21.5 86.4 L0.8 75.4 Z"/><path fill="#FF641F" d="M124.2 0 L177 0 L177 52.6 L158.4 71.2 L156.3 71.2 L155 68 L155 37.5 L90.5 108 L74.5 95.8 L66 104.1 L50.8 91 L71.4 67.6 L88.6 78.8 L139.1 22 L107.4 22 L106 19.2 Z M1.4 75.8 L22 87.9 L22 122.8 L32.3 113 L49 125.7 L25.4 152.9 L1.4 152.9 L0 151.4 L0 79 Z"/><g transform="translate(195 144) scale(0.0166667 -0.0166667)"><path fill="#F5F3EF" d="M540 5927 c-16 -4 -34 -16 -40 -26 -14 -27 -14 -4094 0 -4121 6 -10 25 -22 43 -25 18 -4 444 -4 948 -1 745 4 934 8 1023 21 60 8 126 15 145 15 20 0 56 10 81 21 25 11 74 29 110 39 166 47 331 114 425 172 33 21 77 47 99 59 91 49 217 153 362 298 63 63 114 121 114 128 0 7 13 27 28 45 16 18 46 62 67 98 22 36 47 74 57 85 9 11 24 38 32 60 8 22 31 78 51 125 68 156 100 260 125 410 12 69 31 177 42 241 25 142 22 497 -6 604 -8 33 -15 75 -16 93 0 51 -39 232 -61 284 -10 26 -19 59 -19 75 0 15 -11 46 -25 68 -13 22 -25 47 -25 55 0 8 -13 42 -30 75 -16 33 -38 80 -50 105 -20 46 -30 62 -132 213 -60 88 -243 287 -320 345 -60 46 -190 132 -246 163 -26 14 -56 30 -67 36 -28 16 -175 79 -205 88 -14 4 -36 16 -50 25 -14 10 -44 21 -65 25 -22 4 -107 23 -189 41 -82 19 -173 34 -202 34 -29 0 -86 7 -126 16 -63 14 -191 16 -960 17 -489 1 -901 -1 -918 -6z m1900 -744 c25 -12 74 -27 110 -33 59 -11 174 -53 225 -82 11 -7 35 -20 54 -30 19 -9 44 -26 55 -36 12 -10 33 -26 48 -35 47 -29 151 -132 191 -188 75 -107 86 -125 125 -200 56 -108 102 -247 102 -308 0 -34 9 -73 27 -114 27 -62 27 -63 28 -307 0 -243 0 -246 -27 -322 -16 -42 -28 -95 -28 -117 0 -23 -10 -67 -21 -99 -12 -31 -29 -77 -38 -102 -9 -25 -26 -61 -37 -80 -85 -144 -112 -184 -172 -255 -88 -103 -203 -193 -322 -250 -52 -25 -108 -53 -125 -61 -16 -9 -79 -29 -140 -45 -99 -27 -134 -31 -355 -40 -329 -14 -774 -9 -792 9 -10 10 -14 269 -16 1343 -3 1213 -2 1332 13 1355 l16 25 517 -3 c507 -3 518 -3 562 -25z M6125 4863 c-16 -2 -62 -15 -102 -29 -39 -13 -79 -24 -88 -24 -14 0 -130 -49 -161 -68 -116 -72 -185 -134 -252 -225 -72 -96 -96 -78 -107 78 -9 145 -21 198 -51 226 l-26 24 -300 -2 c-299 -2 -300 -2 -325 -25 l-25 -23 6 -470 c3 -258 5 -932 6 -1496 0 -996 1 -1027 19 -1050 l19 -24 344 -1 c188 -1 351 0 361 3 47 12 47 8 47 870 l0 808 29 128 c16 70 36 136 44 145 8 9 20 34 25 55 13 46 88 159 134 203 47 45 137 104 158 104 9 0 37 11 61 23 57 30 288 49 453 37 113 -9 149 -3 160 25 10 27 7 627 -4 664 -5 19 -15 38 -22 43 -13 8 -346 9 -403 1z M6789 4832 c-25 -18 -25 -72 1 -122 22 -44 59 -138 96 -244 14 -39 30 -77 38 -85 14 -18 86 -196 86 -215 0 -7 12 -35 26 -62 14 -27 37 -78 51 -114 13 -36 36 -94 50 -130 13 -36 34 -96 45 -135 11 -38 26 -77 33 -85 7 -8 30 -58 50 -110 91 -235 107 -277 122 -310 34 -76 100 -247 107 -274 4 -17 16 -41 26 -55 10 -15 23 -46 30 -71 7 -25 20 -56 30 -70 9 -14 23 -43 30 -65 7 -22 23 -66 36 -97 13 -32 24 -68 24 -81 0 -13 11 -41 25 -61 14 -20 28 -49 31 -64 4 -15 15 -43 25 -62 19 -36 54 -126 95 -244 13 -38 28 -74 34 -80 5 -7 25 -58 46 -115 41 -117 42 -163 6 -243 -12 -26 -22 -53 -22 -60 0 -7 -14 -40 -30 -73 -16 -33 -30 -67 -30 -76 0 -21 -70 -129 -106 -163 -65 -63 -83 -66 -380 -66 -252 0 -272 -1 -288 -19 -15 -16 -17 -51 -18 -307 -1 -308 1 -331 35 -339 12 -3 198 -5 412 -3 l390 3 85 29 c115 38 223 92 284 142 63 51 186 194 204 237 8 17 22 43 32 57 9 14 21 36 25 50 4 14 21 54 37 90 65 143 87 196 93 225 9 39 60 176 91 241 13 28 24 57 24 65 0 8 10 32 21 54 12 22 36 85 54 140 42 129 71 203 85 220 6 8 18 36 25 62 7 26 24 75 38 108 13 33 39 98 56 145 18 47 43 107 57 134 13 28 24 57 24 66 0 9 23 72 51 140 28 69 60 149 70 179 10 30 23 59 29 66 5 6 28 70 51 141 23 71 50 146 61 168 11 21 30 68 43 105 80 232 120 336 143 371 10 14 24 52 34 85 21 77 75 224 92 250 7 11 19 38 26 60 7 22 19 51 27 64 9 13 26 56 39 95 47 143 69 203 86 228 9 13 21 44 28 67 6 23 22 63 35 88 27 51 32 91 13 115 -11 14 -59 17 -388 20 l-375 5 -31 -31 c-23 -24 -41 -64 -78 -181 -26 -82 -55 -166 -63 -185 -9 -19 -24 -60 -33 -90 -10 -30 -27 -77 -38 -105 -11 -27 -39 -108 -62 -180 -23 -71 -48 -141 -57 -154 -9 -13 -22 -47 -29 -75 -18 -70 -70 -219 -88 -254 -8 -16 -20 -51 -27 -78 -7 -26 -23 -64 -36 -82 -13 -19 -23 -46 -23 -60 0 -32 -66 -234 -96 -293 -13 -26 -24 -55 -24 -66 0 -10 -9 -37 -21 -58 -11 -22 -31 -78 -42 -124 -33 -125 -71 -134 -102 -25 -13 48 -34 103 -81 214 -33 78 -92 249 -100 290 -3 19 -14 46 -24 60 -10 14 -24 48 -33 75 -34 109 -85 252 -99 280 -8 17 -19 48 -22 69 -4 21 -14 49 -22 61 -7 11 -22 46 -33 76 -10 29 -28 81 -40 113 -11 33 -21 66 -21 75 0 9 -14 43 -30 76 -16 33 -30 69 -30 80 0 11 -8 36 -19 55 -10 19 -28 67 -41 105 -12 39 -29 82 -37 98 -7 15 -18 50 -23 78 -5 28 -19 64 -31 80 -11 16 -23 45 -26 64 -6 40 -51 84 -86 86 -12 1 -183 2 -381 3 -281 1 -363 -2 -377 -12z"/><path fill="#FF641F" d="M10361 5924 c-55 -23 -53 76 -50 -1879 2 -995 2 -1898 0 -2006 -4 -237 2 -262 63 -290 33 -14 58 -17 126 -13 47 2 653 7 1347 10 1193 5 1264 6 1285 23 20 17 23 31 30 162 10 162 2 484 -13 512 -6 10 -22 22 -36 28 -17 6 -378 12 -952 16 -664 4 -933 8 -951 17 -57 26 -54 -73 -56 1716 -1 1136 -5 1653 -13 1672 -6 15 -20 30 -33 33 -48 11 -720 10 -747 -1z M27065 5930 c-31 -4 -43 -11 -52 -31 -19 -40 -21 -4072 -3 -4112 20 -42 57 -46 406 -43 341 4 357 6 374 52 6 15 10 327 10 782 0 998 9 1096 121 1298 85 154 188 245 338 296 91 31 103 33 241 33 198 0 268 -23 410 -135 61 -48 62 -49 130 -187 92 -187 89 -148 92 -1168 4 -941 3 -926 56 -954 14 -7 135 -11 357 -11 l336 0 24 25 c23 22 25 32 25 122 4 1078 -2 1828 -15 1918 -43 301 -121 506 -250 660 -156 185 -251 258 -424 325 -268 105 -540 126 -841 66 -174 -35 -340 -121 -478 -247 -23 -22 -54 -44 -68 -49 -56 -22 -54 -42 -54 642 0 607 -1 630 -20 668 -11 21 -30 42 -42 47 -25 9 -606 11 -673 3z M14714 4891 c-61 -4 -115 -11 -121 -14 -5 -3 -47 -11 -92 -16 -113 -14 -270 -70 -421 -149 -293 -153 -500 -426 -540 -711 -9 -63 7 -113 44 -134 15 -9 114 -13 346 -15 382 -4 355 -11 410 117 61 145 181 244 320 266 25 3 67 13 94 22 58 18 248 11 354 -13 243 -56 375 -202 388 -428 5 -80 3 -95 -15 -123 -30 -48 -63 -53 -385 -53 -352 0 -603 -14 -711 -40 -44 -11 -103 -24 -131 -29 -87 -17 -264 -83 -315 -118 -27 -18 -52 -33 -57 -33 -14 0 -116 -72 -187 -132 -106 -89 -208 -269 -239 -420 -26 -125 -22 -330 9 -457 61 -252 224 -446 498 -593 59 -31 235 -89 324 -105 128 -24 518 -24 624 0 233 52 424 151 597 309 74 67 84 64 145 -34 39 -61 146 -171 188 -193 77 -40 225 -65 389 -65 223 0 292 12 331 59 l30 36 -3 262 c-3 301 -1 291 -92 304 -78 10 -142 37 -163 68 -17 24 -18 77 -24 741 -4 466 -10 743 -18 794 -13 87 -82 265 -125 321 -14 19 -26 38 -26 42 0 21 -142 179 -224 249 -123 106 -299 195 -451 228 -264 56 -499 74 -751 57z m765 -1820 c23 -13 25 -27 22 -126 -3 -112 -22 -220 -44 -258 -99 -164 -150 -217 -279 -291 -143 -80 -191 -91 -418 -91 l-195 0 -80 33 c-96 38 -180 114 -222 200 -47 96 -34 272 26 348 50 63 125 110 226 141 126 39 180 44 495 52 324 8 442 6 469 -8z M21765 4886 c-261 -32 -533 -148 -667 -286 -77 -79 -98 -66 -138 85 -44 167 -37 164 -402 165 l-257 0 -28 -24 -28 -24 1 -1485 2 -1486 23 -33 c13 -18 28 -36 34 -40 5 -4 158 -8 338 -8 l328 0 30 33 c16 17 32 41 34 52 3 11 6 382 8 825 l4 805 26 125 c40 196 79 282 194 432 25 33 96 84 173 124 126 65 372 78 525 27 174 -57 270 -156 340 -351 73 -203 75 -230 65 -1167 -6 -525 -6 -803 1 -828 21 -80 5 -77 398 -77 388 0 369 -3 392 68 10 28 14 258 16 908 4 844 4 877 -17 1040 -28 222 -32 242 -78 381 -47 142 -76 201 -137 273 -25 30 -68 83 -95 116 -71 88 -225 204 -333 252 -182 81 -525 125 -752 98z M24985 4894 c-162 -15 -428 -70 -507 -105 -36 -16 -71 -29 -76 -29 -5 0 -28 -14 -51 -31 -24 -17 -62 -39 -84 -49 -23 -10 -72 -42 -109 -72 -37 -29 -86 -66 -108 -83 -23 -16 -60 -54 -83 -84 -23 -30 -51 -64 -62 -75 -32 -32 -109 -144 -150 -216 -104 -184 -188 -462 -206 -681 -11 -140 2 -400 24 -469 8 -25 22 -88 31 -140 42 -241 138 -434 315 -637 209 -239 398 -368 666 -454 267 -85 504 -98 930 -50 44 5 112 21 150 36 39 14 98 34 132 44 128 37 301 158 466 326 201 204 285 366 347 673 12 59 12 65 -7 90 -11 15 -31 30 -44 33 -43 12 -676 10 -702 -2 -27 -12 -33 -22 -73 -119 -127 -312 -339 -452 -664 -436 -167 8 -259 31 -355 91 -81 51 -99 67 -184 168 -251 297 -290 845 -88 1242 112 220 345 354 621 356 332 3 571 -150 676 -434 37 -99 28 -97 413 -97 353 0 377 3 396 53 23 61 -28 235 -125 430 -70 138 -82 156 -186 268 -184 199 -278 263 -518 353 -95 35 -155 50 -324 81 -85 16 -372 28 -461 19z M16898 4837 c-15 -6 -37 -25 -50 -42 l-23 -30 3 -935 c3 -1014 3 -1013 60 -1247 53 -215 176 -431 323 -567 176 -163 250 -207 450 -270 189 -59 486 -72 704 -32 98 18 309 99 351 135 17 14 63 49 103 76 39 28 88 62 108 78 19 15 41 27 48 27 18 0 42 -55 55 -129 16 -91 42 -137 82 -149 42 -13 330 -21 470 -12 130 7 141 15 157 103 7 43 10 504 8 1497 -2 1574 2 1465 -62 1492 -45 19 -637 18 -683 -1 -66 -28 -63 16 -62 -919 0 -507 -3 -869 -9 -902 -29 -167 -79 -288 -155 -382 -23 -29 -48 -63 -55 -75 -11 -22 -82 -73 -150 -108 -172 -88 -477 -85 -629 6 -111 67 -160 118 -210 223 -54 110 -56 118 -80 251 -13 76 -17 230 -21 982 l-6 892 -23 23 c-22 23 -24 23 -350 25 -241 2 -334 -1 -354 -10z"/></g></svg>`;

function page(opts: { title: string; body: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(opts.title)} · DryLaunch</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; background: #090A0D; color: #F5F3EF; font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; font-size: 14px; line-height: 1.5; }
  .wrap { width: 100%; max-width: 420px; }
  .brand { margin-bottom: 16px; }
  .brand-logo { display: block; height: 26px; width: auto; }
  .card { background: #15171C; border: 1px solid #22252B; border-radius: 16px; padding: 24px; box-shadow: 0 24px 60px rgba(0,0,0,.45); }
  h1 { margin: 0 0 6px; font-size: 20px; font-weight: 650; letter-spacing: -0.02em; }
  p { margin: 0 0 14px; color: #A7A9B0; font-size: 13px; }
  .client { color: #F5F3EF; font-weight: 600; }
  label { display: block; font-size: 12px; font-weight: 550; color: #C9CBD1; margin: 12px 0 5px; }
  input[type=email], input[type=password] { width: 100%; height: 40px; padding: 0 11px; border-radius: 9px; border: 1px solid #2B2F36; background: #0D0F13; color: #F5F3EF; font: inherit; outline: none; }
  input[type=email]:focus, input[type=password]:focus { border-color: #FF641F; box-shadow: 0 0 0 3px rgba(255,100,31,.18); }
  .actions { display: flex; gap: 10px; margin-top: 20px; }
  button { flex: 1; height: 40px; border-radius: 9px; border: 1px solid transparent; font: inherit; font-weight: 600; cursor: pointer; }
  button.primary { background: #FF641F; color: #160D07; }
  button.primary:hover { background: #FF7A3D; }
  button.secondary { background: transparent; border-color: #2B2F36; color: #C9CBD1; }
  button.secondary:hover { background: #1C1F25; }
  .error { background: rgba(255, 90, 90, .1); border: 1px solid rgba(255, 90, 90, .35); color: #FFB3B3; border-radius: 9px; padding: 9px 11px; font-size: 12.5px; margin-bottom: 12px; }
  .scope { background: #0D0F13; border: 1px solid #22252B; border-radius: 10px; padding: 11px 12px; margin: 14px 0 4px; font-size: 12.5px; color: #C9CBD1; }
  .scope b { color: #F5F3EF; font-weight: 600; }
  .who { font-size: 12px; color: #8B8E96; margin-top: 8px; }
  code { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 11.5px; color: #C9CBD1; word-break: break-all; }
  .foot { margin-top: 14px; text-align: center; color: #74777F; font-size: 11.5px; }
</style>
</head>
<body>
  <div class="wrap">
    <div class="brand">${BRAND_LOCKUP_SVG}</div>
    <div class="card">${opts.body}</div>
    <div class="foot">DryLaunch MCP authorization</div>
  </div>
</body>
</html>`;
}

function hiddenInputs(p: Fields, extra: Record<string, string> = {}): string {
  return [...AUTH_PARAM_KEYS.map(k => p[k] ? `<input type="hidden" name="${k}" value="${esc(p[k])}">` : ''), ...Object.entries(extra).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`)].join('');
}

function errorPage(reply: FastifyReply, title: string, message: string) {
  reply.header('cache-control', 'no-store');
  return reply.code(400).type('text/html; charset=utf-8').send(page({
    title,
    body: `<h1>${esc(title)}</h1><p>${esc(message)}</p>`,
  }));
}

function loginPage(params: Fields, clientName: string, error?: string, status = 200) {
  return page({
    title: 'Sign in',
    body: `<h1>Sign in to continue</h1>
      <p><span class="client">${esc(clientName)}</span> wants to connect to your DryLaunch workspace. Sign in to approve or deny the request.</p>
      ${error ? `<div class="error">${esc(error)}</div>` : ''}
      <form method="post" action="/oauth/authorize">
        ${hiddenInputs(params, { action: 'login' })}
        <label for="email">Email</label>
        <input id="email" type="email" name="email" required autocomplete="username" autofocus>
        <label for="password">Password</label>
        <input id="password" type="password" name="password" required autocomplete="current-password">
        <div class="actions"><button class="primary" type="submit">Sign in and continue</button></div>
      </form>`,
  });
}

function consentPage(params: Fields, client: any, user: { email: string; name: string }, base: string) {
  return page({
    title: 'Authorize access',
    body: `<h1>Authorize ${esc(client.name)}?</h1>
      <p><span class="client">${esc(client.name)}</span> is asking to connect to DryLaunch MCP as <b>${esc(user.email)}</b>.</p>
      <div class="scope">
        <b>This grants access to:</b><br>
        List projects, findings and reports; queue reviews, Ghost Users browser tests and Community simulations; read run results.
      </div>
      <div class="who">Server: <code>${esc(base)}/mcp</code></div>
      <form method="post" action="/oauth/authorize">
        ${hiddenInputs(params)}
        <div class="actions">
          <button class="secondary" type="submit" name="action" value="deny" formnovalidate>Cancel</button>
          <button class="primary" type="submit" name="action" value="approve">Authorize</button>
        </div>
      </form>`,
  });
}

export function registerOAuthRoutes(app: FastifyInstance): void {
  // --- Discovery: protected resource metadata (RFC 9728) ---
  const resourceMetadata = (request: FastifyRequest) => {
    const base = publicBaseUrl(request);
    return {
      resource: `${base}/mcp`,
      authorization_servers: [base],
      scopes_supported: [SCOPE],
      bearer_methods_supported: ['header'],
      resource_name: 'DryLaunch MCP server',
      resource_documentation: `${base}/mcp`,
    };
  };
  app.get('/.well-known/oauth-protected-resource', async request => resourceMetadata(request));
  app.get('/.well-known/oauth-protected-resource/mcp', async request => resourceMetadata(request));
  app.get('/.well-known/oauth-protected-resource/mcp/', async request => resourceMetadata(request));

  // --- Discovery: authorization server metadata (RFC 8414) ---
  const asMetadata = (request: FastifyRequest) => {
    const base = publicBaseUrl(request);
    return {
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      revocation_endpoint: `${base}/oauth/revoke`,
      scopes_supported: [SCOPE],
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true,
      service_documentation: `${base}/mcp`,
    };
  };
  app.get('/.well-known/oauth-authorization-server', async request => asMetadata(request));
  app.get('/.well-known/oauth-authorization-server/mcp', async request => asMetadata(request));
  app.get('/.well-known/oauth-authorization-server/mcp/', async request => asMetadata(request));
  app.get('/.well-known/openid-configuration', async request => asMetadata(request));
  app.get('/.well-known/openid-configuration/mcp', async request => asMetadata(request));

  // --- Dynamic client registration (RFC 7591) ---
  app.post('/oauth/register', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const body = (request.body ?? {}) as Record<string, unknown>;
    const redirects = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((x): x is string => typeof x === 'string') : [];
    if (!redirects.length) return oauthError(reply, 400, 'invalid_redirect_uri', 'redirect_uris must contain at least one redirect URI.');
    if (redirects.length > 10 || !redirects.every(isAllowedRedirectUri)) {
      return oauthError(reply, 400, 'invalid_redirect_uri', 'Redirect URIs must use https, an http loopback address (localhost or 127.0.0.1), or a native app scheme.');
    }
    const requestedMethod = str(body.token_endpoint_auth_method) || 'none';
    const method = ['none', 'client_secret_post', 'client_secret_basic'].includes(requestedMethod) ? requestedMethod : 'none';
    const clientId = 'oc_' + randomToken(18);
    const clientName = (str(body.client_name) || 'MCP client').trim().slice(0, 120) || 'MCP client';
    const secret = method === 'none' ? null : randomToken(32);
    insert('oauth_clients', {
      id: clientId, name: clientName, redirect_uris_json: JSON.stringify(redirects), token_endpoint_auth_method: method,
      secret_hash: secret ? sha256(secret) : null, created_at: now(),
    });
    reply.code(201);
    return {
      client_id: clientId, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: clientName, redirect_uris: redirects,
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: method,
      scope: SCOPE, ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
    };
  });

  // --- Authorization endpoint (login + consent) ---
  app.get('/oauth/authorize', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const p = fieldsOf(request);
    const base = publicBaseUrl(request);
    const client = clientById(p.client_id ?? '');
    if (!client) return errorPage(reply, 'Unknown client', 'This application is not registered with DryLaunch. Return to your MCP client and add the server again.');
    if (!redirectAllowedForClient(client, p.redirect_uri ?? '')) return errorPage(reply, 'Invalid redirect', 'The redirect_uri is not registered for this client.');
    const problem = checkAuthorizeParams(p, base);
    if (problem) return redirectWith(reply, p.redirect_uri, { error: problem.error, error_description: problem.description, state: p.state, iss: base });
    reply.type('text/html; charset=utf-8');
    if (!request.user) return reply.send(loginPage(p, client.name));
    return reply.send(consentPage(p, client, request.user, base));
  });

  app.post('/oauth/authorize', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const raw = fieldsOf(request);
    const params: Fields = {};
    for (const k of AUTH_PARAM_KEYS) if (raw[k]) params[k] = raw[k];
    const base = publicBaseUrl(request);
    const client = clientById(raw.client_id ?? '');
    if (!client) return errorPage(reply, 'Unknown client', 'This application is not registered with DryLaunch.');
    if (!redirectAllowedForClient(client, raw.redirect_uri ?? '')) return errorPage(reply, 'Invalid redirect', 'The redirect_uri is not registered for this client.');
    const action = raw.action ?? '';
    if (action === 'deny') return redirectWith(reply, raw.redirect_uri, { error: 'access_denied', error_description: 'The user denied the request.', state: raw.state, iss: base });
    if (action === 'login') {
      const email = (raw.email ?? '').trim().toLowerCase();
      const password = raw.password ?? '';
      const row = get<any>('SELECT * FROM users WHERE email=?', email);
      if (!row || !verifyPassword(password, row.password_hash)) {
        audit({ userId: row?.id ?? null, action: 'auth.login_failed', entityType: 'user', entityId: row?.id ?? null, ip: request.ip });
        reply.code(401).type('text/html; charset=utf-8');
        return reply.send(loginPage(params, client.name, 'Invalid email or password.', 401));
      }
      const session = createSession(row.id);
      setSessionCookie(reply, session.token);
      audit({ userId: row.id, action: 'auth.login', entityType: 'user', entityId: row.id, ip: request.ip });
      const qs = new URLSearchParams(params).toString();
      return sendRedirect(reply, `/oauth/authorize${qs ? '?' + qs : ''}`, 303);
    }
    if (action === 'approve') {
      if (!request.user) {
        reply.code(401).type('text/html; charset=utf-8');
        return reply.send(loginPage(params, client.name, 'Sign in to approve this connection.'));
      }
      const problem = checkAuthorizeParams(params, base);
      if (problem) return redirectWith(reply, raw.redirect_uri, { error: problem.error, error_description: problem.description, state: raw.state, iss: base });
      run('DELETE FROM oauth_codes WHERE expires_at < ?', now());
      const code = randomToken(32);
      insert('oauth_codes', {
        code_hash: sha256(code), client_id: client.id, user_id: request.user.id, redirect_uri: raw.redirect_uri, scope: SCOPE,
        code_challenge: params.code_challenge, code_challenge_method: 'S256', resource: params.resource ? normalizeResource(params.resource) : null,
        expires_at: isoPlus(AUTH_CODE_TTL_MS), used_at: null, created_at: now(),
      });
      audit({ userId: request.user.id, action: 'oauth.authorize', entityType: 'oauth_client', entityId: client.id, metadata: { client: client.name, scope: SCOPE }, ip: request.ip });
      return redirectWith(reply, raw.redirect_uri, { code, state: params.state, iss: base });
    }
    return errorPage(reply, 'Invalid request', 'Unknown authorization action.');
  });

  // --- Token endpoint ---
  app.post('/oauth/token', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    reply.header('pragma', 'no-cache');
    const b = fieldsOf(request);
    const grantType = b.grant_type ?? '';
    const { clientId, secret } = clientCredentials(request, b);

    if (grantType === 'authorization_code') {
      const code = b.code ?? '';
      if (!code) return oauthError(reply, 400, 'invalid_request', 'code is required.');
      const redirectUri = b.redirect_uri ?? '';
      if (!redirectUri) return oauthError(reply, 400, 'invalid_request', 'redirect_uri is required.');
      const verifier = b.code_verifier ?? '';
      if (!verifier) return oauthError(reply, 400, 'invalid_request', 'code_verifier is required (PKCE).');
      const row = get<any>('SELECT * FROM oauth_codes WHERE code_hash=?', sha256(code));
      if (!row || row.used_at || row.expires_at <= now()) return oauthError(reply, 400, 'invalid_grant', 'The authorization code is invalid, expired or already used.');
      if (row.client_id !== (clientId || row.client_id)) return oauthError(reply, 400, 'invalid_grant', 'The authorization code was issued to another client.');
      const client = clientById(row.client_id);
      if (!client) return oauthError(reply, 400, 'invalid_client', 'Unknown client.');
      if (!verifyClientSecret(client, secret)) return oauthError(reply, 401, 'invalid_client', 'Client authentication failed.');
      if (row.redirect_uri !== redirectUri) return oauthError(reply, 400, 'invalid_grant', 'redirect_uri does not match the authorization request.');
      if (!verifyPkce(verifier, row.code_challenge)) return oauthError(reply, 400, 'invalid_grant', 'PKCE verification failed.');
      run('UPDATE oauth_codes SET used_at=? WHERE code_hash=?', now(), row.code_hash);
      const grantId = id('ogr');
      insert('oauth_grants', { id: grantId, user_id: row.user_id, client_id: client.id, scope: row.scope || SCOPE, created_at: now(), revoked_at: null });
      audit({ userId: row.user_id, action: 'oauth.token_issued', entityType: 'oauth_client', entityId: client.id, metadata: { client: client.name }, ip: request.ip });
      return issueTokens(client, row.user_id, grantId, row.scope || SCOPE);
    }

    if (grantType === 'refresh_token') {
      const refreshToken = b.refresh_token ?? '';
      if (!refreshToken) return oauthError(reply, 400, 'invalid_request', 'refresh_token is required.');
      const rt = get<any>('SELECT * FROM oauth_refresh_tokens WHERE token_hash=?', sha256(refreshToken));
      if (!rt || rt.revoked_at || rt.expires_at <= now()) return oauthError(reply, 400, 'invalid_grant', 'The refresh token is invalid, expired or revoked.');
      const client = clientById(rt.client_id);
      if (!client) return oauthError(reply, 400, 'invalid_client', 'Unknown client.');
      if (clientId && clientId !== rt.client_id) return oauthError(reply, 400, 'invalid_grant', 'The refresh token was issued to another client.');
      if (!verifyClientSecret(client, secret)) return oauthError(reply, 401, 'invalid_client', 'Client authentication failed.');
      const grant = get<any>('SELECT * FROM oauth_grants WHERE id=?', rt.grant_id);
      if (!grant || grant.revoked_at) return oauthError(reply, 400, 'invalid_grant', 'This connection has been revoked. Authorize the client again.');
      run('UPDATE oauth_refresh_tokens SET revoked_at=? WHERE id=?', now(), rt.id);
      return issueTokens(client, rt.user_id, rt.grant_id, rt.scope || SCOPE);
    }

    return oauthError(reply, 400, 'unsupported_grant_type', 'Supported grant types: authorization_code, refresh_token.');
  });

  // --- Revocation (RFC 7009) ---
  app.post('/oauth/revoke', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const b = fieldsOf(request);
    const token = b.token ?? '';
    if (token) {
      const rt = get<any>('SELECT * FROM oauth_refresh_tokens WHERE token_hash=?', sha256(token));
      if (rt) revokeGrant(rt.grant_id);
      const at = get<any>('SELECT * FROM api_tokens WHERE token_hash=? AND oauth_grant_id IS NOT NULL', sha256(token));
      if (at) revokeGrant(at.oauth_grant_id);
    }
    return reply.code(200).send();
  });
}
