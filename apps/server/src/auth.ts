import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import '@fastify/cookie';
import { get, insert, run } from './db.ts';
import { id, isoPlus, now, randomToken, sha256 } from './util.ts';

export interface AuthUser { id: string; email: string; name: string; role: string }
declare module 'fastify' { interface FastifyRequest { user?: AuthUser | null; } }

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [scheme, saltHex, hashHex] = stored.split('$');
    if (scheme !== 'scrypt') return false;
    const hash = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(hashHex, 'hex');
    return expected.length === hash.length && crypto.timingSafeEqual(expected, hash);
  } catch { return false; }
}

export function createUser(email: string, name: string, password: string, role = 'owner'): AuthUser {
  if (password.length < 8) throw Object.assign(new Error('Password must be at least 8 characters'), { statusCode: 400 });
  const uid = id('usr');
  insert('users', { id: uid, email: email.trim().toLowerCase(), name: name.trim() || email.split('@')[0], password_hash: hashPassword(password), role, created_at: now() });
  return { id: uid, email: email.trim().toLowerCase(), name: name.trim() || email.split('@')[0], role };
}

export function createSession(userId: string): { token: string; expiresAt: string } {
  const token = randomToken(32);
  const expiresAt = isoPlus(30 * 864e5);
  insert('sessions', { token_hash: sha256(token), user_id: userId, expires_at: expiresAt, created_at: now() });
  return { token, expiresAt };
}

export function setSessionCookie(reply: FastifyReply, token: string): void {
  reply.setCookie('dl_session', token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 30 * 86400, secure: process.env.DRYLAUNCH_SECURE_COOKIES === '1' });
}

export function clearSession(request: FastifyRequest, reply: FastifyReply): void {
  const token = request.cookies?.dl_session;
  if (token) run('DELETE FROM sessions WHERE token_hash=?', sha256(token));
  reply.clearCookie('dl_session', { path: '/' });
}

function userBySession(token: string): AuthUser | null {
  const row = get<any>(`SELECT u.id, u.email, u.name, u.role, s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?`, sha256(token));
  if (!row) return null;
  if (row.expires_at < now()) { run('DELETE FROM sessions WHERE token_hash=?', sha256(token)); return null; }
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

function userByApiToken(token: string): AuthUser | null {
  const row = get<any>(`SELECT u.id, u.email, u.name, u.role, t.id as token_id, t.expires_at, t.oauth_grant_id, g.revoked_at
    FROM api_tokens t JOIN users u ON u.id=t.user_id
    LEFT JOIN oauth_grants g ON g.id=t.oauth_grant_id
    WHERE t.token_hash=?`, sha256(token));
  if (!row) return null;
  if (row.expires_at && row.expires_at <= now()) return null;
  if (row.oauth_grant_id && row.revoked_at) return null;
  run('UPDATE api_tokens SET last_used_at=? WHERE id=?', now(), row.token_id);
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

export function authenticate(request: FastifyRequest): AuthUser | null {
  const auth = request.headers.authorization;
  if (auth?.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token.startsWith('dl_')) return userByApiToken(token);
  }
  const cookie = request.cookies?.dl_session;
  if (cookie) return userBySession(cookie);
  return null;
}

export async function requireAuth(request: FastifyRequest, reply: FastifyReply) {
  const user = authenticate(request);
  if (!user) return reply.code(401).send({ error: { code: 'unauthorized', message: 'Sign in or provide an API token.' } });
  request.user = user;
}

export function createApiToken(userId: string, name: string): { id: string; token: string; prefix: string; name: string; createdAt: string } {
  const token = 'dl_' + randomToken(28);
  const tokenId = id('tok');
  const prefix = token.slice(0, 11);
  insert('api_tokens', { id: tokenId, user_id: userId, name: name.trim() || 'API token', token_hash: sha256(token), prefix, created_at: now(), last_used_at: null });
  return { id: tokenId, token, prefix, name: name.trim() || 'API token', createdAt: now() };
}
