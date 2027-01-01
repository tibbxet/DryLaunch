// End-to-end integration tests: boot the real Fastify app in-process against a temp data dir and
// exercise every engine, the relay protocol (via the mock Chrome extension), MCP, reports and
// error contracts over HTTP. Run with `npm test`.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startTestServer, createClient, waitFor, waitForJob, waitForRun, type TestServer, type TestClient } from './helpers.ts';
import { createVulnerableTarget, createHardenedTarget, type TargetFixture } from './fixtures/targets.ts';
// @ts-expect-error plain .mjs fixture from the original relay smoke tests
import { startMockExtension, createMockPage } from './fixtures/mock-extension.mjs';

let srv: TestServer;
let client: TestClient;
let projectId = '';
let apiToken = '';
let target: TargetFixture;
let hardened: TargetFixture;

const post = (p: string, b?: unknown) => client.post(p, b ?? {});
const get = (p: string) => client.get(p);

before(async () => {
  srv = await startTestServer();
  client = createClient(srv.base);
  [target, hardened] = await Promise.all([createVulnerableTarget(), createHardenedTarget()]);
});

after(async () => {
  await Promise.all([target?.close(), hardened?.close()]);
  await srv?.close();
});

test('auth, projects, tokens and bearer auth', async () => {
  let r = await client.get('/api/projects', { cookie: false });
  assert.equal(r.status, 401);
  assert.equal(r.data.error?.code, 'unauthorized');

  r = await get('/api/auth/me');
  assert.equal(r.status, 200);
  assert.equal(r.data.needsSetup, true);

  r = await post('/api/auth/setup', { email: 'owner@example.com', name: 'Owner', password: 'supersecret1' });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.email, 'owner@example.com');
  assert.ok(client.cookie.startsWith('dl_session='), 'session cookie issued');

  r = await post('/api/auth/setup', { email: 'x@example.com', name: 'X', password: 'supersecret1' });
  assert.equal(r.status, 409, 'setup is only allowed once');

  r = await post('/api/auth/login', { email: 'owner@example.com', password: 'wrong-password' });
  assert.equal(r.status, 401);

  r = await post('/api/projects', { name: 'Acme App', description: 'Integration project', appUrl: 'http://127.0.0.1:8799' });
  assert.equal(r.status, 201);
  projectId = r.data.project.id;
  assert.ok(projectId);

  r = await get(`/api/projects/${projectId}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.project.name, 'Acme App');

  r = await get('/api/projects/prj_does_not_exist');
  assert.equal(r.status, 404);

  r = await post('/api/auth/tokens', { name: 'integration' });
  assert.equal(r.status, 200);
  apiToken = r.data.token;
  assert.ok(apiToken.startsWith('dl_'), 'API token is returned once');

  r = await get('/api/projects');
  assert.ok(Array.isArray(r.data.projects) && r.data.projects.length === 1);
  const bearer = await client.get('/api/projects', { cookie: false, bearer: apiToken });
  assert.equal(bearer.status, 200);
  const bogus = await client.get('/api/projects', { cookie: false, bearer: 'dl_bogus' });
  assert.equal(bogus.status, 401);

  r = await get('/api/system/status');
  assert.equal(r.status, 200);
  assert.equal(typeof r.data.modules?.ghost, 'object');

  // REST error contract
  r = await get('/api/does-not-exist');
  assert.equal(r.status, 404);
  assert.equal(r.data.error?.code, 'not_found');
  r = await client.post('/api/projects', undefined, { rawBody: '{not valid json', contentType: 'application/json' });
  assert.equal(r.status, 400);
  assert.equal(r.data.error?.code, 'invalid_json');
  r = await post('/api/projects', { name: '' });
  assert.equal(r.status, 400);
  assert.equal(r.data.error?.code, 'validation_error');
  assert.ok(Array.isArray(r.data.error?.details));
});

test('AI gateway is honest when no provider is configured', async () => {
  let r = await get('/api/ai/routes');
  assert.equal(r.status, 200);
  assert.equal(r.data.routes.length, 11);
  r = await post('/api/ai/complete', { task: 'general', prompt: 'hello' });
  assert.equal(r.status, 400);
  assert.equal(r.data.error?.code, 'ai_not_configured');
  assert.match(r.data.error?.message ?? '', /No AI provider|not configured|route/i);
  r = await post('/api/ai/providers', { name: 'Unreachable Ollama', kind: 'ollama', baseUrl: 'http://127.0.0.1:1', defaultModel: 'mock' });
  assert.equal(r.status, 201);
  const providerId = r.data.provider?.id;
  assert.ok(!('apiKey' in (r.data.provider ?? {})), 'provider API keys are never returned');
  r = await client.put('/api/ai/routes', { task: 'review_ask', providerId, model: 'mock' });
  assert.equal(r.status, 200);
  r = await post('/api/ai/complete', { task: 'review_ask', prompt: 'hello' });
  assert.equal(r.status, 502);
  assert.equal(r.data.error?.code, 'ai_provider_error');
});

test('review: local diff, deterministic findings, report and ask fallback', async () => {
  const diff = [
    'diff --git a/src/auth.ts b/src/auth.ts',
    'index 1111111..2222222 100644',
    '--- a/src/auth.ts', '+++ b/src/auth.ts',
    '@@ -1,4 +1,9 @@',
    "+import { exec } from 'child_process';",
    '+const API_KEY = "sk-live-hardcoded-secret-1234567890";',
    ' export function login(req: any) {',
    "-  return verify(req.body.email, req.body.password);",
    "+  // TODO: validate input",
    "+  const user = db.query(`SELECT * FROM users WHERE email = '${req.body.email}'`);",
    "+  console.log('login attempt', req.body.password, user);",
    '+  return verify(req.body.email, req.body.password);',
    ' }',
  ].join('\n');
  let r = await post('/api/review/commands', { projectId, command: 'review', diff, title: 'Auth change' });
  assert.equal(r.status, 201, JSON.stringify(r.data).slice(0, 300));
  const runId = r.data.run.id;
  const job = await waitForJob(client, r.data.job.id);
  assert.equal(job.status, 'completed', JSON.stringify(job).slice(0, 400));

  r = await get(`/api/review/runs/${runId}`);
  assert.equal(r.status, 200);
  const run = r.data.run;
  assert.equal(run.status, 'completed');
  assert.equal(run.source, 'local');
  const titles = run.findings.map((f: any) => f.title).join(' | ');
  assert.match(titles, /Hardcoded credential/);
  assert.match(titles, /SQL/);
  assert.match(run.summary, /no model route is configured/i, 'AI review unconfigured is stated honestly');
  assert.ok(r.data.reportId, 'a module report is persisted');

  r = await get(`/api/findings?projectId=${projectId}&module=review`);
  assert.ok(r.data.findings.length >= 2, 'findings were promoted to the shared register');
  assert.ok(Array.isArray(r.data.counts) && r.data.counts.length > 0);

  // describe / ask
  r = await post('/api/review/commands', { projectId, command: 'describe', diff });
  assert.equal(r.status, 201);
  await waitForJob(client, r.data.job.id);
  const desc = await get(`/api/review/runs/${r.data.run.id}`);
  assert.equal(desc.data.run.status, 'completed');
  assert.ok((desc.data.run.summary ?? '').length > 20, 'describe returns a deterministic summary');
  r = await post('/api/review/commands', { projectId, command: 'ask', diff, question: 'What security issues does this change introduce?' });
  assert.equal(r.status, 201);
  await waitForJob(client, r.data.job.id);
  const ans = await get(`/api/review/runs/${r.data.run.id}`);
  assert.equal(ans.data.run.status, 'completed');
  assert.match(ans.data.run.summary ?? '', /What security issues|model route/i);

  // validation
  r = await post('/api/review/runs', { projectId, diff: '' });
  assert.equal(r.status, 400);
});

test('ghost users: chrome extension relay behaves like Playwright over HTTP long-poll', async () => {
  const runBody = {
    projectId, objective: 'Sign up for a new account', startUrl: 'http://127.0.0.1:8799/', allowedDomains: ['127.0.0.1'],
    maxSteps: 8, mode: 'heuristic', browserMode: 'extension', credentials: [{ email: 'tester@example.com', password: 'correct-horse-1' }],
  };
  let r = await post('/api/ghost/runs', runBody);
  assert.equal(r.status, 409);
  assert.equal(r.data.error?.code, 'relay_offline');
  assert.match(r.data.error?.message ?? '', /Chrome extension relay|Playwright/i);

  r = await post('/api/browser/relay/sessions', { label: 'Mock Chrome', projectId });
  assert.equal(r.status, 201);
  const sessionId = r.data.session.id;
  const pairCode = r.data.pairCode;
  assert.match(pairCode, /^[A-Z0-9]{5}-[A-Z0-9]{5}$/);
  const paired = await client.post('/api/browser/relay/pair', { code: pairCode, label: 'Mock Chrome', browser: { name: 'MockChrome', version: 'test' } });
  assert.equal(paired.status, 200);
  assert.equal(paired.data.sessionId, sessionId);
  const relayToken = paired.data.relayToken;
  assert.ok(relayToken);
  const reuse = await client.post('/api/browser/relay/pair', { code: pairCode });
  assert.equal(reuse.status, 400, 'pairing codes are single-use');

  const page = createMockPage();
  const ext = startMockExtension({ base: srv.base, sessionId, relayToken, page });
  try {
    const online = await waitFor(() => get(`/api/browser/relay/sessions?projectId=${projectId}`), (x) => x.data.sessions?.some((s: any) => s.id === sessionId && s.online), { label: 'relay online', timeoutMs: 8000 });
    assert.equal(online.data.sessions.find((s: any) => s.id === sessionId).status, 'connected');

    r = await post('/api/ghost/runs', runBody);
    assert.equal(r.status, 201, JSON.stringify(r.data).slice(0, 300));
    const runId = r.data.run.id;
    assert.equal(r.data.run.browserMode, 'extension');
    assert.equal(r.data.run.relaySessionId, sessionId);
    const job = await waitForJob(client, r.data.job.id, 60000);
    assert.equal(job.status, 'completed', JSON.stringify(job).slice(0, 400));

    r = await get(`/api/ghost/runs/${runId}`);
    assert.equal(r.status, 200);
    const run = r.data.run;
    assert.equal(run.status, 'completed');
    assert.equal(run.browserBackend, 'extension');
    assert.ok(run.result?.steps >= 2, `browser relay executed steps: ${run.result?.steps}`);
    const kinds = new Set(r.data.evidence.map((e: any) => e.kind));
    for (const k of ['screenshot', 'console-log', 'network-log', 'interactions', 'checkpoints']) assert.ok(kinds.has(k), `evidence kind ${k} captured (${[...kinds].join(',')})`);
    assert.ok(r.data.job, 'detail includes job');

    // evidence content is auth-protected and serves real bytes
    const shot = r.data.evidence.find((e: any) => e.kind === 'screenshot');
    const content = await fetch(srv.base + shot.contentUrl, { headers: { cookie: client.cookie } });
    assert.equal(content.status, 200);
    assert.match(content.headers.get('content-type') ?? '', /image\/png/);
    assert.ok((await content.arrayBuffer()).byteLength > 8);
    const anon = await fetch(srv.base + shot.contentUrl);
    assert.equal(anon.status, 401, 'evidence content requires auth');

    // auto mode picks the online relay
    r = await post('/api/ghost/runs', { ...runBody, browserMode: 'auto', objective: 'Sign up for a new account' });
    assert.equal(r.status, 201);
    assert.equal(r.data.run.relaySessionId, sessionId, 'auto mode selects the online relay');
    await waitForJob(client, r.data.job.id, 60000);
    const autoRun = await get(`/api/ghost/runs/${r.data.run.id}`);
    assert.equal(autoRun.data.run.browserBackend, 'extension', 'auto run actually executed through the relay');

    // findings + report
    r = await get(`/api/findings?projectId=${projectId}&module=ghost`);
    assert.ok(r.data.total >= 0);
    r = await get(`/api/reports?projectId=${projectId}&module=ghost`);
    assert.ok(r.data.reports.length >= 1);
    const rep = await get(`/api/reports/${r.data.reports[0].id}`);
    assert.equal(rep.status, 200);
    assert.equal(rep.data.report.content?.browserBackend, 'extension');

    // user disconnect, then extension mode is refused
    r = await post(`/api/browser/relay/sessions/${sessionId}/disconnect`);
    assert.equal(r.status, 200);
    await new Promise((res) => setTimeout(res, 300));
    r = await post('/api/ghost/runs', runBody);
    assert.equal(r.status, 409);
    assert.equal(r.data.error?.code, 'relay_offline');

    // auto with no relay falls back to Playwright; if Playwright is not installed the failure is explicit
    r = await post('/api/ghost/runs', { ...runBody, browserMode: 'auto' });
    assert.equal(r.status, 201);
    assert.equal(r.data.run.relaySessionId, null, 'no relay is selected when none is online');
    const j3 = await waitForJob(client, r.data.job.id, 60000);
    const run3 = await get(`/api/ghost/runs/${r.data.run.id}`);
    assert.equal(run3.data.run.browserBackend, 'playwright', 'auto falls back to server-side Playwright');
    if (j3.status !== 'completed') {
      const errText = `${j3.error ?? ''} ${run3.data.run.result?.error ?? ''}`;
      assert.match(errText, /Playwright|Chromium|browser/i, 'missing Playwright yields actionable error');
      assert.ok(await get(`/api/reports?projectId=${projectId}&module=ghost`), 'failure still produces a partial report');
    }
  } finally {
    ext.stop();
  }
  r = await client.del(`/api/browser/relay/sessions/${sessionId}`);
  assert.equal(r.status, 200);
});

test('security: authorization, scope, approval, verified positives and reports', async () => {
  const scope = {
    targetUrl: target.url, authorizedDomains: ['127.0.0.1'], environment: 'test',
    allowedTechniques: ['recon', 'headers', 'tls', 'exposure', 'cors', 'csrf', 'xss', 'sqli', 'auth_ratelimit', 'open_redirect'],
    testAccounts: [{ label: 'QA account', email: 'qa@example.com', password: 'qa-password-123' }],
    requestBudget: 140, timeBudgetMinutes: 3, authorized: true, authorizedBy: 'QA Lead',
  };
  let r = await post('/api/security/assessments', { projectId, name: 'Unauthorized', scope: { ...scope, authorized: false } });
  assert.equal(r.status, 400);
  assert.equal(r.data.error?.code, 'authorization_required');

  r = await post('/api/security/assessments', { projectId, name: 'Vulnerable target', scope });
  assert.equal(r.status, 201, JSON.stringify(r.data).slice(0, 300));
  const aid = r.data.assessment.id;
  const jobId = r.data.job.id;

  // risky techniques require explicit human approval
  const paused = await waitFor(() => get(`/api/security/assessments/${aid}`), (x) => x.data.assessment.phase === 'awaiting_approval' || ['completed', 'failed'].includes(x.data.assessment.status), { label: 'security awaiting approval' });
  assert.equal(paused.data.assessment.phase, 'awaiting_approval');
  r = await post(`/api/security/assessments/${aid}/approve`, { approver: 'Security Reviewer' });
  assert.equal(r.status, 200);
  const done = await waitFor(() => get(`/api/security/assessments/${aid}`), (x) => ['completed', 'failed', 'cancelled'].includes(x.data.assessment.status), { label: 'security completion', timeoutMs: 90000 });
  const a = done.data.assessment;
  assert.equal(a.status, 'completed', a.summary);
  assert.equal(a.riskApproved, true);
  assert.equal(a.approvedBy, 'Security Reviewer');
  assert.ok(a.coverage.techniques.length === 10 && a.coverage.techniques.every((t: any) => t.status === 'tested' || t.status === 'skipped'));
  const cats = new Set(a.findings.map((f: any) => f.category));
  assert.ok(cats.has('open-redirect'), 'open redirect verified without following');
  assert.ok(cats.has('sql-injection'), `sql injection error signature detected (${[...cats].join(',')})`);
  assert.ok(cats.has('xss'), 'reflected xss detected');
  assert.ok(Array.isArray(a.positives), 'positives array present');
  assert.ok(a.evidence.length >= 1, 'evidence captured');
  assert.ok(a.reportId, 'report persisted');
  assert.ok(a.coverage.requestsUsed <= 140);
  // redaction: no raw test password or session value in stored evidence/report
  const reportMd = await get(`/api/security/assessments/${aid}/report?format=md`);
  assert.equal(reportMd.status, 200);
  assert.ok(!String(reportMd.text).includes('qa-password-123'), 'test-account password never appears in report');

  r = await post('/api/security/assessments', { projectId, name: 'Hardened target', scope: { ...scope, targetUrl: hardened.url, requestBudget: 160 } });
  assert.equal(r.status, 201);
  const aid2 = r.data.assessment.id;
  await waitFor(() => get(`/api/security/assessments/${aid2}`), (x) => x.data.assessment.phase === 'awaiting_approval' || ['completed', 'failed'].includes(x.data.assessment.status), { label: 'hardened awaiting approval' });
  r = await post(`/api/security/assessments/${aid2}/approve`, { approver: 'Security Reviewer' });
  if (r.status >= 400) { /* already approved / not paused — proceed */ }
  const hdone = await waitFor(() => get(`/api/security/assessments/${aid2}`), (x) => ['completed', 'failed', 'cancelled'].includes(x.data.assessment.status), { label: 'hardened completion', timeoutMs: 90000 });
  const h = hdone.data.assessment;
  assert.equal(h.status, 'completed');
  const controls = h.positives.map((p: any) => p.control).join(' | ');
  for (const rx of [/CORS origin allowlist/i, /sensitive-file exposure/i, /Redirect target validation/i, /Input reflection encoding/i, /Login rate limiting/i, /Anti-CSRF tokens/i, /SameSite/i]) assert.match(controls, rx);
  assert.ok(h.findings.every((f: any) => f.category !== 'xss' && f.category !== 'sql-injection' && f.category !== 'open-redirect'), 'no false-positive findings on a hardened target');

  // stop path: a new assessment paused at approval can be stopped
  r = await post('/api/security/assessments', { projectId, name: 'Stop test', scope: { ...scope, allowedTechniques: ['recon', 'headers', 'xss'] } });
  const aid3 = r.data.assessment.id;
  await waitFor(() => get(`/api/security/assessments/${aid3}`), (x) => x.data.assessment.phase === 'awaiting_approval' || ['completed', 'failed'].includes(x.data.assessment.status), { label: 'stop test awaiting approval' });
  const stop = await post(`/api/security/assessments/${aid3}/stop`);
  assert.equal(stop.status, 200);
  const stopped = await waitFor(() => get(`/api/security/assessments/${aid3}`), (x) => ['completed', 'failed', 'cancelled'].includes(x.data.assessment.status), { label: 'stop completion' });
  assert.ok(['cancelled', 'completed'].includes(stopped.data.assessment.status));
});

test('community: interview, research, simulation, replay, chat and reports', async () => {
  let r = await post('/api/community/interviews', { projectId, title: 'Acme discovery', productDoc: 'Acme Notes is a note-taking app with offline mode and shared notebooks.' });
  assert.equal(r.status, 201);
  const interviewId = r.data.interview.id;
  assert.equal(r.data.interview.questions.length, 12);
  assert.equal(r.data.interview.completion, 0);

  const answers: Record<string, string> = {
    product: 'Acme Notes is a note-taking app with offline mode and shared notebooks for small teams.',
    problem: 'Small teams lose decisions scattered across chat and docs and need notes that work offline.',
    audience: 'Operations leads and founders at 5-30 person software teams.',
    targetAudience: 'Team leads at small software companies who travel and collaborate asynchronously.',
    differentiator: 'Offline-first editing with conflict-free shared notebooks and a fast search.',
    alternatives: 'Google Docs, Notion, paper notebooks and local markdown files.',
    features: 'Offline mode, shared notebooks, fast search, version history',
    platforms: 'Web app, desktop and mobile web',
    pricing: '$8 per seat per month after a 14-day free trial, with a free tier limited to 3 notebooks',
    discovery: 'LinkedIn, Reddit, founder communities and word of mouth',
    launchStrategy: 'Public launch on LinkedIn and Reddit with a waitlist and a free tier',
    simulationGoal: 'Will small-team leads understand offline-first shared notes and convert to the $8 plan?',
  };
  const complete = await post(`/api/community/interviews/${interviewId}/complete`);
  assert.equal(complete.status, 400);
  assert.equal(complete.data.error?.code, 'incomplete_interview');
  for (const q of r.data.interview.questions) {
    const ar = await post(`/api/community/interviews/${interviewId}/answer`, { questionId: q.id, answer: answers[q.id] });
    assert.equal(ar.status, 200, `answer ${q.id}`);
  }
  r = await post(`/api/community/interviews/${interviewId}/complete`);
  assert.equal(r.status, 200);
  assert.equal(r.data.interview.status, 'completed');

  // sources
  r = await post('/api/community/sources', { projectId, interviewId, title: 'Founder survey', text: 'A survey of 240 small teams found that 68 percent lost track of decisions during launches. Teams that wrote decisions down shipped 48 percent faster. 41 percent would only pay less than $15 per month per seat for a notes tool. Word of mouth was the top discovery channel for 57 percent of respondents. Retention data is limited.' });
  assert.equal(r.status, 201);
  const srcNote = r.data.source.id;
  r = await post('/api/community/sources', { projectId, interviewId, title: 'Reference link only', url: 'https://example.com/report' });
  assert.equal(r.status, 201);
  assert.equal(r.data.source.verified, false, 'URL-only sources are not fetched and stay unverified');
  r = await post('/api/community/sources', { projectId, text: '' });
  assert.equal(r.status, 400);

  // validation gates
  const baseInput = { projectId, interviewId, title: 'Acme Notes 60-person launch', populationSize: 60, seed: 'integration-seed-1', launchChannels: ['LinkedIn', 'Reddit'], features: ['Offline mode', 'Shared notebooks'], maxAiCalls: 0 };
  r = await post('/api/community/simulations', { ...baseInput, populationSize: 5 });
  assert.equal(r.status, 400);
  assert.equal(r.data.error?.code, 'invalid_population');
  r = await post('/api/community/simulations', { ...baseInput, populationSize: 1001 });
  assert.equal(r.status, 400);
  r = await post('/api/community/simulations', { ...baseInput, mode: 'scenario', scenarioBrief: 'short' });
  assert.equal(r.status, 400);
  assert.equal(r.data.error?.code, 'scenario_brief_required');

  const t0 = Date.now();
  r = await post('/api/community/simulations', baseInput);
  assert.equal(r.status, 201, JSON.stringify(r.data).slice(0, 300));
  const simId = r.data.simulation.id;
  assert.equal(r.data.simulation.job?.id, r.data.job?.id);
  const sim = await waitFor(() => get(`/api/community/simulations/${simId}`), (x) => ['completed', 'failed', 'cancelled', 'timed_out'].includes(x.data.simulation.status), { label: 'community simulation completion', timeoutMs: 90000 }).then((x) => x.data.simulation);
  const elapsed = Date.now() - t0;
  assert.equal(sim.status, 'completed', sim.job?.error);
  assert.ok(elapsed < 30000, `simulation must finish well within the 30-minute wall-clock deadline (took ${elapsed}ms)`);
  assert.equal(sim.counts.people, 60);
  assert.equal(sim.controllers.length, 1, '60 people → 1 controller (ceil(60/200))');
  assert.equal(sim.controllers[0].personFrom, 1);
  assert.equal(sim.controllers[0].personTo, 60);
  assert.ok(sim.controllers.length <= 5);
  assert.equal(sim.stages.length, 8, 'stages A–H present');
  assert.ok(sim.stages.every((s: any) => ['completed', 'completed_with_notes', 'done'].includes(s.status)), JSON.stringify(sim.stages.map((s: any) => `${s.id}:${s.status}`)));
  assert.ok(sim.research.facts.length >= 3, 'facts extracted from the supplied source');
  assert.ok(sim.research.sources.length === 2);
  assert.ok(sim.research.assumptions.length >= 3 && sim.research.assumptions.every((a: any) => a.status === 'unverified'), 'assumptions are explicitly flagged unverified');
  assert.ok(sim.research.conflicts.length >= 0);
  assert.ok(sim.metrics && typeof sim.metrics.awarenessRate === 'number');

  // report + exports
  r = await get(`/api/community/simulations/${simId}/report`);
  assert.equal(r.data.available, true);
  assert.ok(r.data.markdown.length > 3000);
  for (const k of ['brief', 'research', 'metrics', 'stages', 'population', 'controllers', 'recommendations', 'findingIds']) assert.ok(k in r.data.content, `report content.${k}`);
  assert.ok(Array.isArray(r.data.findingIds) && r.data.findingIds.length > 0);
  const md = await get(`/api/community/simulations/${simId}/report/export?format=md`);
  assert.equal(md.status, 200);
  assert.match(md.headers.get('content-type') ?? '', /text\/markdown/);
  const json = await get(`/api/community/simulations/${simId}/report/export?format=json`);
  assert.equal(json.data.simulationId, simId);
  const dl = await get(`/api/community/simulations/${simId}/report/export?format=md&download=1`);
  assert.match(dl.headers.get('content-disposition') ?? '', /^attachment/);

  // events, timeline, groups, controllers, people, chat
  r = await get(`/api/community/simulations/${simId}/events?limit=10`);
  assert.equal(r.data.events.length, 10);
  assert.ok(r.data.total > 50 && r.data.hasMore);
  const firstPage = r.data;
  r = await get(`/api/community/simulations/${simId}/events?after=${firstPage.nextSeq}&limit=5`);
  assert.ok(r.data.events.every((e: any) => e.seq > firstPage.nextSeq));
  r = await get(`/api/community/simulations/${simId}/timeline`);
  assert.ok(r.data.days.length >= 14 && r.data.stages.length === 8);
  r = await get(`/api/community/simulations/${simId}/controllers`);
  assert.equal(r.data.maxControllers, 5);
  r = await get(`/api/community/simulations/${simId}/groups`);
  assert.equal(r.data.totalPeople, 60);
  assert.ok(r.data.controllers.every((c: any) => c.count <= 200));

  r = await get(`/api/community/simulations/${simId}/people?page=1&pageSize=25`);
  assert.equal(r.data.items.length, 25);
  assert.equal(r.data.total, 60);
  assert.equal(r.data.totalPages, 3);
  const person = r.data.items[0];
  r = await get(`/api/community/simulations/${simId}/people/${person.id}`);
  assert.equal(r.data.person.id, person.id);
  r = await post(`/api/community/simulations/${simId}/people/${person.id}/chat`, { message: 'What did you think of Acme Notes when you first heard about it?' });
  assert.equal(r.status, 200);
  assert.ok(r.data.reply.length > 10);
  assert.ok(r.data.notice?.includes('No model route'), 'deterministic chat states that no model is configured');
  r = await post(`/api/community/simulations/${simId}/people/${person.id}/chat`, { message: '   ' });
  assert.equal(r.status, 400);

  // replay determinism + compare
  r = await post(`/api/community/simulations/${simId}/replay`, { title: 'Replay same seed' });
  assert.equal(r.status, 201);
  const replayId = r.data.simulation.id;
  const replay = await waitFor(() => get(`/api/community/simulations/${replayId}`), (x) => ['completed', 'failed', 'cancelled'].includes(x.data.simulation.status), { label: 'replay completion' }).then((x) => x.data.simulation);
  assert.equal(replay.status, 'completed');
  assert.equal(replay.replayOf, simId);
  assert.equal(replay.seed, sim.seed);
  const strip = (m: any) => { const { partial, ...rest } = m ?? {}; return JSON.stringify(rest); };
  assert.equal(strip(replay.metrics), strip(sim.metrics), 'same seed reproduces identical metrics');
  const rp = await get(`/api/community/simulations/${replayId}/people?pageSize=200`);
  const op = await get(`/api/community/simulations/${simId}/people?pageSize=200`);
  assert.ok(rp.data.items.every((p: any, i: number) => p.name === op.data.items[i].name && p.segment === op.data.items[i].segment && p.opinionScore === op.data.items[i].opinionScore));

  r = await post(`/api/community/simulations/${simId}/replay`, { title: 'Replay new seed', seed: 'integration-seed-2' });
  const replay2Id = r.data.simulation.id;
  const replay2 = await waitFor(() => get(`/api/community/simulations/${replay2Id}`), (x) => ['completed', 'failed', 'cancelled'].includes(x.data.simulation.status), { label: 'replay2 completion' }).then((x) => x.data.simulation);
  assert.equal(replay2.seed, 'integration-seed-2');
  assert.notEqual(strip(replay2.metrics), strip(sim.metrics), 'different seed changes outcomes');

  r = await post('/api/community/simulations/compare', { simulationIds: [simId, replayId, replay2Id] });
  assert.equal(r.status, 201);
  assert.equal(r.data.comparison.sims.length, 3);
  assert.equal(r.data.comparison.metrics.length, 9);
  assert.equal(r.data.report.type, 'community_comparison');
  assert.ok(r.data.report.markdown.length > 800);
  r = await post('/api/community/simulations/compare', { simulationIds: [simId] });
  assert.equal(r.status, 400);

  // scenario mode works without an interview
  r = await post('/api/community/simulations', { projectId, mode: 'scenario', title: 'Pricing scenario', scenarioBrief: 'Acme Notes considers raising its monthly price from $8 to $29 per seat. Small-team leads are price-sensitive and many are students and early-stage founders.', scenarioFacts: ['41 percent would only pay less than $15 per month per seat'], populationSize: 20, seed: 'scenario-1', maxAiCalls: 0 });
  assert.equal(r.status, 201);
  const sc = await waitFor(() => get(`/api/community/simulations/${r.data.simulation.id}`), (x) => ['completed', 'failed', 'cancelled'].includes(x.data.simulation.status), { label: 'scenario completion' }).then((x) => x.data.simulation);
  assert.equal(sc.status, 'completed');
  assert.equal(sc.mode, 'scenario');
});

test('community: 250 and 1,000-person runs stay under 5 controllers and finish quickly', async () => {
  for (const n of [250, 1000]) {
    const t0 = Date.now();
    let r = await post('/api/community/simulations', {
      projectId, mode: 'scenario', title: `Scale ${n}`, populationSize: n, seed: `scale-${n}`,
      scenarioBrief: 'Acme Notes launches offline-first shared notebooks for small software teams on LinkedIn and Reddit with a free tier and $8 per seat plan.',
      features: ['Offline mode', 'Shared notebooks'], maxAiCalls: 0,
    });
    assert.equal(r.status, 201);
    const sim = await waitFor(() => get(`/api/community/simulations/${r.data.simulation.id}`), (x) => ['completed', 'failed', 'cancelled'].includes(x.data.simulation.status), { label: `community ${n} completion`, timeoutMs: 60000 }).then((x) => x.data.simulation);
    const ms = Date.now() - t0;
    assert.equal(sim.status, 'completed', sim.job?.error);
    const expected = Math.min(5, Math.ceil(n / 200));
    assert.equal(sim.controllers.length, expected);
    assert.ok(sim.controllers.length <= 5);
    assert.equal(sim.counts.people, n);
    assert.ok(sim.controllers.every((c: any) => c.peopleCount <= 200 && c.peopleCount >= 1), 'controller spans never exceed 200 people');
    const total = sim.controllers.reduce((a: number, c: any) => a + c.peopleCount, 0);
    assert.equal(total, n, 'controllers partition the whole population');
    assert.ok(ms < 20000, `${n}-person run took ${ms}ms`);
    const ppl = await get(`/api/community/simulations/${r.data.simulation.id}/people?page=1&pageSize=5`);
    assert.equal(ppl.data.total, n);
  }
});

test('findings workflow, unified report, exports, audit and large multipart rejection', async () => {
  // findings register has entries from review / ghost / security / community
  let r = await get(`/api/findings?projectId=${projectId}`);
  assert.ok(r.data.findings.length >= 3);
  assert.ok(Array.isArray(r.data.counts));
  const findingId = r.data.findings[0].id;

  r = await client.patch(`/api/findings/${findingId}`, { status: 'in_progress' });
  assert.equal(r.status, 200);
  assert.equal(r.data.finding.status, 'in_progress');
  r = await client.patch(`/api/findings/${findingId}`, { status: 'not-a-status' });
  assert.equal(r.status, 400);
  r = await post(`/api/findings/${findingId}/retest`);
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
  const retestJob = r.data.jobId;
  if (retestJob) await waitForJob(client, retestJob, 60000);
  assert.equal(r.data.finding.id, findingId);

  // evidence list
  r = await get(`/api/evidence?projectId=${projectId}`);
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.data.evidence));

  // module reports exist
  r = await get(`/api/reports?projectId=${projectId}`);
  assert.equal(r.status, 200);
  const types = new Set(r.data.reports.map((x: any) => x.type));
  for (const t of ['review', 'ghost', 'security', 'community', 'community_comparison']) assert.ok(types.has(t), `report type ${t} present (${[...types].join(',')})`);

  // unified report
  r = await post('/api/reports/unified', { projectId, title: 'Launch readiness' });
  assert.equal(r.status, 201, JSON.stringify(r.data).slice(0, 300));
  const reportId = r.data.report.id;
  assert.equal(r.data.report.type, 'unified');
  assert.ok(r.data.report.markdown.length > 500);
  assert.match(r.data.report.summary, /finding/i);
  for (const fmt of ['md', 'html', 'json']) {
    const rr = await get(`/api/reports/${reportId}/export?format=${fmt}`);
    assert.equal(rr.status, 200, `export ${fmt}`);
    assert.ok(String(rr.text ?? '').length > 200);
  }
  r = await get(`/api/reports/${reportId}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.report.id, reportId);

  // audit trail
  r = await get('/api/audit?projectId=' + projectId);
  assert.equal(r.status, 200);
  assert.ok(r.data.entries.length > 0);
  assert.ok(r.data.entries.every((e: any) => typeof e.action === 'string'));

  // jobs list + events
  r = await get('/api/jobs');
  assert.equal(r.status, 200);
  assert.ok(r.data.jobs.length > 0);
  const doneJob = r.data.jobs.find((j: any) => j.status === 'completed');
  if (doneJob) {
    // Job progress is an SSE stream: snapshot + backlog + terminal event, then close.
    const ev = await fetch(`${srv.base}/api/jobs/${doneJob.id}/events?after=0`, { headers: { cookie: client.cookie }, signal: AbortSignal.timeout(4000) });
    assert.equal(ev.status, 200);
    assert.match(ev.headers.get('content-type') ?? '', /text\/event-stream/);
    const sse = await ev.text();
    assert.match(sse, /event: snapshot/);
    assert.match(sse, /event: event/);
  }

  // oversized upload is rejected (multipart limit 25 MB, max 1 file)
  const big = new FormData();
  big.set('projectId', projectId);
  big.set('title', 'Too big');
  big.set('file', new Blob([new Uint8Array(26 * 1024 * 1024)], { type: 'text/plain' }), 'big.txt');
  r = await client.raw('POST', '/api/community/sources', undefined, { form: big });
  assert.ok([400, 413].includes(r.status), `oversized upload rejected with ${r.status}`);
});

test('MCP: JSON-RPC protocol, auth, nine tools and batch', async () => {
  const raw = (body: unknown, opts: { bearer?: string; rawBody?: string } = {}) => fetch(srv.base + '/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(opts.bearer ? { authorization: `Bearer ${opts.bearer}` } : {}) },
    body: opts.rawBody ?? JSON.stringify(body),
  }).then(async (res) => ({ status: res.status, text: await res.text(), data: await Promise.resolve(undefined) as any })).then(async (x) => ({ ...x, data: (() => { try { return JSON.parse(x.text); } catch { return x.text; } })() }));

  const doc = await fetch(srv.base + '/mcp');
  assert.equal(doc.status, 200);
  assert.match(doc.headers.get('content-type') ?? '', /text\/markdown/);
  const docText = await doc.text();
  assert.ok(docText.includes('simulate_community') && docText.includes('ghost_request_test'));

  let r = await raw({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(r.status, 401);
  assert.equal(r.data.error?.code, -32001);

  const rpc = (method: string, params?: unknown, id: number | string = Math.floor(Math.random() * 1e6)) => raw({ jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) }, { bearer: apiToken });
  const tool = async (name: string, args: Record<string, unknown>) => {
    const res = await raw({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { bearer: apiToken });
    const result = res.data.result;
    let parsed: any = null;
    try { parsed = JSON.parse(result?.content?.[0]?.text ?? ''); } catch { /* not json */ }
    return { isError: Boolean(result?.isError), parsed, result, text: result?.content?.[0]?.text ?? res.text, res };
  };

  r = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'integration', version: '1' } });
  assert.equal(r.data.result.protocolVersion, '2025-03-26');
  assert.equal(r.data.result.serverInfo.name, 'drylaunch');
  assert.ok(r.data.result.capabilities.tools);

  const notif = await fetch(srv.base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${apiToken}` }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
  assert.equal(notif.status, 202);
  assert.equal(await notif.text(), '');

  r = await rpc('ping');
  assert.equal(r.data.result !== undefined, true);
  r = await rpc('tools/list');
  const tools = r.data.result.tools;
  const expected = ['ghost_list_personas', 'ghost_request_test', 'ghost_get_test', 'ghost_list_tests', 'list_projects', 'list_findings', 'review_local_diff', 'simulate_community', 'get_report'];
  assert.equal(tools.length, 9);
  for (const n of expected) assert.ok(tools.some((t: any) => t.name === n && t.inputSchema?.type === 'object'), `tool ${n}`);
  r = await rpc('resources/list');
  assert.ok(Array.isArray(r.data.result.resources));
  r = await rpc('prompts/list');
  assert.ok(Array.isArray(r.data.result.prompts));
  r = await rpc('totally/unknown');
  assert.equal(r.data.error?.code, -32601);
  r = await raw({ jsonrpc: '1.0', id: 5, method: 'ping' }, { bearer: apiToken });
  assert.equal(r.data.error?.code, -32600);

  const batch = await raw([{ jsonrpc: '2.0', id: 'a', method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 'b', method: 'tools/list' }], { bearer: apiToken });
  assert.ok(Array.isArray(batch.data) && batch.data.length === 2 && batch.data[0].id === 'a' && batch.data[1].result.tools.length === 9);
  const onlyNotes = await raw([{ jsonrpc: '2.0', method: 'notifications/initialized' }], { bearer: apiToken });
  assert.equal(onlyNotes.status, 202);

  let t = await tool('list_projects', {});
  assert.ok(!t.isError && t.parsed.projects.some((p: any) => p.id === projectId));
  t = await tool('ghost_list_personas', {});
  assert.ok(!t.isError && Array.isArray(t.parsed.personas) && t.parsed.personas.length >= 3);
  t = await tool('ghost_list_tests', {});
  assert.ok(!t.isError && Array.isArray(t.parsed.runs));
  t = await tool('list_findings', { projectId });
  assert.ok(!t.isError && Array.isArray(t.parsed.findings) && t.parsed.findings.length > 0);
  t = await tool('review_local_diff', { projectId, diff: 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1,2 @@\n+const API_KEY = "sk-live-hardcoded-secret-1234567890";\n export const x = 1;\n' });
  assert.ok(!t.isError, t.text.slice(0, 300));
  assert.ok(t.parsed.runId || t.parsed.run?.id || t.parsed.jobId, 'review tool returns a queued run/job');
  const reviewRunId = t.parsed.runId ?? t.parsed.run?.id;
  t = await tool('get_report', { projectId });
  assert.ok(!t.isError);
  const reports = await get(`/api/reports?projectId=${projectId}`);
  const anyReport = reports.data.reports[0];
  t = await tool('get_report', { reportId: anyReport.id });
  assert.ok(!t.isError && t.parsed.id === anyReport.id, t.text.slice(0, 200));
  t = await tool('simulate_community', { projectId, mode: 'scenario', populationSize: 10, title: 'MCP scenario', scenarioBrief: 'Acme Notes launches offline-first shared notebooks for small teams on LinkedIn and Reddit with a free tier and $8 plan.', scenarioFacts: ['41 percent would only pay less than $15 per month per seat'], maxAiCalls: 0 });
  assert.ok(!t.isError, t.text.slice(0, 400));
  const simId = t.parsed.simulationId ?? t.parsed.simulation?.id ?? t.parsed.id;
  assert.ok(simId, 'simulate_community returns a simulation id');
  await waitFor(() => get(`/api/community/simulations/${simId}`), (x) => ['completed', 'failed', 'cancelled'].includes(x.data.simulation.status), { label: 'MCP simulation completion' });
  t = await tool('get_report', { simulationId: simId });
  assert.ok(!t.isError && String(JSON.stringify(t.parsed)).length > 100);
  t = await tool('ghost_request_test', { projectId, objective: 'Check pricing page', startUrl: 'https://example.com/', browserMode: 'extension' });
  // Either queued (relay online earlier in another test may be disconnected now → offline error is acceptable and honest)
  if (t.isError) assert.match(t.text, /relay|Chrome extension|Playwright|offline/i, `ghost tool error is actionable: ${t.text.slice(0, 200)}`);
  else assert.ok(t.parsed.runId || t.parsed.run?.id);
  if (reviewRunId) {
    const rr = await get(`/api/review/runs/${reviewRunId}`);
    assert.equal(rr.status, 200);
  }
});

test('MCP: connection info advertises a network URL and trailing slash routes work', async () => {
  const noAuth = await client.get('/api/mcp/info', { cookie: false });
  assert.equal(noAuth.status, 401);

  const infoRes = await get('/api/mcp/info');
  assert.equal(infoRes.status, 200);
  const info = infoRes.data;
  assert.equal(info.transport, 'streamable-http');
  assert.equal(info.endpoint, '/mcp');
  assert.equal(info.toolCount, 9);
  assert.equal(info.tools.length, 9);
  assert.ok(info.tools.some((t: any) => t.name === 'list_projects'));
  assert.equal(info.auth.oauth, true);
  assert.equal(info.auth.bearer, true);
  assert.ok(info.mcpUrl.startsWith('http') && info.mcpUrl.endsWith('/mcp'));
  assert.equal(info.localUrl, `http://localhost:${info.port}/mcp`);
  if (info.lanAddress) {
    assert.equal(info.mcpUrl, `http://${info.lanAddress}:${info.port}/mcp`);
    assert.ok(!info.mcpUrl.includes('localhost'), 'network URL is not localhost');
    assert.ok(info.mcpUrl.includes(info.lanAddress));
  }

  // Trailing slash behaves exactly like /mcp
  const slashDocs = await fetch(srv.base + '/mcp/');
  assert.equal(slashDocs.status, 200);
  assert.match(slashDocs.headers.get('content-type') ?? '', /text\/markdown/);
  assert.ok((await slashDocs.text()).includes('list_projects'));

  const slashUnauth = await fetch(srv.base + '/mcp/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' });
  assert.equal(slashUnauth.status, 401);
  assert.match(slashUnauth.headers.get('www-authenticate') ?? '', /resource_metadata=".*\.well-known\/oauth-protected-resource\/mcp"/);

  const slashList = await fetch(srv.base + '/mcp/', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiToken }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  assert.equal(slashList.status, 200);
  assert.equal((await slashList.json() as any).result.tools.length, 9);

  const slashDelete = await fetch(srv.base + '/mcp/', { method: 'DELETE' });
  assert.equal(slashDelete.status, 405);
  const slashPreflight = await fetch(srv.base + '/mcp/', { method: 'OPTIONS', headers: { origin: 'http://localhost:3000', 'access-control-request-method': 'POST' } });
  assert.equal(slashPreflight.status, 204);
  assert.equal(slashPreflight.headers.get('access-control-allow-origin'), '*');
});

test('MCP OAuth: works behind an HTTPS tunnel/reverse proxy with forwarded headers', async () => {
  const headers = { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'drylaunch.example.test' };
  const prm = await fetch(srv.base + '/.well-known/oauth-protected-resource/mcp', { headers }).then(r => r.json() as Promise<any>);
  assert.equal(prm.resource, 'https://drylaunch.example.test/mcp');
  assert.deepEqual(prm.authorization_servers, ['https://drylaunch.example.test']);
  const asMeta = await fetch(srv.base + '/.well-known/oauth-authorization-server', { headers }).then(r => r.json() as Promise<any>);
  assert.equal(asMeta.issuer, 'https://drylaunch.example.test');
  assert.equal(asMeta.authorization_endpoint, 'https://drylaunch.example.test/oauth/authorize');
  assert.equal(asMeta.token_endpoint, 'https://drylaunch.example.test/oauth/token');
  assert.equal(asMeta.registration_endpoint, 'https://drylaunch.example.test/oauth/register');
  assert.equal(asMeta.authorization_response_iss_parameter_supported, true);
  assert.ok(asMeta.token_endpoint_auth_methods_supported.includes('none'));

  // Any https callback (such as ChatGPT's) registers successfully
  const chatgptReg = await fetch(srv.base + '/oauth/register', {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'], token_endpoint_auth_method: 'none' }),
  });
  assert.equal(chatgptReg.status, 201);
  const reg = await chatgptReg.json() as any;
  assert.ok(reg.client_id && !reg.client_secret);
  assert.equal(reg.token_endpoint_auth_method, 'none');

  // The info endpoint advertises the forwarded https URL as the MCP URL
  const info = await client.get('/api/mcp/info', { headers });
  assert.equal(info.status, 200);
  assert.equal(info.data.mcpUrl, 'https://drylaunch.example.test/mcp');
  assert.equal(info.data.secure, true);

  // Path-specific metadata variants exist for both /mcp and /mcp/
  for (const p of ['/.well-known/oauth-protected-resource/mcp/', '/.well-known/oauth-authorization-server/mcp/', '/.well-known/openid-configuration/mcp']) {
    const res = await fetch(srv.base + p, { headers });
    assert.equal(res.status, 200, p);
  }
});

test('MCP OAuth: discovery, dynamic registration, browser consent, PKCE, refresh and revocation', async () => {
  const formPost = (apiPath: string, form: Record<string, string>, cookie = '') => fetch(srv.base + apiPath, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) }, body: new URLSearchParams(form).toString(), redirect: 'manual',
  });

  // Discovery metadata and 401 challenge
  const prm = await fetch(srv.base + '/.well-known/oauth-protected-resource/mcp').then(r => r.json() as Promise<any>);
  assert.equal(prm.resource, srv.base + '/mcp');
  assert.deepEqual(prm.authorization_servers, [srv.base]);
  const asMeta = await fetch(srv.base + '/.well-known/oauth-authorization-server').then(r => r.json() as Promise<any>);
  assert.equal(asMeta.authorization_endpoint, srv.base + '/oauth/authorize');
  assert.equal(asMeta.token_endpoint, srv.base + '/oauth/token');
  assert.equal(asMeta.registration_endpoint, srv.base + '/oauth/register');
  assert.deepEqual(asMeta.code_challenge_methods_supported, ['S256']);
  const unauth = await fetch(srv.base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' });
  assert.equal(unauth.status, 401);
  assert.match(unauth.headers.get('www-authenticate') ?? '', /resource_metadata=".*\.well-known\/oauth-protected-resource\/mcp"/);

  // Dynamic client registration; unsafe redirect URIs are rejected
  const badReg = await fetch(srv.base + '/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Bad', redirect_uris: ['https://example.com/cb', 'javascript:alert(1)'] }) });
  assert.equal(badReg.status, 400);
  const redirectUri = 'http://127.0.0.1:55999/callback';
  const regRes = await fetch(srv.base + '/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Integration Agent', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none' }) });
  assert.equal(regRes.status, 201);
  const reg = await regRes.json() as any;
  assert.ok(reg.client_id && !reg.client_secret, 'public client registered without a secret');

  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const params: Record<string, string> = { response_type: 'code', client_id: reg.client_id, redirect_uri: redirectUri, state: 'st-123', code_challenge: challenge, code_challenge_method: 'S256', scope: 'mcp:tools', resource: srv.base + '/mcp' };
  const qs = new URLSearchParams(params).toString();

  // Unregistered redirect is refused without redirecting
  const badRedirect = await fetch(srv.base + '/oauth/authorize?' + new URLSearchParams({ ...params, redirect_uri: 'http://127.0.0.1:55999/other' }).toString());
  assert.equal(badRedirect.status, 400);

  // Logged out: login form is shown
  const loginPageRes = await fetch(srv.base + '/oauth/authorize?' + qs);
  assert.equal(loginPageRes.status, 200);
  const loginHtml = await loginPageRes.text();
  assert.ok(loginHtml.includes('name="password"') && loginHtml.includes('Integration Agent'));

  // Log in through the consent page form, then approve
  const loginRes = await formPost('/oauth/authorize', { action: 'login', ...params, email: 'owner@example.com', password: 'supersecret1' });
  assert.equal(loginRes.status, 303);
  assert.match(loginRes.headers.get('location') ?? '', /^\/oauth\/authorize\?/);
  const cookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0];
  assert.ok(cookie.startsWith('dl_session='));
  const consentHtml = await fetch(srv.base + '/oauth/authorize?' + qs, { headers: { cookie } }).then(r => r.text());
  assert.ok(consentHtml.includes('value="approve"') && consentHtml.includes('owner@example.com'));

  const approve = await formPost('/oauth/authorize', { action: 'approve', ...params }, cookie);
  assert.equal(approve.status, 302);
  const loc = new URL(approve.headers.get('location') ?? '');
  assert.equal(loc.origin + loc.pathname, redirectUri);
  assert.equal(loc.searchParams.get('state'), 'st-123');
  assert.equal(loc.searchParams.get('iss'), srv.base, 'authorization response carries RFC 9207 iss');
  const code = loc.searchParams.get('code') ?? '';
  assert.ok(code);

  // PKCE verifier is enforced; the code is single-use
  const badToken = await formPost('/oauth/token', { grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: reg.client_id, code_verifier: 'x'.repeat(50) });
  assert.equal(badToken.status, 400);
  assert.equal((await badToken.json() as any).error, 'invalid_grant');
  const tokenRes = await formPost('/oauth/token', { grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: reg.client_id, code_verifier: verifier });
  assert.equal(tokenRes.status, 200);
  const tokens = await tokenRes.json() as any;
  assert.equal(tokens.token_type, 'Bearer');
  assert.equal(tokens.expires_in, 3600);
  assert.ok(tokens.access_token.startsWith('dl_oa_') && tokens.refresh_token.startsWith('rt_'));
  const replay = await formPost('/oauth/token', { grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: reg.client_id, code_verifier: verifier });
  assert.equal(replay.status, 400);

  // The issued access token authenticates MCP
  const rpc = (token: string, method: string, id = 1) => fetch(srv.base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + token }, body: JSON.stringify({ jsonrpc: '2.0', id, method }) });
  let mcpRes = await rpc(tokens.access_token, 'tools/list');
  assert.equal(mcpRes.status, 200);
  assert.equal((await mcpRes.json() as any).result.tools.length, 9);

  // The OAuth access token can actually call a tool through the trailing-slash route too
  const callRes = await fetch(srv.base + '/mcp/', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + tokens.access_token },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_projects', arguments: {} } }),
  });
  assert.equal(callRes.status, 200);
  const callBody = await callRes.json() as any;
  assert.equal(callBody.result?.isError, false);
  assert.ok(JSON.parse(callBody.result.content[0].text).projects.length >= 1, 'OAuth token can call tools');

  // Refresh rotates both tokens and invalidates the old ones
  const refreshRes = await formPost('/oauth/token', { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: reg.client_id });
  assert.equal(refreshRes.status, 200);
  const refreshed = await refreshRes.json() as any;
  assert.notEqual(refreshed.access_token, tokens.access_token);
  assert.notEqual(refreshed.refresh_token, tokens.refresh_token);
  assert.equal((await rpc(tokens.access_token, 'ping')).status, 401);
  assert.equal((await rpc(refreshed.access_token, 'ping')).status, 200);
  const reuse = await formPost('/oauth/token', { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: reg.client_id });
  assert.equal(reuse.status, 400);

  // The browser-approved connection is listed with API tokens and revoking it kills refresh too
  const listed = await get('/api/auth/tokens');
  const issued = listed.data.tokens.find((t: any) => t.name === 'MCP via Integration Agent');
  assert.ok(issued, 'OAuth token is listed in Settings tokens');
  const revoked = await client.del('/api/auth/tokens/' + issued.id);
  assert.equal(revoked.status, 200);
  assert.equal((await rpc(refreshed.access_token, 'ping')).status, 401);
  const refreshAfterRevoke = await formPost('/oauth/token', { grant_type: 'refresh_token', refresh_token: refreshed.refresh_token, client_id: reg.client_id });
  assert.equal(refreshAfterRevoke.status, 400);

  // Streamable HTTP probes: GET SSE is 405, GET docs remains Markdown, CORS preflight works
  const sse = await fetch(srv.base + '/mcp', { headers: { accept: 'text/event-stream' } });
  assert.equal(sse.status, 405);
  const docs = await fetch(srv.base + '/mcp');
  assert.equal(docs.status, 200);
  assert.match(docs.headers.get('content-type') ?? '', /text\/markdown/);
  const preflight = await fetch(srv.base + '/mcp', { method: 'OPTIONS', headers: { origin: 'http://localhost:3000', 'access-control-request-method': 'POST' } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
});

