// Split-process test: the API runs with DRYLAUNCH_ROLE=api (no job runner) and a separate
// worker process (`apps/server/src/worker.ts`) drains the shared SQLite job queue.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const port = (s.address() as net.AddressInfo).port; s.close(() => resolve(port)); });
  });
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function waitFor<T>(fn: () => Promise<T>, done: (v: T) => boolean, label: string, timeoutMs = 30000): Promise<T> {
  const started = Date.now(); let last: T | undefined;
  for (;;) {
    last = await fn();
    if (done(last)) return last;
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(last).slice(0, 400)}`);
    await sleep(150);
  }
}

function stopChild(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null || child.killed) return Promise.resolve();
  return new Promise(resolve => {
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
    const t = setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); resolve(); }, 3000);
    t.unref();
  });
}

test('worker process: API with DRYLAUNCH_ROLE=api queues jobs and a separate worker completes them', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drylaunch-worker-test-'));
  const dataDir = path.join(tmp, 'data');
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env, PORT: String(port), HOST: '127.0.0.1', DRYLAUNCH_DATA_DIR: dataDir,
    DRYLAUNCH_LOG: '0', DRYLAUNCH_SECRET: 'worker-test-secret', DRYLAUNCH_CONCURRENCY: '2',
    DRYLAUNCH_WORKER_POLL_MS: '150',
  };
  let api: ChildProcess | undefined;
  let worker: ChildProcess | undefined;
  let apiLog = ''; let workerLog = '';
  try {
    api = spawn(process.execPath, ['--import', 'tsx', path.join(root, 'apps/server/src/index.ts')], {
      cwd: root, env: { ...env, DRYLAUNCH_ROLE: 'api' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    api.stdout?.on('data', d => { apiLog += d; });
    api.stderr?.on('data', d => { apiLog += d; });
    await waitFor(async () => {
      try { return (await fetch(`${base}/api/health`)).status; } catch { return 0; }
    }, s => s === 200, 'API health');

    const setup = await fetch(`${base}/api/auth/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'worker@example.com', name: 'Worker Owner', password: 'WorkerPassw0rd!23' }) });
    assert.equal(setup.status, 200, apiLog);
    const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'worker@example.com', password: 'WorkerPassw0rd!23' }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const h = { 'content-type': 'application/json', cookie };
    const proj = await (await fetch(`${base}/api/projects`, { method: 'POST', headers: h, body: JSON.stringify({ name: 'Worker Project', appUrl: 'https://example.com/' }) })).json() as any;
    const projectId = proj.project.id;
    assert.ok(projectId);

    const diff = 'diff --git a/src/x.ts b/src/x.ts\n--- a/src/x.ts\n+++ b/src/x.ts\n@@ -1 +1,2 @@\n export const a = 1;\n+const API_KEY = "sk-live-hardcoded-secret-1234567890";\n';
    const createdRes = await fetch(`${base}/api/review/commands`, {
      method: 'POST', headers: h,
      body: JSON.stringify({ projectId, command: 'review', source: { kind: 'local', diff } }),
    });
    assert.equal(createdRes.status, 201);
    const created = await createdRes.json() as any;
    const runId = created.run.id;

    // Without a worker, the job stays queued in the shared database.
    await sleep(1200);
    const queued = await (await fetch(`${base}/api/review/runs/${runId}`, { headers: { cookie } })).json() as any;
    assert.equal(queued.run.status, 'queued', 'API role must not execute jobs itself');
    assert.equal(queued.run.job.status, 'queued');

    // Starting the separate worker drains the queue.
    worker = spawn(process.execPath, ['--import', 'tsx', path.join(root, 'apps/server/src/worker.ts')], {
      cwd: root, env: { ...env, DRYLAUNCH_ROLE: 'worker' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    worker.stdout?.on('data', d => { workerLog += d; });
    worker.stderr?.on('data', d => { workerLog += d; });

    const finished = await waitFor(async () => {
      return await (await fetch(`${base}/api/review/runs/${runId}`, { headers: { cookie } })).json() as any;
    }, r => ['completed', 'failed', 'cancelled', 'timed_out', 'interrupted'].includes(r?.run?.status), 'worker review run', 30000);
    assert.equal(finished.run.status, 'completed', workerLog + apiLog);
    assert.ok(finished.run.findings.length >= 1, 'review findings were persisted by the worker');

    // Persisted report is readable through the API process after the worker writes it.
    const reports = await (await fetch(`${base}/api/reports?projectId=${projectId}`, { headers: { cookie } })).json() as any;
    assert.ok(reports.reports.some((r: any) => r.type === 'review'), 'worker persisted the review report');

    await sleep(400);
    assert.equal(worker.exitCode, null, 'worker stays alive while polling');
  } finally {
    await Promise.all([stopChild(worker), stopChild(api)]);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});