export function fmtDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function fmtFullDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function timeAgo(iso?: string | null): string {
  if (!iso) return '—';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '—';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function fmtNumber(n: unknown, digits = 1): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  return n.toLocaleString(undefined, { maximumFractionDigits: digits });
}

export function fmtBytes(n?: number | null): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function fmtDuration(ms?: number | null): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)} s`;
  const m = Math.floor(s / 60);
  const rem = Math.round(s % 60);
  return `${m}m ${rem}s`;
}

export function fmtPct(n: unknown, digits = 1): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  return `${n.toFixed(digits)}%`;
}

export const MODULE_LABELS: Record<string, string> = {
  review: 'Review', ghost: 'Ghost Users', security: 'Security', community: 'Community', platform: 'Platform',
};

export function moduleLabel(m?: string | null): string {
  return (m && MODULE_LABELS[m]) || m || '—';
}

export function titleCase(s?: string | null): string {
  if (!s) return '—';
  return s.replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'timed_out', 'interrupted', 'stopped']);
export function isTerminal(status?: string | null): boolean {
  return Boolean(status && TERMINAL.has(status));
}

export function statusTone(status?: string | null): 'ok' | 'warn' | 'bad' | 'info' | 'muted' | 'running' {
  switch (status) {
    case 'completed': case 'connected': case 'fixed': case 'tested': case 'verified': case 'open': return 'ok';
    case 'running': case 'queued': case 'in_progress': case 'awaiting_approval': case 'needs_verification': case 'connecting': return 'running';
    case 'failed': case 'error': case 'critical': case 'rejected': case 'false_positive': case 'not_reproducible': case 'stopped': return 'bad';
    case 'cancelled': case 'timed_out': case 'interrupted': case 'partial': case 'expired': case 'disconnected': return 'warn';
    case 'high': case 'medium': case 'likely': case 'potential': return 'warn';
    default: return 'muted';
  }
}

export function severityClass(sev?: string | null): string {
  return `sev sev-${sev || 'info'}`;
}

export function safeJson<T = any>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try { return JSON.parse(s) as T; } catch { return fallback; }
}

export function downloadText(filename: string, text: string, mime = 'text/plain') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
