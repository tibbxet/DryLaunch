import { parseList, opinionLabel, type PopulationContext, type PersonSeed } from './data.ts';

export const POP_MIN = 10;
export const POP_MAX = 1000;
export const MAX_CONTROLLERS = 5;

export const STAGES = [
  { id: 'A', key: 'interview', name: 'Discovery synthesis', description: 'Turn the 12-question interview into a structured product brief, target audience and assumptions to test.', startMinute: 0, endMinute: 60 },
  { id: 'B', key: 'research', name: 'Research vs assumptions', description: 'Extract source-backed facts from supplied research material and list what remains an unverified assumption.', startMinute: 60, endMinute: 240 },
  { id: 'C', key: 'population', name: 'Population generation', description: 'Create a distinct, seeded population of 10–1,000 lightweight simulated people grouped under at most 5 controllers.', startMinute: 240, endMinute: 480 },
  { id: 'D', key: 'pre_launch', name: 'Pre-launch awareness', description: 'Model who hears about the product before launch through the planned channels, and their first impression.', startMinute: 480, endMinute: 1440 },
  { id: 'E', key: 'launch_day', name: 'Launch day', description: 'Simulate launch-day exposure, first reactions and early interest across every controller group.', startMinute: 1440, endMinute: 2880 },
  { id: 'F', key: 'early_adoption', name: 'Evaluation and adoption', description: 'Simulate evaluation, trial, conversion and early objections, including optional real Ghost Users evidence.', startMinute: 2880, endMinute: 4320 },
  { id: 'G', key: 'social_dynamics', name: 'Social spread and discussions', description: 'Propagate word of mouth through the relationship graph in two waves and run group discussions across segments.', startMinute: 4320, endMinute: 8640 },
  { id: 'H', key: 'retention', name: 'Retention, churn and recommendations', description: 'Model two weeks of retention and churn, final opinions, advocacy and recommendations, then write the report.', startMinute: 8640, endMinute: 20160 },
] as const;

export type StageKey = typeof STAGES[number]['key'];

export interface OfferAnalysis {
  productName: string;
  summary: string;
  audience: string;
  alternatives: string;
  features: string[];
  channels: string[];
  pricingRaw: string;
  price: { tier: 'free' | 'trial' | 'low' | 'mid' | 'high' | 'undecided'; monthly: number | null; barrier: number; note: string };
  offerTokens: string[];
  audienceTokens: string[];
  clarity: number;
  clarityPenalty: number;
  featureOverload: number;
  hype: number;
  hasEvidence: boolean;
  qualityGaps: string[];
}

const STOP = new Set(['that', 'this', 'with', 'from', 'your', 'their', 'they', 'them', 'have', 'will', 'into', 'about', 'which', 'when', 'what', 'where', 'more', 'most', 'than', 'then', 'also', 'just', 'very', 'some', 'such', 'only', 'over', 'used', 'using', 'users', 'user', 'people', 'product', 'products', 'through', 'without', 'because', 'while', 'make', 'makes', 'made', 'help', 'helps', 'like', 'need', 'needs', 'want', 'wants', 'easily', 'simple', 'simply', 'every', 'other', 'after', 'before', 'being', 'been', 'were', 'should', 'could', 'would', 'there', 'here', 'each', 'much', 'many', 'good', 'best', 'better', 'great']);

export function tokens(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).map(w => w.replace(/^-+|-+$/g, '')).filter(w => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w));
}

export function overlapCount(a: string[], b: Set<string>): number {
  const seen = new Set<string>(); let n = 0;
  for (const w of a) { if (b.has(w) && !seen.has(w)) { seen.add(w); n++; } }
  return n;
}

export function clamp(n: number, lo: number, hi: number): number { return Math.max(lo, Math.min(hi, n)); }
export function clamp01(n: number): number { return clamp(n, 0, 1); }
export function sigmoid(x: number): number { return 1 / (1 + Math.exp(-x)); }
export function round1(n: number): number { return Math.round(n * 10) / 10; }
export function pct(n: number): number { return Math.round(n * 1000) / 10; }

export function parsePricing(raw: string): OfferAnalysis['price'] {
  const s = (raw || '').toLowerCase();
  if (!s.trim() || /undecided|not yet|not decided|tbd|unknown|no idea|none yet|not sure|n\/a/.test(s)) {
    return { tier: 'undecided', monthly: null, barrier: 0.36, note: 'Pricing is undecided, which creates uncertainty for buyers comparing options.' };
  }
  const nums = [...s.matchAll(/(?:\$|usd\s?|€|£)\s?(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s?(?:usd|eur|gbp|dollars?|per month|\/mo|a month)/gi)].map(m => Number(m[1] ?? m[2])).filter(n => Number.isFinite(n) && n > 0);
  const isFree = /\b(free|open[- ]source|no cost|free forever|free tier)\b/.test(s) && !nums.some(n => n >= 5);
  if (isFree) return { tier: 'free', monthly: 0, barrier: 0.06, note: 'Free or open-source pricing removes the price barrier, though willingness to pay is untested.' };
  const monthly = nums.length ? Math.max(...nums) : null;
  const hasTrial = /\btrial|freemium|free tier|free plan|money[- ]back\b/.test(s);
  let tier: OfferAnalysis['price']['tier'] = 'undecided'; let barrier = 0.36;
  if (monthly !== null) {
    if (monthly <= 15) { tier = 'low'; barrier = 0.24; }
    else if (monthly <= 45) { tier = 'mid'; barrier = 0.46; }
    else { tier = 'high'; barrier = 0.72; }
  } else if (/\benterprise|custom pricing|contact sales|per seat|seat\b/.test(s)) { tier = 'high'; barrier = 0.62; }
  if (hasTrial) barrier = Math.max(0.05, barrier - 0.1);
  return { tier, monthly, barrier, note: monthly !== null ? `Headline price of about $${monthly}${hasTrial ? ' with a free trial/tier mentioned' : ''}.` : 'Pricing is described without a concrete figure.' };
}

export function analyzeOffer(answers: Record<string, string>, ctx: PopulationContext, hasEvidence: boolean): OfferAnalysis {
  const features = ctx.features;
  const raw = {
    product: (answers.product ?? '').trim(), problem: (answers.problem ?? '').trim(), audience: (answers.audience ?? '').trim(),
    targetAudience: (answers.targetAudience ?? '').trim(), differentiator: (answers.differentiator ?? '').trim(),
    alternatives: (answers.alternatives ?? '').trim(), pricing: (answers.pricing ?? '').trim(), launchStrategy: (answers.launchStrategy ?? '').trim(),
    scenarioBrief: ctx.scenarioBrief ?? '',
  };
  const isScenario = ctx.mode === 'scenario';
  const price = parsePricing(raw.pricing);
  const offerText = [raw.product, raw.problem, raw.differentiator, features.join(' '), raw.scenarioBrief].join(' ');
  const audienceText = [raw.audience, raw.targetAudience, raw.problem].join(' ');
  const offerTokens = [...new Set(tokens(offerText))];
  const audienceTokens = [...new Set(tokens(audienceText))];
  const qualityGaps: string[] = [];
  const hasProduct = raw.product.length > 12 || (isScenario && raw.scenarioBrief.length > 20);
  const hasProblem = raw.problem.length > 18 || (isScenario && raw.scenarioBrief.length > 40);
  const hasFeatures = features.length > 0;
  const hasPricing = price.tier !== 'undecided';
  const hasDiff = raw.differentiator.length > 15 || isScenario;
  if (!hasProduct) qualityGaps.push('Product description is thin — people cannot tell what it is.');
  if (!hasProblem) qualityGaps.push('The problem being solved is not clearly articulated.');
  if (!hasFeatures) qualityGaps.push('No concrete features were listed, so people have nothing specific to evaluate.');
  if (!hasPricing) qualityGaps.push('Pricing is undecided, which adds uncertainty for comparison shoppers.');
  if (!hasDiff) qualityGaps.push('No clear differentiator from alternatives was given.');
  const clarity = 0.32 * Number(hasProduct) + 0.22 * Number(hasProblem) + 0.2 * Number(hasFeatures) + 0.14 * Number(hasPricing) + 0.12 * Number(hasDiff);
  const longWords = offerTokens.filter(t => t.length >= 11).length;
  const jargon = clamp01(longWords / Math.max(6, offerTokens.length) * 2.2);
  const hype = (offerText.match(/revolution(?:ary|ize)|game[- ]chang\w*|disrupt\w*|world'?s (?:best|first)|#1\b|10x|ultimate|effortless|magic(?:al)?|next[- ]level|unlimited/gi) ?? []).length;
  const featureOverload = Math.max(0, features.length - 9) * 0.035;
  return {
    productName: ctx.productName, summary: ctx.productSummary, audience: [raw.audience, raw.targetAudience].filter(Boolean).join(' — ') || ctx.audience,
    alternatives: ctx.alternatives, features, channels: ctx.channels, pricingRaw: raw.pricing || 'not specified', price,
    offerTokens, audienceTokens, clarity, clarityPenalty: clamp01((1 - clarity) * 0.85 + jargon * 0.35 + (isScenario ? 0 : 0)), featureOverload, hype, hasEvidence, qualityGaps,
  };
}

export interface PersonTraits {
  ordinal: number; controllerIndex: number; name: string; age: number; segmentId: string; segmentLabel: string; background: string;
  interests: string[]; goals: string[]; preferences: string[]; expectations: string[]; frustrations: string[];
  techFamiliarity: 'low' | 'medium' | 'high'; communicationStyle: string; digitalHabits: string;
  influence: number; susceptibility: number; priceSensitivity: number; skepticism: number; needFit: number; priorBias: number;
  openness: number; extraversion: number; agreeableness: number; conscientiousness: number; neuroticism: number;
  launchChannel: string;
}

export interface PersonState extends PersonTraits {
  id: string;
  awareness: number; adoptionState: string; adoptionStage: string; opinionScore: number; trustScore: number;
  memory: any[]; reasons: string[]; objections: string[]; friction: string[]; quote: string | null;
  valueScore: number; audienceMatch: number; interestMatch: number; wouldRecommend: number | null;
  usageIntent: string | null; retentionOutlook: string | null; churned: boolean; converted: boolean; aiEnriched: boolean;
  trialAt: number | null; adoptedAt: number | null; extra: Record<string, any>;
}

export function computeFit(p: PersonTraits, offer: OfferAnalysis): { valueScore: number; audienceMatch: number; interestMatch: number } {
  const personTokens = new Set(tokens([p.segmentLabel, p.background, p.interests.join(' '), p.goals.join(' '), p.preferences.join(' '), p.expectations.join(' '), p.digitalHabits].join(' ')));
  const audienceMatch = clamp01(overlapCount(offer.audienceTokens, personTokens) / 3.5);
  const interestMatch = clamp01(overlapCount(offer.offerTokens, personTokens) / 4.5);
  const techPenalty = p.techFamiliarity === 'low' ? 1 : p.techFamiliarity === 'medium' ? 0.55 : 0.25;
  const base = (0.5 * p.needFit + 0.28 * audienceMatch + 0.22 * interestMatch) * 70;
  const priceDrag = offer.price.barrier * p.priceSensitivity * 20;
  const hypePenalty = Math.min(6, offer.hype * 1.6);
  const skepDrag = p.skepticism * (9 + hypePenalty + (1 - offer.clarity) * 8 - (offer.hasEvidence ? 2.5 : 0));
  const frictionDrag = offer.clarityPenalty * techPenalty * 14 + offer.featureOverload * 10;
  const evidenceBonus = offer.hasEvidence ? 3.5 : 0;
  const techBonus = p.techFamiliarity === 'high' ? 2.5 : 0;
  const valueScore = clamp(22 + base * 0.82 + p.priorBias * 0.55 - priceDrag - skepDrag - frictionDrag + evidenceBonus + techBonus, 1, 99);
  return { valueScore: round1(valueScore), audienceMatch: round1(audienceMatch), interestMatch: round1(interestMatch) };
}

export function techPenaltyOf(p: PersonTraits): number { return p.techFamiliarity === 'low' ? 1 : p.techFamiliarity === 'medium' ? 0.55 : 0.25; }

/** Channel reach in a given phase (pre-launch vs launch day). Deterministic, no network or AI needed. */
export function channelReach(channel: string, launchDay: boolean): number {
  const c = channel.toLowerCase();
  let base = 0.26;
  if (/word of mouth|referral|friend/.test(c)) base = 0.34;
  else if (/community|forum|discord|reddit|slack/.test(c)) base = 0.3;
  else if (/search|seo|google/.test(c)) base = 0.3;
  else if (/social|twitter|x\.com|linkedin|instagram|tiktok|youtube/.test(c)) base = 0.4;
  else if (/product hunt|launch|hacker news/.test(c)) base = 0.5;
  else if (/newsletter|email|waitlist/.test(c)) base = 0.33;
  else if (/paid|ads|advertis|influencer/.test(c)) base = 0.38;
  else if (/event|conference|meetup/.test(c)) base = 0.22;
  else if (/partner|integration|marketplace|app store/.test(c)) base = 0.24;
  else if (/outbound|sales|cold/.test(c)) base = 0.16;
  return clamp01(launchDay ? base + 0.1 : base * 0.72);
}

export interface OfferTemplates { quote: (p: PersonState, kind: 'positive' | 'mixed' | 'negative') => string; }

export function buildQuote(p: PersonState, kind: 'positive' | 'mixed' | 'negative', offer: OfferAnalysis): string {
  const feature = offer.features[0] ?? 'the core idea';
  const alt = offer.alternatives.split(/[,;\n]/)[0]?.trim() || 'what I use now';
  const price = offer.price;
  if (kind === 'positive') {
    const lines = [
      `I get why this exists — ${feature} would save me real time.`,
      `This fits how I already work. I'd try it ${price.tier === 'free' ? 'today' : price.monthly !== null ? `at $${price.monthly}/mo if the trial is smooth` : 'if the pricing is fair'}.`,
      `${offer.productName} sounds genuinely useful for people like me. Worth a look.`,
      `Compared with ${alt}, this looks simpler. I'd recommend it to my team.`,
    ];
    return lines[p.ordinal % lines.length];
  }
  if (kind === 'mixed') {
    const lines = [
      `The idea makes sense, but I'm not sure ${feature} is enough to switch from ${alt}.`,
      `I'd need to see pricing clearly before spending time on it.`,
      `I like parts of it, but I don't fully understand who it's for yet.`,
      `Might try it — ${p.techFamiliarity === 'low' ? 'if setup is very simple' : 'if it works with what I already use'}.`,
    ];
    return lines[p.ordinal % lines.length];
  }
  const lines = [
    `I don't really see the difference from ${alt}.`,
    `Sounds like another tool asking for my time and money without proof.`,
    `Too vague for me — I can't tell what I'd actually do with it.`,
    `${price.tier === 'undecided' ? 'No clear pricing is a red flag.' : price.tier === 'high' ? 'That price is hard to justify without seeing results first.' : "I've been burned by tools like this before."}`,
  ];
  return lines[p.ordinal % lines.length];
}

export function objectionFor(p: PersonState, offer: OfferAnalysis): string | null {
  if (p.valueScore >= 55) return p.techFamiliarity === 'low' && offer.clarityPenalty > 0.25 ? 'needs simpler onboarding' : null;
  const parts: { label: string; weight: number }[] = [];
  if (offer.price.barrier * p.priceSensitivity > 0.28) parts.push({ label: offer.price.tier === 'undecided' ? 'unclear pricing' : 'price too high for the value', weight: offer.price.barrier * p.priceSensitivity * 2 });
  if ((1 - offer.clarity) * techPenaltyOf(p) > 0.28) parts.push({ label: 'unclear what the product does', weight: (1 - offer.clarity) * 1.5 });
  if (p.skepticism > 0.62) parts.push({ label: 'skeptical of claims without proof', weight: p.skepticism });
  if (offer.hype > 0) parts.push({ label: 'marketing hype', weight: Math.min(0.6, offer.hype * 0.25) });
  if (p.needFit < 0.5) parts.push({ label: 'does not fit my current needs', weight: 1 - p.needFit });
  if (p.techFamiliarity === 'low' && offer.featureOverload > 0) parts.push({ label: 'too many features to learn', weight: offer.featureOverload * 3 });
  if (offer.hasEvidence === false && p.skepticism > 0.5) parts.push({ label: 'no independent evidence or reviews', weight: 0.4 });
  if (!parts.length) return null;
  parts.sort((a, b) => b.weight - a.weight);
  return parts[0].label;
}

export function reasonFor(p: PersonState, offer: OfferAnalysis): string | null {
  if (p.valueScore < 45) return null;
  const parts: { label: string; weight: number }[] = [];
  const feature = offer.features[0];
  if (feature) parts.push({ label: `useful ${feature.toLowerCase()}`, weight: 0.9 });
  if (offer.price.tier === 'free' || offer.price.barrier < 0.2) parts.push({ label: 'low price barrier', weight: 0.9 });
  if (p.needFit > 0.7) parts.push({ label: 'strong personal need fit', weight: p.needFit });
  if (offer.clarity > 0.7) parts.push({ label: 'clear value proposition', weight: offer.clarity });
  if (offer.hasEvidence) parts.push({ label: 'source-backed context available', weight: 0.6 });
  if (!parts.length) return null;
  parts.sort((a, b) => b.weight - a.weight);
  return parts[0].label;
}

export function stateToRowFields(p: PersonState) {
  return {
    adoption_state: p.adoptionState, adoption_stage: p.adoptionStage, opinion_score: Math.round(p.opinionScore),
    opinion_label: opinionLabel(p.opinionScore), trust_score: Math.round(clamp(p.trustScore, 0, 100)), awareness: Math.round(clamp(p.awareness, 0, 100)),
    memory_json: JSON.stringify(p.memory.slice(-24)),
    state_json: JSON.stringify({
      valueScore: p.valueScore, audienceMatch: p.audienceMatch, interestMatch: p.interestMatch, reasons: p.reasons, objections: p.objections,
      friction: p.friction, quote: p.quote, wouldRecommend: p.wouldRecommend, usageIntent: p.usageIntent, retentionOutlook: p.retentionOutlook,
      churned: p.churned, converted: p.converted, aiEnriched: p.aiEnriched, trialAt: p.trialAt, adoptedAt: p.adoptedAt,
      communicationStyle: p.communicationStyle, influence: round1(p.influence), susceptibility: round1(p.susceptibility), priceSensitivity: round1(p.priceSensitivity),
      skepticism: round1(p.skepticism), needFit: round1(p.needFit), priorBias: round1(p.priorBias), launchChannel: p.launchChannel, ...p.extra,
    }),
  };
}

export function seedToState(seed: PersonSeed, personId: string): PersonState {
  const s = seed.state;
  return {
    id: personId, ordinal: seed.ordinal, controllerIndex: seed.controllerIndex, name: seed.name, age: seed.age, segmentId: seed.segmentId, segmentLabel: seed.segmentLabel,
    background: seed.background, interests: seed.interests, goals: seed.goals, preferences: seed.preferences, expectations: seed.expectations, frustrations: seed.frustrations,
    techFamiliarity: seed.techFamiliarity, communicationStyle: s.communicationStyle, digitalHabits: seed.digitalHabits,
    influence: s.influence, susceptibility: s.susceptibility, priceSensitivity: s.priceSensitivity, skepticism: s.skepticism, needFit: s.needFit, priorBias: s.priorBias,
    openness: s.openness, extraversion: s.extraversion, agreeableness: s.agreeableness, conscientiousness: s.conscientiousness, neuroticism: s.neuroticism,
    launchChannel: s.launchChannel,
    awareness: 0, adoptionState: 'unaware', adoptionStage: 'pre_launch', opinionScore: clamp(s.priorBias * 0.5, -25, 25), trustScore: 50,
    memory: seed.memory, reasons: [], objections: [], friction: [], quote: null, valueScore: 0, audienceMatch: 0, interestMatch: 0, wouldRecommend: null,
    usageIntent: null, retentionOutlook: null, churned: false, converted: false, aiEnriched: false, trialAt: null, adoptedAt: null, extra: {},
  };
}

export { parseList, opinionLabel };
