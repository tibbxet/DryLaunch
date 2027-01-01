import { all, get, run } from './db.ts';
import { decryptSecret, now, parseJson } from './util.ts';
import { AI_TASKS, type AiTask } from '@drylaunch/shared';

export class AiNotConfiguredError extends Error {
  constructor(task: string) { super(`No AI provider is configured for task "${task}". Add a provider in AI Providers and assign a model route.`); this.name = 'AiNotConfiguredError'; }
}

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }
export interface CompleteOptions {
  task: AiTask; messages: ChatMessage[]; temperature?: number; maxTokens?: number; json?: boolean;
  signal?: AbortSignal; projectId?: string; timeoutMs?: number;
}
export interface CompleteResult { text: string; providerId: string; providerName: string; model: string; usage?: unknown; fallbackUsed?: boolean; }

interface ProviderRow { id: string; name: string; kind: string; base_url: string | null; api_key_enc: string | null; default_model: string | null; models_json: string; }

export function publicProvider(row: ProviderRow) {
  return {
    id: row.id, name: row.name, kind: row.kind, baseUrl: row.base_url, defaultModel: row.default_model,
    models: parseJson<string[]>(row.models_json, []), hasApiKey: Boolean(row.api_key_enc),
    createdAt: (row as any).created_at, updatedAt: (row as any).updated_at,
  };
}

function defaultBase(kind: string): string {
  switch (kind) {
    case 'openai': return 'https://api.openai.com/v1';
    case 'anthropic': return 'https://api.anthropic.com/v1';
    case 'gemini': return 'https://generativelanguage.googleapis.com/v1beta';
    case 'ollama': return 'http://localhost:11434/v1';
    default: return '';
  }
}

function routeFor(task: string, projectId?: string) {
  let row = get<any>('SELECT * FROM model_routes WHERE task=?', task);
  if (projectId) {
    const p = get<any>('SELECT ai_config_json FROM projects WHERE id=?', projectId);
    const cfg = parseJson<Record<string, any>>(p?.ai_config_json, {});
    const override = cfg?.routes?.[task] ?? cfg?.[task];
    if (override && override.providerId) row = { ...override, provider_id: override.providerId, fallback_provider_id: override.fallbackProviderId, fallback_model: override.fallbackModel };
  }
  return row;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number, signal?: AbortSignal): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('AI provider request timed out')), timeoutMs);
  const onAbort = () => ctrl.abort(signal?.reason ?? new Error('Aborted'));
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
}

export async function callProvider(
  provider: ProviderRow, model: string, messages: ChatMessage[], opts: { temperature?: number; maxTokens?: number; json?: boolean; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<{ text: string; usage?: unknown }> {
  const base = (provider.base_url || defaultBase(provider.kind)).replace(/\/+$/, '');
  const key = decryptSecret(provider.api_key_enc);
  const timeoutMs = opts.timeoutMs ?? 90000;
  const temperature = opts.temperature ?? 0.2;
  const maxTokens = opts.maxTokens ?? 1800;

  if (provider.kind === 'anthropic') {
    const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
    const body: any = { model, max_tokens: maxTokens, temperature, messages: messages.filter(m => m.role !== 'system').map(m => ({ role: m.role, content: m.content })) };
    if (system) body.system = system;
    const res = await fetchWithTimeout(`${base}/messages`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body: JSON.stringify(body) }, timeoutMs, opts.signal);
    if (!res.ok) throw new Error(`Anthropic ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data: any = await res.json();
    return { text: (data.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join(''), usage: data.usage };
  }

  if (provider.kind === 'gemini') {
    const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
    const contents = messages.filter(m => m.role !== 'system').map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
    const body: any = { contents, generationConfig: { temperature, maxOutputTokens: maxTokens, ...(opts.json ? { responseMimeType: 'application/json' } : {}) } };
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    const res = await fetchWithTimeout(`${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, timeoutMs, opts.signal);
    if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data: any = await res.json();
    const text = (data.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('');
    return { text, usage: data.usageMetadata };
  }

  // OpenAI-compatible: openai, openai_compatible, ollama
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (key) headers.authorization = `Bearer ${key}`;
  const body: any = { model, messages, temperature, max_tokens: maxTokens, ...(opts.json ? { response_format: { type: 'json_object' } } : {}) };
  const res = await fetchWithTimeout(`${base}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body) }, timeoutMs, opts.signal);
  if (!res.ok) throw new Error(`${provider.kind} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data: any = await res.json();
  const text = data.choices?.[0]?.message?.content ?? '';
  return { text: typeof text === 'string' ? text : JSON.stringify(text), usage: data.usage };
}

export async function complete(opts: CompleteOptions): Promise<CompleteResult> {
  const route = routeFor(opts.task, opts.projectId);
  if (!route?.provider_id) throw new AiNotConfiguredError(opts.task);
  const attempts: { providerId: string; model: string; fallback: boolean }[] = [{ providerId: route.provider_id, model: route.model || '', fallback: false }];
  if (route.fallback_provider_id) attempts.push({ providerId: route.fallback_provider_id, model: route.fallback_model || '', fallback: true });
  let lastErr: unknown;
  for (const attempt of attempts) {
    const provider = get<ProviderRow>('SELECT * FROM ai_providers WHERE id=?', attempt.providerId);
    if (!provider) { lastErr = new Error('Routed provider not found'); continue; }
    const model = attempt.model || provider.default_model || parseJson<string[]>(provider.models_json, [])[0];
    if (!model) { lastErr = new Error(`No model configured for provider ${provider.name}`); continue; }
    try {
      const out = await callProvider(provider, model, opts.messages, opts);
      return { text: out.text, providerId: provider.id, providerName: provider.name, model, usage: out.usage, fallbackUsed: attempt.fallback };
    } catch (e) { lastErr = e; }
  }
  throw lastErr instanceof Error ? lastErr : new Error('AI completion failed');
}

export async function listRemoteModels(provider: ProviderRow): Promise<string[]> {
  const base = (provider.base_url || defaultBase(provider.kind)).replace(/\/+$/, '');
  const key = decryptSecret(provider.api_key_enc);
  try {
    if (provider.kind === 'ollama' && !base.endsWith('/v1')) {
      const res = await fetchWithTimeout(`${base}/api/tags`, { headers: { accept: 'application/json' } }, 10000);
      if (!res.ok) return [];
      const d: any = await res.json(); return (d.models ?? []).map((m: any) => m.name);
    }
    const headers: Record<string, string> = { accept: 'application/json' };
    if (key) headers.authorization = `Bearer ${key}`;
    if (provider.kind === 'anthropic') { headers['x-api-key'] = key; headers['anthropic-version'] = '2023-06-01'; }
    const res = await fetchWithTimeout(`${base}/models`, { headers }, 10000);
    if (!res.ok) return [];
    const d: any = await res.json();
    const list = d.data ?? d.models ?? [];
    return list.map((m: any) => m.id ?? m.name).filter(Boolean).slice(0, 120);
  } catch { return []; }
}

export async function testProvider(provider: ProviderRow, model?: string): Promise<{ ok: boolean; message: string; models?: string[]; latencyMs: number }> {
  const started = Date.now();
  try {
    const models = await listRemoteModels(provider);
    const chosen = model || provider.default_model || models[0];
    if (!chosen) return { ok: false, message: 'Provider reachable but no model is configured or discoverable.', models, latencyMs: Date.now() - started };
    const out = await callProvider(provider, chosen, [{ role: 'user', content: 'Reply with the single word: ok' }], { maxTokens: 8, temperature: 0, timeoutMs: 20000 });
    return { ok: true, message: `Connected to ${provider.name} (${chosen}). Reply: ${out.text.slice(0, 60)}`, models, latencyMs: Date.now() - started };
  } catch (e: any) {
    return { ok: false, message: e?.message ?? 'Connection failed', latencyMs: Date.now() - started };
  }
}

export function aiConfiguredFor(task: string, projectId?: string): boolean {
  const r = routeFor(task, projectId);
  return Boolean(r?.provider_id && get('SELECT id FROM ai_providers WHERE id=?', r.provider_id));
}

export function bootstrapRoutes(): void {
  // No routes are auto-created: users explicitly connect and assign providers.
  if (!all('SELECT task FROM model_routes').length) {
    const t = now();
    for (const task of AI_TASKS) run('INSERT OR IGNORE INTO model_routes (task, updated_at) VALUES (?,?)', task, t);
  }
}

export function extractUsage(result: CompleteResult | null): { input?: number; output?: number } {
  const u: any = result?.usage ?? {};
  return { input: u.input_tokens ?? u.prompt_tokens ?? u.promptTokenCount, output: u.output_tokens ?? u.completion_tokens ?? u.candidatesTokenCount };
}
