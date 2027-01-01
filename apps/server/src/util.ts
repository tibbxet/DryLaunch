import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.ts';

export const now = () => new Date().toISOString();
export const isoPlus = (ms: number) => new Date(Date.now() + ms).toISOString();

export function id(prefix: string): string {
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
  const bytes = crypto.randomBytes(12);
  let s = '';
  for (const b of bytes) s += alphabet[b % alphabet.length];
  return `${prefix}_${s}`;
}

export function sha256(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

const encKey = () => crypto.createHash('sha256').update(config.secret).digest();
export function encryptSecret(plain: string): string {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${enc.toString('base64url')}`;
}
export function decryptSecret(value: string | null | undefined): string {
  if (!value) return '';
  if (!value.startsWith('v1.')) return value;
  try {
    const [, ivb, tagb, data] = value.split('.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', encKey(), Buffer.from(ivb, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagb, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
  } catch { return ''; }
}

export function parseJson<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value as T;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

export function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'item';
}

/** Deterministic PRNG (mulberry32) for reproducible population generation. */
export function seededRandom(seed: string | number): () => number {
  let a = typeof seed === 'number' ? seed >>> 0 : parseInt(sha256(String(seed)).slice(0, 8), 16) >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(arr: readonly T[], rnd: () => number): T {
  return arr[Math.floor(rnd() * arr.length) % arr.length];
}

export function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Aborted'));
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(new Error('Aborted')); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const SECRET_PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]'],
  [/\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})\b/g, '[REDACTED_TOKEN]'],
  [/((?:password|passwd|pwd|secret|token|api[_-]?key|authorization|set-cookie|cookie)\s*["']?\s*[:=]\s*["']?)([^"'\s,;&<>]{3,})/gi, '$1[REDACTED]'],
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]'],
  [/([?&](?:token|key|secret|password|code|sig|signature)=)[^&\s"']+/gi, '$1[REDACTED]'],
  // Connection strings / DSNs with embedded credentials: scheme://user:pass@host
  [/\b((?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps|mssql|sqlserver|ftp|sftp):\/\/[^:\s"'@]+:)([^@\s"']+)(@)/gi, '$1[REDACTED]$3'],
  // KEY=value lines (e.g. .env content) for sensitive-looking names
  [/(^|[\s;,(])((?:[A-Z0-9_]*_)?(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_KEY|ACCESS_KEY|AUTH_KEY|SIGNING_KEY|ENCRYPTION_KEY|DATABASE_URL|DB_URL|REDIS_URL|DSN|CLIENT_SECRET|WEBHOOK_SECRET)[A-Z0-9_]*\s*[:=]\s*)(["']?)([^\s"'`,;&]{3,})/gmi, '$1$2$3[REDACTED]'],
];

export function redact(input: unknown): string {
  let s = typeof input === 'string' ? input : JSON.stringify(input);
  for (const [re, rep] of SECRET_PATTERNS) s = s.replace(re, rep);
  return s;
}

export function redactObject<T>(value: T): T {
  try { return JSON.parse(redact(JSON.stringify(value ?? null))) as T; } catch { return value; }
}

export function safeJoin(base: string, rel: string): string {
  const target = path.resolve(base, rel);
  if (!target.startsWith(path.resolve(base) + path.sep)) throw new Error('Invalid path');
  return target;
}

export function writeEvidenceFile(relDir: string, filename: string, data: Buffer | string): { relPath: string; absPath: string; sha: string; size: number } {
  const dir = path.join(config.evidenceDir, relDir);
  fs.mkdirSync(dir, { recursive: true });
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const absPath = path.join(dir, safeName);
  fs.writeFileSync(absPath, data);
  const buf = typeof data === 'string' ? Buffer.from(data) : data;
  return { relPath: path.relative(config.evidenceDir, absPath), absPath, sha: sha256(buf), size: buf.length };
}

export function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max) + `\n…[truncated ${s.length - max} chars]` : s;
}

export function getByPath(obj: any, pathStr: string): any {
  return pathStr.split('.').reduce((acc, k) => (acc == null ? undefined : acc[k]), obj);
}

export function hostOf(url: string): string {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}

export function normalizeDomain(input: string): string {
  const raw = input.trim().toLowerCase();
  if (!raw) return '';
  if (raw.startsWith('*.')) return raw.slice(2);
  try { return new URL(raw.includes('://') ? raw : `https://${raw}`).hostname.toLowerCase(); } catch { return raw; }
}

export function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/,'');
  try { return JSON.parse(trimmed); } catch {}
  const start = trimmed.indexOf('{'); const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) { try { return JSON.parse(trimmed.slice(start, end + 1)); } catch {} }
  const as = trimmed.indexOf('['); const ae = trimmed.lastIndexOf(']');
  if (as >= 0 && ae > as) { try { return JSON.parse(trimmed.slice(as, ae + 1)); } catch {} }
  return null;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
