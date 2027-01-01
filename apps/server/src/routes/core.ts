import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { all, audit, get, insert, run, tx, updateRow } from '../db.ts';
import { config } from '../config.ts';
import { createApiToken, createSession, createUser, clearSession, hashPassword, setSessionCookie, verifyPassword, type AuthUser } from '../auth.ts';
import { complete, extractUsage, listRemoteModels, publicProvider, testProvider, AiNotConfiguredError } from '../ai.ts';
import { findingRowToDTO, findingCounts, listFindings, createFinding, updateFinding, retestFinding } from '../findings.ts';
import { evidenceRowToDTO, readEvidence } from '../evidence.ts';
import { jobEvents, jobRowToDTO, listJobEvents, cancelJob } from '../jobs.ts';
import { id, now, parseJson, redact } from '../util.ts';
import { AI_TASKS, CONFIDENCES, FINDING_STATUSES, MODULES, PROVIDER_KINDS, SEVERITIES, TASK_LABELS, type AiTask, type ModuleId } from '@drylaunch/shared';
import { reportDTO } from '../engines/community/index.ts';
import { createUnifiedReport } from './unified.ts';
import { httpError, markdownToHtml, recordAudit, reportHtmlDocument, requireProjectRow } from './helpers.ts';

const emailSchema = z.string().email().max(254);
const passwordSchema = z.string().min(8).max(256);

function detectPlaywrightBrowser(): boolean {
  const explicit = process.env.DRYLAUNCH_CHROMIUM_PATH;
  if (explicit && fs.existsSync(explicit)) return true;
  const cacheDirs = [process.env.PLAYWRIGHT_BROWSERS_PATH, path.join(os.homedir(), '.cache', 'ms-playwright')].filter(Boolean) as string[];
  for (const dir of cacheDirs) {
    try {
      if (fs.existsSync(dir) && fs.readdirSync(dir).some(n => /^chromium/.test(n))) return true;
    } catch { /* ignore */ }
  }
  const candidates = ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/microsoft-edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  return candidates.some(p => { try { return fs.existsSync(p); } catch { return false; } });
}

function projectDTO(r: any) {
  const counts = all<any>('SELECT module, COUNT(*) as n FROM findings WHERE project_id=? GROUP BY module', r.id);
  const openCounts = all<any>("SELECT module, COUNT(*) as n FROM findings WHERE project_id=? AND status NOT IN ('fixed','rejected') GROUP BY module", r.id);
  const reports = get<any>('SELECT COUNT(*) as n FROM reports WHERE project_id=?', r.id)?.n ?? 0;
  const activeJobs = get<any>("SELECT COUNT(*) as n FROM jobs WHERE project_id=? AND status IN ('queued','running')", r.id)?.n ?? 0;
  const findings = counts.reduce((acc: Record<string, number>, c: any) => { acc[c.module] = c.n; return acc; }, {});
  const open = openCounts.reduce((acc: Record<string, number>, c: any) => { acc[c.module] = c.n; return acc; }, {});
  const aiConfig = parseJson<any>(r.ai_config_json, {});
  return {
    id: r.id, name: r.name, description: r.description, repoUrl: r.repo_url, localRepoPath: r.local_repo_path, appUrl: r.app_url,
    techStack: parseJson<string[]>(r.tech_stack, []), environment: r.environment, deploymentInfo: r.deployment_info, targetAudience: r.target_audience,
    documentation: r.documentation, aiConfig, connectedModules: parseJson<string[]>(r.connected_modules_json, ['review', 'ghost', 'security', 'community']),
    counts: { findings, openFindings: open, reports, activeJobs },
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

const projectBody = z.object({
  name: z.string().trim().min(1).max(160), description: z.string().max(8000).optional(), repoUrl: z.string().max(500).optional().nullable(),
  localRepoPath: z.string().max(500).optional().nullable(), appUrl: z.string().max(500).optional().nullable(),
  techStack: z.union([z.array(z.string().max(60)), z.string().max(600)]).optional(),
  environment: z.enum(['development', 'test', 'staging', 'production']).optional(),
  deploymentInfo: z.string().max(4000).optional(), targetAudience: z.string().max(4000).optional(), documentation: z.string().max(60000).optional(),
  aiConfig: z.record(z.any()).optional(), connectedModules: z.array(z.enum(MODULES)).optional(),
});

function normalizeStringList(v: string[] | string | undefined): string[] {
  if (v === undefined) return [];
  const arr = Array.isArray(v) ? v : v.split(',');
  return [...new Set(arr.map(s => s.trim()).filter(Boolean))].slice(0, 40);
}

export function registerCoreRoutes(app: FastifyInstance): void {
  // -------------------------------------------------------------------------
  // System
  // -------------------------------------------------------------------------
  app.get('/api/health', async () => ({ ok: true, status: 'ok', version: '0.1.0', time: now() }));

  app.get('/api/system/status', async () => {
    const users = get<any>('SELECT COUNT(*) as n FROM users')?.n ?? 0;
    const projects = get<any>('SELECT COUNT(*) as n FROM projects')?.n ?? 0;
    const jobsByStatus = all<any>('SELECT status, COUNT(*) as n FROM jobs GROUP BY status').reduce((acc: Record<string, number>, r: any) => { acc[r.status] = r.n; return acc; }, {});
    const relayOnline = (() => {
      const rows = all<any>("SELECT * FROM browser_relay_sessions WHERE status='connected' AND last_seen_at IS NOT NULL");
      return rows.filter(r => Date.now() - new Date(r.last_seen_at).getTime() < 45000).length;
    })();
    const relayTotal = get<any>('SELECT COUNT(*) as n FROM browser_relay_sessions')?.n ?? 0;
    const playwrightInstalled = detectPlaywrightBrowser();
    const aiTasks = AI_TASKS.map(task => {
      const route = get<any>('SELECT provider_id, model FROM model_routes WHERE task=?', task);
      return { task, label: TASK_LABELS[task], configured: Boolean(route?.provider_id), providerId: route?.provider_id ?? null, model: route?.model ?? null };
    });
    return {
      version: '0.1.0', time: now(), needsSetup: users === 0, users, projects,
      queue: { queued: jobsByStatus.queued ?? 0, running: jobsByStatus.running ?? 0, byStatus: jobsByStatus },
      modules: {
        review: { ready: true, githubConnected: (get<any>('SELECT COUNT(*) as n FROM github_connections')?.n ?? 0) > 0 },
        ghost: {
          ready: true, playwrightInstalled, relaySessions: relayTotal, relayOnline,
          browserBackends: { extension: { available: relayOnline > 0, online: relayOnline }, playwright: { available: playwrightInstalled } },
          note: relayOnline > 0 ? 'Chrome extension relay is connected — no browser download needed.' : playwrightInstalled ? 'Playwright browser detected; the Chrome extension relay can also be paired for zero-download testing.' : 'No server-side browser installed. Pair the DryLaunch Relay Chrome extension in Settings → Browser Relay, or optionally install Playwright Chromium.',
        },
        security: { ready: true },
        community: { ready: true, aiConfigured: aiTasks.some(t => t.task === 'community_controller' && t.configured) },
      },
      ai: { providers: get<any>('SELECT COUNT(*) as n FROM ai_providers')?.n ?? 0, configuredTasks: aiTasks.filter(t => t.configured).map(t => t.task), tasks: aiTasks },
      resources: {
        uptimeSec: Math.round(process.uptime()), node: process.version, platform: process.platform, memoryRssMb: Math.round(process.memoryUsage().rss / 1048576),
        dataDir: config.dataDir, evidenceFiles: (() => { try { return countFiles(config.evidenceDir); } catch { return 0; } })(),
      },
    };
  });

  // -------------------------------------------------------------------------
  // Auth
  // -------------------------------------------------------------------------
  app.post('/api/auth/setup', async (request, reply) => {
    const body = z.object({ email: emailSchema, name: z.string().trim().max(120).optional(), password: passwordSchema }).parse(request.body ?? {});
    if ((get<any>('SELECT COUNT(*) as n FROM users')?.n ?? 0) > 0) throw httpError('Setup has already been completed. Sign in instead.', 409, 'already_initialized');
    const user = createUser(body.email, body.name ?? body.email.split('@')[0], body.password, 'owner');
    const session = createSession(user.id);
    setSessionCookie(reply, session.token);
    audit({ userId: user.id, action: 'auth.setup', entityType: 'user', entityId: user.id, ip: request.ip });
    return { user, needsSetup: false };
  });

  app.post('/api/auth/login', async (request, reply) => {
    const body = z.object({ email: emailSchema, password: z.string().min(1).max(256) }).parse(request.body ?? {});
    const row = get<any>('SELECT * FROM users WHERE email=?', body.email.trim().toLowerCase());
    if (!row || !verifyPassword(body.password, row.password_hash)) {
      audit({ userId: row?.id ?? null, action: 'auth.login_failed', entityType: 'user', entityId: row?.id ?? null, ip: request.ip });
      throw httpError('Invalid email or password.', 401, 'invalid_credentials');
    }
    const session = createSession(row.id);
    setSessionCookie(reply, session.token);
    audit({ userId: row.id, action: 'auth.login', entityType: 'user', entityId: row.id, ip: request.ip });
    return { user: { id: row.id, email: row.email, name: row.name, role: row.role }, needsSetup: false };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    clearSession(request, reply);
    if (request.user) audit({ userId: request.user.id, action: 'auth.logout', ip: request.ip });
    return { ok: true };
  });

  app.get('/api/auth/me', async (request) => {
    const users = get<any>('SELECT COUNT(*) as n FROM users')?.n ?? 0;
    return { user: request.user ?? null, needsSetup: users === 0 };
  });

  app.get('/api/auth/tokens', async (request) => {
    return { tokens: all<any>('SELECT id, name, prefix, created_at, last_used_at FROM api_tokens WHERE user_id=? ORDER BY created_at DESC', request.user!.id).map(t => ({ id: t.id, name: t.name, prefix: t.prefix, createdAt: t.created_at, lastUsedAt: t.last_used_at })) };
  });

  app.post('/api/auth/tokens', async (request) => {
    const body = z.object({ name: z.string().trim().max(80).optional() }).parse(request.body ?? {});
    const token = createApiToken(request.user!.id, body.name ?? 'API token');
    recordAudit(request, 'auth.token_created', 'api_token', token.id, null, { name: token.name, prefix: token.prefix });
    return { token: token.token, apiToken: { id: token.id, name: token.name, prefix: token.prefix, createdAt: token.createdAt }, note: 'Copy this token now — it is only shown once.' };
  });

  app.delete('/api/auth/tokens/:id', async (request) => {
    const { id: tokenId } = request.params as { id: string };
    const row = get<any>('SELECT id, oauth_grant_id FROM api_tokens WHERE id=? AND user_id=?', tokenId, request.user!.id);
    if (!row) throw httpError('API token not found', 404, 'token_not_found');
    if (row.oauth_grant_id) {
      run('UPDATE oauth_grants SET revoked_at=? WHERE id=? AND revoked_at IS NULL', now(), row.oauth_grant_id);
      run('UPDATE oauth_refresh_tokens SET revoked_at=? WHERE grant_id=? AND revoked_at IS NULL', now(), row.oauth_grant_id);
    }
    run('DELETE FROM api_tokens WHERE id=?', tokenId);
    recordAudit(request, 'auth.token_deleted', 'api_token', tokenId);
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Projects
  // -------------------------------------------------------------------------
  app.get('/api/projects', async () => ({ projects: all<any>('SELECT * FROM projects ORDER BY created_at DESC').map(projectDTO) }));

  app.post('/api/projects', async (request, reply) => {
    const b = projectBody.parse(request.body ?? {});
    const pid = id('prj'); const t = now();
    insert('projects', {
      id: pid, name: b.name, description: b.description ?? '', repo_url: b.repoUrl ?? null, local_repo_path: b.localRepoPath ?? null, app_url: b.appUrl ?? null,
      tech_stack: JSON.stringify(normalizeStringList(b.techStack)), environment: b.environment ?? 'development',
      deployment_info: b.deploymentInfo ?? '', target_audience: b.targetAudience ?? '', documentation: b.documentation ?? '',
      ai_config_json: JSON.stringify(b.aiConfig ?? {}), connected_modules_json: JSON.stringify(b.connectedModules ?? ['review', 'ghost', 'security', 'community']),
      created_at: t, updated_at: t,
    });
    recordAudit(request, 'project.created', 'project', pid, pid, { name: b.name });
    reply.code(201);
    return { project: projectDTO(get<any>('SELECT * FROM projects WHERE id=?', pid)) };
  });

  app.get('/api/projects/:id', async (request) => {
    const { id: pid } = request.params as { id: string };
    const row = requireProjectRow(pid);
    return {
      project: projectDTO(row),
      recentJobs: all<any>('SELECT * FROM jobs WHERE project_id=? ORDER BY created_at DESC LIMIT 12', pid).map(jobRowToDTO),
      recentReports: all<any>('SELECT id, module, title, type, summary, created_at FROM reports WHERE project_id=? ORDER BY created_at DESC LIMIT 12', pid).map(r => ({ id: r.id, module: r.module, title: r.title, type: r.type, summary: r.summary, createdAt: r.created_at })),
      findingCounts: findingCounts(pid),
    };
  });

  app.patch('/api/projects/:id', async (request) => {
    const { id: pid } = request.params as { id: string };
    requireProjectRow(pid);
    const b = projectBody.partial().parse(request.body ?? {});
    const fields: Record<string, unknown> = { updated_at: now() };
    if (b.name !== undefined) fields.name = b.name;
    if (b.description !== undefined) fields.description = b.description;
    if (b.repoUrl !== undefined) fields.repo_url = b.repoUrl || null;
    if (b.localRepoPath !== undefined) fields.local_repo_path = b.localRepoPath || null;
    if (b.appUrl !== undefined) fields.app_url = b.appUrl || null;
    if (b.techStack !== undefined) fields.tech_stack = JSON.stringify(normalizeStringList(b.techStack));
    if (b.environment !== undefined) fields.environment = b.environment;
    if (b.deploymentInfo !== undefined) fields.deployment_info = b.deploymentInfo;
    if (b.targetAudience !== undefined) fields.target_audience = b.targetAudience;
    if (b.documentation !== undefined) fields.documentation = b.documentation;
    if (b.aiConfig !== undefined) fields.ai_config_json = JSON.stringify(b.aiConfig ?? {});
    if (b.connectedModules !== undefined) fields.connected_modules_json = JSON.stringify(b.connectedModules);
    updateRow('projects', pid, fields);
    recordAudit(request, 'project.updated', 'project', pid, pid, { fields: Object.keys(fields).filter(k => k !== 'updated_at') });
    return { project: projectDTO(get<any>('SELECT * FROM projects WHERE id=?', pid)) };
  });

  app.delete('/api/projects/:id', async (request) => {
    const { id: pid } = request.params as { id: string };
    requireProjectRow(pid);
    const evidenceRows = all<any>('SELECT file_path FROM evidence WHERE project_id=?', pid);
    tx(() => {
      run('UPDATE browser_relay_sessions SET project_id=NULL WHERE project_id=?', pid);
      for (const table of ['findings', 'reports', 'recommendations', 'ghost_runs', 'review_runs', 'security_assessments', 'community_interviews', 'community_sources', 'simulations', 'github_connections', 'evidence', 'jobs', 'audit_log']) {
        run(`DELETE FROM ${table} WHERE project_id=?`, pid);
      }
      run('DELETE FROM projects WHERE id=?', pid);
    });
    for (const e of evidenceRows) { try { const abs = path.join(config.evidenceDir, e.file_path); if (fs.existsSync(abs)) fs.unlinkSync(abs); } catch { /* ignore */ } }
    recordAudit(request, 'project.deleted', 'project', pid, null);
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Findings (shared across modules)
  // -------------------------------------------------------------------------
  app.get('/api/findings', async (request) => {
    const q = request.query as Record<string, string | undefined>;
    const findings = listFindings({ projectId: q.projectId, module: q.module, severity: q.severity, status: q.status, confidence: q.confidence, jobId: q.jobId, limit: q.limit ? Number(q.limit) : undefined });
    return { findings, counts: findingCounts(q.projectId), total: findings.length };
  });

  app.post('/api/findings', async (request, reply) => {
    const b = z.object({
      projectId: z.string().min(1), module: z.enum(MODULES), jobId: z.string().nullable().optional(), title: z.string().trim().min(3).max(300),
      severity: z.enum(SEVERITIES), confidence: z.enum(CONFIDENCES), status: z.enum(FINDING_STATUSES).optional(),
      category: z.string().max(80).optional(), filePath: z.string().max(500).nullable().optional(), line: z.number().int().positive().nullable().optional(),
      endpoint: z.string().max(800).nullable().optional(), description: z.string().min(1).max(8000), impact: z.string().max(4000).nullable().optional(),
      remediation: z.string().max(4000).nullable().optional(), evidenceIds: z.array(z.string()).max(100).optional(), details: z.record(z.any()).optional(),
    }).parse(request.body ?? {});
    requireProjectRow(b.projectId);
    const finding = createFinding({ ...b, module: b.module as ModuleId, evidenceIds: b.evidenceIds ?? [] });
    recordAudit(request, 'finding.created', 'finding', finding.id, b.projectId, { severity: finding.severity, confidence: finding.confidence, module: finding.module });
    reply.code(201);
    return { finding };
  });

  app.patch('/api/findings/:id', async (request) => {
    const { id: fid } = request.params as { id: string };
    const existing = get<any>('SELECT * FROM findings WHERE id=?', fid);
    if (!existing) throw httpError('Finding not found', 404, 'finding_not_found');
    const b = z.object({ status: z.enum(FINDING_STATUSES).optional(), title: z.string().trim().min(3).max(500).optional(), description: z.string().min(1).max(8000).optional(), severity: z.enum(SEVERITIES).optional() }).parse(request.body ?? {});
    const updated = updateFinding(fid, b);
    recordAudit(request, 'finding.updated', 'finding', fid, existing.project_id, b);
    return { finding: updated };
  });

  app.post('/api/findings/:id/retest', async (request) => {
    const { id: fid } = request.params as { id: string };
    const existing = get<any>('SELECT * FROM findings WHERE id=?', fid);
    if (!existing) throw httpError('Finding not found', 404, 'finding_not_found');
    let result: any;
    try { result = retestFinding(fid); } catch (e: any) { throw httpError(e?.message ?? 'Retest could not be started', 400, 'retest_failed'); }
    if (!result) throw httpError('Finding not found', 404, 'finding_not_found');
    recordAudit(request, 'finding.retest', 'finding', fid, existing.project_id, { module: result.module });
    const job = result.finding?.jobId ? get<any>('SELECT * FROM jobs WHERE id=?', result.finding.jobId) : null;
    return { finding: result.finding, module: result.module, projectId: result.projectId, jobId: job?.id ?? null, note: job ? `Retest queued via the ${result.module} module. Track the job for completion; the finding status updates automatically when evidence confirms the fix.` : `Retest started via the ${result.module} module.` };
  });

  // -------------------------------------------------------------------------
  // Evidence
  // -------------------------------------------------------------------------
  app.get('/api/evidence', async (request) => {
    const q = request.query as Record<string, string | undefined>;
    const where: string[] = []; const params: any[] = [];
    if (q.projectId) { where.push('project_id=?'); params.push(q.projectId); }
    if (q.jobId) { where.push('job_id=?'); params.push(q.jobId); }
    if (q.module) { where.push('module=?'); params.push(q.module); }
    if (q.kind) { where.push('kind=?'); params.push(q.kind); }
    const limit = Math.min(Math.max(Number(q.limit) || 100, 1), 500);
    const rows = all<any>(`SELECT * FROM evidence ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ?`, ...params, limit);
    return { evidence: rows.map(evidenceRowToDTO) };
  });

  app.get('/api/evidence/:id', async (request) => {
    const { id: evId } = request.params as { id: string };
    const row = get<any>('SELECT * FROM evidence WHERE id=?', evId);
    if (!row) throw httpError('Evidence not found', 404, 'evidence_not_found');
    return { evidence: evidenceRowToDTO(row), contentUrl: `/api/evidence/${evId}/content` };
  });

  app.get('/api/evidence/:id/content', async (request, reply) => {
    const { id: evId } = request.params as { id: string };
    const found = readEvidence(evId);
    if (!found) throw httpError('Evidence not found', 404, 'evidence_not_found');
    if (!found.exists || !found.absPath) throw httpError('Evidence file is missing from disk', 404, 'evidence_file_missing');
    const q = request.query as Record<string, string | undefined>;
    const data = fs.readFileSync(found.absPath);
    const inline = q.download === '1' ? 'attachment' : 'inline';
    const safeName = `${found.dto.kind}-${evId}${path.extname(found.absPath) || ''}`.replace(/[^a-zA-Z0-9._-]/g, '_');
    reply.header('content-type', found.dto.mimeType || 'application/octet-stream');
    reply.header('content-disposition', `${inline}; filename="${safeName}"`);
    reply.header('cache-control', 'private, max-age=300');
    reply.header('x-content-type-options', 'nosniff');
    return reply.send(data);
  });

  // -------------------------------------------------------------------------
  // Reports
  // -------------------------------------------------------------------------
  app.get('/api/reports', async (request) => {
    const q = request.query as Record<string, string | undefined>;
    const where: string[] = []; const params: any[] = [];
    if (q.projectId) { where.push('project_id=?'); params.push(q.projectId); }
    if (q.module) { where.push('module=?'); params.push(q.module); }
    if (q.type) { where.push('type=?'); params.push(q.type); }
    const rows = all<any>(`SELECT * FROM reports ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT 300`, ...params);
    return { reports: rows.map(r => ({ id: r.id, projectId: r.project_id, module: r.module, jobId: r.job_id, title: r.title, type: r.type, summary: r.summary, createdAt: r.created_at, hasMarkdown: Boolean(r.markdown) })) };
  });

  app.post('/api/reports/unified', async (request, reply) => {
    const b = z.object({ projectId: z.string().min(1), title: z.string().trim().max(200).optional(), includeModules: z.array(z.enum(['review', 'ghost', 'security', 'community'])).optional() }).parse(request.body ?? {});
    const report = createUnifiedReport(b.projectId, { title: b.title, includeModules: b.includeModules });
    recordAudit(request, 'report.unified_created', 'report', report.id, b.projectId, { includeModules: b.includeModules ?? null });
    reply.code(201);
    return { report };
  });

  app.get('/api/reports/:id', async (request) => {
    const { id: repId } = request.params as { id: string };
    const row = get<any>('SELECT * FROM reports WHERE id=?', repId);
    if (!row) throw httpError('Report not found', 404, 'report_not_found');
    return { report: reportDTO(row) };
  });

  app.get('/api/reports/:id/export', async (request, reply) => {
    const { id: repId } = request.params as { id: string };
    const q = request.query as Record<string, string | undefined>;
    const format = (q.format ?? 'md').toLowerCase();
    const row = get<any>('SELECT * FROM reports WHERE id=?', repId);
    if (!row) throw httpError('Report not found', 404, 'report_not_found');
    const dto = reportDTO(row);
    const safeTitle = row.title.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 80) || row.id;
    if (format === 'json') {
      reply.header('content-type', 'application/json; charset=utf-8');
      reply.header('content-disposition', `attachment; filename="${safeTitle}.json"`);
      return reply.send(JSON.stringify({ title: dto.title, type: dto.type, module: dto.module, projectId: dto.projectId, createdAt: dto.createdAt, summary: dto.summary, content: dto.content, markdown: dto.markdown }, null, 2));
    }
    if (format === 'html') {
      reply.header('content-type', 'text/html; charset=utf-8');
      return reply.send(reportHtmlDocument(dto.title, dto.markdown));
    }
    if (format !== 'md' && format !== 'markdown') throw httpError('format must be md, json or html', 400, 'invalid_format');
    reply.header('content-type', 'text/markdown; charset=utf-8');
    reply.header('content-disposition', `${q.download === '1' ? 'attachment' : 'inline'}; filename="${safeTitle}.md"`);
    return reply.send(dto.markdown || `# ${dto.title}\n\n${dto.summary}`);
  });

  app.delete('/api/reports/:id', async (request) => {
    const { id: repId } = request.params as { id: string };
    const row = get<any>('SELECT * FROM reports WHERE id=?', repId);
    if (!row) throw httpError('Report not found', 404, 'report_not_found');
    run('DELETE FROM reports WHERE id=?', repId);
    recordAudit(request, 'report.deleted', 'report', repId, row.project_id, null);
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Jobs
  // -------------------------------------------------------------------------
  app.get('/api/jobs', async (request) => {
    const q = request.query as Record<string, string | undefined>;
    const where: string[] = []; const params: any[] = [];
    if (q.projectId) { where.push('project_id=?'); params.push(q.projectId); }
    if (q.module) { where.push('module=?'); params.push(q.module); }
    if (q.status) { where.push('status=?'); params.push(q.status); }
    const limit = Math.min(Math.max(Number(q.limit) || 100, 1), 300);
    const rows = all<any>(`SELECT * FROM jobs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ?`, ...params, limit);
    return { jobs: rows.map(jobRowToDTO) };
  });

  app.get('/api/jobs/:id', async (request) => {
    const { id: jobId } = request.params as { id: string };
    const row = get<any>('SELECT * FROM jobs WHERE id=?', jobId);
    if (!row) throw httpError('Job not found', 404, 'job_not_found');
    const q = request.query as Record<string, string | undefined>;
    return { job: jobRowToDTO(row), events: listJobEvents(jobId, Number(q.after) || 0) };
  });

  app.post('/api/jobs/:id/cancel', async (request) => {
    const { id: jobId } = request.params as { id: string };
    const row = get<any>('SELECT * FROM jobs WHERE id=?', jobId);
    if (!row) throw httpError('Job not found', 404, 'job_not_found');
    if (['completed', 'failed', 'cancelled', 'timed_out', 'interrupted'].includes(row.status)) throw httpError(`Job is already ${row.status}`, 409, 'job_not_running');
    const ok = cancelJob(jobId);
    recordAudit(request, 'job.cancelled', 'job', jobId, row.project_id, null);
    return { ok, job: jobRowToDTO(get<any>('SELECT * FROM jobs WHERE id=?', jobId)) };
  });

  app.get('/api/jobs/:id/events', async (request, reply) => {
    const { id: jobId } = request.params as { id: string };
    const row = get<any>('SELECT * FROM jobs WHERE id=?', jobId);
    if (!row) throw httpError('Job not found', 404, 'job_not_found');
    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive',
      'x-accel-buffering': 'no', 'access-control-allow-origin': request.headers.origin ?? '*',
    });
    const terminal = new Set(['completed', 'failed', 'cancelled', 'timed_out', 'interrupted']);
    let lastSeq = Number((request.query as any)?.after) || 0;
    const send = (event: string, data: unknown) => { try { reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { /* client gone */ } };
    send('snapshot', { job: jobRowToDTO(get<any>('SELECT * FROM jobs WHERE id=?', jobId)) });
    for (const ev of listJobEvents(jobId, lastSeq)) { lastSeq = Math.max(lastSeq, ev.seq); send('event', ev); }
    let closed = false;
    const cleanup = () => {
      if (closed) return; closed = true;
      clearInterval(heartbeat); jobEvents().off(`job:${jobId}`, onEvent);
      try { reply.raw.end(); } catch { /* ignore */ }
    };
    const onEvent = (ev: any) => {
      if (closed) return;
      if (ev.seq <= lastSeq) return;
      lastSeq = ev.seq; send('event', ev);
    };
    jobEvents().on(`job:${jobId}`, onEvent);
    const heartbeat = setInterval(() => { if (!closed) { try { reply.raw.write(': keep-alive\n\n'); } catch { cleanup(); } } }, 12000);
    request.raw.on('close', cleanup);
    request.raw.on('error', cleanup);
    // If the job reached a terminal state, replay the final job snapshot and close after a tick.
    setTimeout(() => {
      if (closed) return;
      const cur = get<any>('SELECT * FROM jobs WHERE id=?', jobId);
      if (cur && terminal.has(cur.status)) {
        const finalEvents = listJobEvents(jobId, lastSeq);
        for (const ev of finalEvents) { lastSeq = Math.max(lastSeq, ev.seq); send('event', ev); }
        send('done', { job: jobRowToDTO(cur) });
        cleanup();
      }
    }, 150);
    setImmediate(() => { if (terminal.has(row.status)) { const finalEvents = listJobEvents(jobId, lastSeq); for (const ev of finalEvents) { lastSeq = Math.max(lastSeq, ev.seq); send('event', ev); } send('done', { job: jobRowToDTO(row) }); cleanup(); } });
  });

  // -------------------------------------------------------------------------
  // Audit
  // -------------------------------------------------------------------------
  app.get('/api/audit', async (request) => {
    const q = request.query as Record<string, string | undefined>;
    const where: string[] = []; const params: any[] = [];
    if (q.projectId) { where.push('project_id=?'); params.push(q.projectId); }
    if (q.userId) { where.push('user_id=?'); params.push(q.userId); }
    if (q.action) { where.push('action LIKE ?'); params.push(`%${q.action}%`); }
    const limit = Math.min(Math.max(Number(q.limit) || 100, 1), 500);
    const rows = all<any>(`SELECT * FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`, ...params, limit);
    return { entries: rows.map(r => ({ id: r.id, userId: r.user_id, projectId: r.project_id, action: r.action, entityType: r.entity_type, entityId: r.entity_id, metadata: parseJson(r.metadata_json, {}), ip: r.ip, createdAt: r.created_at })) };
  });

  // -------------------------------------------------------------------------
  // AI providers, routes, completion
  // -------------------------------------------------------------------------
  app.get('/api/ai/providers', async () => ({ providers: all<any>('SELECT * FROM ai_providers ORDER BY created_at ASC').map(publicProvider) }));

  const providerCreate = z.object({
    name: z.string().trim().min(1).max(100), kind: z.enum(PROVIDER_KINDS), baseUrl: z.string().trim().max(500).optional().nullable(),
    apiKey: z.string().max(4000).optional().nullable(), defaultModel: z.string().trim().max(200).optional().nullable(), models: z.array(z.string().max(200)).max(300).optional(),
  });
  app.post('/api/ai/providers', async (request, reply) => {
    const b = providerCreate.parse(request.body ?? {});
    if (b.kind !== 'ollama' && b.kind !== 'openai_compatible' && !b.apiKey) throw httpError('An API key is required for hosted providers (OpenAI, Anthropic, Gemini).', 400, 'api_key_required');
    const pid = id('aip'); const t = now();
    // Avoid importing encryptSecret twice: it is exported from util.
    const { encryptSecret } = await import('../util.ts');
    insert('ai_providers', { id: pid, name: b.name, kind: b.kind, base_url: b.baseUrl || null, api_key_enc: b.apiKey ? encryptSecret(b.apiKey) : null, default_model: b.defaultModel || null, models_json: JSON.stringify(b.models ?? []), created_at: t, updated_at: t });
    recordAudit(request, 'ai.provider_created', 'ai_provider', pid, null, { name: b.name, kind: b.kind });
    reply.code(201);
    return { provider: publicProvider(get<any>('SELECT * FROM ai_providers WHERE id=?', pid)) };
  });

  app.patch('/api/ai/providers/:id', async (request) => {
    const { id: pid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM ai_providers WHERE id=?', pid);
    if (!row) throw httpError('AI provider not found', 404, 'provider_not_found');
    const b = providerCreate.partial().parse(request.body ?? {});
    const { encryptSecret } = await import('../util.ts');
    const fields: Record<string, unknown> = { updated_at: now() };
    if (b.name !== undefined) fields.name = b.name;
    if (b.kind !== undefined) fields.kind = b.kind;
    if (b.baseUrl !== undefined) fields.base_url = b.baseUrl || null;
    if (b.apiKey !== undefined) fields.api_key_enc = b.apiKey ? encryptSecret(b.apiKey) : null;
    if (b.defaultModel !== undefined) fields.default_model = b.defaultModel || null;
    if (b.models !== undefined) fields.models_json = JSON.stringify(b.models);
    updateRow('ai_providers', pid, fields);
    recordAudit(request, 'ai.provider_updated', 'ai_provider', pid, null, { fields: Object.keys(fields).filter(k => k !== 'updated_at'), apiKeyChanged: b.apiKey !== undefined });
    return { provider: publicProvider(get<any>('SELECT * FROM ai_providers WHERE id=?', pid)) };
  });

  app.delete('/api/ai/providers/:id', async (request) => {
    const { id: pid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM ai_providers WHERE id=?', pid);
    if (!row) throw httpError('AI provider not found', 404, 'provider_not_found');
    tx(() => {
      run("UPDATE model_routes SET provider_id=NULL, model=NULL WHERE provider_id=?", pid);
      run("UPDATE model_routes SET fallback_provider_id=NULL, fallback_model=NULL WHERE fallback_provider_id=?", pid);
      run('DELETE FROM ai_providers WHERE id=?', pid);
    });
    recordAudit(request, 'ai.provider_deleted', 'ai_provider', pid, null, { name: row.name });
    return { ok: true };
  });

  app.post('/api/ai/providers/:id/test', async (request) => {
    const { id: pid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM ai_providers WHERE id=?', pid);
    if (!row) throw httpError('AI provider not found', 404, 'provider_not_found');
    const b = z.object({ model: z.string().trim().max(200).optional() }).parse(request.body ?? {});
    const result = await testProvider(row, b.model);
    if (result.models?.length) run('UPDATE ai_providers SET models_json=?, updated_at=? WHERE id=?', JSON.stringify(result.models.slice(0, 200)), now(), pid);
    recordAudit(request, 'ai.provider_tested', 'ai_provider', pid, null, { ok: result.ok, latencyMs: result.latencyMs });
    return { result, provider: publicProvider(get<any>('SELECT * FROM ai_providers WHERE id=?', pid)) };
  });

  app.post('/api/ai/providers/:id/discover', async (request) => {
    const { id: pid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM ai_providers WHERE id=?', pid);
    if (!row) throw httpError('AI provider not found', 404, 'provider_not_found');
    const models = await listRemoteModels(row);
    if (models.length) run('UPDATE ai_providers SET models_json=?, updated_at=? WHERE id=?', JSON.stringify(models.slice(0, 200)), now(), pid);
    return { models, note: models.length ? `Found ${models.length} model(s).` : 'No models were discovered — the provider may require a valid API key/base URL, or models may need to be entered manually.' };
  });

  const routesList = () => AI_TASKS.map(task => {
    const r = get<any>('SELECT * FROM model_routes WHERE task=?', task);
    const provider = r?.provider_id ? get<any>('SELECT id, name, kind FROM ai_providers WHERE id=?', r.provider_id) : null;
    const fallback = r?.fallback_provider_id ? get<any>('SELECT id, name, kind FROM ai_providers WHERE id=?', r.fallback_provider_id) : null;
    return {
      task, label: TASK_LABELS[task], providerId: r?.provider_id ?? null, model: r?.model ?? null, fallbackProviderId: r?.fallback_provider_id ?? null, fallbackModel: r?.fallback_model ?? null,
      configured: Boolean(provider), providerName: provider?.name ?? null, fallbackProviderName: fallback?.name ?? null, updatedAt: r?.updated_at ?? null,
    };
  });

  app.get('/api/ai/routes', async () => ({ routes: routesList(), tasks: AI_TASKS.map(t => ({ id: t, label: TASK_LABELS[t] })) }));

  const routeSchema = z.object({
    providerId: z.string().nullable().optional(), model: z.string().trim().max(200).nullable().optional(),
    fallbackProviderId: z.string().nullable().optional(), fallbackModel: z.string().trim().max(200).nullable().optional(),
  });
  app.put('/api/ai/routes', async (request) => {
    const raw = (request.body ?? {}) as any;
    const entries: [string, any][] = raw.routes && typeof raw.routes === 'object' && !raw.task ? Object.entries(raw.routes) : raw.task ? [[String(raw.task), raw]] : Object.entries(raw).filter(([k]) => (AI_TASKS as readonly string[]).includes(k));
    if (!entries.length) throw httpError('Provide a route as {task, providerId, model, fallbackProviderId?, fallbackModel?} or {routes: {task: {...}}}.', 400, 'validation_error');
    const t = now();
    for (const [task, value] of entries) {
      if (!(AI_TASKS as readonly string[]).includes(task)) throw httpError(`Unknown AI task "${task}"`, 400, 'unknown_task', { validTasks: AI_TASKS });
      const v = routeSchema.parse(value ?? {});
      for (const pid of [v.providerId, v.fallbackProviderId]) if (pid && !get<any>('SELECT id FROM ai_providers WHERE id=?', pid)) throw httpError('Referenced AI provider not found', 400, 'provider_not_found');
      run('INSERT INTO model_routes (task, provider_id, model, fallback_provider_id, fallback_model, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(task) DO UPDATE SET provider_id=excluded.provider_id, model=excluded.model, fallback_provider_id=excluded.fallback_provider_id, fallback_model=excluded.fallback_model, updated_at=excluded.updated_at',
        task, v.providerId || null, v.model || null, v.fallbackProviderId || null, v.fallbackModel || null, t);
    }
    recordAudit(request, 'ai.routes_updated', 'model_routes', null, null, { tasks: entries.map(e => e[0]) });
    return { routes: routesList() };
  });

  app.post('/api/ai/complete', async (request) => {
    const b = z.object({
      task: z.enum(AI_TASKS).optional(), projectId: z.string().optional(), prompt: z.string().max(60000).optional(),
      messages: z.array(z.object({ role: z.enum(['system', 'user', 'assistant']), content: z.string().max(60000) })).max(40).optional(),
      temperature: z.number().min(0).max(2).optional(), maxTokens: z.number().int().min(1).max(8000).optional(), json: z.boolean().optional(),
    }).parse(request.body ?? {});
    const messages = b.messages?.length ? b.messages : b.prompt ? [{ role: 'user' as const, content: b.prompt }] : null;
    if (!messages) throw httpError('Provide messages or a prompt.', 400, 'validation_error');
    if (b.projectId) requireProjectRow(b.projectId);
    try {
      const started = Date.now();
      const result = await complete({ task: (b.task ?? 'general') as AiTask, projectId: b.projectId, messages, temperature: b.temperature, maxTokens: b.maxTokens, json: b.json });
      return { result: { ...result, latencyMs: Date.now() - started }, usage: extractUsage(result) };
    } catch (e: any) {
      if (e instanceof AiNotConfiguredError || e?.name === 'AiNotConfiguredError') throw httpError(e.message, 400, 'ai_not_configured');
      throw httpError(`AI provider request failed: ${String(e?.message ?? e).slice(0, 400)}`, 502, 'ai_provider_error');
    }
  });
}

function countFiles(dir: string): number {
  let n = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) n += countFiles(path.join(dir, entry.name)); else n += 1;
  }
  return n;
}

// keep imported helpers referenced for types/tree-shaking clarity
void hashPassword; void redact;
