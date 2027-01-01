// Production smoke test (`npm run test:e2e`): boots the server as a real separate process serving the
// built web app, then drives the built CLI binary against it. Requires `npm run build` first.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webDist = path.join(root, 'apps/web/dist/index.html');
const cliDist = path.join(root, 'apps/cli/dist/index.js');
if (!fs.existsSync(webDist)) throw new Error('apps/web/dist is missing — run `npm run build` first.');
if (!fs.existsSync(cliDist)) throw new Error('apps/cli/dist is missing — run `npm run build` first.');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drylaunch-smoke-'));
const dataDir = path.join(tmp, 'data');
const configFile = path.join(tmp, 'cli-config.json');

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const port = (s.address() as net.AddressInfo).port; s.close(() => resolve(port)); });
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForHttp(url: string, timeoutMs = 20000): Promise<Response> {
  const started = Date.now();
  for (;;) {
    try { const res = await fetch(url); if (res.ok) return res; } catch { /* not up yet */ }
    if (Date.now() - started > timeoutMs) throw new Error(`Server did not become ready at ${url}`);
    await sleep(200);
  }
}

function runCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliDist, ...args], { cwd: root, env: { ...process.env, DRYLAUNCH_CONFIG: configFile, NO_COLOR: '1' } });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const server: ChildProcess = spawn(process.execPath, ['--import', 'tsx', path.join(root, 'apps/server/src/index.ts')], {
  cwd: root,
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DRYLAUNCH_DATA_DIR: dataDir, DRYLAUNCH_LOG: '0', DRYLAUNCH_SECRET: 'smoke-secret', DRYLAUNCH_CONCURRENCY: '2' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout?.on('data', (d) => { serverLog += d; });
server.stderr?.on('data', (d) => { serverLog += d; });

let failed = false;
try {
  const health = await (await waitForHttp(`${base}/api/health`)).json() as any;
  assert.equal(health.ok, true);

  // The built SPA shell and its assets load without a session; every /api/* route still requires auth.
  const shell = await fetch(`${base}/`);
  assert.equal(shell.status, 200);
  assert.match(shell.headers.get('content-type') ?? '', /text\/html/);
  const html = await shell.text();
  assert.match(html, /<div id="root">/);
  assert.match(html, /<title>DryLaunch<\/title>/);
  const asset = html.match(/\/assets\/[^"']+\.js/)?.[0];
  assert.ok(asset, 'hashed JS asset is referenced by the built HTML');
  assert.equal((await fetch(`${base}${asset}`)).status, 200);
  // SPA deep links fall back to index.html
  const deep = await fetch(`${base}/findings`);
  assert.equal(deep.status, 200);
  assert.match(await deep.text(), /<div id="root">/);
  const anon = await fetch(`${base}/api/findings`);
  assert.equal(anon.status, 401);
  assert.equal((await anon.json() as any).error?.code, 'unauthorized');

  const setup = await fetch(`${base}/api/auth/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'smoke@example.com', name: 'Smoke Owner', password: 'SmokePassw0rd!' }) });
  assert.equal(setup.status, 200);

  // Built CLI binary (not tsx) against the running server
  let r = await runCli(['login', '--server', base, '--email', 'smoke@example.com', '--password', 'SmokePassw0rd!']);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /Signed in to/);
  r = await runCli(['status', '--json']);
  assert.equal(r.code, 0, r.stderr);
  const status = JSON.parse(r.stdout);
  assert.equal(status.health.ok, true);
  assert.equal(status.status.projects, 0);
  r = await runCli(['projects', 'create', 'Smoke Project', '--json']);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  const project = JSON.parse(r.stdout).project;

  // Exercise a review through the CLI and fetch the persisted report through the HTTP API.
  const patchFile = path.join(tmp, 'smoke.patch');
  fs.writeFileSync(patchFile, 'diff --git a/src/x.ts b/src/x.ts\n--- a/src/x.ts\n+++ b/src/x.ts\n@@ -1 +1,2 @@\n export const a = 1;\n+const API_KEY = "sk-live-hardcoded-secret-1234567890";\n');
  r = await runCli(['review', '--diff', patchFile, '--json']);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  const review = JSON.parse(r.stdout);
  assert.equal(review.run.status, 'completed');
  assert.ok(review.run.findings.length >= 1);

  const cookie = (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'smoke@example.com', password: 'SmokePassw0rd!' }) })).headers.get('set-cookie')!.split(';')[0]!;
  const report = await fetch(`${base}/api/reports?projectId=${project.id}`, { headers: { cookie } });
  const reports = await report.json() as any;
  assert.ok(reports.reports.length >= 1 && reports.reports.some((x: any) => x.type === 'review'));
  console.log(`SMOKE PASS — built web app served at ${base}, built CLI ${'review'} run ${review.run.id} with ${review.run.findings.length} finding(s), report ${reports.reports[0].id} persisted.`);
} catch (e) {
  failed = true;
  console.error('SMOKE FAIL:', e);
  if (serverLog) console.error('--- server log ---\n' + serverLog.slice(-3000));
  throw e;
} finally {
  server.kill('SIGTERM');
  await sleep(200);
  if (!server.killed) server.kill('SIGKILL');
  fs.rmSync(tmp, { recursive: true, force: true });
  if (!failed) process.exit(0);
}
