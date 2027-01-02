// CLI end-to-end test: runs the real CLI entrypoint as a child process against an in-process server.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTestServer, type TestServer } from './helpers.ts';
import { createVulnerableTarget, type TargetFixture } from './fixtures/targets.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let srv: TestServer;
let tmpDir = '';
let configPath = '';

before(async () => {
  srv = await startTestServer();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'drylaunch-cli-test-'));
  configPath = path.join(tmpDir, 'config.json');
});

after(async () => {
  await srv?.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

interface CliResult { code: number; stdout: string; stderr: string }

function cli(args: string[], opts: { input?: string; env?: Record<string, string> } = {}): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', path.join(repoRoot, 'apps/cli/src/index.ts'), ...args], {
      cwd: repoRoot,
      env: { ...process.env, DRYLAUNCH_CONFIG: configPath, NO_COLOR: '1', ...(opts.env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
    if (opts.input !== undefined) child.stdin.end(opts.input); else child.stdin.end();
  });
}

test('CLI: login, projects, review, community, findings, skill and up', async () => {
  // FIRST_RUN: create the owner through the API, then sign in via the CLI and mint a CLI token.
  const setup = await fetch(srv.base + '/api/auth/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cli@example.com', name: 'CLI Owner', password: 'TestPassw0rd!23' }) });
  assert.equal(setup.status, 200);

  let r = await cli(['login', '--server', srv.base, '--email', 'cli@example.com', '--password', 'TestPassw0rd!23']);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /Signed in to/);
  const saved = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(saved.url, srv.base);
  assert.ok(saved.token?.startsWith('dl_'));
  assert.equal(fs.statSync(configPath).mode & 0o777, 0o600, 'CLI config is written with mode 600');

  r = await cli(['whoami', '--json']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).user.email, 'cli@example.com');

  r = await cli(['status', '--json']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).status.queue.running, 0);

  r = await cli(['projects', 'create', 'CLI Project', '--description', 'Created by CLI test', '--url', 'https://example.com/', '--json']);
  assert.equal(r.code, 0, r.stderr);
  const projectId = JSON.parse(r.stdout).project.id;
  assert.ok(projectId);
  r = await cli(['projects', 'current']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /CLI Project/);

  // review --diff (relative and absolute path)
  const patchPath = path.join(tmpDir, 'demo.patch');
  fs.writeFileSync(patchPath, [
    'diff --git a/src/auth.ts b/src/auth.ts',
    '--- a/src/auth.ts', '+++ b/src/auth.ts', '@@ -1,2 +1,6 @@',
    ' export function login(req) {',
    '+  const API_KEY = "sk-live-hardcoded-secret-1234567890";',
    "+  const user = db.query(`SELECT * FROM users WHERE email = '${req.body.email}'`);",
    '+  eval(req.body.code);',
    ' }',
  ].join('\n'));
  r = await cli(['review', '--diff', patchPath, '--json']);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  const review = JSON.parse(r.stdout);
  assert.equal(review.run.status, 'completed', JSON.stringify(review).slice(0, 300));
  assert.ok(review.run.findings.length >= 2, 'review findings returned');
  assert.match(review.run.findings.map((f: any) => f.title).join(' | '), /Hardcoded credential/);
  const reviewId = review.run.id;

  r = await cli(['review', 'status', reviewId]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, new RegExp(reviewId));

  // ask shorthand
  r = await cli(['ask', '--diff', patchPath, '--question', 'What security issues does this change introduce?', '--json']);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal(JSON.parse(r.stdout).run.status, 'completed');

  // community scenario simulation with polling
  r = await cli(['community', 'simulate', '--mode', 'scenario', '--population', '40', '--seed', '12', '--title', 'CLI scenario', '--brief', 'A launch of Acme Notes, an offline notes app for small teams, on LinkedIn and Reddit with a free tier.', '--product', 'Acme Notes', '--features', 'offline mode,shared notebooks', '--json']);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  const sim = JSON.parse(r.stdout).simulation;
  assert.equal(sim.status, 'completed');
  assert.equal(sim.counts.people, 40);
  assert.equal(sim.controllers.length, 1);

  r = await cli(['community', 'status', sim.id]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /1 controller\(s\)/);
  assert.match(r.stdout, /70\.0%|%/, 'metrics rendered as percentages');

  r = await cli(['community', 'report', sim.id]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Community Simulation Report/);

  // findings register (created by review + community)
  r = await cli(['findings', '--json']);
  assert.equal(r.code, 0, r.stderr);
  const findings = JSON.parse(r.stdout);
  assert.ok(findings.findings.length >= 2);
  assert.ok(Array.isArray(findings.counts));

  // reports + unified
  r = await cli(['reports', '--json']);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(JSON.parse(r.stdout).reports.length >= 2);
  r = await cli(['reports', 'unified', '--title', 'CLI unified', '--json']);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  const unified = JSON.parse(r.stdout).report;
  assert.ok(unified.id);
  r = await cli(['report', unified.id, '--format', 'md']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Unified|Launch readiness|#/);

  // ghost extensions mode errors usefully when no relay is online
  r = await cli(['ghost', 'run', '--url', 'https://example.com/', '--objective', 'Check homepage', '--browser', 'extension']);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /Chrome extension relay|relay_offline/i);

  // ghost runs are rejected when the project has no website
  r = await cli(['projects', 'create', 'No Website', '--json']);
  assert.equal(r.code, 0, r.stderr);
  r = await cli(['ghost', 'run', '--url', 'https://example.com/', '--objective', 'Check homepage']);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /ghost_requires_website|needs a website/i);

  // Agent interface: skill.md via the CLI and `up` detecting a running server
  r = await cli(['skill', '--path']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), path.join(repoRoot, 'skill.md'));
  r = await cli(['skill', '--json']);
  assert.equal(r.code, 0, r.stderr);
  const skill = JSON.parse(r.stdout);
  assert.equal(skill.path, path.join(repoRoot, 'skill.md'));
  assert.match(skill.content, /name: drylaunch/);
  assert.match(skill.content, /drylaunch up/);
  r = await cli(['skill']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /DryLaunch via the CLI/);

  r = await cli(['up', '--server', srv.base, '--json']);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  const up = JSON.parse(r.stdout);
  assert.equal(up.running, true);
  assert.equal(up.url, srv.base);

  r = await cli(['mcp', 'serve']);
  assert.notEqual(r.code, 0, 'MCP bridge command is removed');
  assert.match(r.stderr, /Unknown command: mcp/);

  // help works without config
  r = await cli(['help']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /drylaunch/i);
  assert.match(r.stdout, /drylaunch up/);
});

test('CLI: security scan stops at approval with exit code 2 and can be approved', async () => {
  const setup = await fetch(srv.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cli@example.com', password: 'TestPassw0rd!23' }) });
  assert.equal(setup.status, 200);
  let r = await cli(['login', '--server', srv.base, '--email', 'cli@example.com', '--password', 'TestPassw0rd!23']);
  assert.equal(r.code, 0, r.stderr);
  r = await cli(['projects', 'create', 'CLI Security', '--json']);
  assert.equal(r.code, 0, r.stderr);
  const target: TargetFixture = await createVulnerableTarget();
  try {
    r = await cli(['security', 'scan', '--url', target.url, '--domains', '127.0.0.1', '--techniques', 'recon,headers,xss', '--json']);
    assert.equal(r.code, 2, `paused scan must exit 2 (stdout: ${r.stdout.slice(0, 300)}; stderr: ${r.stderr.slice(0, 300)})`);
    const out = JSON.parse(r.stdout);
    assert.equal(out.assessment.phase, 'awaiting_approval');
    const aid = out.assessment.id;
    const status = await cli(['security', 'status', aid, '--json']);
    assert.equal(status.code, 0, status.stderr);
    assert.equal(JSON.parse(status.stdout).assessment.phase, 'awaiting_approval');
    const approve = await cli(['security', 'approve', aid, '--approver', 'CLI Tester', '--json']);
    assert.equal(approve.code, 0, approve.stderr + approve.stdout);
    const final = JSON.parse(approve.stdout).assessment;
    assert.equal(final.status, 'completed');
    assert.equal(final.approvedBy, 'CLI Tester');
    assert.ok(final.findings.some((f: any) => f.category === 'xss'), 'approved scan performed the risky xss check');
    const report = await cli(['security', 'status', aid, '--json']);
    assert.equal(report.code, 0);
  } finally {
    await target.close();
  }
});
