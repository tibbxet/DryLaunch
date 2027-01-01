import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ExternalLink, GitPullRequest, Plus, RefreshCw, Trash2, Upload } from '../components/icons';
import { useApp, useLoad } from '../state';
import { api } from '../lib/api';
import { PageHeader, ProjectGate } from '../components/Layout';
import { Badge, Button, Card, ConfirmButton, CopyButton, EmptyState, ErrorBanner, Field, Input, Modal, Select, StatusBadge, Tabs, TextArea, Toggle } from '../components/ui';
import { fmtDate, isTerminal, timeAgo } from '../lib/format';

interface FileItem { path: string; content: string }

function NewReviewModal({ open, onClose, projectId, connections, onCreated }: {
  open: boolean; onClose: () => void; projectId: string; connections: any[]; onCreated: (runId: string) => void;
}) {
  const { toast } = useApp();
  const [command, setCommand] = useState('review');
  const [sourceKind, setSourceKind] = useState<'local' | 'github'>('local');
  const [localMode, setLocalMode] = useState<'diff' | 'files'>('diff');
  const [diff, setDiff] = useState('');
  const [files, setFiles] = useState<FileItem[]>([{ path: '', content: '' }]);
  const [connectionId, setConnectionId] = useState('');
  const [prNumber, setPrNumber] = useState('');
  const [autoPost, setAutoPost] = useState(false);
  const [question, setQuestion] = useState('');
  const [strictness, setStrictness] = useState('balanced');
  const [tone, setTone] = useState('balanced');
  const [severityThreshold, setSeverityThreshold] = useState('info');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open && connections.length && !connectionId) setConnectionId(connections[0].id);
  }, [open, connections, connectionId]);

  const pickFiles = async (list: FileList | null) => {
    if (!list) return;
    const loaded: FileItem[] = [];
    for (const f of Array.from(list)) loaded.push({ path: (f as any).webkitRelativePath || f.name, content: await f.text() });
    setFiles(prev => [...prev.filter(p => p.path || p.content), ...loaded]);
    setLocalMode('files');
  };

  const submit = async () => {
    setError(null);
    const source: any = sourceKind === 'github'
      ? { kind: 'github', connectionId, prNumber: Number(prNumber) }
      : localMode === 'diff'
        ? { kind: 'local', diff }
        : { kind: 'local', files: files.filter(f => f.path.trim() && f.content !== undefined) };
    if (sourceKind === 'local' && localMode === 'diff' && !diff.trim()) { setError('Paste a unified diff or switch to file mode.'); return; }
    if (sourceKind === 'local' && localMode === 'files' && source.files.length === 0) { setError('Add at least one file with a path.'); return; }
    if (sourceKind === 'github' && (!connectionId || !prNumber)) { setError('Choose a GitHub connection and enter a pull request number.'); return; }
    if (command === 'ask' && !question.trim()) { setError('The "ask" command needs a question.'); return; }
    setBusy(true);
    try {
      const res = await api('/api/review/commands', { body: {
        projectId, command, source, question: question.trim() || undefined,
        autoPost: sourceKind === 'github' ? autoPost : undefined,
        config: { strictness, tone, severityThreshold },
      } });
      toast('ok', `${command} run queued.`);
      onCreated(res.run.id);
    } catch (e: any) { setError(e?.message ?? 'Could not start review'); }
    finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title="New review" subtitle="Deterministic static analysis always runs; AI analysis runs automatically when a review route is configured." wide
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit} loading={busy}>Start {command}</Button></>}>
      <div className="form-grid">
        {error ? <div className="banner banner-error span-2">{error}</div> : null}
        <Field label="Command" hint="review analyses the change; describe explains it; improve suggests changes; ask answers a question using the diff as context.">
          <Select value={command} onChange={e => setCommand(e.target.value)}>
            <option value="review">review: find issues</option>
            <option value="describe">describe: explain the change</option>
            <option value="improve">improve: suggest improvements</option>
            <option value="ask">ask: answer a question</option>
          </Select>
        </Field>
        <Field label="Source">
          <div className="seg">
            <button type="button" className={`seg-btn ${sourceKind === 'local' ? 'active' : ''}`} onClick={() => setSourceKind('local')}>Local diff / files</button>
            <button type="button" className={`seg-btn ${sourceKind === 'github' ? 'active' : ''}`} onClick={() => setSourceKind('github')} disabled={connections.length === 0} title={connections.length === 0 ? 'Connect a GitHub repository on the GitHub tab first' : ''}>GitHub pull request</button>
          </div>
        </Field>

        {sourceKind === 'github' ? (
          <>
            <Field label="GitHub connection" required>
              <Select value={connectionId} onChange={e => setConnectionId(e.target.value)}>
                {connections.map(c => <option key={c.id} value={c.id}>{c.name} ({c.repoFullName})</option>)}
              </Select>
            </Field>
            <Field label="Pull request number" required><Input type="number" min={1} value={prNumber} onChange={e => setPrNumber(e.target.value)} placeholder="42" /></Field>
            <div className="span-2"><Toggle checked={autoPost} onChange={setAutoPost} label="Post review to GitHub when finished" hint="Posts a summary plus inline comments on changed lines. Requires the token to have pull-request write permission. Automatically enabled for webhook-triggered runs." /></div>
          </>
        ) : (
          <div className="span-2 source-box">
            <div className="seg seg-sm">
              <button type="button" className={`seg-btn ${localMode === 'diff' ? 'active' : ''}`} onClick={() => setLocalMode('diff')}>Unified diff</button>
              <button type="button" className={`seg-btn ${localMode === 'files' ? 'active' : ''}`} onClick={() => setLocalMode('files')}>Whole files</button>
            </div>
            {localMode === 'diff' ? (
              <Field label="Unified diff" hint="Output of `git diff` or a patch. Findings reference new-file line numbers.">
                <TextArea rows={10} className="mono" value={diff} onChange={e => setDiff(e.target.value)} placeholder={'diff --git a/src/auth.ts b/src/auth.ts\n--- a/src/auth.ts\n+++ b/src/auth.ts\n@@ -1,4 +1,6 @@\n...'} />
              </Field>
            ) : (
              <div className="files-box">
                {files.map((f, i) => (
                  <div className="file-item" key={i}>
                    <div className="file-item-head">
                      <Input value={f.path} onChange={e => setFiles(fs => fs.map((x, xi) => xi === i ? { ...x, path: e.target.value } : x))} placeholder="src/api/users.ts" />
                      <Button variant="ghost" size="sm" onClick={() => setFiles(fs => fs.filter((_, xi) => xi !== i))} title="Remove"><Trash2 size={13} /></Button>
                    </div>
                    <TextArea rows={5} className="mono" value={f.content} onChange={e => setFiles(fs => fs.map((x, xi) => xi === i ? { ...x, content: e.target.value } : x))} placeholder="Paste file contents…" />
                  </div>
                ))}
                <div className="row-actions">
                  <Button size="sm" variant="secondary" onClick={() => setFiles(fs => [...fs, { path: '', content: '' }])}><Plus size={13} /> Add file</Button>
                  <Button size="sm" variant="secondary" onClick={() => fileInput.current?.click()}><Upload size={13} /> Upload files</Button>
                  <input ref={fileInput} type="file" multiple hidden onChange={e => { void pickFiles(e.target.files); e.target.value = ''; }} />
                </div>
              </div>
            )}
          </div>
        )}

        {command === 'ask' ? (
          <Field label="Question" required className="span-2"><TextArea rows={2} value={question} onChange={e => setQuestion(e.target.value)} placeholder="Does this change introduce a regression in checkout retries?" /></Field>
        ) : null}

        <Field label="Strictness">
          <Select value={strictness} onChange={e => setStrictness(e.target.value)}>
            <option value="lenient">lenient: high-signal only</option><option value="balanced">balanced</option><option value="strict">strict: flag more</option>
          </Select>
        </Field>
        <Field label="Tone">
          <Select value={tone} onChange={e => setTone(e.target.value)}>
            <option value="balanced">balanced</option><option value="concise">concise</option><option value="detailed">detailed</option><option value="friendly">friendly</option><option value="direct">direct</option>
          </Select>
        </Field>
        <Field label="Minimum severity to record">
          <Select value={severityThreshold} onChange={e => setSeverityThreshold(e.target.value)}>
            <option value="info">info and above</option><option value="low">low and above</option><option value="medium">medium and above</option><option value="high">high and above</option><option value="critical">critical only</option>
          </Select>
        </Field>
      </div>
    </Modal>
  );
}

export function GithubTab({ projectId }: { projectId: string }) {
  const { toast } = useApp();
  const [addOpen, setAddOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [repo, setRepo] = useState(''); const [token, setToken] = useState(''); const [name, setName] = useState(''); const [secret, setSecret] = useState(''); const [autoReview, setAutoReview] = useState(true);
  const [issued, setIssued] = useState<{ secret: string; note: string; title: string } | null>(null);
  const { data, reload, loading } = useLoad<any>(() => api(`/api/github/connections?projectId=${projectId}`), [projectId]);
  const connections: any[] = data?.connections ?? [];

  const create = async () => {
    setError(null); setBusy(true);
    try {
      const res = await api('/api/github/connections', { body: { projectId, repoFullName: repo.trim(), token: token.trim(), name: name.trim() || undefined, webhookSecret: secret.trim() || undefined, autoReview } });
      setIssued({ secret: res.webhookSecret, note: res.webhookNote, title: `${res.connection.repoFullName} connected` });
      setAddOpen(false); setRepo(''); setToken(''); setName(''); setSecret('');
      await reload();
    } catch (e: any) { setError(e?.message ?? 'Could not connect repository'); }
    finally { setBusy(false); }
  };
  const rotate = async (id: string, label: string) => {
    try { const res = await api(`/api/github/connections/${id}/rotate-secret`, { method: 'POST' }); setIssued({ secret: res.webhookSecret, note: res.note, title: `New webhook secret for ${label}` }); }
    catch (e: any) { toast('error', e?.message ?? 'Could not rotate secret'); }
  };
  const remove = async (id: string) => { try { await api(`/api/github/connections/${id}`, { method: 'DELETE' }); toast('ok', 'Connection removed.'); await reload(); } catch (e: any) { toast('error', e?.message ?? 'Could not remove'); } };
  const toggleAuto = async (c: any) => { try { await api(`/api/github/connections/${c.id}`, { method: 'PATCH', body: { autoReview: !c.autoReview } }); await reload(); } catch (e: any) { toast('error', e?.message ?? 'Update failed'); } };
  const sync = async (c: any) => { try { const r = await api(`/api/github/connections/${c.id}/sync`, { method: 'POST' }); toast('info', r.note); await reload(); } catch (e: any) { toast('error', e?.message ?? 'Sync failed'); } };

  return (
    <>
      <div className="banner banner-info">
        <GitPullRequest size={16} />
        <div className="banner-text">
          Webhook endpoint: <code>{location.origin}/api/webhooks/github</code> (content type <code>application/json</code>). DryLaunch verifies the SHA-256 HMAC signature, deduplicates deliveries and queues reviews for <code>opened</code>, <code>synchronize</code>, <code>reopened</code> and <code>ready_for_review</code> events when auto-review is on.
        </div>
      </div>
      <Card title="GitHub connections" subtitle="Tokens are encrypted at rest and shown only as a hint." actions={<Button variant="primary" size="sm" onClick={() => { setError(null); setAddOpen(true); }}><Plus size={14} /> Connect repository</Button>} pad={false}>
        {loading && connections.length === 0 ? <div className="panel-pad">Loading…</div> : connections.length === 0 ? (
          <EmptyState icon={<GitPullRequest size={24} />} title="No GitHub connection" text="Connect a repository with a fine-grained token (Contents: read, Pull requests: read/write, Metadata: read). Local diff reviews work without GitHub." action={<Button variant="primary" onClick={() => setAddOpen(true)}><Plus size={14} /> Connect repository</Button>} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Repository</th><th>Token</th><th>Auto-review</th><th>Last sync</th><th /></tr></thead>
              <tbody>
                {connections.map(c => (
                  <tr key={c.id}>
                    <td><div className="strong">{c.name}</div><div className="muted mono small">{c.repoFullName}</div></td>
                    <td className="mono small">{c.tokenHint}{c.tokenSet === false ? <Badge tone="warn">not set</Badge> : null}</td>
                    <td><Toggle checked={Boolean(c.autoReview)} onChange={() => { void toggleAuto(c); }} /></td>
                    <td className="small muted">{c.lastSyncedAt ? timeAgo(c.lastSyncedAt) : 'Never'}</td>
                    <td>
                      <div className="row-actions end">
                        <Button size="sm" variant="ghost" onClick={() => { void sync(c); }}><RefreshCw size={13} /> Sync</Button>
                        <Button size="sm" variant="secondary" onClick={() => { void rotate(c.id, c.name); }}>Rotate secret</Button>
                        <ConfirmButton confirmLabel="Remove?" onConfirm={() => remove(c.id)}><Trash2 size={13} /></ConfirmButton>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Connect GitHub repository" subtitle="DryLaunch verifies the repository and token with GitHub before saving." wide
        footer={<><Button variant="ghost" onClick={() => setAddOpen(false)}>Cancel</Button><Button variant="primary" onClick={create} loading={busy}>Verify & connect</Button></>}>
        <div className="form-grid">
          {error ? <div className="banner banner-error span-2">{error}</div> : null}
          <Field label="Repository" required hint="owner/repository"><Input value={repo} onChange={e => setRepo(e.target.value)} placeholder="acme/checkout" /></Field>
          <Field label="Display name"><Input value={name} onChange={e => setName(e.target.value)} placeholder="Acme Checkout" /></Field>
          <Field label="Personal access token" required className="span-2" hint="Fine-grained token with Contents: read, Pull requests: read & write, Metadata: read (plus Webhooks/Administration if you want DryLaunch to manage webhooks)."><Input type="password" value={token} onChange={e => setToken(e.target.value)} placeholder="github_pat_…" /></Field>
          <Field label="Webhook secret" hint="Leave blank to generate one."><Input value={secret} onChange={e => setSecret(e.target.value)} placeholder="Generate automatically" /></Field>
          <div className="span-2"><Toggle checked={autoReview} onChange={setAutoReview} label="Auto-review pull requests from webhooks" /></div>
        </div>
      </Modal>

      <Modal open={Boolean(issued)} onClose={() => setIssued(null)} title={issued?.title ?? 'Webhook secret'} subtitle="Copy this secret now. It is only shown once."
        footer={<Button variant="primary" onClick={() => setIssued(null)}>Done</Button>}>
        {issued ? (
          <>
            <div className="secret-box"><code>{issued.secret}</code><CopyButton text={issued.secret} /></div>
            <p className="small muted">{issued.note}</p>
            <p className="small muted">Payload URL: <code>{location.origin}/api/webhooks/github</code></p>
          </>
        ) : null}
      </Modal>
    </>
  );
}

export function ReviewPage() {
  const { projectId, toast } = useApp();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'github' ? 'github' : 'runs';
  const [newOpen, setNewOpen] = useState(false);
  const { data, reload, loading, error } = useLoad<any>(() => api(`/api/review/runs?projectId=${projectId}`), [projectId], { pollMs: 4000, enabled: Boolean(projectId) && tab === 'runs' });
  const { data: connData } = useLoad<any>(() => api(`/api/github/connections?projectId=${projectId}`), [projectId], { enabled: Boolean(projectId) });
  const runs: any[] = data?.runs ?? [];
  const connections: any[] = connData?.connections ?? [];
  const active = runs.filter(r => !isTerminal(r.status)).length;

  const remove = async (id: string) => { try { await api(`/api/review/runs/${id}`, { method: 'DELETE' }); toast('ok', 'Review run deleted.'); await reload(); } catch (e: any) { toast('error', e?.message ?? 'Delete failed'); } };

  return (
    <>
      <PageHeader eyebrow="Engine" title="Review" sub="Deterministic static analysis plus optional AI review, with PR commands and inline GitHub comments."
        actions={<Button variant="primary" onClick={() => setNewOpen(true)} disabled={!projectId}><Plus size={15} /> New review</Button>} />
      <ProjectGate needs="Create or select a project to run code reviews.">
        {() => (
          <>
            <Tabs tabs={[{ id: 'runs', label: 'Review runs', count: runs.length }, { id: 'github', label: 'GitHub connections', count: connections.length }]} active={tab}
              onChange={id => { const p = new URLSearchParams(params); if (id === 'runs') p.delete('tab'); else p.set('tab', id); setParams(p, { replace: true }); }} />
            {tab === 'github' ? <GithubTab projectId={projectId} /> : (
              <>
                <ErrorBanner error={error} onRetry={reload} />
                {active > 0 ? <div className="banner banner-info"><RefreshCw size={15} className="spin-slow" /><div className="banner-text">{active} review{active === 1 ? '' : 's'} queued or running. This list refreshes automatically.</div></div> : null}
                <Card pad={false}>
                  {loading && runs.length === 0 ? <div className="panel-pad">Loading reviews…</div> : runs.length === 0 ? (
                    <EmptyState icon={<GitPullRequest size={26} />} title="No reviews yet" text="Paste a git diff, upload files, run one of the review commands or connect GitHub and let webhooks review pull requests automatically."
                      action={<Button variant="primary" onClick={() => setNewOpen(true)}><Plus size={15} /> New review</Button>} />
                  ) : (
                    <div className="table-wrap">
                      <table className="table table-runs">
                        <thead><tr><th>Run</th><th>Command</th><th>Source</th><th>Findings</th><th>Status</th><th>Created</th><th /></tr></thead>
                        <tbody>
                          {runs.map(r => (
                            <tr key={r.id} className="clickable" onClick={() => navigate(`/review/${r.id}`)}>
                              <td><div className="strong mono small">{r.id}</div><div className="muted small clamp-1">{r.summary ? r.summary.replace(/[#*`]/g, '').slice(0, 110) : r.job?.message ?? 'Queued'}</div></td>
                              <td><Badge tone={r.command === 'review' ? 'info' : 'muted'}>{r.command}</Badge></td>
                              <td className="small">{r.source === 'github' ? <span><ExternalLink size={12} /> {r.repo} #{r.prNumber}</span> : <span>Local {r.repo ? `· ${r.repo}` : ''}</span>}</td>
                              <td><span className="strong">{r.findings?.length ?? 0}</span></td>
                              <td><StatusBadge status={r.status} /></td>
                              <td className="small muted" title={fmtDate(r.createdAt)}>{timeAgo(r.createdAt)}</td>
                              <td onClick={e => e.stopPropagation()}><ConfirmButton confirmLabel="Delete?" onConfirm={() => remove(r.id)}><Trash2 size={13} /></ConfirmButton></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              </>
            )}
            <NewReviewModal open={newOpen} onClose={() => setNewOpen(false)} projectId={projectId} connections={connections} onCreated={id => { setNewOpen(false); navigate(`/review/${id}`); }} />
          </>
        )}
      </ProjectGate>
    </>
  );
}
