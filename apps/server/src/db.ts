import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.ts';

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
export const raw = new DatabaseSync(config.dbPath);
raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

export function initDb(): void {
  raw.exec(`
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'owner', created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS api_tokens (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL, prefix TEXT NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT);
  CREATE TABLE IF NOT EXISTS ai_providers (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, base_url TEXT, api_key_enc TEXT, default_model TEXT, models_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS model_routes (task TEXT PRIMARY KEY, provider_id TEXT, model TEXT, fallback_provider_id TEXT, fallback_model TEXT, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', repo_url TEXT, local_repo_path TEXT, app_url TEXT, tech_stack TEXT NOT NULL DEFAULT '[]', environment TEXT NOT NULL DEFAULT 'development', deployment_info TEXT NOT NULL DEFAULT '', target_audience TEXT NOT NULL DEFAULT '', documentation TEXT NOT NULL DEFAULT '', ai_config_json TEXT NOT NULL DEFAULT '{}', connected_modules_json TEXT NOT NULL DEFAULT '["review","ghost","security","community"]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, project_id TEXT, module TEXT NOT NULL, type TEXT NOT NULL, status TEXT NOT NULL, progress REAL NOT NULL DEFAULT 0, message TEXT, payload_json TEXT NOT NULL DEFAULT '{}', result_json TEXT, error TEXT, created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT, cancel_requested INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 1, timeout_ms INTEGER NOT NULL DEFAULT 600000);
  CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_jobs_project ON jobs(project_id, created_at);
  CREATE TABLE IF NOT EXISTS job_events (id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL, seq INTEGER NOT NULL, level TEXT NOT NULL DEFAULT 'info', type TEXT NOT NULL DEFAULT 'log', message TEXT NOT NULL, data_json TEXT, created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_job_events_job ON job_events(job_id, seq);
  CREATE TABLE IF NOT EXISTS findings (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, module TEXT NOT NULL, job_id TEXT, title TEXT NOT NULL, severity TEXT NOT NULL, confidence TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', category TEXT NOT NULL DEFAULT 'general', file_path TEXT, line INTEGER, endpoint TEXT, description TEXT NOT NULL, impact TEXT, remediation TEXT, evidence_ids_json TEXT NOT NULL DEFAULT '[]', details_json TEXT NOT NULL DEFAULT '{}', correlation_key TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_findings_project ON findings(project_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_findings_module ON findings(project_id, module, severity);
  CREATE TABLE IF NOT EXISTS evidence (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, job_id TEXT, module TEXT NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL, mime_type TEXT NOT NULL, file_path TEXT, sha256 TEXT NOT NULL, size_bytes INTEGER NOT NULL DEFAULT 0, metadata_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_evidence_job ON evidence(job_id);
  CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, module TEXT NOT NULL, job_id TEXT, title TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'module', summary TEXT NOT NULL DEFAULT '', content_json TEXT NOT NULL DEFAULT '{}', markdown TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_reports_project ON reports(project_id, created_at);
  CREATE TABLE IF NOT EXISTS recommendations (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, source_report_id TEXT, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', priority TEXT NOT NULL DEFAULT 'medium', status TEXT NOT NULL DEFAULT 'open', module TEXT NOT NULL DEFAULT 'platform', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, project_id TEXT, action TEXT NOT NULL, entity_type TEXT, entity_id TEXT, metadata_json TEXT NOT NULL DEFAULT '{}', ip TEXT, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS review_cache (cache_key TEXT PRIMARY KEY, value_json TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS github_connections (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL, repo_full_name TEXT NOT NULL, token_enc TEXT, webhook_secret_enc TEXT, auto_review INTEGER NOT NULL DEFAULT 1, last_synced_at TEXT, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS review_runs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, job_id TEXT, connection_id TEXT, source TEXT NOT NULL DEFAULT 'local', repo TEXT, pr_number INTEGER, command TEXT NOT NULL DEFAULT 'review', status TEXT NOT NULL DEFAULT 'queued', summary TEXT, head_sha TEXT, base_sha TEXT, config_json TEXT NOT NULL DEFAULT '{}', github_review_id TEXT, posted_at TEXT, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS personas (id TEXT PRIMARY KEY, project_id TEXT, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', background TEXT NOT NULL DEFAULT '', age INTEGER, interests_json TEXT NOT NULL DEFAULT '[]', tech_familiarity TEXT NOT NULL DEFAULT 'medium', goals_json TEXT NOT NULL DEFAULT '[]', preferences_json TEXT NOT NULL DEFAULT '[]', expectations_json TEXT NOT NULL DEFAULT '[]', experience TEXT NOT NULL DEFAULT '', behaviors_json TEXT NOT NULL DEFAULT '[]', accessibility_needs TEXT NOT NULL DEFAULT '', is_preset INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS ghost_runs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, job_id TEXT, persona_id TEXT, name TEXT NOT NULL, objective TEXT NOT NULL, start_url TEXT NOT NULL, allowed_domains_json TEXT NOT NULL DEFAULT '[]', boundaries TEXT NOT NULL DEFAULT '', max_steps INTEGER NOT NULL DEFAULT 20, mode TEXT NOT NULL DEFAULT 'auto', status TEXT NOT NULL DEFAULT 'queued', summary TEXT, result_json TEXT, started_at TEXT, finished_at TEXT, created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_ghost_project ON ghost_runs(project_id, created_at);
  CREATE TABLE IF NOT EXISTS security_assessments (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, job_id TEXT, name TEXT NOT NULL, scope_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', phase TEXT NOT NULL DEFAULT 'created', risk_approved INTEGER NOT NULL DEFAULT 0, approved_by TEXT, summary TEXT, coverage_json TEXT NOT NULL DEFAULT '{}', started_at TEXT, finished_at TEXT, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS community_interviews (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT 'Product discovery', status TEXT NOT NULL DEFAULT 'in_progress', answers_json TEXT NOT NULL DEFAULT '{}', messages_json TEXT NOT NULL DEFAULT '[]', product_doc TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS community_sources (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, interview_id TEXT, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'document', url TEXT, file_path TEXT, mime_type TEXT, size_bytes INTEGER NOT NULL DEFAULT 0, extracted_text TEXT NOT NULL DEFAULT '', verified INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS simulations (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, job_id TEXT, interview_id TEXT, title TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'product_launch', status TEXT NOT NULL DEFAULT 'queued', population_size INTEGER NOT NULL DEFAULT 100, configuration_json TEXT NOT NULL DEFAULT '{}', research_json TEXT NOT NULL DEFAULT '{}', summary TEXT, deadline_at TEXT, started_at TEXT, finished_at TEXT, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS simulated_people (id TEXT PRIMARY KEY, simulation_id TEXT NOT NULL, ordinal INTEGER NOT NULL, name TEXT NOT NULL, age INTEGER NOT NULL, gender TEXT NOT NULL DEFAULT '', background TEXT NOT NULL DEFAULT '', personality_json TEXT NOT NULL DEFAULT '{}', interests_json TEXT NOT NULL DEFAULT '[]', tech_familiarity TEXT NOT NULL DEFAULT 'medium', digital_habits TEXT NOT NULL DEFAULT '', goals_json TEXT NOT NULL DEFAULT '[]', preferences_json TEXT NOT NULL DEFAULT '[]', expectations_json TEXT NOT NULL DEFAULT '[]', frustrations_json TEXT NOT NULL DEFAULT '[]', adoption_state TEXT NOT NULL DEFAULT 'unaware', adoption_stage TEXT NOT NULL DEFAULT 'pre_launch', opinion_score INTEGER NOT NULL DEFAULT 0, opinion_label TEXT NOT NULL DEFAULT 'neutral', trust_score INTEGER NOT NULL DEFAULT 50, awareness INTEGER NOT NULL DEFAULT 0, controller_index INTEGER NOT NULL DEFAULT 1, segment TEXT NOT NULL DEFAULT '', memory_json TEXT NOT NULL DEFAULT '[]', relationships_json TEXT NOT NULL DEFAULT '[]', state_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_people_sim ON simulated_people(simulation_id, ordinal);
  CREATE INDEX IF NOT EXISTS idx_people_controller ON simulated_people(simulation_id, controller_index);
  CREATE TABLE IF NOT EXISTS simulation_events (id INTEGER PRIMARY KEY AUTOINCREMENT, simulation_id TEXT NOT NULL, seq INTEGER NOT NULL, simulated_minute INTEGER NOT NULL DEFAULT 0, phase TEXT NOT NULL, type TEXT NOT NULL, actor_person_id TEXT, controller_index INTEGER, title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', data_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_sim_events ON simulation_events(simulation_id, seq);
  CREATE TABLE IF NOT EXISTS discussions (id TEXT PRIMARY KEY, simulation_id TEXT NOT NULL, seq INTEGER NOT NULL, topic TEXT NOT NULL, participant_ids_json TEXT NOT NULL DEFAULT '[]', controller_index INTEGER, title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', stance_a TEXT NOT NULL DEFAULT '', stance_b TEXT NOT NULL DEFAULT '', outcome TEXT NOT NULL DEFAULT '', messages_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_discussions_sim ON discussions(simulation_id, seq);
  CREATE TABLE IF NOT EXISTS simulation_controllers (id TEXT PRIMARY KEY, simulation_id TEXT NOT NULL, controller_index INTEGER NOT NULL, person_from INTEGER NOT NULL, person_to INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'initializing', summary TEXT NOT NULL DEFAULT '', events_count INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS simulation_relationships (id TEXT PRIMARY KEY, simulation_id TEXT NOT NULL, from_person_id TEXT NOT NULL, to_person_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'acquaintance', strength REAL NOT NULL DEFAULT 0.4, interactions INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_relationships_sim ON simulation_relationships(simulation_id, from_person_id);
  CREATE TABLE IF NOT EXISTS browser_relay_sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, project_id TEXT, label TEXT NOT NULL DEFAULT '', pair_code_hash TEXT, pair_code_expires_at TEXT, token_hash TEXT, status TEXT NOT NULL DEFAULT 'awaiting', browser_json TEXT NOT NULL DEFAULT '{}', tab_info_json TEXT NOT NULL DEFAULT '{}', last_seen_at TEXT, connected_at TEXT, expires_at TEXT, created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_relay_user ON browser_relay_sessions(user_id, created_at);
  CREATE TABLE IF NOT EXISTS oauth_clients (id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris_json TEXT NOT NULL DEFAULT '[]', token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none', secret_hash TEXT, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS oauth_codes (code_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, user_id TEXT NOT NULL, redirect_uri TEXT NOT NULL, scope TEXT NOT NULL DEFAULT 'mcp:tools', code_challenge TEXT NOT NULL, code_challenge_method TEXT NOT NULL DEFAULT 'S256', resource TEXT, expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS oauth_grants (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, client_id TEXT NOT NULL, scope TEXT NOT NULL DEFAULT 'mcp:tools', created_at TEXT NOT NULL, revoked_at TEXT);
  CREATE TABLE IF NOT EXISTS oauth_refresh_tokens (id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, grant_id TEXT NOT NULL, client_id TEXT NOT NULL, user_id TEXT NOT NULL, scope TEXT NOT NULL DEFAULT 'mcp:tools', expires_at TEXT NOT NULL, revoked_at TEXT, created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_oauth_refresh_grant ON oauth_refresh_tokens(grant_id);
  `);
  // Lightweight migrations for databases created by earlier builds.
  const ensureColumn = (table: string, column: string, ddl: string) => {
    try {
      const cols = raw.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
      if (!cols.some(c => c.name === column)) raw.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
    } catch { /* table may not exist yet */ }
  };
  ensureColumn('discussions', 'messages_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('simulated_people', 'chat_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('ghost_runs', 'browser_mode', "TEXT NOT NULL DEFAULT 'auto'");
  ensureColumn('ghost_runs', 'relay_session_id', 'TEXT');
  // OAuth-issued MCP access tokens share the api_tokens table so they are listed and revocable in Settings.
  ensureColumn('api_tokens', 'expires_at', 'TEXT');
  ensureColumn('api_tokens', 'oauth_client_id', 'TEXT');
  ensureColumn('api_tokens', 'oauth_grant_id', 'TEXT');
  ensureColumn('api_tokens', 'scope', 'TEXT');
  try { raw.exec('CREATE INDEX IF NOT EXISTS idx_api_tokens_grant ON api_tokens(oauth_grant_id)'); } catch { /* ignore */ }
}

export function all<T = any>(sql: string, ...params: any[]): T[] {
  return raw.prepare(sql).all(...(params as SQLInputValue[])) as T[];
}
export function get<T = any>(sql: string, ...params: any[]): T | undefined {
  return raw.prepare(sql).get(...(params as SQLInputValue[])) as T | undefined;
}
export function run(sql: string, ...params: any[]): { changes: number; lastInsertRowid: number | bigint } {
  const r = raw.prepare(sql).run(...(params as SQLInputValue[]));
  return { changes: Number(r.changes), lastInsertRowid: r.lastInsertRowid };
}
export function tx<T>(fn: () => T): T {
  raw.exec('BEGIN IMMEDIATE');
  try { const out = fn(); raw.exec('COMMIT'); return out; } catch (e) { raw.exec('ROLLBACK'); throw e; }
}
export function insert(table: string, row: Record<string, unknown>): void {
  const keys = Object.keys(row);
  run(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`, ...keys.map(k => row[k]));
}
export function updateRow(table: string, idVal: string, patch: Record<string, unknown>, idCol = 'id'): void {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  run(`UPDATE ${table} SET ${keys.map(k => `${k}=?`).join(',')} WHERE ${idCol}=?`, ...keys.map(k => patch[k]), idVal);
}
export function audit(entry: { userId?: string | null; projectId?: string | null; action: string; entityType?: string; entityId?: string; metadata?: unknown; ip?: string }): void {
  try {
    run('INSERT INTO audit_log (user_id, project_id, action, entity_type, entity_id, metadata_json, ip, created_at) VALUES (?,?,?,?,?,?,?,?)',
      entry.userId ?? null, entry.projectId ?? null, entry.action, entry.entityType ?? null, entry.entityId ?? null, JSON.stringify(entry.metadata ?? {}), entry.ip ?? null, new Date().toISOString());
  } catch { /* audit must never crash the request */ }
}
