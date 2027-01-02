import React, { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, Bot, CheckCircle2, Chrome, Clock, ExternalLink, FileJson, FileText, Film, ImageIcon, StopCircle, Trash2, XCircle } from '../components/icons';
import { useApp, useLoad } from '../state';
import { api } from '../lib/api';
import { PageHeader } from '../components/Layout';
import { Badge, Button, Card, ConfirmButton, EmptyState, ErrorBanner, InfoBanner, Modal, ProgressBar, Spinner, StatusBadge } from '../components/ui';
import { fmtBytes, fmtDate, fmtDuration, isTerminal, statusTone, titleCase } from '../lib/format';

export function GhostRunPage() {
  const { runId } = useParams<{ runId: string }>();
  const navigate = useNavigate();
  const { toast, project } = useApp();
  const { data, loading, error, reload } = useLoad<any>(() => api(`/api/ghost/runs/${runId}`), [runId], { pollMs: 1500 });
  const run = data?.run;
  const evidence: any[] = data?.evidence ?? [];
  const { data: reportsData, reload: reloadReports } = useLoad<any>(() => (run?.projectId ? api(`/api/reports?projectId=${run.projectId}&module=ghost`) : Promise.resolve({ reports: [] })), [run?.projectId, run?.status], { enabled: Boolean(run?.projectId) });
  const [image, setImage] = useState<{ url: string; label: string } | null>(null);
  const [jsonView, setJsonView] = useState<{ label: string; data: any } | null>(null);
  const [jsonLoading, setJsonLoading] = useState(false);

  const report = useMemo(() => (reportsData?.reports ?? []).find((r: any) => r.jobId && r.jobId === run?.jobId), [reportsData, run?.jobId]);
  const result = run?.result ?? {};
  const signals = result.signals ?? {};
  const running = run && !isTerminal(run.status);
  const shotById = useMemo(() => {
    const m = new Map<string, any>();
    for (const e of evidence) m.set(e.id, e);
    return m;
  }, [evidence]);
  const screenshots = evidence.filter(e => e.kind === 'screenshot');
  const videos = evidence.filter(e => e.kind === 'video');
  const jsonEvidence = evidence.filter(e => e.mimeType === 'application/json' || ['console-log', 'network-log', 'page-errors', 'interactions', 'checkpoints', 'test-summary'].includes(e.kind));

  const cancel = async () => { try { await api(`/api/ghost/runs/${runId}/cancel`, { method: 'POST' }); toast('ok', 'Cancellation requested.'); await reload(); } catch (e: any) { toast('error', e?.message ?? 'Cancel failed'); } };
  const remove = async () => { try { await api(`/api/ghost/runs/${runId}`, { method: 'DELETE' }); toast('ok', 'Run deleted.'); navigate('/ghost'); } catch (e: any) { toast('error', e?.message ?? 'Delete failed'); } };
  const viewJson = async (ev: any) => {
    setJsonLoading(true); setJsonView({ label: ev.label, data: null });
    try {
      const res = await fetch(ev.contentUrl, { credentials: 'same-origin' });
      const text = await res.text();
      let parsed: any; try { parsed = JSON.parse(text); } catch { parsed = text; }
      setJsonView({ label: ev.label, data: parsed });
    } catch (e: any) { setJsonView({ label: ev.label, data: { error: e?.message ?? 'Could not load evidence' } }); }
    finally { setJsonLoading(false); }
  };

  if (project && !project.appUrl) {
    return (
      <>
        <PageHeader back={{ to: '/projects', label: 'Projects' }} eyebrow="Engine" title="Ghost Users" />
        <div className="card">
          <EmptyState icon={<Bot size={26} />} title="Ghost Users needs a website"
            text="This project has no website, so browser tests are off. Add an App URL in project settings to turn Ghost Users on."
            action={<Button variant="primary" onClick={() => navigate('/projects')}>Open Projects</Button>} />
        </div>
      </>
    );
  }
  if (loading && !run) return <div className="panel-pad"><Spinner label="Loading run…" /></div>;
  if (error && !run) return <ErrorBanner error={error} onRetry={reload} />;
  if (!run) return null;
  const job = data?.job;

  return (
    <>
      <PageHeader back={{ to: '/ghost', label: 'Ghost Users' }} eyebrow={<><span className="mono">{run.id}</span>{run.persona ? <> · persona {run.persona.name}</> : null}</>}
        title={run.name || 'Ghost Users run'} sub={run.objective}
        actions={<>
          {report ? <Button variant="secondary" onClick={() => navigate(`/reports/${report.id}`)}><FileText size={15} /> Open report</Button> : null}
          {running ? <Button variant="secondary" onClick={cancel}><StopCircle size={15} /> Cancel run</Button> : null}
          <ConfirmButton size="md" confirmLabel="Delete run?" onConfirm={remove}><Trash2 size={14} /> Delete</ConfirmButton>
        </>} />

      {run.status === 'failed' ? <div className="banner banner-error"><AlertTriangle size={16} /><div className="banner-text">{job?.error || run.summary || 'The run failed.'}</div></div> : null}
      {run.status === 'cancelled' ? <InfoBanner tone="warn">This run was cancelled. Partial evidence captured before cancellation is preserved below.</InfoBanner> : null}
      {running ? (
        <Card>
          <div className="run-progress-head"><StatusBadge status={run.status} /><span>{job?.message || 'Starting the browser session…'}</span><span className="mono">{job?.progress ?? 0}%</span></div>
          <ProgressBar value={job?.progress ?? 0} />
        </Card>
      ) : null}

      <div className="outcome-row">
        <div className={`outcome-card ${result.goalMet ? 'good' : result.goalMet === false ? 'bad' : ''}`}>
          {result.goalMet ? <CheckCircle2 size={20} /> : result.goalMet === false ? <XCircle size={20} /> : <Clock size={20} />}
          <div><div className="outcome-label">Objective</div><div className="outcome-value">{result.goalMet ? 'Met: success signal observed' : result.goalMet === false ? 'Not demonstrably completed' : 'No verdict (run incomplete)'}</div></div>
        </div>
        <div className="outcome-card">
          {result.browserBackend === 'extension' ? <Chrome size={20} /> : <Bot size={20} />}
          <div><div className="outcome-label">Browser backend</div><div className="outcome-value">{result.browserBackend === 'extension' ? 'Chrome extension relay' : result.browserBackend === 'playwright' ? 'Playwright (server-side)' : run.browserBackend ?? '—'}</div></div>
        </div>
        <div className="outcome-card">
          <div><div className="outcome-label">Tester mode</div><div className="outcome-value">{result.modeUsed ? `${titleCase(result.modeUsed)}${result.modeRequested && result.modeRequested !== result.modeUsed ? ` (requested ${result.modeRequested})` : ''}` : '—'}</div></div>
        </div>
        <div className="outcome-card">
          <div><div className="outcome-label">Steps</div><div className="outcome-value">{result.steps ?? '—'}{job?.startedAt && job?.finishedAt ? <span className="muted small"> · {fmtDuration(new Date(job.finishedAt).getTime() - new Date(job.startedAt).getTime())}</span> : null}</div></div>
        </div>
      </div>

      {result.browserNote ? <div className="browser-note"><Badge tone={result.browserBackend === 'extension' ? 'accent' : 'info'}>{result.browserBackend === 'extension' ? 'Zero-download relay' : 'Server browser'}</Badge><span>{result.browserNote}</span>{run.relaySessionId ? <span className="mono small muted">relay {run.relaySessionId}</span> : null}</div> : null}

      {run.summary ? (
        <Card title="Summary" actions={result.modeUsed === 'heuristic' && !result.modelAvailable ? <Badge tone="muted">Deterministic exploration, no browser-agent model configured</Badge> : null}>
          <p className="summary-text">{run.summary}</p>
          {result.modeNote ? <p className="small muted" style={{ marginTop: 8 }}>{result.modeNote}</p> : null}
        </Card>
      ) : null}

      <div className="stat-grid stat-grid-6">
        <div className="stat"><div className="stat-label">Console errors</div><div className="stat-value">{signals.consoleErrors ?? 0}</div><div className="stat-hint">{signals.consoleWarnings ?? 0} warnings</div></div>
        <div className="stat"><div className="stat-label">Page errors</div><div className="stat-value">{signals.pageErrors ?? 0}</div><div className="stat-hint">Uncaught exceptions</div></div>
        <div className="stat"><div className="stat-label">Failed requests</div><div className="stat-value">{signals.failedRequests ?? 0}</div><div className="stat-hint">Network failures</div></div>
        <div className="stat"><div className="stat-label">HTTP errors</div><div className="stat-value">{signals.httpErrors ?? 0}</div><div className="stat-hint">4xx / 5xx responses</div></div>
        <div className="stat"><div className="stat-label">Blocked external</div><div className="stat-value">{signals.blockedExternal ?? 0}</div><div className="stat-hint">Out-of-scope hosts</div></div>
        <div className="stat"><div className="stat-label">Screenshots</div><div className="stat-value">{screenshots.length}</div><div className="stat-hint">{videos.length ? 'Video available' : 'Visual checkpoints'}</div></div>
      </div>

      <Card title={`Findings (${run.findings?.length ?? 0})`} subtitle="Automatically derived from browser evidence; confidence reflects how directly it was observed.">
        {!run.findings?.length ? <div className="empty-inline"><CheckCircle2 size={18} /><span>{running ? 'Findings are written when the run completes.' : 'No findings were recorded for this run.'}</span></div> : (
          <div className="finding-list">
            {run.findings.map((f: any) => (
              <article key={f.id} className="finding">
                <div className="finding-head">
                  <div className="finding-title-row"><span className={`sev-dot sev-bg-${f.severity}`} /><h4>{f.title}</h4></div>
                  <div className="finding-badges"><Badge tone={statusTone(f.severity)}>{titleCase(f.severity)}</Badge><Badge tone="muted">{titleCase(f.confidence)} confidence</Badge><StatusBadge status={f.status} /></div>
                </div>
                {f.endpoint ? <div className="finding-loc mono">{f.endpoint}</div> : null}
                <p className="finding-desc">{f.description}</p>
                {f.impact ? <div className="finding-block"><span className="fb-label">Impact</span><p>{f.impact}</p></div> : null}
                {f.remediation ? <div className="finding-block"><span className="fb-label">Suggested fix</span><p>{f.remediation}</p></div> : null}
                {f.evidenceIds?.length ? (
                  <div className="finding-ev">
                    {f.evidenceIds.map((eid: string) => {
                      const ev = shotById.get(eid);
                      return ev?.kind === 'screenshot' ? <button key={eid} className="ev-thumb-btn" onClick={() => setImage({ url: ev.contentUrl, label: ev.label })}><img src={ev.contentUrl} alt={ev.label} /></button> : null;
                    })}
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </Card>

      <Card title="Checkpoints" subtitle="What the tester saw at each step. Click a screenshot to inspect it.">
        {(result.checkpoints?.length ?? 0) === 0 ? <div className="muted small">{running ? 'Checkpoints appear as the run progresses.' : 'No checkpoints were recorded.'}</div> : (
          <div className="checkpoint-list">
            {result.checkpoints.map((c: any, i: number) => {
              const ev = c.screenshotEvidenceId ? shotById.get(c.screenshotEvidenceId) : null;
              return (
                <div key={i} className="checkpoint">
                  <div className="checkpoint-step">Step {c.step}</div>
                  <button className="checkpoint-shot" disabled={!ev} onClick={() => ev && setImage({ url: ev.contentUrl, label: ev.label })}>
                    {ev ? <img src={ev.contentUrl} alt={c.title || 'screenshot'} loading="lazy" /> : <span className="shot-placeholder"><ImageIcon size={18} /></span>}
                  </button>
                  <div className="checkpoint-body">
                    <div className="checkpoint-title">{c.title || 'Untitled page'}</div>
                    <div className="checkpoint-url mono">{c.url}</div>
                    <div className="checkpoint-obs">{c.observation}</div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {result.observations?.length ? (
        <Card title="Tester observations"><ul className="info-list">{result.observations.map((o: string, i: number) => <li key={i}>{o}</li>)}</ul></Card>
      ) : null}

      <Card title={`Evidence (${evidence.length})`} subtitle="Stored on your DryLaunch server and linked from the run report.">
        {evidence.length === 0 ? <div className="muted small">{running ? 'Evidence is captured during the run.' : 'No evidence was stored for this run.'}</div> : (
          <>
            {screenshots.length ? (
              <div className="ev-section">
                <div className="mini-label">Screenshots</div>
                <div className="shot-grid">
                  {screenshots.map(e => (
                    <button key={e.id} className="shot-card" onClick={() => setImage({ url: e.contentUrl, label: e.label })}>
                      <img src={e.contentUrl} alt={e.label} loading="lazy" />
                      <span className="shot-label">{e.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            {videos.map(e => (
              <div className="ev-section" key={e.id}>
                <div className="mini-label"><Film size={13} /> {e.label}</div>
                <video className="video-el" controls src={e.contentUrl} />
              </div>
            ))}
            {jsonEvidence.length ? (
              <div className="ev-section">
                <div className="mini-label">Logs & structured artifacts</div>
                <div className="ev-list">
                  {jsonEvidence.map(e => (
                    <div key={e.id} className="ev-row">
                      <span className="ev-ico"><FileJson size={16} /></span>
                      <div className="ev-meta"><div className="strong">{e.label}</div><div className="muted small">{e.kind} · {fmtBytes(e.sizeBytes)} · {fmtDate(e.createdAt)}</div></div>
                      <Button size="sm" variant="secondary" onClick={() => { void viewJson(e); }}>View</Button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </>
        )}
      </Card>

      <Modal open={Boolean(image)} onClose={() => setImage(null)} title={image?.label ?? 'Screenshot'} xwide footer={<Button variant="secondary" onClick={() => setImage(null)}>Close</Button>}>
        {image ? <img className="shot-full" src={image.url} alt={image.label} /> : null}
      </Modal>
      <Modal open={Boolean(jsonView)} onClose={() => setJsonView(null)} title={jsonView?.label ?? 'Evidence'} subtitle="Raw evidence captured from the browser session" xwide footer={<Button variant="secondary" onClick={() => setJsonView(null)}>Close</Button>}>
        {jsonLoading ? <Spinner label="Loading evidence…" /> : <pre className="json-view">{typeof jsonView?.data === 'string' ? jsonView.data : JSON.stringify(jsonView?.data, null, 2)}</pre>}
      </Modal>
    </>
  );
}
