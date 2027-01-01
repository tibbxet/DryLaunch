import React, { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, FileJson, FileText, ShieldAlert, ShieldCheck, Square, Trash2 } from '../components/icons';
import { useApp, useLoad } from '../state';
import { api } from '../lib/api';
import { PageHeader } from '../components/Layout';
import { Badge, Button, Card, ConfirmButton, ErrorBanner, Field, InfoBanner, Input, KV, Modal, ProgressBar, Spinner, StatusBadge, Tabs } from '../components/ui';
import { fmtDate, fmtDuration, isTerminal, statusTone, titleCase } from '../lib/format';

export function SecurityDetailPage() {
  const { assessmentId } = useParams<{ assessmentId: string }>();
  const navigate = useNavigate();
  const { toast, user } = useApp();
  const { data, loading, error, reload } = useLoad<any>(() => api(`/api/security/assessments/${assessmentId}`), [assessmentId], { pollMs: 1200 });
  const [approver, setApprover] = useState(user ? `${user.name} <${user.email}>` : '');
  const [approving, setApproving] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [tab, setTab] = useState('overview');
  const [jsonView, setJsonView] = useState<{ label: string; data: any } | null>(null);
  const [jsonLoading, setJsonLoading] = useState(false);

  const a = data?.assessment;
  if (loading && !a) return <div className="panel-pad"><Spinner label="Loading assessment…" /></div>;
  if (error && !a) return <ErrorBanner error={error} onRetry={reload} />;
  if (!a) return null;
  const active = !isTerminal(a.status);
  const coverage = a.coverage ?? {};
  const techs: any[] = coverage.techniques ?? [];
  const positives: any[] = a.positives ?? [];
  const findings: any[] = a.findings ?? [];
  const evidence: any[] = a.evidence ?? [];
  const sevCount = (s: string) => findings.filter(f => f.severity === s).length;
  const awaiting = a.phase === 'awaiting_approval' && !a.riskApproved;
  const risky = (a.scope?.allowedTechniques ?? []).filter((t: string) => techs.find(x => x.id === t && x.risky));

  const approve = async () => {
    setApproving(true);
    try { await api(`/api/security/assessments/${assessmentId}/approve`, { body: { approver: approver.trim() || undefined } }); toast('ok', 'Active techniques approved. Assessment resuming.'); await reload(); }
    catch (e: any) { toast('error', e?.message ?? 'Approval failed'); }
    finally { setApproving(false); }
  };
  const stop = async () => {
    setStopping(true);
    try { await api(`/api/security/assessments/${assessmentId}/stop`, { method: 'POST' }); toast('info', 'Stopping assessment. Partial results and report are preserved.'); await reload(); }
    catch (e: any) { toast('error', e?.message ?? 'Stop failed'); }
    finally { setStopping(false); }
  };
  const remove = async () => { try { await api(`/api/security/assessments/${assessmentId}`, { method: 'DELETE' }); toast('ok', 'Assessment deleted.'); navigate('/security'); } catch (e: any) { toast('error', e?.message ?? 'Delete failed'); } };
  const viewJson = async (ev: any) => {
    setJsonLoading(true); setJsonView({ label: ev.label, data: null });
    try { const res = await fetch(`/api/evidence/${ev.id}/content`, { credentials: 'same-origin' }); const text = await res.text(); let parsed: any; try { parsed = JSON.parse(text); } catch { parsed = text; } setJsonView({ label: ev.label, data: parsed }); }
    catch (e: any) { setJsonView({ label: ev.label, data: { error: e?.message ?? 'Could not load' } }); }
    finally { setJsonLoading(false); }
  };

  return (
    <>
      <PageHeader back={{ to: '/security', label: 'Security assessments' }} eyebrow={<><span className="mono">{a.id}</span>{a.jobId ? <> · job <span className="mono">{a.jobId}</span></> : null}</>}
        title={a.name} sub={<span className="mono">{a.scope?.targetUrl}</span>}
        actions={<>
          {a.reportId ? <Button variant="secondary" onClick={() => navigate(`/reports/${a.reportId}`)}><FileText size={15} /> Open report</Button> : null}
          {active ? <Button variant="secondary" onClick={stop} loading={stopping}><Square size={13} /> Stop</Button> : null}
          {!active ? <ConfirmButton size="md" confirmLabel="Delete assessment?" onConfirm={remove}><Trash2 size={14} /> Delete</ConfirmButton> : null}
        </>} />

      {a.status === 'failed' ? <div className="banner banner-error"><AlertTriangle size={16} /><div className="banner-text">{a.job?.error || 'The assessment failed.'}</div></div> : null}
      {a.status === 'cancelled' ? <InfoBanner tone="warn">This assessment was stopped. Partial results, evidence and a partial report are preserved.</InfoBanner> : null}

      {awaiting ? (
        <div className="approval-card">
          <div className="approval-card-head"><span className="approval-ico"><ShieldAlert size={22} /></span><div><h3>Human approval required before active testing</h3><p>The passive checks have finished. These active techniques send test inputs to <span className="mono">{a.scope?.targetUrl}</span> and will only run after an explicit approval:</p></div></div>
          <div className="approval-list">
            {risky.map((id: string) => { const t = techs.find(x => x.id === id); return <div key={id} className="approval-item"><Badge tone="warn">{t?.label ?? id}</Badge><span className="small muted">{t?.detail || 'Awaiting approval.'}</span></div>; })}
            {risky.length === 0 ? <div className="small muted">Active techniques are enabled in scope; confirm below to continue.</div> : null}
          </div>
          <div className="approval-form">
            <Field label="Approved by" hint="Recorded in the audit log and report."><Input value={approver} onChange={e => setApprover(e.target.value)} /></Field>
            <Button variant="primary" onClick={approve} loading={approving}><ShieldCheck size={15} /> Approve active techniques</Button>
            <Button variant="secondary" onClick={stop} loading={stopping}>Stop instead</Button>
          </div>
        </div>
      ) : null}

      {active && !awaiting ? (
        <Card>
          <div className="run-progress-head">
            <StatusBadge status={a.status} label={a.phase ? a.phase.replace(/_/g, ' ') : titleCase(a.status)} />
            <span>{a.job?.message || 'Working…'}</span><span className="mono">{a.job?.progress ?? 0}%</span>
          </div>
          <ProgressBar value={a.job?.progress ?? 0} />
          <div className="small muted" style={{ marginTop: 8 }}>Requests used: {coverage.requestsUsed ?? 0} / {coverage.requestsBudget ?? a.scope?.requestBudget ?? '—'}</div>
        </Card>
      ) : null}

      {a.riskApproved ? <div className="browser-note"><Badge tone="ok"><ShieldCheck size={11} /> Risk approved</Badge><span>Active techniques approved by {a.approvedBy || 'reviewer'}.{a.startedAt && a.finishedAt ? ` Assessment took ${fmtDuration(new Date(a.finishedAt).getTime() - new Date(a.startedAt).getTime())}.` : ''}</span></div> : null}

      {a.summary ? <Card title="Summary"><p className="summary-text">{a.summary}</p>
        <div className="sev-strip">
          {['critical', 'high', 'medium', 'low', 'info'].map(s => <div key={s} className={`sev-cell sev-cell-${s}`}><span className="sev-cell-n">{sevCount(s)}</span><span className="sev-cell-l">{titleCase(s)}</span></div>)}
          <div className="sev-cell sev-cell-pos"><span className="sev-cell-n">{positives.length}</span><span className="sev-cell-l">Verified controls</span></div>
          <div className="sev-cell"><span className="sev-cell-n">{coverage.requestsUsed ?? 0}<span className="stat-of"> / {coverage.requestsBudget ?? a.scope?.requestBudget ?? '—'}</span></span><span className="sev-cell-l">Requests used</span></div>
        </div>
      </Card> : null}

      <Tabs active={tab} onChange={setTab} tabs={[
        { id: 'overview', label: 'Findings', count: findings.length },
        { id: 'positives', label: 'Verified protections', count: positives.length },
        { id: 'coverage', label: 'Coverage & limits', count: techs.filter(t => t.status === 'tested').length },
        { id: 'scope', label: 'Scope & authorization' },
        { id: 'evidence', label: 'Evidence', count: evidence.length },
      ]} />

      {tab === 'overview' ? (
        <Card subtitle="Findings are confidence-labelled. Only directly observed behaviour is marked confirmed.">
          {findings.length === 0 ? <div className="empty-inline"><CheckCircle2 size={18} /><span>{active ? 'No findings recorded yet.' : 'No findings were recorded in the executed checks. This does not prove the target is vulnerability-free. See coverage and limitations.'}</span></div> : (
            <div className="finding-list">
              {findings.map((f: any) => (
                <article key={f.id} className="finding">
                  <div className="finding-head">
                    <div className="finding-title-row"><span className={`sev-dot sev-bg-${f.severity}`} /><h4>{f.title}</h4></div>
                    <div className="finding-badges">
                      <Badge tone={statusTone(f.severity)}>{titleCase(f.severity)}</Badge><Badge tone="muted">{titleCase(f.confidence)} confidence</Badge><Badge tone="muted">{f.category}</Badge><StatusBadge status={f.status} />
                    </div>
                  </div>
                  {f.endpoint ? <div className="finding-loc mono">{f.endpoint}</div> : null}
                  <p className="finding-desc">{f.description}</p>
                  {f.impact ? <div className="finding-block"><span className="fb-label">Impact</span><p>{f.impact}</p></div> : null}
                  {f.remediation ? <div className="finding-block"><span className="fb-label">Remediation</span><p>{f.remediation}</p></div> : null}
                  {f.details?.validationMethod ? <div className="finding-block"><span className="fb-label">Validation</span><p>{String(f.details.validationMethod)}</p></div> : null}
                </article>
              ))}
            </div>
          )}
        </Card>
      ) : null}

      {tab === 'positives' ? (
        <Card subtitle="Controls that were actually observed working during the executed checks, not assumptions.">
          {positives.length === 0 ? <div className="empty-inline"><ShieldAlert size={18} /><span>No protections were positively verified within the executed checks. That means they were not observed or not tested; it does not mean they are absent.</span></div> : (
            <div className="positive-grid">
              {positives.map((p, i) => (
                <div key={i} className="positive-card">
                  <span className="positive-ico"><CheckCircle2 size={17} /></span>
                  <div><div className="positive-name">{p.control}</div><div className="small muted">{p.detail}</div>{p.endpoint ? <div className="mono small muted" style={{ marginTop: 4 }}>{p.endpoint}</div> : null}{p.evidenceId ? <div className="small muted">evidence <span className="mono">{p.evidenceId}</span></div> : null}</div>
                </div>
              ))}
            </div>
          )}
        </Card>
      ) : null}

      {tab === 'coverage' ? (
        <>
          <Card title="Technique coverage" pad={false}>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Technique</th><th>Type</th><th>Status</th><th>Detail</th></tr></thead>
                <tbody>
                  {techs.map((t: any) => (
                    <tr key={t.id}>
                      <td className="strong">{t.label}</td>
                      <td>{t.risky ? <Badge tone="warn">active</Badge> : <Badge tone="muted">passive</Badge>}</td>
                      <td><Badge tone={t.status === 'tested' ? 'ok' : t.status === 'pending' ? 'running' : t.status === 'blocked' || t.status === 'error' ? 'bad' : 'muted'}>{titleCase(t.status)}</Badge></td>
                      <td className="small">{t.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card title="Limitations">
            <ul className="info-list">{(coverage.limitations ?? []).map((l: string, i: number) => <li key={i}>{l}</li>)}</ul>
          </Card>
        </>
      ) : null}

      {tab === 'scope' ? (
        <div className="two-col">
          <Card title="Authorized scope">
            <KV items={[
              { label: 'Target URL', value: <span className="mono small">{a.scope?.targetUrl}</span> },
              { label: 'Authorized domains', value: (a.scope?.authorizedDomains ?? []).join(', ') },
              { label: 'Environment', value: a.scope?.environment },
              { label: 'Authorized by', value: a.scope?.authorizedBy || '—' },
              { label: 'Excluded paths', value: (a.scope?.excludedPaths ?? []).join(', ') || 'None specified' },
              { label: 'API endpoints', value: (a.scope?.apiEndpoints ?? []).join(', ') || 'Discovered during recon' },
              { label: 'Request budget', value: `${a.scope?.requestBudget ?? '—'} requests` },
              { label: 'Time budget', value: `${a.scope?.timeBudgetMinutes ?? '—'} minutes` },
              { label: 'Permissions', value: (a.scope?.permissions ?? []).join(', ') },
            ]} />
          </Card>
          <Card title="Technique authorization & test accounts">
            <div className="chip-row" style={{ marginBottom: 12 }}>{(a.scope?.allowedTechniques ?? []).map((t: string) => <Badge key={t} tone={techs.find(x => x.id === t)?.risky ? 'warn' : 'info'}>{techniquesLabel(t)}</Badge>)}</div>
            <p className="small muted">Scope is enforced in the HTTP client below the AI layer: requests outside authorized domains are never sent, excluded paths and destructive endpoints are hard-denied, and redirects leaving scope are blocked.</p>
            <div className="mini-label" style={{ marginTop: 14 }}>Supplied test accounts ({(a.scope?.testAccounts ?? []).length})</div>
            {(a.scope?.testAccounts ?? []).length === 0 ? <div className="small muted">No test accounts were supplied. Login rate-limit testing cannot run without one.</div> : (
              <ul className="info-list">{(a.scope?.testAccounts ?? []).map((acc: any, i: number) => <li key={i}><strong>{acc.label}</strong> — {acc.email || acc.username || '—'} · password {acc.hasPassword ? 'stored (encrypted)' : 'not supplied'}</li>)}</ul>
            )}
          </Card>
        </div>
      ) : null}

      {tab === 'evidence' ? (
        <Card subtitle="Sanitized request/response exchanges and per-check results. Secrets are redacted before storage." pad={false}>
          {evidence.length === 0 ? <div className="panel-pad muted small">No evidence has been recorded yet.</div> : (
            <div className="ev-list">
              {evidence.map((e: any) => (
                <div key={e.id} className="ev-row">
                  <span className="ev-ico"><FileJson size={16} /></span>
                  <div className="ev-meta"><div className="strong">{e.label}</div><div className="muted small">{e.kind} · {fmtDate(e.createdAt)} · <span className="mono">{e.id}</span></div></div>
                  <Button size="sm" variant="secondary" onClick={() => { void viewJson(e); }}>View</Button>
                </div>
              ))}
            </div>
          )}
        </Card>
      ) : null}

      <Modal open={Boolean(jsonView)} onClose={() => setJsonView(null)} title={jsonView?.label ?? 'Evidence'} subtitle="Redacted request/response evidence" xwide footer={<Button variant="secondary" onClick={() => setJsonView(null)}>Close</Button>}>
        {jsonLoading ? <Spinner label="Loading evidence…" /> : <pre className="json-view">{typeof jsonView?.data === 'string' ? jsonView.data : JSON.stringify(jsonView?.data, null, 2)}</pre>}
      </Modal>
    </>
  );
}

function techniquesLabel(id: string): string {
  const map: Record<string, string> = { recon: 'Reconnaissance', headers: 'Headers & cookies', exposure: 'Sensitive files', tls: 'Transport', cors: 'CORS', csrf: 'CSRF', xss: 'Reflected input (XSS)', sqli: 'SQL injection indicators', auth_ratelimit: 'Login rate limiting', open_redirect: 'Open redirects' };
  return map[id] ?? id;
}
