import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, ShieldAlert, ShieldCheck, Trash2 } from '../components/icons';
import { TECHNIQUES } from '@drylaunch/shared';
import { useApp, useLoad } from '../state';
import { api } from '../lib/api';
import { PageHeader, ProjectGate } from '../components/Layout';
import { Badge, Button, Card, ConfirmButton, EmptyState, ErrorBanner, Field, InfoBanner, Input, Modal, Select, StatusBadge, TextArea, Toggle } from '../components/ui';
import { fmtDate, isTerminal, timeAgo } from '../lib/format';

interface Account { label: string; email: string; username: string; password: string }

function NewAssessmentModal({ open, onClose, project, onCreated }: { open: boolean; onClose: () => void; project: any; onCreated: (id: string) => void }) {
  const { toast, user } = useApp();
  const [name, setName] = useState('');
  const [targetUrl, setTargetUrl] = useState(project?.appUrl || '');
  const [environment, setEnvironment] = useState(project?.environment === 'production' ? 'production' : project?.environment === 'staging' ? 'staging' : 'test');
  const [domains, setDomains] = useState('');
  const [excluded, setExcluded] = useState('');
  const [apiEndpoints, setApiEndpoints] = useState('');
  const [requestBudget, setRequestBudget] = useState('120');
  const [minutes, setMinutes] = useState('10');
  const [techniques, setTechniques] = useState<string[]>(['recon', 'headers', 'exposure', 'tls', 'cors', 'csrf']);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [authorized, setAuthorized] = useState(false);
  const [authorizedBy, setAuthorizedBy] = useState('');
  const [preApprove, setPreApprove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) { setError(null); setTargetUrl(project?.appUrl || ''); setAuthorized(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const riskySelected = techniques.filter(t => TECHNIQUES.find(x => x.id === t)?.risky);
  const toggle = (id: string) => setTechniques(ts => ts.includes(id) ? ts.filter(x => x !== id) : [...ts, id]);
  const setAccount = (i: number, k: keyof Account, v: string) => setAccounts(a => a.map((x, xi) => xi === i ? { ...x, [k]: v } : x));

  const submit = async () => {
    setError(null);
    if (!authorized) { setError('You must confirm you are authorized to test this target.'); return; }
    if (!targetUrl.trim()) { setError('A target URL is required.'); return; }
    if (techniques.length === 0) { setError('Select at least one testing technique.'); return; }
    setBusy(true);
    try {
      const res = await api('/api/security/assessments', { body: {
        projectId: project.id, name: name.trim() || undefined, riskApproved: preApprove && riskySelected.length > 0 ? true : undefined,
        scope: {
          targetUrl: targetUrl.trim(), environment, authorized: true, authorizedBy: authorizedBy.trim() || `${user?.name} <${user?.email}>`,
          authorizedDomains: domains.split(',').map(s => s.trim()).filter(Boolean),
          excludedPaths: excluded.split(',').map(s => s.trim()).filter(Boolean),
          apiEndpoints: apiEndpoints.split(/[\n,]/).map(s => s.trim()).filter(Boolean),
          requestBudget: Number(requestBudget) || 120, timeBudgetMinutes: Number(minutes) || 10,
          allowedTechniques: techniques,
          testAccounts: accounts.filter(a => a.email.trim() || a.username.trim()).map(a => ({ label: a.label.trim() || a.email || a.username, email: a.email.trim() || undefined, username: a.username.trim() || undefined, password: a.password || undefined })),
        },
      } });
      toast('ok', 'Assessment queued.');
      onCreated(res.assessment.id);
    } catch (e: any) { setError(e?.message ?? 'Could not create assessment'); }
    finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title="New security assessment" subtitle="Testing only runs against targets you are explicitly authorized to test, within the scope below." xwide
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit} loading={busy} disabled={!authorized}><ShieldCheck size={15} /> {riskySelected.length && !preApprove ? 'Queue assessment (approval gate)' : 'Queue assessment'}</Button></>}>
      <div className="form-grid">
        {error ? <div className="banner banner-error span-2">{error}</div> : null}
        <Field label="Assessment name" hint="Optional. Defaults to the hostname."><Input value={name} onChange={e => setName(e.target.value)} placeholder="Pre-launch web check" /></Field>
        <Field label="Target URL" required><Input value={targetUrl} onChange={e => setTargetUrl(e.target.value)} placeholder="https://staging.example.com/" /></Field>
        <Field label="Environment">
          <Select value={environment} onChange={e => setEnvironment(e.target.value)}><option value="test">test</option><option value="staging">staging</option><option value="production">production</option></Select>
        </Field>
        <Field label="Request budget" hint="10–500 HTTP requests."><Input type="number" min={10} max={500} value={requestBudget} onChange={e => setRequestBudget(e.target.value)} /></Field>
        <Field label="Time budget (minutes)" hint="1–30."><Input type="number" min={1} max={30} value={minutes} onChange={e => setMinutes(e.target.value)} /></Field>
        <Field label="Additional authorized domains" hint="Comma separated. Subdomains of authorized domains are allowed."><Input value={domains} onChange={e => setDomains(e.target.value)} placeholder="api.example.com, cdn.example.com" /></Field>
        <Field label="Excluded paths" hint="Comma separated, e.g. /admin, /billing/**, /logout."><Input value={excluded} onChange={e => setExcluded(e.target.value)} placeholder="/admin, /billing/**" /></Field>
        <Field label="Known API endpoints" hint="Optional. One per line or comma separated." className="span-2"><TextArea rows={2} className="mono" value={apiEndpoints} onChange={e => setApiEndpoints(e.target.value)} placeholder="https://staging.example.com/api/users" /></Field>

        <div className="span-2">
          <div className="field-label">Techniques <span className="field-hint">· {techniques.length} selected</span></div>
          <div className="tech-grid">
            {TECHNIQUES.map(t => (
              <label key={t.id} className={`tech-opt ${techniques.includes(t.id) ? 'active' : ''} ${t.risky ? 'risky' : ''}`}>
                <input type="checkbox" checked={techniques.includes(t.id)} onChange={() => toggle(t.id)} />
                <span className="tech-body">
                  <span className="tech-name">{t.label} {t.risky ? <Badge tone="warn">needs approval</Badge> : <Badge tone="muted">passive</Badge>}</span>
                  <span className="tech-desc">{t.description}</span>
                </span>
              </label>
            ))}
          </div>
          {riskySelected.length ? (
            <div className="approval-note">
              <ShieldAlert size={15} />
              <div>
                <strong>{riskySelected.length} active technique{riskySelected.length === 1 ? '' : 's'} selected.</strong> The assessment will pause at <code>awaiting_approval</code> after passive checks so a human can review and approve them, unless you pre-approve below.
                <div style={{ marginTop: 8 }}><Toggle checked={preApprove} onChange={setPreApprove} label="Pre-approve active techniques now (recorded in the audit log)" /></div>
              </div>
            </div>
          ) : null}
        </div>

        <div className="span-2">
          <div className="field-head-row">
            <div><div className="field-label">Test accounts <span className="field-hint">· optional, only for bounded login rate-limit checks</span></div><div className="field-hint">Stored encrypted; used solely for the explicitly selected login check. Never use real customer accounts.</div></div>
            <Button size="sm" variant="secondary" onClick={() => setAccounts(a => [...a, { label: '', email: '', username: '', password: '' }])}><Plus size={13} /> Add account</Button>
          </div>
          {accounts.map((a, i) => (
            <div className="account-row" key={i}>
              <Input placeholder="Label" value={a.label} onChange={e => setAccount(i, 'label', e.target.value)} />
              <Input placeholder="Email" value={a.email} onChange={e => setAccount(i, 'email', e.target.value)} />
              <Input placeholder="Username" value={a.username} onChange={e => setAccount(i, 'username', e.target.value)} />
              <Input placeholder="Password" type="password" value={a.password} onChange={e => setAccount(i, 'password', e.target.value)} />
              <Button size="sm" variant="ghost" onClick={() => setAccounts(x => x.filter((_, xi) => xi !== i))}><Trash2 size={13} /></Button>
            </div>
          ))}
        </div>

        <div className="span-2 authorize-box">
          <label className="auth-check">
            <input type="checkbox" checked={authorized} onChange={e => setAuthorized(e.target.checked)} />
            <span><strong>I confirm I own this target or have explicit written authorization to test it.</strong> I understand the engine sends real HTTP requests within this scope, enforces excluded paths and destructive-path denials at the network layer, and records everything in the audit log.</span>
          </label>
          <Field label="Authorized by" hint="Name / reference of the authorization (defaults to your account)."><Input value={authorizedBy} onChange={e => setAuthorizedBy(e.target.value)} placeholder={user ? `${user.name} <${user.email}>` : ''} /></Field>
        </div>
      </div>
    </Modal>
  );
}

export function SecurityPage() {
  const { projectId, toast } = useApp();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const { data, reload, error } = useLoad<any>(() => api(`/api/security/assessments?projectId=${projectId}`), [projectId], { pollMs: 5000, enabled: Boolean(projectId) });
  const list: any[] = data?.assessments ?? [];

  const remove = async (id: string) => { try { await api(`/api/security/assessments/${id}`, { method: 'DELETE' }); toast('ok', 'Assessment deleted.'); await reload(); } catch (e: any) { toast('error', e?.message ?? 'Delete failed'); } };

  return (
    <>
      <PageHeader eyebrow="Engine" title="Security" sub="Authorization-first, scope-enforced security assessments with human approval for active checks, verified protections and evidence redaction."
        actions={<Button variant="primary" onClick={() => setOpen(true)} disabled={!projectId}><Plus size={15} /> New assessment</Button>} />
      <ProjectGate needs="Create or select a project to run security assessments.">
        {proj => (
          <>
            <InfoBanner tone="info">
              <ShieldCheck size={15} /> <div className="banner-text">Every request passes through the DryLaunch scope-enforcing HTTP client below the AI: authorized domains only, excluded paths and destructive endpoints hard-denied, cloud metadata blocked, and out-of-scope redirects never followed. Active checks always require human approval unless explicitly pre-approved.</div>
            </InfoBanner>
            <ErrorBanner error={error} onRetry={reload} />
            <Card pad={false}>
              {list.length === 0 ? (
                <EmptyState icon={<ShieldCheck size={26} />} title="No assessments yet" text="Run a passive-first assessment on a staging or test target you are authorized to test. Findings, verified controls and the full exchange log are stored as evidence."
                  action={<Button variant="primary" onClick={() => setOpen(true)}><Plus size={15} /> New assessment</Button>} />
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>Assessment</th><th>Target</th><th>Environment</th><th>Findings</th><th>Status</th><th>Approval</th><th>Created</th><th /></tr></thead>
                    <tbody>
                      {list.map(a => {
                        const sev = a.findings ?? [];
                        const high = sev.filter((f: any) => f.severity === 'high' || f.severity === 'critical').length;
                        return (
                          <tr key={a.id} className="clickable" onClick={() => navigate(`/security/${a.id}`)}>
                            <td><div className="strong">{a.name}</div><div className="muted mono small">{a.id}</div></td>
                            <td className="small mono clamp-1">{a.scope?.targetUrl}</td>
                            <td><Badge tone={a.scope?.environment === 'production' ? 'warn' : 'muted'}>{a.scope?.environment}</Badge></td>
                            <td><span className="strong">{sev.length}</span>{high > 0 ? <span className="muted small"> · {high} high+</span> : null}</td>
                            <td><StatusBadge status={a.status} />{a.phase === 'awaiting_approval' ? <div><Badge tone="warn">awaiting approval</Badge></div> : null}</td>
                            <td className="small">{a.riskApproved ? <Badge tone="ok">approved</Badge> : <span className="muted">not required yet</span>}</td>
                            <td className="small muted" title={fmtDate(a.createdAt)}>{timeAgo(a.createdAt)}</td>
                            <td onClick={e => e.stopPropagation()}><ConfirmButton confirmLabel="Delete?" onConfirm={() => remove(a.id)}><Trash2 size={13} /></ConfirmButton></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
            <NewAssessmentModal open={open} onClose={() => setOpen(false)} project={proj} onCreated={id => { setOpen(false); navigate(`/security/${id}`); }} />
          </>
        )}
      </ProjectGate>
    </>
  );
}
