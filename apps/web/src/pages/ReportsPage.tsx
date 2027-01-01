import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FileBarChart, FilePlus2, FileText, Layers, Trash2 } from '../components/icons';
import { useApp, useLoad } from '../state';
import { api, qs } from '../lib/api';
import { PageHeader, ProjectGate } from '../components/Layout';
import { Badge, Button, Card, ConfirmButton, EmptyState, ErrorBanner, Field, Input, Modal, Select, Spinner } from '../components/ui';
import { fmtDate, moduleLabel, timeAgo } from '../lib/format';

const TYPE_LABELS: Record<string, string> = {
  review: 'Code review', ghost: 'Ghost Users run', security: 'Security assessment', community: 'Community simulation', community_comparison: 'Simulation comparison', unified: 'Unified report',
};

export function ReportsPage() {
  const { projectId, toast, project } = useApp();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const module = params.get('module') ?? '';
  const type = params.get('type') ?? '';
  const [unifiedOpen, setUnifiedOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const query = qs({ projectId, module, type });
  const { data, loading, error, reload } = useLoad<any>(() => api(`/api/reports${query}`), [projectId, query], { enabled: Boolean(projectId) });
  const reports: any[] = data?.reports ?? [];
  const setFilter = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };

  const createUnified = async () => {
    setCreateError(null); setCreating(true);
    try {
      const res = await api('/api/reports/unified', { body: { projectId, title: title.trim() || undefined } });
      toast('ok', 'Unified report generated.');
      setUnifiedOpen(false); setTitle('');
      await reload();
      navigate(`/reports/${res.report.id}`);
    } catch (e: any) { setCreateError(e?.message ?? 'Could not generate the unified report'); }
    finally { setCreating(false); }
  };
  const remove = async (id: string) => { try { await api(`/api/reports/${id}`, { method: 'DELETE' }); toast('ok', 'Report deleted.'); await reload(); } catch (e: any) { toast('error', e?.message ?? 'Delete failed'); } };

  return (
    <>
      <PageHeader eyebrow="Insights" title="Reports" sub="Every module writes structured reports on the shared foundation. Export any report as Markdown, JSON or HTML, or generate a cross-module unified report."
        actions={<Button variant="primary" disabled={!projectId} onClick={() => { setCreateError(null); setUnifiedOpen(true); }}><FilePlus2 size={15} /> Unified report</Button>} />
      <ProjectGate needs="Create or select a project to view reports.">
        {() => (
          <>
            <div className="filter-bar filter-bar-standalone">
              <Select value={module} onChange={e => setFilter('module', e.target.value)} className="select-sm">
                <option value="">All modules</option>
                {['review', 'ghost', 'security', 'community'].map(m => <option key={m} value={m}>{moduleLabel(m)}</option>)}
              </Select>
              <Select value={type} onChange={e => setFilter('type', e.target.value)} className="select-sm">
                <option value="">All report types</option>
                {Object.entries(TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
              {(module || type) ? <Button size="sm" variant="ghost" onClick={() => { const p = new URLSearchParams(params); p.delete('module'); p.delete('type'); setParams(p, { replace: true }); }}>Clear filters</Button> : null}
              <span className="small muted filter-count">{reports.length} report{reports.length === 1 ? '' : 's'}</span>
            </div>
            <ErrorBanner error={error} onRetry={reload} />
            {loading && reports.length === 0 ? <div className="panel-pad"><Spinner label="Loading reports…" /></div> : reports.length === 0 ? (
              <Card><EmptyState icon={<FileBarChart size={26} />} title={module || type ? 'No reports match these filters' : 'No reports yet'} text={module || type ? 'Try clearing the filters.' : 'Reports are generated automatically when any Review, Ghost Users, Security or Community run completes. You can also generate a unified cross-module report at any time.'}
                action={<Button variant="primary" onClick={() => setUnifiedOpen(true)}><FilePlus2 size={15} /> Generate unified report</Button>} /></Card>
            ) : (
              <div className="report-grid">
                {reports.map(r => (
                  <article key={r.id} className={`report-card report-${r.module}`}>
                    <div className="report-card-top">
                      <span className={`report-ico report-ico-${r.module}`}>{r.type === 'unified' ? <Layers size={18} /> : <FileText size={18} />}</span>
                      <div className="report-badges">
                        <Badge tone={r.module === 'review' ? 'info' : r.module === 'ghost' ? 'accent' : r.module === 'security' ? 'warn' : r.module === 'community' ? 'ok' : 'muted'}>{moduleLabel(r.module)}</Badge>
                        <Badge tone="muted">{TYPE_LABELS[r.type] ?? r.type}</Badge>
                      </div>
                    </div>
                    <button className="report-title-btn" onClick={() => navigate(`/reports/${r.id}`)}>{r.title}</button>
                    {r.summary ? <p className="report-summary clamp-3">{r.summary.replace(/[#*`>_]/g, '').slice(0, 220)}</p> : null}
                    <div className="report-foot">
                      <span className="small muted" title={fmtDate(r.createdAt)}>{timeAgo(r.createdAt)} · <span className="mono">{r.id}</span></span>
                      <div className="row-actions">
                        <Button size="sm" variant="secondary" onClick={() => navigate(`/reports/${r.id}`)}>Open</Button>
                        <ConfirmButton confirmLabel="Delete?" onConfirm={() => remove(r.id)}><Trash2 size={13} /></ConfirmButton>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}

            <Modal open={unifiedOpen} onClose={() => setUnifiedOpen(false)} title="Generate unified report" subtitle="Aggregates the latest findings, evidence, jobs and module reports for this project into one cross-module launch-readiness report. Nothing is invented or averaged into a single score."
              footer={<><Button variant="ghost" onClick={() => setUnifiedOpen(false)}>Cancel</Button><Button variant="primary" onClick={createUnified} loading={creating}><FilePlus2 size={14} /> Generate report</Button></>}>
              <div className="form-grid">
                {createError ? <div className="banner banner-error span-2">{createError}</div> : null}
                <Field label="Report title" className="span-2" hint="Leave blank to use the default title for this project."><Input value={title} onChange={e => setTitle(e.target.value)} placeholder="Launch readiness: week 42" autoFocus /></Field>
                <div className="small muted span-2">Included modules: Review, Ghost Users, Security and Community. The report lists findings by severity and status, highlights confirmed critical/high findings, and states the limitations of each module's evidence.</div>
              </div>
            </Modal>
          </>
        )}
      </ProjectGate>
    </>
  );
}
