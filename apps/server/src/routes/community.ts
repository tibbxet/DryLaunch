import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { get } from '../db.ts';
import { cancelJob } from '../jobs.ts';
import {
  answerInterview, chatWithPerson, compareSimulations, completeInterview, createInterview, createSimulation, createSource, deleteSimulation,
  deleteSource, effectiveStatus, getGroups, getInterviewDTO, getPerson, getSimulation, getSimulationReport, getSourceFull, getTimeline,
  listControllers, listDiscussions, listEvents, listInterviews, listPeople, listSimulations, listSources, replaySimulation, updateInterview,
} from '../engines/community/index.ts';
import { httpError, recordAudit, requireProjectRow } from './helpers.ts';

async function readSourceBody(request: FastifyRequest): Promise<{ projectId: string; interviewId?: string | null; title?: string; kind?: string; url?: string; text?: string; filename?: string; mimeType?: string; buffer?: Buffer }> {
  if (request.isMultipart && request.isMultipart()) {
    const fields: Record<string, string> = {};
    let buffer: Buffer | undefined; let filename: string | undefined; let mimeType: string | undefined;
    try {
      for await (const part of request.parts()) {
        if (part.type === 'file') {
          const buf = await part.toBuffer();
          if (part.fieldname === 'file' || !buffer) { buffer = buf; filename = part.filename; mimeType = part.mimetype; }
        } else {
          fields[part.fieldname] = String(part.value ?? '');
        }
      }
    } catch (e: any) {
      throw httpError(`Upload failed: ${String(e?.message ?? e).slice(0, 200)}`, 400, 'upload_failed');
    }
    const projectId = (fields.projectId ?? '').trim();
    if (!projectId) throw httpError('projectId is required.', 400, 'validation_error');
    return { projectId, interviewId: fields.interviewId || null, title: fields.title || undefined, kind: fields.kind || undefined, url: fields.url || undefined, text: fields.text || undefined, filename, mimeType, buffer };
  }
  const b = z.object({
    projectId: z.string().min(1), interviewId: z.string().nullable().optional(), title: z.string().max(200).optional(), kind: z.string().max(40).optional(),
    url: z.string().max(1000).optional(), text: z.string().max(2_000_000).optional(), filename: z.string().max(200).optional(), mimeType: z.string().max(120).optional(),
  }).parse(request.body ?? {});
  return b;
}

export function registerCommunityRoutes(app: FastifyInstance): void {
  // -------------------------------------------------------------------------
  // Interviews
  // -------------------------------------------------------------------------
  app.get('/api/community/interviews', async (request) => {
    const q = request.query as Record<string, string | undefined>;
    return { interviews: listInterviews(q.projectId) };
  });

  app.post('/api/community/interviews', async (request, reply) => {
    const b = z.object({ projectId: z.string().min(1), title: z.string().max(160).optional(), productDoc: z.string().max(60000).optional() }).parse(request.body ?? {});
    requireProjectRow(b.projectId);
    const result = createInterview(b);
    recordAudit(request, 'community.interview_created', 'community_interview', result.interview.id, b.projectId, { title: result.interview.title });
    reply.code(201);
    return result;
  });

  app.get('/api/community/interviews/:id', async (request) => {
    const { id: iid } = request.params as { id: string };
    const interview = getInterviewDTO(iid);
    if (!interview) throw httpError('Interview not found', 404, 'interview_not_found');
    const nextQuestion = interview.questions.find(q => !interview.answers[q.id]) ?? null;
    return { interview, nextQuestion };
  });

  app.patch('/api/community/interviews/:id', async (request) => {
    const { id: iid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM community_interviews WHERE id=?', iid);
    if (!row) throw httpError('Interview not found', 404, 'interview_not_found');
    const b = z.object({ title: z.string().max(160).optional(), productDoc: z.string().max(60000).optional(), answers: z.record(z.string().max(8000)).optional(), status: z.string().max(30).optional() }).parse(request.body ?? {});
    const result = updateInterview(iid, b);
    recordAudit(request, 'community.interview_updated', 'community_interview', iid, row.project_id, { fields: Object.keys(b) });
    return result;
  });

  app.post('/api/community/interviews/:id/answer', async (request) => {
    const { id: iid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM community_interviews WHERE id=?', iid);
    if (!row) throw httpError('Interview not found', 404, 'interview_not_found');
    const b = z.object({ questionId: z.string().min(1).max(60), answer: z.string().max(8000) }).parse(request.body ?? {});
    return answerInterview(iid, b.questionId, b.answer);
  });

  app.post('/api/community/interviews/:id/complete', async (request) => {
    const { id: iid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM community_interviews WHERE id=?', iid);
    if (!row) throw httpError('Interview not found', 404, 'interview_not_found');
    const result = completeInterview(iid);
    recordAudit(request, 'community.interview_completed', 'community_interview', iid, row.project_id, null);
    return result;
  });

  app.delete('/api/community/interviews/:id', async (request) => {
    const { id: iid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM community_interviews WHERE id=?', iid);
    if (!row) throw httpError('Interview not found', 404, 'interview_not_found');
    const { run } = await import('../db.ts');
    run('DELETE FROM community_interviews WHERE id=?', iid);
    recordAudit(request, 'community.interview_deleted', 'community_interview', iid, row.project_id, null);
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Sources
  // -------------------------------------------------------------------------
  app.get('/api/community/sources', async (request) => {
    const q = request.query as Record<string, string | undefined>;
    if (!q.projectId) throw httpError('projectId query parameter is required.', 400, 'validation_error');
    return { sources: listSources(q.projectId, q.interviewId) };
  });

  app.get('/api/community/sources/:id', async (request) => {
    const { id: sid } = request.params as { id: string };
    const source = getSourceFull(sid);
    if (!source) throw httpError('Source not found', 404, 'source_not_found');
    return { source };
  });

  app.post('/api/community/sources', async (request, reply) => {
    const input = await readSourceBody(request);
    requireProjectRow(input.projectId);
    const result = await createSource(input);
    recordAudit(request, 'community.source_created', 'community_source', result.source.id, input.projectId, { kind: result.source.kind, title: result.source.title, verified: result.source.verified });
    reply.code(201);
    return result;
  });

  app.delete('/api/community/sources/:id', async (request) => {
    const { id: sid } = request.params as { id: string };
    const row = get<any>('SELECT * FROM community_sources WHERE id=?', sid);
    if (!row) throw httpError('Source not found', 404, 'source_not_found');
    const result = deleteSource(sid);
    recordAudit(request, 'community.source_deleted', 'community_source', sid, row.project_id, null);
    return result;
  });

  // -------------------------------------------------------------------------
  // Simulations
  // -------------------------------------------------------------------------
  app.get('/api/community/simulations', async (request) => {
    const q = request.query as Record<string, string | undefined>;
    return { simulations: listSimulations({ projectId: q.projectId, status: q.status, limit: q.limit ? Number(q.limit) : undefined }) };
  });

  app.post('/api/community/simulations', async (request, reply) => {
    const body = (request.body ?? {}) as any;
    if (!body || typeof body !== 'object' || !body.projectId) throw httpError('projectId is required.', 400, 'validation_error');
    requireProjectRow(String(body.projectId));
    let result: any;
    try { result = createSimulation(body); }
    catch (e: any) { throw httpError(String(e?.message ?? e).slice(0, 500), e?.statusCode ?? 400, e?.code ?? 'simulation_create_failed', e?.details); }
    recordAudit(request, 'community.simulation_created', 'simulation', result.simulation.id, String(body.projectId), {
      populationSize: result.simulation.populationSize, mode: body.mode ?? 'product_launch', seed: result.simulation.seed, controllers: result.simulation.controllers,
    });
    reply.code(201);
    return result;
  });

  app.post('/api/community/simulations/compare', async (request, reply) => {
    const b = z.object({ simulationIds: z.array(z.string().min(1)).min(2).max(5).optional(), ids: z.array(z.string().min(1)).min(2).max(5).optional(), projectId: z.string().optional() }).parse(request.body ?? {});
    let result: any;
    try { result = compareSimulations({ simulationIds: b.simulationIds ?? b.ids, projectId: b.projectId }); }
    catch (e: any) { throw httpError(String(e?.message ?? e).slice(0, 500), e?.statusCode ?? 400, e?.code ?? 'compare_failed', e?.details); }
    recordAudit(request, 'community.simulations_compared', 'report', result.report.id, result.report.projectId, { simulationIds: result.comparison.simulationIds });
    reply.code(201);
    return result;
  });

  app.get('/api/community/simulations/:id', async (request) => {
    const { id: simId } = request.params as { id: string };
    const simulation = getSimulation(simId);
    if (!simulation) throw httpError('Simulation not found', 404, 'simulation_not_found');
    return { simulation };
  });

  app.delete('/api/community/simulations/:id', async (request) => {
    const { id: simId } = request.params as { id: string };
    const row = get<any>('SELECT * FROM simulations WHERE id=?', simId);
    if (!row) throw httpError('Simulation not found', 404, 'simulation_not_found');
    const result = deleteSimulation(simId);
    recordAudit(request, 'community.simulation_deleted', 'simulation', simId, row.project_id, null);
    return result;
  });

  app.post('/api/community/simulations/:id/cancel', async (request) => {
    const { id: simId } = request.params as { id: string };
    const row = get<any>('SELECT * FROM simulations WHERE id=?', simId);
    if (!row) throw httpError('Simulation not found', 404, 'simulation_not_found');
    const status = effectiveStatus(row);
    if (!['queued', 'running'].includes(status)) throw httpError(`Simulation is already ${status}.`, 409, 'simulation_not_active');
    const ok = row.job_id ? cancelJob(row.job_id) : false;
    recordAudit(request, 'community.simulation_cancelled', 'simulation', simId, row.project_id, null);
    return { ok, simulation: getSimulation(simId) };
  });

  app.post('/api/community/simulations/:id/replay', async (request, reply) => {
    const { id: simId } = request.params as { id: string };
    const row = get<any>('SELECT * FROM simulations WHERE id=?', simId);
    if (!row) throw httpError('Simulation not found', 404, 'simulation_not_found');
    const b = z.object({ title: z.string().max(180).optional(), seed: z.string().max(80).nullable().optional(), useGhostUsers: z.boolean().optional() }).parse(request.body ?? {});
    let result: any;
    try { result = replaySimulation(simId, { title: b.title, seed: b.seed, useGhostUsers: b.useGhostUsers }); }
    catch (e: any) { throw httpError(String(e?.message ?? e).slice(0, 500), e?.statusCode ?? 400, e?.code ?? 'replay_failed', e?.details); }
    recordAudit(request, 'community.simulation_replayed', 'simulation', result.simulation.id, row.project_id, { replayOf: simId, seed: result.simulation.seed });
    reply.code(201);
    return result;
  });

  app.get('/api/community/simulations/:id/people', async (request) => {
    const { id: simId } = request.params as { id: string };
    const q = request.query as Record<string, string | undefined>;
    return listPeople(simId, {
      page: q.page ? Number(q.page) : undefined, pageSize: q.pageSize ? Number(q.pageSize) : undefined, segment: q.segment || undefined,
      search: q.q || q.search || undefined, controller: q.controller !== undefined && q.controller !== '' ? Number(q.controller) : undefined,
      state: q.state || undefined, label: q.label || undefined,
    });
  });

  app.get('/api/community/simulations/:id/people/:personId', async (request) => {
    const { id: simId, personId } = request.params as { id: string; personId: string };
    return { person: getPerson(simId, personId) };
  });

  app.post('/api/community/simulations/:id/people/:personId/chat', async (request) => {
    const { id: simId, personId } = request.params as { id: string; personId: string };
    const b = z.object({ message: z.string().trim().min(1).max(2000) }).parse(request.body ?? {});
    const result = await chatWithPerson(simId, personId, b.message);
    return result;
  });

  app.get('/api/community/simulations/:id/events', async (request) => {
    const { id: simId } = request.params as { id: string };
    const q = request.query as Record<string, string | undefined>;
    return listEvents(simId, {
      after: q.after ? Number(q.after) : undefined, limit: q.limit ? Number(q.limit) : undefined, phase: q.phase || undefined,
      type: q.type || undefined, personId: q.personId || undefined, controller: q.controller !== undefined && q.controller !== '' ? Number(q.controller) : undefined,
      order: q.order,
    });
  });

  app.get('/api/community/simulations/:id/timeline', async (request) => {
    const { id: simId } = request.params as { id: string };
    return getTimeline(simId);
  });

  app.get('/api/community/simulations/:id/discussions', async (request) => {
    const { id: simId } = request.params as { id: string };
    return listDiscussions(simId);
  });

  app.get('/api/community/simulations/:id/controllers', async (request) => {
    const { id: simId } = request.params as { id: string };
    return listControllers(simId);
  });

  app.get('/api/community/simulations/:id/groups', async (request) => {
    const { id: simId } = request.params as { id: string };
    return getGroups(simId);
  });

  app.get('/api/community/simulations/:id/report', async (request, reply) => {
    const { id: simId } = request.params as { id: string };
    const report = getSimulationReport(simId) as any;
    if (!report.available) {
      const q = request.query as Record<string, string | undefined>;
      if (q.strict === '1') throw httpError(report.message ?? 'Report is not available yet.', 409, 'report_not_ready');
      reply.header('cache-control', 'no-store');
    }
    return report;
  });

  app.get('/api/community/simulations/:id/report/export', async (request, reply) => {
    const { id: simId } = request.params as { id: string };
    const q = request.query as Record<string, string | undefined>;
    const report = getSimulationReport(simId) as any;
    if (!report.available) throw httpError(report.message ?? 'Report is not available yet.', 409, 'report_not_ready');
    const format = (q.format ?? 'md').toLowerCase();
    if (format === 'json') {
      reply.header('content-type', 'application/json; charset=utf-8');
      return reply.send(JSON.stringify({ title: report.title, simulationId: simId, generatedAt: report.createdAt, summary: report.summary, content: report.content, markdown: report.markdown }, null, 2));
    }
    if (format === 'content') return report;
    reply.header('content-type', 'text/markdown; charset=utf-8');
    reply.header('content-disposition', `${q.download === '1' ? 'attachment' : 'inline'}; filename="community-report-${simId}.md"`);
    return reply.send(report.markdown);
  });
}
