import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Cpu, FlaskConical, KeyRound, Plug, Plus, RefreshCw, Send, Trash2, XCircle, Zap } from '../components/icons';
import { useApp, useLoad } from '../state';
import { api } from '../lib/api';
import { PageHeader } from '../components/Layout';
import { Badge, Button, Card, Combobox, ConfirmButton, EmptyState, ErrorBanner, Field, InfoBanner, Input, Modal, Select, Spinner, TextArea } from '../components/ui';
import { fmtDate, timeAgo, titleCase } from '../lib/format';
import { Markdown } from '../components/Markdown';

const KIND_INFO: Record<string, { label: string; base: string; hint: string }> = {
  openai: { label: 'OpenAI', base: 'https://api.openai.com/v1', hint: 'Uses the OpenAI Chat Completions (and Responses fallback) API.' },
  anthropic: { label: 'Anthropic', base: 'https://api.anthropic.com/v1', hint: 'Claude models via the Anthropic Messages API.' },
  gemini: { label: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta', hint: 'Gemini models via generateContent.' },
  ollama: { label: 'Ollama (local)', base: 'http://localhost:11434/v1', hint: 'Local or self-hosted Ollama server. No API key required.' },
  openai_compatible: { label: 'OpenAI-compatible', base: 'http://localhost:8000/v1', hint: 'Any /v1/chat/completions compatible endpoint (vLLM, LM Studio, OpenRouter, LiteLLM, Groq…).' },
};

const EMPTY_FORM = { name: '', kind: 'openai', baseUrl: '', apiKey: '', defaultModel: '', models: '' };

function ProviderModal({ open, onClose, editing, onSaved }: { open: boolean; onClose: () => void; editing: any | null; onSaved: () => void }) {
  const { toast } = useApp();
  const [form, setForm] = useState(EMPTY_FORM);
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setError(null); setShowKey(false);
    if (editing) setForm({ name: editing.name, kind: editing.kind, baseUrl: editing.baseUrl ?? '', apiKey: '', defaultModel: editing.defaultModel ?? '', models: (editing.models ?? []).join('\n') });
    else setForm(EMPTY_FORM);
  }, [open, editing]);
  const set = (k: keyof typeof EMPTY_FORM, v: string) => setForm(f => ({ ...f, [k]: v }));
  const info = KIND_INFO[form.kind] ?? KIND_INFO.openai_compatible;
  const needsKey = form.kind !== 'ollama' && form.kind !== 'openai_compatible';
  const save = async () => {
    setError(null);
    if (!form.name.trim()) { setError('Give the provider a name.'); return; }
    if (!editing && needsKey && !form.apiKey.trim()) { setError(`${info.label} requires an API key.`); return; }
    if (form.kind === 'openai_compatible' && !form.baseUrl.trim()) { setError('OpenAI-compatible providers need a base URL.'); return; }
    setBusy(true);
    const models = form.models.split(/[\n,]/).map(s => s.trim()).filter(Boolean);
    const body: any = { name: form.name.trim(), kind: form.kind, baseUrl: form.baseUrl.trim() || null, defaultModel: form.defaultModel.trim() || null, models };
    if (form.apiKey.trim()) body.apiKey = form.apiKey.trim();
    else if (editing && !editing.hasApiKey) body.apiKey = null;
    try {
      if (editing) await api(`/api/ai/providers/${editing.id}`, { method: 'PATCH', body });
      else await api('/api/ai/providers', { body });
      toast('ok', editing ? 'Provider updated.' : 'Provider added. Test the connection, then assign it to tasks below.');
      onClose(); onSaved();
    } catch (e: any) { setError(e?.message ?? 'Could not save provider'); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={editing ? 'Edit AI provider' : 'Add AI provider'} subtitle="Keys are encrypted at rest with the server secret and never returned by the API." wide
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} loading={busy}>{editing ? 'Save provider' : 'Add provider'}</Button></>}>
      <div className="form-grid">
        {error ? <div className="banner banner-error span-2">{error}</div> : null}
        <Field label="Display name" required><Input value={form.name} onChange={e => set('name', e.target.value)} placeholder="OpenAI production" /></Field>
        <Field label="Provider kind" required hint={info.hint}>
          <Select value={form.kind} onChange={e => { const kind = e.target.value; setForm(f => ({ ...f, kind, baseUrl: f.baseUrl || KIND_INFO[kind]?.base || '' })); }}>
            {Object.entries(KIND_INFO).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
        </Field>
        <Field label="Base URL" required={form.kind === 'openai_compatible' || form.kind === 'ollama'} hint={`Leave blank to use ${info.base}. For Ollama use e.g. http://localhost:11434.`}><Input value={form.baseUrl} onChange={e => set('baseUrl', e.target.value)} placeholder={info.base} /></Field>
        <Field label="Default model" hint="Used when a task route does not specify a model."><Input value={form.defaultModel} onChange={e => set('defaultModel', e.target.value)} placeholder="gpt-4o-mini / claude-sonnet-4-5 / llama3.1" /></Field>
        <Field label={editing ? 'API key (leave blank to keep current)' : 'API key'} required={!editing && needsKey} className="span-2" hint={needsKey ? 'Stored encrypted; never shown again.' : 'Optional for this provider kind.'}>
          <div className="key-input-row">
            <Input type={showKey ? 'text' : 'password'} value={form.apiKey} onChange={e => set('apiKey', e.target.value)} placeholder={editing?.hasApiKey ? `•••••••• (stored, ${editing.hasApiKey ? 'set' : 'not set'})` : needsKey ? 'sk-…' : 'Not required'} autoComplete="off" />
            <Button size="sm" variant="secondary" onClick={() => setShowKey(s => !s)}>{showKey ? 'Hide' : 'Show'}</Button>
          </div>
        </Field>
        <Field label="Known models" className="span-2" hint="One per line or comma separated. Use “Discover” on the provider card to fetch models automatically."><TextArea rows={3} className="mono" value={form.models} onChange={e => set('models', e.target.value)} placeholder={'gpt-4o-mini\ngpt-4.1-mini'} /></Field>
      </div>
    </Modal>
  );
}

export function AiPage() {
  const { toast, projectId } = useApp();
  const { data: provData, loading, error, reload: reloadProviders } = useLoad<any>(() => api('/api/ai/providers'), []);
  const { data: routeData, reload: reloadRoutes } = useLoad<any>(() => api('/api/ai/routes'), []);
  const providers: any[] = provData?.providers ?? [];
  const routes: any[] = routeData?.routes ?? [];
  const [modal, setModal] = useState<{ open: boolean; editing: any | null }>({ open: false, editing: null });
  const [drafts, setDrafts] = useState<Record<string, { providerId: string; model: string; fallbackProviderId: string; fallbackModel: string }>>({});
  const [savingTask, setSavingTask] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [discoveringId, setDiscoveringId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, any>>({});

  const [probeTask, setProbeTask] = useState('general');
  const [probePrompt, setProbePrompt] = useState('Reply in one short sentence confirming the connection works. Mention which model you are.');
  const [probeBusy, setProbeBusy] = useState(false);
  const [probeResult, setProbeResult] = useState<any | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);

  useEffect(() => {
    const next: Record<string, any> = {};
    for (const r of routes) next[r.task] = { providerId: r.providerId ?? '', model: r.model ?? '', fallbackProviderId: r.fallbackProviderId ?? '', fallbackModel: r.fallbackModel ?? '' };
    setDrafts(next);
  }, [routeData]);

  const providerById = useMemo(() => new Map(providers.map(p => [p.id, p])), [providers]);
  const configuredCount = routes.filter(r => r.configured).length;
  const dirty = (r: any) => { const d = drafts[r.task]; return d && (d.providerId !== (r.providerId ?? '') || d.model !== (r.model ?? '') || d.fallbackProviderId !== (r.fallbackProviderId ?? '') || d.fallbackModel !== (r.fallbackModel ?? '')); };
  const setDraft = (task: string, k: string, v: string) => setDrafts(prev => ({ ...prev, [task]: { ...prev[task], [k]: v } }));

  const saveRoute = async (r: any) => {
    const d = drafts[r.task];
    if (!d) return;
    setSavingTask(r.task);
    try {
      await api('/api/ai/routes', { method: 'PUT', body: { task: r.task, providerId: d.providerId || null, model: d.model.trim() || null, fallbackProviderId: d.fallbackProviderId || null, fallbackModel: d.fallbackModel.trim() || null } });
      toast('ok', `${r.label} route saved.`);
      await reloadRoutes();
    } catch (e: any) { toast('error', e?.message ?? 'Could not save route'); }
    finally { setSavingTask(null); }
  };
  const clearRoute = async (r: any) => {
    setSavingTask(r.task);
    try {
      await api('/api/ai/routes', { method: 'PUT', body: { task: r.task, providerId: null, model: null, fallbackProviderId: null, fallbackModel: null } });
      toast('ok', `${r.label} route cleared. This task will run deterministically.`);
      await reloadRoutes();
    } catch (e: any) { toast('error', e?.message ?? 'Could not clear route'); }
    finally { setSavingTask(null); }
  };
  const testProvider = async (p: any) => {
    setTestingId(p.id);
    try {
      const res = await api(`/api/ai/providers/${p.id}/test`, { method: 'POST', body: {} });
      setTestResults(prev => ({ ...prev, [p.id]: res.result }));
      await reloadProviders();
    } catch (e: any) { setTestResults(prev => ({ ...prev, [p.id]: { ok: false, message: e?.message ?? 'Test failed', latencyMs: 0 } })); }
    finally { setTestingId(null); }
  };
  const discover = async (p: any) => {
    setDiscoveringId(p.id);
    try { const res = await api(`/api/ai/providers/${p.id}/discover`, { method: 'POST' }); toast(res.models?.length ? 'ok' : 'info', res.note); await reloadProviders(); }
    catch (e: any) { toast('error', e?.message ?? 'Discovery failed'); }
    finally { setDiscoveringId(null); }
  };
  const removeProvider = async (p: any) => {
    try { await api(`/api/ai/providers/${p.id}`, { method: 'DELETE' }); toast('ok', `${p.name} removed; routes using it were cleared.`); await Promise.all([reloadProviders(), reloadRoutes()]); }
    catch (e: any) { toast('error', e?.message ?? 'Delete failed'); }
  };
  const runProbe = async () => {
    setProbeError(null); setProbeResult(null); setProbeBusy(true);
    try {
      const res = await api('/api/ai/complete', { body: { task: probeTask, prompt: probePrompt, projectId: projectId || undefined, maxTokens: 300, temperature: 0.2 } });
      setProbeResult(res);
    } catch (e: any) { setProbeError(e?.message ?? 'Request failed'); }
    finally { setProbeBusy(false); }
  };

  return (
    <>
      <PageHeader eyebrow="Configure" title="AI providers & routes" sub="Bring your own model. Every engine works deterministically without AI; configure a provider and assign it to specific tasks to turn on AI-assisted analysis."
        actions={<Button variant="primary" onClick={() => setModal({ open: true, editing: null })}><Plus size={15} /> Add provider</Button>} />
      <InfoBanner tone="info">
        <Zap size={15} /> <div className="banner-text">DryLaunch is provider-independent: OpenAI, Anthropic, Gemini, Ollama and any OpenAI-compatible endpoint. AI is always optional and clearly labelled. When a task has no route or the provider fails, engines fall back to deterministic analysis and record that AI was not used. AI findings are never marked “confirmed” without direct evidence.</div>
      </InfoBanner>

      <div className="section-head"><div><h2 className="section-title">Providers</h2><p className="section-sub">{providers.length} configured · {configuredCount} of {routes.length} tasks routed</p></div><Button variant="secondary" onClick={() => { void reloadProviders(); void reloadRoutes(); }}><RefreshCw size={14} /> Refresh</Button></div>
      <ErrorBanner error={error} onRetry={reloadProviders} />
      {loading && providers.length === 0 ? <div className="panel-pad"><Spinner label="Loading providers…" /></div> : providers.length === 0 ? (
        <Card><EmptyState icon={<Plug size={26} />} title="No AI provider configured" text="DryLaunch runs fully without AI using deterministic static analysis, heuristic browser exploration and a seeded behavioural model. Add a provider only if you want AI-assisted review, exploration, persona voices or report writing."
          action={<Button variant="primary" onClick={() => setModal({ open: true, editing: null })}><Plus size={15} /> Add provider</Button>} /></Card>
      ) : (
        <div className="provider-grid">
          {providers.map(p => {
            const tr = testResults[p.id];
            const usedBy = routes.filter(r => r.providerId === p.id || r.fallbackProviderId === p.id).length;
            return (
              <article key={p.id} className="provider-card">
                <div className="provider-head">
                  <span className="provider-ico"><Cpu size={18} /></span>
                  <div className="provider-title"><div className="strong">{p.name}</div><div className="small muted">{KIND_INFO[p.kind]?.label ?? p.kind}{usedBy ? ` · used by ${usedBy} route${usedBy === 1 ? '' : 's'}` : ' · not assigned'}</div></div>
                  <Badge tone={p.hasApiKey || p.kind === 'ollama' || p.kind === 'openai_compatible' ? 'ok' : 'warn'}>{p.hasApiKey ? <><KeyRound size={11} /> key stored</> : p.kind === 'ollama' || p.kind === 'openai_compatible' ? 'no key' : 'no key'}</Badge>
                </div>
                <div className="provider-meta">
                  <div><span className="mini-label">Base URL</span><span className="mono small">{p.baseUrl || KIND_INFO[p.kind]?.base || '—'}</span></div>
                  <div><span className="mini-label">Default model</span><span className="mono small">{p.defaultModel || '—'}</span></div>
                  <div><span className="mini-label">Known models</span><span className="small">{p.models?.length ? p.models.slice(0, 4).join(', ') + (p.models.length > 4 ? ` +${p.models.length - 4} more` : '') : 'None discovered yet'}</span></div>
                </div>
                {tr ? (
                  <div className={`test-result ${tr.ok ? 'test-ok' : 'test-bad'}`}>
                    {tr.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
                    <div><div className="strong small">{tr.ok ? 'Connection works' : 'Connection failed'}</div><div className="small">{tr.message}{tr.latencyMs ? ` · ${tr.latencyMs} ms` : ''}</div></div>
                  </div>
                ) : null}
                <div className="provider-foot">
                  <Button size="sm" variant="primary" onClick={() => { void testProvider(p); }} loading={testingId === p.id}><FlaskConical size={13} /> Test</Button>
                  <Button size="sm" variant="secondary" onClick={() => { void discover(p); }} loading={discoveringId === p.id}><RefreshCw size={13} /> Discover models</Button>
                  <Button size="sm" variant="ghost" onClick={() => setModal({ open: true, editing: p })}>Edit</Button>
                  <ConfirmButton confirmLabel="Remove provider?" onConfirm={() => removeProvider(p)}><Trash2 size={13} /></ConfirmButton>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className="section-head" style={{ marginTop: 28 }}><div><h2 className="section-title">Task routes</h2><p className="section-sub">Assign a provider and model to each AI task. Unassigned tasks run deterministically without AI. A fallback provider is tried if the primary fails.</p></div></div>
      <Card pad={false}>
        <div className="table-wrap">
          <table className="table route-table">
            <thead><tr><th>Task</th><th>Primary provider</th><th>Model</th><th>Fallback provider</th><th>Fallback model</th><th>Status</th><th /></tr></thead>
            <tbody>
              {routes.map(r => {
                const d = drafts[r.task] ?? { providerId: '', model: '', fallbackProviderId: '', fallbackModel: '' };
                const primary = providerById.get(d.providerId);
                const fallback = providerById.get(d.fallbackProviderId);
                const isDirty = dirty(r);
                return (
                  <tr key={r.task}>
                    <td><div className="strong">{r.label}</div><div className="small muted mono">{r.task}</div></td>
                    <td>
                      <Select value={d.providerId} onChange={e => setDraft(r.task, 'providerId', e.target.value)} className="select-sm">
                        <option value="">Not configured</option>
                        {providers.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </Select>
                    </td>
                    <td><Combobox value={d.model} onChange={v => setDraft(r.task, 'model', v)} options={primary?.models ?? []} placeholder={primary?.defaultModel || 'provider default'} mono aria-label={`${r.label} model`} /></td>
                    <td>
                      <Select value={d.fallbackProviderId} onChange={e => setDraft(r.task, 'fallbackProviderId', e.target.value)} className="select-sm">
                        <option value="">None</option>
                        {providers.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </Select>
                    </td>
                    <td><Combobox value={d.fallbackModel} onChange={v => setDraft(r.task, 'fallbackModel', v)} options={fallback?.models ?? []} placeholder={fallback?.defaultModel || 'provider default'} mono disabled={!d.fallbackProviderId} aria-label={`${r.label} fallback model`} /></td>
                    <td>{r.configured ? <Badge tone="ok">AI enabled</Badge> : <Badge tone="muted">Deterministic</Badge>}</td>
                    <td>
                      <div className="row-actions end">
                        {r.configured ? <Button size="sm" variant="ghost" onClick={() => { void clearRoute(r); }} disabled={savingTask === r.task} title="Disable AI for this task">Disable</Button> : null}
                        <Button size="sm" variant={isDirty ? 'primary' : 'secondary'} onClick={() => { void saveRoute(r); }} loading={savingTask === r.task} disabled={!isDirty}>Save</Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="section-head" style={{ marginTop: 28 }}><div><h2 className="section-title">Test a completion</h2><p className="section-sub">Send a prompt through a task route using the exact same gateway the engines use. Errors are shown verbatim.</p></div></div>
      <Card>
        <div className="probe-grid">
          <div className="form-grid">
            <Field label="Task route" hint="Uses the saved route for this task, including its fallback.">
              <Select value={probeTask} onChange={e => setProbeTask(e.target.value)}>{routes.map(r => <option key={r.task} value={r.task}>{r.label} · {r.configured ? `AI: ${r.providerName}${r.model ? ` / ${r.model}` : ''}` : 'deterministic (no route)'}</option>)}</Select>
            </Field>
            <Field label="Prompt" className="span-2"><TextArea rows={3} value={probePrompt} onChange={e => setProbePrompt(e.target.value)} /></Field>
          </div>
          <div className="row-actions"><Button variant="primary" onClick={runProbe} loading={probeBusy} disabled={!probePrompt.trim()}><Send size={14} /> Send test prompt</Button></div>
        </div>
        {probeError ? <div className="banner banner-error" style={{ marginTop: 12 }}><AlertTriangle size={15} /><div className="banner-text">{probeError}</div></div> : null}
        {probeResult ? (
          <div className="probe-result">
            <div className="row-inline"><Badge tone="ok"><CheckCircle2 size={11} /> {probeResult.result?.model ?? 'model'}</Badge><Badge tone="muted">{probeResult.result?.latencyMs ?? 0} ms</Badge><Badge tone="muted">{probeResult.result?.providerKind ?? ''}</Badge>{probeResult.usage?.input !== undefined ? <Badge tone="muted">{probeResult.usage.input} in / {probeResult.usage.output ?? '?'} out tokens</Badge> : null}</div>
            <Markdown text={probeResult.result?.text ?? ''} />
          </div>
        ) : null}
      </Card>

      <ProviderModal open={modal.open} onClose={() => setModal({ open: false, editing: null })} editing={modal.editing} onSaved={() => { void reloadProviders(); void reloadRoutes(); }} />
    </>
  );
}
