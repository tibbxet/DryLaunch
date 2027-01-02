import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Bot, FileText, FolderKanban, GitPullRequest, ListChecks, Plus, ShieldCheck, Sparkles, Users } from '../components/icons';
import { useApp, useLoad } from '../state';
import { api } from '../lib/api';
import { PageHeader } from '../components/Layout';
import { Badge, Button, Card, EmptyState, ErrorBanner, Stat, StatusBadge } from '../components/ui';
import { fmtDate, moduleLabel, timeAgo } from '../lib/format';

const MODULE_CARDS: { id: string; to: string; name: string; icon: React.ReactNode; blurb: string; cta: string; tone: string }[] = [
  { id: 'review', to: '/review', name: 'Review', icon: <GitPullRequest size={20} />, blurb: 'Deterministic + AI code review, PR commands and GitHub inline comments.', cta: 'Open Review', tone: 'teal' },
  { id: 'ghost', to: '/ghost', name: 'Ghost Users', icon: <Bot size={20} />, blurb: 'Browser tests via your own Chrome relay or Playwright, with personas and evidence.', cta: 'Open Ghost Users', tone: 'indigo' },
  { id: 'security', to: '/security', name: 'Security', icon: <ShieldCheck size={20} />, blurb: 'Authorized, scope-enforced assessments with approval gates and verified controls.', cta: 'Open Security', tone: 'amber' },
  { id: 'community', to: '/community', name: 'Community', icon: <Users size={20} />, blurb: 'Simulate 10–1,000 distinct people through a launch: research, word of mouth, conversion.', cta: 'Open Community', tone: 'rose' },
];

export function OverviewPage() {
  const { projects, project, projectId } = useApp();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const { data: status } = useLoad<any>(() => api('/api/system/status'), [], { pollMs: 6000 });
  const { data: findingsData } = useLoad<any>(() => api(`/api/findings${projectId ? `?projectId=${projectId}&limit=7` : '?limit=7'}`), [projectId], { pollMs: 8000 });
  const { data: jobsData } = useLoad<any>(() => api(`/api/jobs?limit=7${projectId ? `&projectId=${projectId}` : ''}`), [projectId], { pollMs: 5000 });
  const { data: reportsData } = useLoad<any>(() => api(`/api/reports${projectId ? `?projectId=${projectId}` : ''}`), [projectId]);

  const findings: any[] = findingsData?.findings ?? [];
  const jobs: any[] = jobsData?.jobs ?? [];
  const reports: any[] = reportsData?.reports ?? [];
  const countGroups: any[] = Array.isArray(findingsData?.counts) ? findingsData.counts : [];
  const countByModule: Record<string, number> = {};
  const openByModule: Record<string, number> = {};
  let totalTracked = 0;
  let totalOpen = 0;
  for (const g of countGroups) {
    const n = Number(g?.n ?? 0);
    const mod = String(g?.module ?? '');
    totalTracked += n;
    if (mod) countByModule[mod] = (countByModule[mod] ?? 0) + n;
    if (!['fixed', 'rejected'].includes(String(g?.status ?? ''))) {
      totalOpen += n;
      if (mod) openByModule[mod] = (openByModule[mod] ?? 0) + n;
    }
  }
  const moduleCount = Object.keys(countByModule).length;
  const aiConfigured = status?.ai?.configuredTasks?.length ?? 0;
  const relayOnline = status?.modules?.ghost?.relayOnline ?? 0;
  const playwright = status?.modules?.ghost?.playwrightInstalled;
  const ghostEnabled = Boolean(project?.appUrl);
  const moduleCards = ghostEnabled ? MODULE_CARDS : MODULE_CARDS.filter(m => m.id !== 'ghost');

  const makeUnified = async () => {
    if (!projectId) return;
    setCreating(true);
    try {
      const res = await api('/api/reports/unified', { body: { projectId } });
      navigate(`/reports/${res.report.id}`);
    } catch (e: any) {
      alert(e?.message ?? 'Could not create unified report');
    } finally { setCreating(false); }
  };

  if (projects.length === 0) {
    return (
      <>
        <PageHeader eyebrow="Workbench" title="Overview" sub="A single pane of glass across review, browser testing, security and community simulation." />
        <div className="card">
          <EmptyState
            icon={<FolderKanban size={28} />}
            title="Welcome to DryLaunch"
            text="Create a project to connect your app, repository and launch context. Every engine works against a project and shares findings, evidence and reports."
            action={<Button variant="primary" onClick={() => navigate('/projects')}><Plus size={15} /> Create your first project</Button>}
          />
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Workbench"
        title="Overview"
        sub={project ? <>Launch readiness for <strong>{project.name}</strong>{project.appUrl ? <> · <a href={project.appUrl} target="_blank" rel="noreferrer">{project.appUrl}</a></> : null}</> : 'Select a project to focus the dashboard.'}
        actions={<>
          <Button variant="secondary" onClick={() => navigate('/findings')}><ListChecks size={15} /> Findings</Button>
          <Button variant="primary" onClick={makeUnified} loading={creating} disabled={!projectId}><FileText size={15} /> Unified report</Button>
        </>}
      />
      {!projectId ? <ErrorBanner error="Select a project in the sidebar to scope this dashboard." /> : null}

      <div className="stat-grid">
        <Stat label="Open findings" value={projectId ? (findingsData ? totalOpen : '—') : '—'} hint={findingsData ? (totalTracked === 0 ? 'No findings recorded yet' : `${totalTracked} tracked across ${moduleCount} module${moduleCount === 1 ? '' : 's'}`) : 'Across all modules'} tone={totalOpen > 0 ? 'warn' : undefined} />
        <Stat label="Active jobs" value={(status?.queue?.running ?? 0) + (status?.queue?.queued ?? 0)} hint={`${status?.queue?.queued ?? 0} queued · ${status?.queue?.running ?? 0} running`} />
        <Stat label="Reports" value={reports.length} hint={reports[0] ? `Latest ${timeAgo(reports[0].createdAt)}` : 'No reports yet'} />
        <Stat label="AI routes" value={<>{aiConfigured}<span className="stat-of"> / {status?.ai?.tasks?.length ?? 11}</span></>} hint={aiConfigured === 0 ? 'Deterministic mode: no model configured' : 'Tasks routed to a provider'} tone={aiConfigured === 0 ? 'warn' : 'ok'} />
        {ghostEnabled ? (
          <Stat label="Chrome relays online" value={relayOnline} hint={relayOnline > 0 ? 'Zero-download browser backend ready' : playwright ? 'Playwright browser installed' : 'Pair the extension in Settings'} tone={relayOnline > 0 ? 'ok' : 'warn'} />
        ) : null}
        <Stat label="Projects" value={projects.length} hint={`${(status?.findings ?? 0) as number} total · queue ${status?.queue?.queued ?? 0} waiting`} />
      </div>

      <div className={`module-grid ${moduleCards.length === 3 ? 'module-grid-3' : ''}`}>
        {moduleCards.map(m => {
          const modCounts = project?.counts?.findings?.[m.id] ?? 0;
          const open = project?.counts?.openFindings?.[m.id] ?? 0;
          return (
            <button key={m.id} className={`module-card module-${m.tone}`} onClick={() => navigate(m.to)}>
              <div className="module-top">
                <span className="module-ico">{m.icon}</span>
                <Badge tone={open > 0 ? 'warn' : 'muted'}>{open > 0 ? `${open} open` : countByModule[m.id] ? `${countByModule[m.id]} findings` : 'No findings'}</Badge>
              </div>
              <div className="module-name">{m.name}</div>
              <div className="module-blurb">{m.blurb}</div>
              <div className="module-foot">
                <span>{modCounts} recorded in project</span>
                <span className="module-cta">{m.cta} <ArrowRight size={14} /></span>
              </div>
            </button>
          );
        })}
      </div>

      {aiConfigured === 0 ? (
        <div className="banner banner-info overview-ai">
          <Sparkles size={16} />
          <div className="banner-text">
            <strong>No AI provider is configured. DryLaunch is running in deterministic mode.</strong> Review, Ghost Users, Security and Community all work and say honestly what was deterministic. Add an OpenAI-compatible, Anthropic, Gemini or Ollama provider in AI Gateway to unlock AI analysis, browser agents and persona voice enrichment.
          </div>
          <Button size="sm" variant="secondary" onClick={() => navigate('/ai')}>Configure AI</Button>
        </div>
      ) : null}

      <div className="two-col">
        <Card title="Latest findings" subtitle={projectId ? 'Most recently recorded across every engine' : 'All projects'} actions={<Button size="sm" variant="ghost" onClick={() => navigate('/findings')}>View all <ArrowRight size={13} /></Button>} pad={false}>
          {findings.length === 0 ? (
            <EmptyState title="No findings yet" text="Run a review, a Ghost Users test, a security assessment or a community simulation. Findings will land here." />
          ) : (
            <div className="list-rows">
              {findings.map((f: any) => (
                <button key={f.id} className="row-btn" onClick={() => navigate(`/findings?focus=${f.id}`)}>
                  <span className={`sev-dot sev-bg-${f.severity}`} />
                  <span className="row-main">
                    <span className="row-title">{f.title}</span>
                    <span className="row-meta">{moduleLabel(f.module)} · {f.category || 'general'} · {timeAgo(f.createdAt)}</span>
                  </span>
                  <Badge tone={f.severity === 'critical' || f.severity === 'high' ? 'bad' : f.severity === 'medium' ? 'warn' : 'muted'}>{f.severity}</Badge>
                  <StatusBadge status={f.status} />
                </button>
              ))}
            </div>
          )}
        </Card>

        <Card title="Recent activity" subtitle="Jobs across the project" actions={<Button size="sm" variant="ghost" onClick={() => navigate('/settings?tab=jobs')}>Queue <ArrowRight size={13} /></Button>} pad={false}>
          {jobs.length === 0 ? (
            <EmptyState title="Nothing has run yet" text="Jobs appear here as soon as you start a review, browser run, assessment or simulation." />
          ) : (
            <div className="list-rows">
              {jobs.map((j: any) => (
                <div key={j.id} className="row-static">
                  <span className="row-main">
                    <span className="row-title">{j.type.replace(/\./g, ' · ')}</span>
                    <span className="row-meta">{moduleLabel(j.module)} · {j.message || fmtDate(j.createdAt)}</span>
                  </span>
                  <StatusBadge status={j.status} />
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
