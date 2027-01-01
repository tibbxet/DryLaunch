import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Download, FileJson, FileText, Layers, MessageCircle,
  MessageSquare, RefreshCw, Send, Square, Trash2, Users,
} from '../components/icons';
import { useApp, useLoad } from '../state';
import { api, qs } from '../lib/api';
import { PageHeader } from '../components/Layout';
import { Badge, Button, Card, ConfirmButton, EmptyState, ErrorBanner, Field, InfoBanner, Input, KV, Modal, ProgressBar, Select, Spinner, StatusBadge, Tabs, TextArea } from '../components/ui';
import { Markdown } from '../components/Markdown';
import { fmtDate, fmtDuration, fmtNumber, fmtPct, isTerminal, statusTone, timeAgo, titleCase } from '../lib/format';

const STATE_LABELS: Record<string, string> = {
  unaware: 'Unaware', aware: 'Aware', considering: 'Considering', trial: 'Trial', adopted: 'Adopted', active: 'Active',
  advocate: 'Advocate', churned: 'Churned', detractor: 'Detractor',
};

function funnelRows(funnel: Record<string, number>, total: number) {
  const order: [string, string][] = [
    ['unaware', 'Unaware'], ['aware', 'Aware'], ['considering', 'Considering'], ['trial', 'Trial'], ['trialStarted', 'Started trial'],
    ['adoptedOrActive', 'Adopted or active'], ['advocates', 'Advocates'], ['churned', 'Churned / lapsed'], ['detractors', 'Detractors'],
  ];
  return order.filter(([k]) => funnel?.[k] !== undefined).map(([k, label]) => ({ key: k, label, count: funnel[k] ?? 0, pct: total ? (funnel[k] ?? 0) / total * 100 : 0 }));
}

function MetricTile({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: string; tone?: 'ok' | 'warn' | 'bad' }) {
  return <div className={`metric-tile ${tone ? `metric-${tone}` : ''}`}><div className="metric-label">{label}</div><div className="metric-value">{value}</div>{hint ? <div className="metric-hint">{hint}</div> : null}</div>;
}

function ReplayModal({ open, onClose, sim, onCreated }: { open: boolean; onClose: () => void; sim: any; onCreated: (id: string) => void }) {
  const { toast } = useApp();
  const [title, setTitle] = useState('');
  const [seedMode, setSeedMode] = useState<'same' | 'custom' | 'random'>('same');
  const [seed, setSeed] = useState('');
  const [keepGhost, setKeepGhost] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) { setError(null); setTitle(`Replay: ${sim?.title ?? ''}`); setSeed(''); const cfg = sim?.configuration ?? {}; setSeedMode('same'); setKeepGhost(Boolean(cfg.useGhostUsers)); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const submit = async () => {
    setError(null); setBusy(true);
    try {
      const body: any = { title: title.trim() || undefined };
      if (seedMode === 'random') body.seed = null;
      else if (seedMode === 'custom') body.seed = seed.trim();
      if (body.seed === '') delete body.seed;
      body.useGhostUsers = keepGhost && Boolean(sim?.configuration?.ghostRunId);
      const res = await api(`/api/community/simulations/${sim.id}/replay`, { body });
      toast('ok', seedMode === 'same' ? 'Replay queued with the same seed. Deterministic results should match unless AI enrichment is configured.' : 'Replay queued with a new seed.');
      onCreated(res.simulation.id);
    } catch (e: any) { setError(e?.message ?? 'Replay failed'); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Replay simulation" subtitle="Replay reuses the exact configuration and inputs, including the interview snapshot, sources, population size and AI call budget."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit} loading={busy}><RefreshCw size={14} /> Start replay</Button></>}>
      <div className="form-grid">
        {error ? <div className="banner banner-error span-2">{error}</div> : null}
        <Field label="Run title" className="span-2"><Input value={title} onChange={e => setTitle(e.target.value)} /></Field>
        <Field label="Seed" className="span-2" hint="Same seed reproduces identical deterministic outcomes. A different seed produces a different population and trajectory.">
          <Select value={seedMode} onChange={e => setSeedMode(e.target.value as any)}>
            <option value="same">Same seed ({sim?.seed}), verify reproducibility</option>
            <option value="custom">Custom seed</option>
            <option value="random">New random seed, sensitivity check</option>
          </Select>
        </Field>
        {seedMode === 'custom' ? <Field label="Custom seed" className="span-2"><Input value={seed} onChange={e => setSeed(e.target.value)} placeholder="my-new-seed" /></Field> : null}
        {sim?.configuration?.ghostRunId ? (
          <div className="span-2"><label className="check-row"><input type="checkbox" checked={keepGhost} onChange={e => setKeepGhost(e.target.checked)} /><span>Keep the link to the same Ghost Users browser run ({sim.configuration.ghostRunId})</span></label></div>
        ) : null}
        <div className="small muted span-2">The replay is recorded with <code>replayOf = {sim?.id}</code> so you can compare it with this run.</div>
      </div>
    </Modal>
  );
}

function PersonModal({ simId, personId, onClose }: { simId: string; personId: string; onClose: () => void }) {
  const { data, loading, error, reload } = useLoad<any>(() => api(`/api/community/simulations/${simId}/people/${personId}`), [simId, personId]);
  const person = data?.person;
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [chat, setChat] = useState<any[]>([]);
  const [chatNotice, setChatNotice] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  useEffect(() => { if (person && chat.length === 0) setChat(person.chat ?? []); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [person?.id]);
  useEffect(() => { setChat([]); setChatNotice(null); setChatError(null); setMessage(''); }, [personId]);

  const send = async () => {
    const text = message.trim();
    if (!text) return;
    setChatError(null); setSending(true);
    setChat(prev => [...prev, { role: 'user', content: text, pending: true }]);
    setMessage('');
    try {
      const res = await api(`/api/community/simulations/${simId}/people/${personId}/chat`, { body: { message: text } });
      setChat(res.chat ?? []);
      setChatNotice(res.notice ?? null);
    } catch (e: any) {
      setChatError(e?.message ?? 'Could not send message');
      setChat(prev => prev.filter(m => !m.pending));
      setMessage(text);
    } finally { setSending(false); }
  };

  return (
    <Modal open onClose={onClose} title={person ? person.name : 'Simulated person'} subtitle={person ? `${person.segment} · age ${person.age} · ${person.controllerIndex ? `controller ${person.controllerIndex}` : ''}` : 'Loading…'} xwide
      footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      {loading && !person ? <Spinner label="Loading person…" /> : error && !person ? <ErrorBanner error={error} onRetry={reload} /> : person ? (
        <div className="person-layout">
          <div className="person-main">
            <div className="person-stats">
              <KV items={[
                { label: 'Adoption state', value: <Badge tone={person.adoptionState === 'advocate' ? 'ok' : person.adoptionState === 'detractor' || person.adoptionState === 'churned' ? 'bad' : 'info'}>{STATE_LABELS[person.adoptionState] ?? person.adoptionState}</Badge> },
                { label: 'Stage', value: titleCase(person.adoptionStage) },
                { label: 'Opinion', value: <span>{person.opinionScore} <span className="muted">({person.opinionLabel})</span></span> },
                { label: 'Trust', value: `${person.trustScore} / 100` },
                { label: 'Awareness', value: `${person.awareness} / 100` },
                { label: 'Value fit', value: person.valueScore !== null ? `${person.valueScore} / 100` : '—' },
                { label: 'Tech familiarity', value: titleCase(person.techFamiliarity) },
                { label: 'Would recommend', value: typeof person.wouldRecommend === 'number' ? `${person.wouldRecommend} / 10` : 'Not scored' },
              ]} />
            </div>
            <div className="person-section"><div className="mini-label">Background</div><p>{person.background}</p></div>
            {person.digitalHabits ? <div className="person-section"><div className="mini-label">Digital habits</div><p>{person.digitalHabits}</p></div> : null}
            <div className="person-cols">
              <div><div className="mini-label">Goals</div><ul className="info-list">{(person.goals ?? []).map((g: string, i: number) => <li key={i}>{g}</li>)}</ul></div>
              <div><div className="mini-label">Frustrations</div><ul className="info-list">{(person.frustrations ?? []).map((g: string, i: number) => <li key={i}>{g}</li>)}</ul></div>
              <div><div className="mini-label">Expectations</div><ul className="info-list">{(person.expectations ?? []).map((g: string, i: number) => <li key={i}>{g}</li>)}</ul></div>
              <div><div className="mini-label">Interests</div><div className="chip-row">{(person.interests ?? []).map((g: string, i: number) => <span key={i} className="chip">{g}</span>)}</div></div>
            </div>
            {person.quote ? <blockquote className="person-quote">“{person.quote}”{person.state?.aiEnriched ? <span className="badge badge-accent" style={{ marginLeft: 8 }}>AI-assisted voice</span> : null}</blockquote> : null}
            <div className="person-cols">
              <div>
                <div className="mini-label">Objections raised</div>
                {(person.state?.objections ?? []).length ? <div className="chip-row">{person.state.objections.map((o: string, i: number) => <span key={i} className="chip chip-warn">{o}</span>)}</div> : <div className="small muted">None recorded.</div>}
              </div>
              <div>
                <div className="mini-label">Reasons to adopt</div>
                {(person.state?.reasons ?? []).length ? <div className="chip-row">{person.state.reasons.map((o: string, i: number) => <span key={i} className="chip chip-ok">{o}</span>)}</div> : <div className="small muted">None recorded.</div>}
              </div>
            </div>
            <div className="mini-label">Recent events</div>
            {(person.recentEvents ?? []).length === 0 ? <div className="small muted">No events recorded for this person.</div> : (
              <ul className="person-timeline">
                {person.recentEvents.map((e: any) => (
                  <li key={e.seq}><span className="pt-day">Day {Math.floor(e.simulatedMinute / 1440)}</span><div><div className="strong">{e.title}</div><div className="small muted">{e.content}</div></div></li>
                ))}
              </ul>
            )}
            {(person.relationships ?? []).length ? (
              <>
                <div className="mini-label">Trust relationships ({(person.relationships ?? []).length})</div>
                <div className="chip-row">{(person.relationships ?? []).slice(0, 24).map((r: any, i: number) => <span key={i} className="chip" title={`${r.name ?? 'Person ' + r.to} · ${r.type ?? 'peer'}`}>{r.name ?? `#${r.to}`} · {titleCase(r.type ?? 'peer')}</span>)}</div>
              </>
            ) : null}
          </div>
          <div className="person-chat">
            <div className="person-chat-head"><MessageCircle size={15} /><span>Talk to this simulated person</span></div>
            <div className="chat-note">This is a synthetic persona from the simulation, not a real human. Replies use a configured model when available, otherwise a deterministic script grounded in the recorded state.</div>
            <div className="chat-body">
              {chat.length === 0 ? <div className="chat-empty small muted">Ask why they did or did not convert, what they think of the price, or what would change their mind.</div> : chat.map((m, i) => (
                <div key={i} className={`chat-msg ${m.role === 'user' ? 'chat-user' : 'chat-person'}${m.pending ? ' chat-pending' : ''}`}>
                  <div className="chat-msg-meta">{m.role === 'user' ? 'You' : person.name.split(' ')[0]}{m.role !== 'user' && m.mode ? <Badge tone={m.mode === 'ai' ? 'accent' : 'muted'}>{m.mode === 'ai' ? `AI voice${m.model ? ` · ${m.model}` : ''}` : 'Deterministic script'}</Badge> : null}</div>
                  <div className="chat-bubble">{m.content}</div>
                </div>
              ))}
              {sending ? <div className="chat-typing small muted">Responding…</div> : null}
            </div>
            {chatError ? <div className="banner banner-error" style={{ margin: '8px 0' }}>{chatError}</div> : null}
            {chatNotice ? <div className="chat-notice small muted">{chatNotice}</div> : null}
            <div className="chat-input-row">
              <TextArea rows={2} value={message} onChange={e => setMessage(e.target.value)} placeholder="Why didn't you subscribe?" onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }} />
              <Button variant="primary" onClick={send} loading={sending} disabled={!message.trim()}><Send size={14} /> Send</Button>
            </div>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

function PeopleTab({ simId, sim }: { simId: string; sim: any }) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [segment, setSegment] = useState('');
  const [state, setState] = useState('');
  const [controller, setController] = useState('');
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => { setPage(1); setSelected(null); }, [segment, state, controller, search, pageSize, simId]);
  const query = qs({ page, pageSize, segment, state, controller, q: search });
  const { data, error, loading, reload } = useLoad<any>(() => api(`/api/community/simulations/${simId}/people${query}`), [simId, query], { pollMs: isTerminal(sim?.status) ? undefined : 2500 });
  const items: any[] = data?.items ?? [];
  const total: number = data?.total ?? 0;
  const totalPages: number = data?.totalPages ?? 1;
  const controllers = sim?.counts?.people ? (sim.controllers?.length ?? 0) : 0;

  return (
    <>
      <ErrorBanner error={error} onRetry={reload} />
      <Card pad={false}>
        <div className="people-toolbar">
          <div className="people-filters">
            <Input placeholder="Search by name…" value={searchInput} onChange={e => setSearchInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') setSearch(searchInput); }} />
            <Select value={segment} onChange={e => setSegment(e.target.value)}>
              <option value="">All segments</option>
              {(data?.segments ?? []).map((s: any) => <option key={s.segment} value={s.segment}>{s.segment} ({s.count})</option>)}
            </Select>
            <Select value={state} onChange={e => setState(e.target.value)}>
              <option value="">All adoption states</option>
              {(data?.states ?? []).map((s: any) => <option key={s.state} value={s.state}>{STATE_LABELS[s.state] ?? s.state} ({s.n})</option>)}
            </Select>
            <Select value={controller} onChange={e => setController(e.target.value)}>
              <option value="">All controllers</option>
              {Array.from({ length: controllers }, (_, i) => <option key={i + 1} value={i + 1}>Controller {i + 1}</option>)}
            </Select>
            <Button size="sm" variant="secondary" onClick={() => setSearch(searchInput)}>Search</Button>
            {(segment || state || controller || search) ? <Button size="sm" variant="ghost" onClick={() => { setSegment(''); setState(''); setController(''); setSearch(''); setSearchInput(''); }}>Reset</Button> : null}
          </div>
          <div className="people-range small muted">{fmtNumber(total, 0)} people{loading ? ' · loading…' : ''}</div>
        </div>
        {items.length === 0 && !loading ? <EmptyState icon={<Users size={24} />} title="No matching people" text={isTerminal(sim?.status) ? 'Adjust the filters or search term.' : 'The population is created during stage C. People will appear here shortly.'} /> : (
          <div className="table-wrap">
            <table className="table table-people">
              <thead><tr><th>#</th><th>Person</th><th>Segment</th><th>Ctrl</th><th>State</th><th>Opinion</th><th>Trust</th><th>Top objection / reason</th><th /></tr></thead>
              <tbody>
                {items.map(p => (
                  <tr key={p.id} className="clickable" onClick={() => setSelected(p.id)}>
                    <td className="muted mono small">{p.ordinal}</td>
                    <td><div className="strong">{p.name}</div><div className="muted small">{p.age} · {titleCase(p.techFamiliarity)} tech{p.aiEnriched ? ' · AI voice' : ''}</div></td>
                    <td className="small">{p.segment}</td>
                    <td className="small muted">{p.controllerIndex}</td>
                    <td><Badge tone={p.adoptionState === 'advocate' ? 'ok' : p.adoptionState === 'detractor' || p.adoptionState === 'churned' ? 'bad' : p.adoptionState === 'unaware' ? 'muted' : 'info'}>{STATE_LABELS[p.adoptionState] ?? p.adoptionState}</Badge></td>
                    <td className="small"><span className={`opinion opinion-${p.opinionLabel}`}>{p.opinionScore > 0 ? '+' : ''}{p.opinionScore}</span> <span className="muted">{p.opinionLabel}</span></td>
                    <td className="small mono">{p.trustScore}</td>
                    <td className="small clamp-1">{p.topObjection ? <span className="warn-text">{p.topObjection}</span> : p.topReason ? <span className="ok-text">{p.topReason}</span> : <span className="muted">—</span>}</td>
                    <td><Button size="sm" variant="ghost"><MessageCircle size={13} /></Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {totalPages > 1 ? (
          <div className="pager">
            <div className="small muted">Page {page} of {totalPages}</div>
            <div className="row-actions">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}><ChevronLeft size={14} /> Prev</Button>
              <Button size="sm" variant="secondary" disabled={page >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}>Next <ChevronRight size={14} /></Button>
            </div>
            <div className="row-actions">
              <span className="small muted">Rows</span>
              <Select value={String(pageSize)} onChange={e => setPageSize(Number(e.target.value))} className="select-sm"><option value="25">25</option><option value="50">50</option><option value="100">100</option></Select>
            </div>
          </div>
        ) : null}
      </Card>
      {selected ? <PersonModal simId={simId} personId={selected} onClose={() => setSelected(null)} /> : null}
    </>
  );
}

function TimelineTab({ simId }: { simId: string }) {
  const { data, loading, error, reload } = useLoad<any>(() => api(`/api/community/simulations/${simId}/timeline`), [simId]);
  if (loading && !data) return <div className="panel-pad"><Spinner label="Loading timeline…" /></div>;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  if (!data) return null;
  return (
    <>
      <Card title="Key moments" subtitle="Simulation milestones in compressed model time (1 simulated day = 1,440 simulated minutes; the full 14-day run executes in seconds of wall-clock time).">
        <div className="key-moments">
          {(data.keyMoments ?? []).map((k: any) => (
            <div key={k.seq} className="key-moment">
              <div className="km-time">min {fmtNumber(k.minute, 0)} · day {Math.floor(k.minute / 1440)}</div>
              <div className="km-title">{k.title}</div>
              <div className="km-body">{k.content}</div>
            </div>
          ))}
          {(data.keyMoments ?? []).length === 0 ? <div className="muted small">No key moments recorded yet.</div> : null}
        </div>
      </Card>
      <Card title="Day-by-day activity" pad={false}>
        <div className="day-list">
          {(data.days ?? []).map((d: any) => (
            <details key={d.day} className="day-row" open={d.day <= 2}>
              <summary>
                <span className="day-name">{d.label}</span>
                <span className="day-counts">
                  {Object.entries(d.counts ?? {}).slice(0, 5).map(([t, c]: any) => <Badge key={t} tone="muted">{t} {c}</Badge>)}
                  <span className="muted small">{d.eventCount} events</span>
                </span>
              </summary>
              <div className="day-body">
                {(d.highlights ?? []).map((h: any) => (
                  <div key={h.seq} className="day-highlight"><Badge tone={h.type === 'error' || h.type === 'cancelled' ? 'bad' : 'info'}>{titleCase(h.type)}</Badge><div><div className="strong">{h.title}</div><div className="small muted">{h.content}</div></div></div>
                ))}
                {(d.highlights ?? []).length === 0 ? <div className="small muted">No notable highlights this day.</div> : null}
                {(d.sampleEvents ?? []).length ? <div className="day-samples small muted">{d.sampleEvents.map((e: any) => e.title).join(' · ')}</div> : null}
              </div>
            </details>
          ))}
        </div>
      </Card>
    </>
  );
}

function DiscussionsTab({ simId }: { simId: string }) {
  const { data, loading, error, reload } = useLoad<any>(() => api(`/api/community/simulations/${simId}/discussions`), [simId]);
  const discussions: any[] = Array.isArray(data) ? data : data?.discussions ?? [];
  if (loading && !data) return <div className="panel-pad"><Spinner label="Loading discussions…" /></div>;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  if (discussions.length === 0) return <Card><EmptyState icon={<MessageSquare size={24} />} title="No group discussions" text="Discussions form when enough aware people share a topic after the word-of-mouth waves. Small or low-awareness runs may have none." /></Card>;
  return (
    <>
      {discussions.map((d: any) => (
        <Card key={d.id} title={d.title} subtitle={`${d.topic} · controller ${d.controllerIndex ?? '—'} · ${d.messageCount} messages${d.avgOpinion !== null ? ` · avg opinion ${d.avgOpinion}` : ''}`}>
          <p className="summary-text">{d.summary}</p>
          <div className="discussion-stances">
            <div className="stance stance-a"><span className="mini-label">Advocate view</span><p>{d.stanceA}</p></div>
            <div className="stance stance-b"><span className="mini-label">Skeptic view</span><p>{d.stanceB}</p></div>
            <div className="stance"><span className="mini-label">Outcome</span><p>{d.outcome}</p></div>
          </div>
          <div className="discussion-messages">
            {(d.messages ?? []).map((m: any, i: number) => (
              <div key={i} className={`disc-msg disc-${m.role}`}>
                <div className="disc-msg-head"><strong>{m.name}</strong><span className="small muted">{m.segment} · {titleCase(m.role)}</span>{typeof m.opinion === 'number' ? <span className={`small opinion opinion-${m.opinion > 15 ? 'positive' : m.opinion < -15 ? 'negative' : 'mixed'}`}>{m.opinion > 0 ? '+' : ''}{m.opinion}</span> : null}</div>
                <div className="disc-msg-text">{m.text}</div>
              </div>
            ))}
          </div>
        </Card>
      ))}
    </>
  );
}

function ControllersTab({ simId, sim }: { simId: string; sim: any }) {
  const { data: groups, loading: gl, error, reload } = useLoad<any>(() => api(`/api/community/simulations/${simId}/groups`), [simId, sim?.status]);
  if (gl && !groups) return <div className="panel-pad"><Spinner label="Loading controllers…" /></div>;
  if (error && !groups) return <ErrorBanner error={error} onRetry={reload} />;
  const ctrls: any[] = sim.controllers ?? [];
  const aiUsage = sim.aiUsage ?? {};
  return (
    <>
      <InfoBanner tone="info"><Layers size={15} /><div className="banner-text">Hard limit: at most <strong>5 controllers</strong>, each owning at most 200 simulated people. For {fmtNumber(sim.populationSize, 0)} people the engine plans {sim.configuration?.controllerCount ?? ctrls.length ?? '—'} controller{(sim.configuration?.controllerCount ?? ctrls.length) === 1 ? '' : 's'}. AI voice enrichment is selective and batched (≤3 batches per controller); thresholds and reach always come from the deterministic model.</div></InfoBanner>
      <Card title={`Controllers (${ctrls.length}${ctrls.length !== (sim.configuration?.controllerCount ?? ctrls.length) ? ` of ${sim.configuration?.controllerCount} planned` : ''})`} subtitle="Each controller processes its batch of people and exchanges compact peer signals with the others through the simulation coordinator." pad={false}>
        {ctrls.length === 0 ? <EmptyState icon={<Layers size={24} />} title="Controllers are created in stage C" text="They appear once population generation starts." /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Controller</th><th>Ordinals</th><th>People</th><th>Status</th><th>Events</th><th>AI batches</th><th>Summary</th></tr></thead>
              <tbody>
                {ctrls.map(c => (
                  <tr key={c.controllerIndex}>
                    <td><span className="ctrl-badge">C{c.controllerIndex}</span></td>
                    <td className="mono small">{c.personFrom}–{c.personTo}</td>
                    <td className="mono">{c.peopleCount}</td>
                    <td><StatusBadge status={c.status} /></td>
                    <td className="mono">{fmtNumber(c.eventsCount, 0)}</td>
                    <td className="small">{c.aiBatches > 0 ? <Badge tone={c.aiBatchesOk > 0 ? 'accent' : 'muted'}>{c.aiBatchesOk}/{c.aiBatches} applied</Badge> : <span className="muted">none</span>}</td>
                    <td className="small">{c.finalSummary || c.summary || <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {groups ? (
        <>
          <Card title="Controller outcomes">
            <div className="ctrl-grid">
              {(groups.controllers ?? []).map((c: any) => (
                <div key={c.controllerIndex} className="ctrl-card">
                  <div className="ctrl-card-head"><span className="ctrl-badge">C{c.controllerIndex}</span><span className="strong">{fmtNumber(c.count, 0)} people</span></div>
                  <ProgressBar value={c.conversionRate} tone="ok" />
                  <div className="small muted">{fmtPct(c.conversionRate)} converted · {c.advocates} advocates · {c.churned} churned · avg opinion {c.avgOpinion}</div>
                  <div className="chip-row" style={{ marginTop: 8 }}>{c.segments.map((s: any) => <span key={s.segment} className="chip">{s.segment} {s.count}</span>)}</div>
                </div>
              ))}
            </div>
          </Card>
          <Card title="Segment outcomes" pad={false}>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Segment</th><th>People</th><th>Converted</th><th>Advocates</th><th>Churned</th><th>Unaware</th><th>Conv. rate</th><th>Controllers</th></tr></thead>
                <tbody>
                  {(groups.segments ?? []).map((s: any) => (
                    <tr key={s.segment}><td className="strong">{s.segment}</td><td className="mono">{s.count}</td><td className="mono">{s.converted}</td><td className="mono">{s.advocates}</td><td className="mono">{s.churned}</td><td className="mono">{s.unaware}</td><td className="mono">{fmtPct(s.conversionRate)}</td><td className="small muted">{s.controllers.map((n: number) => `C${n}`).join(', ')}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      ) : null}
      <Card title="AI usage & method" subtitle="Honest accounting of every model call in this run.">
        <KV items={[
          { label: 'Total AI calls', value: String(aiUsage.calls ?? 0) },
          { label: 'Controller batches', value: `${aiUsage.controllerBatches ?? 0}${aiUsage.failures ? ` · ${aiUsage.failures} failed (fell back to deterministic)` : ''}` },
          { label: 'People with AI-enriched voice', value: String(aiUsage.enrichedPeople ?? 0) },
          { label: 'Research calls / report calls', value: `${aiUsage.researchCalls ?? 0} / ${aiUsage.reportCalls ?? 0}` },
          { label: 'Models used', value: (aiUsage.models ?? []).join(', ') || (aiUsage.calls ? '—' : 'None — deterministic run') },
          { label: 'Stop / budget reason', value: aiUsage.stopReason || '—' },
          { label: 'Method', value: 'Deterministic agent-based model over a seeded population with a small-world trust graph; word of mouth spreads in two waves plus group discussions.' },
        ]} />
        {(aiUsage.batches ?? []).length ? (
          <div className="batch-log">
            <div className="mini-label">Batch log</div>
            {(aiUsage.batches ?? []).map((b: any, i: number) => (
              <div key={i} className="batch-row"><Badge tone={b.ok ? 'ok' : 'bad'}>{b.ok ? 'applied' : 'failed'}</Badge><span className="small">{b.stage} · controller {b.controller} · {b.note}</span></div>
            ))}
          </div>
        ) : null}
      </Card>
    </>
  );
}

export function SimulationPage() {
  const { simId } = useParams<{ simId: string }>();
  const navigate = useNavigate();
  const { toast } = useApp();
  const { data, loading, error, reload, setData } = useLoad<any>(() => api(`/api/community/simulations/${simId}`), [simId], { pollMs: 1200 });
  const sim = data?.simulation;
  const active = sim && !isTerminal(sim.status);
  const [tab, setTab] = useState('overview');
  const [replayOpen, setReplayOpen] = useState(false);
  const [showMarkdown, setShowMarkdown] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const reportReady = Boolean(sim?.reportAvailable);
  const { data: report, loading: reportLoading, error: reportError, reload: reloadReport } = useLoad<any>(
    () => (simId && reportReady ? api(`/api/community/simulations/${simId}/report`) : Promise.resolve(null)),
    [simId, reportReady, sim?.status]);
  const content = report?.available ? report.content : null;
  const m = content?.metrics ?? null;
  const tabList = useMemo(() => [
    { id: 'overview', label: 'Overview & report' },
    { id: 'timeline', label: 'Timeline' },
    { id: 'people', label: `People${sim?.counts?.people ? ` (${fmtNumber(sim.counts.people, 0)})` : ''}` },
    { id: 'discussions', label: `Discussions${sim?.counts?.discussions ? ` (${sim.counts.discussions})` : ''}` },
    { id: 'controllers', label: `Controllers${sim ? ` (${sim.controllers?.length || sim.configuration?.controllerCount || 0})` : ''}` },
  ], [sim]);

  const cancel = async () => {
    setCancelling(true);
    try { await api(`/api/community/simulations/${simId}/cancel`, { method: 'POST' }); toast('info', 'Cancellation requested. Partial results and a report are preserved.'); await reload(); }
    catch (e: any) { toast('error', e?.message ?? 'Cancel failed'); }
    finally { setCancelling(false); }
  };
  const remove = async () => {
    try { await api(`/api/community/simulations/${simId}`, { method: 'DELETE' }); toast('ok', 'Simulation deleted.'); navigate('/community'); }
    catch (e: any) { toast('error', e?.message ?? 'Delete failed'); }
  };

  if (loading && !sim) return <div className="panel-pad"><Spinner label="Loading simulation…" /></div>;
  if (error && !sim) return <ErrorBanner error={error} onRetry={reload} />;
  if (!sim) return null;
  const job = sim.job;
  const funnel = content?.funnel ?? m?.funnel ?? null;

  return (
    <>
      <PageHeader back={{ to: '/community', label: 'Community' }} eyebrow={<><Badge tone={sim.mode === 'scenario' ? 'info' : 'accent'}>{sim.mode === 'scenario' ? 'Scenario simulation' : 'Product launch simulation'}</Badge>{sim.replayOf ? <Badge tone="muted">Replay of {sim.replayOf}</Badge> : null}<span className="mono">{sim.id}</span></>}
        title={sim.title} sub={<span>{fmtNumber(sim.populationSize, 0)} simulated people · {sim.configuration?.controllerCount ?? sim.controllers?.length ?? '—'} controller(s) · seed <span className="mono">{sim.seed}</span> · created {fmtDate(sim.createdAt)}</span>}
        actions={<>
          {reportReady ? (
            <>
              <Button variant="secondary" onClick={() => { window.location.href = `/api/community/simulations/${simId}/report/export?format=md&download=1`; }}><Download size={14} /> Markdown</Button>
              <Button variant="secondary" onClick={() => { window.location.href = `/api/community/simulations/${simId}/report/export?format=json&download=1`; }}><FileJson size={14} /> JSON</Button>
            </>
          ) : null}
          {!active ? <Button variant="secondary" onClick={() => setReplayOpen(true)}><RefreshCw size={14} /> Replay</Button> : null}
          {active ? <Button variant="secondary" onClick={cancel} loading={cancelling}><Square size={13} /> Cancel</Button> : null}
          {!active ? <ConfirmButton size="md" confirmLabel="Delete simulation?" onConfirm={remove}><Trash2 size={14} /> Delete</ConfirmButton> : null}
        </>} />

      {sim.status === 'failed' ? <div className="banner banner-error"><AlertTriangle size={16} /><div className="banner-text">{job?.error || 'The simulation failed before producing results.'}</div></div> : null}
      {sim.status === 'cancelled' || content?.partial ? <InfoBanner tone="warn"><AlertTriangle size={15} /><div className="banner-text">{content?.cancelled || sim.status === 'cancelled' ? 'This run was cancelled before completion.' : 'This run hit a limit before completion.'} Results below are partial and preserved with a partial report.</div></InfoBanner> : null}
      {active ? (
        <Card>
          <div className="run-progress-head"><StatusBadge status={sim.status} /><span>{job?.message || 'Waiting for a worker…'}</span><span className="mono">{job?.progress ?? 0}%</span></div>
          <ProgressBar value={job?.progress ?? 0} />
          <div className="sim-stage-strip">
            {(sim.stages ?? []).map((s: any) => (
              <div key={s.id} className={`sim-stage-pill ${s.status === 'completed' ? 'done' : s.status === 'running' ? 'active' : s.status === 'failed' ? 'failed' : s.status === 'skipped' ? 'skipped' : ''}`} title={s.description}>
                <span className="sim-stage-id">{s.id}</span><span>{s.name}</span>
              </div>
            ))}
          </div>
          <div className="small muted" style={{ marginTop: 8 }}>Hard wall-clock deadline: {sim.deadlineAt ? fmtDate(sim.deadlineAt) : '—'} (30-minute maximum, including report generation).</div>
        </Card>
      ) : null}

      <Tabs tabs={tabList} active={tab} onChange={setTab} />

      {tab === 'overview' ? (
        <>
          {!reportReady && active ? (
            <Card><div className="panel-pad"><div className="muted">The report is written at the end of the simulation. Stages complete in seconds for typical populations; the page updates automatically.</div></div></Card>
          ) : null}
          {reportError && !content ? <ErrorBanner error={reportError} onRetry={reloadReport} /> : null}
          {reportLoading && !content && reportReady ? <div className="panel-pad"><Spinner label="Loading report…" /></div> : null}
          {content ? (
            <>
              <Card title="Executive summary" actions={report?.partial ? <Badge tone="warn">Partial report</Badge> : <Badge tone="ok">Complete</Badge>}>
                <div className="exec-summary">
                  {content.executiveSummary?.split('\n\n').map((p: string, i: number) => <p key={i}>{p}</p>)}
                </div>
                {content.ghost?.enabled ? (
                  <div className="browser-note" style={{ marginTop: 10 }}>
                    <Badge tone={content.ghost.status === 'completed' ? 'accent' : 'warn'}>Ghost Users</Badge>
                    <span>{content.ghost.note}</span>
                    {content.ghost.runId ? <button className="link-btn" onClick={() => navigate(`/ghost/${content.ghost.runId}`)}>Open browser run →</button> : null}
                  </div>
                ) : null}
              </Card>

              <div className="metric-grid">
                <MetricTile label="Awareness" value={fmtPct(m.awarenessRate)} hint={`${m.awareCount} of ${m.total} reached`} />
                <MetricTile label="Trial started" value={fmtPct(m.trialRate)} hint={`${m.trialCount} people`} />
                <MetricTile label="Conversion (of aware)" value={fmtPct(m.conversionRate)} hint={`${m.converted} adopted / active`} tone={m.conversionRate >= 20 ? 'ok' : undefined} />
                <MetricTile label="Advocacy (of aware)" value={fmtPct(m.advocacyRate)} hint={`${m.advocates} advocates`} />
                <MetricTile label="Churn / lapse" value={fmtPct(m.churnRate)} hint={`${m.churned} of ${m.converted + m.churned} converted or trial`} tone={m.churnRate >= 35 ? 'bad' : m.churnRate >= 20 ? 'warn' : undefined} />
                <MetricTile label="NPS-like score" value={m.npsLike === null ? 'n/a' : fmtNumber(m.npsLike, 0)} hint="Promoters 9–10 minus detractors 0–6" />
                <MetricTile label="Avg opinion" value={`${m.avgOpinion > 0 ? '+' : ''}${fmtNumber(m.avgOpinion, 1)}`} hint="−100…100 among aware" />
                <MetricTile label="Avg trust" value={fmtNumber(m.avgTrust, 1)} hint="0–100 among aware" />
              </div>

              <div className="two-col">
                <Card title="Adoption funnel" subtitle={`Outcome states after 14 simulated days across ${fmtNumber(m.total, 0)} people.`}>
                  <div className="funnel">
                    {funnelRows(funnel, m.total).map(r => (
                      <div key={r.key} className="funnel-row">
                        <span className="funnel-label">{r.label}</span>
                        <div className="funnel-track"><div className={`funnel-fill funnel-${r.key}`} style={{ width: `${Math.max(1.5, Math.min(100, r.pct))}%` }} /></div>
                        <span className="funnel-value">{fmtNumber(r.count, 0)} <span className="muted small">({fmtPct(r.pct, 0)})</span></span>
                      </div>
                    ))}
                  </div>
                </Card>
                <Card title="Launch stages A–H" subtitle="Each stage ran deterministically in sequence inside the hard deadline.">
                  <div className="stage-list">
                    {(content.stages ?? []).map((s: any) => (
                      <div key={s.id} className="stage-row">
                        <span className={`stage-id stage-${s.status}`}>{s.id}</span>
                        <div className="stage-body">
                          <div className="strong">{s.name} <Badge tone={s.status === 'completed' ? 'ok' : s.status === 'failed' ? 'bad' : s.status === 'skipped' ? 'muted' : 'running'}>{titleCase(s.status)}</Badge></div>
                          <div className="small muted">{s.summary || s.description}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>

              {content.research ? (
                <Card title="Research vs assumptions" subtitle={content.research.mode === 'ai-assisted' ? 'Research extraction was AI-assisted; source excerpts remain quoted from supplied material and every non-source claim is marked as an assumption.' : 'Research extraction was deterministic: sentences were selected from supplied sources; nothing external was fetched or invented.'}>
                  {content.research.briefSource ? <div className="small muted" style={{ marginBottom: 8 }}>{content.research.briefSource}</div> : null}
                  <div className="two-col">
                    <div>
                      <div className="mini-label">Source-backed excerpts</div>
                      {(content.research.facts ?? []).length === 0 ? <div className="small muted">No sources supplied. Everything below is an assumption.</div> : (
                        <ul className="research-facts">
                          {(content.research.facts ?? []).slice(0, 12).map((f: any, i: number) => <li key={i}><div>“{f.text}”</div><div className="small muted">Source: {f.sourceTitle}</div></li>)}
                        </ul>
                      )}
                      {(content.research.interpretations ?? []).length ? (
                        <><div className="mini-label" style={{ marginTop: 10 }}>AI-assisted interpretations</div><ul className="info-list">{content.research.interpretations.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></>
                      ) : null}
                      {(content.research.conflicts ?? []).length ? (
                        <><div className="mini-label" style={{ marginTop: 10 }}>Conflicts and gaps spotted</div><ul className="info-list">{content.research.conflicts.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></>
                      ) : null}
                    </div>
                    <div>
                      <div className="mini-label">Unverified assumptions ({content.research.assumptions?.length ?? 0})</div>
                      <ul className="assumption-list">
                        {(content.research.assumptions ?? []).map((a: any, i: number) => <li key={i}><div className="strong">{a.claim}</div><div className="small muted">{a.basis}</div></li>)}
                      </ul>
                      {(content.research.sources ?? []).length ? (
                        <>
                          <div className="mini-label" style={{ marginTop: 10 }}>Sources used</div>
                          <div className="source-mini-list">{(content.research.sources ?? []).map((s: any, i: number) => <div key={i} className="source-mini"><Badge tone={s.verified ? 'ok' : 'muted'}>{s.verified ? 'text' : 'reference only'}</Badge> <span className="small">{s.title}</span> <span className="small muted">· {s.excerptCount} excerpts</span></div>)}</div>
                        </>
                      ) : null}
                    </div>
                  </div>
                </Card>
              ) : null}

              <Card title="Segments" subtitle="Segment weights and trait distributions are fixed heuristic priors, not calibrated to a specific market." pad={false}>
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>Segment</th><th>People</th><th>Aware</th><th>Trial</th><th>Converted</th><th>Conv. rate</th><th>Advocates</th><th>Churned</th><th>Avg opinion</th><th>Top barrier</th></tr></thead>
                    <tbody>
                      {(content.segments ?? []).map((s: any) => (
                        <tr key={s.segment}>
                          <td className="strong">{s.segment}</td><td className="mono">{s.count}</td><td className="mono">{s.aware}</td><td className="mono">{s.trial}</td><td className="mono">{s.converted}</td>
                          <td className="mono">{fmtPct(s.conversionRate)}</td><td className="mono">{s.advocates}</td><td className="mono">{s.churned}</td><td className="mono">{s.avgOpinion}</td>
                          <td className="small">{s.topObjection ? `${s.topObjection.label} (${s.topObjection.count})` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>

              <div className="two-col">
                <Card title="What resonated" subtitle="Reasons cited by aware simulated personas.">
                  {(content.reasons ?? []).length === 0 ? <div className="small muted">No positive adoption reasons were recorded.</div> : (
                    <div className="bar-list">
                      {(content.reasons ?? []).map((r: any) => { const max = Math.max(...content.reasons.map((x: any) => x.count), 1); return (
                        <div key={r.label} className="bar-row"><span className="bar-label">{r.label}</span><div className="bar-track"><div className="bar-fill bar-ok" style={{ width: `${Math.max(4, r.count / max * 100)}%` }} /></div><span className="bar-value">{r.count}</span></div>
                      ); })}
                    </div>
                  )}
                </Card>
                <Card title="What blocked adoption" subtitle="Objections cited by aware simulated personas.">
                  {(content.objections ?? []).length === 0 ? <div className="small muted">No adoption objections were recorded among aware personas.</div> : (
                    <>
                      <div className="bar-list">
                        {(content.objections ?? []).map((r: any) => { const max = Math.max(...content.objections.map((x: any) => x.count), 1); return (
                          <div key={r.label} className="bar-row"><span className="bar-label">{r.label}</span><div className="bar-track"><div className="bar-fill bar-warn" style={{ width: `${Math.max(4, r.count / max * 100)}%` }} /></div><span className="bar-value">{r.count}</span></div>
                        ); })}
                      </div>
                      {(content.frictionLabels ?? []).length ? <div className="small muted" style={{ marginTop: 8 }}>Real browser friction applied: {content.frictionLabels.map((f: any) => `${f.label} (${f.count})`).join(', ')}</div> : null}
                    </>
                  )}
                </Card>
              </div>

              {(content.quotes ?? []).length ? (
                <Card title="Voices from the simulated population" subtitle="Synthetic persona quotes, not statements from real people. Quotes marked AI-assisted were written by a configured model in character.">
                  <div className="quote-grid">
                    {(content.quotes ?? []).slice(0, 12).map((q: any, i: number) => (
                      <blockquote key={i} className="quote-card">
                        <p>“{q.quote}”</p>
                        <footer><strong>{q.name}</strong> · {q.segment} · opinion {q.opinion > 0 ? '+' : ''}{q.opinion} ({q.label})<br /><span className="small muted">{STATE_LABELS[q.state] ?? q.state} · {titleCase(q.stage)}</span>{q.aiEnriched ? <Badge tone="accent" className="q-badge">AI-assisted voice</Badge> : null}</footer>
                      </blockquote>
                    ))}
                  </div>
                </Card>
              ) : null}

              <Card title="Recommendations" subtitle="Generated from the simulation's own metrics and barriers. Each is a hypothesis to validate, not a proven prescription.">
                {(content.recommendations ?? []).length === 0 ? <div className="small muted">No recommendations were generated.</div> : (
                  <div className="rec-list">
                    {(content.recommendations ?? []).map((r: any, i: number) => (
                      <div key={i} className={`rec-card rec-${r.priority}`}>
                        <div className="rec-head"><Badge tone={r.priority === 'high' ? 'bad' : r.priority === 'medium' ? 'warn' : 'muted'}>{titleCase(r.priority)} priority</Badge><h4>{r.title}</h4></div>
                        <p>{r.detail}</p>
                        <div className="small muted"><strong>Basis:</strong> {r.basis}</div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card title="Assumptions, method & limitations" subtitle="Honest boundaries of what this simulation can and cannot tell you.">
                <div className="two-col">
                  <div>
                    <div className="mini-label">Brief gaps spotted</div>
                    {(content.brief?.qualityGaps ?? []).length ? <ul className="info-list">{content.brief.qualityGaps.map((g: string, i: number) => <li key={i}>{g}</li>)}</ul> : <div className="small muted">None. The brief covers the core elements.</div>}
                    <div className="mini-label" style={{ marginTop: 12 }}>Method</div>
                    <p className="small muted">{content.method}</p>
                  </div>
                  <div>
                    <div className="mini-label">Limitations</div>
                    <ul className="info-list">{(content.limitations ?? []).map((l: string, i: number) => <li key={i}>{l}</li>)}</ul>
                  </div>
                </div>
              </Card>

              <Card title="Full report" subtitle="The same report is available as Markdown and JSON exports." actions={<Button size="sm" variant="secondary" onClick={() => setShowMarkdown(v => !v)}><FileText size={13} /> {showMarkdown ? 'Hide' : 'Show'} Markdown report</Button>}>
                {showMarkdown ? <div className="md-scroll"><Markdown text={report.markdown ?? ''} /></div> : <div className="small muted">Generated {fmtDate(report.createdAt)} · wall-clock {fmtDuration(content.durationMs)} · report <span className="mono">{report.reportId}</span></div>}
              </Card>
            </>
          ) : (!active && !reportReady && !reportLoading ? <Card><EmptyState icon={<FileText size={24} />} title="No report available" text="This simulation ended without a report. Check the error above or re-run it." /></Card> : null)}
        </>
      ) : null}

      {tab === 'timeline' ? <TimelineTab simId={simId!} /> : null}
      {tab === 'people' ? <PeopleTab simId={simId!} sim={sim} /> : null}
      {tab === 'discussions' ? <DiscussionsTab simId={simId!} /> : null}
      {tab === 'controllers' ? <ControllersTab simId={simId!} sim={sim} /> : null}

      <ReplayModal open={replayOpen} onClose={() => setReplayOpen(false)} sim={sim} onCreated={id => { setReplayOpen(false); setData((prev: any) => prev); navigate(`/community/simulations/${id}`); }} />
    </>
  );
}
