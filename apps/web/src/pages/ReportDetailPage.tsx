import React, { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Download, ExternalLink, FileJson, FileText, Globe, Trash2 } from '../components/icons';
import { useApp, useLoad } from '../state';
import { api } from '../lib/api';
import { PageHeader } from '../components/Layout';
import { Badge, Button, Card, ConfirmButton, ErrorBanner, KV, Spinner } from '../components/ui';
import { Markdown } from '../components/Markdown';
import { fmtDate, moduleLabel, titleCase } from '../lib/format';

export function ReportDetailPage() {
  const { reportId } = useParams<{ reportId: string }>();
  const navigate = useNavigate();
  const { toast } = useApp();
  const { data, loading, error, reload } = useLoad<any>(() => api(`/api/reports/${reportId}`), [reportId]);
  const [tab, setTab] = useState<'report' | 'content'>('report');
  const report = data?.report;
  const content = report?.content ?? {};

  const remove = async () => {
    try { await api(`/api/reports/${reportId}`, { method: 'DELETE' }); toast('ok', 'Report deleted.'); navigate('/reports'); }
    catch (e: any) { toast('error', e?.message ?? 'Delete failed'); }
  };

  if (loading && !report) return <div className="panel-pad"><Spinner label="Loading report…" /></div>;
  if (error && !report) return <ErrorBanner error={error} onRetry={reload} />;
  if (!report) return null;

  const facts: { label: string; value: React.ReactNode }[] = [
    { label: 'Module', value: <Badge tone={report.module === 'review' ? 'info' : report.module === 'ghost' ? 'accent' : report.module === 'security' ? 'warn' : report.module === 'community' ? 'ok' : 'muted'}>{moduleLabel(report.module)}</Badge> },
    { label: 'Type', value: titleCase(report.type) },
    { label: 'Generated', value: fmtDate(report.createdAt) },
    { label: 'Report ID', value: <span className="mono small">{report.id}</span> },
  ];
  if (report.jobId) facts.push({ label: 'Job', value: <span className="mono small">{report.jobId}</span> });
  if (content.simulationId) facts.push({ label: 'Simulation', value: <button className="link-btn mono" onClick={() => navigate(`/community/simulations/${content.simulationId}`)}>{content.simulationId}</button> });
  if (content.runId) facts.push({ label: 'Run', value: <span className="mono small">{content.runId}</span> });
  if (content.assessmentId) facts.push({ label: 'Assessment', value: <span className="mono small">{content.assessmentId}</span> });
  if (content.seed) facts.push({ label: 'Seed', value: <span className="mono small">{content.seed}</span> });
  if (content.partial) facts.push({ label: 'Completeness', value: <Badge tone="warn">Partial report</Badge> });
  if (content.cancelled) facts.push({ label: 'Run status', value: <Badge tone="warn">Cancelled before completion</Badge> });

  return (
    <>
      <PageHeader back={{ to: '/reports', label: 'Reports' }} eyebrow={<><Badge tone="muted">{moduleLabel(report.module)}</Badge> <span className="mono">{report.id}</span></>} title={report.title}
        sub={report.summary ? report.summary.slice(0, 260) : undefined}
        actions={<>
          <a className="btn btn-secondary btn-md" href={`/api/reports/${report.id}/export?format=md&download=1`}><Download size={14} /> Markdown</a>
          <a className="btn btn-secondary btn-md" href={`/api/reports/${report.id}/export?format=json`}><FileJson size={14} /> JSON</a>
          <a className="btn btn-secondary btn-md" href={`/api/reports/${report.id}/export?format=html`} target="_blank" rel="noreferrer"><Globe size={14} /> HTML</a>
          <ConfirmButton size="md" confirmLabel="Delete report?" onConfirm={remove}><Trash2 size={14} /> Delete</ConfirmButton>
        </>} />

      {content.partial ? <div className="banner banner-warn"><FileText size={15} /><div className="banner-text">This is a partial report. The run ended before all stages completed. Findings and numbers reflect only what finished.</div></div> : null}

      <div className="report-layout">
        <aside className="stack report-side">
          <Card title="Details"><KV items={facts} /></Card>
          {Array.isArray(content.recommendations) && content.recommendations.length ? (
            <Card title={`Recommendations (${content.recommendations.length})`}>
              <div className="side-recs">
                {content.recommendations.slice(0, 8).map((r: any, i: number) => (
                  <div key={i} className="side-rec"><div className="row-inline"><Badge tone={r.priority === 'high' ? 'bad' : r.priority === 'medium' ? 'warn' : 'muted'}>{titleCase(r.priority)}</Badge><span className="strong small">{r.title}</span></div><p className="small muted">{String(r.detail ?? r.description ?? '').slice(0, 200)}</p></div>
                ))}
              </div>
            </Card>
          ) : null}
          {content.reportId && content.simulationId ? (
            <Card title="Linked report"><Button variant="secondary" size="sm" onClick={() => navigate(`/reports/${content.reportId}`)}><ExternalLink size={13} /> Module report</Button></Card>
          ) : null}
        </aside>
        <div className="report-main">
          <div className="seg report-tabs">
            <button type="button" className={`seg-btn ${tab === 'report' ? 'active' : ''}`} onClick={() => setTab('report')}><FileText size={13} /> Rendered report</button>
            <button type="button" className={`seg-btn ${tab === 'content' ? 'active' : ''}`} onClick={() => setTab('content')}><FileJson size={13} /> Structured content</button>
          </div>
          {tab === 'report' ? (
            <Card className="report-doc">
              {report.markdown ? <Markdown text={report.markdown} /> : (
                <div><p>{report.summary || 'This report has no Markdown body. View the structured content for details.'}</p><pre className="json-view">{JSON.stringify(content, null, 2)}</pre></div>
              )}
            </Card>
          ) : (
            <Card><pre className="json-view json-view-lg">{JSON.stringify(content, null, 2)}</pre></Card>
          )}
        </div>
      </div>
    </>
  );
}
