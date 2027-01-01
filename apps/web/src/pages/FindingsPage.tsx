import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, ExternalLink, FileText, Filter, Plus, RefreshCw, Search, ShieldAlert, Trash2 } from '../components/icons';
import { CONFIDENCES, FINDING_STATUSES, MODULES, SEVERITIES } from '@drylaunch/shared';
import { useApp, useLoad } from '../state';
import { api, qs } from '../lib/api';
import { PageHeader, ProjectGate } from '../components/Layout';
import { Badge, Button, Card, EmptyState, ErrorBanner, Field, InfoBanner, Input, Modal, Select, Spinner, StatusBadge, TextArea } from '../components/ui';
import { fmtDate, moduleLabel, statusTone, timeAgo, titleCase } from '../lib/format';

function NewFindingModal({ open, onClose, projectId, onCreated }: { open: boolean; onClose: () => void; projectId: string; onCreated: (id: string) => void }) {
  const { toast } = useApp();
  const [form, setForm] = useState({ module: 'ghost', title: '', severity: 'medium', confidence: 'potential', category: 'general', description: '', impact: '', remediation: '', filePath: '', line: '', endpoint: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setError(null); setForm({ module: 'ghost', title: '', severity: 'medium', confidence: 'potential', category: 'general', description: '', impact: '', remediation: '', filePath: '', line: '', endpoint: '' }); } }, [open]);
  const set = (k: keyof typeof form, v: string) => setForm(f => ({ ...f, [k]: v }));
  const submit = async () => {
    setError(null);
    if (form.title.trim().length < 3) { setError('Title must be at least 3 characters.'); return; }
    if (!form.description.trim()) { setError('A description is required.'); return; }
    setBusy(true);
    try {
      const res = await api('/api/findings', { body: {
        projectId, module: form.module, title: form.title.trim(), severity: form.severity, confidence: form.confidence, category: form.category.trim() || 'general',
        description: form.description.trim(), impact: form.impact.trim() || null, remediation: form.remediation.trim() || null,
        filePath: form.filePath.trim() || null, line: form.line ? Number(form.line) : null, endpoint: form.endpoint.trim() || null,
      } });
      toast('ok', 'Finding recorded on the shared ledger.');
      onCreated(res.finding.id);
    } catch (e: any) { setError(e?.message ?? 'Could not create finding'); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Record a finding manually" subtitle="Use this for issues you found yourself. Manual findings are labelled with their confidence so they are never confused with evidence-backed engine findings." wide
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit} loading={busy}>Add finding</Button></>}>
      <div className="form-grid">
        {error ? <div className="banner banner-error span-2">{error}</div> : null}
        <Field label="Title" required className="span-2"><Input value={form.title} onChange={e => set('title', e.target.value)} placeholder="Checkout button unresponsive on slow connections" /></Field>
        <Field label="Module"><Select value={form.module} onChange={e => set('module', e.target.value)}>{MODULES.map(m => <option key={m} value={m}>{moduleLabel(m)}</option>)}</Select></Field>
        <Field label="Category"><Input value={form.category} onChange={e => set('category', e.target.value)} placeholder="usability, security, correctness…" /></Field>
        <Field label="Severity"><Select value={form.severity} onChange={e => set('severity', e.target.value)}>{SEVERITIES.map(s => <option key={s} value={s}>{titleCase(s)}</option>)}</Select></Field>
        <Field label="Confidence" hint="Only mark confirmed if you observed it directly."><Select value={form.confidence} onChange={e => set('confidence', e.target.value)}>{CONFIDENCES.map(s => <option key={s} value={s}>{titleCase(s)}</option>)}</Select></Field>
        <Field label="Description" required className="span-2"><TextArea rows={3} value={form.description} onChange={e => set('description', e.target.value)} placeholder="What happens, where, and how you observed it." /></Field>
        <Field label="Impact"><TextArea rows={2} value={form.impact} onChange={e => set('impact', e.target.value)} /></Field>
        <Field label="Suggested remediation"><TextArea rows={2} value={form.remediation} onChange={e => set('remediation', e.target.value)} /></Field>
        <Field label="File path (optional)"><Input value={form.filePath} onChange={e => set('filePath', e.target.value)} placeholder="src/checkout.ts" /></Field>
        <Field label="Endpoint / URL (optional)"><Input value={form.endpoint} onChange={e => set('endpoint', e.target.value)} placeholder="https://app.example.com/checkout" /></Field>
      </div>
    </Modal>
  );
}

export function FindingsPage() {
  const { projectId, toast } = useApp();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const focusId = params.get('focus');
  const [module, setModule] = useState(params.get('module') ?? '');
  const [severity, setSeverity] = useState(params.get('severity') ?? '');
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [confidence, setConfidence] = useState(params.get('confidence') ?? '');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(focusId);
  const [newOpen, setNewOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const query = qs({ projectId, module, severity, status, confidence });
  const { data, loading, error, reload } = useLoad<any>(() => api(`/api/findings${query}`), [projectId, query], { enabled: Boolean(projectId) });
  const all: any[] = data?.findings ?? [];
  const findings = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return all;
    return all.filter(f => `${f.title} ${f.description} ${f.filePath ?? ''} ${f.endpoint ?? ''} ${f.category} ${f.module}`.toLowerCase().includes(q));
  }, [all, search]);
  const counts: any[] = data?.counts ?? [];
  const bySeverity = useMemo(() => { const m: Record<string, number> = {}; for (const c of counts) m[c.severity] = (m[c.severity] ?? 0) + c.n; return m; }, [counts]);
  const byModule = useMemo(() => { const m: Record<string, number> = {}; for (const c of counts) m[c.module] = (m[c.module] ?? 0) + c.n; return m; }, [counts]);
  const total = Object.values(bySeverity).reduce((a, b) => a + b, 0);
  const openCount = counts.filter(c => !['fixed', 'rejected'].includes(c.status)).reduce((a, c) => a + c.n, 0);
  const needsVerify = counts.filter(c => c.status === 'needs_verification').reduce((a, c) => a + c.n, 0);
  const selectedFinding = all.find(f => f.id === selected) ?? null;
  const anyFilter = module || severity || status || confidence || search;

  useEffect(() => {
    if (focusId && all.some(f => f.id === focusId)) setSelected(focusId);
  }, [focusId, all.length]);

  const clearFilters = () => { setModule(''); setSeverity(''); setStatus(''); setConfidence(''); setSearch(''); const p = new URLSearchParams(params); ['module', 'severity', 'status', 'confidence', 'focus'].forEach(k => p.delete(k)); setParams(p, { replace: true }); };
  const patch = async (f: any, body: any, note: string) => {
    setBusyId(f.id);
    try {
      await api(`/api/findings/${f.id}`, { method: 'PATCH', body });
      toast('ok', note);
      await reload();
    } catch (e: any) { toast('error', e?.message ?? 'Update failed'); }
    finally { setBusyId(null); }
  };
  const retest = async (f: any) => {
    setBusyId(f.id);
    try {
      const res = await api(`/api/findings/${f.id}/retest`, { method: 'POST' });
      toast('info', res.note ?? 'Retest started.');
      await reload();
    } catch (e: any) { toast('error', e?.message ?? 'Retest failed'); }
    finally { setBusyId(null); }
  };
  const select = (id: string | null) => { setSelected(id); const p = new URLSearchParams(params); if (id) p.set('focus', id); else p.delete('focus'); setParams(p, { replace: true }); };

  return (
    <>
      <PageHeader eyebrow="Insights" title="Findings" sub="One shared, cross-module ledger. Review, Ghost Users and Security write findings here with their own evidence; triage, retest and fix in one place."
        actions={<Button variant="primary" disabled={!projectId} onClick={() => setNewOpen(true)}><Plus size={15} /> Add finding</Button>} />
      <ProjectGate needs="Create or select a project to view its findings.">
        {() => (
          <>
            <div className="sev-strip sev-strip-top">
              {(['critical', 'high', 'medium', 'low', 'info'] as const).map(s => (
                <button key={s} className={`sev-cell sev-cell-${s} as-btn ${severity === s ? 'selected' : ''}`} onClick={() => setSeverity(severity === s ? '' : s)} title={`Filter by ${s}`}>
                  <span className="sev-cell-n">{bySeverity[s] ?? 0}</span><span className="sev-cell-l">{titleCase(s)}</span>
                </button>
              ))}
              <div className="sev-cell sev-cell-pos"><span className="sev-cell-n">{openCount}<span className="stat-of"> / {total}</span></span><span className="sev-cell-l">Open of all findings</span></div>
              {needsVerify ? <div className="sev-cell sev-cell-warn"><span className="sev-cell-n">{needsVerify}</span><span className="sev-cell-l">Needs verification</span></div> : null}
            </div>

            <Card pad={false}>
              <div className="filter-bar">
                <div className="filter-search"><Search size={14} /><Input placeholder="Search title, description, file, endpoint…" value={search} onChange={e => setSearch(e.target.value)} /></div>
                <Select value={module} onChange={e => setModule(e.target.value)} className="select-sm"><option value="">All modules</option>{MODULES.map(m => <option key={m} value={m}>{moduleLabel(m)} ({byModule[m] ?? 0})</option>)}</Select>
                <Select value={severity} onChange={e => setSeverity(e.target.value)} className="select-sm"><option value="">All severities</option>{SEVERITIES.map(s => <option key={s} value={s}>{titleCase(s)}</option>)}</Select>
                <Select value={status} onChange={e => setStatus(e.target.value)} className="select-sm"><option value="">All statuses</option>{FINDING_STATUSES.map(s => <option key={s} value={s}>{titleCase(s)}</option>)}</Select>
                <Select value={confidence} onChange={e => setConfidence(e.target.value)} className="select-sm"><option value="">All confidence</option>{CONFIDENCES.map(s => <option key={s} value={s}>{titleCase(s)}</option>)}</Select>
                {anyFilter ? <Button size="sm" variant="ghost" onClick={clearFilters}>Clear</Button> : null}
                <span className="small muted filter-count">{findings.length} shown</span>
              </div>
              <ErrorBanner error={error} onRetry={reload} />
              {loading && all.length === 0 ? <div className="panel-pad"><Spinner label="Loading findings…" /></div> : findings.length === 0 ? (
                <EmptyState icon={<ShieldAlert size={26} />} title={all.length === 0 ? 'No findings recorded yet' : 'No findings match these filters'} text={all.length === 0 ? 'Run a Review, Ghost Users test or Security assessment. Their findings appear here automatically. You can also record one manually.' : 'Adjust or clear the filters above.'} action={anyFilter ? <Button variant="secondary" onClick={clearFilters}>Clear filters</Button> : <Button variant="primary" onClick={() => setNewOpen(true)}><Plus size={15} /> Add finding</Button>} />
              ) : (
                <div className="table-wrap">
                  <table className="table table-findings">
                    <thead><tr><th style={{ width: 28 }} /><th>Finding</th><th>Module</th><th>Severity</th><th>Confidence</th><th>Status</th><th>Created</th></tr></thead>
                    <tbody>
                      {findings.map(f => (
                        <tr key={f.id} className={`clickable ${selected === f.id ? 'row-selected' : ''} ${focusId === f.id ? 'row-focus' : ''}`} onClick={() => select(f.id)}>
                          <td><span className={`sev-bar sev-bg-${f.severity}`} /></td>
                          <td>
                            <div className="strong">{f.title}</div>
                            {f.filePath || f.endpoint ? (
                              <div className="muted small clamp-1 mono">{f.filePath ? `${f.filePath}${f.line ? `:${f.line}` : ''}` : f.endpoint}</div>
                            ) : null}
                            <div className="muted small clamp-1">{f.description}</div>
                          </td>
                          <td><Badge tone="muted">{moduleLabel(f.module)}</Badge></td>
                          <td><Badge tone={statusTone(f.severity)}>{titleCase(f.severity)}</Badge></td>
                          <td><Badge tone={f.confidence === 'confirmed' ? 'ok' : f.confidence === 'likely' ? 'info' : 'muted'}>{titleCase(f.confidence)}</Badge></td>
                          <td><StatusBadge status={f.status} /></td>
                          <td className="small muted" title={fmtDate(f.createdAt)}>{timeAgo(f.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            {selectedFinding ? (
              <Card className="finding-detail-card" title={<span className="row-inline"><span className={`sev-dot sev-bg-${selectedFinding.severity}`} /> {selectedFinding.title}</span>}
                subtitle={<span><span className="mono">{selectedFinding.id}</span> · {moduleLabel(selectedFinding.module)} · {selectedFinding.category} · recorded {fmtDate(selectedFinding.createdAt)}</span>}
                actions={<Button size="sm" variant="ghost" onClick={() => select(null)}>Close</Button>}>
                <div className="finding-detail-grid">
                  <div>
                    <p className="finding-desc">{selectedFinding.description}</p>
                    {selectedFinding.filePath ? <div className="finding-loc mono">{selectedFinding.filePath}{selectedFinding.line ? `:${selectedFinding.line}` : ''}</div> : null}
                    {selectedFinding.endpoint ? <div className="finding-loc mono">{selectedFinding.endpoint}</div> : null}
                    {selectedFinding.impact ? <div className="finding-block"><span className="fb-label">Impact</span><p>{selectedFinding.impact}</p></div> : null}
                    {selectedFinding.remediation ? <div className="finding-block"><span className="fb-label">Suggested remediation</span><p>{selectedFinding.remediation}</p></div> : null}
                    {selectedFinding.details && Object.keys(selectedFinding.details).length ? <details className="finding-details"><summary>Structured details</summary><pre className="json-view json-view-sm">{JSON.stringify(selectedFinding.details, null, 2)}</pre></details> : null}
                    {selectedFinding.evidenceIds?.length ? (
                      <div className="finding-block">
                        <span className="fb-label">Evidence ({selectedFinding.evidenceIds.length})</span>
                        <div className="ev-chip-list">{selectedFinding.evidenceIds.map((eid: string) => <a key={eid} className="ev-link" href={`/api/evidence/${eid}/content`} target="_blank" rel="noreferrer"><ExternalLink size={12} /> <span className="mono">{eid}</span></a>)}</div>
                      </div>
                    ) : <div className="small muted">No evidence items are attached to this finding.</div>}
                  </div>
                  <div className="finding-actions-panel">
                    <Field label="Triage status"><Select value={selectedFinding.status} disabled={busyId === selectedFinding.id} onChange={e => { void patch(selectedFinding, { status: e.target.value }, `Status set to ${titleCase(e.target.value)}.`); }}>{FINDING_STATUSES.map(s => <option key={s} value={s}>{titleCase(s)}</option>)}</Select></Field>
                    <Field label="Severity"><Select value={selectedFinding.severity} disabled={busyId === selectedFinding.id} onChange={e => { void patch(selectedFinding, { severity: e.target.value }, `Severity set to ${titleCase(e.target.value)}.`); }}>{SEVERITIES.map(s => <option key={s} value={s}>{titleCase(s)}</option>)}</Select></Field>
                    <div className="confidence-note">
                      <strong>Confidence: {titleCase(selectedFinding.confidence)}</strong>
                      <p className="small muted">Confidence describes how the finding was established and is not changed by triage. Only direct evidence (browser signal, HTTP response, deterministic check) warrants “confirmed”.</p>
                    </div>
                    <div className="row-actions">
                      <Button size="sm" variant="secondary" onClick={() => retest(selectedFinding)} loading={busyId === selectedFinding.id}><RefreshCw size={13} /> Mark for retest</Button>
                      {selectedFinding.module === 'ghost' && selectedFinding.jobId ? <Button size="sm" variant="secondary" onClick={() => navigate('/ghost')}>Open Ghost runs</Button> : null}
                      {selectedFinding.module === 'security' ? <Button size="sm" variant="secondary" onClick={() => navigate('/security')}>Open Security</Button> : null}
                      {selectedFinding.module === 'review' && selectedFinding.jobId ? <Button size="sm" variant="secondary" onClick={() => navigate('/review')}>Open Review</Button> : null}
                    </div>
                    <p className="small muted">“Mark for retest” sets the status to <em>needs verification</em> and records the change in the audit log. Re-run the relevant module to verify the fix.</p>
                  </div>
                </div>
              </Card>
            ) : null}

            <NewFindingModal open={newOpen} onClose={() => setNewOpen(false)} projectId={projectId} onCreated={id => { setNewOpen(false); select(id); void reload(); }} />
          </>
        )}
      </ProjectGate>
    </>
  );
}
