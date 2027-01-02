import { EventEmitter } from 'node:events';
import { all, get, insert, run } from './db.ts';
import { config } from './config.ts';
import { id, now, redact, redactObject } from './util.ts';
import type { JobDTO, JobStatus, ModuleId } from '@drylaunch/shared';

export interface JobContext {
  jobId: string; projectId: string | null; payload: any; signal: AbortSignal;
  update(progress: number, message?: string): void;
  log(message: string, level?: 'debug' | 'info' | 'warn' | 'error', data?: unknown): void;
  event(type: string, message: string, data?: unknown): void;
  isCancelled(): boolean;
}
type Handler = (ctx: JobContext) => Promise<unknown>;

const handlers = new Map<string, Handler>();
const controllers = new Map<string, AbortController>();
const timeouts = new Map<string, NodeJS.Timeout>();
const aborters = new Map<string, () => void>();
const emitter = new EventEmitter();
emitter.setMaxListeners(100);
let active = 0;
let polling = false;
let shuttingDown = false;
// DRYLAUNCH_ROLE=api runs the HTTP server without executing jobs; a separate worker process
// (`npm run worker`) or the default single process (`all`) drains the shared queue.
let runnerEnabled = process.env.DRYLAUNCH_ROLE !== 'api';
let pollTimer: NodeJS.Timeout | null = null;

export function jobEvents() { return emitter; }

export function registerHandler(type: string, handler: Handler) { handlers.set(type, handler); }

export function jobRowToDTO(r: any): JobDTO {
  return {
    id: r.id, projectId: r.project_id, module: r.module, type: r.type, status: r.status, progress: r.progress,
    message: r.message, result: r.result_json ? JSON.parse(r.result_json) : null, error: r.error,
    createdAt: r.created_at, startedAt: r.started_at, finishedAt: r.finished_at,
    cancelRequested: Boolean(r.cancel_requested), meta: r.payload_json ? JSON.parse(r.payload_json) : {},
  };
}

export function appendEvent(jobId: string, level: string, type: string, message: string, data?: unknown): void {
  try {
    const seq = (get<{ m: number | null }>('SELECT MAX(seq) as m FROM job_events WHERE job_id=?', jobId)?.m ?? 0) + 1;
    run('INSERT INTO job_events (job_id, seq, level, type, message, data_json, created_at) VALUES (?,?,?,?,?,?,?)',
      jobId, seq, level, type, redact(message).slice(0, 2000), data === undefined ? null : JSON.stringify(redactObject(data)), now());
    emitter.emit(`job:${jobId}`, { seq, level, type, message, data, createdAt: now() });
  } catch { /* logging must not break jobs */ }
}

export function enqueueJob(input: { projectId?: string | null; module: ModuleId; type: string; payload?: unknown; timeoutMs?: number; maxAttempts?: number; }): JobDTO {
  const jobId = id('job');
  const t = now();
  insert('jobs', {
    id: jobId, project_id: input.projectId ?? null, module: input.module, type: input.type, status: 'queued', progress: 0,
    message: 'Queued', payload_json: JSON.stringify(input.payload ?? {}), created_at: t,
    timeout_ms: input.timeoutMs ?? 600000, max_attempts: input.maxAttempts ?? 1,
  });
  appendEvent(jobId, 'info', 'queued', `Job queued: ${input.type}`);
  if (runnerEnabled) queueMicrotask(() => schedule());
  return jobRowToDTO(get('SELECT * FROM jobs WHERE id=?', jobId));
}

function finish(jobId: string, status: JobStatus, opts: { result?: unknown; error?: string } = {}) {
  const t = now();
  run('UPDATE jobs SET status=?, finished_at=?, progress=?, message=?, result_json=COALESCE(?, result_json), error=? WHERE id=?',
    status, t, status === 'completed' ? 100 : (get<any>('SELECT progress FROM jobs WHERE id=?', jobId)?.progress ?? 0),
    status === 'completed' ? 'Completed' : status === 'cancelled' ? 'Cancelled' : status === 'timed_out' ? 'Timed out' : status === 'failed' ? 'Failed' : 'Interrupted',
    opts.result !== undefined ? JSON.stringify(redactObject(opts.result)) : null, opts.error ? redact(opts.error).slice(0, 2000) : null, jobId);
  controllers.delete(jobId); aborters.delete(jobId);
  const tm = timeouts.get(jobId); if (tm) clearTimeout(tm); timeouts.delete(jobId);
  appendEvent(jobId, status === 'completed' ? 'info' : 'error', 'finished', `Job ${status}${opts.error ? `: ${opts.error}` : ''}`, { status });
  emitter.emit(`job:${jobId}`, { terminal: true, status });
}

export function cancelJob(jobId: string): boolean {
  const row = get<any>('SELECT * FROM jobs WHERE id=?', jobId);
  if (!row) return false;
  if (!['queued', 'running'].includes(row.status)) return false;
  run('UPDATE jobs SET cancel_requested=1 WHERE id=?', jobId);
  appendEvent(jobId, 'warn', 'cancel_requested', 'Cancellation requested');
  controllers.get(jobId)?.abort(new Error('Cancelled by user'));
  aborters.get(jobId)?.();
  if (row.status === 'queued') finish(jobId, 'cancelled');
  return true;
}

async function execute(jobId: string): Promise<void> {
  const job = get<any>('SELECT * FROM jobs WHERE id=?', jobId);
  if (!job || job.status !== 'queued') return;
  if (shuttingDown) return;
  const handler = handlers.get(job.type);
  if (!handler) {
    run('UPDATE jobs SET status=?, started_at=?, finished_at=?, error=?, message=? WHERE id=?', 'failed', now(), now(), `No handler registered for job type ${job.type}`, 'Failed', jobId);
    appendEvent(jobId, 'error', 'finished', `No handler registered for job type ${job.type}`);
    setImmediate(schedule);
    return;
  }

  active++;
  const ctrl = new AbortController();
  controllers.set(jobId, ctrl);
  let timedOut = false;
  run('UPDATE jobs SET status=?, started_at=?, attempts=attempts+1, message=? WHERE id=?', 'running', now(), 'Starting', jobId);
  appendEvent(jobId, 'info', 'started', 'Job started');

  let abortReject!: (e: Error) => void;
  const abortPromise = new Promise<never>((_, reject) => { abortReject = reject; });
  aborters.set(jobId, () => abortReject(new Error('Aborted')));
  ctrl.signal.addEventListener('abort', () => abortReject(ctrl.signal.reason ?? new Error('Aborted')), { once: true });

  const timeout = Math.max(1000, job.timeout_ms || 600000);
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(new Error('Job timed out')); abortReject(new Error('Job timed out')); }, timeout);
  timeouts.set(jobId, timer);

  const payload = JSON.parse(job.payload_json || '{}');
  const ctx: JobContext = {
    jobId, projectId: job.project_id, payload, signal: ctrl.signal,
    update(progress, message) {
      const p = Math.max(0, Math.min(100, progress));
      run('UPDATE jobs SET progress=?, message=? WHERE id=?', p, message ? redact(message).slice(0, 300) : null, jobId);
      if (message) appendEvent(jobId, 'info', 'progress', message, { progress: p });
    },
    log(message, level = 'info', data) { appendEvent(jobId, level, 'log', message, data); },
    event(type, message, data) { appendEvent(jobId, 'info', type, message, data); },
    isCancelled() { return ctrl.signal.aborted || Boolean(get<any>('SELECT cancel_requested FROM jobs WHERE id=?', jobId)?.cancel_requested); },
  };

  try {
    const result = await Promise.race([handler(ctx), abortPromise]);
    const c = get<any>('SELECT cancel_requested FROM jobs WHERE id=?', jobId);
    if (c?.cancel_requested) finish(jobId, 'cancelled');
    else finish(jobId, 'completed', { result: result ?? {} });
  } catch (e: any) {
    const c = get<any>('SELECT cancel_requested FROM jobs WHERE id=?', jobId);
    if (c?.cancel_requested) finish(jobId, 'cancelled', { error: 'Cancelled by user' });
    else if (timedOut) finish(jobId, 'timed_out', { error: `Exceeded time limit of ${Math.round(timeout / 60000)} minutes` });
    else if (e?.name === 'AbortError' || /aborted/i.test(String(e?.message))) finish(jobId, 'cancelled', { error: 'Cancelled' });
    else {
      const attempts = job.attempts + 1;
      if (attempts < (job.max_attempts || 1)) {
        run('UPDATE jobs SET status=?, error=?, message=? WHERE id=?', 'queued', String(e?.message ?? e).slice(0, 1000), 'Retrying after error', jobId);
        appendEvent(jobId, 'warn', 'retry', `Attempt ${attempts} failed; retrying`, { error: String(e?.message ?? e) });
      } else finish(jobId, 'failed', { error: String(e?.stack ?? e?.message ?? e) });
    }
  } finally {
    clearTimeout(timer); timeouts.delete(jobId); controllers.delete(jobId); aborters.delete(jobId); active--;
    if (!shuttingDown) setImmediate(schedule);
  }
}

export function isRunnerEnabled(): boolean { return runnerEnabled; }

export function schedule(): void {
  if (!runnerEnabled || shuttingDown) return;
  while (active < config.workerConcurrency) {
    const next = get<any>("SELECT id FROM jobs WHERE status='queued' ORDER BY created_at ASC LIMIT 1");
    if (!next) break;
    // execute() runs synchronously up to its first await: it marks the job running and increments `active`
    // before control returns, so the next loop iteration cannot select the same job.
    void execute(next.id);
  }
}

export function recoverJobs(): void {
  if (!runnerEnabled) return;
  const stale = all<any>("SELECT id FROM jobs WHERE status='running'");
  for (const j of stale) {
    run('UPDATE jobs SET status=?, finished_at=?, error=?, message=? WHERE id=?', 'interrupted', now(), 'Server restarted while job was running. Start a new run to retry.', 'Interrupted by restart', j.id);
    appendEvent(j.id, 'warn', 'interrupted', 'Job interrupted by server restart');
  }
  const queued = get<any>("SELECT COUNT(*) as n FROM jobs WHERE status='queued'")?.n ?? 0;
  if (queued) schedule();
}

export function shutdownJobs(): void {
  shuttingDown = true;
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  for (const [jobId, ctrl] of controllers) { ctrl.abort(new Error('Server shutting down')); controllers.delete(jobId); }
}

/** Start the out-of-process worker loop: recover stale jobs, then poll the shared queue on an interval. */
export function startWorkerLoop(intervalMs = Math.max(100, Number(process.env.DRYLAUNCH_WORKER_POLL_MS || 1000))): void {
  if (!runnerEnabled) return;
  if (pollTimer) return;
  recoverJobs();
  pollTimer = setInterval(() => {
    try { schedule(); } catch (e) { console.error('[worker] schedule failed:', e); }
  }, intervalMs);
}

export function listJobEvents(jobId: string, after = 0) {
  return all<any>('SELECT seq, level, type, message, data_json, created_at FROM job_events WHERE job_id=? AND seq>? ORDER BY seq ASC LIMIT 500', jobId, after)
    .map(r => ({ seq: r.seq, level: r.level, type: r.type, message: r.message, data: r.data_json ? JSON.parse(r.data_json) : null, createdAt: r.created_at }));
}
