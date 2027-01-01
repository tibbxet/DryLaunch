export const MODULES = ['review', 'ghost', 'security', 'community', 'platform'] as const;
export type ModuleId = (typeof MODULES)[number];

export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;
export type Severity = (typeof SEVERITIES)[number];
export const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

export const FINDING_STATUSES = ['open', 'in_progress', 'fixed', 'rejected', 'needs_verification'] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];

export const CONFIDENCES = ['confirmed', 'likely', 'potential', 'not_reproducible', 'false_positive'] as const;
export type Confidence = (typeof CONFIDENCES)[number];

export const JOB_STATUSES = ['queued', 'running', 'completed', 'failed', 'cancelled', 'timed_out', 'interrupted'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const AI_TASKS = [
  'review', 'review_ask', 'browser_agent', 'security_plan', 'security_analysis',
  'security_report', 'community_controller', 'community_chat', 'research', 'report', 'general',
] as const;
export type AiTask = (typeof AI_TASKS)[number];

export const PROVIDER_KINDS = ['openai', 'anthropic', 'gemini', 'ollama', 'openai_compatible'] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

export const TASK_LABELS: Record<AiTask, string> = {
  review: 'Code review',
  review_ask: 'Review Q&A and descriptions',
  browser_agent: 'Browser testing agent',
  security_plan: 'Security planning and validation',
  security_analysis: 'Security analysis',
  security_report: 'Security report writing',
  community_controller: 'Community controllers',
  community_chat: 'Persona chat',
  research: 'Research and extraction',
  report: 'Report generation',
  general: 'General purpose',
};

export interface JobDTO {
  id: string; projectId: string | null; module: ModuleId; type: string; status: JobStatus;
  progress: number; message: string | null; result: unknown; error: string | null;
  createdAt: string; startedAt: string | null; finishedAt: string | null;
  cancelRequested?: boolean; meta?: unknown;
}

export interface FindingDTO {
  id: string; projectId: string; module: ModuleId; jobId: string | null;
  title: string; severity: Severity; confidence: Confidence; status: FindingStatus;
  category: string; filePath: string | null; line: number | null; endpoint: string | null;
  description: string; impact: string | null; remediation: string | null;
  evidenceIds: string[]; details: Record<string, unknown>; correlationKey: string | null;
  createdAt: string; updatedAt: string;
}

export interface EvidenceDTO {
  id: string; projectId: string; jobId: string | null; module: ModuleId;
  kind: string; label: string; mimeType: string; path: string | null; sha256: string;
  sizeBytes: number; metadata: Record<string, unknown>; createdAt: string;
}

export interface ScopeConfig {
  targetUrl: string;
  authorizedDomains: string[];
  apiEndpoints: string[];
  environment: 'test' | 'staging' | 'production';
  excludedPaths: string[];
  testAccounts: { label: string; email?: string; password?: string; username?: string; role?: string }[];
  authenticationMethods: string[];
  permissions: string[];
  allowedTechniques: string[];
  approvedRiskyTechniques: string[];
  timeBudgetMinutes: number;
  requestBudget: number;
  authorized: boolean;
  authorizedBy?: string;
}

export const TECHNIQUES: { id: string; label: string; risky: boolean; description: string }[] = [
  { id: 'recon', label: 'Reconnaissance', risky: false, description: 'Crawl in-scope pages, forms, scripts and API references.' },
  { id: 'headers', label: 'Security headers & cookies', risky: false, description: 'Inspect response headers, CSP, HSTS and cookie flags.' },
  { id: 'exposure', label: 'Sensitive file exposure', risky: false, description: 'GET a bounded list of common sensitive paths.' },
  { id: 'tls', label: 'Transport configuration', risky: false, description: 'Inspect HTTPS availability and redirect behavior.' },
  { id: 'cors', label: 'CORS policy', risky: false, description: 'Send controlled Origin headers to detect permissive CORS.' },
  { id: 'csrf', label: 'CSRF protections', risky: false, description: 'Inspect state-changing forms for anti-CSRF tokens.' },
  { id: 'xss', label: 'Reflected input handling', risky: true, description: 'Send harmless unique markers and check for unescaped reflection.' },
  { id: 'sqli', label: 'SQL injection indicators', risky: true, description: 'Send bounded quote probes and compare error indicators.' },
  { id: 'auth_ratelimit', label: 'Login rate limiting', risky: true, description: 'Bounded failed logins against an explicitly supplied test account.' },
  { id: 'open_redirect', label: 'Open redirects', risky: true, description: 'Test redirect parameters with inert external destination markers.' },
];

export const SEVERITY_META: Record<Severity, { label: string; color: string }> = {
  critical: { label: 'Critical', color: '#b42318' }, high: { label: 'High', color: '#d9480f' },
  medium: { label: 'Medium', color: '#b7791f' }, low: { label: 'Low', color: '#2b6cb0' }, info: { label: 'Info', color: '#667085' },
};

export const API_MCP_TOOLS = ['ghost_list_personas', 'ghost_request_test', 'ghost_get_test', 'ghost_list_tests'] as const;
