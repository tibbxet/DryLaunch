import { opinionLabel } from './data.ts';
import { pct, round1, type OfferAnalysis } from './model.ts';

export interface ReportExtras {
  discussions: any[]; quotes: any[]; segments: any[]; objections: { label: string; count: number }[]; reasons: { label: string; count: number }[];
  relationshipsCount: number; peopleCount: number; frictionLabels?: { label: string; count: number }[]; aiExecutive?: string | null; partial?: boolean;
}

export interface SegmentMetric {
  segment: string; count: number; averageAge: number; aware: number; awarenessRate: number; trial: number; converted: number; conversionRate: number;
  advocates: number; churned: number; avgOpinion: number; avgTrust: number; avgRecommend: number | null; topObjection: { label: string; count: number } | null; topReason: string | null;
}

export interface Metrics {
  total: number; awareCount: number; unawareCount: number; trialCount: number; converted: number; churned: number; advocates: number; detractors: number;
  awarenessRate: number; trialRate: number; conversionRate: number; trialToAdoptionRate: number; advocacyRate: number; detractorRate: number; churnRate: number;
  npsLike: number | null; avgOpinion: number; avgTrust: number; avgRecommend: number | null; recommendCounts: number[];
  funnel: Record<string, number>; segments: SegmentMetric[]; objections: { label: string; count: number }[]; reasons: { label: string; count: number }[];
}

function topCounts(map: Map<string, number>, limit: number): { label: string; count: number }[] {
  return [...map.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, limit);
}

export function computeMetrics(rows: any[], offer: OfferAnalysis): Metrics {
  void offer;
  const total = rows.length;
  const stateCount: Record<string, number> = {};
  const objMap = new Map<string, number>(); const reasonMap = new Map<string, number>();
  const segMap = new Map<string, { rows: any[]; obj: Map<string, number>; reason: Map<string, number> }>();
  const recCounts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  let awareCount = 0; let trialCount = 0; let converted = 0; let churned = 0; let advocates = 0; let detractors = 0;
  let opinionSum = 0; let trustSum = 0; let recSum = 0; let recN = 0; let promoters = 0; let npsDetractors = 0;
  for (const r of rows) {
    const st = JSON.parse(r.state_json || '{}');
    const state = r.adoption_state as string; const stage = r.adoption_stage as string;
    stateCount[state] = (stateCount[state] ?? 0) + 1;
    const aware = r.awareness >= 15;
    if (aware) {
      awareCount++; opinionSum += r.opinion_score; trustSum += r.trust_score;
      const rec = typeof st.wouldRecommend === 'number' ? st.wouldRecommend : null;
      if (rec !== null) { recCounts[Math.max(0, Math.min(10, Math.round(rec)))]++; recSum += rec; recN++; if (rec >= 9) promoters++; if (rec <= 6) npsDetractors++; }
      for (const o of (Array.isArray(st.objections) ? st.objections : [])) objMap.set(String(o), (objMap.get(String(o)) ?? 0) + 1);
      for (const x of (Array.isArray(st.reasons) ? st.reasons : [])) reasonMap.set(String(x), (reasonMap.get(String(x)) ?? 0) + 1);
      if ((st.trialAt ?? null) !== null || stage === 'trial' || stage === 'adopted' || stage === 'retained' || stage === 'churned') trialCount++;
      const isConverted = ['adopted', 'active', 'advocate'].includes(state);
      if (isConverted) converted++;
      if (state === 'churned') churned++;
      if (state === 'advocate') advocates++;
      if (state === 'detractor') detractors++;
    } else { if (st.trialAt !== null && st.trialAt !== undefined) trialCount++; if (state === 'churned') churned++; }
    const segKey = r.segment || 'Unclassified';
    if (!segMap.has(segKey)) segMap.set(segKey, { rows: [], obj: new Map(), reason: new Map() });
    const seg = segMap.get(segKey)!; seg.rows.push({ r, st, aware });
    if (aware) { for (const o of (Array.isArray(st.objections) ? st.objections : [])) seg.obj.set(String(o), (seg.obj.get(String(o)) ?? 0) + 1); for (const x of (Array.isArray(st.reasons) ? st.reasons : [])) seg.reason.set(String(x), (seg.reason.get(String(x)) ?? 0) + 1); }
  }
  const segments: SegmentMetric[] = [...segMap.entries()].map(([segment, g]) => {
    const n = g.rows.length; const aware = g.rows.filter(x => x.aware); const a = aware.length;
    const conv = g.rows.filter(x => ['adopted', 'active', 'advocate'].includes(x.r.adoption_state)).length;
    const adv = g.rows.filter(x => x.r.adoption_state === 'advocate').length;
    const ch = g.rows.filter(x => x.r.adoption_state === 'churned').length;
    const trial = g.rows.filter(x => x.aware && (x.st.trialAt != null || ['trial', 'adopted', 'retained', 'churned'].includes(x.r.adoption_stage) || ['trial', 'adopted', 'active', 'advocate', 'churned'].includes(x.r.adoption_state))).length;
    const recs = aware.map(x => x.st.wouldRecommend).filter((v: any) => typeof v === 'number');
    const avgOpinion = a ? round1(aware.reduce((s, x) => s + x.r.opinion_score, 0) / a) : 0;
    const avgTrust = a ? round1(aware.reduce((s, x) => s + x.r.trust_score, 0) / a) : 0;
    return {
      segment, count: n, averageAge: round1(g.rows.reduce((s, x) => s + x.r.age, 0) / Math.max(1, n)), aware: a, awarenessRate: pct(a / Math.max(1, n)), trial, converted: conv,
      conversionRate: pct(conv / Math.max(1, a)), advocates: adv, churned: ch, avgOpinion, avgTrust, avgRecommend: recs.length ? round1(recs.reduce((s: number, v: number) => s + v, 0) / recs.length) : null,
      topObjection: topCounts(g.obj, 1)[0] ?? null, topReason: topCounts(g.reason, 1)[0]?.label ?? null,
    };
  }).sort((a, b) => b.conversionRate - a.conversionRate || b.count - a.count);
  const trialAmongAware = rows.filter(r => r.awareness >= 15);
  const trialCountClean = trialAmongAware.filter(r => { const st = JSON.parse(r.state_json || '{}'); return st.trialAt !== null && st.trialAt !== undefined; }).length;
  const trials = Math.max(trialCount, trialCountClean);
  const funnel = {
    unaware: stateCount['unaware'] ?? 0, aware: (stateCount['aware'] ?? 0) + (stateCount['considering'] ?? 0) + (stateCount['trial'] ?? 0) + converted + churned + (stateCount['detractor'] ?? 0),
    considering: stateCount['considering'] ?? 0, trial: stateCount['trial'] ?? 0, adoptedOrActive: (stateCount['adopted'] ?? 0) + (stateCount['active'] ?? 0), advocates, churned,
    detractors: stateCount['detractor'] ?? 0, converted, retainedOrActive: converted, trialStarted: trials,
  };
  return {
    total, awareCount, unawareCount: total - awareCount, trialCount: trials, converted, churned, advocates, detractors,
    awarenessRate: pct(awareCount / Math.max(1, total)), trialRate: pct(trials / Math.max(1, total)), conversionRate: pct(converted / Math.max(1, awareCount)),
    trialToAdoptionRate: pct(converted / Math.max(1, trials)), advocacyRate: pct(advocates / Math.max(1, awareCount)), detractorRate: pct(detractors / Math.max(1, awareCount)),
    churnRate: pct(churned / Math.max(1, converted + churned)),
    npsLike: recN ? Math.round(pct(promoters / recN) - pct(npsDetractors / recN)) : null,
    avgOpinion: awareCount ? round1(opinionSum / awareCount) : 0, avgTrust: awareCount ? round1(trustSum / awareCount) : 0,
    avgRecommend: recN ? round1(recSum / recN) : null, recommendCounts: recCounts, funnel, segments,
    objections: topCounts(objMap, 12), reasons: topCounts(reasonMap, 12),
  };
}

export interface BuildReportArgs {
  simId: string; row: any; config: any; seed: string; populationSize: number; ctrlCount: number; offer: OfferAnalysis; answers: Record<string, string>;
  research: any; ghost: any; stages: any[]; ctrls: any[]; extras: ReportExtras; ai: any; durationMs: number; partial: boolean; cancelled: boolean; failure: string | null;
}

function buildRecommendations(offer: OfferAnalysis, metrics: Metrics, extras: ReportExtras, ghost: any): { priority: 'high' | 'medium' | 'low'; title: string; detail: string; basis: string }[] {
  const recs: { priority: 'high' | 'medium' | 'low'; title: string; detail: string; basis: string }[] = [];
  const add = (priority: 'high' | 'medium' | 'low', title: string, detail: string, basis: string) => { if (!recs.some(r => r.title === title)) recs.push({ priority, title, detail, basis }); };
  const aware = Math.max(1, metrics.awareCount);
  if (metrics.awareCount === 0) add('high', 'Rethink distribution before launch', 'No modelled channel reached the target audience. Pick one or two channels where the primary segments already pay attention, run a small real test, and measure reach before committing to a launch date.', 'Awareness 0% across modelled channels');
  else if (metrics.awarenessRate < 35) add('medium', 'Narrow the launch to channels that actually reach your audience', `Only ${metrics.awarenessRate}% of the modelled population became aware through the planned channels. Concentrate effort on the channels where the strongest segments already spend time instead of spreading thinly.`, `Awareness ${metrics.awarenessRate}%`);
  if (offer.qualityGaps.length) add(offer.clarity < 0.6 ? 'high' : 'medium', 'Sharpen the promise before driving more traffic', `Fix the brief gaps: ${offer.qualityGaps.join(' ')} Rewrite the landing page as: who it is for, the concrete outcome, how it works in three steps, and what it costs.`, `Brief clarity ${Math.round(offer.clarity * 100)}%`);
  const topObj = metrics.objections[0];
  if (topObj && topObj.count / aware >= 0.12) {
    const isPrice = /price|pricing|cost|expensive|pay/i.test(topObj.label);
    const isTrust = /trust|skeptic|proof|evidence|hype|review/i.test(topObj.label);
    if (isPrice) add('high', 'Make pricing and value legible', `The leading barrier (${topObj.count} mentions) is "${topObj.label}". Show a simple price with a low-risk entry (free tier or short trial), state what is included, and anchor the price against the cost of the status quo.`, `Barrier "${topObj.label}" cited by ${pct(topObj.count / aware)}% of aware personas`);
    else if (isTrust) add('high', 'Replace claims with proof', `The leading barrier (${topObj.count} mentions) is "${topObj.label}". Add specific, verifiable proof: source-backed numbers, real screenshots or a short demo, transparent limitations, and third-party or peer evidence.`, `Barrier "${topObj.label}" cited by ${pct(topObj.count / aware)}% of aware personas`);
    else if (/unclear|fit|needs|vague/i.test(topObj.label)) add('high', 'Make the value and audience unmistakable', `The leading barrier (${topObj.count} mentions) is "${topObj.label}". Lead with one concrete use case for a named audience and show the outcome in the first screen; remove features and language that do not serve that job.`, `Barrier "${topObj.label}" cited by ${pct(topObj.count / aware)}% of aware personas`);
    else add('medium', `Answer the top objection: ${topObj.label}`, `${topObj.count} of ${aware} aware personas (${pct(topObj.count / aware)}%) raised "${topObj.label}". Address it directly on the landing page and during onboarding, then re-run the simulation to check whether the share falls.`, `Barrier cited by ${pct(topObj.count / aware)}% of aware personas`);
  }
  if (ghost?.enabled && ghost?.status === 'completed' && ghost.frictionFactor > 0) add('high', 'Fix the real browser friction found by Ghost Users', `The real Ghost Users run recorded ${ghost.signals.pageErrors} page error(s), ${ghost.signals.failedRequests} failed request(s), ${ghost.signals.httpErrors} HTTP error(s) and ${ghost.signals.uxErrors} visible error state(s)${ghost.goalMet === false ? ', and did not observe a clear success state for the objective' : ''}. Reproduce the attached evidence, fix the defects, then re-run both Ghost Users and this simulation to see the adoption impact.`, `Ghost Users run ${ghost.runId}: friction factor ${ghost.frictionFactor}`);
  else if (ghost?.enabled && ghost?.status !== 'completed') add('medium', 'Re-run the Ghost Users probe before drawing UX conclusions', `The requested real browser probe did not complete (${ghost.note || 'unknown reason'}), so the simulation used only modelled friction. Run a Ghost Users test against the live flow and attach it to a new simulation.`, 'Ghost Users evidence missing or incomplete');
  if (metrics.churnRate >= 22 && metrics.converted + metrics.churned >= 5) add(metrics.churnRate >= 40 ? 'high' : 'medium', 'Earn the second week: onboarding and habit', `${metrics.churnRate}% of converted or trial personas lapsed within two weeks. Shorten time-to-first-value, send one focused activation nudge tied to the core job, and review pricing after the first billing moment.`, `Churn ${metrics.churnRate}% among ${metrics.converted + metrics.churned} converted/trial personas`);
  const best = metrics.segments.filter(s => s.aware >= 3).sort((a, b) => b.conversionRate - a.conversionRate)[0];
  if (best && best.conversionRate >= 30) add('low', `Lead with ${best.segment}`, `${best.segment} converted best in the simulation (${best.conversionRate}% of aware, average opinion ${best.avgOpinion}). Build the launch message and first channel test around their language, top reason ("${best.topReason ?? 'value'}") and objections.`, `Segment conversion ${best.conversionRate}%`);
  if (extras?.partial) add('medium', 'Re-run the simulation to completion', 'This run ended early, so results are partial and should not be used as a launch verdict. Start a new simulation with the same configuration once the underlying issue is resolved.', 'Partial run');
  add('low', 'Validate the top assumptions with real people', `Before treating this simulation as evidence, test its biggest assumptions with 5–8 real people from the target audience: ${(extras as any)?.assumptions?.slice(0, 2).map((a: any) => a.claim).join(' ') || 'willingness to pay, channel reach and problem urgency'}. Simulated personas are a planning tool, not a substitute for real customer research.`, 'Simulation method');
  return recs.slice(0, 8);
}

function buildExecutiveSummary(offer: OfferAnalysis, metrics: Metrics, extras: ReportExtras, ghost: any, populationSize: number, aiExecutive: string | null | undefined): string {
  const topObj = metrics.objections[0]?.label;
  const topReason = metrics.reasons[0]?.label;
  const base = `DryLaunch simulated ${populationSize} distinct personas for ${offer.productName} across eight stages (interview → research → population → pre-launch → launch day → evaluation → social spread → retention). ${metrics.awarenessRate}% of the population became aware through the modelled channels; among aware personas, ${metrics.trialRate}% of the total population started a trial, ${metrics.conversionRate}% adopted, ${metrics.advocacyRate}% became advocates and ${metrics.churnRate}% of converted or trial personas lapsed within two weeks. The NPS-like score among aware personas was ${metrics.npsLike === null ? 'not available' : metrics.npsLike}. ${topReason ? `The most cited reason to adopt was "${topReason}". ` : ''}${topObj ? `The most cited barrier was "${topObj}". ` : ''}${ghost?.enabled && ghost?.status === 'completed' ? `A real Ghost Users browser run contributed friction evidence (factor ${ghost.frictionFactor}). ` : ''}This is a model-driven simulation of synthetic personas${extras?.quotes?.some((q: any) => q.aiEnriched) ? ', with selective AI voice enrichment clearly labelled' : ''}; it is directional input, not a survey of real customers.`;
  return aiExecutive ? `${aiExecutive}\n\n${base}` : base;
}

export function buildReportContent(args: BuildReportArgs): any {
  const { simId, row, config, seed, populationSize, ctrlCount, offer, answers, research, ghost, stages, ctrls, extras, ai, durationMs, partial, cancelled, failure } = args;
  const rows = ctrls.flatMap((c: any) => c.people.map((p: any) => ({
    awareness: p.awareness, adoption_state: p.adoptionState, adoption_stage: p.adoptionStage, opinion_score: p.opinionScore, trust_score: p.trustScore,
    segment: p.segmentLabel, age: p.age, ordinal: p.ordinal, state_json: JSON.stringify({ wouldRecommend: p.wouldRecommend, reasons: p.reasons, objections: p.objections, trialAt: p.trialAt }),
  })));
  const metrics: Metrics = computeMetrics(rows, offer);
  const recommendations = buildRecommendations(offer, metrics, extras, ghost);
  const executiveSummary = buildExecutiveSummary(offer, metrics, extras, ghost, populationSize, extras?.aiExecutive);
  const limitations = [
    'Simulated people are synthetic personas, not real humans. Results are a structured hypothesis-testing device, not market research or a statistical forecast.',
    'Each person is driven by a deterministic behavioral model seeded by trait, need-fit, pricing, clarity, trust and social-influence parameters; the same seed and inputs reproduce the same trajectory unless AI voice enrichment ran.',
    ai?.controllerBatches ? `Selective AI voice enrichment was applied to ${ai.enrichedPeople} sampled personas in ${ai.controllerBatches} batch(es) (${ai.failures} failure(s)); AI influenced tone, quotes and limited sentiment/trust shifts, not channel reach or the core adoption thresholds.` : 'No AI was used for persona reactions in this run; all persona behavior came from the deterministic model. Configure a model for "Community controllers" to add selective natural-language voice enrichment.',
    'Segment weights and trait distributions are fixed heuristic priors, not calibrated to a specific market.',
    ghost?.enabled && ghost?.status === 'completed' ? 'Real browser friction from Ghost Users affected trial and retention probabilities by a bounded drag; see Ghost Users section.' : 'No real browser evidence was applied to adoption probabilities; UX friction is modeled only from brief clarity and persona traits.',
    'Real-world conversion, pricing and retention depend on execution, timing and competition that this simulation cannot observe.',
  ];
  return {
    simulationId: simId, title: row.title, mode: config.mode ?? 'product_launch', seed, replayOf: config.replayOf ?? null, generatedAt: new Date().toISOString(),
    durationMs, partial: Boolean(partial), cancelled: Boolean(cancelled), failure: failure ?? null,
    brief: {
      productName: offer.productName, summary: offer.summary, audience: offer.audience, alternatives: offer.alternatives, features: offer.features,
      channels: offer.channels, pricing: offer.pricingRaw, price: offer.price, clarity: round1(offer.clarity), qualityGaps: offer.qualityGaps, answers,
    },
    research, ghost, stages, population: { size: populationSize, controllers: ctrlCount, relationshipEdges: extras.relationshipsCount, segments: metrics.segments.map(s => ({ segment: s.segment, count: s.count })) },
    metrics, funnel: metrics.funnel, segments: metrics.segments, objections: metrics.objections, reasons: metrics.reasons,
    discussions: extras.discussions ?? [], quotes: extras.quotes ?? [], frictionLabels: extras.frictionLabels ?? [],
    recommendations: recommendations.map(r => ({ ...r, findingLinked: false })), executiveSummary, limitations,
    controllers: ctrls.map(c => ({ controller: c.index, from: c.from, to: c.to, people: c.people.length, aiBatches: c.aiCalls, womSent: c.womSent, summary: c.summary })),
    aiUsage: { calls: ai.calls, controllerBatches: ai.controllerBatches, enrichedPeople: ai.enrichedPeople, researchCalls: ai.researchCalls, reportCalls: ai.reportCalls, failures: ai.failures, models: [...(ai.models ?? [])], stopReason: ai.stopReason, batches: ai.log ?? [] },
    method: 'Deterministic agent-based model over a seeded population with a small-world trust graph; word of mouth is propagated in two waves plus group discussions. AI is used only selectively and optionally.',
  };
}

function fillTemplate(text: string, c: any): string {
  return String(text ?? '').replace(/\{\{(\w+)\}\}/g, (_m, k) => {
    if (k === 'aware') return `${c.metrics?.awareCount ?? 0}`;
    if (k === 'population') return `${c.population?.size ?? 0}`;
    if (k === 'product') return `${c.brief?.productName ?? 'the product'}`;
    if (k === 'score') return `${c.metrics?.npsLike ?? 'n/a'}`;
    if (k === 'conversion') return `${c.metrics?.conversionRate ?? 0}`;
    if (k === 'advocacy') return `${c.metrics?.advocacyRate ?? 0}`;
    if (k === 'churn') return `${c.metrics?.churnRate ?? 0}`;
    return '';
  });
}

export function buildReportMarkdown(c: any): string {
  const L: string[] = [];
  const m = c.metrics ?? {};
  const p = c.population ?? {};
  const push = (...lines: string[]) => L.push(...lines);
  push(`# Community Simulation Report — ${c.title}`, '');
  if (c.partial) push(`> **Partial run (${c.cancelled ? 'cancelled' : 'interrupted'}).** ${c.failure ? `Reason: ${c.failure}. ` : ''}Results below reflect only the stages that completed before the run stopped.`, '');
  push(`- **Product:** ${c.brief?.productName}`, `- **Mode:** ${c.mode === 'scenario' ? 'Scenario simulation' : 'Product launch simulation'}`, `- **Population:** ${p.size} distinct simulated personas under ${p.controllers} controller(s) (hard maximum 5)`, `- **Seed:** \`${c.seed}\`${c.replayOf ? ` · replay of \`${c.replayOf}\`` : ''}`, `- **Generated:** ${c.generatedAt} · wall-clock ${(c.durationMs / 1000).toFixed(1)}s`, `- **AI usage:** ${c.aiUsage?.controllerBatches ?? 0} selective controller batch(es) covering ${c.aiUsage?.enrichedPeople ?? 0} personas${c.aiUsage?.failures ? ` (${c.aiUsage.failures} failed batch(es) fell back to deterministic behavior)` : ''}`, '');
  push('## Executive Summary', '', c.executiveSummary, '');
  push('## Scorecard', '', '| Metric | Value |', '|---|---|', `| Awareness (reached by channels or peers) | ${m.awarenessRate}% (${m.awareCount}/${p.size}) |`, `| Started a trial | ${m.trialRate}% of population (${m.trialCount}) |`, `| Converted (adopted or active) | ${m.conversionRate}% of aware (${m.converted}/${m.awareCount}) |`, `| Trial-to-adoption conversion | ${m.trialToAdoptionRate}% |`, `| Advocates | ${m.advocacyRate}% of aware (${m.advocates}) |`, `| Detractors | ${m.detractorRate}% of aware (${m.detractors}) |`, `| Churn / trial lapse among converted + churned | ${m.churnRate}% (${m.churned} of ${m.converted + m.churned}) |`, `| NPS-like score (promoters 9–10 minus detractors 0–6, aware personas) | ${m.npsLike === null ? 'n/a' : m.npsLike} |`, `| Average opinion (–100…100) | ${m.avgOpinion} |`, `| Average trust (0–100) | ${m.avgTrust} |`, '');
  push('## Research vs Assumptions', '');
  push(c.research?.mode === 'ai-assisted' ? 'Research extraction was AI-assisted; source excerpts remain quoted from supplied material and every non-source claim is marked as an assumption.' : 'Research extraction was deterministic: sentences were selected from supplied sources; nothing external was fetched or invented.', '');
  if (Array.isArray(c.research?.sources) && c.research.sources.length) {
    push('| Source | Type | Extractable text | Excerpts used |', '|---|---|---|---|');
    for (const s of c.research.sources) push(`| ${String(s.title).replace(/\|/g, '\\|')} | ${s.kind} | ${s.verified ? 'yes' : 'no'} | ${s.excerptCount} |`);
    push('');
  } else push('No research sources were supplied for this simulation.', '');
  if (Array.isArray(c.research?.facts) && c.research.facts.length) { push('### Source-backed excerpts', ''); for (const f of c.research.facts.slice(0, 14)) push(`- *${f.sourceTitle}:* “${String(f.text).replace(/\s+/g, ' ')}”`); push(''); }
  if (Array.isArray(c.research?.interpretations) && c.research.interpretations.length) { push('### AI-assisted interpretations (grounded in supplied sources)', ''); for (const x of c.research.interpretations) push(`- ${x}`); push(''); }
  if (Array.isArray(c.research?.conflicts) && c.research.conflicts.length) { push('### Conflicts and gaps spotted', ''); for (const x of c.research.conflicts) push(`- ${x}`); push(''); }
  push('### Assumptions (unverified)', '');
  for (const a of (c.research?.assumptions ?? [])) push(`- **Unverified assumption:** ${a.claim} — *${a.basis}*`);
  push('');
  push('## Launch Stages A–H', '', '| Stage | Simulated window | Status | What happened |', '|---|---|---|---|');
  for (const s of (c.stages ?? [])) push(`| **${s.id}. ${s.name}** | minute ${s.startMinute}–${s.endMinute} | ${s.status} | ${String(s.summary || s.description).replace(/\|/g, '\\|')} |`);
  push('');
  push('## Population and Segments', '', `The population contains ${p.size} distinct simulated people (seeded generation, unique names) across ${c.segments?.length ?? 0} segments, connected by ${p.relationshipEdges ?? 0} trust relationships.`, '', '| Segment | People | Aware | Trial | Converted | Conv. rate (aware) | Advocates | Churned | Avg opinion | Avg recommend | Top barrier |', '|---|---|---|---|---|---|---|---|---|---|---|');
  for (const s of (c.segments ?? [])) push(`| ${s.segment} | ${s.count} | ${s.aware} | ${s.trial} | ${s.converted} | ${s.conversionRate}% | ${s.advocates} | ${s.churned} | ${s.avgOpinion} | ${s.avgRecommend ?? 'n/a'} | ${s.topObjection ? `${String(s.topObjection.label).replace(/\|/g, '\\|')} (${s.topObjection.count})` : '—'} |`);
  push('');
  push('## Adoption Funnel', '', '| State | People |', '|---|---|');
  for (const [k, v] of Object.entries(c.funnel ?? {})) push(`| ${k} | ${v} |`);
  push('');
  push('## What Resonated', '');
  if (c.reasons?.length) for (const r of c.reasons.slice(0, 8)) push(`- **${r.label}** — cited ${r.count} time(s) among aware personas`);
  else push('No positive adoption reasons were recorded.');
  push('', '## What Blocked Adoption', '');
  if (c.objections?.length) for (const o of c.objections.slice(0, 10)) push(`- **${o.label}** — cited ${o.count} time(s) among aware personas (${pct(o.count / Math.max(1, m.awareCount))}% of aware)`);
  else push('No adoption objections were recorded among aware personas.');
  if (c.frictionLabels?.length) { push('', '**Real browser friction observed by Ghost Users and applied to trial evaluations:**'); for (const f of c.frictionLabels) push(`- ${f.label} — encountered by ${f.count} modelled person(s)`); }
  push('');
  push('## Quotes from Simulated Personas', '', '> These are synthetic persona voices, not statements from real people.' + (c.quotes?.some((q: any) => q.aiEnriched) ? ' Quotes marked “AI-assisted voice” were written by a configured model in character; all others come from deterministic persona templates.' : ''), '');
  for (const q of (c.quotes ?? []).slice(0, 14)) push(`- “${q.quote}” — **${q.name}**, ${q.segment} · opinion ${q.opinion} (${q.label}) · ${q.state}/${q.stage}${q.aiEnriched ? ' · *AI-assisted voice*' : ''}`);
  if (!(c.quotes ?? []).length) push('No quotes were recorded (no persona became aware).');
  push('');
  push('## Social Dynamics and Group Discussions', '');
  push(`Word of mouth spread through the seeded trust graph in two waves before and during group discussions. ${c.discussions?.length ?? 0} structured group discussion(s) took place.`, '');
  for (const d of (c.discussions ?? [])) {
    push(`### ${d.title}`, '', d.summary, '', `- **Advocate view:** ${d.stanceA}`, `- **Skeptic view:** ${d.stanceB}`, `- **Outcome:** ${d.outcome}`, '');
    for (const msg of (d.messages ?? [])) push(`> **${msg.name}** (${msg.segment}, ${msg.role}): ${msg.text}`, '>');
    push('');
  }
  if (!(c.discussions ?? []).length) push('No group discussions were formed in this run.', '');
  push('## Retention, Churn and Advocacy', '', `After two simulated weeks, ${c.funnel?.retainedOrActive ?? 0} of ${p.size} personas were converted/active/advocates and ${m.churned} had churned or let a trial lapse. Churn among converted + churned personas was ${m.churnRate}%. ${m.advocates} aware personas became advocates and ${m.detractors} became pronounced detractors.`, '');
  push('Recommendation distribution among aware personas (0 = would not recommend, 10 = would strongly recommend):', '', '| Score | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |', '|---|---|---|---|---|---|---|---|---|---|---|---|', `| People | ${(m.recommendCounts ?? []).join(' | ')} |`, '');
  push('## Ghost Users — Real Browser Evidence', '');
  if (c.ghost?.enabled) {
    push(c.ghost.note, '');
    push(`- **Run:** ${c.ghost.runId ?? 'n/a'} · status **${c.ghost.status}** · objective met: ${c.ghost.goalMet === null ? 'unknown' : c.ghost.goalMet ? 'yes' : 'no clear success signal'}`, `- **Signals:** ${c.ghost.signals?.pageErrors ?? 0} uncaught page error(s), ${c.ghost.signals?.failedRequests ?? 0} failed request(s), ${c.ghost.signals?.httpErrors ?? 0} HTTP error(s), ${c.ghost.signals?.consoleErrors ?? 0} console error(s), ${c.ghost.signals?.uxErrors ?? 0} visible-error finding(s)`, `- **Friction factor applied to trial/adoption probabilities:** ${c.ghost.frictionFactor} (0 = none, 1 = maximum modelled drag)`, '');
    if (c.ghost.findings?.length) { push('Real findings produced by the browser run:', ''); for (const f of c.ghost.findings) push(`- [${String(f.severity).toUpperCase()}] ${f.title} (\`${f.id}\`)`); push(''); }
    if (c.ghost.evidenceIds?.length) push(`Evidence captured by the browser run: ${c.ghost.evidenceIds.length} item(s), linked to the run in Evidence.`, '');
  } else push(c.ghost?.note || 'Ghost Users integration was not enabled for this simulation.', '');
  push('## Controllers and AI Usage', '', '| Controller | Ordinals | People | AI batches | Peer signals sent (wave 1) | Final status summary |', '|---|---|---|---|---|---|');
  for (const ct of (c.controllers ?? [])) push(`| ${ct.controller} | ${ct.from}–${ct.to} | ${ct.people} | ${ct.aiBatches} | ${ct.womSent} | ${String(ct.summary).replace(/\|/g, '\\|').slice(0, 220)} |`);
  push('', `- Hard constraint respected: **${p.controllers} ≤ 5 controllers**.`, `- Total AI calls: ${c.aiUsage?.calls ?? 0} (controller batches ${c.aiUsage?.controllerBatches ?? 0}${c.aiUsage?.models?.length ? `; models: ${c.aiUsage.models.join(', ')}` : ''}). ${c.aiUsage?.stopReason ? `Stop reason: ${c.aiUsage.stopReason}` : ''}`, `- Selective batching: controller inference never exceeds 3 batches per controller and is bounded by call and time budgets so the 30-minute deadline (including this report) is protected. When no model route exists, the engine explicitly runs deterministically without pretending to use AI.`, '');
  if (c.aiUsage?.batches?.length) { push('Batch log:', ''); for (const b of c.aiUsage.batches) push(`- ${b.stage} · controller ${b.controller} · ${b.ok ? 'applied' : 'failed'}: ${b.note}`); push(''); }
  push('## Recommendations', '');
  for (const r of (c.recommendations ?? [])) push(`### [${String(r.priority).toUpperCase()}] ${r.title}`, '', r.detail, '', `*Basis:* ${r.basis}`, '');
  push('## Limitations and Honesty Notes', '');
  for (const l of (c.limitations ?? [])) push(`- ${l}`);
  push('', '## Replay and Reproducibility', '', `Use **Replay** on this simulation to create a new run with the same configuration and seed \`${c.seed}\`. Deterministic behavior (awareness, trial, adoption, social spread, churn) reproduces exactly for the same seed and inputs; AI voice enrichment may vary when a model route is configured.`, '', '---', `Generated by DryLaunch Community at ${c.generatedAt}.`);
  return fillTemplate(L.join('\n'), c);
}
