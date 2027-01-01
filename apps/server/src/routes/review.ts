import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { all, get, insert, run } from '../db.ts';
import { decryptSecret, encryptSecret, id, now, randomToken, sha256 } from '../util.ts';
import { GitHubClient, GitHubError, splitRepo, verifyWebhookSignature } from '../engines/review/github.ts';
import { createReviewRun, listReviewRuns, postReviewToGitHub, reviewRunDTO } from '../engines/review/index.ts';
import { httpError, recordAudit, requireProjectRow } from './helpers.ts';

function connectionDTO(r: any) {
  return {
    id: r.id, projectId: r.project_id, name: r.name, repoFullName: r.repo_full_name, hasToken: Boolean(r.token_enc),
    autoReview: Boolean(r.auto_review), hasWebhookSecret: Boolean(r.webhook_secret_enc), lastSyncedAt: r.last_synced_at, createdAt: r.created_at,
    webhookPath: '/api/webhooks/github',
  };
}

const optionalUrl = z.union([z.string().max(500), z.literal(''), z.null()]).optional();

function buildSource(body: any): any {
  if (body.source && typeof body.source === 'object') return body.source;
  const kind = body.sourceKind ?? (body.diff || body.files ? 'local' : body.prNumber !== undefined && body.prNumber !== null ? 'github' : 'local');
  if (kind === 'github') return { kind: 'github', prNumber: body.prNumber, connectionId: body.connectionId, repo: body.repo, repoName: body.repoName };
  return { kind: 'local', diff: body.diff, files: body.files, repoName: body.repoName };
}

export function registerReviewRoutes(app: FastifyInstance): void {
  // -------------------------------------------------------------------------
  // GitHub connections
  // -------------------------------------------------------------------------
  app.get('/api/github/connections', async (request) => {
    const q = request.query as Record<string, string | undefined>;
    const rows = q.projectId
      ? all<any>('SELECT * FROM github_connections WHERE project_id=? ORDER BY created_at DESC', q.projectId)
      : all<any>('SELECT * FROM github_connections ORDER BY created_at DESC');
    return { connections: rows.map(connectionDTO) };
  });

  app.post('/api/github/connections', async (request, reply) => {
    const b = z.object({
      projectId: z.string().min(1), name: z.string().trim().max(120).optional(),
      repoFullName: z.string().trim().max(200).optional(), repo: z.string().trim().max(200).optional(),
      token: z.string().trim().min(10).max(500), webhookSecret: z.string().trim().min(8).max(200).optional(),
      autoReview: z.boolean().optional(),
    }).parse(request.body ?? {});
    requireProjectRow(b.projectId);
    const full = (b.repoFullName ?? b.repo ?? '').trim();
    let owner: string; let repo: string;
    try { ({ owner, repo } = splitRepo(full)); } catch { throw httpError('repoFullName must be in "owner/repository" format.', 400, 'invalid_repo'); }
    const client = new GitHubClient(b.token);
    try {
      const info: any = await client.getRepo(owner, repo);
      const connId = id('gh'); const t = now();
      const webhookSecret = b.webhookSecret || `whsec_${randomToken(20)}`;
      insert('github_connections', {
        id: connId, project_id: b.projectId, name: (b.name ?? '').trim().slice(0, 120) || `${owner}/${repo}`, repo_full_name: info.full_name ?? `${owner}/${repo}`,
        token_enc: encryptSecret(b.token), webhook_secret_enc: encryptSecret(webhookSecret), auto_review: b.autoReview === false ? 0 : 1, last_synced_at: null, created_at: t,
      });
      recordAudit(request, 'github.connection_created', 'github_connection', connId, b.projectId, { repo: info.full_name ?? full });
      reply.code(201);
      return {
        connection: connectionDTO(get<any>('SELECT * FROM github_connections WHERE id=?', connId)),
        webhookSecret,
        webhookNote: webhookSecret === b.webhookSecret ? 'Using the webhook secret you supplied.' : 'Store this webhook secret in the GitHub repository webhook settings (Payload URL: <your DryLaunch URL>/api/webhooks/github, content type application/json). It will not be shown again.',
      };
    } catch (e: any) {
      if (e instanceof GitHubError) throw httpError(`GitHub rejected the connection: ${e.message}`, 400, 'github_rejected');
      throw httpError(`Could not verify the repository or token with GitHub: ${String(e?.message ?? e).slice(0, 300)}`, 502, 'github_unreachable');
    }
  });

  app.post('/api/github/connections/:id/rotate-secret', async (request) => {
    const { id: cid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM github_connections WHERE id=?', cid);
    if (!row) throw httpError('GitHub connection not found', 404, 'connection_not_found');
    const secret = `whsec_${randomToken(20)}`;
    run('UPDATE github_connections SET webhook_secret_enc=? WHERE id=?', encryptSecret(secret), cid);
    recordAudit(request, 'github.webhook_secret_rotated', 'github_connection', cid, row.project_id, null);
    return { connection: connectionDTO(get<any>('SELECT * FROM github_connections WHERE id=?', cid)), webhookSecret: secret, note: 'Update the GitHub webhook secret now; the previous secret stops working immediately.' };
  });

  app.patch('/api/github/connections/:id', async (request) => {
    const { id: cid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM github_connections WHERE id=?', cid);
    if (!row) throw httpError('GitHub connection not found', 404, 'connection_not_found');
    const b = z.object({ name: z.string().trim().max(120).optional(), autoReview: z.boolean().optional(), token: z.string().trim().min(10).max(500).optional() }).parse(request.body ?? {});
    const fields: Record<string, unknown> = {};
    if (b.name !== undefined) fields.name = b.name;
    if (b.autoReview !== undefined) fields.auto_review = b.autoReview ? 1 : 0;
    if (b.token !== undefined) fields.token_enc = encryptSecret(b.token);
    if (Object.keys(fields).length) {
      run(`UPDATE github_connections SET ${Object.keys(fields).map(k => `${k}=?`).join(', ')} WHERE id=?`, ...Object.values(fields), cid);
      recordAudit(request, 'github.connection_updated', 'github_connection', cid, row.project_id, { fields: Object.keys(fields) });
    }
    return { connection: connectionDTO(get<any>('SELECT * FROM github_connections WHERE id=?', cid)) };
  });

  app.delete('/api/github/connections/:id', async (request) => {
    const { id: cid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM github_connections WHERE id=?', cid);
    if (!row) throw httpError('GitHub connection not found', 404, 'connection_not_found');
    run('DELETE FROM github_connections WHERE id=?', cid);
    recordAudit(request, 'github.connection_deleted', 'github_connection', cid, row.project_id, { repo: row.repo_full_name });
    return { ok: true };
  });

  app.post('/api/github/connections/:id/sync', async (request) => {
    const { id: cid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM github_connections WHERE id=?', cid);
    if (!row) throw httpError('GitHub connection not found', 404, 'connection_not_found');
    run('UPDATE github_connections SET last_synced_at=? WHERE id=?', now(), cid);
    return { ok: true, note: 'Reserved endpoint: No persistent mirror is kept. DryLaunch fetches pull requests, files and context live when a review runs or a webhook arrives.', connection: connectionDTO(get<any>('SELECT * FROM github_connections WHERE id=?', cid)) };
  });

  // -------------------------------------------------------------------------
  // GitHub webhooks (HMAC verified, no session)
  // -------------------------------------------------------------------------
  app.post('/api/webhooks/github', async (request, reply) => {
    const rawBody: string = (request as any).rawBody ?? (typeof request.body === 'string' ? request.body : JSON.stringify(request.body ?? {}));
    const payload: any = typeof request.body === 'string' ? (() => { try { return JSON.parse(request.body); } catch { return {}; } })() : (request.body ?? {});
    const event = String(request.headers['x-github-event'] ?? '');
    const delivery = String(request.headers['x-github-delivery'] ?? '');
    const signature = request.headers['x-hub-signature-256'] as string | undefined;
    const repoFull = String(payload?.repository?.full_name ?? '');
    if (!repoFull) throw httpError('Webhook payload has no repository.full_name', 400, 'invalid_webhook');
    const connections = all<any>('SELECT * FROM github_connections WHERE repo_full_name=?', repoFull);
    const matching = connections.filter(c => {
      const secret = decryptSecret(c.webhook_secret_enc);
      return secret ? verifyWebhookSignature(secret, rawBody, signature) : false;
    });
    if (!matching.length) {
      recordAudit(request, 'github.webhook_rejected', 'github_connection', null, null, { repo: repoFull, event, reason: 'No connection with a valid HMAC signature' });
      throw httpError('Webhook signature verification failed for this repository.', 401, 'invalid_signature');
    }
    if (delivery) {
      const existing = get<any>('SELECT value FROM meta WHERE key=?', `gh_delivery:${delivery}`);
      if (existing) return { ok: true, duplicate: true, note: 'This delivery was already processed.' };
      run('INSERT OR REPLACE INTO meta (key, value) VALUES (?,?)', `gh_delivery:${delivery}`, now());
    }
    if (event === 'ping') return { ok: true, pong: true, repo: repoFull, connections: matching.map(c => c.id), message: 'Webhook reachable and signature verified.' };
    const queued: { connectionId: string; runId: string; jobId: string; prNumber: number }[] = [];
    const ignored: string[] = [];
    if (event === 'pull_request') {
      const action = String(payload.action ?? '');
      if (!['opened', 'synchronize', 'reopened', 'ready_for_review'].includes(action)) ignored.push(`action "${action}" ignored`);
      else {
        const pr = payload.pull_request ?? {};
        const prNumber = Number(pr.number);
        if (!Number.isFinite(prNumber) || prNumber <= 0) ignored.push('pull request number missing');
        else {
          for (const conn of matching) {
            if (!conn.auto_review) { ignored.push(`connection ${conn.id} has auto-review disabled`); continue; }
            if (pr.draft === true && action !== 'ready_for_review') { ignored.push('draft pull request ignored'); continue; }
            try {
              const { run: runDTO, job } = createReviewRun({ projectId: conn.project_id, command: 'review', connectionId: conn.id, source: { kind: 'github', prNumber, connectionId: conn.id }, title: pr.title ?? undefined, autoPost: true });
              queued.push({ connectionId: conn.id, runId: runDTO.id, jobId: job.id, prNumber });
              recordAudit(request, 'github.webhook_auto_review', 'review_run', runDTO.id, conn.project_id, { prNumber, repo: repoFull, action, delivery });
            } catch (e: any) { ignored.push(`connection ${conn.id}: ${String(e?.message ?? e).slice(0, 160)}`); }
          }
        }
      }
    } else {
      ignored.push(`event "${event}" is not auto-processed`);
    }
    return { ok: true, event, repo: repoFull, queued, ignored, verifiedConnections: matching.map(c => c.id) };
  });

  // -------------------------------------------------------------------------
  // Review runs and local diff commands
  // -------------------------------------------------------------------------
  app.get('/api/review/runs', async (request) => {
    const q = request.query as Record<string, string | undefined>;
    return { runs: listReviewRuns(q.projectId) };
  });

  const sourceSchema = z.object({
    kind: z.enum(['github', 'local']).optional(), repo: z.string().max(200).optional(), repoName: z.string().max(200).optional(),
    prNumber: z.coerce.number().int().positive().optional(), connectionId: z.string().optional(),
    diff: z.string().max(4_000_000).optional(), files: z.array(z.object({ path: z.string().min(1).max(500), content: z.string().max(1_000_000) })).max(400).optional(),
  }).passthrough();
  const reviewConfigSchema = z.object({
    strictness: z.enum(['lenient', 'balanced', 'strict']).optional(), tone: z.enum(['concise', 'balanced', 'detailed', 'friendly', 'direct']).optional(),
    severityThreshold: z.enum(['critical', 'high', 'medium', 'low', 'info']).optional(), maxFiles: z.number().int().positive().optional(), maxContextChars: z.number().int().positive().optional(),
    chunkChars: z.number().int().positive().optional(), maxChunks: z.number().int().positive().optional(), includedPaths: z.array(z.string()).optional(),
    excludedPaths: z.array(z.string()).optional(), ignoredExtensions: z.array(z.string()).optional(), customRules: z.array(z.string()).optional(),
    instructions: z.string().max(4000).optional(), useAI: z.boolean().optional(),
  }).passthrough();

  app.post('/api/review/runs', async (request, reply) => {
    const b = z.object({
      projectId: z.string().min(1), command: z.enum(['review', 'describe', 'improve', 'ask']).optional(),
      source: sourceSchema.optional(), connectionId: z.string().optional(), prNumber: z.coerce.number().int().positive().optional(), repo: z.string().optional(),
      diff: z.string().optional(), files: z.array(z.object({ path: z.string().min(1), content: z.string() })).optional(),
      config: reviewConfigSchema.optional(), question: z.string().max(4000).optional(), autoPost: z.boolean().optional(), title: z.string().max(200).optional(),
    }).parse(request.body ?? {});
    requireProjectRow(b.projectId);
    const command = b.command ?? 'review';
    if (command === 'ask' && !b.question?.trim()) throw httpError('The "ask" command requires a question.', 400, 'question_required');
    const source = b.source ?? buildSource(b);
    let runResult: any;
    try {
      runResult = createReviewRun({ projectId: b.projectId, command, source: source as any, config: b.config as any, question: b.question, autoPost: b.autoPost, connectionId: b.connectionId, title: b.title });
    } catch (e: any) {
      throw httpError(String(e?.message ?? e).slice(0, 500), e?.statusCode ?? 400, e?.code ?? 'review_create_failed');
    }
    recordAudit(request, 'review.run_created', 'review_run', runResult.run.id, b.projectId, { command, source: source.kind, repo: source.repo ?? source.repoName, prNumber: source.prNumber });
    reply.code(201);
    return { run: runResult.run, job: runResult.job };
  });

  app.post('/api/review/commands', async (request, reply) => {
    const b = z.object({
      projectId: z.string().min(1), command: z.enum(['review', 'describe', 'improve', 'ask']),
      source: sourceSchema.optional(), connectionId: z.string().optional(), prNumber: z.coerce.number().int().positive().optional(), repo: z.string().optional(),
      repoName: z.string().optional(), diff: z.string().optional(), files: z.array(z.object({ path: z.string().min(1), content: z.string() })).optional(),
      question: z.string().max(4000).optional(), config: reviewConfigSchema.optional(), autoPost: z.boolean().optional(), title: z.string().max(200).optional(),
    }).parse(request.body ?? {});
    requireProjectRow(b.projectId);
    if (b.command === 'ask' && !b.question?.trim()) throw httpError('The "ask" command requires a question.', 400, 'question_required');
    const source = b.source ?? buildSource(b);
    if (source.kind !== 'github' && !source.diff && !(source.files ?? []).length) throw httpError('Local review commands require a diff or files.', 400, 'source_required');
    let runResult: any;
    try {
      runResult = createReviewRun({ projectId: b.projectId, command: b.command, source: source as any, config: b.config as any, question: b.question, autoPost: b.autoPost, connectionId: b.connectionId, title: b.title });
    } catch (e: any) {
      throw httpError(String(e?.message ?? e).slice(0, 500), e?.statusCode ?? 400, e?.code ?? 'review_create_failed');
    }
    recordAudit(request, `review.command.${b.command}`, 'review_run', runResult.run.id, b.projectId, { command: b.command, source: source.kind });
    reply.code(201);
    return { run: runResult.run, command: b.command, job: runResult.job };
  });

  app.get('/api/review/runs/:id', async (request) => {
    const { id: runId } = request.params as { id: string };
    const row = get<any>('SELECT * FROM review_runs WHERE id=?', runId);
    if (!row) throw httpError('Review run not found', 404, 'review_run_not_found');
    const run = reviewRunDTO(row);
    const report = row.job_id ? get<any>('SELECT id, title, summary, created_at FROM reports WHERE job_id=? ORDER BY created_at DESC LIMIT 1', row.job_id) : null;
    return { run, reportId: report?.id ?? null };
  });

  app.delete('/api/review/runs/:id', async (request) => {
    const { id: runId } = request.params as { id: string };
    const row = get<any>('SELECT * FROM review_runs WHERE id=?', runId);
    if (!row) throw httpError('Review run not found', 404, 'review_run_not_found');
    if (row.job_id) run('DELETE FROM job_events WHERE job_id=?', row.job_id);
    run('DELETE FROM review_runs WHERE id=?', runId);
    recordAudit(request, 'review.run_deleted', 'review_run', runId, row.project_id, null);
    return { ok: true };
  });

  app.post('/api/review/runs/:id/post', async (request) => {
    const { id: runId } = request.params as { id: string };
    const row = get<any>('SELECT * FROM review_runs WHERE id=?', runId);
    if (!row) throw httpError('Review run not found', 404, 'review_run_not_found');
    if (['queued', 'running'].includes(row.status)) throw httpError('The review is still running. Wait for it to complete before posting to GitHub.', 409, 'review_not_ready');
    if (row.status !== 'completed') throw httpError(`Only completed reviews can be posted (current status: ${row.status}).`, 409, 'review_not_completed');
    let result: any;
    try { result = await postReviewToGitHub(runId); }
    catch (e: any) { throw httpError(String(e?.message ?? e).slice(0, 500), e?.statusCode ?? 502, 'github_post_failed'); }
    recordAudit(request, 'review.posted', 'review_run', runId, row.project_id, { url: result.url, inlineCount: result.inlineCount });
    return { ...result, run: reviewRunDTO(get<any>('SELECT * FROM review_runs WHERE id=?', runId)) };
  });

  void optionalUrl; void httpError; void sha256;
}
