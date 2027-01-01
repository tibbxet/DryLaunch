import React, { useEffect, useState } from 'react';
import { AlertTriangle, Bot, Check, Server, Terminal } from '../components/icons';
import { useApp } from '../state';
import { PageHeader, ProjectGate } from '../components/Layout';
import { Badge, Card, CopyButton, InfoBanner, Spinner, Tabs } from '../components/ui';
import { Markdown } from '../components/Markdown';
import { GithubTab } from './ReviewPage';

const COMMANDS = [
  { cmd: 'drylaunch up --open', desc: 'Start the DryLaunch server + website, print clickable local/network URLs, and open the dashboard. Keep it running.', kind: 'runtime' },
  { cmd: 'drylaunch login', desc: 'Sign in and save an API token to ~/.config/drylaunch/config.json (or store an existing token).', kind: 'auth' },
  { cmd: 'drylaunch projects create / use', desc: 'Create a project and select the current project for later commands.', kind: 'context' },
  { cmd: 'drylaunch review / describe / improve / ask', desc: 'Review a local diff, files or GitHub PR; deterministic checks always run, AI when configured.', kind: 'run' },
  { cmd: 'drylaunch ghost run', desc: 'Run a browser test as a persona through the Chrome relay extension or Playwright, with screenshots and evidence.', kind: 'run' },
  { cmd: 'drylaunch security scan', desc: 'Run an authorized, scoped security assessment. Risky checks pause for human approval (exit code 2).', kind: 'run' },
  { cmd: 'drylaunch community simulate', desc: 'Simulate 10–1,000 synthetic people and produce a launch feedback report.', kind: 'run' },
  { cmd: 'drylaunch findings / reports / report', desc: 'Read the shared findings ledger, unified reports and module reports.', kind: 'read' },
  { cmd: 'drylaunch skill', desc: 'Print the agent skill file (skill.md) that teaches an AI agent how to drive DryLaunch.', kind: 'read' },
];

function AgentsPanel() {
  const [doc, setDoc] = useState<string | null>(null);
  const [docError, setDocError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch('/skill.md', { headers: { accept: 'text/markdown' } })
      .then(r => r.text().then(t => { if (live) { if (r.ok) setDoc(t); else setDocError(`Server returned ${r.status}`); } }))
      .catch(e => { if (live) setDocError(e?.message ?? 'Could not load skill.md'); });
    return () => { live = false; };
  }, []);

  const origin = typeof location !== 'undefined' ? location.origin : 'http://localhost:8787';
  const skillUrl = `${origin}/skill.md`;
  const localUrl = origin.includes('localhost') || origin.includes('127.0.0.1') ? origin : 'http://localhost:8787';

  const upExample = `# from the DryLaunch repo
npm run cli -- up --open
# or, once the CLI is on your PATH (npm link -w @drylaunch/cli)
drylaunch up --open`;
  const loginExample = `drylaunch login --server ${localUrl} --email you@example.com --password '…'`;
  const installExample = `mkdir -p .claude/skills/drylaunch
curl -fsSL ${skillUrl} -o .claude/skills/drylaunch/SKILL.md`;
  const agentPrompt = `Read ${skillUrl} (or run \`drylaunch skill\`) and use the DryLaunch CLI to test this project.`;

  return (
    <>
      <InfoBanner tone="info"><Bot size={15} /><div className="banner-text">AI agents drive DryLaunch through the <code>drylaunch</code> CLI, guided by <code>skill.md</code>. There is no MCP server to expose or tunnel. Start DryLaunch locally with the CLI, keep it running, and let the agent work through CLI commands while you use the website.</div></InfoBanner>

      <Card title="1. Start DryLaunch with the CLI" subtitle="This starts the API and serves the website on the same port. The dashboard is available while the CLI/server is running." actions={<Badge tone="ok">Local</Badge>}>
        <div className="stack">
          <p className="small muted">The command prints clickable local and network URLs (for example <code>http://localhost:8787</code> and <code>http://192.168.x.x:8787</code>). Click one to open the website, or pass <code>--open</code> to launch your browser automatically.</p>
          <div className="code-block"><div className="code-block-head"><span className="mini-label">Start the server + website</span><CopyButton text={upExample} /></div><pre>{upExample}</pre></div>
          <p className="small muted">Keep the terminal open. If the website has not been built yet, <code>drylaunch up</code> builds it on first run; stop the server with Ctrl+C.</p>
        </div>
      </Card>

      <Card title="2. Connect your AI agent" subtitle="Give the agent the skill file and a signed-in CLI. The agent runs drylaunch commands; you can watch results in the dashboard.">
        <div className="stack">
          <div className="endpoint-box">
            <code>{skillUrl}</code>
            <CopyButton text={skillUrl} label="Copy skill URL" />
          </div>
          <div className="code-block"><div className="code-block-head"><span className="mini-label">Sign the CLI in once</span><CopyButton text={loginExample} /></div><pre>{loginExample}</pre></div>
          <div className="code-block"><div className="code-block-head"><span className="mini-label">Install skill.md for Claude Code</span><CopyButton text={installExample} /></div><pre>{installExample}</pre></div>
          <div className="code-block"><div className="code-block-head"><span className="mini-label">Or point any agent at it</span><CopyButton text={agentPrompt} /></div><pre>{agentPrompt}</pre></div>
          <p className="small muted">Tokens are managed under <strong>Settings → API tokens</strong>. Treat them like passwords; the value is shown only once when created.</p>
        </div>
      </Card>

      <Card title={`CLI commands (${COMMANDS.length})`} subtitle="The same commands are documented in skill.md for the agent. Run tools queue real work on the shared job queue." pad={false}>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Command</th><th>Description</th><th>Kind</th></tr></thead>
            <tbody>
              {COMMANDS.map(c => (
                <tr key={c.cmd}>
                  <td className="mono small strong">{c.cmd}</td>
                  <td className="small">{c.desc}</td>
                  <td>{c.kind === 'run' ? <Badge tone="warn">queues work</Badge> : c.kind === 'runtime' || c.kind === 'auth' || c.kind === 'context' ? <Badge tone="info">{c.kind}</Badge> : <Badge tone="muted">read</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Agent skill (skill.md)" subtitle="Fetched live from GET /skill.md. AI agents read this to know how to use the CLI safely." actions={<Badge tone={doc ? 'ok' : docError ? 'bad' : 'muted'}>{doc ? 'Live' : docError ? 'Unavailable' : 'Loading…'}</Badge>}>
        {doc ? <div className="md-scroll md-scroll-sm"><Markdown text={doc} /></div> : docError ? <div className="small muted">{docError}</div> : <Spinner label="Loading skill.md…" />}
      </Card>
    </>
  );
}

export function IntegrationsPage() {
  const { projectId } = useApp();
  const [tab, setTab] = useState<'github' | 'agents'>('github');
  return (
    <>
      <PageHeader eyebrow="Configure" title="Integrations" sub="Connect GitHub for pull-request reviews and webhooks, and connect AI agents to DryLaunch through the drylaunch CLI and skill.md." />
      <Tabs active={tab} onChange={id => setTab(id as any)} tabs={[{ id: 'github', label: 'GitHub' }, { id: 'agents', label: 'AI agents (CLI)', count: COMMANDS.length }]} />
      {tab === 'github' ? (
        <ProjectGate needs="Create or select a project to connect a GitHub repository.">
          {() => (
            <GithubTab projectId={projectId} />
          )}
        </ProjectGate>
      ) : <AgentsPanel />}
    </>
  );
}