import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BookOpen, FileText, GitCompare, Layers, Link2, Plus, Trash2, Upload, Users } from '../components/icons';
import { useApp, useLoad } from '../state';
import { api } from '../lib/api';
import { PageHeader, ProjectGate } from '../components/Layout';
import { Badge, Button, Card, ConfirmButton, EmptyState, ErrorBanner, Field, InfoBanner, Input, Modal, ProgressBar, Select, StatusBadge, Tabs, TextArea, Toggle } from '../components/ui';
import { fmtDate, fmtNumber, fmtPct, isTerminal, timeAgo } from '../lib/format';

const POP_PRESETS = [10, 60, 250, 1000];

export function NewSimulationModal({ open, onClose, project, interviews, ghostRuns, onCreated, goInterviews }: {
  open: boolean; onClose: () => void; project: any; interviews: any[]; ghostRuns: any[]; onCreated: (id: string) => void; goInterviews: () => void;
}) {
  const { toast } = useApp();
  const [mode, setMode] = useState<'product_launch' | 'scenario'>('product_launch');
  const [title, setTitle] = useState('');
  const [interviewId, setInterviewId] = useState('');
  const [scenarioBrief, setScenarioBrief] = useState('');
  const [productName, setProductName] = useState('');
  const [population, setPopulation] = useState('60');
  const [seed, setSeed] = useState('');
  const [channels, setChannels] = useState('');
  const [features, setFeatures] = useState('');
  const [facts, setFacts] = useState('');
  const [useGhost, setUseGhost] = useState(false);
  const [ghostRunId, setGhostRunId] = useState('');
  const [maxAiCalls, setMaxAiCalls] = useState('');
  const [maxDuration, setMaxDuration] = useState('30');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const completedInterviews = interviews.filter(i => i.status === 'completed');
  const pop = Math.max(0, Math.min(1000, Math.floor(Number(population) || 0)));
  const controllers = pop > 0 ? Math.min(5, Math.max(1, Math.ceil(pop / 200))) : 0;

  useEffect(() => {
    if (!open) return;
    setError(null);
    const first = completedInterviews[0]?.id ?? '';
    setInterviewId(first);
    setMode(completedInterviews.length ? 'product_launch' : 'scenario');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = async () => {
    setError(null);
    if (!Number.isFinite(Number(population)) || pop < 10 || pop > 1000) { setError('Population must be an integer between 10 and 1,000.'); return; }
    if (mode === 'product_launch' && !interviewId) { setError('Complete a discovery interview first, or switch to scenario mode.'); return; }
    if (mode === 'scenario' && scenarioBrief.trim().length < 10) { setError('Scenario mode needs a brief of at least 10 characters.'); return; }
    if (useGhost && !ghostRunId) { setError('Choose a completed Ghost Users run, or turn off Ghost Users integration.'); return; }
    setBusy(true);
    try {
      const body: any = {
        projectId: project.id, mode, title: title.trim() || undefined,
        interviewId: mode === 'product_launch' ? interviewId : undefined,
        scenarioBrief: scenarioBrief.trim() || undefined,
        scenarioFacts: facts.split('\n').map(s => s.trim()).filter(Boolean),
        productName: productName.trim() || undefined,
        populationSize: pop, seed: seed.trim() || undefined,
        launchChannels: channels.split(',').map(s => s.trim()).filter(Boolean),
        features: features.split('\n').map(s => s.trim()).filter(Boolean),
        useGhostUsers: useGhost && Boolean(ghostRunId), ghostRunId: useGhost && ghostRunId ? ghostRunId : undefined,
        maxAiCalls: maxAiCalls.trim() === '' ? undefined : Number(maxAiCalls),
        maxDurationMinutes: Number(maxDuration) || 30,
      };
      const res = await api('/api/community/simulations', { body });
      toast('ok', 'Simulation queued.');
      onCreated(res.simulation.id);
    } catch (e: any) { setError(e?.message ?? 'Could not start simulation'); }
    finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title="New community simulation" subtitle="Distinct simulated people react to your launch over 14 simulated days. Deterministic behavioural model; AI is used only for selective voice enrichment when configured." wide
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit} loading={busy} disabled={pop < 10 || pop > 1000}><Users size={15} /> Run simulation</Button></>}>
      <div className="form-grid">
        {error ? <div className="banner banner-error span-2">{error}</div> : null}
        <div className="span-2">
          <div className="field-label">Simulation mode</div>
          <div className="seg">
            <button type="button" className={`seg-btn ${mode === 'product_launch' ? 'active' : ''}`} onClick={() => setMode('product_launch')} disabled={completedInterviews.length === 0}>Product launch (from interview)</button>
            <button type="button" className={`seg-btn ${mode === 'scenario' ? 'active' : ''}`} onClick={() => setMode('scenario')}>Scenario (hypothetical)</button>
          </div>
          {completedInterviews.length === 0 ? <div className="field-hint" style={{ marginTop: 6 }}>No completed discovery interview yet. <button type="button" className="link-btn" onClick={goInterviews}>complete the 12-question interview</button> to unlock product-launch mode.</div> : null}
        </div>

        {mode === 'product_launch' ? (
          <Field label="Discovery interview" required className="span-2" hint="The interview supplies your product, audience, pricing, channels and goals. Research sources are attached to it.">
            <Select value={interviewId} onChange={e => setInterviewId(e.target.value)}>
              {completedInterviews.length === 0 ? <option value="">No completed interviews</option> : null}
              {completedInterviews.map(i => <option key={i.id} value={i.id}>{i.title}</option>)}
            </Select>
          </Field>
        ) : (
          <>
            <Field label="Scenario brief" required className="span-2" hint="Describe the offer, price, audience and launch situation. This is all the simulated people know.">
              <TextArea rows={4} value={scenarioBrief} onChange={e => setScenarioBrief(e.target.value)} placeholder="A $29/month launch checklist for solo founders, launching to a small waitlist with a 14-day trial…" />
            </Field>
            <Field label="Scenario facts" hint="One per line. Used by research instead of uploads. Unverified facts are marked as assumptions." className="span-2"><TextArea rows={2} value={facts} onChange={e => setFacts(e.target.value)} placeholder="Trial is 14 days&#10;Price is $29 per month" /></Field>
          </>
        )}

        <Field label="Run title" hint="Optional. Generated from the brief if blank."><Input value={title} onChange={e => setTitle(e.target.value)} placeholder="Pricing test: $29 vs $49" /></Field>
        <Field label="Product name" hint="Optional override."><Input value={productName} onChange={e => setProductName(e.target.value)} placeholder={project?.name} /></Field>

        <div className="span-2">
          <div className="field-head-row">
            <div><div className="field-label">Population size <span className="req">*</span></div><div className="field-hint">10–1,000 distinct simulated people.</div></div>
            <div className="preset-row">{POP_PRESETS.map(n => <button type="button" key={n} className={`preset-btn ${pop === n ? 'active' : ''}`} onClick={() => setPopulation(String(n))}>{n}</button>)}</div>
          </div>
          <Input type="number" min={10} max={1000} value={population} onChange={e => setPopulation(e.target.value)} />
          <div className="controller-note">
            <Layers size={14} />
            {pop >= 10 && pop <= 1000
              ? <span><strong>{pop.toLocaleString()} people</strong> split across <strong>{controllers} controller{controllers === 1 ? '' : 's'}</strong> ({controllers === 1 ? `1–${pop}` : Array.from({ length: controllers }, (_, i) => `${Math.floor((i * controllers) / controllers) + 1}…`).length ? `${controllers} batches of ≤200` : ''}). Hard maximum is 5 controllers, so a 1,000-person run uses 5 × 200.</span>
              : <span>Enter a population between 10 and 1,000.</span>}
          </div>
        </div>

        <Field label="Seed" hint="Same seed + same config reproduces identical deterministic results. Leave blank to generate."><Input value={seed} onChange={e => setSeed(e.target.value)} placeholder="e.g. pricing-test-1" /></Field>
        <Field label="Time limit (minutes)" hint="Hard wall-clock deadline including the report; capped at 30 minutes.">
          <Select value={maxDuration} onChange={e => setMaxDuration(e.target.value)}><option value="30">30 minutes (maximum)</option><option value="10">10 minutes</option><option value="5">5 minutes</option><option value="1">1 minute</option></Select>
        </Field>
        <Field label="Max AI calls" hint="Controller voice enrichment only. 0 = fully deterministic. Capped at 15; never more than 5 controllers."><Input type="number" min={0} max={15} value={maxAiCalls} onChange={e => setMaxAiCalls(e.target.value)} placeholder={`${controllers * 3} (default)`} /></Field>
        <Field label="Launch channels" hint="Comma separated. Overrides the interview if provided."><Input value={channels} onChange={e => setChannels(e.target.value)} placeholder="waitlist, LinkedIn, communities" /></Field>
        <Field label="Features" className="span-2" hint="One per line. Overrides the interview if provided."><TextArea rows={2} value={features} onChange={e => setFeatures(e.target.value)} placeholder="Shared launch checklist&#10;GitHub sync" /></Field>

        <div className="span-2 source-box">
          <Toggle checked={useGhost} onChange={v => { setUseGhost(v); if (!v) setGhostRunId(''); }} label="Use a real Ghost Users browser run as product friction evidence" hint="A completed Ghost Users run contributes observed UX friction (failed requests, errors, goal completion) to the simulated launch experience. Optional." />
          {useGhost ? (
            <Field label="Ghost Users run" hint={ghostRuns.length === 0 ? 'No completed Ghost Users runs in this project yet.' : 'Choose a completed run.'}>
              <Select value={ghostRunId} onChange={e => setGhostRunId(e.target.value)}>
                <option value="">Select a run…</option>
                {ghostRuns.map(r => <option key={r.id} value={r.id}>{r.name || r.objective.slice(0, 60)} ({r.result?.goalMet ? 'goal met' : 'goal not met'})</option>)}
              </Select>
            </Field>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

function AddSourceModal({ open, onClose, projectId, onSaved }: { open: boolean; onClose: () => void; projectId: string; onSaved: () => void }) {
  const { toast } = useApp();
  const [kind, setKind] = useState<'note' | 'url' | 'upload'>('note');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [pasted, setPasted] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (open) { setError(null); setKind('note'); setTitle(''); setText(''); setUrl(''); setPasted(''); setFile(null); } }, [open]);

  const save = async () => {
    setError(null);
    if (kind === 'note' && !text.trim()) { setError('Paste some note text.'); return; }
    if (kind === 'url' && !url.trim()) { setError('Enter a URL.'); return; }
    if (kind === 'upload' && !file) { setError('Choose a file to upload.'); return; }
    setBusy(true);
    try {
      if (kind === 'upload' && file) {
        const fd = new FormData();
        fd.set('projectId', projectId); if (title.trim()) fd.set('title', title.trim()); fd.set('file', file);
        await api('/api/community/sources', { formData: fd });
      } else if (kind === 'url') {
        await api('/api/community/sources', { body: { projectId, kind: 'url', title: title.trim() || url.trim(), url: url.trim(), text: pasted.trim() || undefined } });
      } else {
        await api('/api/community/sources', { body: { projectId, kind: 'note', title: title.trim() || 'Research note', text: text.trim() } });
      }
      toast('ok', 'Source added.');
      onClose(); onSaved();
    } catch (e: any) { setError(e?.message ?? 'Could not add source'); }
    finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Add research source" subtitle="Sources ground the research stage. DryLaunch never invents facts: anything not backed by a source is recorded as an unverified assumption." wide
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} loading={busy}>Add source</Button></>}>
      <div className="form-grid">
        {error ? <div className="banner banner-error span-2">{error}</div> : null}
        <Field label="Source type" className="span-2">
          <div className="seg">
            <button type="button" className={`seg-btn ${kind === 'note' ? 'active' : ''}`} onClick={() => setKind('note')}>Paste notes</button>
            <button type="button" className={`seg-btn ${kind === 'url' ? 'active' : ''}`} onClick={() => setKind('url')}>URL reference</button>
            <button type="button" className={`seg-btn ${kind === 'upload' ? 'active' : ''}`} onClick={() => setKind('upload')}>Upload file</button>
          </div>
        </Field>
        <Field label="Title"><Input value={title} onChange={e => setTitle(e.target.value)} placeholder="Customer interview notes" /></Field>
        {kind === 'note' ? <Field label="Notes" required className="span-2" hint="Plain text, markdown, transcript…"><TextArea rows={8} value={text} onChange={e => setText(e.target.value)} /></Field> : null}
        {kind === 'url' ? (
          <>
            <Field label="URL" required className="span-2" hint="Saved as a reference only. DryLaunch does not fetch URLs automatically."><Input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://example.com/market-report" /></Field>
            <Field label="Pasted text from the page (optional)" className="span-2" hint="Only pasted text is used for excerpts. Without it the URL contributes no facts."><TextArea rows={6} value={pasted} onChange={e => setPasted(e.target.value)} /></Field>
          </>
        ) : null}
        {kind === 'upload' ? (
          <Field label="File" required className="span-2" hint="Text, markdown, CSV, JSON, HTML or PDF up to 25 MB. Text is extracted from readable files.">
            <input type="file" onChange={e => setFile(e.target.files?.[0] ?? null)} accept=".txt,.md,.markdown,.csv,.json,.html,.htm,.pdf,.log,.tsv,text/*,application/json,application/pdf" />
            {file ? <div className="small muted" style={{ marginTop: 6 }}>{file.name} · {Math.round(file.size / 1024)} KB</div> : null}
          </Field>
        ) : null}
      </div>
    </Modal>
  );
}

export function CommunityPage() {
  const { projectId, toast, project } = useApp();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'interviews' ? 'interviews' : 'simulations';
  const [newSimOpen, setNewSimOpen] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const [newInterviewOpen, setNewInterviewOpen] = useState(false);
  const [interviewTitle, setInterviewTitle] = useState('');
  const [creatingInterview, setCreatingInterview] = useState(false);

  const { data: simData, reload: reloadSims, error: simError } = useLoad<any>(() => api(`/api/community/simulations?projectId=${projectId}`), [projectId], { pollMs: 3000, enabled: Boolean(projectId) && tab === 'simulations' });
  const { data: intData, reload: reloadInts } = useLoad<any>(() => api(`/api/community/interviews?projectId=${projectId}`), [projectId], { enabled: Boolean(projectId) });
  const { data: srcData, reload: reloadSrcs } = useLoad<any>(() => api(`/api/community/sources?projectId=${projectId}`), [projectId], { enabled: Boolean(projectId) });
  const { data: ghostData } = useLoad<any>(() => api(`/api/ghost/runs?projectId=${projectId}`), [projectId], { enabled: Boolean(projectId) });
  const sims: any[] = simData?.simulations ?? [];
  const interviews: any[] = intData?.interviews ?? [];
  const sources: any[] = srcData?.sources ?? [];
  const ghostRuns: any[] = (ghostData?.runs ?? []).filter((r: any) => r.status === 'completed');

  useEffect(() => { setSelected([]); }, [projectId]);
  useEffect(() => { if (params.get('new') === '1' && projectId) { setNewSimOpen(true); const p = new URLSearchParams(params); p.delete('new'); setParams(p, { replace: true }); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [params, projectId]);

  const setTab = (id: string) => { const p = new URLSearchParams(params); if (id === 'simulations') p.delete('tab'); else p.set('tab', id); setParams(p, { replace: true }); };
  const toggleSel = (id: string) => setSelected(s => s.includes(id) ? s.filter(x => x !== id) : s.length >= 5 ? s : [...s, id]);
  const compare = async () => {
    setComparing(true);
    try { const res = await api('/api/community/simulations/compare', { body: { simulationIds: selected } }); toast('ok', 'Comparison report created.'); navigate(`/reports/${res.report.id}`); }
    catch (e: any) { toast('error', e?.message ?? 'Compare failed'); }
    finally { setComparing(false); }
  };
  const deleteSim = async (id: string) => { try { await api(`/api/community/simulations/${id}`, { method: 'DELETE' }); toast('ok', 'Simulation deleted.'); await reloadSims(); } catch (e: any) { toast('error', e?.message ?? 'Delete failed'); } };
  const deleteInterview = async (id: string) => { try { await api(`/api/community/interviews/${id}`, { method: 'DELETE' }); toast('ok', 'Interview deleted.'); await reloadInts(); } catch (e: any) { toast('error', e?.message ?? 'Delete failed'); } };
  const deleteSource = async (id: string) => { try { await api(`/api/community/sources/${id}`, { method: 'DELETE' }); toast('ok', 'Source deleted.'); await reloadSrcs(); } catch (e: any) { toast('error', e?.message ?? 'Delete failed'); } };

  const createInterview = async () => {
    setCreatingInterview(true);
    try {
      const res = await api('/api/community/interviews', { body: { projectId, title: interviewTitle.trim() || undefined } });
      setNewInterviewOpen(false); setInterviewTitle('');
      await reloadInts();
      navigate(`/community/interviews/${res.interview.id}`);
    } catch (e: any) { toast('error', e?.message ?? 'Could not create interview'); }
    finally { setCreatingInterview(false); }
  };

  const completedInterviews = interviews.filter(i => i.status === 'completed');

  return (
    <>
      <PageHeader eyebrow="Engine" title="Community" sub="Discovery interview, grounded research and a 10–1,000 person launch simulation driven by a deterministic behavioural model, with at most 5 controllers and a hard 30-minute deadline."
        actions={<Button variant="primary" onClick={() => setNewSimOpen(true)} disabled={!projectId}><Plus size={15} /> New simulation</Button>} />
      <ProjectGate needs="Create or select a project to run community simulations.">
        {proj => (
          <>
            <Tabs active={tab} onChange={setTab} tabs={[
              { id: 'simulations', label: 'Simulations', count: sims.length },
              { id: 'interviews', label: 'Interviews & Research', count: interviews.length },
            ]} />

            {tab === 'simulations' ? (
              <>
                <ErrorBanner error={simError} onRetry={reloadSims} />
                {selected.length >= 2 ? (
                  <div className="compare-bar">
                    <span><GitCompare size={15} /> {selected.length} simulations selected (max 5)</span>
                    <div className="row-actions">
                      <Button size="sm" variant="ghost" onClick={() => setSelected([])}>Clear</Button>
                      <Button size="sm" variant="primary" onClick={compare} loading={comparing}>Compare selected</Button>
                    </div>
                  </div>
                ) : null}
                <Card pad={false}>
                  {sims.length === 0 ? (
                    <EmptyState icon={<Users size={26} />} title="No simulations yet" text="Answer the 12-question discovery interview (or write a scenario brief), add research sources, then simulate how 10–1,000 distinct people respond across 14 simulated days."
                      action={<Button variant="primary" onClick={() => setNewSimOpen(true)}><Plus size={15} /> New simulation</Button>} />
                  ) : (
                    <div className="table-wrap">
                      <table className="table">
                        <thead><tr><th style={{ width: 34 }} /><th>Simulation</th><th>People</th><th>Seed</th><th>Headline metrics</th><th>Status</th><th>Created</th><th /></tr></thead>
                        <tbody>
                          {sims.map(s => {
                            const m = s.metrics;
                            const canCompare = s.status === 'completed' && s.reportAvailable;
                            return (
                              <tr key={s.id} className="clickable" onClick={() => navigate(`/community/simulations/${s.id}`)}>
                                <td onClick={e => e.stopPropagation()}><input type="checkbox" checked={selected.includes(s.id)} disabled={!canCompare} onChange={() => toggleSel(s.id)} title={canCompare ? 'Select for comparison' : 'Only completed simulations with reports can be compared'} /></td>
                                <td>
                                  <div className="strong">{s.title}</div>
                                  <div className="muted small row-inline"><Badge tone={s.mode === 'scenario' ? 'info' : 'accent'}>{s.mode === 'scenario' ? 'Scenario' : 'Product launch'}</Badge>{s.replayOf ? <Badge tone="muted">Replay</Badge> : null}<span className="mono">{s.id}</span></div>
                                </td>
                                <td><span className="strong">{fmtNumber(s.populationSize, 0)}</span><div className="muted small">{s.controllers} controller{s.controllers === 1 ? '' : 's'}</div></td>
                                <td className="mono small">{s.seed}</td>
                                <td>{m ? (
                                  <div className="mini-metrics">
                                    <span title="Conversion (of aware)">Conv <b>{fmtPct(m.conversionRate)}</b></span>
                                    <span title="Awareness">Aware <b>{fmtPct(m.awarenessRate, 0)}</b></span>
                                    <span title="Advocacy (of aware)">Advocacy <b>{fmtPct(m.advocacyRate)}</b></span>
                                    <span title="NPS-like score">NPS-like <b>{fmtNumber(m.npsLike)}</b></span>
                                  </div>
                                ) : <span className="muted small">Metrics appear at completion</span>}</td>
                                <td><StatusBadge status={s.status} />{s.reportAvailable ? <div><Badge tone="ok">Report ready</Badge></div> : null}</td>
                                <td className="small muted" title={fmtDate(s.createdAt)}>{timeAgo(s.createdAt)}</td>
                                <td onClick={e => e.stopPropagation()}><ConfirmButton confirmLabel="Delete?" onConfirm={() => deleteSim(s.id)}><Trash2 size={13} /></ConfirmButton></td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
                <div className="small muted note-line">Select 2–5 completed simulations and compare to see metric deltas, objection shifts, segment differences and the changed configuration.</div>
              </>
            ) : null}

            {tab === 'interviews' ? (
              <>
                <div className="section-head">
                  <div><h2 className="section-title">Discovery interviews</h2><p className="section-sub">Twelve questions capture the product, audience, pricing, launch channels and what you want to learn. Completing the interview unlocks product-launch simulations.</p></div>
                  <Button variant="primary" onClick={() => { setInterviewTitle(''); setNewInterviewOpen(true); }}><Plus size={14} /> New interview</Button>
                </div>
                {interviews.length === 0 ? (
                  <Card><EmptyState icon={<BookOpen size={24} />} title="No discovery interview yet" text="Start a guided 12-question interview. It takes a few minutes and makes every simulation far more specific."
                    action={<Button variant="primary" onClick={() => setNewInterviewOpen(true)}><Plus size={14} /> Start interview</Button>} /></Card>
                ) : (
                  <div className="interview-grid">
                    {interviews.map(i => (
                      <article key={i.id} className="interview-card">
                        <div className="interview-head">
                          <div><div className="strong">{i.title}</div><div className="muted small">Updated {timeAgo(i.updatedAt)}</div></div>
                          <StatusBadge status={i.status === 'completed' ? 'completed' : 'in_progress'} label={i.status === 'completed' ? 'Completed' : 'In progress'} />
                        </div>
                        <div className="interview-progress">
                          <div className="row-between"><span className="small muted">{i.answeredCount} of {i.totalQuestions} answered</span><span className="small strong">{i.completion}%</span></div>
                          <ProgressBar value={i.completion} tone={i.completion === 100 ? 'ok' : 'accent'} />
                        </div>
                        <div className="interview-foot">
                          <Button size="sm" variant={i.status === 'completed' ? 'secondary' : 'primary'} onClick={() => navigate(`/community/interviews/${i.id}`)}>{i.status === 'completed' ? 'View / edit' : 'Continue interview'}</Button>
                          {i.status === 'completed' ? <Button size="sm" variant="ghost" onClick={() => setNewSimOpen(true)}>Run simulation</Button> : null}
                          <ConfirmButton confirmLabel="Delete?" onConfirm={() => deleteInterview(i.id)}><Trash2 size={13} /></ConfirmButton>
                        </div>
                      </article>
                    ))}
                  </div>
                )}

                <div className="section-head" style={{ marginTop: 26 }}>
                  <div><h2 className="section-title">Research sources</h2><p className="section-sub">Notes, uploaded documents and URL references shared across this project's simulations. Sources are verified for text presence; assumptions are tracked separately.</p></div>
                  <Button variant="secondary" onClick={() => setSourceOpen(true)}><Plus size={14} /> Add source</Button>
                </div>
                <Card pad={false}>
                  {sources.length === 0 ? (
                    <EmptyState icon={<BookOpen size={24} />} title="No research sources" text="Add customer notes, market research, past interviews or a URL reference. Without sources, the research stage records assumptions as unverified instead of pretending to know."
                      action={<Button variant="secondary" onClick={() => setSourceOpen(true)}><Plus size={14} /> Add source</Button>} />
                  ) : (
                    <div className="source-list">
                      {sources.map(s => (
                        <div key={s.id} className="source-row">
                          <span className="source-ico">{s.kind === 'url' ? <Link2 size={16} /> : s.kind === 'upload' ? <Upload size={16} /> : <FileText size={16} />}</span>
                          <div className="source-main">
                            <div className="strong">{s.title} {s.kind === 'url' && s.url ? <a href={s.url} target="_blank" rel="noreferrer" className="small">↗ {s.url.replace(/^https?:\/\//, '').slice(0, 50)}</a> : null}</div>
                            <div className="small muted">{s.kind} · {s.verified ? <span className="ok-text">Verified text ({s.textLength.toLocaleString()} chars, {s.excerptCount} excerpts)</span> : <span className="warn-text">Reference only, no extractable text</span>} · added {fmtDate(s.createdAt)}</div>
                            {s.preview ? <div className="source-preview">{s.preview}</div> : null}
                          </div>
                          <ConfirmButton confirmLabel="Delete?" onConfirm={() => deleteSource(s.id)}><Trash2 size={13} /></ConfirmButton>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
                <InfoBanner tone="info"><div className="banner-text">Research mode records which facts came from each source and which beliefs are assumptions. {completedInterviews.length === 0 ? 'Complete an interview to attach sources to it.' : `${completedInterviews.length} completed interview${completedInterviews.length === 1 ? '' : 's'} can use these sources.`}</div></InfoBanner>
              </>
            ) : null}

            <NewSimulationModal open={newSimOpen} onClose={() => setNewSimOpen(false)} project={proj} interviews={interviews} ghostRuns={ghostRuns}
              goInterviews={() => { setNewSimOpen(false); setTab('interviews'); }}
              onCreated={id => { setNewSimOpen(false); navigate(`/community/simulations/${id}`); }} />
            <AddSourceModal open={sourceOpen} onClose={() => setSourceOpen(false)} projectId={projectId} onSaved={reloadSrcs} />
            <Modal open={newInterviewOpen} onClose={() => setNewInterviewOpen(false)} title="New discovery interview" subtitle="Twelve guided questions about your product, audience, pricing and launch."
              footer={<><Button variant="ghost" onClick={() => setNewInterviewOpen(false)}>Cancel</Button><Button variant="primary" onClick={createInterview} loading={creatingInterview}>Start interview</Button></>}>
              <Field label="Title" hint="Optional. Defaults to a title built from the project name."><Input value={interviewTitle} onChange={e => setInterviewTitle(e.target.value)} placeholder={`Discovery interview: ${project?.name ?? ''}`} autoFocus /></Field>
            </Modal>
          </>
        )}
      </ProjectGate>
    </>
  );
}
