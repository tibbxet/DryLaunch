#!/usr/bin/env node
/*
 * DryLaunch Review GitHub Action runner — dependency-free Node 20 script.
 *
 * Reads action inputs from INPUT_* environment variables, asks a running DryLaunch server to
 * review a pull request diff (or whole files), polls the review run to completion, writes a job
 * summary, optionally posts/updates a pull request comment and fails when findings reach fail-on.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];
const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'timed_out', 'interrupted']);

function input(name, fallback = '') {
  const upper = name.toUpperCase();
  const raw = process.env[`INPUT_${upper}`] ?? process.env[`INPUT_${upper.replace(/-/g, '_')}`];
  return raw === undefined || raw === '' ? fallback : String(raw);
}
function boolInput(name, fallback = false) {
  const v = input(name, fallback ? 'true' : 'false').trim().toLowerCase();
  return v === 'true' || v === '1' || v === 'yes';
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function log(msg) { console.log(`[drylaunch] ${msg}`); }
function warn(msg) { console.warn(`[drylaunch] WARN: ${msg}`); }

function readJsonFile(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

function detectPrNumber() {
  const explicit = input('pr-number');
  if (explicit && /^\d+$/.test(explicit.trim())) return Number(explicit.trim());
  if (process.env.GITHUB_EVENT_PATH) {
    const payload = readJsonFile(process.env.GITHUB_EVENT_PATH);
    const n = payload?.pull_request?.number ?? (payload?.issue?.pull_request ? payload?.issue?.number : undefined);
    if (Number.isFinite(Number(n)) && Number(n) > 0) return Number(n);
  }
  const ref = process.env.GITHUB_REF || '';
  const m = ref.match(/^refs\/pull\/(\d+)\//);
  if (m) return Number(m[1]);
  return null;
}

function git(args, cwd) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function generateDiff({ diffFile, baseRef, workspace }) {
  if (diffFile) {
    const resolved = path.resolve(workspace, diffFile);
    if (!fs.existsSync(resolved)) throw new Error(`diff-file not found: ${diffFile}`);
    return fs.readFileSync(resolved, 'utf8');
  }
  const inferredBase = baseRef || (process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : '');
  if (inferredBase) {
    let r = git(['diff', '--no-color', '--find-renames', `${inferredBase}...HEAD`], workspace);
    if (r.status !== 0) {
      throw new Error(`git diff against "${inferredBase}" failed: ${(r.stderr || '').trim() || 'unknown git error'}. ` +
        'Use actions/checkout with fetch-depth: 0, pass base-ref, or provide diff-file.');
    }
    return r.stdout || '';
  }
  let r = git(['diff', '--no-color', '--find-renames', 'HEAD~1', 'HEAD'], workspace);
  if (r.status === 0) return r.stdout || '';
  r = git(['show', '--format=', '--patch', '--no-color', 'HEAD'], workspace);
  if (r.status === 0) return r.stdout || '';
  throw new Error('Could not generate a diff. Pass diff-file, base-ref, or files.');
}

function readFilesInput(workspace) {
  const raw = input('files');
  if (!raw.trim()) return [];
  const paths = raw.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
  return paths.map((p) => {
    const resolved = path.resolve(workspace, p);
    if (!fs.existsSync(resolved)) throw new Error(`File listed in "files" was not found: ${p}`);
    return { path: p.replace(/^\.\//, ''), content: fs.readFileSync(resolved, 'utf8') };
  });
}

async function api(serverUrl, token, method, apiPath, body) {
  let res;
  try {
    res = await fetch(`${serverUrl}${apiPath}`, {
      method,
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    throw new Error(`Could not reach DryLaunch at ${serverUrl}: ${e?.cause?.code ?? e?.message ?? e}`);
  }
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = text; }
  if (!res.ok) {
    const message = data?.error?.message ?? (typeof data === 'string' ? data.slice(0, 300) : res.statusText);
    throw new Error(`DryLaunch ${method} ${apiPath} failed (${res.status}): ${message}`);
  }
  return data;
}

async function resolveProject(serverUrl, token, wanted) {
  const data = await api(serverUrl, token, 'GET', '/api/projects');
  const projects = Array.isArray(data.projects) ? data.projects : [];
  const needle = wanted.trim().toLowerCase();
  const match = projects.find((p) => p.id === wanted) ||
    projects.find((p) => String(p.name ?? '').trim().toLowerCase() === needle) ||
    projects.find((p) => String(p.slug ?? '').trim().toLowerCase() === needle);
  if (!match) {
    const names = projects.map((p) => `${p.name} (${p.id})`).join(', ') || '(none)';
    throw new Error(`DryLaunch project "${wanted}" was not found. Available projects: ${names}. Pass the project ID or exact name in the "project" input.`);
  }
  return match;
}

function escapeCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function highestSeverity(findings) {
  let best = null;
  for (const f of findings) {
    const sev = String(f.severity ?? '').toLowerCase();
    if (!(sev in SEVERITY_RANK)) continue;
    if (best === null || SEVERITY_RANK[sev] < SEVERITY_RANK[best]) best = sev;
  }
  return best ?? 'none';
}

function renderMarkdown(run, { serverUrl, projectName, marker }) {
  const findings = Array.isArray(run.findings) ? run.findings : [];
  const mode = run.job?.result?.mode ?? run.job?.result?.analysisMode ?? 'static';
  const out = [];
  out.push(`## DryLaunch ${escapeCell(run.command || 'review')} — ${run.status}`);
  if (marker) out.push('', `<!-- ${marker} -->`);
  out.push('');
  out.push(`**Project:** ${escapeCell(projectName)} · **Run:** [\`${run.id}\`](${serverUrl}/review/${run.id}) · **Analysis:** ${mode === 'hybrid' ? 'static + AI' : 'static'}`);
  if (run.repo || run.prNumber) out.push(`**Source:** ${escapeCell(run.repo ?? 'local')}${run.prNumber ? ` #${run.prNumber}` : ''}`);
  if (run.summary) out.push('', String(run.summary).trim());
  out.push('');
  if (findings.length) {
    out.push(`### Findings (${findings.length})`, '', '| Severity | Confidence | Location | Finding |', '| --- | --- | --- | --- |');
    for (const f of findings) {
      const loc = f.filePath ? `\`${escapeCell(f.filePath)}${f.line ? `:${f.line}` : ''}\`` : '';
      out.push(`| ${escapeCell(String(f.severity ?? '').toUpperCase())} | ${escapeCell(f.confidence)} | ${loc} | ${escapeCell(f.title)} |`);
    }
    out.push('');
    const detailed = findings.filter((f) => SEVERITY_RANK[String(f.severity ?? '').toLowerCase()] <= SEVERITY_RANK.medium).slice(0, 10);
    for (const f of detailed) {
      if (!f.description && !f.remediation) continue;
      out.push(`<details><summary><strong>${escapeCell(String(f.severity ?? '').toUpperCase())}</strong> · ${escapeCell(f.title)}</summary>`, '');
      if (f.description) out.push(String(f.description).trim(), '');
      if (f.impact) out.push(`**Impact:** ${String(f.impact).trim()}`, '');
      if (f.remediation) out.push(`**Suggested fix:** ${String(f.remediation).trim()}`, '');
      out.push('</details>', '');
    }
  } else {
    out.push('No issues were detected by the checks that ran.', '');
  }
  out.push('---', '*Generated by DryLaunch Review. Static findings are heuristic; AI findings are not confirmed until verified.*');
  return out.join('\n');
}

function setOutputs(outputs) {
  const file = process.env.GITHUB_OUTPUT;
  const lines = Object.entries(outputs).map(([k, v]) => `${k}=${String(v ?? '').replace(/[\r\n]+/g, ' ')}`);
  if (file) fs.appendFileSync(file, lines.join('\n') + '\n');
  for (const line of lines) log(`output ${line}`);
}

function appendStepSummary(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown + '\n');
}

async function postPrComment({ markdown, marker, prNumber, token }) {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) { warn('GITHUB_REPOSITORY is not set; skipping pull request comment.'); return; }
  const ghBase = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
  const headers = {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${token}`,
    'x-github-api-version': '2022-11-28',
    'user-agent': 'DryLaunch-Action/0.1',
    'content-type': 'application/json',
  };
  let existingId = null;
  try {
    const listRes = await fetch(`${ghBase}/repos/${repo}/issues/${prNumber}/comments?per_page=100`, { headers });
    if (listRes.ok) {
      const comments = await listRes.json();
      if (Array.isArray(comments)) {
        const found = comments.find((c) => typeof c?.body === 'string' && c.body.includes(marker));
        if (found?.id) existingId = found.id;
      }
    }
  } catch { /* fall through to create */ }
  const url = existingId
    ? `${ghBase}/repos/${repo}/issues/comments/${existingId}`
    : `${ghBase}/repos/${repo}/issues/${prNumber}/comments`;
  const res = await fetch(url, { method: existingId ? 'PATCH' : 'POST', headers, body: JSON.stringify({ body: markdown }) });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    warn(`Could not ${existingId ? 'update' : 'post'} pull request comment (${res.status}): ${text.slice(0, 300)}. ` +
      'For pull requests from forks the default GITHUB_TOKEN is read-only; grant pull-requests: write or pass a token in github-token.');
    return;
  }
  log(existingId ? `Updated pull request comment ${existingId}.` : 'Posted pull request comment.');
}

async function main() {
  const workspace = process.env.GITHUB_WORKSPACE || process.cwd();
  const serverUrl = input('server-url').trim().replace(/\/+$/, '');
  const token = input('api-token').trim();
  const projectInput = input('project').trim();
  if (!serverUrl) throw new Error('The "server-url" input is required.');
  if (!token) throw new Error('The "api-token" input is required (pass it from a repository secret).');
  if (!projectInput) throw new Error('The "project" input is required.');

  const command = input('command', 'review').trim().toLowerCase();
  if (!['review', 'describe', 'improve', 'ask'].includes(command)) throw new Error(`Unsupported command "${command}". Use review, describe, improve or ask.`);
  const question = input('question').trim();
  if (command === 'ask' && !question) throw new Error('The "question" input is required when command is "ask".');

  const strictness = input('strictness', 'balanced').trim().toLowerCase();
  if (!['lenient', 'balanced', 'strict'].includes(strictness)) throw new Error(`Unsupported strictness "${strictness}".`);
  const failOn = input('fail-on', 'none').trim().toLowerCase();
  if (failOn !== 'none' && !(failOn in SEVERITY_RANK)) throw new Error(`Unsupported fail-on "${failOn}". Use critical, high, medium, low or none.`);

  const project = await resolveProject(serverUrl, token, projectInput);
  log(`Using DryLaunch project ${project.name} (${project.id}) at ${serverUrl}`);

  const files = readFilesInput(workspace);
  let source;
  if (files.length) {
    source = { kind: 'local', repoName: process.env.GITHUB_REPOSITORY || undefined, files };
  } else {
    const diff = generateDiff({ diffFile: input('diff-file').trim(), baseRef: input('base-ref').trim(), workspace });
    if (!diff.trim()) {
      log('No changes to review; skipping.');
      const outputs = { 'run-id': '', status: 'skipped', findings: 0, 'highest-severity': 'none', failed: 'false' };
      setOutputs(outputs);
      appendStepSummary('## DryLaunch Review — skipped\n\nNo changes were found to review.');
      return;
    }
    source = { kind: 'local', repoName: process.env.GITHUB_REPOSITORY || undefined, diff };
    log(`Collected a ${Buffer.byteLength(diff, 'utf8')} byte diff.`);
  }

  const created = await api(serverUrl, token, 'POST', '/api/review/commands', {
    projectId: project.id, command, question: question || undefined,
    title: process.env.GITHUB_EVENT_NAME === 'pull_request' ? `PR review (${process.env.GITHUB_HEAD_REF || process.env.GITHUB_REF || 'pull request'})` : undefined,
    config: { strictness }, source,
  });
  const runId = created?.run?.id;
  if (!runId) throw new Error('DryLaunch did not return a review run ID.');
  log(`Started ${command} run ${runId}; waiting for completion…`);

  const timeoutSeconds = Math.max(10, Number(input('timeout-seconds', '600')) || 600);
  const started = Date.now();
  let run;
  for (;;) {
    const data = await api(serverUrl, token, 'GET', `/api/review/runs/${runId}`);
    run = data.run;
    if (!run) throw new Error(`Review run ${runId} disappeared.`);
    if (TERMINAL.has(run.status)) break;
    if (Date.now() - started > timeoutSeconds * 1000) {
      throw new Error(`Timed out after ${timeoutSeconds}s waiting for review run ${runId} (last status: ${run.status}). ` +
        `Check the run at ${serverUrl}/review/${runId} or increase timeout-seconds.`);
    }
    await sleep(1000);
  }

  const findings = Array.isArray(run.findings) ? run.findings : [];
  const highest = highestSeverity(findings);
  const thresholdHit = failOn !== 'none' && findings.some((f) => {
    const sev = String(f.severity ?? '').toLowerCase();
    return sev in SEVERITY_RANK && SEVERITY_RANK[sev] <= SEVERITY_RANK[failOn];
  });
  const failed = run.status !== 'completed' || thresholdHit;
  const outputs = { 'run-id': run.id, status: run.status, findings: findings.length, 'highest-severity': highest, failed: String(failed) };

  const marker = `drylaunch-review:${run.projectId}`;
  const commentMarkdown = renderMarkdown(run, { serverUrl, projectName: project.name, marker });
  const summaryMarkdown = renderMarkdown(run, { serverUrl, projectName: project.name });
  appendStepSummary(summaryMarkdown);

  log(`Run ${run.id} finished with status ${run.status}; ${findings.length} finding(s), highest severity: ${highest}.`);
  if (run.job?.error && run.status !== 'completed') console.error(`[drylaunch] Job error: ${run.job.error}`);
  for (const f of findings.slice(0, 30)) {
    log(`  ${String(f.severity).toUpperCase().padEnd(8)} ${f.confidence ?? ''} ${f.title}${f.filePath ? ` (${f.filePath}${f.line ? `:${f.line}` : ''})` : ''}`);
  }

  if (boolInput('post-comment', true)) {
    const prNumber = detectPrNumber();
    const ghToken = input('github-token', process.env.GITHUB_TOKEN || '');
    if (prNumber && ghToken) {
      try { await postPrComment({ markdown: commentMarkdown, marker, prNumber, token: ghToken }); }
      catch (e) { warn(`Could not post pull request comment: ${e?.message ?? e}`); }
    } else if (!prNumber) {
      log('No pull request number detected; skipping pull request comment.');
    }
  }

  setOutputs(outputs);

  if (run.status !== 'completed') {
    console.error(`[drylaunch] Review run ${run.id} ended with status ${run.status}. See ${serverUrl}/review/${run.id}`);
    process.exitCode = 1;
    return;
  }
  if (thresholdHit) {
    console.error(`[drylaunch] Failing because findings include severity "${failOn}" or higher (highest: ${highest}).`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(`[drylaunch] ERROR: ${e?.message ?? e}`);
  process.exitCode = 1;
});