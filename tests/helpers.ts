// Shared helpers for DryLaunch tests. The integration suite boots the real Fastify app in-process
// on an ephemeral port with an isolated temp data directory, so it exercises the same code path
// as production (`npm start`) without touching the developer's data.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface TestServer {
  base: string;
  dataDir: string;
  close(): Promise<void>;
}

export async function startTestServer(): Promise<TestServer> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'drylaunch-test-'));
  process.env.DRYLAUNCH_DATA_DIR = dataDir;
  process.env.DRYLAUNCH_ROLE = 'all';
  process.env.DRYLAUNCH_LOG = '0';
  process.env.DRYLAUNCH_SECRET = 'test-secret-for-drylaunch-suite';
  process.env.DRYLAUNCH_CONCURRENCY = '2';
  const { buildApp } = await import('../apps/server/src/app.ts');
  const { recoverJobs, shutdownJobs } = await import('../apps/server/src/jobs.ts');
  const app = await buildApp({ logger: false });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('Could not determine test server port');
  recoverJobs();
  return {
    base: `http://127.0.0.1:${address.port}`,
    dataDir,
    async close() {
      shutdownJobs();
      await app.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

export interface ApiResponse<T = any> {
  status: number;
  data: T;
  text: string;
  headers: Headers;
}

export interface TestClient {
  base: string;
  cookie: string;
  raw(method: string, apiPath: string, body?: unknown, opts?: { cookie?: boolean; bearer?: string; headers?: Record<string, string>; rawBody?: string; contentType?: string; form?: FormData }): Promise<ApiResponse>;
  get(apiPath: string, opts?: { cookie?: boolean; bearer?: string }): Promise<ApiResponse>;
  post(apiPath: string, body?: unknown, opts?: { cookie?: boolean; bearer?: string; contentType?: string; rawBody?: string; form?: FormData }): Promise<ApiResponse>;
  patch(apiPath: string, body?: unknown, opts?: { cookie?: boolean; bearer?: string }): Promise<ApiResponse>;
  put(apiPath: string, body?: unknown, opts?: { cookie?: boolean; bearer?: string }): Promise<ApiResponse>;
  del(apiPath: string, opts?: { cookie?: boolean; bearer?: string }): Promise<ApiResponse>;
}

export function createClient(base: string): TestClient {
  const client: TestClient = {
    base,
    cookie: '',
    async raw(method, apiPath, body, opts = {}) {
      const headers: Record<string, string> = { ...(opts.headers ?? {}) };
      const useCookie = opts.cookie !== false;
      if (client.cookie && useCookie) headers.cookie = client.cookie;
      if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
      let payload: BodyInit | undefined;
      if (opts.form) payload = opts.form;
      else if (opts.rawBody !== undefined) { headers['content-type'] = opts.contentType ?? 'application/json'; payload = opts.rawBody; }
      else if (body !== undefined) { headers['content-type'] = opts.contentType ?? 'application/json'; payload = JSON.stringify(body); }
      const res = await fetch(base + apiPath, { method, headers, body: payload });
      const setCookie = res.headers.get('set-cookie');
      if (setCookie && useCookie) client.cookie = setCookie.split(';')[0] ?? '';
      const text = await res.text();
      let data: any = text;
      try { data = text ? JSON.parse(text) : {}; } catch { /* non-JSON (HTML/Markdown) */ }
      return { status: res.status, data, text, headers: res.headers };
    },
    get(apiPath, opts = {}) { return client.raw('GET', apiPath, undefined, opts); },
    post(apiPath, body, opts = {}) { return client.raw('POST', apiPath, body ?? {}, opts); },
    patch(apiPath, body, opts = {}) { return client.raw('PATCH', apiPath, body ?? {}, opts); },
    put(apiPath, body, opts = {}) { return client.raw('PUT', apiPath, body ?? {}, opts); },
    del(apiPath, opts = {}) { return client.raw('DELETE', apiPath, undefined, opts); },
  };
  return client;
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function waitFor<T>(fn: () => Promise<T>, done: (value: T) => boolean, opts: { timeoutMs?: number; intervalMs?: number; label?: string } = {}): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? 60000;
  const intervalMs = opts.intervalMs ?? 120;
  const started = Date.now();
  let last: T | undefined;
  for (;;) {
    last = await fn();
    if (done(last)) return last;
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${opts.label ?? 'condition'}: ${JSON.stringify(last).slice(0, 600)}`);
    await sleep(intervalMs);
  }
}

export const TERMINAL_JOB_STATUSES = ['completed', 'failed', 'cancelled', 'timed_out', 'interrupted'];

export async function waitForJob(client: TestClient, jobId: string, timeoutMs = 60000): Promise<any> {
  const res = await waitFor(() => client.get(`/api/jobs/${jobId}`), (r) => TERMINAL_JOB_STATUSES.includes(r.data?.job?.status), { timeoutMs, label: `job ${jobId}` });
  return res.data.job;
}

export async function waitForRun(client: TestClient, runId: string, timeoutMs = 60000): Promise<any> {
  const res = await waitFor(() => client.get(`/api/ghost/runs/${runId}`), (r) => ['completed', 'failed', 'cancelled', 'timed_out', 'interrupted'].includes(r.data?.run?.status) && (!r.data?.job || TERMINAL_JOB_STATUSES.includes(r.data.job.status)), { timeoutMs, label: `ghost run ${runId}` });
  return res.data;
}
