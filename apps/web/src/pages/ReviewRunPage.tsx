import React, { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ExternalLink, FileText, Github, Trash2 } from '../components/icons';
import { useApp, useLoad } from '../state';
import { api } from '../lib/api';
import { PageHeader } from '../components/Layout';
import { Badge, Button, Card, ConfirmButton, ErrorBanner, InfoBanner, KV, ProgressBar, Spinner, StatusBadge } from '../components/ui';
import { Markdown } from '../components/Markdown';
import { fmtDate, isTerminal, statusTone, titleCase } from '../lib/format';

export function ReviewRunPage() {
  const { runId } = useParams<{ runId: string }>();
  const navigate = useNavigate();
  const { toast } = useApp();
  const [posting, setPosting] = useState(false);
  const { data, loading, error, reload } = useLoad<any>(() => api(`/api/review/runs/${runId}`), [runId], { pollMs: 1200 });
  const run = data?.run;
  const running = run && !isTerminal(run.status);

  const post = async () => {
    setPosting(true);
    try {
      const res = await api(`/api/review/runs/${runId}/post`, { method: 'POST' });
      toast('ok', `Posted review to GitHub (${res.inlineCount} inline comment${res.inlineCount === 1 ? '' : 's'}).`);
      await reload();
    } catch (e: any) { toast('error', e?.message ?? 'Posting failed'); }
    finally { setPosting(false); }
  };
  const remove = async () => {
    try { await api(`/api/review/runs/${runId}`, { method: 'DELETE' }); toast('ok', 'Review deleted.'); navigate('/review'); }
    catch (e: any) { toast('error', e?.message ?? 'Delete failed'); }
  };

  if (loading && !run) return <div className="panel-pad"><Spinner label="Loading review…" /></div>;
  if (error && !run) return <ErrorBanner error={error} onRetry={reload} />;
  if (!run) return null;
  const job = run.job;
  const result = job?.result ?? {};

  return (
    <>
      <PageHeader back={{ to: '/review', label: 'Review runs' }} eyebrow={<><span className="mono">{run.id}</span> · {run.command}</>}
        title={run.command === 'review' ? 'Code review' : `Review ${run.command}`}
        sub={run.source === 'github' ? `GitHub pull request ${run.repo}#${run.prNumber}` : 'Local diff review'}
        actions={<>
          {run.reportId ? <Button variant="secondary" onClick={() => navigate(`/reports/${run.reportId}`)}><FileText size={15} /> Open report</Button> : null}
          {run.source === 'github' && run.prNumber ? (
            run.githubReviewId
              ? <Badge tone="ok"><Github size={12} /> Posted {run.postedAt ? fmtDate(run.postedAt) : ''}</Badge>
              : <Button variant="primary" onClick={post} loading={posting} disabled={run.status !== 'completed'}><Github size={15} /> Post to GitHub</Button>
          ) : null}
          <ConfirmButton size="md" confirmLabel="Delete run?" onConfirm={remove}><Trash2 size={14} /> Delete</ConfirmButton>
        </>} />

      {run.status === 'failed' ? <div className="banner banner-error"><AlertTriangle size={16} /><div className="banner-text">{job?.error || 'The review failed.'}</div></div> : null}
      {run.status === 'cancelled' ? <InfoBanner tone="warn">This review was cancelled.</InfoBanner> : null}
      {running ? (
        <Card>
          <div className="run-progress-head"><StatusBadge status={run.status} /><span>{job?.message ?? 'Waiting for a worker…'}</span><span className="mono">{job?.progress ?? 0}%</span></div>
          <ProgressBar value={job?.progress ?? 0} />
        </Card>
      ) : null}

      {run.summary ? (
        <Card title={run.command === 'review' ? 'Summary' : `${titleCase(run.command)} output`} actions={result.mode ? <Badge tone={result.mode === 'static' ? 'muted' : 'accent'}>{result.mode === 'static' ? 'Deterministic analysis' : `Mode: ${result.mode}`}</Badge> : null}>
          <Markdown text={run.summary} />
          {result.error ? <div className="banner banner-error" style={{ marginTop: 12 }}><AlertTriangle size={15} /><div className="banner-text">{result.error}</div></div> : null}
        </Card>
      ) : null}

      <div className="two-col two-col-wide-left">
        <div className="stack">
          <Card title={`Findings (${run.findings?.length ?? 0})`} subtitle="Recorded on the shared findings ledger; triage them from the Findings page or inline below.">
            {run.findings?.length === 0 ? (
              <div className="empty-inline"><CheckCircle2 size={18} /><span>{run.source === 'github' && run.status === 'completed' ? 'No issues were detected in the changed lines.' : 'No findings were reported by this run.'}</span></div>
            ) : (
              <div className="finding-list">
                {run.findings.map((f: any) => (
                  <article key={f.id} className="finding">
                    <div className="finding-head">
                      <div className="finding-title-row">
                        <span className={`sev-dot sev-bg-${f.severity}`} />
                        <h4>{f.title}</h4>
                      </div>
                      <div className="finding-badges">
                        <Badge tone={statusTone(f.severity)}>{titleCase(f.severity)}</Badge>
                        <Badge tone="muted">{titleCase(f.confidence)} confidence</Badge>
                        <Badge tone="muted">{f.category}</Badge>
                        <StatusBadge status={f.status} />
                      </div>
                    </div>
                    {f.filePath ? <div className="finding-loc mono">{f.filePath}{f.line ? `:${f.line}` : ''}</div> : null}
                    <p className="finding-desc">{f.description}</p>
                    {f.details?.evidence ? <pre className="code-snippet">{String(f.details.evidence)}</pre> : null}
                    {f.impact ? <div className="finding-block"><span className="fb-label">Impact</span><p>{f.impact}</p></div> : null}
                    {f.remediation ? <div className="finding-block"><span className="fb-label">Suggested fix</span><p>{f.remediation}</p></div> : null}
                  </article>
                ))}
              </div>
            )}
          </Card>
        </div>
        <div className="stack">
          <Card title="Run details">
            <KV items={[
              { label: 'Status', value: <StatusBadge status={run.status} /> },
              { label: 'Command', value: run.command },
              { label: 'Source', value: run.source === 'github' ? <span>{run.repo} #{run.prNumber} <a href={`https://github.com/${run.repo}/pull/${run.prNumber}`} target="_blank" rel="noreferrer"><ExternalLink size={12} /></a></span> : 'Local diff / files' },
              { label: 'Mode', value: result.mode === 'static' ? 'Deterministic static analyzers' : result.mode === 'hybrid' ? 'Deterministic + AI' : result.mode ? titleCase(result.mode) : '—' },
              { label: 'Files reviewed', value: result.filesReviewed !== undefined ? String(result.filesReviewed) : undefined },
              { label: 'Skipped', value: result.skipped !== undefined ? String(result.skipped) : undefined },
              { label: 'Strictness', value: run.config?.strictness },
              { label: 'Tone', value: run.config?.tone },
              { label: 'Severity threshold', value: run.config?.severityThreshold },
              { label: 'Head SHA', value: run.headSha ? <span className="mono small">{run.headSha.slice(0, 12)}</span> : undefined },
              { label: 'Created', value: fmtDate(run.createdAt) },
              { label: 'Posted', value: run.postedAt ? fmtDate(run.postedAt) : undefined },
            ]} />
          </Card>
          {result.question ? (
            <Card title="Question"><div className="qa-q">{result.question}</div></Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
