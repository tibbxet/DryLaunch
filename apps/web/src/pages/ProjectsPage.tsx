import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Check, ExternalLink, FolderKanban, Pencil, Plus, Trash2 } from '../components/icons';
import { useApp } from '../state';
import { api } from '../lib/api';
import { PageHeader } from '../components/Layout';
import { Badge, Button, ConfirmButton, EmptyState, Field, Input, Modal, MultiSelect, Select, TextArea } from '../components/ui';
import { fmtDate, moduleLabel } from '../lib/format';

type ProjectSource = 'github' | 'local' | 'both';

const EMPTY = {
  name: '', description: '', hasWebsite: true, appUrl: '', repoUrl: '', localRepoPath: '', techStack: [] as string[], environment: 'development',
  targetAudience: '', deploymentInfo: '', documentation: '', source: 'github' as ProjectSource,
};

type FormState = typeof EMPTY;
const sourceOf = (repoUrl?: string | null, localRepoPath?: string | null): ProjectSource => repoUrl && localRepoPath ? 'both' : localRepoPath ? 'local' : 'github';
const STACK_SUGGESTIONS = ['React', 'Next.js', 'Vue', 'Svelte', 'TypeScript', 'Node.js', 'Python', 'Go', 'Fastify', 'Express', 'PostgreSQL', 'SQLite', 'Redis', 'Tailwind CSS', 'Docker', 'Vercel', 'Fly.io', 'AWS'];

export function ProjectsPage() {
  const { projects, projectsLoading, refreshProjects, projectId, setProjectId, toast } = useApp();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [modal, setModal] = useState<{ open: boolean; editing: string | null }>({ open: false, editing: null });
  const [form, setForm] = useState<FormState>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (params.get('new') === '1') { openCreate(); const next = new URLSearchParams(params); next.delete('new'); setParams(next, { replace: true }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openCreate = () => { setForm(EMPTY); setError(null); setModal({ open: true, editing: null }); };
  const openEdit = (p: any) => {
    setForm({
      name: p.name ?? '', description: p.description ?? '', hasWebsite: Boolean(p.appUrl), appUrl: p.appUrl ?? '', repoUrl: p.repoUrl ?? '', localRepoPath: p.localRepoPath ?? '',
      techStack: Array.isArray(p.techStack) ? p.techStack : [], environment: p.environment ?? 'development', targetAudience: p.targetAudience ?? '',
      deploymentInfo: p.deploymentInfo ?? '', documentation: p.documentation ?? '', source: sourceOf(p.repoUrl, p.localRepoPath),
    });
    setError(null); setModal({ open: true, editing: p.id });
  };
  const set = (k: Exclude<keyof FormState, 'techStack' | 'source' | 'hasWebsite'>, v: string) => setForm(f => ({ ...f, [k]: v }));
  const setHasWebsite = (v: boolean) => setForm(f => ({ ...f, hasWebsite: v }));
  const setSource = (v: string) => setForm(f => ({ ...f, source: (v === 'local' || v === 'both' ? v : 'github') as ProjectSource }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) { setError('Project name is required.'); return; }
    const wantsGithub = form.source === 'github' || form.source === 'both';
    const wantsLocal = form.source === 'local' || form.source === 'both';
    if (wantsGithub && !form.repoUrl.trim()) { setError('Add the GitHub repository URL, or switch the source to Local.'); return; }
    if (wantsLocal && !form.localRepoPath.trim()) { setError('Add the local repository path, or switch the source to GitHub.'); return; }
    setSaving(true); setError(null);
    const body: any = {
      name: form.name.trim(), description: form.description, techStack: form.techStack,
      environment: form.environment, targetAudience: form.targetAudience, deploymentInfo: form.deploymentInfo, documentation: form.documentation,
      appUrl: form.hasWebsite ? (form.appUrl.trim() || null) : null,
      repoUrl: wantsGithub ? form.repoUrl.trim() : null,
      localRepoPath: wantsLocal ? form.localRepoPath.trim() : null,
    };
    try {
      if (modal.editing) {
        await api(`/api/projects/${modal.editing}`, { method: 'PATCH', body });
        toast('ok', 'Project updated.');
      } else {
        const res = await api('/api/projects', { body });
        setProjectId(res.project.id);
        toast('ok', `Project "${res.project.name}" created.`);
      }
      setModal({ open: false, editing: null });
      await refreshProjects();
    } catch (err: any) { setError(err?.message ?? 'Could not save project'); }
    finally { setSaving(false); }
  };

  const remove = async (id: string) => {
    try {
      await api(`/api/projects/${id}`, { method: 'DELETE' });
      toast('ok', 'Project deleted.');
      if (projectId === id) setProjectId('');
      await refreshProjects();
    } catch (e: any) { toast('error', e?.message ?? 'Could not delete project'); }
  };

  return (
    <>
      <PageHeader
        eyebrow="Workbench"
        title="Projects"
        sub="A project holds everything DryLaunch knows about one product: repository, app URL, launch context, findings, evidence and reports."
        actions={<Button variant="primary" onClick={openCreate}><Plus size={15} /> New project</Button>}
      />
      {projectsLoading && projects.length === 0 ? <div className="panel-pad">Loading projects…</div> : null}
      {!projectsLoading && projects.length === 0 ? (
        <div className="card"><EmptyState icon={<FolderKanban size={28} />} title="No projects yet" text="Create a project for the product you want to review, test and launch." action={<Button variant="primary" onClick={openCreate}><Plus size={15} /> New project</Button>} /></div>
      ) : (
        <div className="project-grid">
          {projects.map(p => {
            const active = p.id === projectId;
            const open = Object.values(p.counts?.openFindings ?? {}).reduce((a, b) => a + b, 0);
            return (
              <article key={p.id} className={`project-card ${active ? 'active' : ''}`}>
                <div className="project-head">
                  <div className="project-title-row">
                    <h3>{p.name}</h3>
                    {active ? <Badge tone="accent"><Check size={11} /> Active</Badge> : null}
                  </div>
                  <div className="project-sub">{p.description || 'No description yet.'}</div>
                </div>
                <div className="project-tags">
                  <Badge tone="muted">{p.environment}</Badge>
                  {p.techStack.slice(0, 5).map(t => <Badge key={t} tone="info">{t}</Badge>)}
                  {p.techStack.length > 5 ? <Badge tone="muted">+{p.techStack.length - 5}</Badge> : null}
                </div>
                <div className="project-links">
                  {p.appUrl ? <a href={p.appUrl} target="_blank" rel="noreferrer"><ExternalLink size={13} /> {p.appUrl.replace(/^https?:\/\//, '').slice(0, 42)}</a> : <span className="muted">No website · Ghost Users off</span>}
                  {p.repoUrl ? <a href={p.repoUrl} target="_blank" rel="noreferrer"><ExternalLink size={13} /> {p.repoUrl.replace(/^https?:\/\/(www\.)?github\.com\//, '').slice(0, 42)}</a> : null}
                  {p.localRepoPath ? <span className="muted mono" title={p.localRepoPath}>{p.localRepoPath}</span> : null}
                </div>
                <div className="project-stats">
                  <div><span className="pstat-n">{p.counts?.reports ?? 0}</span><span className="pstat-l">reports</span></div>
                  <div><span className="pstat-n">{open}</span><span className="pstat-l">open findings</span></div>
                  <div><span className="pstat-n">{p.counts?.activeJobs ?? 0}</span><span className="pstat-l">active jobs</span></div>
                </div>
                <div className="project-modules">
                  {['review', 'ghost', 'security', 'community'].filter(m => m !== 'ghost' || p.appUrl).map(m => (
                    <span key={m} className="pmod">{moduleLabel(m)} <b>{p.counts?.findings?.[m] ?? 0}</b></span>
                  ))}
                </div>
                <div className="project-foot">
                  <span className="muted small">Updated {fmtDate(p.updatedAt)}</span>
                  <div className="row-actions">
                    {!active ? <Button size="sm" variant="secondary" onClick={() => { setProjectId(p.id); toast('info', `Switched to ${p.name}.`); }}>Select</Button> : <Button size="sm" variant="secondary" onClick={() => navigate('/')}>Open overview</Button>}
                    <Button size="sm" variant="ghost" onClick={() => openEdit(p)} title="Edit"><Pencil size={13} /></Button>
                    <ConfirmButton variant="danger-ghost" confirmLabel="Delete project?" onConfirm={() => remove(p.id)}><Trash2 size={13} /></ConfirmButton>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Modal open={modal.open} onClose={() => setModal({ open: false, editing: null })} title={modal.editing ? 'Edit project' : 'New project'} subtitle="Everything is optional except the name. Add detail now or later." wide
        footer={<><Button variant="ghost" onClick={() => setModal({ open: false, editing: null })}>Cancel</Button><Button variant="primary" onClick={save} loading={saving}>{modal.editing ? 'Save changes' : 'Create project'}</Button></>}>
        <form onSubmit={save} className="form-grid">
          {error ? <div className="banner banner-error span-2">{error}</div> : null}
          <Field label="Project name" required className="span-2"><Input value={form.name} onChange={e => set('name', e.target.value)} placeholder="Acme Checkout" autoFocus /></Field>
          <Field label="Description" className="span-2"><TextArea rows={2} value={form.description} onChange={e => set('description', e.target.value)} placeholder="What are you launching and for whom?" /></Field>
          <div className="field span-2" role="group" aria-labelledby="has-website-label">
            <span className="field-label" id="has-website-label">Does this project have a website?</span>
            <div className="seg" role="radiogroup" aria-labelledby="has-website-label">
              <button type="button" role="radio" aria-checked={form.hasWebsite} className={`seg-btn ${form.hasWebsite ? 'active' : ''}`} onClick={() => setHasWebsite(true)}>Yes</button>
              <button type="button" role="radio" aria-checked={!form.hasWebsite} className={`seg-btn ${!form.hasWebsite ? 'active' : ''}`} onClick={() => setHasWebsite(false)}>No</button>
            </div>
            <span className="field-hint">{form.hasWebsite ? 'The App URL is the default target for Ghost Users and Security.' : 'No App URL needed. Ghost Users stays off for this project until you add a website.'}</span>
          </div>
          {form.hasWebsite ? (
            <Field label="App URL" hint="Used by Ghost Users and Security as the default target."><Input value={form.appUrl} onChange={e => set('appUrl', e.target.value)} placeholder="https://staging.acme.com" /></Field>
          ) : null}
          <Field label="Environment" className={form.hasWebsite ? '' : 'span-2'}>
            <Select value={form.environment} onChange={e => set('environment', e.target.value)}>
              <option value="development">development</option><option value="test">test</option><option value="staging">staging</option><option value="production">production</option>
            </Select>
          </Field>
          <Field label="Where does the code live?" className="span-2" hint="Pick one source, or both if the project is mirrored between GitHub and a local checkout.">
            <Select value={form.source} onChange={e => setSource(e.target.value)}>
              <option value="github">GitHub repository</option>
              <option value="local">Local folder</option>
              <option value="both">Both GitHub and local</option>
            </Select>
          </Field>
          {form.source === 'github' || form.source === 'both' ? (
            <Field label="GitHub repository URL" required={form.source === 'github'} className={form.source === 'both' ? '' : 'span-2'} hint="Used for pull-request reviews and GitHub connections.">
              <Input value={form.repoUrl} onChange={e => set('repoUrl', e.target.value)} placeholder="https://github.com/acme/checkout" />
            </Field>
          ) : null}
          {form.source === 'local' || form.source === 'both' ? (
            <Field label="Local repository path" required={form.source === 'local'} className={form.source === 'both' ? '' : 'span-2'} hint="Used by local review and the drylaunch CLI.">
              <Input value={form.localRepoPath} onChange={e => set('localRepoPath', e.target.value)} placeholder="/home/me/code/acme" />
            </Field>
          ) : null}
          <Field label="Tech stack" className="span-2" hint="Pick suggestions or type your own and press Enter."><MultiSelect value={form.techStack} onChange={next => setForm(f => ({ ...f, techStack: next }))} options={STACK_SUGGESTIONS} placeholder="Add technologies…" searchPlaceholder="Search or add a technology…" /></Field>
          <Field label="Deployment info" className="span-2"><Input value={form.deploymentInfo} onChange={e => set('deploymentInfo', e.target.value)} placeholder="Fly.io · Docker · Vercel" /></Field>
          <Field label="Target audience" className="span-2"><TextArea rows={2} value={form.targetAudience} onChange={e => set('targetAudience', e.target.value)} placeholder="Independent coffee shops in the US with 1–5 locations" /></Field>
          <Field label="Product documentation / notes" className="span-2" hint="Supports Community interviews and review context."><TextArea rows={4} value={form.documentation} onChange={e => set('documentation', e.target.value)} placeholder="Paste docs, pricing, launch notes…" /></Field>
          <button type="submit" style={{ display: 'none' }} />
        </form>
      </Modal>
    </>
  );
}
