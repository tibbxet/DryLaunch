import { all, get, insert } from '../db.ts';
import { id, now, parseJson } from '../util.ts';
import { SEVERITY_ORDER, type Severity } from '@drylaunch/shared';
import { reportDTO } from '../engines/community/index.ts';
import { httpError } from './helpers.ts';

const MODULE_LABELS: Record<string, string> = { review: 'Review', ghost: 'Ghost Users', security: 'Security', community: 'Community', platform: 'Platform' };

function mdEscape(s: unknown): string {
  return String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').slice(0, 400);
}

/**
 * Build a cross-module unified report from the shared foundation: findings, evidence, job
 * outcomes and the latest module reports. The report focuses on evidence-backed findings and
 * states uncertainty explicitly instead of inventing a score.
 */
export function createUnifiedReport(projectId: string, opts: { title?: string; includeModules?: string[] } = {}) {
  const project = get<any>('SELECT * FROM projects WHERE id=?', projectId);
  if (!project) throw httpError('Project not found', 404, 'project_not_found');
  const modules = ['review', 'ghost', 'security', 'community'];
  const included = opts.includeModules?.length ? modules.filter(m => opts.includeModules!.includes(m)) : modules;

  const findings = all<any>(`SELECT * FROM findings WHERE project_id=? ORDER BY created_at DESC LIMIT 2000`, projectId)
    .map(f => ({ ...f, evidenceIds: parseJson<string[]>(f.evidence_ids_json, []) }))
    .sort((a, b) => (SEVERITY_ORDER[a.severity as Severity] ?? 9) - (SEVERITY_ORDER[b.severity as Severity] ?? 9));
  const evidenceCount = get<any>('SELECT COUNT(*) as n FROM evidence WHERE project_id=?', projectId)?.n ?? 0;
  const jobs = all<any>('SELECT id, module, type, status, created_at, finished_at, message FROM jobs WHERE project_id=? ORDER BY created_at DESC LIMIT 200', projectId);
  const jobCounts = jobs.reduce((acc: Record<string, number>, j: any) => { acc[j.status] = (acc[j.status] ?? 0) + 1; return acc; }, {});

  const moduleData: Record<string, any> = {};
  for (const m of included) {
    const report = get<any>("SELECT * FROM reports WHERE project_id=? AND module=? AND type NOT IN ('unified','community_comparison') ORDER BY created_at DESC LIMIT 1", projectId, m);
    const content = report ? parseJson<any>(report.content_json, {}) : null;
    const mFindings = findings.filter(f => f.module === m);
    moduleData[m] = {
      hasReport: Boolean(report), reportId: report?.id ?? null, reportTitle: report?.title ?? null, reportDate: report?.created_at ?? null,
      summary: report?.summary ?? null,
      findingCounts: mFindings.reduce((acc: Record<string, number>, f) => { acc[f.severity] = (acc[f.severity] ?? 0) + 1; return acc; }, {}),
      findingsCount: mFindings.length,
      content,
    };
  }

  const countsBySeverity = findings.reduce((acc: Record<string, number>, f) => { acc[f.severity] = (acc[f.severity] ?? 0) + 1; return acc; }, {} as Record<string, number>);
  const confirmedHigh = findings.filter(f => ['critical', 'high'].includes(f.severity) && f.confidence === 'confirmed');
  const byModuleCounts = modules.map(m => {
    const fs = findings.filter(f => f.module === m);
    return { module: m, total: fs.length, critical: fs.filter(f => f.severity === 'critical').length, high: fs.filter(f => f.severity === 'high').length, medium: fs.filter(f => f.severity === 'medium').length, low: fs.filter(f => f.severity === 'low').length, info: fs.filter(f => f.severity === 'info').length, statuses: summarizeStatuses(fs) };
  });
  const openFindings = findings.filter(f => !['fixed', 'rejected'].includes(f.status));
  const recs = all<any>('SELECT * FROM recommendations WHERE project_id=? ORDER BY created_at DESC LIMIT 100', projectId);

  const title = (opts.title ?? '').trim().slice(0, 200) || `Unified launch-readiness report — ${project.name}`;
  const generatedAt = now();
  const content = {
    type: 'unified', projectId, title, generatedAt,
    project: { id: project.id, name: project.name, description: project.description, appUrl: project.app_url, repoUrl: project.repo_url, environment: project.environment },
    includedModules: included,
    totals: { findings: findings.length, open: openFindings.length, confirmedHigh: confirmedHigh.length, evidence: evidenceCount, jobs: jobs.length, jobCounts, reports: modules.reduce((n, m) => n + (moduleData[m]?.hasReport ? 1 : 0), 0) },
    countsBySeverity, byModule: byModuleCounts,
    findings: findings.slice(0, 400).map(f => ({
      id: f.id, module: f.module, title: f.title, severity: f.severity, confidence: f.confidence, status: f.status, category: f.category,
      filePath: f.file_path, line: f.line, endpoint: f.endpoint, description: f.description.slice(0, 1500), impact: f.impact, remediation: f.remediation,
      evidenceIds: f.evidenceIds, createdAt: f.created_at, jobId: f.job_id,
    })),
    modules: moduleData,
    recommendations: recs.map(r => ({ id: r.id, title: r.title, description: r.description, priority: r.priority, status: r.status, module: r.module })),
    limitations: [
      'This unified report aggregates what each module actually recorded; nothing is invented or averaged into a single readiness score.',
      'Only findings marked "confirmed" have direct evidence from a real test (browser signal, HTTP response, or deterministic diff check). "likely" and "potential" findings are leads that require verification.',
      'Community simulations are synthetic behavioral model outputs, not real customer research. Security assessments only cover the explicitly authorized scope and executed techniques.',
    ],
  };

  const L: string[] = [];
  L.push(`# ${title}`, '', `Generated ${generatedAt} for **${project.name}**.`, '');
  L.push('## Executive summary', '');
  L.push(`DryLaunch modules recorded **${findings.length}** finding(s) across ${included.length} module(s): ${['critical', 'high', 'medium', 'low', 'info'].map(s => `${countsBySeverity[s] ?? 0} ${s}`).join(', ')}. **${openFindings.length}** remain open or in progress. **${confirmedHigh.length}** critical/high finding(s) are confirmed by direct evidence. Evidence items stored: ${evidenceCount}. All-time jobs: ${jobs.length} (${Object.entries(jobCounts).map(([k, v]) => `${v} ${k}`).join(', ') || 'none'}).`, '');
  if (confirmedHigh.length) {
    L.push('**Priority attention — confirmed critical/high findings:**', '');
    for (const f of confirmedHigh.slice(0, 12)) L.push(`- **[${String(f.severity).toUpperCase()}] ${mdEscape(f.title)}** (${MODULE_LABELS[f.module] ?? f.module}${f.file_path ? `, \`${mdEscape(f.file_path)}${f.line ? ':' + f.line : ''}\`` : ''}${f.endpoint ? `, ${mdEscape(f.endpoint)}` : ''}) — ${mdEscape(f.description.slice(0, 240))}`);
    L.push('');
  }
  L.push('## Findings by module', '', '| Module | Total | Critical | High | Medium | Low | Info | Ready to verify | Fixed |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const m of byModuleCounts) L.push(`| ${MODULE_LABELS[m.module] ?? m.module} | ${m.total} | ${m.critical} | ${m.high} | ${m.medium} | ${m.low} | ${m.info} | ${(m.statuses.needs_verification ?? 0) + (m.statuses.open ?? 0)} | ${m.statuses.fixed ?? 0} |`);
  L.push('', '## Module summaries', '');
  for (const m of included) {
    const d = moduleData[m];
    L.push(`### ${MODULE_LABELS[m] ?? m}`, '');
    if (!d.hasReport) { L.push(`No ${MODULE_LABELS[m] ?? m} report has been generated yet. Findings recorded: ${d.findingsCount}.`, ''); continue; }
    L.push(`Latest report: **${mdEscape(d.reportTitle)}** (${d.reportDate}).`, '', d.summary ? mdEscape(d.summary) : 'No summary text.', '');
    if (m === 'review' && d.content) {
      L.push(`Reviewed ${d.content.filesReviewed ?? d.content.files ?? 'n/a'} file(s); mode: ${d.content.mode ?? 'n/a'}.`, '');
    } else if (m === 'ghost' && d.content) {
      L.push(`Browser sessions: ${d.content.runs ?? 'n/a'}; objectives met: ${d.content.goalsMet ?? 'n/a'}.`, '');
    } else if (m === 'security' && d.content) {
      L.push(`Techniques executed: ${(d.content.coverage?.executed ?? d.content.techniques ?? []).join(', ') || 'see report'}. Positive controls verified: ${(d.content.positives ?? []).length}.`, '');
    } else if (m === 'community' && d.content?.metrics) {
      const mt = d.content.metrics;
      L.push(`Simulated population: ${d.content.populationSize ?? 'n/a'}; conversion (of aware): ${mt.conversionRate}%; advocacy (of aware): ${mt.advocacyRate}%; churn: ${mt.churnRate}%; NPS-like: ${mt.npsLike}; awareness: ${mt.awarenessRate}%. ${d.content.partial ? '**This run was partial/stopped.**' : ''} Synthetic simulation output — not real market data.`, '');
    }
  }
  if (findings.length) {
    L.push('## Findings detail', '', '| Severity | Confidence | Module | Status | Finding | Location |', '|---|---|---|---|---|---|');
    for (const f of findings.slice(0, 120)) {
      const loc = f.file_path ? `${f.file_path}${f.line ? ':' + f.line : ''}` : f.endpoint ?? '';
      L.push(`| ${f.severity} | ${f.confidence} | ${MODULE_LABELS[f.module] ?? f.module} | ${f.status} | ${mdEscape(f.title)} | ${mdEscape(loc)} |`);
    }
    L.push('');
    const detailed = confirmedHigh.slice(0, 12);
    if (detailed.length) {
      L.push('### Confirmed critical/high findings detail', '');
      for (const f of detailed) {
        L.push(`#### [${String(f.severity).toUpperCase()}] ${mdEscape(f.title)}`, '', `- **Module:** ${MODULE_LABELS[f.module] ?? f.module} · **Status:** ${f.status} · **Found:** ${f.created_at}`, f.file_path ? `- **File:** \`${mdEscape(f.file_path)}${f.line ? ':' + f.line : ''}\`` : f.endpoint ? `- **Endpoint:** ${mdEscape(f.endpoint)}` : '', '', mdEscape(f.description), '');
        if (f.impact) L.push(`**Impact:** ${mdEscape(f.impact)}`, '');
        if (f.remediation) L.push(`**Suggested remediation:** ${mdEscape(f.remediation)}`, '');
        if (f.evidenceIds.length) L.push(`Evidence: ${f.evidenceIds.map((e: string) => `\`${e}\``).join(', ')}`, '');
      }
    }
  }
  if (recs.length) {
    L.push('## Recommendations', '');
    for (const r of recs.slice(0, 40)) L.push(`- **[${String(r.priority).toUpperCase()}] ${mdEscape(r.title)}** (${MODULE_LABELS[r.module] ?? r.module}, ${r.status}) — ${mdEscape(r.description)}`);
    L.push('');
  }
  L.push('## Limitations & method', '');
  for (const l of content.limitations) L.push(`- ${l}`);
  L.push('', '---', `Generated by DryLaunch unified reporting from project \`${projectId}\` at ${generatedAt}.`);
  const markdown = L.join('\n');
  const summary = `${findings.length} finding(s) across ${included.length} module(s): ${countsBySeverity.critical ?? 0} critical, ${countsBySeverity.high ?? 0} high, ${countsBySeverity.medium ?? 0} medium, ${countsBySeverity.low ?? 0} low, ${countsBySeverity.info ?? 0} info; ${openFindings.length} open. ${confirmedHigh.length} confirmed critical/high.`;
  const repId = id('rep');
  insert('reports', { id: repId, project_id: projectId, module: 'platform', job_id: null, title, type: 'unified', summary: summary.slice(0, 1200), content_json: JSON.stringify(content), markdown, created_at: generatedAt });
  return reportDTO(get<any>('SELECT * FROM reports WHERE id=?', repId));
}

function summarizeStatuses(findings: any[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of findings) out[f.status] = (out[f.status] ?? 0) + 1;
  return out;
}
