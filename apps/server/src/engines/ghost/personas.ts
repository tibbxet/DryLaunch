import { all, get, insert, run, updateRow } from '../../db.ts';
import { id, now, parseJson } from '../../util.ts';

export interface PersonaInput {
  name: string; role?: string; background?: string; age?: number | null; interests?: string[]; techFamiliarity?: string;
  goals?: string[]; preferences?: string[]; expectations?: string[]; experience?: string; behaviors?: string[];
  accessibilityNeeds?: string; isPreset?: boolean;
}

export function personaRowToDTO(r: any) {
  return {
    id: r.id, projectId: r.project_id, name: r.name, role: r.role, background: r.background, age: r.age,
    interests: parseJson(r.interests_json, []), techFamiliarity: r.tech_familiarity, goals: parseJson(r.goals_json, []),
    preferences: parseJson(r.preferences_json, []), expectations: parseJson(r.expectations_json, []), experience: r.experience,
    behaviors: parseJson(r.behaviors_json, []), accessibilityNeeds: r.accessibility_needs, isPreset: Boolean(r.is_preset), createdAt: r.created_at,
  };
}

const PRESET_PERSONAS: PersonaInput[] = [
  {
    name: 'Maya Chen', role: 'First-time buyer', age: 29, background: 'Marketing coordinator at a mid-sized retailer. Shops online weekly and compares options before paying.', interests: ['deals', 'reviews', 'mobile shopping'], techFamiliarity: 'medium', goals: ['Complete a purchase quickly', 'Understand total cost before paying'], preferences: ['mobile-first', 'clear pricing'], expectations: ['Obvious next steps', 'No surprise fees'], experience: 'Uses Shopify storefronts and marketplaces regularly.', behaviors: ['Reads button labels carefully', 'Abandons forms that ask for unnecessary data'], isPreset: true,
  },
  {
    name: 'Darius Okafor', role: 'Security-conscious developer', age: 36, background: 'Backend engineer evaluating tools for a 40-person team. Reads docs before clicking around.', interests: ['APIs', 'self-hosting', 'privacy'], techFamiliarity: 'high', goals: ['Verify data handling and access controls', 'Find API limits and error behavior'], preferences: ['keyboard navigation', 'technical documentation'], expectations: ['Honest error messages', 'No dark patterns'], experience: 'Works with OAuth, webhooks and CI pipelines daily.', behaviors: ['Inspects network-heavy flows', 'Tests empty and invalid inputs'], isPreset: true,
  },
  {
    name: 'Elena Rossi', role: 'Non-technical founder', age: 45, background: 'Runs a small design studio. Evaluates software by whether her team can use it without training.', interests: ['productivity', 'design', 'small business'], techFamiliarity: 'low', goals: ['Set up an account without help', 'Understand what to do on each screen'], preferences: ['plain language', 'clear empty states'], expectations: ['No jargon', 'Visible confirmation after actions'], experience: 'Uses email, calendars and basic invoicing tools.', behaviors: ['Scans headings first', 'Gets stuck when labels are ambiguous'], accessibilityNeeds: 'Prefers larger text and strong contrast.', isPreset: true,
  },
  {
    name: 'Sam Rivera', role: 'Accessibility advocate', age: 33, background: 'Community organizer who relies on keyboard navigation and screen-reader-friendly markup.', interests: ['accessibility', 'civic tech', 'podcasts'], techFamiliarity: 'medium', goals: ['Complete the key journey with keyboard only', 'Check focus visibility and form labels'], preferences: ['visible focus states', 'semantic controls'], expectations: ['Forms with proper labels', 'Errors announced clearly'], experience: 'Tests public sector websites for WCAG basics.', behaviors: ['Tabs through controls', 'Checks whether errors explain how to recover'], accessibilityNeeds: 'Low vision; keyboard-first navigation and reduced motion.', isPreset: true,
  },
  {
    name: 'Priya Nair', role: 'Impatient power user', age: 26, background: 'Freelance operations consultant juggling multiple clients. Expects fast flows and resents friction.', interests: ['automation', 'shortcuts', 'finance'], techFamiliarity: 'high', goals: ['Finish the task in under two minutes', 'Find pricing without talking to sales'], preferences: ['fast transitions', 'no forced signup before value'], expectations: ['Working links', 'Saved state'], experience: 'Early adopter of SaaS tools and browser extensions.', behaviors: ['Clicks the most direct call to action', 'Notices slow or broken requests'], isPreset: true,
  },
  {
    name: 'Tom Becker', role: 'Cautious comparison shopper', age: 52, background: 'Retired teacher planning purchases carefully. Wants reassurance before committing.', interests: ['gardening', 'consumer rights', 'travel'], techFamiliarity: 'low', goals: ['Compare options side by side', 'Find cancellation and refund terms'], preferences: ['desktop', 'detailed explanations'], expectations: ['Pricing in plain numbers', 'Easy way back'], experience: 'Comfortable with email and banking sites; wary of new apps.', behaviors: ['Backtracks often', 'Looks for trust signals and contact info'], isPreset: true,
  },
  {
    name: 'Aisha Bello', role: 'Mobile social shopper', age: 22, background: 'University student who discovers products through social feeds and mostly uses a phone with intermittent data.', interests: ['fashion', 'short video', 'student discounts'], techFamiliarity: 'medium', goals: ['Explore on a narrow screen', 'Save or share something interesting'], preferences: ['thumb-friendly controls', 'social proof'], expectations: ['Layout works without horizontal scrolling', 'Fast on slow connections'], experience: 'Heavy mobile social user; rarely reads long docs.', behaviors: ['Scrolls before reading', 'Tries the most prominent card or button'], isPreset: true,
  },
  {
    name: 'Jonas Lindqvist', role: 'Returning customer', age: 41, background: 'Small business owner who used a similar product before and expects the account area to be straightforward.', interests: ['operations', 'invoices', 'coffee'], techFamiliarity: 'medium', goals: ['Sign in and reach account settings', 'Check whether previous expectations are met'], preferences: ['predictable navigation', 'clear account status'], expectations: ['Password reset that works', 'No surprise onboarding again'], experience: 'Uses accounting and inventory SaaS weekly.', behaviors: ['Looks for account menu immediately', 'Tests logout and sign-in paths'], isPreset: true,
  },
];

export function ensurePresetPersonas(): void {
  const existing = all<any>("SELECT name FROM personas WHERE is_preset=1");
  const names = new Set(existing.map(r => r.name));
  for (const p of PRESET_PERSONAS) if (!names.has(p.name)) createPersona(p, null);
}

export function createPersona(input: PersonaInput, projectId: string | null) {
  const pid = id('per');
  insert('personas', {
    id: pid, project_id: projectId, name: input.name.trim().slice(0, 120), role: (input.role ?? '').slice(0, 160), background: (input.background ?? '').slice(0, 2000),
    age: input.age ?? null, interests_json: JSON.stringify(input.interests ?? []), tech_familiarity: input.techFamiliarity ?? 'medium',
    goals_json: JSON.stringify(input.goals ?? []), preferences_json: JSON.stringify(input.preferences ?? []), expectations_json: JSON.stringify(input.expectations ?? []),
    experience: (input.experience ?? '').slice(0, 1500), behaviors_json: JSON.stringify(input.behaviors ?? []), accessibility_needs: (input.accessibilityNeeds ?? '').slice(0, 1000),
    is_preset: input.isPreset ? 1 : 0, created_at: now(),
  });
  return personaRowToDTO(get('SELECT * FROM personas WHERE id=?', pid));
}

export function listPersonas(projectId?: string) {
  const rows = projectId
    ? all<any>('SELECT * FROM personas WHERE project_id=? OR project_id IS NULL ORDER BY is_preset DESC, name ASC', projectId)
    : all<any>('SELECT * FROM personas ORDER BY is_preset DESC, name ASC');
  return rows.map(personaRowToDTO);
}

export function getPersona(personaId: string) {
  const row = get<any>('SELECT * FROM personas WHERE id=?', personaId);
  return row ? personaRowToDTO(row) : null;
}

export function updatePersona(personaId: string, patch: Partial<PersonaInput>) {
  const row = get<any>('SELECT * FROM personas WHERE id=?', personaId);
  if (!row) return null;
  if (row.is_preset) throw Object.assign(new Error('Preset personas are read-only; duplicate or create a custom persona instead.'), { statusCode: 400 });
  const map: Record<string, string> = {
    name: 'name', role: 'role', background: 'background', age: 'age', techFamiliarity: 'tech_familiarity', experience: 'experience', accessibilityNeeds: 'accessibility_needs',
  };
  const fields: Record<string, unknown> = {};
  for (const [k, col] of Object.entries(map)) if ((patch as any)[k] !== undefined) fields[col] = (patch as any)[k];
  for (const [k, col] of Object.entries({ interests: 'interests_json', goals: 'goals_json', preferences: 'preferences_json', expectations: 'expectations_json', behaviors: 'behaviors_json' })) {
    if ((patch as any)[k] !== undefined) fields[col] = JSON.stringify((patch as any)[k]);
  }
  updateRow('personas', personaId, fields);
  return getPersona(personaId);
}

export function deletePersona(personaId: string): boolean {
  const row = get<any>('SELECT * FROM personas WHERE id=?', personaId);
  if (!row) return false;
  if (row.is_preset) throw Object.assign(new Error('Preset personas cannot be deleted'), { statusCode: 400 });
  run('DELETE FROM personas WHERE id=?', personaId);
  return true;
}

export function personaPromptBlock(p: ReturnType<typeof personaRowToDTO>): string {
  return [
    `Name: ${p.name}`, `Role: ${p.role}`, `Age: ${p.age ?? 'unspecified'}`, `Background: ${p.background}`,
    `Technical familiarity: ${p.techFamiliarity}`, `Interests: ${p.interests.join(', ')}`, `Goals: ${p.goals.join('; ')}`,
    `Preferences: ${p.preferences.join('; ')}`, `Expectations: ${p.expectations.join('; ')}`, `Experience: ${p.experience}`,
    `Behavioral traits: ${p.behaviors.join('; ')}`, `Accessibility needs: ${p.accessibilityNeeds || 'none stated'}`,
  ].join('\n');
}
