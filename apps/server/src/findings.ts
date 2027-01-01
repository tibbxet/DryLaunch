import { all, get, insert, run, updateRow } from './db.ts';
import { id, now, redact } from './util.ts';
import { SEVERITIES, SEVERITY_ORDER, type Confidence, type FindingStatus, type ModuleId, type Severity } from '@drylaunch/shared';

export interface CreateFindingInput {
  projectId: string; module: ModuleId; jobId?: string | null; title: string; severity: Severity; confidence: Confidence;
  category?: string; filePath?: string | null; line?: number | null; endpoint?: string | null;
  description: string; impact?: string | null; remediation?: string | null;
  evidenceIds?: string[]; details?: Record<string, unknown>; correlationKey?: string | null;
  status?: FindingStatus;
}

export function findingRowToDTO(r: any) {
  return {
    id: r.id, projectId: r.project_id, module: r.module, jobId: r.job_id, title: r.title,
    severity: r.severity, confidence: r.confidence, status: r.status, category: r.category,
    filePath: r.file_path, line: r.line, endpoint: r.endpoint, description: r.description, impact: r.impact,
    remediation: r.remediation, evidenceIds: JSON.parse(r.evidence_ids_json || '[]'),
    details: JSON.parse(r.details_json || '{}'), correlationKey: r.correlation_key,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

export function createFinding(input: CreateFindingInput) {
  if (!SEVERITIES.includes(input.severity)) throw new Error(`Invalid severity: ${input.severity}`);
  const fId = id('fnd');
  const t = now();
  const evidenceIds = (input.evidenceIds ?? []).filter(Boolean);
  insert('findings', {
    id: fId, project_id: input.projectId, module: input.module, job_id: input.jobId ?? null,
    title: redact(input.title).slice(0, 500), severity: input.severity, confidence: input.confidence,
    status: input.status ?? 'open', category: input.category ?? 'general', file_path: input.filePath ?? null,
    line: input.line ?? null, endpoint: input.endpoint ?? null, description: redact(input.description),
    impact: input.impact ? redact(input.impact) : null, remediation: input.remediation ? redact(input.remediation) : null,
    evidence_ids_json: JSON.stringify(evidenceIds), details_json: JSON.stringify(input.details ?? {}),
    correlation_key: input.correlationKey ?? null, created_at: t, updated_at: t,
  });
  return findingRowToDTO(get('SELECT * FROM findings WHERE id=?', fId));
}

export function listFindings(filter: { projectId?: string; module?: string; severity?: string; status?: string; confidence?: string; jobId?: string; limit?: number }) {
  const where: string[] = []; const params: any[] = [];
  for (const [key, col] of [['projectId', 'project_id'], ['module', 'module'], ['severity', 'severity'], ['status', 'status'], ['confidence', 'confidence'], ['jobId', 'job_id']] as const) {
    const v = (filter as any)[key];
    if (v) { where.push(`${col}=?`); params.push(v); }
  }
  const sql = `SELECT * FROM findings ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ?`;
  const rows = all(sql, ...params, Math.min(filter.limit ?? 500, 2000)).map(findingRowToDTO);
  return rows.sort((a, b) => (SEVERITY_ORDER[a.severity as Severity] - SEVERITY_ORDER[b.severity as Severity]) || b.createdAt.localeCompare(a.createdAt));
}

export function updateFinding(fId: string, patch: { status?: FindingStatus; title?: string; description?: string; severity?: Severity }) {
  const fields: Record<string, unknown> = {};
  if (patch.status) fields.status = patch.status;
  if (patch.title) fields.title = redact(patch.title);
  if (patch.description) fields.description = redact(patch.description);
  if (patch.severity) fields.severity = patch.severity;
  fields.updated_at = now();
  updateRow('findings', fId, fields);
  const row = get('SELECT * FROM findings WHERE id=?', fId);
  return row ? findingRowToDTO(row) : null;
}

export function dedupeKey(f: { filePath?: string | null; line?: number | null; title: string; category?: string }) {
  return `${f.filePath ?? ''}:${f.line ?? 0}:${(f.category ?? '')}:${f.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
}

export function findingCounts(projectId?: string) {
  const rows = projectId
    ? all('SELECT severity, status, module, confidence, COUNT(*) as n FROM findings WHERE project_id=? GROUP BY severity, status, module, confidence', projectId)
    : all('SELECT severity, status, module, confidence, COUNT(*) as n FROM findings GROUP BY severity, status, module, confidence');
  return rows;
}

export function retestFinding(fId: string): { finding: any; module: string; projectId: string } | null {
  const row = get('SELECT * FROM findings WHERE id=?', fId);
  if (!row) return null;
  run('UPDATE findings SET status=?, updated_at=? WHERE id=?', 'needs_verification', now(), fId);
  return { finding: findingRowToDTO(get('SELECT * FROM findings WHERE id=?', fId)), module: row.module, projectId: row.project_id };
}
