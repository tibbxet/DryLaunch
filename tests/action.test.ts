// GitHub Action end-to-end test: runs action/index.mjs as a child process against an in-process
// DryLaunch server and a local mock of the GitHub issue-comments API.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTestServer, type TestServer } from './helpers.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const actionPath = path.join(repoRoot, 'action/index.mjs');

function runAction(env: Record<string, string>, cwd: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [actionPath], { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', reject);
    child.on('close', code => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

test('GitHub Action: reviews a diff, posts and updates a PR comment, writes outputs and fails on threshold', async () => {
  const srv: TestServer = await startTestServer();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drylaunch-action-test-'));
  const comments: { id: number; body: string }[] = [];
  const calls: { method: string; url: string; auth?: string }[] = [];
  let nextId = 100;
  const ghServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      calls.push({ method: req.method ?? '', url: req.url ?? '', auth: req.headers.authorization });
      const url = req.url ?? '';
      res.setHeader('content-type', 'application/json');
      if (req.method === 'GET' && url.startsWith('/repos/acme/app/issues/7/comments')) {
        res.end(JSON.stringify(comments));
        return;
      }
      if (req.method === 'POST' && url === '/repos/acme/app/issues/7/comments') {
        const parsed = JSON.parse(body);
        const c = { id: ++nextId, body: parsed.body };
        comments.push(c);
        res.statusCode = 201;
        res.end(JSON.stringify(c));
        return;
      }
      if (req.method === 'PATCH' && /^\/repos\/acme\/app\/issues\/comments\/\d+$/.test(url)) {
        const id = Number(url.split('/').pop());
        const parsed = JSON.parse(body);
        const c = comments.find(x => x.id === id);
        if (c) c.body = parsed.body;
        res.end(JSON.stringify(c ?? { id }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ message: 'not found' }));
    });
  });
  await new Promise<void>(resolve => ghServer.listen(0, '127.0.0.1', resolve));
  const ghPort = (ghServer.address() as any).port;
  const ghBase = `http://127.0.0.1:${ghPort}`;

  let actionEnv: Record<string, string> = {};
  try {
    const setup = await fetch(srv.base + '/api/auth/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'action@example.com', name: 'Action Owner', password: 'ActionPassw0rd!23' }) });
    assert.equal(setup.status, 200);
    const login = await fetch(srv.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'action@example.com', password: 'ActionPassw0rd!23' }) });
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const projRes = await fetch(srv.base + '/api/projects', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ name: 'Action Project', appUrl: 'https://example.com/' }) });
    assert.equal(projRes.status, 201);
    const tokRes = await fetch(srv.base + '/api/auth/tokens', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ name: 'action-test' }) });
    assert.equal(tokRes.status, 200);
    const { token } = await tokRes.json() as any;
    assert.ok(token.startsWith('dl_'));

    const patch = 'diff --git a/src/x.ts b/src/x.ts\n--- a/src/x.ts\n+++ b/src/x.ts\n@@ -1 +1,2 @@\n export const a = 1;\n+const API_KEY = "sk-live-hardcoded-secret-1234567890";\n';
    fs.writeFileSync(path.join(tmp, 'change.patch'), patch);
    const outputFile = path.join(tmp, 'output.txt');
    const summaryFile = path.join(tmp, 'summary.md');

    actionEnv = {
      'INPUT_SERVER-URL': srv.base,
      'INPUT_API-TOKEN': token,
      'INPUT_PROJECT': 'Action Project',
      'INPUT_COMMAND': 'review',
      'INPUT_DIFF-FILE': 'change.patch',
      'INPUT_FAIL-ON': 'none',
      'INPUT_POST-COMMENT': 'true',
      'INPUT_PR-NUMBER': '7',
      'INPUT_GITHUB-TOKEN': 'gh-test-token',
      'INPUT_TIMEOUT-SECONDS': '30',
      GITHUB_REPOSITORY: 'acme/app',
      GITHUB_API_URL: ghBase,
      GITHUB_WORKSPACE: tmp,
      GITHUB_OUTPUT: outputFile,
      GITHUB_STEP_SUMMARY: summaryFile,
    };

    let r = await runAction(actionEnv, tmp);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    const out1 = fs.readFileSync(outputFile, 'utf8');
    assert.match(out1, /run-id=rev_/);
    assert.match(out1, /status=completed/);
    assert.match(out1, /highest-severity=high/);
    assert.match(out1, /failed=false/);
    const summary = fs.readFileSync(summaryFile, 'utf8');
    assert.match(summary, /DryLaunch review/);
    assert.match(summary, /Hardcoded credential/);
    assert.equal(comments.length, 1, 'one PR comment posted');
    assert.ok(comments[0]!.body.includes('<!-- drylaunch-review:'), 'comment carries the update marker');
    assert.match(comments[0]!.body, /Hardcoded credential/);
    const postCall = calls.find(c => c.method === 'POST');
    assert.equal(postCall?.auth, 'Bearer gh-test-token');
    assert.equal(postCall?.url, '/repos/acme/app/issues/7/comments');

    // A second run updates the existing comment instead of creating another one.
    const outputFile2 = path.join(tmp, 'output2.txt');
    r = await runAction({ ...actionEnv, GITHUB_OUTPUT: outputFile2, 'INPUT_FAIL-ON': 'critical', 'INPUT_PROJECT': 'prj_does_not_match' }, tmp);
    assert.equal(r.code, 1, 'unknown project fails');
    assert.match(r.stderr, /was not found/);

    r = await runAction({ ...actionEnv, GITHUB_OUTPUT: outputFile2, 'INPUT_FAIL-ON': 'critical' }, tmp);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.equal(comments.length, 1, 'no duplicate comment');
    assert.ok(calls.some(c => c.method === 'PATCH' && /\/issues\/comments\/\d+$/.test(c.url)), 'existing comment updated');

    // Failing on a severity that is present exits non-zero and reports failed=true.
    const outputFile3 = path.join(tmp, 'output3.txt');
    r = await runAction({ ...actionEnv, GITHUB_OUTPUT: outputFile3, 'INPUT_FAIL-ON': 'high', 'INPUT_POST-COMMENT': 'false' }, tmp);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /Failing because findings include severity "high"/);
    assert.match(fs.readFileSync(outputFile3, 'utf8'), /failed=true/);

    // Whole-file mode works without a diff.
    fs.writeFileSync(path.join(tmp, 'secret.ts'), 'export const API_KEY = "sk-live-hardcoded-secret-1234567890";\n');
    r = await runAction({ ...actionEnv, GITHUB_OUTPUT: path.join(tmp, 'output4.txt'), 'INPUT_DIFF-FILE': '', 'INPUT_FILES': 'secret.ts', 'INPUT_POST-COMMENT': 'false' }, tmp);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.match(fs.readFileSync(path.join(tmp, 'output4.txt'), 'utf8'), /findings=[1-9]/);

    // Without diff-file or files the action generates the diff from git against base-ref.
    const gitRepo = path.join(tmp, 'gitrepo');
    fs.mkdirSync(path.join(gitRepo, 'src'), { recursive: true });
    for (const args of [['init', '-q'], ['config', 'user.email', 'test@example.com'], ['config', 'user.name', 'Test']]) {
      const g = spawnSync('git', args, { cwd: gitRepo, encoding: 'utf8' });
      assert.equal(g.status, 0, g.stderr);
    }
    fs.writeFileSync(path.join(gitRepo, 'src/x.ts'), 'export const a = 1;\n');
    assert.equal(spawnSync('git', ['add', '.'], { cwd: gitRepo }).status, 0);
    assert.equal(spawnSync('git', ['commit', '-q', '-m', 'base'], { cwd: gitRepo }).status, 0);
    fs.writeFileSync(path.join(gitRepo, 'src/x.ts'), 'export const a = 1;\nexport const API_KEY = "sk-live-hardcoded-secret-1234567890";\n');
    assert.equal(spawnSync('git', ['add', '.'], { cwd: gitRepo }).status, 0);
    assert.equal(spawnSync('git', ['commit', '-q', '-m', 'change'], { cwd: gitRepo }).status, 0);
    const outputFile5 = path.join(tmp, 'output5.txt');
    r = await runAction({
      ...actionEnv, GITHUB_WORKSPACE: gitRepo, GITHUB_OUTPUT: outputFile5,
      'INPUT_DIFF-FILE': '', 'INPUT_FILES': '', 'INPUT_BASE-REF': 'HEAD~1', 'INPUT_POST-COMMENT': 'false',
    }, gitRepo);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.match(fs.readFileSync(outputFile5, 'utf8'), /findings=[1-9]/);
  } finally {
    await srv.close();
    await new Promise<void>(resolve => ghServer.close(() => resolve()));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});