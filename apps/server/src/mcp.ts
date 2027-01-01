import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from './config.ts';
import { listFindings } from './findings.ts';
import { createGhostRun, ghostRunDTO, listGhostRuns } from './engines/ghost/index.ts';
import { listPersonas } from './engines/ghost/personas.ts';
import { createReviewRun } from './engines/review/index.ts';
import { createSimulation, getSimulationReport, listSimulations } from './engines/community/index.ts';
import type { AuthUser } from './auth.ts';
import { isLoopbackHost, publicBaseUrl, requestHost } from './oauth.ts';
import { preferredLanAddress } from './network.ts';

interface ToolDef {
  name: string; description: string; inputSchema: Record<string, unknown>;
  handler: (args: any, user: AuthUser) => Promise<unknown> | unknown;
}

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (description: string) => ({ type: 'string', description });
const strArr = (description: string) => ({ type: 'array', items: { type: 'string' }, description });

const TOOLS: ToolDef[] = [
  {
    name: 'ghost_list_personas',
    description: 'List reusable tester personas (presets + custom) available to Ghost Users browser tests.',
    inputSchema: obj({ projectId: str('Optional project id to include project-specific personas.') }),
    handler: ({ projectId }) => ({ personas: listPersonas(projectId) }),
  },
  {
    name: 'ghost_request_test',
    description: 'Queue a real browser test for a Ghost User persona. Uses the connected DryLaunch Relay Chrome extension when browserMode is "extension" or when a relay is online and browserMode is "auto"; otherwise falls back to server-side Playwright.',
    inputSchema: obj({
      projectId: str('Project id.'), objective: str('What the tester should try to accomplish, in plain language.'),
      startUrl: str('Authorized http(s) start URL.'), allowedDomains: strArr('Extra allowed domains beyond the start URL host.'),
      personaId: str('Persona id; defaults to a preset persona.'), mode: str('auto | ai | heuristic (AI requires a routed browser_agent model).'),
      browserMode: str('auto | extension | playwright. "extension" requires a paired and online DryLaunch Relay Chrome extension.'),
      relaySessionId: str('Specific relay session id to use.'), maxSteps: { type: 'integer', minimum: 1, maximum: 40 },
      boundaries: str('Optional safety boundaries for the tester.'),
    }, ['projectId', 'objective', 'startUrl']),
    handler: (args, user) => {
      const { run, job } = createGhostRun({ ...args, userId: user.id });
      return { runId: run.id, jobId: job.id, status: run.status, browserMode: run.browserMode, browserBackend: run.browserBackend, relaySessionId: run.relaySessionId, note: 'The test runs asynchronously in a real browser. Poll ghost_get_test for checkpoints, evidence and findings.' };
    },
  },
  {
    name: 'ghost_get_test',
    description: 'Get a Ghost Users browser test with status, summary, checkpoints, findings and evidence references.',
    inputSchema: obj({ runId: str('Ghost run id returned by ghost_request_test or ghost_list_tests.') }, ['runId']),
    handler: async ({ runId }) => {
      const { get } = await import('./db.ts');
      const row = get<any>('SELECT * FROM ghost_runs WHERE id=?', runId);
      if (!row) throw new Error(`Ghost run ${runId} not found`);
      const job = row.job_id ? get<any>('SELECT id,status,progress,message,error FROM jobs WHERE id=?', row.job_id) : null;
      const evidence = row.job_id ? (await import('./db.ts')).all<any>('SELECT id,kind,label,mime_type,size_bytes,created_at FROM evidence WHERE job_id=? ORDER BY created_at ASC', row.job_id) : [];
      return { run: ghostRunDTO(row, true), job, evidence: evidence.map(e => ({ id: e.id, kind: e.kind, label: e.label, mimeType: e.mime_type, sizeBytes: e.size_bytes, createdAt: e.created_at, contentUrl: `/api/evidence/${e.id}/content` })) };
    },
  },
  {
    name: 'ghost_list_tests',
    description: 'List Ghost Users browser tests, newest first.',
    inputSchema: obj({ projectId: str('Optional project id filter.') }),
    handler: ({ projectId }) => ({ runs: listGhostRuns(projectId) }),
  },
  {
    name: 'list_projects',
    description: 'List DryLaunch projects.',
    inputSchema: obj({}),
    handler: async () => {
      const { all } = await import('./db.ts');
      return { projects: all<any>('SELECT id, name, description, app_url, repo_url, environment, created_at FROM projects ORDER BY created_at DESC').map(p => ({ id: p.id, name: p.name, description: p.description, appUrl: p.app_url, repoUrl: p.repo_url, environment: p.environment, createdAt: p.created_at })) };
    },
  },
  {
    name: 'list_findings',
    description: 'List findings from Review, Ghost Users, Security and Community, filtered by project/module/severity/status.',
    inputSchema: obj({ projectId: str('Project id.'), module: str('review | ghost | security | community | platform'), severity: str('critical | high | medium | low | info'), status: str('open | in_progress | fixed | rejected | needs_verification') }),
    handler: (args) => ({ findings: listFindings(args) }),
  },
  {
    name: 'review_local_diff',
    description: 'Run a deterministic + optional-AI code review on a local unified diff or file list. Returns a queued review run; poll GET /api/review/runs/:id for findings.',
    inputSchema: obj({
      projectId: str('Project id.'), diff: str('Unified diff text (git diff output).'),
      files: { type: 'array', items: obj({ path: str('File path'), content: str('Full file content') }, ['path', 'content']), description: 'Or full files to review.' },
      question: str('Optional question (used by the ask command).'), command: str('review | describe | improve | ask'),
    }, ['projectId']),
    handler: (args) => {
      const q = z.object({ projectId: z.string(), diff: z.string().optional(), files: z.array(z.object({ path: z.string(), content: z.string() })).optional(), question: z.string().optional(), command: z.enum(['review', 'describe', 'improve', 'ask']).optional() }).parse(args);
      if (!q.diff && !(q.files ?? []).length) throw new Error('Provide diff or files.');
      const command = q.command ?? (q.question ? 'ask' : 'review');
      const { run, job } = createReviewRun({ projectId: q.projectId, command, question: q.question, source: { kind: 'local', diff: q.diff, files: q.files } });
      return { runId: run.id, jobId: job.id, command, claim: 'Poll GET /api/review/runs/:id for status, summary and findings.' };
    },
  },
  {
    name: 'simulate_community',
    description: 'Start a Community launch simulation (10–1,000 simulated people, max 5 controllers, 30-minute hard cap). Requires a completed 12-question discovery interview for product_launch or a scenarioBrief for scenario mode.',
    inputSchema: obj({
      projectId: str('Project id.'), interviewId: str('Completed interview id (product_launch mode).'), mode: str('product_launch | scenario'),
      scenarioBrief: str('Scenario description (scenario mode).'), populationSize: { type: 'integer', minimum: 10, maximum: 1000 },
      seed: str('Seed for deterministic replay.'), title: str('Optional run title.'), productName: str('Optional product name.'),
      useGhostUsers: { type: 'boolean', description: 'Integrate an existing Ghost Users run or URL as real friction evidence.' },
      ghostRunId: str('Ghost run id to integrate.'), maxDurationMinutes: { type: 'number', minimum: 0.5, maximum: 30 },
    }, ['projectId']),
    handler: (args) => { const { simulation, job } = createSimulation(args); return { simulationId: simulation.id, jobId: job.id, status: simulation.status, seed: simulation.seed, populationSize: simulation.populationSize, controllers: simulation.controllers, note: 'The simulation reports live progress through GET /api/community/simulations/:id and writes its report at the end (30-minute hard cap).' }; },
  },
  {
    name: 'get_report',
    description: 'Fetch a DryLaunch report. Provide reportId for any stored report, or simulationId for a Community simulation report, or projectId for a unified cross-module report summary.',
    inputSchema: obj({ reportId: str('Report id.'), simulationId: str('Community simulation id.'), projectId: str('Project id (lists recent reports).') }),
    handler: async (args) => {
      const { all, get } = await import('./db.ts');
      if (args.simulationId) return getSimulationReport(args.simulationId);
      if (args.reportId) {
        const r = get<any>('SELECT * FROM reports WHERE id=?', args.reportId);
        if (!r) throw new Error(`Report ${args.reportId} not found`);
        return { id: r.id, projectId: r.project_id, module: r.module, title: r.title, type: r.type, summary: r.summary, markdown: r.markdown, content: JSON.parse(r.content_json || '{}'), createdAt: r.created_at };
      }
      if (args.projectId) {
        const reports = all<any>('SELECT id, module, title, type, summary, created_at FROM reports WHERE project_id=? ORDER BY created_at DESC LIMIT 30', args.projectId);
        return { reports: reports.map(r => ({ id: r.id, module: r.module, title: r.title, type: r.type, summary: r.summary, createdAt: r.created_at })), hint: 'Call get_report with reportId to read the full markdown/content. Create a unified report with POST /api/reports/unified.' };
      }
      return { simulations: listSimulations({ limit: 20 }).map(s => ({ id: s.id, projectId: s.projectId, title: s.title, status: s.status, reportAvailable: s.reportAvailable, reportId: s.reportId })) };
    },
  },
];

function toolList() {
  return TOOLS.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));
}

/**
 * Connection details for MCP clients. Prefers DRYLAUNCH_PUBLIC_URL, then the address the request
 * used, and swaps localhost for this machine's LAN IP so the displayed URL works from other
 * devices, containers and MCP clients instead of only the browser's own machine.
 */
function mcpConnection(request: FastifyRequest) {
  const requestOrigin = publicBaseUrl(request);
  const override = Boolean(process.env.DRYLAUNCH_PUBLIC_URL?.trim());
  const host = requestHost(request);
  const hostPort = Number(host.match(/:(\d+)$/)?.[1]);
  const port = Number.isInteger(hostPort) && hostPort > 0 ? hostPort : config.port;
  const lanAddress = preferredLanAddress();
  const lanOrigin = lanAddress ? `http://${lanAddress}:${port}` : null;
  let origin = requestOrigin;
  if (!override && isLoopbackHost(host) && lanOrigin) origin = lanOrigin;
  const boundLoopback = config.host === '127.0.0.1' || config.host === 'localhost' || config.host === '::1';
  return {
    transport: 'streamable-http' as const,
    endpoint: '/mcp',
    origin,
    mcpUrl: `${origin}/mcp`,
    localUrl: `http://localhost:${port}/mcp`,
    requestOrigin,
    lanAddress,
    lanOrigin,
    port,
    boundHost: config.host,
    boundLoopback,
    override,
    secure: origin.startsWith('https://'),
  };
}

async function handleRpc(msg: any, user: AuthUser): Promise<any | null> {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' } };
  const { id, method, params } = msg;
  const isNotification = id === undefined;
  if (method === 'initialize') {
    return { jsonrpc: '2.0', id, result: { protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2025-03-26', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'drylaunch', version: '0.1.0' }, instructions: 'DryLaunch MCP exposes Ghost Users browser testing (including the zero-download Chrome extension relay), findings, local diff review, Community simulations and reports. All actions run under the authenticated user and project authorization rules.' } };
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled' || method.startsWith('notifications/')) return null;
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: toolList() } };
  if (method === 'tools/call') {
    const name = String(params?.name ?? '');
    const tool = TOOLS.find(t => t.name === name);
    if (!tool) return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: `Unknown tool "${name}". Available tools: ${TOOLS.map(t => t.name).join(', ')}` }], isError: true } };
    try {
      const out = await tool.handler(params?.arguments ?? {}, user);
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out, isError: false } };
    } catch (e: any) {
      const message = String(e?.message ?? e).slice(0, 1200);
      const details = e?.issues ? ` ${JSON.stringify(e.issues).slice(0, 600)}` : '';
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: `Tool "${name}" failed: ${message}${details}` }], isError: true } };
    }
  }
  if (method === 'resources/list') return { jsonrpc: '2.0', id, result: { resources: [] } };
  if (method === 'prompts/list') return { jsonrpc: '2.0', id, result: { prompts: [] } };
  return { jsonrpc: '2.0', id: id ?? null, error: { code: -32601, message: `Method not found: ${method}` } };
  void isNotification;
}

export function registerMcpRoutes(app: FastifyInstance): void {
  // Authenticated: connection details for the Integrations page (LAN URL, tool list, hints).
  app.get('/api/mcp/info', async (request) => {
    const info = mcpConnection(request);
    return {
      ...info,
      auth: { oauth: true, bearer: true },
      toolCount: TOOLS.length,
      tools: TOOLS.map(t => ({ name: t.name, description: t.description })),
    };
  });

  const mcpGet = async (request: FastifyRequest, reply: FastifyReply) => {
    const accept = String(request.headers.accept ?? '');
    // Streamable HTTP clients probe GET with Accept: text/event-stream for server-initiated SSE.
    // This server is stateless and POST-only, so answer 405 as the MCP transport spec allows.
    if (accept.includes('text/event-stream') || request.headers['mcp-protocol-version']) {
      return reply.code(405).header('allow', 'POST, OPTIONS').send({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'This server does not offer an SSE stream. Send JSON-RPC requests with POST /mcp.' } });
    }
    const base = mcpConnection(request).origin;
    const tools = TOOLS.map(t => `- **\`${t.name}\`** — ${t.description}`).join('\n');
    reply.header('content-type', 'text/markdown; charset=utf-8');
    return [
      '# DryLaunch MCP server', '',
      `Endpoint: POST ${base}/mcp (streamable HTTP, JSON-RPC 2.0, stateless JSON responses).`, '',
      '## Authentication', '',
      'OAuth 2.1: add the MCP URL in your client and continue. The client discovers the endpoints below, registers itself, and opens a DryLaunch sign-in and consent page in your browser. It receives an access token it sends as `Authorization: Bearer ...`.', '',
      `- Protected resource metadata: \`${base}/.well-known/oauth-protected-resource/mcp\``,
      `- Authorization server metadata: \`${base}/.well-known/oauth-authorization-server\``,
      `- Authorization: \`${base}/oauth/authorize\` (PKCE S256 required)`,
      `- Token: \`${base}/oauth/token\` (authorization_code and refresh_token)`,
      `- Dynamic client registration: \`${base}/oauth/register\``,
      `- Revocation: \`${base}/oauth/revoke\``, '',
      'API key: create a token under Settings → API tokens and send `Authorization: Bearer dl_...`. Session cookies also work. Unauthenticated requests receive HTTP 401 with a `WWW-Authenticate` header pointing at the resource metadata.', '',
      'Compatible MCP methods: `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`, `resources/list`, `prompts/list`.', '',
      '## Tools', '', tools, '',
      '## Example', '', '```bash',
      `curl -s ${base}/mcp -H "Authorization: Bearer dl_..." -H "content-type: application/json" -H "accept: application/json, text/event-stream" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
      '```', '',
      `Server: DryLaunch ${'0.1.0'} · data directory: \`${config.dataDir}\``, '',
    ].join('\n');
  };

  const mcpDelete = async (_request: FastifyRequest, reply: FastifyReply) => reply.code(405).header('allow', 'POST, OPTIONS').send({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Sessions are stateless; no session to terminate.' } });

  const mcpPost = async (request: FastifyRequest, reply: FastifyReply) => {
    const body: any = request.body;
    const user = request.user;
    if (!user) {
      const base = publicBaseUrl(request);
      const hadCredentials = Boolean(request.headers.authorization || request.cookies?.dl_session);
      reply.header('www-authenticate', `Bearer realm="drylaunch", resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="${'mcp:tools'}"${hadCredentials ? ', error="invalid_token"' : ''}`);
      return reply.code(401).send({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized: authorize this MCP client in the browser, provide Authorization: Bearer dl_... or sign in.' } });
    }
    if (Array.isArray(body)) {
      const responses: any[] = [];
      for (const msg of body) { const r = await handleRpc(msg, user); if (r) responses.push(r); }
      if (!responses.length) return reply.code(202).send();
      return responses;
    }
    if (!body || typeof body !== 'object') return reply.code(400).send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: expected a JSON-RPC object' } });
    const response = await handleRpc(body, user);
    if (!response) return reply.code(202).send();
    return response;
  };

  // Accept both /mcp and /mcp/ so clients that append a trailing slash connect the same way.
  for (const path of ['/mcp', '/mcp/']) {
    app.get(path, mcpGet);
    app.post(path, mcpPost);
    app.delete(path, mcpDelete);
  }
}
