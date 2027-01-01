import React, { useEffect, useState } from 'react';
import { AlertTriangle, Bot, Check, KeyRound, Plug } from '../components/icons';
import { useApp } from '../state';
import { PageHeader, ProjectGate } from '../components/Layout';
import { Badge, Button, Card, CopyButton, InfoBanner, Spinner, Tabs } from '../components/ui';
import { Markdown } from '../components/Markdown';
import { api } from '../lib/api';
import { GithubTab } from './ReviewPage';

const TOOLS = [
  { name: 'list_projects', desc: 'List DryLaunch projects with ids and counts.', scope: 'read' },
  { name: 'list_findings', desc: 'Query the shared findings ledger by project, module, severity, status or confidence.', scope: 'read' },
  { name: 'get_report', desc: 'Fetch a module or unified report as Markdown plus structured content.', scope: 'read' },
  { name: 'ghost_list_personas', desc: 'List preset and custom browser-testing personas.', scope: 'read' },
  { name: 'ghost_list_tests', desc: 'List Ghost Users browser test runs and their outcomes.', scope: 'read' },
  { name: 'ghost_request_test', desc: 'Queue a Ghost Users browser run (Chrome relay or Playwright) against a URL with an objective.', scope: 'run' },
  { name: 'ghost_get_test', desc: 'Get a Ghost Users run with evidence and findings.', scope: 'read' },
  { name: 'review_local_diff', desc: 'Queue a deterministic + optional AI review of a unified diff.', scope: 'run' },
  { name: 'simulate_community', desc: 'Run a lightweight community scenario simulation (10–1,000 simulated people).', scope: 'run' },
];

interface McpInfo {
  transport: string;
  endpoint: string;
  origin: string;
  mcpUrl: string;
  localUrl: string;
  requestOrigin: string;
  lanAddress: string | null;
  lanOrigin: string | null;
  port: number;
  boundHost: string;
  boundLoopback: boolean;
  override: boolean;
  secure: boolean;
  toolCount: number;
  tools: { name: string; description: string }[];
}

type McpAuthMode = 'oauth' | 'token';

function McpPanel() {
  const [info, setInfo] = useState<McpInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [doc, setDoc] = useState<string | null>(null);
  const [docError, setDocError] = useState<string | null>(null);
  const [mode, setMode] = useState<McpAuthMode>('oauth');
  const [token, setToken] = useState<string | null>(null);
  const [issuing, setIssuing] = useState(false);
  const [issueError, setIssueError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    let live = true;
    api<McpInfo>('/api/mcp/info')
      .then(d => { if (live) { setInfo(d); setInfoError(null); } })
      .catch(e => { if (live) setInfoError(e?.message ?? 'Could not load MCP connection details'); });
    fetch('/mcp', { headers: { accept: 'text/markdown' } })
      .then(r => r.text().then(t => { if (live) { if (r.ok) setDoc(t); else setDocError(`Server returned ${r.status}`); } }))
      .catch(e => { if (live) setDocError(e?.message ?? 'Could not load MCP documentation'); });
    return () => { live = false; };
  }, []);

  const mcpUrl = info?.mcpUrl ?? `${typeof location !== 'undefined' ? location.origin : 'http://localhost:8787'}/mcp`;
  const localUrl = info?.localUrl ?? 'http://localhost:8787/mcp';
  const shownToken = token ?? 'dl_YOUR_API_TOKEN';

  const createToken = async () => {
    setIssuing(true); setIssueError(null);
    try {
      const res = await api<{ token: string }>('/api/auth/tokens', { body: { name: 'MCP client' } });
      setToken(res.token);
      setTestResult(null);
    } catch (e: any) { setIssueError(e?.message ?? 'Could not create a token'); }
    finally { setIssuing(false); }
  };

  const testConnection = async () => {
    setTesting(true); setTestResult(null);
    try {
      const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
      if (mode === 'token') {
        if (!token) { setTestResult({ ok: false, message: 'Create a bearer token in step 2 first, then test again.' }); return; }
        headers.authorization = `Bearer ${token}`;
      }
      const res = await fetch('/mcp', { method: 'POST', headers, credentials: 'same-origin', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
      const text = await res.text();
      let data: any = null;
      try { data = JSON.parse(text); } catch { /* not JSON */ }
      if (res.status === 401) {
        setTestResult({ ok: false, message: 'Server returned 401 Unauthorized. For OAuth, make sure you are signed in; for bearer mode, create a fresh token.' });
      } else if (!res.ok || !Array.isArray(data?.result?.tools)) {
        setTestResult({ ok: false, message: data?.error?.message ?? `Server returned ${res.status}.` });
      } else {
        const names = data.result.tools.map((t: any) => t.name);
        setTestResult({ ok: true, message: `Connected. tools/list returned ${names.length} tools: ${names.join(', ')}.` });
      }
    } catch (e: any) {
      setTestResult({ ok: false, message: e?.message ?? 'Could not reach the MCP endpoint.' });
    } finally { setTesting(false); }
  };

  const oauthConfig = JSON.stringify({
    mcpServers: {
      drylaunch: { type: 'http', url: mcpUrl },
    },
  }, null, 2);

  const apiKeyConfig = JSON.stringify({
    mcpServers: {
      drylaunch: {
        type: 'http',
        url: mcpUrl,
        headers: { Authorization: `Bearer ${shownToken}` },
      },
    },
  }, null, 2);

  const oauthCli = `claude mcp add --transport http drylaunch ${mcpUrl}`;
  const tokenCli = `claude mcp add --transport http drylaunch ${mcpUrl} --header "Authorization: Bearer ${shownToken}"`;

  const curlExample = `curl -s ${mcpUrl} \\
  -H "Authorization: Bearer ${shownToken}" \\
  -H "content-type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`;

  return (
    <>
      <InfoBanner tone="info"><Bot size={15} /><div className="banner-text">DryLaunch is one streamable HTTP MCP server. Copy the URL, pick browser sign-in (OAuth) or a bearer token, and you are done. No stdio bridge or extra transport setup is needed.</div></InfoBanner>
      {infoError ? <div className="banner banner-error" role="alert"><AlertTriangle size={15} /><div className="banner-text">{infoError}</div></div> : null}

      <Card
        title="1. Copy the MCP URL"
        subtitle="Use this address in your MCP client. It uses this machine's network IP, so it works from desktop apps, containers and other devices on the same network."
        actions={<Badge tone={info?.secure ? 'ok' : info?.override ? 'info' : info?.lanAddress ? 'muted' : 'muted'}>{info?.secure ? 'Public HTTPS URL' : info?.override ? 'Configured URL' : info?.lanAddress ? 'Network URL' : 'Local URL'}</Badge>}
      >
        {info && !info.secure ? (
          <div className="banner banner-warn endpoint-warn" role="note">
            <AlertTriangle size={15} />
            <div className="banner-text"><strong>ChatGPT and other hosted clients need a public HTTPS URL.</strong> They connect from the internet, so an <code>http://</code> LAN address is rejected. Expose this port through an HTTPS tunnel or reverse proxy (for example <code>cloudflared tunnel --url http://localhost:${info.port}</code>), start DryLaunch with <code>DRYLAUNCH_PUBLIC_URL=https://your-public-address</code>, then use <code>https://your-public-address/mcp</code> in ChatGPT with OAuth. Local clients can keep using the address above.</div>
          </div>
        ) : null}
        {info?.secure ? (
          <p className="small muted note-line" style={{ marginTop: 0, marginBottom: 12 }}>Public HTTPS address. Hosted clients such as ChatGPT can reach this URL directly. Keep <code>DRYLAUNCH_PUBLIC_URL</code> set to this address so OAuth discovery matches it.</p>
        ) : null}
        <div className="endpoint-box">
          <code>{mcpUrl}</code>
          <CopyButton text={mcpUrl} label="Copy URL" />
        </div>
        {info?.boundLoopback ? (
          <p className="small muted note-line">The server is currently listening only on <code>{info.boundHost}</code>, so other devices cannot reach the network address. Set <code>HOST=0.0.0.0</code> and restart to allow remote connections.</p>
        ) : null}
        {info && !info.override && info.mcpUrl !== localUrl ? (
          <p className="small muted note-line">Local-only alternative: <code>{localUrl}</code> (works only in a browser on this machine).</p>
        ) : null}
        {info?.override ? (
          <p className="small muted note-line">Set by <code>DRYLAUNCH_PUBLIC_URL</code>. Unset it to advertise this machine's detected IP automatically.</p>
        ) : null}
        {info && !info.override && !info.lanAddress ? (
          <p className="small muted note-line">No non-loopback IPv4 address was detected. Set <code>DRYLAUNCH_PUBLIC_URL</code> if clients should reach DryLaunch through another hostname or IP.</p>
        ) : null}
      </Card>

      <Card title="2. Choose authentication" subtitle="Both options work with the same URL. Use OAuth when your client supports it; use a bearer token when the client only lets you set request headers.">
        <Tabs
          active={mode}
          onChange={id => { setMode(id as McpAuthMode); setTestResult(null); }}
          tabs={[{ id: 'oauth', label: 'Browser sign-in (OAuth)' }, { id: 'token', label: 'Bearer token' }]}
        />
        {mode === 'oauth' ? (
          <div className="stack">
            <p className="small muted">Add the URL and continue. Your client discovers DryLaunch, opens a browser page to sign in and approve, and receives its own token automatically. Nothing to paste.</p>
            <div className="code-block"><div className="code-block-head"><span className="mini-label">MCP client config (JSON)</span><CopyButton text={oauthConfig} /></div><pre>{oauthConfig}</pre></div>
            <div className="code-block"><div className="code-block-head"><span className="mini-label">Claude Code CLI</span><CopyButton text={oauthCli} /></div><pre>{oauthCli}</pre></div>
            <p className="small muted">Approved connections appear under Settings → API tokens as <code>MCP via client name</code>. Revoking one disconnects that client.</p>
          </div>
        ) : (
          <div className="stack">
            <p className="small muted">Create a token, then send it as <code>Authorization: Bearer …</code> with the MCP URL. The value is shown once, so copy it before leaving this page.</p>
            {token ? (
              <>
                <div className="secret-box"><code>{token}</code><CopyButton text={token} /></div>
                <div className="row-actions"><Badge tone="ok">Token ready</Badge><Button size="sm" variant="ghost" onClick={createToken} loading={issuing}>Create another</Button></div>
              </>
            ) : (
              <div className="row-actions"><Button variant="primary" size="sm" onClick={createToken} loading={issuing}><KeyRound size={14} /> Create bearer token</Button><span className="small muted">Named “MCP client”; manage or revoke it in Settings → API tokens.</span></div>
            )}
            {issueError ? <div className="banner banner-error" role="alert"><AlertTriangle size={15} /><div className="banner-text">{issueError}</div></div> : null}
            <div className="code-block"><div className="code-block-head"><span className="mini-label">MCP client config (JSON)</span><CopyButton text={apiKeyConfig} /></div><pre>{apiKeyConfig}</pre></div>
            <div className="code-block"><div className="code-block-head"><span className="mini-label">Claude Code CLI</span><CopyButton text={tokenCli} /></div><pre>{tokenCli}</pre></div>
            <div className="code-block"><div className="code-block-head"><span className="mini-label">List tools with curl</span><CopyButton text={curlExample} /></div><pre>{curlExample}</pre></div>
          </div>
        )}
      </Card>

      <Card title="3. Test the connection" subtitle="Calls tools/list through the same endpoint your client will use.">
        <div className="row-actions">
          <Button variant="primary" onClick={testConnection} loading={testing}><Plug size={14} /> Test tools/list</Button>
          {testResult ? <Badge tone={testResult.ok ? 'ok' : 'bad'}>{testResult.ok ? 'Connection works' : 'Connection failed'}</Badge> : null}
        </div>
        {testResult ? (
          <div className={`banner ${testResult.ok ? 'banner-ok' : 'banner-error'} note-line`} role={testResult.ok ? 'status' : 'alert'}>
            {testResult.ok ? <Check size={15} /> : <AlertTriangle size={15} />}
            <div className="banner-text">{testResult.message}</div>
          </div>
        ) : null}
        <p className="small muted note-line">OAuth mode uses your signed-in dashboard session, the same account the browser approval grants. Bearer mode uses the token created above.</p>
      </Card>

      <Card title={`Tools (${TOOLS.length})`} subtitle="Read-only tools are safe to expose broadly; run tools queue real work on the shared job queue." pad={false}>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Tool</th><th>Description</th><th>Kind</th></tr></thead>
            <tbody>
              {TOOLS.map(t => (
                <tr key={t.name}>
                  <td className="mono small strong">{t.name}</td>
                  <td className="small">{t.desc}</td>
                  <td>{t.scope === 'run' ? <Badge tone="warn">queues work</Badge> : <Badge tone="muted">read</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Protocol notes">
        <ul className="info-list">
          <li><strong>Transport</strong>: streamable HTTP, JSON-RPC 2.0 over <code>POST /mcp</code> (a trailing slash, <code>/mcp/</code>, works too). Sessions are stateless; responses are plain JSON; batch arrays are supported.</li>
          <li><strong>Auth</strong>: OAuth 2.1 with PKCE (dynamic client registration, browser sign-in and consent) or <code>Authorization: Bearer dl_…</code>. Unauthenticated requests get HTTP 401 with a <code>WWW-Authenticate</code> header pointing at the OAuth metadata.</li>
          <li><strong>OAuth endpoints</strong>: <code>/.well-known/oauth-protected-resource/mcp</code>, <code>/.well-known/oauth-authorization-server</code>, <code>/oauth/register</code>, <code>/oauth/authorize</code>, <code>/oauth/token</code>, <code>/oauth/revoke</code>.</li>
          <li><strong>Issued tokens</strong>: browser-approved connections appear under Settings → API tokens as <code>MCP via client name</code>. Revoking one disconnects that client.</li>
          <li><strong>Methods</strong>: <code>initialize</code>, <code>notifications/initialized</code> (202), <code>ping</code>, <code>tools/list</code>, <code>tools/call</code>, <code>resources/list</code>, <code>prompts/list</code>.</li>
          <li><strong>Errors</strong>: unknown methods return <code>-32601</code>; invalid params return <code>-32602</code>; tool failures return an <code>isError: true</code> result with a readable message rather than crashing.</li>
          <li><strong>GET /mcp</strong> returns Markdown documentation to browsers and curl. With <code>Accept: text/event-stream</code> it returns 405, since no SSE stream is offered.</li>
          <li><strong>Audit</strong>: tool calls that change state (starting tests, reviews, simulations) are recorded in the audit log under your user.</li>
        </ul>
      </Card>

      <Card title="Server documentation" subtitle="Fetched live from GET /mcp." actions={<Badge tone={doc ? 'ok' : docError ? 'bad' : 'muted'}>{doc ? 'Live' : docError ? 'Unavailable' : 'Loading…'}</Badge>}>
        {doc ? <div className="md-scroll md-scroll-sm"><Markdown text={doc} /></div> : docError ? <div className="small muted">{docError}</div> : <Spinner label="Loading MCP docs…" />}
      </Card>
    </>
  );
}

export function IntegrationsPage() {
  const { projectId } = useApp();
  const [tab, setTab] = useState<'github' | 'mcp'>('github');
  return (
    <>
      <PageHeader eyebrow="Configure" title="Integrations" sub="Connect GitHub for pull-request reviews and webhooks, and connect AI agents to DryLaunch through the built-in MCP server." />
      <Tabs active={tab} onChange={id => setTab(id as any)} tabs={[{ id: 'github', label: 'GitHub', }, { id: 'mcp', label: 'MCP server', count: TOOLS.length }]} />
      {tab === 'github' ? (
        <ProjectGate needs="Create or select a project to connect a GitHub repository.">
          {() => (
            <GithubTab projectId={projectId} />
          )}
        </ProjectGate>
      ) : <McpPanel />}
    </>
  );
}

