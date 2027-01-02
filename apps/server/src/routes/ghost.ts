import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { all, get, run } from '../db.ts';
import { config } from '../config.ts';
import { cancelJob } from '../jobs.ts';
import { createPersona, deletePersona, ensurePresetPersonas, getPersona, listPersonas, updatePersona } from '../engines/ghost/personas.ts';
import { cancelGhostRun, createGhostRun, ghostRunDTO, listGhostRuns } from '../engines/ghost/index.ts';
import { authenticateRelay, createRelaySession, deleteRelaySession, disconnectRelaySession, ingestRelayEvents, listRelaySessions, pairRelay, relayDisconnect, relayPoll, relayResult } from '../relay.ts';
import { httpError, recordAudit, requireProjectRow } from './helpers.ts';

function relayToken(request: FastifyRequest): string {
  const header = request.headers['x-relay-token'];
  if (typeof header === 'string' && header) return header;
  const auth = request.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7).trim();
  return '';
}

function sendRelayError(reply: FastifyReply, e: any) {
  const statusCode = Number(e?.statusCode) || 500;
  return reply.code(statusCode).send({ error: { code: e?.code ?? 'relay_error', message: String(e?.message ?? e) } });
}

export function registerGhostRoutes(app: FastifyInstance): void {
  ensurePresetPersonas();

  // -------------------------------------------------------------------------
  // Personas
  // -------------------------------------------------------------------------
  app.get('/api/ghost/personas', async (request) => {
    const q = request.query as Record<string, string | undefined>;
    return { personas: listPersonas(q.projectId), note: 'Preset personas are read-only. Custom personas can be scoped to a project or shared across projects.' };
  });

  const personaSchema = z.object({
    projectId: z.string().optional().nullable(), name: z.string().trim().min(1).max(120), role: z.string().max(160).optional(),
    background: z.string().max(2000).optional(), age: z.number().int().min(13).max(120).nullable().optional(), interests: z.array(z.string().max(80)).max(30).optional(),
    techFamiliarity: z.enum(['low', 'medium', 'high']).optional(), goals: z.array(z.string().max(200)).max(20).optional(),
    preferences: z.array(z.string().max(200)).max(20).optional(), expectations: z.array(z.string().max(200)).max(20).optional(),
    experience: z.string().max(1500).optional(), behaviors: z.array(z.string().max(200)).max(20).optional(), accessibilityNeeds: z.string().max(1000).optional(),
  });
  app.post('/api/ghost/personas', async (request, reply) => {
    const b = personaSchema.parse(request.body ?? {});
    if (b.projectId) requireProjectRow(b.projectId);
    const persona = createPersona(b as any, b.projectId ?? null);
    recordAudit(request, 'ghost.persona_created', 'persona', persona.id, b.projectId ?? null, { name: persona.name });
    reply.code(201);
    return { persona };
  });

  app.patch('/api/ghost/personas/:id', async (request) => {
    const { id: pid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM personas WHERE id=?', pid);
    if (!row) throw httpError('Persona not found', 404, 'persona_not_found');
    const b = personaSchema.partial().parse(request.body ?? {});
    let persona: any;
    try { persona = updatePersona(pid, b as any); }
    catch (e: any) { throw httpError(String(e?.message ?? e), e?.statusCode ?? 400, 'persona_update_failed'); }
    recordAudit(request, 'ghost.persona_updated', 'persona', pid, row.project_id, { fields: Object.keys(b) });
    return { persona };
  });

  app.delete('/api/ghost/personas/:id', async (request) => {
    const { id: pid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM personas WHERE id=?', pid);
    if (!row) throw httpError('Persona not found', 404, 'persona_not_found');
    try { deletePersona(pid); } catch (e: any) { throw httpError(String(e?.message ?? e), e?.statusCode ?? 400, 'persona_delete_failed'); }
    recordAudit(request, 'ghost.persona_deleted', 'persona', pid, row.project_id, { name: row.name });
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Ghost runs
  // -------------------------------------------------------------------------
  app.get('/api/ghost/runs', async (request) => {
    const q = request.query as Record<string, string | undefined>;
    return { runs: listGhostRuns(q.projectId) };
  });

  const credSchema = z.object({ label: z.string().max(120).optional(), email: z.string().max(254).optional(), username: z.string().max(120).optional(), password: z.string().max(500).optional() });
  const runSchema = z.object({
    projectId: z.string().min(1), personaId: z.string().optional(), name: z.string().max(160).optional(),
    objective: z.string().trim().min(3).max(1000), startUrl: z.string().url().max(1000),
    allowedDomains: z.array(z.string().max(253)).max(20).optional(), boundaries: z.string().max(4000).optional(),
    maxSteps: z.coerce.number().int().min(1).max(40).optional(), mode: z.enum(['auto', 'ai', 'heuristic']).optional(),
    browserMode: z.enum(['auto', 'playwright', 'extension']).optional(), relaySessionId: z.string().nullable().optional(),
    credentials: z.array(credSchema).max(10).optional(),
  });

  app.post('/api/ghost/runs', async (request, reply) => {
    const b = runSchema.parse(request.body ?? {});
    requireProjectRow(b.projectId);
    let result: any;
    try { result = createGhostRun({ ...b, relaySessionId: b.relaySessionId ?? undefined, userId: request.user!.id }); }
    catch (e: any) { throw httpError(String(e?.message ?? e).slice(0, 500), e?.statusCode ?? 400, e?.code ?? 'ghost_run_failed', e?.details); }
    recordAudit(request, 'ghost.run_created', 'ghost_run', result.run.id, b.projectId, { objective: b.objective.slice(0, 200), browserMode: b.browserMode ?? 'auto', relaySessionId: result.run.relaySessionId, mode: b.mode ?? 'auto' });
    reply.code(201);
    return { run: result.run, job: result.job, browserNote: result.run.browserBackend === 'extension' ? 'Run will use the connected Chrome extension relay.' : result.run.relaySessionId ? 'Run will use the connected Chrome extension relay.' : (b.browserMode === 'extension' ? 'Chrome extension relay.' : 'Run will use Playwright locally. To avoid installing a browser, connect the DryLaunch Relay Chrome extension and use browserMode "extension" or "auto".') };
  });

  app.get('/api/ghost/runs/:id', async (request) => {
    const { id: rid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM ghost_runs WHERE id=?', rid);
    if (!row) throw httpError('Ghost run not found', 404, 'ghost_run_not_found');
    const run = ghostRunDTO(row, true);
    const job = row.job_id ? get<any>('SELECT * FROM jobs WHERE id=?', row.job_id) : null;
    const evidence = row.job_id ? all<any>('SELECT * FROM evidence WHERE job_id=? ORDER BY created_at ASC', row.job_id).map(e => ({
      id: e.id, kind: e.kind, label: e.label, mimeType: e.mime_type, sizeBytes: e.size_bytes, metadata: JSON.parse(e.metadata_json || '{}'), createdAt: e.created_at, contentUrl: `/api/evidence/${e.id}/content`,
    })) : [];
    return {
      run, evidence,
      job: job ? { id: job.id, status: job.status, progress: job.progress, message: job.message, error: job.error ? String(job.error).slice(0, 800) : null, result: job.result_json ? JSON.parse(job.result_json) : null } : null,
    };
  });

  app.post('/api/ghost/runs/:id/cancel', async (request) => {
    const { id: rid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM ghost_runs WHERE id=?', rid);
    if (!row) throw httpError('Ghost run not found', 404, 'ghost_run_not_found');
    const ok = cancelGhostRun(rid);
    recordAudit(request, 'ghost.run_cancelled', 'ghost_run', rid, row.project_id, null);
    return { ok, run: ghostRunDTO(get<any>('SELECT * FROM ghost_runs WHERE id=?', rid)) };
  });

  app.delete('/api/ghost/runs/:id', async (request) => {
    const { id: rid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM ghost_runs WHERE id=?', rid);
    if (!row) throw httpError('Ghost run not found', 404, 'ghost_run_not_found');
    if (row.job_id) {
      try { cancelJob(row.job_id); } catch { /* ignore */ }
      const evRows = all<any>('SELECT id, file_path FROM evidence WHERE job_id=?', row.job_id);
      run('DELETE FROM evidence WHERE job_id=?', row.job_id);
      run('DELETE FROM findings WHERE job_id=?', row.job_id);
      run('DELETE FROM job_events WHERE job_id=?', row.job_id);
      run('DELETE FROM jobs WHERE id=?', row.job_id);
      for (const ev of evRows) { try { const abs = path.join(config.evidenceDir, ev.file_path); if (fs.existsSync(abs)) fs.unlinkSync(abs); } catch { /* ignore */ } }
    }
    run('DELETE FROM ghost_runs WHERE id=?', rid);
    recordAudit(request, 'ghost.run_deleted', 'ghost_run', rid, row.project_id, null);
    return { ok: true };
  });

  app.get('/api/ghost/runs/:id/evidence', async (request) => {
    const { id: rid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM ghost_runs WHERE id=?', rid);
    if (!row) throw httpError('Ghost run not found', 404, 'ghost_run_not_found');
    const list = row.job_id ? all<any>('SELECT * FROM evidence WHERE job_id=? ORDER BY created_at ASC', row.job_id) : [];
    return {
      evidence: list.map(e => ({ id: e.id, kind: e.kind, label: e.label, mimeType: e.mime_type, sizeBytes: e.size_bytes, metadata: JSON.parse(e.metadata_json || '{}'), createdAt: e.created_at, contentUrl: `/api/evidence/${e.id}/content` })),
    };
  });

  // -------------------------------------------------------------------------
  // Browser relay — user-facing session management
  // -------------------------------------------------------------------------
  app.post('/api/browser/relay/sessions', async (request, reply) => {
    const b = z.object({ label: z.string().trim().max(80).optional(), projectId: z.string().nullable().optional() }).parse(request.body ?? {});
    if (b.projectId) {
      const projectRow = requireProjectRow(b.projectId);
      if (!projectRow.app_url) throw httpError('Ghost Users needs a website. Add an App URL in project settings to enable browser tests.', 409, 'ghost_requires_website');
    }
    let result: any;
    try { result = createRelaySession(request.user!.id, { label: b.label, projectId: b.projectId ?? null }); }
    catch (e: any) { throw httpError(String(e?.message ?? e), e?.statusCode ?? 400, e?.code ?? 'relay_error'); }
    recordAudit(request, 'relay.session_created', 'relay_session', result.session.id, b.projectId ?? null, { label: result.session.label });
    reply.code(201);
    return result;
  });

  app.get('/api/browser/relay/sessions', async (request) => {
    const q = request.query as Record<string, string | undefined>;
    return {
      sessions: listRelaySessions(request.user!.id, q.projectId),
      extension: {
        folder: 'apps/extension', name: 'DryLaunch Relay', install: 'Open chrome://extensions, enable Developer mode, click "Load unpacked" and select the apps/extension folder in this repository. Then create a pairing code here and enter it in the extension popup.',
        capabilities: ['navigate', 'click', 'fill', 'press', 'selectOption', 'wheel/scroll', 'evaluate', 'screenshot', 'console/pageerror/network/dialog capture', 'authorized-domain scope enforcement via CDP Fetch'],
      },
    };
  });

  app.post('/api/browser/relay/sessions/:id/disconnect', async (request) => {
    const { id: sid } = request.params as { id: string };
    try { disconnectRelaySession(request.user!.id, sid); }
    catch (e: any) { throw httpError(String(e?.message ?? e), e?.statusCode ?? 404, e?.code ?? 'relay_not_found'); }
    recordAudit(request, 'relay.session_disconnected', 'relay_session', sid, null, null);
    return { ok: true };
  });

  app.delete('/api/browser/relay/sessions/:id', async (request) => {
    const { id: sid } = request.params as { id: string };
    try { deleteRelaySession(request.user!.id, sid); }
    catch (e: any) { throw httpError(String(e?.message ?? e), e?.statusCode ?? 404, e?.code ?? 'relay_not_found'); }
    recordAudit(request, 'relay.session_deleted', 'relay_session', sid, null, null);
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Browser relay — extension-facing protocol (token authenticated, CORS enabled)
  // -------------------------------------------------------------------------
  app.post('/api/browser/relay/pair', async (request, reply) => {
    const b = z.object({ code: z.string().min(1).max(40), label: z.string().max(80).optional(), browser: z.object({ name: z.string().max(60).optional(), version: z.string().max(40).optional() }).optional() }).parse(request.body ?? {});
    try {
      const result = pairRelay(b, request.ip);
      recordAudit(request, 'relay.paired', 'relay_session', result.sessionId, null, { browser: b.browser?.name ?? 'Chrome' });
      return result;
    } catch (e: any) { return sendRelayError(reply, e); }
  });

  app.post('/api/browser/relay/:id/poll', async (request, reply) => {
    const { id: sid } = request.params as { id: string };
    const b = (request.body ?? {}) as any;
    try {
      const result = await relayPoll(sid, relayToken(request), { waitMs: b.waitMs, tabInfo: b.tabInfo, events: Array.isArray(b.events) ? b.events : undefined, browser: b.browser });
      return result;
    } catch (e: any) { return sendRelayError(reply, e); }
  });

  app.post('/api/browser/relay/:id/events', async (request, reply) => {
    const { id: sid } = request.params as { id: string };
    const b = (request.body ?? {}) as any;
    try {
      authenticateRelay(sid, relayToken(request));
      ingestRelayEvents(sid, Array.isArray(b.events) ? b.events : []);
      return { ok: true };
    } catch (e: any) { return sendRelayError(reply, e); }
  });

  app.post('/api/browser/relay/:id/result', async (request, reply) => {
    const { id: sid } = request.params as { id: string };
    const b = (request.body ?? {}) as any;
    try { return relayResult(sid, relayToken(request), { id: String(b.id ?? ''), ok: b.ok !== false, result: b.result, error: b.error }); }
    catch (e: any) { return sendRelayError(reply, e); }
  });

  app.post('/api/browser/relay/:id/disconnect', async (request, reply) => {
    const { id: sid } = request.params as { id: string };
    const b = (request.body ?? {}) as any;
    try { return relayDisconnect(sid, relayToken(request), b.reason); }
    catch (e: any) { return sendRelayError(reply, e); }
  });
}
