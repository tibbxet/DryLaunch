import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { TECHNIQUES, MODULES, AI_TASKS } from '@drylaunch/shared';
import { normalizeScope, isUrlInScope, pathExcluded, assertNetworkAllowed, ScopedHttpClient, ScopeError, BudgetError, HARD_DENY_PATHS } from '../apps/server/src/engines/security/scope.ts';
import { parseUnifiedDiff, staticAnalyze, defaultReviewConfig, isExcluded, addedLines } from '../apps/server/src/engines/review/analyzers.ts';
import { generatePopulation, buildPopulationContext, parseList, opinionLabel, INTERVIEW_QUESTIONS, SEGMENTS } from '../apps/server/src/engines/community/data.ts';
import { analyzeOffer, POP_MIN, POP_MAX, MAX_CONTROLLERS } from '../apps/server/src/engines/community/model.ts';

function baseScope(overrides: Record<string, unknown> = {}) {
  return normalizeScope({ targetUrl: 'http://127.0.0.1:9999/', authorizedDomains: ['127.0.0.1'], authorized: true, ...overrides });
}

test('security scope: URL allow-listing, hard-denied paths and excluded paths are enforced', () => {
  const scope = baseScope({ excludedPaths: ['/admin'], allowedTechniques: ['headers'] });
  assert.equal(isUrlInScope('http://127.0.0.1:9999/home', scope).ok, true);
  assert.equal(isUrlInScope('http://127.0.0.1:9999/admin/users', scope).ok, false, 'excluded path must be out of scope');
  assert.equal(isUrlInScope('http://evil.example.com/', scope).ok, false, 'out-of-scope host must be denied');
  assert.equal(isUrlInScope('https://127.0.0.1:9999/home', scope).ok, true, 'http and https are both permitted by the scope model');
  assert.equal(isUrlInScope('http://user:pass@127.0.0.1:9999/home', scope).ok, false, 'URLs with embedded credentials are rejected');
  assert.equal(isUrlInScope('file:///etc/passwd', scope).ok, false, 'non-HTTP schemes are rejected');
  assert.equal(isUrlInScope('http://169.254.169.254/latest/meta-data/', scope).ok, false, 'cloud metadata is always denied');
  for (const p of HARD_DENY_PATHS) assert.equal(isUrlInScope(`http://127.0.0.1:9999${p}`, scope).ok, false, `hard-denied path ${p}`);
  assert.ok(pathExcluded('/logout', scope), 'unknown/excluded path reporting works for the hard-deny list');
  assert.ok(pathExcluded('/admin/x', scope), 'excludedPaths are reported');
});

test('security scope: ScopedHttpClient blocks out-of-scope requests before any network call', async () => {
  let hits = 0;
  const srv = http.createServer((_req, res) => { hits++; res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok'); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const port = (srv.address() as AddressInfo).port;
  try {
    const scope = normalizeScope({ targetUrl: `http://127.0.0.1:${port}/`, authorizedDomains: ['127.0.0.1'], authorized: true, requestBudget: 5 });
    const client = new ScopedHttpClient(scope);
    await assert.rejects(() => client.request(`http://localhost:${port}/`), (e: any) => e instanceof ScopeError);
    await assert.rejects(() => client.request(`http://127.0.0.1:${port}/logout`), (e: any) => e instanceof ScopeError);
    await assert.rejects(() => client.request('http://169.254.169.254/latest/meta-data/'), (e: any) => e instanceof ScopeError);
    await assert.rejects(() => client.request(`http://127.0.0.1:${port}/`, { method: 'POST' }), (e: any) => e instanceof ScopeError && e.code === 'method_blocked');
    assert.equal(hits, 0, 'no HTTP request may reach the target for denied requests');
    assert.equal(client.requestsUsed, 0, 'denied requests must not consume budget');

    const ok = await client.request(`http://127.0.0.1:${port}/ok`);
    assert.equal(ok.status, 200);
    assert.equal(hits, 1);
    assert.equal(client.requestsUsed, 1);
    for (const p of ['again', 'third', 'fourth', 'fifth']) await client.request(`http://127.0.0.1:${port}/${p}`);
    assert.equal(client.requestsUsed, 5, 'request budget was fully consumed');
    await assert.rejects(() => client.request(`http://127.0.0.1:${port}/sixth`), (e: any) => e instanceof BudgetError && e.code === 'request_budget_exhausted');
    assert.equal(hits, 5, 'no HTTP request is made after the budget is exhausted');
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
  }
});

test('security scope: out-of-scope redirects are never followed; followRedirects:false reveals Location without requesting it', async () => {
  let secretHits = 0; let rootHits = 0;
  const srv = http.createServer((req, res) => {
    if (req.url === '/go') { rootHits++; res.writeHead(302, { location: `http://localhost:${(srv.address() as AddressInfo).port}/secret` }); return res.end(); }
    if (req.url === '/secret') secretHits++;
    res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok');
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const port = (srv.address() as AddressInfo).port;
  try {
    const scope = normalizeScope({ targetUrl: `http://127.0.0.1:${port}/`, authorizedDomains: ['127.0.0.1'], authorized: true, requestBudget: 10 });
    const client = new ScopedHttpClient(scope);
    await assert.rejects(() => client.request(`http://127.0.0.1:${port}/go`), (e: any) => e instanceof ScopeError && e.code === 'redirect_out_of_scope');
    assert.equal(secretHits, 0, 'redirect target on a non-allow-listed hostname must never be requested');
    const exposed = await client.request(`http://127.0.0.1:${port}/go`, { followRedirects: false });
    assert.equal(exposed.status, 302);
    assert.match(exposed.headers.location ?? exposed.finalExchange.redirectTo ?? '', /\/secret$/);
    assert.equal(secretHits, 0, 'even with followRedirects:false the redirect target is never requested');
    assert.equal(rootHits, 2);
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
  }
});

test('security scope: normalizeScope applies conservative defaults and validates domains', () => {
  const s = normalizeScope({ targetUrl: 'https://app.example.com/path', authorized: true });
  assert.deepEqual(s.authorizedDomains, ['app.example.com']);
  assert.equal(s.environment, 'test');
  assert.ok(s.timeBudgetMinutes >= 1 && s.timeBudgetMinutes <= 30);
  assert.ok(s.requestBudget >= 10 && s.requestBudget <= 500);
  assert.equal(s.authorized, true);
  assert.equal(MAX_CONTROLLERS, 5);
  assert.equal(TECHNIQUES.length, 10);
  assert.ok(TECHNIQUES.some((t) => t.risky) && TECHNIQUES.some((t) => !t.risky), 'catalogue must distinguish safe and risky techniques');
});

test('review analyzers: unified diff parsing and deterministic static findings', () => {
  const diff = [
    'diff --git a/src/app.ts b/src/app.ts',
    '--- a/src/app.ts', '+++ b/src/app.ts', '@@ -1,2 +1,9 @@',
    '+const API_KEY = "sk-live-hardcoded-secret-1234567890";',
    '+db.query(`SELECT * FROM users WHERE id = ${req.params.id}`);',
    '+eval(req.body.code);',
    '+el.innerHTML = req.body.html;',
    '+const h = crypto.createHash("md5");',
    '+try { work(); } catch (e) {}',
    ' export const ok = 1;',
  ].join('\n');
  const parsed = parseUnifiedDiff(diff);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]!.path, 'src/app.ts');
  const files = parsed.map((p) => ({ path: p.path, content: p.patch }));
  assert.ok(addedLines(files[0]!).length >= 6, 'added lines are extracted from the patch');
  const findings = staticAnalyze(files, defaultReviewConfig());
  assert.ok(findings.length >= 4, `expected several findings, got ${JSON.stringify(findings.map((f) => f.title))}`);
  const titles = findings.map((f) => f.title).join(' | ');
  assert.match(titles, /Hardcoded credential/);
  assert.match(titles, /SQL statement built with string interpolation/);
  assert.match(titles, /Dynamic code execution/);
  assert.match(titles, /HTML sink/);
  assert.ok(findings.every((f) => f.source === 'static' && f.filePath === 'src/app.ts' && f.line !== null));
  assert.ok(findings.some((f) => f.confidence === 'confirmed' || f.confidence === 'likely'));
  assert.equal(isExcluded('dist/bundle.js', defaultReviewConfig()), true);
  assert.equal(isExcluded('src/main.ts', defaultReviewConfig()), false);
});

test('review analyzers: safe code produces no false-positive secrets for placeholder values', () => {
  const files = [{ path: 'src/safe.ts', content: 'const apiKey = process.env.API_KEY ?? "";\nexport function add(a: number, b: number) { return a + b; }\n' }];
  const findings = staticAnalyze(files, defaultReviewConfig());
  assert.equal(findings.filter((f) => f.title.includes('credential')).length, 0);
});

test('community: 12 fixed interview questions and valid segments/limits', () => {
  assert.equal(INTERVIEW_QUESTIONS.length, 12);
  assert.equal(new Set(INTERVIEW_QUESTIONS.map((q) => q.id)).size, 12);
  assert.ok(SEGMENTS.length >= 6);
  assert.equal(new Set(SEGMENTS.map((s) => s.id)).size, SEGMENTS.length);
  assert.equal(POP_MIN, 10);
  assert.equal(POP_MAX, 1000);
  assert.deepEqual(parseList(' alpha, beta ,,gamma '), ['alpha', 'beta', 'gamma']);
  assert.equal(opinionLabel(60), 'advocate');
  assert.equal(opinionLabel(40), 'positive');
  assert.equal(opinionLabel(10), 'curious');
  assert.equal(opinionLabel(0), 'neutral');
  assert.equal(opinionLabel(-20), 'skeptical');
  assert.equal(opinionLabel(-50), 'negative');
});

test('community: seeded population is deterministic, distinct and bounded', () => {
  const ctx = buildPopulationContext({ q1: 'Founders and operators at small B2B SaaS companies', q2: 'Too much manual work', q4: 'LinkedIn and communities' }, { populationSize: 1000 }, { facts: [] });
  const a = generatePopulation('seed-123', 1000, ctx);
  const b = generatePopulation('seed-123', 1000, ctx);
  const c = generatePopulation('seed-456', 1000, ctx);
  assert.equal(a.length, 1000);
  assert.equal(new Set(a.map((p) => p.ordinal)).size, 1000, 'ordinals must be distinct');
  assert.equal(new Set(a.map((p) => p.name)).size, 1000, 'names must be distinct at 1,000 people');
  assert.deepEqual(a, b, 'same seed must reproduce the identical population');
  assert.notDeepEqual(a, c, 'different seed must produce a different population');
  const small = generatePopulation('seed-123', 10, ctx);
  assert.equal(small.length, 10);
  assert.ok(small.every((p) => SEGMENTS.some((s) => s.id === p.segmentId)));
});

test('community: offer analysis extracts audience, pricing and features', () => {
  const ctx = buildPopulationContext({}, { populationSize: 50, productName: 'Acme Notes', features: ['offline mode', 'shared notebooks'] }, { facts: ['Free tier has 3 notebooks', 'Paid tier is $8/month'] });
  const offer = analyzeOffer({ pricing: '$8 per month' }, ctx, false);
  assert.equal(offer.productName, 'Acme Notes');
  assert.ok(offer.features.length >= 2);
  assert.equal(offer.price.monthly, 8);
  assert.equal(offer.price.tier, 'low');
  assert.ok(typeof offer.audience === 'string');
});

test('shared contracts expose all four modules and eleven AI tasks', () => {
  for (const m of ['review', 'ghost', 'security', 'community', 'platform']) assert.ok((MODULES as readonly string[]).includes(m), `module ${m} present`);
  assert.equal(AI_TASKS.length, 11);
  assert.ok(AI_TASKS.includes('community_controller') && AI_TASKS.includes('browser_agent'));
});
