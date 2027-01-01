import { pick, seededRandom } from '../../util.ts';

export interface InterviewQuestion { id: string; prompt: string; hint: string; followUp?: string; required?: boolean; }
export const INTERVIEW_QUESTIONS: InterviewQuestion[] = [
  { id: 'product', prompt: 'What is your product?', hint: 'Name and a one-sentence description of what it is.', required: true, followUp: 'Can you describe it in one concrete sentence as a user would see it?' },
  { id: 'problem', prompt: 'What problem does it solve?', hint: 'The pain or job-to-be-done that makes people look for a solution.', required: true, followUp: 'Who feels that problem most acutely, and what do they do about it today?' },
  { id: 'audience', prompt: 'Who is it designed for?', hint: 'Roles, life situations or communities — be as specific as you can.', required: true, followUp: 'Which group would you most want to win first?' },
  { id: 'targetAudience', prompt: 'What audience are you targeting for launch?', hint: 'The specific segment you plan to reach first (distinct from everyone who could use it).' },
  { id: 'differentiator', prompt: 'What makes it different?', hint: 'Why would someone choose this over what they use today?' },
  { id: 'alternatives', prompt: 'What alternatives already exist?', hint: 'Competitors, spreadsheets, manual processes or doing nothing.' },
  { id: 'features', prompt: 'What features does it currently have?', hint: 'List the capabilities that exist today, comma or line separated.' },
  { id: 'platforms', prompt: 'Which platforms will it support?', hint: 'Web, iOS, Android, desktop, API, browser extension…' },
  { id: 'pricing', prompt: 'What is the planned pricing?', hint: 'Free, trial, subscription amounts, usage-based, or "undecided".' },
  { id: 'discovery', prompt: 'How will people discover it?', hint: 'Channels: search, communities, social, partners, outbound, word of mouth…' },
  { id: 'launchStrategy', prompt: 'What is the planned launch strategy?', hint: 'Soft launch, waitlist, Product Hunt-style launch, paid ads, events…' },
  { id: 'simulationGoal', prompt: 'What do you want to discover through this simulation?', hint: 'For example: will this audience understand the value, adopt it at this price, or recommend it?' },
];

export interface Segment {
  id: string; label: string; weight: number; ageRange: [number, number]; needFit: [number, number]; tech: [number, number];
  priceSensitivity: [number, number]; skepticism: [number, number]; priorBias: [number, number]; influence: [number, number]; susceptibility: [number, number];
  interests: string[]; goals: string[]; preferences: string[]; frustrations: string[];
  life: string[];
}

export const SEGMENTS: Segment[] = [
  {
    id: 'pragmatic', label: 'Pragmatic evaluators', weight: 0.26, ageRange: [28, 55], needFit: [0.45, 0.85], tech: [0.35, 0.8], priceSensitivity: [0.4, 0.75], skepticism: [0.45, 0.75], priorBias: [-4, 8], influence: [0.35, 0.65], susceptibility: [0.3, 0.55],
    interests: ['productivity', 'practical tools', 'workflow', 'saving time', 'small business'], goals: ['Get the job done with less friction', 'Avoid switching costs'], preferences: ['clear pricing', 'proven reliability', 'easy setup'], frustrations: ['unclear value', 'hidden costs', 'having to relearn everything'],
    life: ['Balances a demanding job with family commitments', 'Runs a small team and makes tooling decisions carefully', 'Has tried several tools that promised to simplify the work', 'Researches options before committing time or money'],
  },
  {
    id: 'enthusiast', label: 'Early adopters', weight: 0.15, ageRange: [22, 42], needFit: [0.6, 0.95], tech: [0.7, 0.98], priceSensitivity: [0.15, 0.45], skepticism: [0.2, 0.5], priorBias: [8, 22], influence: [0.55, 0.9], susceptibility: [0.45, 0.7],
    interests: ['new tools', 'technology', 'startups', 'automation', 'product design'], goals: ['Be an early user of better tools', 'Share useful finds with peers'], preferences: ['novel capabilities', 'fast onboarding', 'public roadmap'], frustrations: ['slow signup', 'missing integrations', 'polished marketing with no substance'],
    life: ['Actively tries new apps and shares recommendations online', 'Works in a fast-moving team that experiments often', 'Follows product launches and communities closely', 'Willing to tolerate rough edges for a genuine advantage'],
  },
  {
    id: 'budget', label: 'Budget-conscious buyers', weight: 0.2, ageRange: [24, 60], needFit: [0.45, 0.85], tech: [0.3, 0.75], priceSensitivity: [0.75, 0.98], skepticism: [0.5, 0.8], priorBias: [-2, 10], influence: [0.3, 0.6], susceptibility: [0.35, 0.6],
    interests: ['value', 'deals', 'personal finance', 'side projects', 'free tiers'], goals: ['Spend only when value is obvious', 'Start free or cheaply'], preferences: ['free tier', 'transparent limits', 'cancel anytime'], frustrations: ['forced credit card', 'surprise renewals', 'pricing per seat'],
    life: ['Watches monthly subscriptions closely', 'Compares cost per month before trying anything', 'Has been burned by auto-renewals before', 'Looks for a free tier or trial before committing'],
  },
  {
    id: 'skeptic', label: 'Skeptical critics', weight: 0.17, ageRange: [26, 62], needFit: [0.35, 0.8], tech: [0.4, 0.9], priceSensitivity: [0.45, 0.8], skepticism: [0.72, 0.98], priorBias: [-18, -2], influence: [0.5, 0.85], susceptibility: [0.15, 0.4],
    interests: ['privacy', 'consumer rights', 'open source', 'critical review', 'security'], goals: ['Avoid lock-in and hype', 'Find evidence before trusting claims'], preferences: ['evidence', 'data portability', 'plain terms'], frustrations: ['hype', 'vague claims', 'vendor lock-in', 'hidden data use'],
    life: ['Reads the fine print and asks hard questions in communities', 'Has seen tools overpromise and underdeliver', 'Values privacy and control over convenience', 'Trusts peer experience more than marketing'],
  },
  {
    id: 'power', label: 'Power users', weight: 0.14, ageRange: [25, 48], needFit: [0.55, 0.95], tech: [0.78, 0.99], priceSensitivity: [0.25, 0.55], skepticism: [0.35, 0.65], priorBias: [2, 14], influence: [0.6, 0.92], susceptibility: [0.25, 0.5],
    interests: ['automation', 'keyboard shortcuts', 'APIs', 'integrations', 'workflows'], goals: ['Automate repetitive work', 'Integrate with existing stack'], preferences: ['APIs and webhooks', 'keyboard-first UI', 'exportable data'], frustrations: ['missing API', 'slow interfaces', 'artificial limits'],
    life: ['Builds scripts and workflows around the tools they use daily', 'Evaluates products by their integrations and data access', 'Adopts quickly once a tool fits their stack', 'Shares workflow tips with a wide network'],
  },
  {
    id: 'cautious', label: 'Cautious late majority', weight: 0.08, ageRange: [40, 68], needFit: [0.4, 0.8], tech: [0.08, 0.42], priceSensitivity: [0.45, 0.7], skepticism: [0.55, 0.85], priorBias: [-8, 4], influence: [0.2, 0.45], susceptibility: [0.55, 0.8],
    interests: ['family', 'community', 'reliability', 'clear instructions', 'trusted brands'], goals: ['Avoid mistakes and confusion', 'Get help when stuck'], preferences: ['simple language', 'visible guidance', 'human support'], frustrations: ['jargon', 'too many choices', 'no clear next step'],
    life: ['Prefers familiar tools and asks friends before trying new ones', 'Learns by following step-by-step guidance', 'Worries about making an irreversible mistake', 'Trusts recommendations from people they know'],
  },
];

const FIRST_NAMES = ['Maya','Darius','Elena','Sam','Priya','Tom','Aisha','Jonas','Noor','Mateo','Hana','Kwame','Sofia','Liam','Mei','Omar','Zara','Lucas','Ivy','Arjun','Freya','Tariq','Camila','Ethan','Leila','Hugo','Nia','Ravi','Chloe','Malik','Ines','Kenji','Amara','Felix','Rosa','Idris','Anika','Theo','Yara','Marcus','Selin','Diego','Nora','Kofi','Lena','Rafael','Mina','Jonah','Talia','Emeka','Sara','Viktor','Layla','Noah','Grace','Andre','Keiko','Sami','Bianca','Dmitri','Amina','Cole','Rina','Hassan','June','Pablo','Esme','Tobias','Nadia','Miles','Lucia','Arun','Fiona','Zane','Meera','Oscar','Thandi','Elias','Sana','Gavin','Imani','Leo','Anya','Rohan','Clara','Dante','Yuki','Tessa','Bilal','Maren','Kai','Noor','Julian','Simone','Adil','Wren','Caleb','Farah','Otto'];
const LAST_NAMES = ['Chen','Okafor','Rossi','Rivera','Nair','Becker','Bello','Lindqvist','Haddad','Alvarez','Sato','Mensah','Moreau','Walsh','Zhang','Farouk','Khan','Silva','Park','Mehta','Johansson','Aziz','Torres','Brooks','Hassan','Dubois','Kimani','Iyer','Martin','Diallo','Costa','Tanaka','Obi','Weber','Marino','Traore','Kapoor','Novak','Saleh','Reyes','Demir','Vargas','Fischer','Boateng','Kowalski','Mendes','Cho','Bennett','Levi','Eze','Karimi','Petrov','Rahman','Nguyen','Adeyemi','Keller','Mori','Yusuf','Conti','Volkov','Issa','Barros','Rahimi','Hughes','Takahashi','Ortega','Larsen','Mbeki','Sinclair','Aguilar','Bhat','Cullen','Ramos','Sato','Hussein','Park','Mwangi','Ferreira','Qureshi','Lombardi','Osei','Kaur','Brandt','Castillo','Nakamura','Lund','Ibrahim','Bauer','Ortiz','Pham','Mensah','Cruz','Ahmadi','Stein','Bello','Fujita','Rana','Olsen','Cortez','Hakim'];
const INTEREST_POOL = ['technology','productivity','design','small business','education','health','finance','travel','food','music','gaming','sustainability','privacy','accessibility','open source','marketing','writing','photography','fitness','parenting','science','civic life','e-commerce','freelancing','automation','reading','sports','art','cooking','investing','languages','community','startups','video','podcasts','garden','home improvement','fashion','cars','volunteering'];
const CHANNELS = ['search results','a friend’s recommendation','a community forum','social media','a newsletter','a podcast','a workplace conversation','an app marketplace','a launch-day post','a blog article'];
const ALTERNATIVE_ACTIONS = ['searching for a better option','asking peers for recommendations','comparing a few tools side by side','reading reviews before deciding','trying a free trial of something similar','sticking with what they already use'];
const COMM_STYLES = ['concise and direct','friendly and talkative','analytical and evidence-seeking','cautious and detail-oriented','enthusiastic and persuasive','dry and skeptical'];

export function opinionLabel(score: number): string {
  if (score >= 55) return 'advocate';
  if (score >= 25) return 'positive';
  if (score >= 5) return 'curious';
  if (score > -15) return 'neutral';
  if (score > -40) return 'skeptical';
  return 'negative';
}

export interface PopulationContext {
  mode: 'product_launch' | 'scenario';
  productName: string; productSummary: string; audience: string; alternatives: string; features: string[];
  pricing: string; channels: string[]; scenarioBrief?: string; sourceFacts?: string[];
}

export interface PersonSeed {
  ordinal: number; controllerIndex: number; name: string; age: number; background: string; segmentId: string; segmentLabel: string;
  interests: string[]; techFamiliarity: 'low' | 'medium' | 'high'; digitalHabits: string; goals: string[]; preferences: string[];
  expectations: string[]; frustrations: string[]; personality: Record<string, number>; communicationStyle: string; memory: any[];
  state: Record<string, any>;
}

export function parseList(s: string | string[] | undefined | null, max = 20): string[] {
  if (!s) return [];
  // Configuration values (e.g. features passed as JSON arrays) and interview answers (free text) can
  // both reach this helper — normalise both so a missing interview never crashes scenario runs.
  const parts = Array.isArray(s) ? s.map(x => String(x ?? '')) : String(s).split(/[\n,;•]+/);
  return [...new Set(parts.map(x => x.replace(/^[-*\d.)\s]+/, '').trim()).filter(x => x.length > 1 && x.length < 120))].slice(0, max);
}

export function buildPopulationContext(answers: Record<string, string>, configuration: any, research: any): PopulationContext {
  const features = parseList(answers.features, 20).length ? parseList(answers.features, 20) : parseList(configuration.features, 15);
  const channels = parseList(answers.discovery, 8).length ? parseList(answers.discovery, 8) : (Array.isArray(configuration.launchChannels) && configuration.launchChannels.length ? configuration.launchChannels : ['word of mouth', 'community forums', 'search']);
  const productName = String(configuration.productName || answers.productName || answers.product || 'the product').split(/[.\n]/)[0].replace(/^(?:my|our|a|an|the)\s+/i, '').trim().slice(0, 60) || 'the product';
  return {
    mode: configuration.mode === 'scenario' ? 'scenario' : 'product_launch',
    productName,
    productSummary: [answers.product, answers.problem, answers.differentiator].filter(Boolean).join(' ').slice(0, 1200) || String(configuration.scenarioBrief ?? ''),
    audience: answers.audience || answers.targetAudience || 'general audience',
    alternatives: answers.alternatives || 'existing alternatives',
    features, pricing: answers.pricing || 'pricing not yet announced', channels,
    scenarioBrief: String(configuration.scenarioBrief ?? answers.product ?? ''),
    sourceFacts: Array.isArray(research?.sourceFacts) ? research.sourceFacts.slice(0, 4).map(String) : [],
  };
}

export function generatePopulation(seedBase: string, count: number, ctx: PopulationContext): PersonSeed[] {
  const rnd = seededRandom(`${seedBase}:population`);
  const segments: Segment[] = [];
  // Distribute deterministically with weights; use largest-remainder style sequential allocation
  for (let i = 0; i < count; i++) {
    const r = rnd();
    let acc = 0; let chosen = SEGMENTS[SEGMENTS.length - 1];
    for (const seg of SEGMENTS) { acc += seg.weight; if (r <= acc) { chosen = seg; break; } }
    segments.push(chosen);
  }
  // Avoid a segment by pure chance being absent at small N while keeping variation
  const seen = new Set(segments.map(s => s.id));
  if (count >= 12) {
    let cursor = 0;
    for (const seg of SEGMENTS) { if (!seen.has(seg.id)) { segments[(cursor * 7 + 3) % count] = seg; cursor++; } }
  }
  const F = FIRST_NAMES.length; const L = LAST_NAMES.length;
  const off = Math.floor(rnd() * F); const off2 = Math.floor(rnd() * L);
  const seeds: PersonSeed[] = [];
  const usedNames = new Set<string>();
  // Split the population into the same number of controller groups the engine plans
  // (ceil(N/200), hard-capped at 5), evenly and in contiguous ordinal ranges. Each controller therefore
  // owns at most 200 people and every planned controller is actually used.
  const controllerCount = Math.min(5, Math.max(1, Math.ceil(count / 200)));
  for (let i = 0; i < count; i++) {
    const seg = segments[i];
    const fi = (i + off) % F;
    const block = Math.floor(i / F);
    let li = (off2 + fi * 13 + block * 37) % L;
    let name = `${FIRST_NAMES[fi]} ${LAST_NAMES[li]}`;
    // Guarantee distinct full names even with duplicate first/last name pools and up to 1,000 people.
    let guard = 0;
    while (usedNames.has(name) && guard++ < L) { li = (li + 1) % L; name = `${FIRST_NAMES[fi]} ${LAST_NAMES[li]}`; }
    usedNames.add(name);
    const ageSpan = seg.ageRange[1] - seg.ageRange[0];
    const age = Math.round(seg.ageRange[0] + rnd() * ageSpan);
    const techScore = seg.tech[0] + rnd() * (seg.tech[1] - seg.tech[0]);
    const techFamiliarity: 'low' | 'medium' | 'high' = techScore > 0.66 ? 'high' : techScore > 0.36 ? 'medium' : 'low';
    const personality = {
      openness: Math.round(15 + rnd() * 80), conscientiousness: Math.round(15 + rnd() * 80), extraversion: Math.round(15 + rnd() * 80),
      agreeableness: Math.round(15 + rnd() * 80), neuroticism: Math.round(15 + rnd() * 80),
    };
    const communicationStyle = personality.extraversion > 65 && personality.agreeableness > 55 ? COMM_STYLES[1] : personality.openness > 70 && personality.agreeableness < 45 ? COMM_STYLES[5] : personality.conscientiousness > 65 ? COMM_STYLES[2] : personality.extraversion > 60 ? COMM_STYLES[4] : COMM_STYLES[Math.floor(rnd() * COMM_STYLES.length)];
    const interests = [...new Set([...seg.interests.slice(0, 2), ...Array.from({ length: 2 }, () => pick(INTEREST_POOL, rnd))])];
    const life1 = pick(seg.life, rnd); const life2 = pick(seg.life, rnd);
    const alt = ctx.alternatives.split(/[,;\n]/).map(s => s.trim()).filter(Boolean).slice(0, 4).join(', ') || 'existing alternatives';
    const background = `${life1}. ${life2 !== life1 ? life2 + '. ' : ''}When the need comes up, they think of ${alt} or simply ${pick(ALTERNATIVE_ACTIONS, rnd)}.`;
    const expectations = [
      ...seg.preferences.slice(0, 2),
      `The product should make the underlying job easier without unnecessary steps` ,
    ];
    const frustrations = [...seg.frustrations.slice(0, 2), ...(ctx.pricing && /undecided|not yet|tbd|unknown/i.test(ctx.pricing) ? ['unclear pricing before investing time'] : [])];
    const goals = [...seg.goals.slice(0, 2), ...(ctx.scenarioBrief ? ['Understand how the situation affects people like them'] : [])];
    const memory: any[] = [
      { minute: -120, type: 'prior_experience', text: `Previously dealt with ${ctx.alternatives.split(/[,;\n]/)[0]?.trim() || 'the status quo'} when facing a similar need.`, importance: 0.5, sourceBacked: false },
    ];
    if (ctx.mode === 'scenario') {
      for (const fact of ctx.sourceFacts ?? []) memory.push({ minute: -60, type: 'source_material', text: `Read in provided source material: ${fact.slice(0, 260)}`, importance: 0.8, sourceBacked: true });
    }
    const state = {
      segmentId: seg.id, openness: personality.openness, conscientiousness: personality.conscientiousness, extraversion: personality.extraversion, agreeableness: personality.agreeableness, neuroticism: personality.neuroticism,
      influence: seg.influence[0] + rnd() * (seg.influence[1] - seg.influence[0]), susceptibility: seg.susceptibility[0] + rnd() * (seg.susceptibility[1] - seg.susceptibility[0]),
      priceSensitivity: seg.priceSensitivity[0] + rnd() * (seg.priceSensitivity[1] - seg.priceSensitivity[0]), skepticism: seg.skepticism[0] + rnd() * (seg.skepticism[1] - seg.skepticism[0]),
      needFit: seg.needFit[0] + rnd() * (seg.needFit[1] - seg.needFit[0]), priorBias: seg.priorBias[0] + rnd() * (seg.priorBias[1] - seg.priorBias[0]),
      techScore, rngSeed: Math.floor(rnd() * 1e9), communicationStyle, launchChannel: ctx.channels[Math.floor(rnd() * ctx.channels.length)], firstFeature: null, objections: [], reasons: [], retentionOutlook: null, usageIntent: null, friction: [], seenEvidence: [],
    };
    seeds.push({
      ordinal: i + 1, controllerIndex: Math.floor((i * controllerCount) / count) + 1, name, age, background, segmentId: seg.id, segmentLabel: seg.label,
      interests, techFamiliarity, digitalHabits: techFamiliarity === 'high' ? 'Comfortable across many apps and devices; notices performance and integrations.' : techFamiliarity === 'medium' ? 'Uses web and mobile apps daily; compares a few options before committing.' : 'Prefers simple, guided experiences and usually asks someone for help with new tools.',
      goals, preferences: [...seg.preferences], expectations, frustrations, personality, communicationStyle, memory, state,
    });
  }
  return seeds;
}
