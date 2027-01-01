import fs from 'node:fs';
import path from 'node:path';
import { all, get, insert } from './db.ts';
import { config } from './config.ts';
import { id, now, redact, redactObject, sha256, writeEvidenceFile } from './util.ts';
import type { ModuleId } from '@drylaunch/shared';

export interface AddEvidenceInput {
  projectId: string; jobId?: string | null; module: ModuleId; kind: string; label: string;
  mimeType?: string; data?: Buffer | string; filename?: string; relDir?: string;
  existingAbsPath?: string; metadata?: Record<string, unknown>;
}

export function evidenceRowToDTO(r: any) {
  return {
    id: r.id, projectId: r.project_id, jobId: r.job_id, module: r.module, kind: r.kind, label: r.label,
    mimeType: r.mime_type, path: r.file_path, sha256: r.sha256, sizeBytes: r.size_bytes,
    metadata: JSON.parse(r.metadata_json || '{}'), createdAt: r.created_at,
  };
}

export function addEvidence(input: AddEvidenceInput) {
  const evId = id('ev');
  const isText = (input.mimeType ?? 'text/plain').startsWith('text/') || (input.mimeType ?? '').includes('json') || (input.mimeType ?? '').includes('javascript');
  const dir = input.relDir || `${input.projectId}/${input.module}/${evId}`;
  const filename = input.filename || `${input.kind}.${isText ? 'txt' : 'bin'}`;
  let stored: { relPath: string; absPath: string; sha: string; size: number };
  const metadata = redactObject(input.metadata ?? {});
  if (input.existingAbsPath) {
    const buf = fs.readFileSync(input.existingAbsPath);
    stored = writeEvidenceFile(dir, filename, buf);
  } else {
    const rawData = input.data ?? '';
    const data = isText ? redact(typeof rawData === 'string' ? rawData : rawData.toString('utf8')) : rawData;
    stored = writeEvidenceFile(dir, filename, data);
  }
  insert('evidence', {
    id: evId, project_id: input.projectId, job_id: input.jobId ?? null, module: input.module, kind: input.kind,
    label: input.label.slice(0, 240), mime_type: input.mimeType ?? 'text/plain', file_path: stored.relPath,
    sha256: stored.sha, size_bytes: stored.size, metadata_json: JSON.stringify(metadata), created_at: now(),
  });
  return evidenceRowToDTO(get('SELECT * FROM evidence WHERE id=?', evId));
}

export function addJsonEvidence(input: Omit<AddEvidenceInput, 'mimeType' | 'filename' | 'data'> & { data: unknown }) {
  const text = typeof input.data === 'string' ? input.data : JSON.stringify(input.data, null, 2);
  return addEvidence({ ...input, mimeType: 'application/json', filename: `${input.kind}.json`, data: text });
}

export function listEvidenceByJob(jobId: string) {
  return all('SELECT * FROM evidence WHERE job_id=? ORDER BY created_at ASC', jobId).map(evidenceRowToDTO);
}

export function listEvidenceByIds(ids: string[]) {
  if (!ids.length) return [];
  return all(`SELECT * FROM evidence WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids).map(evidenceRowToDTO);
}

export function readEvidence(idVal: string): { dto: ReturnType<typeof evidenceRowToDTO>; absPath: string; exists: boolean } | null {
  const row = get('SELECT * FROM evidence WHERE id=?', idVal);
  if (!row) return null;
  const absPath = path.join(config.evidenceDir, row.file_path);
  return { dto: evidenceRowToDTO(row), absPath: path.resolve(absPath).startsWith(path.resolve(config.evidenceDir)) ? absPath : '', exists: fs.existsSync(absPath) };
}

export function evidenceSha(data: string | Buffer) { return sha256(data); }
