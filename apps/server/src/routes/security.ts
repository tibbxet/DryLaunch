import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { all, get, run } from '../db.ts';
import { cancelJob } from '../jobs.ts';
import { assessmentDTO, approveAssessment, createAssessment, listAssessments, stopAssessment } from '../engines/security/index.ts';
import { TECHNIQUES } from '@drylaunch/shared';
import { httpError, recordAudit, requireProjectRow } from './helpers.ts';

const testAccountSchema = z.object({
  label: z.string().max(80).optional(), email: z.string().max(254).optional(), username: z.string().max(120).optional(),
  password: z.string().max(500).optional(), role: z.string().max(80).optional(),
}).passthrough();

const scopeSchema = z.object({
  targetUrl: z.string().url().max(1000), authorizedDomains: z.array(z.string().max(253)).max(30).optional(),
  apiEndpoints: z.array(z.string().max(500)).max(30).optional(), environment: z.enum(['test', 'staging', 'production']).optional(),
  excludedPaths: z.array(z.string().max(200)).max(100).optional(), testAccounts: z.array(testAccountSchema).max(10).optional(),
  authenticationMethods: z.array(z.string().max(60)).max(10).optional(), permissions: z.array(z.string().max(200)).max(20).optional(),
  allowedTechniques: z.array(z.string().max(40)).max(20).optional(), timeBudgetMinutes: z.number().min(1).max(30).optional(),
  requestBudget: z.number().int().min(10).max(500).optional(), authorized: z.boolean(), authorizedBy: z.string().max(160).optional(),
}).passthrough();

export function registerSecurityRoutes(app: FastifyInstance): void {
  app.get('/api/security/techniques', async () => ({ techniques: TECHNIQUES }));

  app.get('/api/security/assessments', async (request) => {
    const q = request.query as Record<string, string | undefined>;
    return { assessments: listAssessments(q.projectId) };
  });

  app.post('/api/security/assessments', async (request, reply) => {
    const b = z.object({ projectId: z.string().min(1), name: z.string().max(160).optional(), riskApproved: z.boolean().optional(), scope: scopeSchema }).parse(request.body ?? {});
    requireProjectRow(b.projectId);
    if (!b.scope.authorized) throw httpError('Explicit confirmation that you are authorized to test this target is required.', 400, 'authorization_required');
    let result: any;
    try {
      const scope = { ...b.scope, testAccounts: (b.scope.testAccounts ?? []).map(a => ({ ...a, label: a.label ?? a.email ?? a.username ?? 'test account' })), authorizedBy: b.scope.authorizedBy || `${request.user!.name} <${request.user!.email}>` };
      result = createAssessment({ projectId: b.projectId, name: b.name, scope, riskApproved: b.riskApproved });
    } catch (e: any) {
      throw httpError(String(e?.message ?? e).slice(0, 500), e?.statusCode ?? 400, e?.code ?? 'assessment_create_failed', e?.details);
    }
    recordAudit(request, 'security.assessment_created', 'security_assessment', result.assessment.id, b.projectId, {
      targetUrl: b.scope.targetUrl, environment: b.scope.environment, techniques: b.scope.allowedTechniques ?? [], riskApproved: Boolean(b.riskApproved), authorizedBy: b.scope.authorizedBy ?? request.user!.email,
    });
    reply.code(201);
    return { assessment: result.assessment, job: result.job };
  });

  app.get('/api/security/assessments/:id', async (request) => {
    const { id: aid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM security_assessments WHERE id=?', aid);
    if (!row) throw httpError('Assessment not found', 404, 'assessment_not_found');
    return { assessment: assessmentDTO(row) };
  });

  app.delete('/api/security/assessments/:id', async (request) => {
    const { id: aid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM security_assessments WHERE id=?', aid);
    if (!row) throw httpError('Assessment not found', 404, 'assessment_not_found');
    if (row.job_id) {
      try { cancelJob(row.job_id); } catch { /* ignore */ }
      run('DELETE FROM job_events WHERE job_id=?', row.job_id);
      run('DELETE FROM jobs WHERE id=?', row.job_id);
    }
    run('DELETE FROM security_assessments WHERE id=?', aid);
    recordAudit(request, 'security.assessment_deleted', 'security_assessment', aid, row.project_id, null);
    return { ok: true };
  });

  app.post('/api/security/assessments/:id/stop', async (request) => {
    const { id: aid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM security_assessments WHERE id=?', aid);
    if (!row) throw httpError('Assessment not found', 404, 'assessment_not_found');
    let result: any;
    try { result = stopAssessment(aid); } catch (e: any) { throw httpError(String(e?.message ?? e), e?.statusCode ?? 400, e?.code ?? 'stop_failed'); }
    recordAudit(request, 'security.assessment_stopped', 'security_assessment', aid, row.project_id, { status: result.status });
    return { ...result, assessment: assessmentDTO(get<any>('SELECT * FROM security_assessments WHERE id=?', aid)) };
  });

  app.post('/api/security/assessments/:id/approve', async (request) => {
    const { id: aid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM security_assessments WHERE id=?', aid);
    if (!row) throw httpError('Assessment not found', 404, 'assessment_not_found');
    const b = z.object({ approver: z.string().max(160).optional() }).parse(request.body ?? {});
    const approver = (b.approver ?? '').trim() || `${request.user!.name} <${request.user!.email}>`;
    try {
      approveAssessment(aid, approver);
    } catch (e: any) { throw httpError(String(e?.message ?? e), e?.statusCode ?? 400, e?.code ?? 'approve_failed'); }
    recordAudit(request, 'security.risk_approved', 'security_assessment', aid, row.project_id, { approver, techniques: row.scope_json ? JSON.parse(row.scope_json).allowedTechniques : [] });
    return { ok: true, assessment: assessmentDTO(get<any>('SELECT * FROM security_assessments WHERE id=?', aid)) };
  });

  app.get('/api/security/assessments/:id/report', async (request, reply) => {
    const { id: aid } = request.params as { id: string };
    const q = request.query as Record<string, string | undefined>;
    const row = get<any>('SELECT * FROM security_assessments WHERE id=?', aid);
    if (!row) throw httpError('Assessment not found', 404, 'assessment_not_found');
    const report = row.job_id ? get<any>("SELECT * FROM reports WHERE job_id=? AND module='security' ORDER BY created_at DESC LIMIT 1", row.job_id) : null;
    if (!report) {
      const dto = assessmentDTO(row);
      const terminal = ['completed', 'failed', 'cancelled', 'timed_out', 'interrupted'];
      throw httpError(dto.status === 'queued' || dto.status === 'running' ? 'The assessment is still running; the report is written when it finishes.' : `No security report exists for this assessment (status: ${dto.status}).`, 409, 'report_not_ready');
    }
    const format = (q.format ?? 'json').toLowerCase();
    if (format === 'md' || format === 'markdown') {
      reply.header('content-type', 'text/markdown; charset=utf-8');
      return reply.send(report.markdown || `# ${report.title}\n\n${report.summary}\n`);
    }
    if (format !== 'json') throw httpError('format must be json or md', 400, 'invalid_format');
    return { report: { id: report.id, title: report.title, summary: report.summary, content: JSON.parse(report.content_json || '{}'), markdown: report.markdown, createdAt: report.created_at }, assessment: assessmentDTO(row) };
  });

  void all;
}
