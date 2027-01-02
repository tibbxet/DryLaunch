import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Activity, AlertTriangle, CheckCircle2, KeyRound, ListChecks, Plus, Radio, RefreshCw, ScrollText, Server, Square, Trash2 } from '../components/icons';
import { useApp, useLoad } from '../state';
import { api, qs } from '../lib/api';
import { PageHeader } from '../components/Layout';
import { Badge, Button, Card, ConfirmButton, CopyButton, EmptyState, ErrorBanner, Field, InfoBanner, Input, KV, Modal, ProgressBar, Select, Spinner, StatusBadge, Tabs } from '../components/ui';
import { fmtDate, fmtDuration, fmtFullDate, isTerminal, moduleLabel, timeAgo, titleCase } from '../lib/format';
import { RelayTab } from './GhostPage';

const SETTINGS_TABS = [
  { id: 'tokens', label: 'API tokens' },
  { id: 'relay', label: 'Browser Relay' },
  { id: 'jobs', label: 'Jobs queue' },
  { id: 'audit', label: 'Audit log' },
  { id: 'system', label: 'System' },
];

function TokensTab() {
  const { toast } = useApp();
  const { data, loading, error, reload } = useLoad<any>(() => api('/api/auth/tokens'), []);
  const tokens: any[] = data?.tokens ?? [];
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<{ token: string; note: string; name: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const create = async () => {
    setFormError(null); setBusy(true);
    try {
      const res = await api('/api/auth/tokens', { body: { name: name.trim() || undefined } });
      setIssued({ token: res.token, note: res.note, name: res.apiToken.name });
      setOpen(false); setName('');
      await reload();
    } catch (e: any) { setFormError(e?.message ?? 'Could not create token'); }
    finally { setBusy(false); }
  };
  const revoke = async (id: string) => { try { await api(`/api/auth/tokens/${id}`, { method: 'DELETE' }); toast('ok', 'Token revoked.'); await reload(); } catch (e: any) { toast('error', e?.message ?? 'Revoke failed'); } };

  return (
    <>
      <InfoBanner tone="info"><KeyRound size={15} /><div className="banner-text">API tokens authenticate the REST API (<code>Authorization: Bearer dl_…</code>) and the <code>drylaunch</code> CLI, including AI agents that drive DryLaunch through the CLI. Create one here to use with <code>drylaunch login --token</code>, or let the CLI sign in for you. Treat tokens like passwords. The token value is shown only once when created; only a hash and prefix are stored.</div></InfoBanner>
      <Card title={`API tokens (${tokens.length})`} actions={<Button variant="primary" size="sm" onClick={() => { setFormError(null); setName(''); setOpen(true); }}><Plus size={14} /> Create token</Button>} pad={false}>
        {loading && tokens.length === 0 ? <div className="panel-pad"><Spinner label="Loading tokens…" /></div> : null}
        <ErrorBanner error={error} onRetry={reload} />
        {!loading && tokens.length === 0 ? <EmptyState icon={<KeyRound size={24} />} title="No API tokens" text="Create a token to call the API from scripts, CI pipelines, the CLI or an AI agent." action={<Button variant="primary" onClick={() => { setFormError(null); setName(''); setOpen(true); }}><Plus size={14} /> Create token</Button>} /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Name</th><th>Prefix</th><th>Created</th><th>Last used</th><th /></tr></thead>
              <tbody>
                {tokens.map(t => (
                  <tr key={t.id}>
                    <td className="strong">{t.name}</td>
                    <td className="mono small">{t.prefix}…</td>
                    <td className="small muted">{fmtDate(t.createdAt)}</td>
                    <td className="small muted">{t.lastUsedAt ? timeAgo(t.lastUsedAt) : 'Never'}</td>
                    <td><ConfirmButton confirmLabel="Revoke token?" onConfirm={() => revoke(t.id)}><Trash2 size={13} /></ConfirmButton></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title="Create API token" subtitle="Give it a name that says where it will be used, e.g. “GitHub Actions” or “Claude Code agent”."
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" onClick={create} loading={busy}>Create token</Button></>}>
        <div className="form-grid">
          {formError ? <div className="banner banner-error span-2">{formError}</div> : null}
          <Field label="Token name" className="span-2"><Input value={name} onChange={e => setName(e.target.value)} placeholder="CI review pipeline" autoFocus onKeyDown={e => { if (e.key === 'Enter') void create(); }} /></Field>
        </div>
      </Modal>
      <Modal open={Boolean(issued)} onClose={() => setIssued(null)} title={`Token “${issued?.name ?? ''}” created`} subtitle="Copy it now. It is only shown once."
        footer={<Button variant="primary" onClick={() => setIssued(null)}>I have copied it</Button>}>
        {issued ? (
          <>
            <div className="secret-box"><code>{issued.token}</code><CopyButton text={issued.token} /></div>
            <p className="small muted">{issued.note} Use it as <code>Authorization: Bearer {issued.token.slice(0, 10)}…</code>.</p>
          </>
        ) : null}
      </Modal>
    </>
  );
}

function JobModal({ jobId, onClose, onChanged }: { jobId: string; onClose: () => void; onChanged: () => void }) {
  const { toast } = useApp();
  const { data, loading, error, reload } = useLoad<any>(() => api(`/api/jobs/${jobId}`), [jobId], { pollMs: 1200 });
  const job = data?.job;
  const events: any[] = data?.events ?? [];
  const active = job && !isTerminal(job.status);
  const cancel = async () => {
    try { await api(`/api/jobs/${jobId}/cancel`, { method: 'POST' }); toast('info', 'Cancellation requested.'); await reload(); onChanged(); }
    catch (e: any) { toast('error', e?.message ?? 'Cancel failed'); }
  };
  return (
    <Modal open onClose={onClose} title={<span className="row-inline"><span className="mono">{jobId}</span>{job ? <StatusBadge status={job.status} /> : null}</span>} subtitle={job ? `${moduleLabel(job.module)} · ${job.type}` : 'Loading job…'} xwide
      footer={<><Button variant="secondary" onClick={onClose}>Close</Button>{active ? <Button variant="danger-ghost" onClick={cancel}><Square size={13} /> Cancel job</Button> : null}</>}>
      {loading && !job ? <Spinner label="Loading job…" /> : error && !job ? <ErrorBanner error={error} onRetry={reload} /> : job ? (
        <div className="stack">
          <div>
            <div className="run-progress-head"><span>{job.message || titleCase(job.status)}</span><span className="mono">{job.progress ?? 0}%</span></div>
            <ProgressBar value={job.progress ?? 0} tone={job.status === 'failed' ? 'bad' : job.status === 'completed' ? 'ok' : 'accent'} />
          </div>
          {job.error ? <div className="banner banner-error"><AlertTriangle size={15} /><div className="banner-text">{job.error}</div></div> : null}
          <KV items={[
            { label: 'Module', value: moduleLabel(job.module) },
            { label: 'Type', value: <span className="mono small">{job.type}</span> },
            { label: 'Project', value: job.projectId ? <span className="mono small">{job.projectId}</span> : '—' },
            { label: 'Created', value: fmtFullDate(job.createdAt) },
            { label: 'Started', value: job.startedAt ? fmtFullDate(job.startedAt) : '—' },
            { label: 'Finished', value: job.finishedAt ? fmtFullDate(job.finishedAt) : '—' },
            ...(job.startedAt && job.finishedAt ? [{ label: 'Duration', value: fmtDuration(new Date(job.finishedAt).getTime() - new Date(job.startedAt).getTime()) }] : []),
            { label: 'Cancel requested', value: job.cancelRequested ? 'Yes' : 'No' },
          ]} />
          <div>
            <div className="mini-label">Events ({events.length})</div>
            {events.length === 0 ? <div className="small muted">No events recorded yet.</div> : (
              <div className="job-events">
                {events.map((e: any) => (
                  <div key={e.seq} className={`job-event job-event-${e.level}`}>
                    <span className="mono small muted">{String(e.seq).padStart(3, '0')}</span>
                    <Badge tone={e.level === 'error' ? 'bad' : e.level === 'warn' ? 'warn' : 'muted'}>{e.type}</Badge>
                    <div className="job-event-msg">{e.message}<span className="small muted"> · {new Date(e.createdAt).toLocaleTimeString()}</span></div>
                  </div>
                ))}
              </div>
            )}
          </div>
          {job.result ? <div><div className="mini-label">Result</div><pre className="json-view">{JSON.stringify(job.result, null, 2)}</pre></div> : null}
        </div>
      ) : null}
    </Modal>
  );
}

function JobsTab() {
  const { projectId } = useApp();
  const [module, setModule] = useState('');
  const [status, setStatus] = useState('');
  const [scope, setScope] = useState<'project' | 'all'>('project');
  const [selected, setSelected] = useState<string | null>(null);
  const query = qs({ projectId: scope === 'project' ? projectId : undefined, module, status, limit: 200 });
  const { data, loading, error, reload } = useLoad<any>(() => api(`/api/jobs${query}`), [query], { pollMs: 2500 });
  const jobs: any[] = data?.jobs ?? [];
  const active = jobs.filter(j => !isTerminal(j.status)).length;

  return (
    <>
      {active > 0 ? <div className="banner banner-info"><RefreshCw size={15} className="spin-slow" /><div className="banner-text">{active} job{active === 1 ? '' : 's'} queued or running. This list refreshes automatically every few seconds. Click a job to follow its live events and result.</div></div> : null}
      <div className="filter-bar filter-bar-standalone">
        <Select value={scope} onChange={e => setScope(e.target.value as any)} className="select-sm"><option value="project">Current project</option><option value="all">All projects</option></Select>
        <Select value={module} onChange={e => setModule(e.target.value)} className="select-sm"><option value="">All modules</option>{['review', 'ghost', 'security', 'community', 'platform'].map(m => <option key={m} value={m}>{moduleLabel(m)}</option>)}</Select>
        <Select value={status} onChange={e => setStatus(e.target.value)} className="select-sm"><option value="">All statuses</option>{['queued', 'running', 'completed', 'failed', 'cancelled', 'timed_out', 'interrupted'].map(s => <option key={s} value={s}>{titleCase(s)}</option>)}</Select>
        <Button size="sm" variant="ghost" onClick={reload}><RefreshCw size={13} /> Refresh</Button>
        <span className="small muted filter-count">{jobs.length} job{jobs.length === 1 ? '' : 's'}</span>
      </div>
      <ErrorBanner error={error} onRetry={reload} />
      <Card pad={false}>
        {loading && jobs.length === 0 ? <div className="panel-pad"><Spinner label="Loading jobs…" /></div> : jobs.length === 0 ? (
          <EmptyState icon={<ListChecks size={24} />} title="No jobs found" text="Jobs are created whenever a review, Ghost Users test, security assessment or community simulation runs." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Job</th><th>Module</th><th>Type</th><th>Status</th><th>Progress</th><th>Message</th><th>Created</th></tr></thead>
              <tbody>
                {jobs.map(j => (
                  <tr key={j.id} className="clickable" onClick={() => setSelected(j.id)}>
                    <td className="mono small">{j.id}</td>
                    <td><Badge tone="muted">{moduleLabel(j.module)}</Badge></td>
                    <td className="mono small">{j.type}</td>
                    <td><StatusBadge status={j.status} /></td>
                    <td><div className="job-progress-cell"><ProgressBar value={j.progress ?? 0} tone={j.status === 'failed' ? 'bad' : j.status === 'completed' ? 'ok' : 'accent'} /><span className="mono small">{j.progress ?? 0}%</span></div></td>
                    <td className="small clamp-1">{j.error ? <span className="bad-text">{j.error}</span> : j.message || <span className="muted">—</span>}</td>
                    <td className="small muted" title={fmtDate(j.createdAt)}>{timeAgo(j.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {selected ? <JobModal jobId={selected} onClose={() => setSelected(null)} onChanged={reload} /> : null}
    </>
  );
}

function AuditTab() {
  const { projectId, projects } = useApp();
  const [action, setAction] = useState('');
  const [actionInput, setActionInput] = useState('');
  const [scope, setScope] = useState<'project' | 'all'>('project');
  const query = qs({ projectId: scope === 'project' ? projectId : undefined, action, limit: 200 });
  const { data, loading, error, reload } = useLoad<any>(() => api(`/api/audit${query}`), [query]);
  const entries: any[] = data?.entries ?? [];
  const projectName = (id: string | null) => projects.find(p => p.id === id)?.name ?? (id ? id : '—');
  return (
    <>
      <div className="filter-bar filter-bar-standalone">
        <Select value={scope} onChange={e => setScope(e.target.value as any)} className="select-sm"><option value="project">Current project</option><option value="all">All activity</option></Select>
        <div className="filter-search"><Input placeholder="Filter by action, e.g. finding, auth, simulation…" value={actionInput} onChange={e => setActionInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') setAction(actionInput.trim()); }} /></div>
        <Button size="sm" variant="secondary" onClick={() => setAction(actionInput.trim())}>Filter</Button>
        {action ? <Button size="sm" variant="ghost" onClick={() => { setAction(''); setActionInput(''); }}>Clear</Button> : null}
        <Button size="sm" variant="ghost" onClick={reload}><RefreshCw size={13} /> Refresh</Button>
        <span className="small muted filter-count">{entries.length} entries</span>
      </div>
      <ErrorBanner error={error} onRetry={reload} />
      <Card pad={false}>
        {loading && entries.length === 0 ? <div className="panel-pad"><Spinner label="Loading audit log…" /></div> : entries.length === 0 ? (
          <EmptyState icon={<ScrollText size={24} />} title="No audit entries" text={action ? 'No actions match that filter.' : 'Actions like sign-ins, token creation, project changes, findings triage, risk approvals and engine runs are recorded here.'} />
        ) : (
          <div className="table-wrap">
            <table className="table table-audit">
              <thead><tr><th>When</th><th>Action</th><th>Entity</th><th>Project</th><th>Details</th><th>IP</th></tr></thead>
              <tbody>
                {entries.map(e => (
                  <tr key={e.id}>
                    <td className="small muted" title={fmtFullDate(e.createdAt)}>{timeAgo(e.createdAt)}</td>
                    <td><span className="mono small strong">{e.action}</span></td>
                    <td className="small"><span className="muted">{e.entityType}</span> <span className="mono">{e.entityId ?? '—'}</span></td>
                    <td className="small">{scope === 'all' ? projectName(e.projectId) : ''}</td>
                    <td className="small">{e.metadata && Object.keys(e.metadata).length ? <span className="mono audit-meta">{JSON.stringify(e.metadata)}</span> : <span className="muted">—</span>}</td>
                    <td className="small mono muted">{e.ip ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function SystemTab() {
  const { data, loading, error, reload } = useLoad<any>(() => api('/api/system/status'), [], { pollMs: 8000 });
  if (loading && !data) return <div className="panel-pad"><Spinner label="Loading system status…" /></div>;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  if (!data) return null;
  return (
    <>
      <div className="stat-grid stat-grid-6">
        <div className="stat"><div className="stat-label">Version</div><div className="stat-value">{data.version}</div><div className="stat-hint">DryLaunch server</div></div>
        <div className="stat"><div className="stat-label">Users</div><div className="stat-value">{data.users}</div><div className="stat-hint">Registered accounts</div></div>
        <div className="stat"><div className="stat-label">Projects</div><div className="stat-value">{data.projects}</div><div className="stat-hint">Across all users</div></div>
        <div className="stat"><div className="stat-label">Queue</div><div className="stat-value">{data.queue?.running ?? 0}<span className="stat-of"> running</span></div><div className="stat-hint">{data.queue?.queued ?? 0} queued</div></div>
        <div className="stat"><div className="stat-label">AI routes</div><div className="stat-value">{data.ai?.configuredTasks?.length ?? 0}<span className="stat-of"> / {data.ai?.tasks?.length ?? 0}</span></div><div className="stat-hint">{data.ai?.providers ?? 0} provider(s)</div></div>
        <div className="stat"><div className="stat-label">Chrome relays</div><div className="stat-value">{data.modules?.ghost?.relayOnline ?? 0}<span className="stat-of"> online</span></div><div className="stat-hint">{data.modules?.ghost?.relaySessions ?? 0} paired session(s)</div></div>
      </div>
      <div className="two-col">
        <Card title="Modules">
          <div className="module-status-list">
            {['review', 'ghost', 'security', 'community'].map(m => (
              <div key={m} className="module-status-row">
                <span className="strong">{moduleLabel(m)}</span>
                <Badge tone={data.modules?.[m]?.ready ? 'ok' : 'bad'}>{data.modules?.[m]?.ready ? <><CheckCircle2 size={11} /> ready</> : 'unavailable'}</Badge>
                <span className="small muted">
                  {m === 'review' ? (data.modules.review.githubConnected ? 'GitHub connected' : 'GitHub not connected. Local diff reviews still work') : null}
                  {m === 'ghost' ? (data.modules.ghost.playwrightInstalled ? 'Playwright browser detected' : 'No Playwright browser installed. Use the Chrome extension relay') : null}
                  {m === 'security' ? 'Scope-enforcing client active; active checks require approval unless pre-approved' : null}
                  {m === 'community' ? (data.modules.community.aiConfigured ? 'AI voice enrichment configured' : 'Deterministic mode. No AI route for community controllers') : null}
                </span>
              </div>
            ))}
          </div>
          <div className="browser-note" style={{ marginTop: 12 }}><Activity size={14} /><span>{data.modules?.ghost?.note}</span></div>
        </Card>
        <Card title="Runtime">
          <KV items={[
            { label: 'Server time', value: fmtFullDate(data.time) },
            { label: 'Node', value: <span className="mono small">{data.resources?.node ?? '—'}</span> },
            { label: 'Platform', value: <span className="mono small">{data.resources?.platform ?? '—'}</span> },
            { label: 'Uptime', value: fmtDuration((data.resources?.uptimeSec ?? 0) * 1000) },
            { label: 'Memory (RSS)', value: `${data.resources?.memoryRssMb ?? '—'} MB` },
            { label: 'Data directory', value: <span className="mono small">{data.resources?.dataDir ?? '—'}</span> },
            { label: 'Evidence files', value: String(data.resources?.evidenceFiles ?? 0) },
            { label: 'Queue by status', value: Object.entries(data.queue?.byStatus ?? {}).map(([k, v]) => `${v} ${k}`).join(', ') || 'No jobs yet' },
          ]} />
        </Card>
      </div>
      <Card title="AI tasks" subtitle="Tasks with a configured route use AI when their engine calls them; all others run deterministically." pad={false}>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Task</th><th>ID</th><th>Status</th><th>Provider</th><th>Model</th></tr></thead>
            <tbody>
              {(data.ai?.tasks ?? []).map((t: any) => (
                <tr key={t.task}>
                  <td className="strong">{t.label}</td><td className="mono small">{t.task}</td>
                  <td>{t.configured ? <Badge tone="ok">AI enabled</Badge> : <Badge tone="muted">Deterministic</Badge>}</td>
                  <td className="small mono">{t.providerId ?? '—'}</td><td className="small mono">{t.model ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

export function SettingsPage() {
  const { projectId, project } = useApp();
  const ghostEnabled = Boolean(project?.appUrl);
  const settingsTabs = ghostEnabled ? SETTINGS_TABS : SETTINGS_TABS.filter(t => t.id !== 'relay');
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab') ?? 'tokens';
  const tab = settingsTabs.some(t => t.id === requested) ? requested : 'tokens';
  const setTab = (id: string) => { const p = new URLSearchParams(params); if (id === 'tokens') p.delete('tab'); else p.set('tab', id); setParams(p, { replace: true }); };

  return (
    <>
      <PageHeader eyebrow="Configure" title="Settings" sub="API tokens, the zero-download Chrome browser relay, the job queue, audit trail and system status." />
      <Tabs active={tab} onChange={setTab} tabs={settingsTabs} />
      {tab === 'tokens' ? <TokensTab /> : null}
      {tab === 'relay' ? (
        <>
          <InfoBanner tone="info"><Radio size={15} /><div className="banner-text">The DryLaunch Relay Chrome extension lets Ghost Users drive a real Chrome tab without downloading Chromium on the server. Sessions belong to the current project when one is selected. You can also manage relays from <strong>Ghost Users → Browser Relay</strong>.</div></InfoBanner>
          {!projectId ? <div className="banner banner-warn"><AlertTriangle size={15} /><div className="banner-text">No project is selected. You can still pair a relay; select a project first if you want to bind the relay to it.</div></div> : null}
          <RelayTab projectId={projectId} onChanged={() => { /* relay tab polls */ }} />
        </>
      ) : null}
      {tab === 'jobs' ? <JobsTab /> : null}
      {tab === 'audit' ? <AuditTab /> : null}
      {tab === 'system' ? <SystemTab /> : null}
    </>
  );
}
