import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Activity, Bot, Chrome, Copy, KeyRound, Play, Plus, Radio, Trash2, UserRound } from '../components/icons';
import { useApp, useLoad } from '../state';
import { api } from '../lib/api';
import { PageHeader, ProjectGate } from '../components/Layout';
import { Badge, Button, Card, ConfirmButton, CopyButton, EmptyState, ErrorBanner, Field, InfoBanner, Input, KV, Modal, Select, StatusBadge, Tabs, TextArea } from '../components/ui';
import { fmtDate, isTerminal, statusTone, timeAgo, titleCase } from '../lib/format';

function NewRunModal({ open, onClose, project, personas, relaySessions, status, onCreated, goRelay }: {
  open: boolean; onClose: () => void; project: any; personas: any[]; relaySessions: any[]; status: any; onCreated: (id: string) => void; goRelay: () => void;
}) {
  const { toast } = useApp();
  const online = relaySessions.filter(s => s.online);
  const playwright = Boolean(status?.modules?.ghost?.playwrightInstalled);
  const [personaId, setPersonaId] = useState('');
  const [name, setName] = useState('');
  const [objective, setObjective] = useState('Sign up for a new account and reach the welcome or dashboard screen');
  const [startUrl, setStartUrl] = useState(project?.appUrl || '');
  const [allowedDomains, setAllowedDomains] = useState('');
  const [boundaries, setBoundaries] = useState('');
  const [maxSteps, setMaxSteps] = useState('12');
  const [mode, setMode] = useState('auto');
  const [browserMode, setBrowserMode] = useState('auto');
  const [relaySessionId, setRelaySessionId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setStartUrl(project?.appUrl || '');
    setBrowserMode('auto');
    setPersonaId(personas.find(p => p.isPreset)?.id ?? personas[0]?.id ?? '');
    setRelaySessionId(online[0]?.id ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = async () => {
    setError(null);
    if (!objective.trim()) { setError('Describe what the tester should try to accomplish.'); return; }
    try { new URL(startUrl); } catch { setError('Start URL must be a valid absolute URL (https://…).'); return; }
    setBusy(true);
    try {
      const res = await api('/api/ghost/runs', { body: {
        projectId: project.id, personaId: personaId || undefined, name: name.trim() || undefined, objective: objective.trim(), startUrl: startUrl.trim(),
        allowedDomains: allowedDomains.split(',').map(s => s.trim()).filter(Boolean),
        boundaries: boundaries.trim() || undefined, maxSteps: Number(maxSteps) || 12, mode, browserMode,
        relaySessionId: browserMode === 'extension' && relaySessionId ? relaySessionId : undefined,
      } });
      toast('ok', res.browserNote ?? 'Ghost run created.');
      onCreated(res.run.id);
    } catch (e: any) { setError(e?.message ?? 'Could not start the run'); }
    finally { setBusy(false); }
  };

  const backendHint = browserMode === 'extension'
    ? (online.length > 0 ? `Will use ${online[0].label} via the DryLaunch Relay Chrome extension. No server browser download.` : 'No Chrome relay is online. Pair the extension in the Browser Relay tab first.')
    : browserMode === 'playwright'
      ? (playwright ? 'Will use the server-side Playwright Chromium browser.' : 'No Playwright Chromium is installed on the server. Use the Chrome extension relay instead.')
      : (online.length > 0 ? `Auto: an online Chrome relay is available (${online.length}) and will be preferred, with zero downloads.` : playwright ? 'Auto: no relay is online, so the run will use server-side Playwright.' : 'Auto: no relay is online and no Playwright browser is installed, so the run will fail. Pair the Chrome extension relay for zero-download testing.');

  return (
    <Modal open={open} onClose={onClose} title="New Ghost Users test" subtitle="A fresh browser context is created for each run. The tester follows the persona's habits and your objective." wide
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit} loading={busy}><Play size={14} /> Start test</Button></>}>
      <div className="form-grid">
        {error ? <div className="banner banner-error span-2">{error}</div> : null}
        <Field label="Persona" className="span-2" hint="Presets are read-only; create custom personas in the Personas tab.">
          <Select value={personaId} onChange={e => setPersonaId(e.target.value)}>
            {personas.map(p => <option key={p.id} value={p.id}>{p.isPreset ? 'Preset' : 'Custom'}: {p.name} · {p.role}</option>)}
          </Select>
        </Field>
        <Field label="Objective" required className="span-2" hint='State the user goal and the success signal, e.g. "Create an account and reach the dashboard".'>
          <TextArea rows={2} value={objective} onChange={e => setObjective(e.target.value)} />
        </Field>
        <Field label="Start URL" required><Input value={startUrl} onChange={e => setStartUrl(e.target.value)} placeholder="https://staging.example.com/" /></Field>
        <Field label="Run name" hint="Optional label for the runs list."><Input value={name} onChange={e => setName(e.target.value)} placeholder="Signup journey: Maya" /></Field>
        <Field label="Extra allowed domains" hint="Comma separated. The start URL's host is always allowed."><Input value={allowedDomains} onChange={e => setAllowedDomains(e.target.value)} placeholder="checkout.stripe.com, auth.example.com" /></Field>
        <Field label="Max steps"><Input type="number" min={1} max={40} value={maxSteps} onChange={e => setMaxSteps(e.target.value)} /></Field>
        <Field label="Tester mode" hint="auto uses the AI browser agent when a browser_agent route exists, otherwise deterministic goal-directed exploration in a real browser.">
          <Select value={mode} onChange={e => setMode(e.target.value)}><option value="auto">auto</option><option value="ai">ai (requires configured route)</option><option value="heuristic">heuristic (deterministic)</option></Select>
        </Field>
        <Field label="Boundaries" className="span-2" hint="What the tester must not do. Defaults to exploring only, no payments or destructive actions."><TextArea rows={2} value={boundaries} onChange={e => setBoundaries(e.target.value)} placeholder="Do not enter real payment details, delete data or change security settings." /></Field>

        <div className="span-2">
          <div className="field-label">Browser backend</div>
          <div className="backend-grid">
            <button type="button" className={`backend-opt ${browserMode === 'auto' ? 'active' : ''}`} onClick={() => setBrowserMode('auto')}>
              <span className="backend-ico"><Activity size={18} /></span><strong>Auto</strong><span>Prefer a connected Chrome relay, fall back to Playwright.</span>
            </button>
            <button type="button" className={`backend-opt ${browserMode === 'extension' ? 'active' : ''}`} onClick={() => setBrowserMode('extension')}>
              <span className="backend-ico"><Chrome size={18} /></span><strong>Chrome extension relay {online.length > 0 ? <Badge tone="ok">{online.length} online</Badge> : <Badge tone="warn">offline</Badge>}</strong><span>Zero-download: drives a tab in your own Chrome.</span>
            </button>
            <button type="button" className={`backend-opt ${browserMode === 'playwright' ? 'active' : ''}`} onClick={() => setBrowserMode('playwright')}>
              <span className="backend-ico"><Bot size={18} /></span><strong>Playwright {playwright ? <Badge tone="ok">installed</Badge> : <Badge tone="muted">not installed</Badge>}</strong><span>Server-side Chromium. Requires a browser download.</span>
            </button>
          </div>
          <div className={`backend-note ${(browserMode === 'extension' && online.length === 0) || (browserMode === 'playwright' && !playwright) || (browserMode === 'auto' && online.length === 0 && !playwright) ? 'warn' : ''}`}>{backendHint}</div>
          {browserMode === 'extension' ? (
            online.length === 0
              ? <Button size="sm" variant="secondary" onClick={goRelay}><Radio size={13} /> Pair a Chrome relay</Button>
              : online.length > 1 ? (
                <Field label="Relay session"><Select value={relaySessionId} onChange={e => setRelaySessionId(e.target.value)}>{online.map(s => <option key={s.id} value={s.id}>{s.label} · {s.id}</option>)}</Select></Field>
              ) : null
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

const PERSONA_EMPTY = { name: '', role: '', age: '', background: '', techFamiliarity: 'medium', goals: '', preferences: '', expectations: '', behaviors: '', experience: '', accessibilityNeeds: '', scope: 'project' };

function PersonaModal({ open, onClose, projectId, editing, initial, onSaved }: {
  open: boolean; onClose: () => void; projectId: string; editing: any | null; initial?: any | null; onSaved: () => void;
}) {
  const { toast } = useApp();
  const [form, setForm] = useState(PERSONA_EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setError(null);
    const src = editing ?? initial;
    if (src) {
      setForm({
        name: editing ? src.name : `${src.name} (custom)`, role: src.role ?? '', age: src.age ? String(src.age) : '', background: src.background ?? '',
        techFamiliarity: src.techFamiliarity ?? 'medium', goals: (src.goals ?? []).join('\n'), preferences: (src.preferences ?? []).join('\n'),
        expectations: (src.expectations ?? []).join('\n'), behaviors: (src.behaviors ?? []).join('\n'), experience: src.experience ?? '', accessibilityNeeds: src.accessibilityNeeds ?? '', scope: src.projectId ? 'project' : 'project',
      });
    } else setForm(PERSONA_EMPTY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing, initial]);
  const set = (k: keyof typeof PERSONA_EMPTY, v: string) => setForm(f => ({ ...f, [k]: v }));
  const lines = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean);
  const save = async () => {
    if (!form.name.trim()) { setError('Name is required.'); return; }
    setError(null); setBusy(true);
    const body: any = {
      name: form.name.trim(), role: form.role, background: form.background, age: form.age ? Number(form.age) : null, techFamiliarity: form.techFamiliarity,
      goals: lines(form.goals), preferences: lines(form.preferences), expectations: lines(form.expectations), behaviors: lines(form.behaviors),
      experience: form.experience, accessibilityNeeds: form.accessibilityNeeds, projectId: form.scope === 'shared' ? null : projectId,
    };
    try {
      if (editing) await api(`/api/ghost/personas/${editing.id}`, { method: 'PATCH', body });
      else await api('/api/ghost/personas', { body });
      toast('ok', editing ? 'Persona updated.' : 'Persona created.');
      onClose(); onSaved();
    } catch (e: any) { setError(e?.message ?? 'Could not save persona'); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={editing ? 'Edit persona' : 'New persona'} subtitle="Personas guide how the Ghost tester behaves and how the AI agent reasons." wide
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} loading={busy}>{editing ? 'Save persona' : 'Create persona'}</Button></>}>
      <div className="form-grid">
        {error ? <div className="banner banner-error span-2">{error}</div> : null}
        <Field label="Name" required><Input value={form.name} onChange={e => set('name', e.target.value)} placeholder="Maya Chen" /></Field>
        <Field label="Role"><Input value={form.role} onChange={e => set('role', e.target.value)} placeholder="First-time buyer" /></Field>
        <Field label="Age"><Input type="number" min={13} max={120} value={form.age} onChange={e => set('age', e.target.value)} /></Field>
        <Field label="Tech familiarity"><Select value={form.techFamiliarity} onChange={e => set('techFamiliarity', e.target.value)}><option value="low">low</option><option value="medium">medium</option><option value="high">high</option></Select></Field>
        <Field label="Background" className="span-2"><TextArea rows={2} value={form.background} onChange={e => set('background', e.target.value)} placeholder="Who they are, their context and habits." /></Field>
        <Field label="Goals" hint="One per line."><TextArea rows={3} value={form.goals} onChange={e => set('goals', e.target.value)} /></Field>
        <Field label="Preferences" hint="One per line."><TextArea rows={3} value={form.preferences} onChange={e => set('preferences', e.target.value)} /></Field>
        <Field label="Expectations" hint="One per line."><TextArea rows={3} value={form.expectations} onChange={e => set('expectations', e.target.value)} /></Field>
        <Field label="Behaviors" hint="One per line."><TextArea rows={3} value={form.behaviors} onChange={e => set('behaviors', e.target.value)} /></Field>
        <Field label="Experience"><TextArea rows={2} value={form.experience} onChange={e => set('experience', e.target.value)} /></Field>
        <Field label="Accessibility needs"><TextArea rows={2} value={form.accessibilityNeeds} onChange={e => set('accessibilityNeeds', e.target.value)} /></Field>
        <Field label="Scope" className="span-2"><Select value={form.scope} onChange={e => set('scope', e.target.value)}><option value="project">This project only</option><option value="shared">Shared across all projects</option></Select></Field>
      </div>
    </Modal>
  );
}

export function RelayTab({ projectId, onChanged }: { projectId: string; onChanged: () => void }) {
  const { toast } = useApp();
  const { data, reload, error } = useLoad<any>(() => api(`/api/browser/relay/sessions?projectId=${projectId}`), [projectId], { pollMs: 4000 });
  const [label, setLabel] = useState('');
  const [issue, setIssue] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const sessions: any[] = data?.sessions ?? [];
  const ext = data?.extension;

  const create = async () => {
    setBusy(true);
    try {
      const res = await api('/api/browser/relay/sessions', { body: { label: label.trim() || undefined, projectId } });
      setIssue({ pairCode: res.pairCode, expiresAt: res.pairExpiresAt, instructions: res.instructions, sessionId: res.session.id });
      setLabel('');
      await reload(); onChanged();
    } catch (e: any) { toast('error', e?.message ?? 'Could not create pairing session'); }
    finally { setBusy(false); }
  };
  const disconnect = async (id: string) => { try { await api(`/api/browser/relay/sessions/${id}/disconnect`, { method: 'POST' }); toast('ok', 'Relay disconnected.'); await reload(); onChanged(); } catch (e: any) { toast('error', e?.message ?? 'Failed'); } };
  const remove = async (id: string) => { try { await api(`/api/browser/relay/sessions/${id}`, { method: 'DELETE' }); if (issue?.sessionId === id) setIssue(null); toast('ok', 'Relay session deleted.'); await reload(); onChanged(); } catch (e: any) { toast('error', e?.message ?? 'Failed'); } };

  return (
    <>
      <ErrorBanner error={error} onRetry={reload} />
      <div className="two-col two-col-wide-left">
        <Card title="Pair a Chrome relay" subtitle="No Chromium download. The DryLaunch Relay Chrome extension drives a dedicated tab in your own browser through chrome.debugger (CDP).">
          {issue ? (
            <div className="pair-box">
              <div className="pair-code-label">Pairing code. Single use, expires {new Date(issue.expiresAt).toLocaleTimeString()}</div>
              <div className="pair-code-row"><code className="pair-code">{issue.pairCode}</code><CopyButton text={issue.pairCode} label="Copy code" /></div>
              <ol className="pair-steps">
                <li>Open <code>chrome://extensions</code>, enable <strong>Developer mode</strong>, click <strong>Load unpacked</strong> and pick the <code>apps/extension</code> folder in the DryLaunch repository.</li>
                <li>Open the <strong>DryLaunch Relay</strong> extension popup.</li>
                <li>Enter server URL <code>{location.origin}</code> and paste the pairing code above.</li>
                <li>Click <strong>Connect</strong>. This page refreshes automatically and the session turns online.</li>
              </ol>
              <div className="small muted">The extension blocks every request outside the run's authorized domains at the network layer and captures console, page errors, network failures and dialogs.</div>
            </div>
          ) : (
            <div className="pair-create">
              <Field label="Relay label" hint="A friendly name, e.g. Chrome on my laptop."><Input value={label} onChange={e => setLabel(e.target.value)} placeholder="Work Chrome" /></Field>
              <Button variant="primary" onClick={create} loading={busy}><KeyRound size={14} /> Generate pairing code</Button>
            </div>
          )}
          {!issue && ext ? (
            <div className="relay-install">
              <div className="relay-install-title">Installing the extension (one time)</div>
              <p className="small">{ext.install}</p>
              <div className="chip-row">{ext.capabilities?.map((c: string) => <Badge key={c} tone="muted">{c}</Badge>)}</div>
            </div>
          ) : null}
        </Card>

        <Card title="How the relay works">
          <ul className="info-list">
            <li><strong>Zero download</strong>: commands run in your Chrome via <code>chrome.debugger</code>; DryLaunch never downloads a browser.</li>
            <li><strong>Playwright-like commands</strong>: navigate, click, fill, press, select, scroll, evaluate, screenshots, console/page errors/network/dialog capture.</li>
            <li><strong>Scope enforced</strong>: the extension fails out-of-scope hosts inside the browser; the server also validates every URL.</li>
            <li><strong>Authenticated transport</strong>: pairing exchanges a one-time code for a relay token (stored hashed); sessions auto-expire when the popup/background stops polling for 45s.</li>
            <li><strong>Honest limits</strong>: the tab is dedicated while a run is active; keep Chrome open. If the relay drops mid-run the run fails with a clear error and partial evidence is kept.</li>
          </ul>
        </Card>
      </div>

      <Card title={`Relay sessions (${sessions.length})`} subtitle="Sessions refresh every few seconds. Green means the extension polled within the last 45 seconds." pad={false}>
        {sessions.length === 0 ? <EmptyState icon={<Radio size={24} />} title="No relay sessions yet" text="Generate a pairing code and connect the DryLaunch Relay extension." /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Session</th><th>Status</th><th>Browser</th><th>Last seen</th><th>Created</th><th /></tr></thead>
              <tbody>
                {sessions.map(s => (
                  <tr key={s.id}>
                    <td><div className="strong">{s.label}</div><div className="muted mono small">{s.id}</div></td>
                    <td><StatusBadge status={s.status} label={s.online ? 'Online' : titleCase(s.status)} /></td>
                    <td className="small">{s.browser?.name ? `${s.browser.name} ${s.browser.version ?? ''}` : '—'}</td>
                    <td className="small muted">{s.lastSeenAt ? timeAgo(s.lastSeenAt) : '—'}</td>
                    <td className="small muted">{fmtDate(s.createdAt)}</td>
                    <td><div className="row-actions end">{s.status === 'connected' || s.status === 'offline' ? <Button size="sm" variant="secondary" onClick={() => { void disconnect(s.id); }}>Disconnect</Button> : null}<ConfirmButton confirmLabel="Delete?" onConfirm={() => remove(s.id)}><Trash2 size={13} /></ConfirmButton></div></td>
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

export function GhostPage() {
  const { projectId, project, toast } = useApp();
  const ghostEnabled = Boolean(project?.appUrl);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'runs';
  const [runOpen, setRunOpen] = useState(false);
  const [personaModal, setPersonaModal] = useState<{ open: boolean; editing: any | null; initial?: any | null }>({ open: false, editing: null });
  const { data: runsData, reload: reloadRuns, error: runsError } = useLoad<any>(() => api(`/api/ghost/runs?projectId=${projectId}`), [projectId], { pollMs: 4000, enabled: Boolean(projectId) && ghostEnabled });
  const { data: personasData, reload: reloadPersonas } = useLoad<any>(() => api(`/api/ghost/personas?projectId=${projectId}`), [projectId], { enabled: Boolean(projectId) && ghostEnabled });
  const { data: status, reload: reloadStatus } = useLoad<any>(() => api('/api/system/status'), [], { enabled: Boolean(projectId) && ghostEnabled });
  const [relayTick, setRelayTick] = useState(0);
  const { data: relayData, reload: reloadRelays } = useLoad<any>(() => api(`/api/browser/relay/sessions?projectId=${projectId}`), [projectId, relayTick], { enabled: Boolean(projectId) && ghostEnabled });
  const runs: any[] = runsData?.runs ?? [];
  const personas: any[] = personasData?.personas ?? [];
  const relays: any[] = relayData?.sessions ?? [];
  const online = relays.filter(r => r.online);

  const setTab = (id: string) => { const p = new URLSearchParams(params); if (id === 'runs') p.delete('tab'); else p.set('tab', id); setParams(p, { replace: true }); };
  const shiftRelays = () => { setRelayTick(t => t + 1); void reloadRelays(); void reloadStatus(); };

  const deletePersona = async (id: string) => { try { await api(`/api/ghost/personas/${id}`, { method: 'DELETE' }); toast('ok', 'Persona deleted.'); await reloadPersonas(); } catch (e: any) { toast('error', e?.message ?? 'Delete failed'); } };
  const deleteRun = async (id: string) => { try { await api(`/api/ghost/runs/${id}`, { method: 'DELETE' }); toast('ok', 'Run deleted.'); await reloadRuns(); } catch (e: any) { toast('error', e?.message ?? 'Delete failed'); } };

  if (project && !project.appUrl) {
    return (
      <>
        <PageHeader eyebrow="Engine" title="Ghost Users" sub="Browser tests run by personas in a fresh context. Use your own Chrome through the zero-download relay or server-side Playwright." />
        <div className="card">
          <EmptyState icon={<Bot size={26} />} title="Ghost Users needs a website"
            text="This project has no website, so browser tests are off. Add an App URL in project settings to turn Ghost Users on."
            action={<Button variant="primary" onClick={() => navigate('/projects')}>Open Projects</Button>} />
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader eyebrow="Engine" title="Ghost Users" sub="Browser tests run by personas in a fresh context. Use your own Chrome through the zero-download relay or server-side Playwright."
        actions={<Button variant="primary" onClick={() => setRunOpen(true)} disabled={!projectId}><Plus size={15} /> New test run</Button>} />
      <ProjectGate needs="Create or select a project to run Ghost Users browser tests.">
        {proj => (
          <>
            <Tabs tabs={[{ id: 'runs', label: 'Test runs', count: runs.length }, { id: 'personas', label: 'Personas', count: personas.length }, { id: 'relay', label: 'Browser Relay', count: online.length || undefined }]} active={tab} onChange={setTab} />
            {tab === 'runs' ? (
              <>
                <ErrorBanner error={runsError} onRetry={reloadRuns} />
                {online.length === 0 && !status?.modules?.ghost?.playwrightInstalled ? (
                  <InfoBanner tone="warn"><Bot size={15} /> <div className="banner-text">No Chrome relay is online and no Playwright browser is installed on the server. Pair the DryLaunch Relay Chrome extension in the <button className="link-btn" onClick={() => setTab('relay')}>Browser Relay tab</button>. It needs no browser download.</div></InfoBanner>
                ) : null}
                <Card pad={false}>
                  {runs.length === 0 ? (
                    <EmptyState icon={<Bot size={26} />} title="No browser tests yet" text="Pick a persona, give the tester an objective and a start URL. Every step, screenshot, console error and network failure becomes evidence."
                      action={<Button variant="primary" onClick={() => setRunOpen(true)}><Play size={14} /> New test run</Button>} />
                  ) : (
                    <div className="table-wrap">
                      <table className="table table-gruns">
                        <thead><tr><th>Test</th><th>Persona</th><th>Backend</th><th>Outcome</th><th>Status</th><th>Created</th><th /></tr></thead>
                        <tbody>
                          {runs.map(r => (
                            <tr key={r.id} className="clickable" onClick={() => navigate(`/ghost/${r.id}`)}>
                              <td><div className="strong">{r.name || r.objective.slice(0, 70)}</div><div className="muted small clamp-1">{r.objective}</div></td>
                              <td className="small">{r.persona?.name ?? 'Generic'}</td>
                              <td>{r.browserBackend === 'extension' ? <Badge tone="accent"><Chrome size={11} /> Chrome relay</Badge> : r.browserBackend === 'playwright' ? <Badge tone="info">Playwright</Badge> : <Badge tone="muted">{r.browserMode}</Badge>}</td>
                              <td>{r.status === 'completed' ? (r.result?.goalMet ? <Badge tone="ok">Goal met</Badge> : <Badge tone="warn">Goal not met</Badge>) : r.status === 'failed' ? <Badge tone="bad">Failed</Badge> : <span className="muted">—</span>}</td>
                              <td><StatusBadge status={r.status} /></td>
                              <td className="small muted">{timeAgo(r.createdAt)}</td>
                              <td onClick={e => e.stopPropagation()}><ConfirmButton confirmLabel="Delete?" onConfirm={() => deleteRun(r.id)}><Trash2 size={13} /></ConfirmButton></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              </>
            ) : null}

            {tab === 'personas' ? (
              <>
                <div className="section-head"><div><h2 className="section-title">Tester personas</h2><p className="section-sub">Presets are read-only. Duplicate one as a custom persona or create your own; custom personas can be project-scoped or shared.</p></div><Button variant="primary" onClick={() => setPersonaModal({ open: true, editing: null })}><Plus size={14} /> New persona</Button></div>
                <div className="persona-grid">
                  {personas.map(p => (
                    <article key={p.id} className="persona-card">
                      <div className="persona-head">
                        <span className="persona-avatar"><UserRound size={18} /></span>
                        <div><div className="persona-name">{p.name}</div><div className="persona-role">{p.role} {p.age ? `· ${p.age}` : ''}</div></div>
                        <div className="persona-badges">{p.isPreset ? <Badge tone="muted">Preset</Badge> : <Badge tone="accent">{p.projectId ? 'Custom' : 'Shared'}</Badge>}<Badge tone="info">{p.techFamiliarity} tech</Badge></div>
                      </div>
                      <p className="persona-bg">{p.background || 'No background provided.'}</p>
                      {p.goals?.length ? <div className="persona-section"><span className="mini-label">Goals</span><div className="chip-row">{p.goals.map((g: string, i: number) => <span key={i} className="chip">{g}</span>)}</div></div> : null}
                      {p.behaviors?.length ? <div className="persona-section"><span className="mini-label">Behaviors</span><div className="chip-row">{p.behaviors.map((g: string, i: number) => <span key={i} className="chip chip-soft">{g}</span>)}</div></div> : null}
                      {p.accessibilityNeeds ? <div className="persona-section"><span className="mini-label">Accessibility</span><div className="small muted">{p.accessibilityNeeds}</div></div> : null}
                      <div className="persona-foot">
                        {p.isPreset
                          ? <Button size="sm" variant="secondary" onClick={() => setPersonaModal({ open: true, editing: null, initial: p })}><Copy size={13} /> Duplicate as custom</Button>
                          : <><Button size="sm" variant="secondary" onClick={() => setPersonaModal({ open: true, editing: p })}>Edit</Button><ConfirmButton confirmLabel="Delete?" onConfirm={() => deletePersona(p.id)}><Trash2 size={13} /></ConfirmButton></>}
                      </div>
                    </article>
                  ))}
                </div>
              </>
            ) : null}

            {tab === 'relay' ? <RelayTab projectId={projectId} onChanged={shiftRelays} /> : null}

            <NewRunModal open={runOpen} onClose={() => setRunOpen(false)} project={proj} personas={personas} relaySessions={relays} status={status}
              onCreated={id => { setRunOpen(false); navigate(`/ghost/${id}`); }} goRelay={() => { setRunOpen(false); setTab('relay'); }} />
            <PersonaModal open={personaModal.open} onClose={() => setPersonaModal({ open: false, editing: null })} projectId={projectId} editing={personaModal.editing} initial={personaModal.initial}
              onSaved={() => { void reloadPersonas(); }} />
          </>
        )}
      </ProjectGate>
    </>
  );
}
