#!/usr/bin/env node
/**
 * DryLaunch CLI — a dependency-free client for the DryLaunch REST API and the agent interface
 * (skill.md). Run `drylaunch up` to start the server and website.
 *
 * Config precedence: command flags > environment (DRYLAUNCH_URL, DRYLAUNCH_TOKEN) > ~/.config/drylaunch/config.json.
 * Run `drylaunch help` for usage.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const VERSION = '0.1.0';
const BOOL_FLAGS = new Set(['json', 'wait', 'no-wait', 'risk-approved', 'help', 'version', 'yes', 'no-color', 'open', 'path']);
const REPEAT_FLAGS = new Set(['file', 'header']);
const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'timed_out', 'interrupted']);

interface Args {
  pos: string[];
  flags: Record<string, string | boolean | string[]>;
}

function parseArgs(argv: string[]): Args {
  const pos: string[] = [];
  const flags: Record<string, string | boolean | string[]> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--') { pos.push(...argv.slice(i + 1)); break; }
    if (a === '-h') { flags.help = true; continue; }
    if (a === '-v' || a === '-V') { flags.version = true; continue; }
    if (a === '-y') { flags.yes = true; continue; }
    if (a.startsWith('--') && a.length > 2) {
      const eq = a.indexOf('=');
      const key = (eq >= 0 ? a.slice(2, eq) : a.slice(2)).toLowerCase();
      let value: string | boolean;
      if (eq >= 0) value = a.slice(eq + 1);
      else if (BOOL_FLAGS.has(key)) value = true;
      else {
        const next = argv[i + 1];
        if (next === undefined || (next.startsWith('-') && next !== '-' && !/^-\d/.test(next))) {
          throw new Error(`Flag --${key} expects a value.`);
        }
        value = next; i++;
      }
      if (REPEAT_FLAGS.has(key) && typeof value === 'string') {
        const prev = flags[key];
        flags[key] = Array.isArray(prev) ? [...prev, value] : typeof prev === 'string' ? [prev, value] : [value];
      } else flags[key] = value;
      continue;
    }
    pos.push(a);
  }
  return { pos, flags };
}

function str(a: Args, key: string): string | undefined {
  const v = a.flags[key];
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v[v.length - 1];
  return undefined;
}
function bool(a: Args, key: string): boolean { return a.flags[key] === true || a.flags[key] === 'true'; }
function list(a: Args, key: string): string[] {
  const v = a.flags[key];
  if (v === undefined || v === true) return [];
  const arr = Array.isArray(v) ? v : [v];
  return arr.flatMap(s => String(s).split(',')).map(s => s.trim()).filter(Boolean);
}

interface Config { url?: string; token?: string; projectId?: string }
function configPath(): string { return process.env.DRYLAUNCH_CONFIG || path.join(os.homedir(), '.config', 'drylaunch', 'config.json'); }
function loadConfig(): Config {
  try { return JSON.parse(fs.readFileSync(configPath(), 'utf8')) as Config; } catch { return {}; }
}
function saveConfig(cfg: Config): void {
  const p = configPath();
  fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 });
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
}

class CliError extends Error {
  constructor(message: string, public exitCode = 1) { super(message); }
}

class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string, public details?: unknown) { super(message); }
}

class Client {
  url: string; token: string;
  constructor(private args: Args) {
    const cfg = loadConfig();
    this.url = (str(args, 'server') || str(args, 'api-url') || process.env.DRYLAUNCH_URL || cfg.url || 'http://localhost:8787').replace(/\/+$/, '');
    this.token = str(args, 'token') || process.env.DRYLAUNCH_TOKEN || cfg.token || '';
  }
  async raw(method: string, apiPath: string, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<Response> {
    const headers: Record<string, string> = { accept: 'application/json', ...extraHeaders };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    let res: Response;
    try {
      res = await fetch(`${this.url}${apiPath}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e: any) {
      throw new CliError(`Cannot reach DryLaunch at ${this.url}: ${e?.cause?.code ?? e?.message ?? e}. Check the server URL (--server or DRYLAUNCH_URL).`);
    }
    if (!res.ok) {
      let message = `${res.status} ${res.statusText}`; let code: string | undefined; let details: unknown;
      const text = await res.text().catch(() => '');
      try { const j = JSON.parse(text); if (j?.error?.message) { message = j.error.message; code = j.error.code; details = j.error.details; } } catch { if (text) message = text.slice(0, 500); }
      throw new ApiError(message, res.status, code, details);
    }
    return res;
  }
  /** `client.json('/api/x')` is a GET; `client.json('POST', '/api/x', body)` sends a JSON body. */
  async json<T = any>(methodOrPath: string, apiPath?: string, body?: unknown): Promise<T> {
    const method = apiPath === undefined ? 'GET' : methodOrPath;
    const url = apiPath === undefined ? methodOrPath : apiPath;
    const res = await this.raw(method, url, body);
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }
  async text(apiPath: string): Promise<string> {
    const res = await this.raw('GET', apiPath, undefined, { accept: '*/*' });
    return res.text();
  }
}
let client: Client;
const jsonMode = () => bool(ARGS, 'json');

let ARGS: Args;
function q(params: Record<string, string | number | boolean | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

const C = {
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`, dim: (s: string) => `\x1b[2m${s}\x1b[0m`, teal: (s: string) => `\x1b[36m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`, yellow: (s: string) => `\x1b[33m${s}\x1b[0m`, green: (s: string) => `\x1b[32m${s}\x1b[0m`,
};
const color = () => !bool(ARGS, 'no-color') && process.stdout.isTTY;
function p(...parts: unknown[]): void { console.log(parts.map(x => String(x)).join(' ')); }
function info(s: string): void { if (!jsonMode()) process.stderr.write(s + '\n'); }

function printJson(data: unknown): void { process.stdout.write(JSON.stringify(data, null, 2) + '\n'); }

function table(rows: Record<string, unknown>[], columns: { key: string; label: string; max?: number }[]): void {
  if (rows.length === 0) { p(C.dim('(none)')); return; }
  const cell = (v: unknown, max?: number): string => {
    let s = v === undefined || v === null ? '' : String(v).replace(/\s+/g, ' ').trim();
    if (max && s.length > max) s = s.slice(0, max - 1) + '…';
    return s;
  };
  const widths = columns.map(c => Math.max(c.label.length, ...rows.map(r => cell(r[c.key], c.max).length)));
  p(C.bold(columns.map((c, i) => c.label.padEnd(widths[i]!)).join('  ').trimEnd()));
  for (const r of rows) p(columns.map((c, i) => cell(r[c.key], c.max).padEnd(widths[i]!)).join('  ').trimEnd());
}

function sevColor(sev: string): string { const s = C.yellow(sev); if (!color()) return s; if (sev === 'critical' || sev === 'high') return C.red(sev); if (sev === 'low' || sev === 'info') return C.dim(sev); return s; }

function needProject(a: Args): string {
  const cfg = loadConfig();
  const id = str(a, 'project') || cfg.projectId;
  if (!id) throw new CliError('No project selected. Pass --project <id> or run `drylaunch projects use <id>`.');
  return id;
}

async function waitFor<T>(label: string, poll: () => Promise<{ done: boolean; status: string; progress?: number; message?: string; data: T }>, timeoutMs = 15 * 60 * 1000): Promise<T> {
  const started = Date.now(); let last = '';
  for (;;) {
    const r = await poll();
    let msg = `${label} ${r.status}${r.progress !== undefined ? ` ${r.progress}%` : ''}${r.message ? ` — ${r.message}` : ''}`;
    if (jsonMode()) { if (msg !== last) { process.stderr.write(msg + '\n'); last = msg; } }
    else if (process.stderr.isTTY) { process.stderr.write('\r\x1b[2K' + msg.slice(0, 160)); if (r.done) process.stderr.write('\n'); last = msg; }
    else if (msg !== last && (r.done || !last)) { process.stderr.write(msg + '\n'); last = msg; }
    if (r.done) return r.data;
    if (Date.now() - started > timeoutMs) throw new CliError(`Timed out waiting for ${label} (last status: ${r.status}).`);
    await new Promise(r => setTimeout(r, 700));
  }
}

// ---------------------------------------------------------------------------
// Auth + projects
// ---------------------------------------------------------------------------
async function cmdLogin(a: Args): Promise<void> {
  const cfg = loadConfig();
  const url = (str(a, 'server') || str(a, 'url') || process.env.DRYLAUNCH_URL || cfg.url || 'http://localhost:8787').replace(/\/+$/, '');
  const presetToken = str(a, 'token') || (bool(a, 'with-token') ? process.env.DRYLAUNCH_TOKEN : undefined);
  if (presetToken) {
    const res = await fetch(`${url}/api/auth/me`, { headers: { authorization: `Bearer ${presetToken}` } });
    const data = await res.json() as any;
    if (!res.ok || !data.user) throw new CliError(`Token rejected by ${url}: ${data?.error?.message ?? res.status}`);
    saveConfig({ ...cfg, url, token: presetToken });
    p(`Signed in to ${url} as ${data.user.name} <${data.user.email}> (token saved).`);
    return;
  }
  const email = str(a, 'email') || process.env.DRYLAUNCH_EMAIL;
  const password = str(a, 'password') || process.env.DRYLAUNCH_PASSWORD;
  if (!email || !password) throw new CliError('Provide --email and --password (or set DRYLAUNCH_EMAIL / DRYLAUNCH_PASSWORD), or pass --token to store an existing API token.');
  const loginRes = await fetch(`${url}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const loginBody = await loginRes.json().catch(() => ({})) as any;
  if (!loginRes.ok) throw new CliError(loginBody?.error?.message ?? `Sign-in failed (${loginRes.status}).`);
  const h = loginRes.headers as any;
  const cookies: string[] = typeof h.getSetCookie === 'function' ? h.getSetCookie() : [h.get('set-cookie')].filter(Boolean);
  const cookie = cookies.map(c => String(c).split(';')[0]).join('; ');
  if (!cookie) throw new CliError('Sign-in succeeded but the server did not return a session cookie.');
  const tokRes = await fetch(`${url}/api/auth/tokens`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ name: `CLI (${os.hostname()})` }) });
  const tokBody = await tokRes.json().catch(() => ({})) as any;
  if (!tokRes.ok || !tokBody.token) throw new CliError(tokBody?.error?.message ?? 'Could not create an API token for the CLI.');
  saveConfig({ ...cfg, url, token: tokBody.token });
  p(`Signed in to ${url} as ${loginBody.user?.name ?? email}.`);
  p(`Created API token “${tokBody.apiToken?.name ?? 'CLI'}” and saved it to ${configPath()} (mode 600).`);
}

async function cmdWhoami(a: Args): Promise<void> {
  const me = await client.json('/api/auth/me');
  if (jsonMode()) return printJson(me);
  if (!me.user) { p('Not signed in. Run `drylaunch login --email you@example.com --password …`.'); return; }
  p(`${C.bold(me.user.name)} <${me.user.email}> · role: ${me.user.role} · ${client.url}`);
}

async function cmdProjects(a: Args): Promise<void> {
  const sub = a.pos[1] ?? 'list';
  const cfg = loadConfig();
  if (sub === 'list' || sub === 'ls') {
    const res = await client.json('/api/projects');
    if (jsonMode()) return printJson(res);
    const cur = str(a, 'project') || cfg.projectId;
    table(res.projects.map((pr: any) => ({ ...pr, current: pr.id === cur ? '*' : '' })), [
      { key: 'current', label: '' }, { key: 'id', label: 'ID' }, { key: 'name', label: 'Name' }, { key: 'slug', label: 'Slug' }, { key: 'createdAt', label: 'Created', max: 19 },
    ]);
    return;
  }
  if (sub === 'create' || sub === 'new') {
    const name = a.pos[2] ?? str(a, 'name');
    if (!name) throw new CliError('Usage: drylaunch projects create <name> [--description "…"] [--url https://…]');
    const res = await client.json('POST', '/api/projects', { name, description: str(a, 'description') || undefined, appUrl: str(a, 'url') || undefined });
    saveConfig({ ...cfg, projectId: res.project.id });
    if (jsonMode()) return printJson(res);
    p(`Created project ${C.bold(res.project.name)} (${res.project.id}) and selected it.`);
    return;
  }
  if (sub === 'use' || sub === 'select') {
    const idOrName = a.pos[2];
    if (!idOrName) throw new CliError('Usage: drylaunch projects use <id-or-name>');
    const res = await client.json('/api/projects');
    const match = res.projects.find((pr: any) => pr.id === idOrName) ?? res.projects.find((pr: any) => pr.name.toLowerCase() === idOrName.toLowerCase()) ?? res.projects.find((pr: any) => pr.slug === idOrName);
    if (!match) throw new CliError(`Project not found: ${idOrName}`);
    saveConfig({ ...cfg, projectId: match.id });
    p(`Selected project ${C.bold(match.name)} (${match.id}).`);
    return;
  }
  if (sub === 'current') {
    if (!cfg.projectId) { p('No project selected.'); return; }
    const res = await client.json(`/api/projects/${cfg.projectId}`);
    if (jsonMode()) return printJson(res);
    p(`${C.bold(res.project.name)} (${res.project.id})`);
    return;
  }
  throw new CliError(`Unknown projects subcommand: ${sub}. Try: list, create, use, current.`);
}

// ---------------------------------------------------------------------------
// Review
// ---------------------------------------------------------------------------
async function readInput(src: string): Promise<string> {
  if (src === '-') { const chunks: Buffer[] = []; for await (const c of process.stdin) chunks.push(Buffer.from(c)); return Buffer.concat(chunks).toString('utf8'); }
  return fs.readFileSync(src, 'utf8');
}

function printReviewRun(run: any): void {
  p(C.bold(`Review ${run.id}`) + ` — ${run.command} · ${run.status} · source ${run.source?.kind ?? 'local'}${run.repo ? ` ${run.repo}` : ''}${run.prNumber ? `#${run.prNumber}` : ''}`);
  if (run.summary) { p(''); p(String(run.summary).trim()); }
  const findings: any[] = run.findings ?? [];
  if (findings.length) {
    p(''); p(C.bold(`Findings (${findings.length})`));
    for (const f of findings) {
      const sev = color() ? sevColor(f.severity) : f.severity;
      p(`  ${sev.padEnd(9)} ${f.confidence.padEnd(10)} ${f.title}${f.filePath ? C.dim(` — ${f.filePath}${f.line ? `:${f.line}` : ''}`) : ''}`);
      if (f.description) p(C.dim(`            ${String(f.description).replace(/\s+/g, ' ').slice(0, 240)}`));
    }
  }
  if (run.job?.error) p(C.red(`Job error: ${run.job.error}`));
  if (run.id) p(C.dim(`\nRun: ${client.url}/review/${run.id}`));
}

async function cmdReview(a: Args): Promise<void> {
  const sub = a.pos[1];
  if (sub === 'status' || sub === 'show') {
    const id = a.pos[2]; if (!id) throw new CliError('Usage: drylaunch review status <runId>');
    const res = await client.json(`/api/review/runs/${id}`);
    if (jsonMode()) return printJson(res);
    printReviewRun(res.run); return;
  }
  if (sub === 'list' || sub === 'ls') {
    const res = await client.json(`/api/review/runs${q({ projectId: str(a, 'project') })}`);
    if (jsonMode()) return printJson(res);
    table(res.runs.map((r: any) => ({ id: r.id, command: r.command, status: r.status, findings: r.findings?.length ?? 0, repo: r.repo ?? '', pr: r.prNumber ?? '', created: r.createdAt?.slice(0, 19).replace('T', ' ') ?? '' })), [
      { key: 'id', label: 'Run' }, { key: 'command', label: 'Command' }, { key: 'status', label: 'Status' }, { key: 'findings', label: 'Findings' }, { key: 'repo', label: 'Repo', max: 26 }, { key: 'pr', label: 'PR' }, { key: 'created', label: 'Created' },
    ]);
    return;
  }
  if (sub === 'post') {
    const id = a.pos[2]; if (!id) throw new CliError('Usage: drylaunch review post <runId>');
    const res = await client.json('POST', `/api/review/runs/${id}/post`, {});
    if (jsonMode()) return printJson(res);
    p(`Posted review to GitHub: ${res.result?.url ?? res.url ?? 'ok'} (${res.result?.inlineCount ?? 0} inline comments).`); return;
  }
  // Run a review command (sub may be review/describe/improve/ask or omitted with --command)
  const command = ['review', 'describe', 'improve', 'ask'].includes(sub ?? '') ? sub! : (str(a, 'command') || 'review');
  const projectId = needProject(a);
  const question = str(a, 'question');
  if (command === 'ask' && !question) throw new CliError('The ask command needs --question "…".');
  const body: Record<string, unknown> = { projectId, command, question, title: str(a, 'title'), autoPost: bool(a, 'auto-post') };
  const pr = str(a, 'pr');
  if (pr) { body.prNumber = Number(pr); body.connectionId = str(a, 'connection'); body.repo = str(a, 'repo') ?? str(a, 'repo-name'); }
  else {
    const files = list(a, 'file');
    if (files.length) body.files = await Promise.all(files.map(async f => ({ path: f.replace(/^\.\//, ''), content: await readInput(f) })));
    else {
      const diffArg = str(a, 'diff');
      if (!diffArg) throw new CliError('Provide a review source: --diff <path|->, --file <path> (repeatable), or --pr <n> with --connection / --repo.');
      body.diff = await readInput(diffArg);
    }
  }
  const res = await client.json('POST', '/api/review/commands', body);
  if (bool(a, 'no-wait')) { if (jsonMode()) return printJson(res); p(`Started review ${res.run.id} (job ${res.job.id}).`); return; }
  const data = await waitFor('Review', async () => {
    const r = await client.json(`/api/review/runs/${res.run.id}`);
    const s = r.run?.status ?? 'unknown';
    return { done: TERMINAL.has(s), status: s, progress: r.run?.job?.progress, message: r.run?.job?.message ?? undefined, data: r };
  });
  if (jsonMode()) return printJson(data);
  printReviewRun(data.run);
  if (data.run?.status !== 'completed') process.exitCode = 1;
}

// ---------------------------------------------------------------------------
// Ghost Users
// ---------------------------------------------------------------------------
function printGhostRun(run: any, evidence?: any[]): void {
  p(C.bold(`Ghost run ${run.id}`) + ` — ${run.status}` + (run.browserBackend ? ` · browser: ${run.browserBackend}` : '') + (run.modeUsed ? ` · mode: ${run.modeUsed}` : ''));
  p(`${C.dim('Objective:')} ${run.objective}`);
  p(`${C.dim('URL:')} ${run.startUrl}`);
  const res = run.result ?? {};
  if (res.goalMet !== undefined) p(`${C.dim('Goal met:')} ${res.goalMet ? C.green('yes') : C.yellow('no')}  ${C.dim('steps:')} ${res.steps?.length ?? res.stepCount ?? '—'}`);
  if (run.summary) p(`${C.dim('Summary:')} ${String(run.summary).trim()}`);
  if (res.browserNote) p(C.dim(res.browserNote));
  if (Array.isArray(res.observations)) for (const o of res.observations.slice(0, 8)) p(`  • ${typeof o === 'string' ? o : o?.text ?? JSON.stringify(o)}`);
  const findings: any[] = run.findings ?? [];
  if (findings.length) {
    p(''); p(C.bold(`Findings (${findings.length})`));
    for (const f of findings) p(`  ${color() ? sevColor(f.severity) : f.severity} ${f.title}${f.description ? C.dim(` — ${String(f.description).slice(0, 160)}`) : ''}`);
  }
  if (evidence?.length) p(C.dim(`Evidence: ${evidence.length} items (screenshots, console, network, artifacts)`));
  if (run.error) p(C.red(`Error: ${run.error}`));
  p(C.dim(`\nRun: ${client.url}/ghost/${run.id}`));
}

async function cmdGhost(a: Args): Promise<void> {
  const sub = a.pos[1] ?? 'help';
  if (sub === 'personas') {
    const res = await client.json('/api/ghost/personas');
    if (jsonMode()) return printJson(res);
    table(res.personas.map((x: any) => ({ id: x.id, name: x.name, role: x.role, preset: x.isPreset ? 'preset' : 'custom', tech: x.techLiteracy ?? '' })), [
      { key: 'id', label: 'ID' }, { key: 'name', label: 'Name' }, { key: 'role', label: 'Role', max: 40 }, { key: 'tech', label: 'Tech' }, { key: 'preset', label: 'Kind' },
    ]);
    return;
  }
  if (sub === 'list' || sub === 'ls') {
    const res = await client.json(`/api/ghost/runs${q({ projectId: str(a, 'project') })}`);
    if (jsonMode()) return printJson(res);
    table(res.runs.map((r: any) => ({ id: r.id, status: r.status, backend: r.browserBackend ?? '—', goal: r.result?.goalMet === true ? 'met' : r.result?.goalMet === false ? 'not met' : '—', objective: r.objective, created: r.createdAt?.slice(0, 19).replace('T', ' ') ?? '' })), [
      { key: 'id', label: 'Run' }, { key: 'status', label: 'Status' }, { key: 'backend', label: 'Browser' }, { key: 'goal', label: 'Goal' }, { key: 'objective', label: 'Objective', max: 44 }, { key: 'created', label: 'Created' },
    ]);
    return;
  }
  if (sub === 'status' || sub === 'show' || sub === 'get') {
    const id = a.pos[2]; if (!id) throw new CliError('Usage: drylaunch ghost status <runId>');
    const res = await client.json(`/api/ghost/runs/${id}`);
    if (jsonMode()) return printJson(res);
    printGhostRun(res.run, res.evidence); return;
  }
  if (sub === 'cancel') {
    const id = a.pos[2]; if (!id) throw new CliError('Usage: drylaunch ghost cancel <runId>');
    const res = await client.json('POST', `/api/ghost/runs/${id}/cancel`, {});
    if (jsonMode()) return printJson(res); p(`Cancellation requested for ${id}.`); return;
  }
  if (sub === 'run' || sub === 'test') {
    const projectId = needProject(a);
    const startUrl = str(a, 'url'); const objective = str(a, 'objective') ?? str(a, 'goal');
    if (!startUrl || !objective) throw new CliError('Usage: drylaunch ghost run --url <startUrl> --objective "…" [--persona id] [--browser auto|extension|playwright] [--relay sessionId] [--mode auto|ai|heuristic] [--allowed-domains a,b] [--max-steps 12]');
    const body: Record<string, unknown> = {
      projectId, startUrl, objective, name: str(a, 'name'), personaId: str(a, 'persona'), browserMode: str(a, 'browser') ?? 'auto',
      relaySessionId: str(a, 'relay') ?? null, mode: str(a, 'mode'), maxSteps: str(a, 'max-steps') ? Number(str(a, 'max-steps')) : undefined,
      allowedDomains: list(a, 'allowed-domains').length ? list(a, 'allowed-domains') : undefined, boundaries: str(a, 'boundaries'),
    };
    const res = await client.json('POST', '/api/ghost/runs', body);
    if (bool(a, 'no-wait')) { if (jsonMode()) return printJson(res); p(`Started Ghost run ${res.run.id} (job ${res.job.id}). ${res.browserNote ?? ''}`); return; }
    const data = await waitFor('Ghost test', async () => {
      const r = await client.json(`/api/ghost/runs/${res.run.id}`);
      const s = r.job?.status && TERMINAL.has(r.job.status) && r.run?.status === 'completed' ? 'completed' : (r.run?.status ?? 'unknown');
      const done = TERMINAL.has(s) && (r.run?.status !== 'running' && r.run?.status !== 'queued');
      return { done, status: r.run?.status ?? s, progress: r.job?.progress, message: r.job?.message ?? undefined, data: r };
    });
    if (jsonMode()) return printJson(data);
    printGhostRun(data.run, data.evidence);
    if (data.run?.status !== 'completed') process.exitCode = 1;
    return;
  }
  throw new CliError(`Unknown ghost subcommand: ${sub}. Try: run, list, status, personas, cancel.`);
}

// ---------------------------------------------------------------------------
// Security
// ---------------------------------------------------------------------------
function printAssessment(x: any): void {
  p(C.bold(`Security assessment ${x.id}`) + ` — ${x.status}` + (x.phase ? ` · phase: ${x.phase}` : ''));
  p(`${C.dim('Target:')} ${x.scope?.targetUrl ?? '—'}  ${C.dim('Environment:')} ${x.scope?.environment ?? 'test'}`);
  if (x.summary) p(String(x.summary).trim());
  if (x.phase === 'awaiting_approval') p(C.yellow(`Waiting for human approval before risky techniques run. Approve with: drylaunch security approve ${x.id} --approver "Your Name"`));
  const cov = x.coverage ?? {};
  if (cov.requestsUsed !== undefined) p(C.dim(`Requests used: ${cov.requestsUsed}/${cov.requestsBudget ?? '—'} · techniques tested: ${(cov.techniques ?? []).length}`));
  const findings: any[] = x.findings ?? [];
  if (findings.length) {
    p(''); p(C.bold(`Findings (${findings.length})`));
    for (const f of findings) p(`  ${color() ? sevColor(f.severity) : f.severity} ${f.confidence.padEnd(10)} ${f.title}${f.endpoint ? C.dim(` — ${f.endpoint}`) : ''}`);
  } else p(C.dim('\nNo vulnerabilities were verified within the configured scope and technique set.'));
  const pos: any[] = x.positives ?? [];
  if (pos.length) { p(''); p(C.bold(`Verified controls (${pos.length})`)); for (const r of pos) p(`  ${C.green('✓')} ${r.name ?? r.title ?? r.techniqueId}`); }
  if (x.error) p(C.red(`Error: ${x.error}`));
  p(C.dim(`\nAssessment: ${client.url}/security/${x.id}`));
}

async function cmdSecurity(a: Args): Promise<void> {
  const sub = a.pos[1] ?? 'help';
  if (sub === 'techniques') {
    const res = await client.json('/api/security/techniques');
    if (jsonMode()) return printJson(res);
    table(res.techniques.map((t: any) => ({ id: t.id, name: t.name, risk: t.risky ? 'risky' : 'safe', desc: t.description })), [
      { key: 'id', label: 'ID' }, { key: 'name', label: 'Technique', max: 36 }, { key: 'risk', label: 'Approval' }, { key: 'desc', label: 'Description', max: 70 },
    ]);
    return;
  }
  if (sub === 'list' || sub === 'ls') {
    const res = await client.json(`/api/security/assessments${q({ projectId: str(a, 'project') })}`);
    if (jsonMode()) return printJson(res);
    table(res.assessments.map((x: any) => ({ id: x.id, status: x.status, phase: x.phase ?? '', target: x.scope?.targetUrl ?? '', findings: x.findingCount ?? x.findings?.length ?? '', created: x.createdAt?.slice(0, 19).replace('T', ' ') ?? '' })), [
      { key: 'id', label: 'Assessment' }, { key: 'status', label: 'Status' }, { key: 'phase', label: 'Phase' }, { key: 'target', label: 'Target', max: 44 }, { key: 'findings', label: 'Findings' }, { key: 'created', label: 'Created' },
    ]);
    return;
  }
  if (sub === 'status' || sub === 'show') {
    const id = a.pos[2]; if (!id) throw new CliError('Usage: drylaunch security status <assessmentId>');
    const res = await client.json(`/api/security/assessments/${id}`);
    if (jsonMode()) return printJson(res);
    printAssessment(res.assessment); return;
  }
  if (sub === 'approve') {
    const id = a.pos[2]; if (!id) throw new CliError('Usage: drylaunch security approve <assessmentId> --approver "Name"');
    const res = await client.json('POST', `/api/security/assessments/${id}/approve`, { approver: str(a, 'approver') });
    if (bool(a, 'no-wait')) { if (jsonMode()) return printJson(res); p(`Approved ${id}; the assessment is continuing.`); return; }
    const data = await waitFor('Security assessment', async () => {
      const r = await client.json(`/api/security/assessments/${id}`);
      const s = r.assessment?.status ?? 'unknown';
      return { done: TERMINAL.has(s), status: s, message: r.assessment?.phase, data: r };
    });
    if (jsonMode()) return printJson(data);
    printAssessment(data.assessment);
    if (data.assessment?.status !== 'completed') process.exitCode = 1;
    return;
  }
  if (sub === 'stop') {
    const id = a.pos[2]; if (!id) throw new CliError('Usage: drylaunch security stop <assessmentId>');
    const res = await client.json('POST', `/api/security/assessments/${id}/stop`, {});
    if (jsonMode()) return printJson(res); p(`Stop requested for ${id}.`); return;
  }
  if (sub === 'scan' || sub === 'run') {
    const projectId = needProject(a);
    const targetUrl = str(a, 'url') ?? str(a, 'target');
    if (!targetUrl) throw new CliError('Usage: drylaunch security scan --url https://staging.example.com --domains staging.example.com [--techniques tls,headers,…] [--risk-approved] [--wait]');
    if (!bool(a, 'yes') && bool(a, 'risk-approved') && !str(a, 'authorized-by')) info('Note: --risk-approved records that a human pre-approved risky checks; the approval is still logged.');
    let testAccounts: any[] = [];
    const accountsFile = str(a, 'accounts');
    if (accountsFile) testAccounts = JSON.parse(await readInput(accountsFile));
    const scope: Record<string, unknown> = {
      targetUrl, authorizedDomains: list(a, 'domains').length ? list(a, 'domains') : [new URL(targetUrl).hostname],
      environment: str(a, 'env') ?? 'test', excludedPaths: list(a, 'exclude').length ? list(a, 'exclude') : undefined,
      allowedTechniques: list(a, 'techniques').length ? list(a, 'techniques') : undefined, testAccounts: testAccounts.length ? testAccounts : undefined,
      apiEndpoints: list(a, 'endpoints').length ? list(a, 'endpoints') : undefined,
      timeBudgetMinutes: str(a, 'time') ? Number(str(a, 'time')) : undefined, requestBudget: str(a, 'budget') ? Number(str(a, 'budget')) : undefined,
      authorized: true, authorizedBy: str(a, 'authorized-by') ?? undefined,
    };
    const res = await client.json('POST', '/api/security/assessments', { projectId, name: str(a, 'name'), riskApproved: bool(a, 'risk-approved'), scope });
    const id = res.assessment.id as string;
    if (bool(a, 'no-wait')) { if (jsonMode()) return printJson(res); p(`Started security assessment ${id}. Run \`drylaunch security status ${id}\` to follow it.`); return; }
    let approved = false;
    const data = await waitFor('Security assessment', async () => {
      const r = await client.json(`/api/security/assessments/${id}`);
      const x = r.assessment;
      if (x.phase === 'awaiting_approval' && !approved) {
        if (bool(a, 'yes') && str(a, 'approver')) {
          approved = true;
          await client.json('POST', `/api/security/assessments/${id}/approve`, { approver: str(a, 'approver') });
          return { done: false, status: x.status, message: 'approved — continuing with risky checks', data: r };
        }
        return { done: true, status: 'awaiting_approval', message: 'human approval required', data: r };
      }
      const s = x.status ?? 'unknown';
      return { done: TERMINAL.has(s), status: s, data: r };
    });
    const paused = data.assessment?.phase === 'awaiting_approval' && data.assessment?.status !== 'completed';
    if (jsonMode()) {
      // The exit code contract applies in --json mode too: 2 = paused for human approval, 1 = not completed.
      if (paused) process.exitCode = 2; else if (data.assessment?.status !== 'completed') process.exitCode = 1;
      return printJson(data);
    }
    printAssessment(data.assessment);
    if (paused) {
      p('');
      p(C.yellow('Risky checks were not run because human approval is required.'));
      p(`Review the scope and approve with: ${C.bold(`drylaunch security approve ${id} --approver "Your Name"`)}`);
      process.exitCode = 2;
    } else if (data.assessment?.status !== 'completed') process.exitCode = 1;
    return;
  }
  throw new CliError(`Unknown security subcommand: ${sub}. Try: scan, status, approve, stop, list, techniques.`);
}

// ---------------------------------------------------------------------------
// Community
// ---------------------------------------------------------------------------
async function cmdCommunity(a: Args): Promise<void> {
  const sub = a.pos[1] ?? 'help';
  if (sub === 'list' || sub === 'ls') {
    const res = await client.json(`/api/community/simulations${q({ projectId: str(a, 'project') })}`);
    if (jsonMode()) return printJson(res);
    table(res.simulations.map((s: any) => ({ id: s.id, status: s.status, mode: s.mode, people: s.populationSize, controllers: s.controllers?.length ?? s.controllers ?? 0, title: s.title ?? '', created: s.createdAt?.slice(0, 19).replace('T', ' ') ?? '' })), [
      { key: 'id', label: 'Simulation' }, { key: 'status', label: 'Status' }, { key: 'mode', label: 'Mode' }, { key: 'people', label: 'People' }, { key: 'controllers', label: 'Ctrl' }, { key: 'title', label: 'Title', max: 40 }, { key: 'created', label: 'Created' },
    ]);
    return;
  }
  if (sub === 'status' || sub === 'show') {
    const id = a.pos[2]; if (!id) throw new CliError('Usage: drylaunch community status <simulationId>');
    const res = await client.json(`/api/community/simulations/${id}`);
    if (jsonMode()) return printJson(res);
    printSimulation(res.simulation); return;
  }
  if (sub === 'report') {
    const id = a.pos[2]; if (!id) throw new CliError('Usage: drylaunch community report <simulationId> [--format md|json]');
    const format = str(a, 'format') ?? 'md';
    if (format === 'json') { const res = await client.json(`/api/community/simulations/${id}/report?format=json`); return printJson(res); }
    const md = await client.text(`/api/community/simulations/${id}/report/export?format=md`);
    process.stdout.write(md.endsWith('\n') ? md : md + '\n'); return;
  }
  if (sub === 'compare') {
    const ids = a.pos.slice(2).flatMap(s => s.split(',')).filter(Boolean);
    if (ids.length < 2) throw new CliError('Usage: drylaunch community compare <simId1> <simId2> [...up to 5]');
    const res = await client.json('POST', '/api/community/simulations/compare', { simulationIds: ids });
    if (jsonMode()) return printJson(res);
    p(C.bold('Simulation comparison'));
    for (const d of res.comparison.deltas ?? []) p(`  ${d.metric ?? d.key ?? 'metric'}: ${JSON.stringify(d.values ?? d)}`);
    if (res.comparison.verdict) p(String(res.comparison.verdict));
    if (res.report?.id) p(C.dim(`Report: ${client.url}/reports/${res.report.id}`));
    return;
  }
  if (sub === 'replay') {
    const id = a.pos[2]; if (!id) throw new CliError('Usage: drylaunch community replay <simulationId> [--seed N] [--wait]');
    const body: Record<string, unknown> = { seed: str(a, 'seed') ? Number(str(a, 'seed')) : undefined, title: str(a, 'title') };
    const res = await client.json('POST', `/api/community/simulations/${id}/replay`, body);
    return finishSimulation(res.simulation.id, a);
  }
  if (sub === 'simulate' || sub === 'run' || sub === 'sim') {
    const projectId = needProject(a);
    const body: Record<string, unknown> = {
      projectId, mode: str(a, 'mode') ?? 'product_launch', title: str(a, 'title'), interviewId: str(a, 'interview'),
      scenarioBrief: str(a, 'brief'), productName: str(a, 'product'), populationSize: str(a, 'population') ? Number(str(a, 'population')) : 100,
      seed: str(a, 'seed') ? Number(str(a, 'seed')) : undefined,
      scenarioFacts: list(a, 'facts'), launchChannels: list(a, 'channels').length ? list(a, 'channels') : undefined,
      features: list(a, 'features').length ? list(a, 'features') : undefined,
      useGhostUsers: bool(a, 'use-ghost') || Boolean(str(a, 'ghost-run')), ghostRunId: str(a, 'ghost-run'),
      ghostUrl: str(a, 'ghost-url'), ghostObjective: str(a, 'ghost-objective'),
      maxDurationMinutes: str(a, 'duration') ? Number(str(a, 'duration')) : undefined,
    };
    if (body.mode === 'scenario' && !body.scenarioBrief && !body.productName) throw new CliError('Scenario mode needs --brief "…" and/or --product "…".');
    const res = await client.json('POST', '/api/community/simulations', body);
    return finishSimulation(res.simulation.id, a);
  }
  throw new CliError(`Unknown community subcommand: ${sub}. Try: simulate, status, report, replay, compare, list.`);
}

function printSimulation(s: any): void {
  const ctrl = Array.isArray(s.controllers) ? s.controllers.length : (s.controllers ?? 0);
  p(C.bold(`Simulation ${s.id}`) + ` — ${s.status} · ${s.mode} · ${s.populationSize} people · ${ctrl} controller(s)`);
  if (s.title) p(s.title);
  if (s.summary) p(String(s.summary).replace(/\s+/g, ' ').trim());
  if (s.replayOf) p(C.dim(`Replay of ${s.replayOf}`));
  if (s.job?.error) p(C.red(`Job error: ${s.job.error}`));
  const m = s.metrics;
  if (m) {
    p('');
    // Engine metrics are already percentages (0–100), not 0–1 fractions.
    const pct = (v: number | undefined) => v === undefined ? '—' : `${Number(v).toFixed(1)}%`;
    p(`  ${C.dim('Awareness')} ${pct(m.awarenessRate)}   ${C.dim('Trial')} ${pct(m.trialRate)}   ${C.dim('Conversion')} ${pct(m.conversionRate)}   ${C.dim('Advocacy')} ${pct(m.advocacyRate)}   ${C.dim('Churn')} ${pct(m.churnRate)}`);
    p(`  ${C.dim('Aware')} ${m.awareCount ?? '—'}   ${C.dim('Converted')} ${m.converted ?? '—'}   ${C.dim('Churned')} ${m.churned ?? '—'}   ${C.dim('Advocates')} ${m.advocates ?? '—'}   ${C.dim('NPS-like')} ${m.npsLike ?? '—'}`);
  }
  p(C.dim(`\nSimulation: ${client.url}/community/simulations/${s.id}`));
}

async function finishSimulation(id: string, a: Args): Promise<void> {
  if (bool(a, 'no-wait')) {
    const r = await client.json(`/api/community/simulations/${id}`);
    if (jsonMode()) return printJson(r);
    p(`Started community simulation ${id}. Run \`drylaunch community status ${id}\` or \`drylaunch community report ${id}\` when it finishes.`); return;
  }
  const data = await waitFor('Community simulation', async () => {
    const r = await client.json(`/api/community/simulations/${id}`);
    const s = r.simulation?.status ?? 'unknown';
    const job = r.simulation?.job;
    return { done: TERMINAL.has(s), status: s, progress: job?.progress, message: job?.message ?? undefined, data: r };
  });
  if (jsonMode()) {
    if (data.simulation?.status !== 'completed') process.exitCode = 1;
    return printJson(data);
  }
  printSimulation(data.simulation);
  if (str(a, 'report') === 'md' || bool(a, 'md')) {
    p(''); p(await client.text(`/api/community/simulations/${id}/report/export?format=md`));
  } else if (data.simulation?.reportId) p(`Report: ${client.url}/reports/${data.simulation.reportId}`);
  if (data.simulation?.status !== 'completed') process.exitCode = 1;
}

// ---------------------------------------------------------------------------
// Findings + Reports
// ---------------------------------------------------------------------------
async function cmdFindings(a: Args): Promise<void> {
  const res = await client.json(`/api/findings${q({ projectId: str(a, 'project'), module: str(a, 'module'), severity: str(a, 'severity'), status: str(a, 'status'), confidence: str(a, 'confidence'), limit: str(a, 'limit') ? Number(str(a, 'limit')) : undefined })}`);
  if (jsonMode()) return printJson(res);
  if (!res.findings.length) { p(C.dim('No findings recorded.')); return; }
  table(res.findings.map((f: any) => ({ id: f.id, severity: f.severity, module: f.module, status: f.status, confidence: f.confidence, title: f.title, location: f.filePath ?? f.endpoint ?? '' })), [
    { key: 'id', label: 'ID' }, { key: 'severity', label: 'Severity' }, { key: 'module', label: 'Module' }, { key: 'status', label: 'Status' }, { key: 'confidence', label: 'Confidence' }, { key: 'title', label: 'Title', max: 54 }, { key: 'location', label: 'Location', max: 30 },
  ]);
  const groups: any[] = Array.isArray(res.counts) ? res.counts : [];
  const open = groups.filter(c => c.status !== 'closed' && c.status !== 'resolved').reduce((a, c) => a + (c.n ?? 0), 0);
  p(C.dim(`\n${res.findings.length} finding(s) shown · ${open} open in total`));
}

async function cmdReports(a: Args): Promise<void> {
  const projectId = str(a, 'project');
  if (a.pos[1] === 'unified') {
    const res = await client.json('POST', '/api/reports/unified', { projectId: needProject(a), title: str(a, 'title') });
    if (jsonMode()) return printJson(res);
    p(`Unified report generated: ${C.bold(res.report.title)} (${res.report.id})`);
    p(C.dim(`${client.url}/reports/${res.report.id}`)); return;
  }
  const res = await client.json(`/api/reports${q({ projectId, module: str(a, 'module'), type: str(a, 'type') })}`);
  if (jsonMode()) return printJson(res);
  table(res.reports.map((r: any) => ({ id: r.id, module: r.module, type: r.type, title: r.title, created: r.createdAt?.slice(0, 19).replace('T', ' ') ?? '' })), [
    { key: 'id', label: 'Report' }, { key: 'module', label: 'Module' }, { key: 'type', label: 'Type' }, { key: 'title', label: 'Title', max: 60 }, { key: 'created', label: 'Created' },
  ]);
}

async function cmdReport(a: Args): Promise<void> {
  const id = a.pos[1]; if (!id) throw new CliError('Usage: drylaunch report <reportId> [--format md|json|html]');
  const format = str(a, 'format') ?? 'md';
  const text = await client.text(`/api/reports/${id}/export?format=${encodeURIComponent(format)}`);
  process.stdout.write(text.endsWith('\n') ? text : text + '\n');
}

// ---------------------------------------------------------------------------
// Running DryLaunch + agent skill
// ---------------------------------------------------------------------------
function repoRootDir(): string | null {
  const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  for (const candidate of [process.env.DRYLAUNCH_HOME, here]) {
    if (candidate && fs.existsSync(path.join(candidate, 'apps', 'server', 'src', 'index.ts'))) return candidate;
  }
  return null;
}

function lanAddress(): string | null {
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    for (const e of entries ?? []) {
      if (e.family === 'IPv4' && !e.internal && !e.address.startsWith('169.254.')) return e.address;
    }
  }
  return null;
}

async function serverHealthy(url: string): Promise<boolean> {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch { return false; }
}

function openBrowser(url: string): void {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch { /* ignore: user still gets the clickable URL */ }
}

function localPort(a: Args): string {
  return str(a, 'port') || process.env.PORT || '8787';
}

function localUrl(a: Args): string {
  const explicit = str(a, 'server') || process.env.DRYLAUNCH_URL;
  return (explicit || `http://localhost:${localPort(a)}`).replace(/\/+$/, '');
}

async function cmdUp(a: Args): Promise<void> {
  const port = localPort(a);
  const url = localUrl(a);
  const open = bool(a, 'open');
  if (await serverHealthy(url)) {
    const lan = lanAddress();
    const lanUrl = lan ? `http://${lan}:${port}` : null;
    if (jsonMode()) return printJson({ running: true, url, lanUrl });
    p(`DryLaunch is already running at ${C.bold(url)}`);
    if (lanUrl && lanUrl !== url) p(`  Network: ${lanUrl}`);
    if (open) openBrowser(url);
    return;
  }
  const root = repoRootDir();
  if (!root) throw new CliError('Cannot find the DryLaunch checkout. Run this from a clone, or set DRYLAUNCH_HOME to the repo root.');
  const webIndex = path.join(root, 'apps', 'web', 'dist', 'index.html');
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const quiet = jsonMode();
  if (!fs.existsSync(webIndex)) {
    if (!quiet) p(C.dim('Building the web dashboard (first run)…'));
    const built = spawnSync(npmCmd, ['run', 'build', '-w', '@drylaunch/web'], { cwd: root, stdio: quiet ? 'ignore' : 'inherit', env: process.env });
    if (built.status !== 0) throw new CliError('Web dashboard build failed. Run "npm run build -w @drylaunch/web" and try again.');
  }
  const child = spawn(npmCmd, ['start', '-w', '@drylaunch/server'], {
    cwd: root,
    stdio: quiet ? ['ignore', 'ignore', 'inherit'] : 'inherit',
    env: { ...process.env, PORT: String(port) },
  });
  let exited = false; let exitCode: number | null = null;
  child.on('exit', (code) => { exited = true; exitCode = code; });
  let healthy = false;
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline && !exited) {
    if (await serverHealthy(url)) { healthy = true; break; }
    await new Promise(resolve => setTimeout(resolve, 350));
  }
  if (exited) throw new CliError(`DryLaunch server exited before it became ready (code ${exitCode ?? 'unknown'}).`);
  if (!healthy) {
    try { child.kill('SIGTERM'); } catch { /* ignore */ }
    throw new CliError(`DryLaunch did not become ready at ${url} within 45 seconds.`);
  }
  const lan = lanAddress();
  const lanUrl = lan ? `http://${lan}:${port}` : null;
  if (jsonMode()) {
    p(JSON.stringify({ running: true, url, lanUrl }));
  } else {
    p('');
    p(C.bold('DryLaunch is ready'));
    p(`  Website: ${C.bold(url)}`);
    if (lanUrl && lanUrl !== url) p(`  Network: ${lanUrl}`);
    p(`  Skill:   ${url}/skill.md  (run ${C.bold('drylaunch skill')})`);
    p(C.dim('Keep this running. Press Ctrl+C to stop.'));
  }
  if (open) openBrowser(url);
  await new Promise<void>((resolve) => {
    const stop = () => { try { child.kill('SIGINT'); } catch { /* ignore */ } };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    child.on('exit', () => {
      process.removeListener('SIGINT', stop);
      process.removeListener('SIGTERM', stop);
      resolve();
    });
  });
  if (exitCode && exitCode !== 0 && exitCode !== 130) process.exitCode = exitCode;
}

async function cmdOpen(a: Args): Promise<void> {
  const cfg = loadConfig();
  const port = localPort(a);
  const url = (str(a, 'server') || process.env.DRYLAUNCH_URL || cfg.url || `http://localhost:${port}`).replace(/\/+$/, '');
  if (!(await serverHealthy(url))) throw new CliError(`DryLaunch is not running at ${url}. Start it with drylaunch up.`);
  openBrowser(url);
  if (jsonMode()) return printJson({ url });
  p(`Opened ${url}`);
}

async function cmdSkill(a: Args): Promise<void> {
  const root = repoRootDir();
  const localPath = root ? path.join(root, 'skill.md') : '';
  let filePath = localPath;
  let content = localPath && fs.existsSync(localPath) ? fs.readFileSync(localPath, 'utf8') : '';
  if (!content) {
    const url = localUrl(a);
    let res: Response;
    try { res = await fetch(`${url}/skill.md`); } catch (e: any) { throw new CliError(`Cannot reach DryLaunch at ${url}: ${e?.cause?.code ?? e?.message ?? e}`); }
    if (!res.ok) throw new CliError(`No skill.md found locally and ${url}/skill.md returned ${res.status}. Run from the DryLaunch repo or start the server with drylaunch up.`);
    content = await res.text();
    filePath = `${url}/skill.md`;
  }
  if (bool(a, 'path')) { p(filePath); return; }
  if (jsonMode()) return printJson({ path: filePath, content });
  process.stdout.write(content.endsWith('\n') ? content : content + '\n');
}
async function cmdStatus(): Promise<void> {
  const [health, status] = await Promise.all([client.json('/api/health'), client.json('/api/system/status')]);
  if (jsonMode()) return printJson({ health, status });
  p(`${C.bold('DryLaunch')} v${health.version ?? status.version} · ${client.url}`);
  p(`  Setup required: ${status.needsSetup ? C.yellow('yes') : 'no'} · users ${status.users} · projects ${status.projects}`);
  p(`  Queue: ${status.queue?.running ?? 0} running, ${status.queue?.queued ?? 0} queued`);
  p(`  AI routes configured: ${status.ai?.configuredTasks?.length ?? 0}/${status.ai?.tasks?.length ?? 0} · providers ${status.ai?.providers ?? 0}`);
  const g = status.modules?.ghost ?? {};
  p(`  Ghost browsers: ${g.relayOnline ?? 0} Chrome relay(s) online · Playwright ${g.playwrightInstalled ? 'installed' : 'not installed'}`);
}

function usage(): void {
  p(`${C.bold('DryLaunch CLI')} v${VERSION} — review, browser-test, security-test and simulate your product before launch.

${C.bold('AUTH & CONTEXT')}
  drylaunch login --email you@example.com --password '…' [--url URL]
  drylaunch login --token dl_… [--url URL]          store an existing API token
  drylaunch whoami
  drylaunch status
  drylaunch projects list | create <name> [--url https://…] | use <id-or-name> | current
  Global flags: --server URL  --token TOKEN  --project ID  --json  --no-color   (env: DRYLAUNCH_URL, DRYLAUNCH_TOKEN)
  (ghost/security use --url for the TARGET url; --server selects the DryLaunch server.)

${C.bold('REVIEW')}  (deterministic without AI; AI-assisted when a review route is configured)
  drylaunch review list [--project ID]
  drylaunch review --diff <file|->                       review a unified diff
  drylaunch review --file src/a.ts --file src/b.ts       review files
  drylaunch review --pr 42 --connection cnn_…            review a GitHub PR
  drylaunch describe --diff change.patch                 PR-style description
  drylaunch improve --diff change.patch                  concrete improvement suggestions
  drylaunch ask --diff change.patch --question "…"       ask about the change
  drylaunch review status <runId> | post <runId>

${C.bold('GHOST USERS')}  (zero-download via the DryLaunch Relay Chrome extension, or Playwright)
  drylaunch ghost personas
  drylaunch ghost run --url https://staging.example.com --objective "Sign up and create a project" \\
      [--browser auto|extension|playwright] [--relay ses_…] [--persona per_…] [--mode auto|ai|heuristic]
  drylaunch ghost list [--project ID] | status <runId> | cancel <runId>
  Pair a relay in the UI: Settings → Browser Relay (or Ghost Users → Browser Relay).

${C.bold('SECURITY')}  (only test systems you are explicitly authorized to test)
  drylaunch security techniques
  drylaunch security scan --project ID --url https://staging.example.com \\
      [--domains staging.example.com] [--techniques tls,headers,exposure] \\
      [--accounts accounts.json] [--env test|staging|production] \\
      [--exclude /logout] [--time 10] [--budget 80] [--risk-approved] [--wait]
  drylaunch security status <id> | approve <id> --approver "Name" | stop <id> | list
  Risky techniques require human approval: the scan stops at phase awaiting_approval (exit code 2)
  unless you approve it (use --yes --approver "Name" only when you are the approver).

${C.bold('COMMUNITY')}  (10–1,000 simulated people, at most 5 controllers, 30-minute hard limit)
  drylaunch community simulate --project ID [--population 250] [--title "…"] [--seed 42] \\
      [--mode product_launch|scenario] [--product "Acme App"] [--brief "…"] [--facts "fact 1|fact 2"] \\
      [--channels linkedin,x] [--features sso,audit-log] [--interview int_…] [--duration 30] [--md]
  drylaunch community status <simId> | report <simId> [--format md|json] | compare <id1> <id2> …
  drylaunch community replay <simId> [--seed N] | list

${C.bold('INSIGHTS')}
  drylaunch findings [--project ID] [--module review|ghost|security|community] [--severity high] [--status open]
  drylaunch reports [--project ID] [--module M] [--type T] | unified --project ID
  drylaunch report <reportId> [--format md|json|html]

${C.bold('RUNNING & AI AGENTS')}
  drylaunch up [--port 8787] [--open]       start server + website; prints clickable local/network URLs
  drylaunch open                            open the website in your browser (server must be running)
  drylaunch skill [--path]                  print the agent skill file (skill.md) that teaches AI agents to use this CLI

Exit codes: 0 success · 1 error or failed run · 2 security scan paused for human approval.`);
}

async function main(): Promise<void> {
  ARGS = parseArgs(process.argv.slice(2));
  if (bool(ARGS, 'version')) { p(VERSION); return; }
  const cmd = ARGS.pos[0];
  if (!cmd || cmd === 'help' || bool(ARGS, 'help')) { usage(); return; }
  client = new Client(ARGS);
  if (cmd === 'login') return cmdLogin(ARGS);
  if (cmd === 'projects' || cmd === 'project') return cmdProjects(ARGS);
  if (cmd === 'up') return cmdUp(ARGS);
  if (cmd === 'open') return cmdOpen(ARGS);
  if (cmd === 'skill') return cmdSkill(ARGS);
  // Commands below need a token; fail fast with a clear message.
  if (!client.token) throw new CliError('Not signed in. Run `drylaunch login --email … --password …` or pass --token / set DRYLAUNCH_TOKEN.');
  switch (cmd) {
    case 'whoami': return cmdWhoami(ARGS);
    case 'status': return cmdStatus();
    case 'review': return cmdReview(ARGS);
    case 'describe': case 'improve': case 'ask': {
      // Allow `drylaunch ask --diff … --question …` shorthand for the review commands.
      ARGS.pos = ['review', cmd, ...ARGS.pos.slice(1)];
      if (!str(ARGS, 'command')) ARGS.flags.command = cmd;
      return cmdReview(ARGS);
    }
    case 'ghost': return cmdGhost(ARGS);
    case 'security': return cmdSecurity(ARGS);
    case 'community': return cmdCommunity(ARGS);
    case 'findings': return cmdFindings(ARGS);
    case 'reports': return cmdReports(ARGS);
    case 'report': return cmdReport(ARGS);
    default: throw new CliError(`Unknown command: ${cmd}. Run \`drylaunch help\` for usage.`);
  }
}

main().catch((e: any) => {
  if (e instanceof ApiError) {
    process.stderr.write(`Error: ${e.message}${e.code ? ` (${e.code})` : ''} [HTTP ${e.status}]\n`);
    if (e.details) process.stderr.write(JSON.stringify(e.details, null, 2) + '\n');
  } else if (e instanceof CliError) process.stderr.write(`Error: ${e.message}\n`);
  else process.stderr.write(`Error: ${e?.message ?? e}\n`);
  process.exit(e instanceof CliError ? e.exitCode : 1);
});
