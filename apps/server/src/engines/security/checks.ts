import type { Confidence, ScopeConfig, Severity } from '@drylaunch/shared';
import { randomBytes } from 'node:crypto';
import { BudgetError, ScopeError, ScopedHttpClient, cookieHeader, cookieHeaderFromSetCookies, isUrlInScope, mergeCookieJar, parseSetCookie } from './scope.ts';

export interface FindingDraft {
  title: string; severity: Severity; confidence: Confidence; category: string; endpoint: string;
  description: string; impact: string; remediation: string; correlationKey: string; validationMethod: string;
  details?: Record<string, unknown>;
}
export interface PositiveControl { control: string; status: 'verified'; detail: string; endpoint?: string; }
export interface CheckResult { findings: FindingDraft[]; positives: PositiveControl[]; notes: string[]; }

export interface FormField { name: string; type: string; value: string; placeholder?: string; autocomplete?: string; required?: boolean; minlength?: number; pattern?: string; }
export interface FormInfo { pageUrl: string; action: string; method: string; fields: FormField[]; hasPassword: boolean; textareaCount: number; }
export interface PageInfo { url: string; status: number; title: string; contentType: string; links: string[]; forms: FormInfo[]; scripts: string[]; meta: Record<string, string>; }
export interface CookieFlag { name: string; secure: boolean; httpOnly: boolean; sameSite: string | null; path?: string; domain?: string; }
export interface ReconInventory {
  targetUrl: string; finalUrl: string; status: number; https: boolean; headers: Record<string, string>; setCookieFlags: CookieFlag[];
  title: string; pages: PageInfo[]; links: string[]; forms: FormInfo[]; scripts: string[]; apiEndpoints: {method: string; path: string}[]; apiSpec: { url: string; title: string; pathCount: number; endpoints: { method: string; path: string }[] } | null;
  techHints: string[]; cookieFlags: CookieFlag[]; notes: string[];
}

function decodeHtml(s: string): string { return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>'); }

function parseAttrs(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag))) {
    if (m[1].toLowerCase() === 'form' || tag.startsWith(m[0])) { /* skip the tag name token */ }
    const name = m[1].toLowerCase();
    if (!m[2] && !m[3] && !m[4] && name === tag.trim().split(/\s/)[0].toLowerCase()) continue;
    attrs[name] = decodeHtml(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

export function extractAnchors(html: string, baseUrl: string): string[] {
  const out: string[] = [];
  const re = /<a\b([^>]*)>/gi; let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const a = parseAttrs('a ' + m[1]); const href = a.href;
    if (!href || href.startsWith('#') || /^(?:javascript|mailto|tel|data):/i.test(href)) continue;
    try { const u = new URL(href, baseUrl); if (['http:', 'https:'].includes(u.protocol)) { u.hash = ''; out.push(u.toString()); } } catch {}
  }
  return [...new Set(out)];
}

export function extractForms(html: string, pageUrl: string): FormInfo[] {
  const out: FormInfo[] = [];
  const fre = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi; let fm: RegExpExecArray | null;
  while ((fm = fre.exec(html))) {
    const fa = parseAttrs('form ' + fm[1]); const inner = fm[2];
    let action = pageUrl;
    try { action = new URL(fa.action || '', pageUrl).toString(); } catch {}
    const method = (fa.method || 'get').toLowerCase();
    const fields: FormField[] = [];
    const ire = /<(input|textarea|select|button)\b([^>]*)>/gi; let im: RegExpExecArray | null;
    let textareaCount = 0;
    while ((im = ire.exec(inner))) {
      const tag = im[1].toLowerCase(); const a = parseAttrs(tag + ' ' + im[2]);
      if (tag === 'textarea') textareaCount++;
      if (tag === 'button') continue;
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        fields.push({
          name: a.name || '', type: tag === 'input' ? (a.type || 'text').toLowerCase() : tag, value: a.value || '', placeholder: a.placeholder,
          autocomplete: a.autocomplete, required: 'required' in a, minlength: a.minlength ? Number(a.minlength) : undefined, pattern: a.pattern,
        });
      }
    }
    out.push({ pageUrl, action, method, fields, hasPassword: fields.some(f => f.type === 'password'), textareaCount });
  }
  return out;
}

export function extractScripts(html: string, baseUrl: string): string[] {
  const out: string[] = []; const re = /<script\b([^>]*)>/gi; let m: RegExpExecArray | null;
  while ((m = re.exec(html))) { const a = parseAttrs('script ' + m[1]); if (a.src) { try { out.push(new URL(a.src, baseUrl).toString()); } catch {} } }
  return [...new Set(out)];
}

export function extractMeta(html: string): Record<string, string> {
  const out: Record<string, string> = {}; const re = /<meta\b([^>]*)>/gi; let m: RegExpExecArray | null;
  while ((m = re.exec(html))) { const a = parseAttrs('meta ' + m[1]); const name = (a.name || a.property || '').toLowerCase(); if (name) out[name] = a.content || ''; }
  return out;
}
function extractTitle(html: string): string { const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i); return m ? decodeHtml(m[1]).replace(/\s+/g, ' ').trim().slice(0, 200) : ''; }
export function cookieFlagsFromSetCookies(setCookies: string[]): CookieFlag[] {
  return setCookies.map(c => { const p = parseSetCookie(c); return { name: p.name, secure: 'secure' in p.attributes, httpOnly: 'httponly' in p.attributes, sameSite: typeof p.attributes.samesite === 'string' ? p.attributes.samesite : null, path: typeof p.attributes.path === 'string' ? p.attributes.path : undefined, domain: typeof p.attributes.domain === 'string' ? p.attributes.domain : undefined }; });
}
function isHtml(res: { headers: Record<string, string> }): boolean { return /text\/html|application\/xhtml/i.test(res.headers['content-type'] ?? ''); }
function sameOrigin(a: string, b: string): boolean { try { return new URL(a).origin === new URL(b).origin; } catch { return false; } }

const RECON_MAX_PAGES = 12;

export async function runRecon(client: ScopedHttpClient, scope: ScopeConfig, notes: string[]): Promise<ReconInventory> {
  const entry = await client.request(scope.targetUrl);
  const entryFlags = cookieFlagsFromSetCookies(entry.setCookies);
  const inventory: ReconInventory = {
    targetUrl: scope.targetUrl, finalUrl: entry.url, status: entry.status, https: entry.url.startsWith('https://'), headers: entry.headers,
    setCookieFlags: entryFlags, title: '', pages: [], links: [], forms: [], scripts: [], apiEndpoints: [], apiSpec: null, techHints: [], cookieFlags: [...entryFlags], notes,
  };
  const tech = new Set<string>();
  if (entry.headers.server) tech.add(`Server: ${entry.headers.server}`);
  if (entry.headers['x-powered-by']) tech.add(`X-Powered-By: ${entry.headers['x-powered-by']}`);
  const entryHtml = entry.bodyText;
  inventory.title = extractTitle(entryHtml);
  const meta = extractMeta(entryHtml);
  if (meta.generator) tech.add(`Generator: ${meta.generator}`);
  // API docs are common discovery sources; bounded attempts, never fatal
  for (const p of ['/openapi.json', '/swagger.json']) {
    if (client.remainingRequests < 25 || client.remainingMs < 20000) break;
    try {
      const r = await client.request(new URL(p, entry.url).toString());
      if (r.status === 200 && /json/i.test(r.headers['content-type'] ?? '') && !isHtml(r)) {
        try {
          const doc = JSON.parse(r.bodyText);
          if (doc && (doc.openapi || doc.swagger) && doc.paths && typeof doc.paths === 'object') {
            const endpoints: { method: string; path: string }[] = [];
            for (const [path, methods] of Object.entries(doc.paths)) {
              if (methods && typeof methods === 'object') for (const m of Object.keys(methods as object)) if (['get', 'post', 'put', 'patch', 'delete', 'head', 'options'].includes(m.toLowerCase())) endpoints.push({ method: m.toUpperCase(), path: path.slice(0, 240) });
            }
            inventory.apiSpec = { url: r.url, title: String(doc.info?.title ?? 'API specification').slice(0, 160), pathCount: endpoints.length, endpoints: endpoints.slice(0, 80) };
            inventory.apiEndpoints.push(...endpoints.slice(0, 80));
            notes.push(`OpenAPI/Swagger specification discovered at ${r.url} (${endpoints.length} documented operations).`);
            break;
          }
        } catch {}
      }
    } catch (e) { if (e instanceof BudgetError) throw e; }
  }

  // BFS crawl of same-scope HTML pages, including forms and links
  const queue: string[] = [entry.url];
  const seen = new Set<string>([entry.url]);
  let parsedEntry = false;
  while (queue.length && inventory.pages.length < RECON_MAX_PAGES) {
    const u = queue.shift()!;
    let res: { url: string; status: number; headers: Record<string, string>; setCookies: string[]; bodyText: string } | null = null;
    if (u === entry.url) res = entry;
    else {
      if (client.remainingRequests < 15 || client.remainingMs < 10000) { notes.push('Crawl stopped early to preserve request/time budget for active checks.'); break; }
      try { res = await client.request(u); } catch (e) { if (e instanceof BudgetError) throw e; continue; }
    }
    const flags = cookieFlagsFromSetCookies(res!.setCookies);
    for (const f of flags) if (!inventory.cookieFlags.some(c => c.name === f.name && c.path === f.path && c.domain === f.domain)) inventory.cookieFlags.push(f);
    if (!isHtml(res!)) continue;
    const html = res!.bodyText;
    const pageLinks = extractAnchors(html, res!.url);
    const forms = extractForms(html, res!.url);
    const scripts = extractScripts(html, res!.url);
    const page: PageInfo = { url: res!.url, status: res!.status, title: extractTitle(html), contentType: res!.headers['content-type'] ?? '', links: pageLinks, forms, scripts, meta: extractMeta(html) };
    inventory.pages.push(page);
    if (u === entry.url && !parsedEntry) { inventory.title = page.title || inventory.title; parsedEntry = true; }
    for (const f of forms) inventory.forms.push(f);
    for (const s of scripts) if (!inventory.scripts.includes(s)) inventory.scripts.push(s);
    for (const l of pageLinks) {
      if (!inventory.links.includes(l)) inventory.links.push(l);
      if (/\/api\//i.test(l) && inventory.apiEndpoints.length < 60) { try { const x = new URL(l); if (!inventory.apiEndpoints.some(e => e.path === x.pathname)) inventory.apiEndpoints.push({ method: 'GET', path: x.pathname.slice(0, 240) }); } catch {} }
      const inScope = isUrlInScope(l, scope).ok;
      if (inScope && !seen.has(l) && queue.length < 80) {
        const looksAsset = /\.(?:png|jpe?g|gif|svg|webp|ico|css|js|map|woff2?|ttf|pdf|zip|mp4|mp3)(?:$|\?)/i.test(new URL(l).pathname);
        if (!looksAsset) { seen.add(l); queue.push(l); }
      }
    }
  }
  for (const e of scope.apiEndpoints) {
    const p = e.startsWith('http') ? e : (() => { try { return new URL(e, entry.url).toString(); } catch { return e; } })();
    inventory.links.push(p);
  }
  // third-party scripts are useful inventory but not fetched
  for (const s of inventory.scripts) { try { const h = new URL(s).hostname; if (!scope.authorizedDomains.some(d => h === d || h.endsWith('.' + d))) tech.add(`Third-party script: ${h}`); } catch {} }
  inventory.techHints = [...tech];
  return inventory;
}

const CONTROL_HEADERS: { id: string; label: string; severity: Severity; test: (headers: Record<string, string>) => { present: boolean; detail: string } }[] = [
  { id: 'csp', label: 'Content-Security-Policy', severity: 'medium', test: h => ({ present: Boolean(h['content-security-policy']), detail: h['content-security-policy'] ? `Content-Security-Policy is present (${h['content-security-policy'].slice(0, 120)}).` : 'No Content-Security-Policy header was returned; the browser has no declared restriction on script, style or frame sources.' }) },
  { id: 'frame', label: 'Clickjacking protection', severity: 'low', test: h => { const xfo = (h['x-frame-options'] ?? '').toUpperCase(); const csp = h['content-security-policy'] ?? ''; const fa = /frame-ancestors\s+([^;]+)/i.exec(csp); const ok = xfo === 'DENY' || xfo === 'SAMEORIGIN' || Boolean(fa && !/frame-ancestors\s+\*/i.test(fa[0])); return { present: ok, detail: ok ? `Framing is restricted (${xfo || `CSP frame-ancestors ${fa![1].trim()}`}).` : 'Neither X-Frame-Options (DENY/SAMEORIGIN) nor a restrictive CSP frame-ancestors directive was returned, so pages may be embedded by other sites.' }; } },
  { id: 'nosniff', label: 'X-Content-Type-Options', severity: 'low', test: h => ({ present: (h['x-content-type-options'] ?? '').toLowerCase().includes('nosniff'), detail: 'X-Content-Type-Options: nosniff was returned.' }) },
  { id: 'referrer', label: 'Referrer-Policy', severity: 'low', test: h => { const v = (h['referrer-policy'] ?? '').toLowerCase(); return { present: ['no-referrer', 'strict-origin', 'strict-origin-when-cross-origin', 'same-origin', 'no-referrer-when-downgrade'].some(x => v.includes(x)), detail: `Referrer-Policy is ${v || 'not set'}.` }; } },
  { id: 'hsts', label: 'Strict-Transport-Security', severity: 'low', test: h => { const v = h['strict-transport-security']; if (!v) return { present: false, detail: 'No Strict-Transport-Security header was returned on an HTTPS response.' }; const m = /max-age=(\d+)/i.exec(v); return { present: Boolean(m && Number(m[1]) >= 15552000), detail: m && Number(m[1]) >= 15552000 ? `HSTS is present (max-age=${m[1]}).` : `HSTS max-age is too short (${v}).` }; } },
];

export async function runHeaders(client: ScopedHttpClient, scope: ScopeConfig, inventory: ReconInventory): Promise<CheckResult> {
  const findings: FindingDraft[] = []; const positives: PositiveControl[] = []; const notes: string[] = [];
  const headers = inventory.headers; const isHttps = inventory.https;
  for (const c of CONTROL_HEADERS) {
    if (c.id === 'hsts' && !isHttps) { notes.push('HSTS is only meaningful over HTTPS; skipped because the crawl entry URL is HTTP.'); continue; }
    const r = c.test(headers);
    if (r.present) positives.push({ control: c.label, status: 'verified', detail: r.detail, endpoint: inventory.finalUrl });
    else findings.push({
      title: `Missing ${c.label} header`, severity: c.severity, confidence: 'confirmed', category: 'security-headers', endpoint: inventory.finalUrl,
      description: `The entry response from ${inventory.finalUrl} (HTTP ${inventory.status}) ${r.detail}`, impact: c.id === 'csp' ? 'Without a Content-Security-Policy, injected scripts or untrusted frames have fewer browser-enforced restrictions, increasing the impact of XSS and supply-chain compromise.' : c.id === 'frame' ? 'Attackers can overlay or frame the application to trick signed-in users into unintended actions (clickjacking).' : c.id === 'nosniff' ? 'Browsers may MIME-sniff responses and execute content in an unintended context.' : c.id === 'hsts' ? 'First-visit HTTP requests can be intercepted and downgraded before the browser learns to use HTTPS.' : 'Full referrer URLs may leak to third parties in the Referer header.', remediation: c.id === 'csp' ? 'Define a Content-Security-Policy that restricts default-src, script-src and frame-ancestors; roll it out in report-only mode first if needed.' : c.id === 'frame' ? 'Send X-Frame-Options: DENY (or SAMEORIGIN where embedding is required) and prefer CSP frame-ancestors.' : c.id === 'nosniff' ? 'Send X-Content-Type-Options: nosniff on all responses.' : c.id === 'hsts' ? 'Send Strict-Transport-Security with max-age of at least 15552000 and includeSubDomains where appropriate.' : 'Send a Referrer-Policy such as strict-origin-when-cross-origin or no-referrer.', correlationKey: `header:${c.id}`, validationMethod: 'Inspected response headers on the entry response.',
    });
  }
  if (headers['permissions-policy']) positives.push({ control: 'Permissions-Policy', status: 'verified', detail: `Permissions-Policy is present (${headers['permissions-policy'].slice(0, 100)}).`, endpoint: inventory.finalUrl });
  else notes.push('Permissions-Policy header not present (informational; not counted as a vulnerability).');
  if (headers.server && /\d/.test(headers.server)) findings.push({
    title: 'Server software and version disclosed in response headers', severity: 'low', confidence: 'confirmed', category: 'information-disclosure', endpoint: inventory.finalUrl,
    description: `The response includes the header Server: ${headers.server}, which discloses server software and potentially its version.`, impact: 'Version banners help attackers map the deployment to known exploits.', remediation: 'Suppress or generalize version banners at the reverse proxy or application server.', correlationKey: 'header:server-banner', validationMethod: 'Inspected response headers.',
  });
  if (headers['x-powered-by']) findings.push({
    title: 'Application framework disclosed via X-Powered-By', severity: 'low', confidence: 'confirmed', category: 'information-disclosure', endpoint: inventory.finalUrl,
    description: `The response includes X-Powered-By: ${headers['x-powered-by']}.`, impact: 'Framework disclosure reduces attacker effort when targeting known framework vulnerabilities.', remediation: 'Disable X-Powered-By in the framework or server configuration.', correlationKey: 'header:x-powered-by', validationMethod: 'Inspected response headers.',
  });
  // Cookie flags
  if (inventory.cookieFlags.length) {
    const flags = inventory.cookieFlags;
    const sessionRe = /sess|sid|token|auth|jwt|remember/i;
    const unsessionFlagged = flags.filter(c => !c.httpOnly && sessionRe.test(c.name));
    if (unsessionFlagged.length) findings.push({
      title: 'Session cookie without HttpOnly flag', severity: 'medium', confidence: 'confirmed', category: 'cookie-security', endpoint: inventory.finalUrl,
      description: `Set-Cookie for session-like cookie(s) ${unsessionFlagged.map(c => c.name).join(', ')} lacks HttpOnly.`, impact: 'If any script runs on the page (for example through XSS), it can read the cookie value and hijack the session.', remediation: 'Set HttpOnly on all authentication/session cookies.', correlationKey: 'cookie:httponly', validationMethod: 'Inspected Set-Cookie attributes.',
    });
    const insecure = isHttps ? flags.filter(c => !c.secure && (sessionRe.test(c.name) || c.sameSite?.toLowerCase() === 'none')) : [];
    if (insecure.length) findings.push({
      title: 'Cookie missing Secure flag on an HTTPS site', severity: 'medium', confidence: 'confirmed', category: 'cookie-security', endpoint: inventory.finalUrl,
      description: `${insecure.map(c => c.name).join(', ')} did not include the Secure attribute even though the site is served over HTTPS.`, impact: 'The cookie could be sent over an unencrypted HTTP request if one is ever made, exposing it to interception.', remediation: 'Add the Secure attribute to all cookies, especially session and SameSite=None cookies.', correlationKey: 'cookie:secure', validationMethod: 'Inspected Set-Cookie attributes.',
    });
    const noSameSite = flags.filter(c => !c.sameSite && sessionRe.test(c.name));
    if (noSameSite.length) {
      findings.push({
        title: 'Session cookie without explicit SameSite attribute', severity: 'low', confidence: 'confirmed', category: 'cookie-security', endpoint: inventory.finalUrl,
        description: `Session-like cookie(s) ${noSameSite.map(c => c.name).join(', ')} did not set SameSite. Modern browsers default to Lax, but older clients and non-browser contexts may not.`, impact: 'Cross-site requests may carry the cookie in browsers that default to no SameSite restriction, weakening CSRF defenses.', remediation: 'Explicitly set SameSite=Lax or SameSite=Strict on session cookies.', correlationKey: 'cookie:samesite', validationMethod: 'Inspected Set-Cookie attributes.',
      });
    }
    const secureCount = flags.filter(c => c.secure && c.httpOnly).length;
    if (secureCount) positives.push({ control: 'Cookie hardening', status: 'verified', detail: `${secureCount} of ${flags.length} observed cookie(s) set both Secure and HttpOnly.`, endpoint: inventory.finalUrl });
    if (flags.some(c => c.sameSite && ['lax', 'strict'].includes(c.sameSite.toLowerCase()))) positives.push({ control: 'SameSite cookies', status: 'verified', detail: 'At least one observed cookie explicitly sets SameSite=Lax or Strict.', endpoint: inventory.finalUrl });
  }
  // HTTPS enforcement
  if (isHttps) positives.push({ control: 'HTTPS in use', status: 'verified', detail: `The crawled application is served over HTTPS (${new URL(inventory.finalUrl).origin}).`, endpoint: inventory.finalUrl });
  else {
    let httpsStatus: number | null = null; let httpsUrl = '';
    try {
      const httpsUrlObj = new URL(inventory.finalUrl); httpsUrlObj.protocol = 'https:'; httpsUrl = httpsUrlObj.toString();
      if (isUrlInScope(httpsUrl, scope).ok) { const r = await client.request(httpsUrl, { followRedirects: false }); httpsStatus = r.status; }
    } catch (e) { if (e instanceof BudgetError) notes.push('HTTPS availability check skipped: request budget exhausted.'); }
    const finalIsHttps = inventory.finalUrl.startsWith('https://');
    if (finalIsHttps) positives.push({ control: 'HTTPS redirect', status: 'verified', detail: 'The HTTP target redirects to HTTPS.', endpoint: inventory.finalUrl });
    else if (httpsStatus !== null && httpsStatus > 0) findings.push({
      title: 'Application does not redirect HTTP traffic to HTTPS', severity: scope.environment === 'production' ? 'high' : 'low', confidence: 'confirmed', category: 'transport-security', endpoint: inventory.targetUrl,
      description: `The target responded on plain HTTP (${inventory.finalUrl}) and an HTTPS endpoint is available (HTTP ${httpsStatus}), but HTTP traffic was not redirected to HTTPS.`, impact: 'Traffic sent over HTTP can be read or modified in transit, including credentials and session cookies.', remediation: 'Redirect all HTTP requests to HTTPS with a permanent redirect and enable HSTS on the HTTPS endpoint.', correlationKey: 'transport:https-redirect', validationMethod: 'Compared HTTP entry response with the HTTPS endpoint response.',
    });
    else findings.push({
      title: 'Application is served without HTTPS', severity: scope.environment === 'production' ? 'high' : 'low', confidence: 'confirmed', category: 'transport-security', endpoint: inventory.finalUrl,
      description: `The entry URL uses plain HTTP and no working HTTPS endpoint was found on the same host within scope.`, impact: 'All traffic, including credentials and session data, is transmitted unencrypted.', remediation: 'Terminate TLS at the application or reverse proxy and redirect HTTP to HTTPS.', correlationKey: 'transport:https-available', validationMethod: 'Checked the crawled scheme and attempted an in-scope HTTPS request.',
    });
  }
  return { findings, positives, notes };
}

interface ExposureProbe { path: string; severity: Severity; title: string; validate: (body: string, contentType: string, status: number) => { hit: boolean; description?: string; remediation?: string; impact?: string } }

export async function runExposure(client: ScopedHttpClient, scope: ScopeConfig, inventory: ReconInventory): Promise<CheckResult> {
  const findings: FindingDraft[] = []; const positives: PositiveControl[] = []; const notes: string[] = [];
  const base = new URL(inventory.finalUrl); const origin = base.origin;
  let baseline: { status: number; body: string; contentType: string } | null = null;
  const soft404Path = `/.drylaunch-not-found-${randomBytes(5).toString('hex')}`;
  try { const r = await client.request(origin + soft404Path); baseline = { status: r.status, body: r.bodyText, contentType: r.headers['content-type'] ?? '' }; } catch (e) { if (e instanceof BudgetError) throw e; }
  const looksSoft = (status: number, body: string, ct: string): boolean => {
    if (!baseline) return false;
    if (status !== baseline.status) return false;
    if (status === 200 && /html/i.test(ct) && /html/i.test(baseline.contentType)) {
      const a = body.replace(/\s+/g, ' ').trim(); const b = baseline.body.replace(/\s+/g, ' ').trim();
      if (a === b) return true;
      if (Math.abs(a.length - b.length) < Math.max(40, b.length * 0.03) && a.slice(0, 160) === b.slice(0, 160)) return true;
    }
    return status === 200 && body.length === 0 && baseline.body.length === 0;
  };
  const probes: ExposureProbe[] = [
    { path: '/.env', severity: 'high', title: 'Environment configuration file (.env) is publicly accessible', validate: (b, ct, s) => { const keyLines = b.split('\n').filter(l => /^[A-Z][A-Z0-9_]{2,}\s*=/.test(l.trim())); const hit = s === 200 && !/<html/i.test(b) && keyLines.length >= 2; return { hit, description: hit ? `Requesting /.env returned HTTP 200 with ${keyLines.length} KEY=VALUE entries (names include ${keyLines.slice(0, 6).map(l => l.split('=')[0]).join(', ')}). Contents are redacted in evidence.` : undefined }; } },
    { path: '/.git/HEAD', severity: 'high', title: 'Git repository metadata is publicly accessible', validate: (b, _ct, s) => ({ hit: s === 200 && /^(?:ref:\s+refs\/|[0-9a-f]{40})/m.test(b.trim()), description: 'Requesting /.git/HEAD returned a Git ref or object hash, indicating the .git directory is served.' }) },
    { path: '/.git/config', severity: 'high', title: 'Git repository configuration is publicly accessible', validate: (b, _ct, s) => ({ hit: s === 200 && /\[core\]|\[remote\s+"/i.test(b), description: 'Requesting /.git/config returned Git configuration content, which often includes repository remotes and credential helpers.' }) },
    { path: '/phpinfo.php', severity: 'high', title: 'PHP information page (phpinfo) is publicly accessible', validate: (b, _ct, s) => ({ hit: s === 200 && /phpinfo\(\)|PHP Version/i.test(b), description: 'Requesting /phpinfo.php returned a PHP configuration page exposing extensions, paths and environment settings.' }) },
    { path: '/actuator/env', severity: 'high', title: 'Spring Boot Actuator environment endpoint is exposed', validate: (b, _ct, s) => { let hit = false; if (s === 200) { try { const j = JSON.parse(b); hit = Array.isArray(j.propertySources) || Array.isArray(j.activeProfiles); } catch {} } return { hit, description: 'Requesting /actuator/env returned environment property sources, which can include credentials and internal configuration.' }; } },
    { path: '/server-status', severity: 'medium', title: 'Apache server-status page is publicly accessible', validate: (b, _ct, s) => ({ hit: s === 200 && /Apache Server Status/i.test(b), description: 'Requesting /server-status returned the Apache status page, disclosing active requests and internal paths.' }) },
    { path: '/backup.sql', severity: 'high', title: 'Database dump is publicly accessible', validate: (b, ct, s) => ({ hit: s === 200 && /sql|plain|octet/i.test(ct) && /CREATE TABLE|INSERT INTO/i.test(b), description: 'Requesting /backup.sql returned SQL dump content (CREATE TABLE / INSERT statements).' }) },
    { path: '/db.sql', severity: 'high', title: 'Database dump is publicly accessible', validate: (b, ct, s) => ({ hit: s === 200 && /sql|plain|octet/i.test(ct) && /CREATE TABLE|INSERT INTO/i.test(b), description: 'Requesting /db.sql returned SQL dump content.' }) },
    { path: '/package.json', severity: 'info', title: 'Package manifest (package.json) is publicly accessible', validate: (b, _ct, s) => { let hit = false; if (s === 200) { try { const j = JSON.parse(b); hit = Boolean(j.dependencies || j.devDependencies || (j.name && j.version)); } catch {} } return { hit, description: 'Requesting /package.json returned the Node.js package manifest, disclosing exact dependency versions.' }; } },
    { path: '/openapi.json', severity: 'info', title: 'API specification is publicly accessible', validate: (b, _ct, s) => { let hit = false; let n = 0; if (s === 200) { try { const j = JSON.parse(b); hit = Boolean(j.openapi || j.swagger); n = Object.keys(j.paths || {}).length; } catch {} } return { hit, description: `Requesting /openapi.json returned an API specification describing ${n} path(s). This is informational; ensure every documented operation enforces authentication and authorization.` }; } },
  ];
  let successfulProbe = 0; let completed = 0;
  for (const probe of probes) {
    if (client.remainingRequests < 12 || client.remainingMs < 15000) { notes.push(`Exposure check stopped early to preserve budget (${completed}/${probes.length} probes completed).`); break; }
    let r;
    try { r = await client.request(origin + probe.path); } catch (e) { if (e instanceof BudgetError) throw e; if (e instanceof ScopeError) { notes.push(`Exposure probe ${probe.path} skipped: ${e.message}`); continue; } notes.push(`Exposure probe ${probe.path} failed at the network layer.`); continue; }
    completed++;
    const ct = r.headers['content-type'] ?? '';
    if (looksSoft(r.status, r.bodyText, ct)) continue;
    const verdict = probe.validate(r.bodyText, ct, r.status);
    if (verdict.hit) {
      successfulProbe++;
      findings.push({
        title: probe.title, severity: probe.severity, confidence: 'confirmed', category: 'sensitive-exposure', endpoint: origin + probe.path,
        description: verdict.description ?? '', impact: probe.severity === 'high' ? 'Sensitive configuration, source or data is readable by anyone who can reach the site; credentials and internals may be compromised.' : probe.severity === 'medium' ? 'Internal operational details are disclosed to unauthenticated visitors.' : 'Version and API details help attackers target known weaknesses, though exposure may be intentional.',
        remediation: probe.path.includes('.git') ? 'Block access to .git/ at the web server and rotate any credentials found in repository configuration or history.' : probe.path === '/.env' ? 'Remove the file from the web root, block dotfile access, and rotate every secret it contained.' : probe.path.includes('sql') ? 'Remove database dumps from the web root, block backup extensions, and rotate database credentials.' : probe.path.includes('actuator') || probe.path.includes('phpinfo') || probe.path.includes('server-status') ? 'Restrict the endpoint to trusted administration networks or disable it in production.' : 'Confirm whether public access is intentional; remove or restrict the file and avoid exposing exact dependency versions if not needed.',
        correlationKey: `exposure:${probe.path}`, validationMethod: 'Non-destructive GET request compared against a random-path 404 baseline to exclude soft-404 responses.', details: { path: probe.path, status: r.status },
      });
    } else if (r.status === 200) successfulProbe++;
  }
  if (completed >= 5 && successfulProbe === 0) positives.push({ control: 'No sensitive-file exposure found', status: 'verified', detail: `None of the ${completed} probed sensitive paths (including .env, .git, database dumps and debug endpoints) returned exposed content; responses were compared with a random-path baseline.`, endpoint: origin });
  if (completed < probes.length) notes.push(`Sensitive-file exposure coverage: ${completed} of ${probes.length} paths probed within budget.`);
  return { findings, positives, notes };
}

function targetsWithParams(inventory: ReconInventory, scope: ScopeConfig): { base: string; param: string; source: string }[] {
  const out: { base: string; param: string; source: string }[] = []; const seen = new Set<string>();
  const add = (raw: string, source: string) => {
    if (!isUrlInScope(raw, scope).ok) return;
    try { const u = new URL(raw); for (const k of u.searchParams.keys()) { const key = `${u.origin}${u.pathname}?${k}`; if (!seen.has(key)) { seen.add(key); out.push({ base: u.origin + u.pathname, param: k, source }); } } } catch {}
  };
  for (const l of inventory.links) add(l, 'link');
  for (const f of inventory.forms) if (f.method === 'get') for (const field of f.fields) if (field.name && field.type !== 'hidden' && field.type !== 'password') { const key = `${new URL(f.action).origin}${new URL(f.action).pathname}?${field.name}`; if (!seen.has(key)) { seen.add(key); out.push({ base: f.action.split('?')[0], param: field.name, source: 'form' }); } }
  return out;
}

const XSS_PARAM_PRIORITY = /^(q|query|search|s|keyword|name|term|lang|message|comment|redirect|next|url|return|callback|ref)$/i;
const SQLI_PARAM_PRIORITY = /^(id|user|userid|user_id|product|product_id|item|item_id|page|category|sort|filter|q|query|search|name|account|order|post|slug)$/i;

export async function runXss(client: ScopedHttpClient, scope: ScopeConfig, inventory: ReconInventory): Promise<CheckResult> {
  const findings: FindingDraft[] = []; const positives: PositiveControl[] = []; const notes: string[] = [];
  const all = targetsWithParams(inventory, scope);
  const targets = [...all].sort((a, b) => Number(XSS_PARAM_PRIORITY.test(b.param)) - Number(XSS_PARAM_PRIORITY.test(a.param))).slice(0, 6);
  if (!targets.length) { notes.push('Reflected input testing was not applicable: no in-scope parameterized URLs or GET forms were discovered during reconnaissance.'); return { findings, positives, notes }; }
  if (client.remainingRequests < 10) { notes.push('Reflected input testing skipped to preserve the remaining request budget for reporting and other checks.'); return { findings, positives, notes }; }
  let tested = 0; let escaped = 0;
  for (const t of targets) {
    if (client.remainingRequests < 9) { notes.push(`Reflected input coverage stopped at ${tested}/${targets.length} parameters to preserve budget.`); break; }
    const nonce = randomBytes(5).toString('hex'); const payload = `<dlx${nonce}>`;
    const u = new URL(t.base); u.searchParams.set(t.param, payload);
    let r; try { r = await client.request(u.toString()); } catch (e: any) { if (e instanceof BudgetError) throw e; notes.push(`XSS probe on parameter "${t.param}" could not be sent (${e.message}).`); continue; }
    tested++;
    const encoded = `&lt;dlx${nonce}&gt;`;
    if (r.bodyText.includes(payload)) {
      findings.push({
        title: `Reflected cross-site scripting (XSS) in parameter "${t.param}"`, severity: 'high', confidence: 'likely', category: 'xss', endpoint: `${t.base}?${t.param}=<probe>`,
        description: `A harmless unique custom-element marker sent in "${t.param}" was reflected verbatim (not HTML-encoded) in the HTML response from ${t.base}. A marker that is reflected unescaped can carry an executable payload in a browser.`, impact: 'An attacker who crafts a link with a malicious value can execute script in the victim’s browser session, potentially reading data or performing actions as the user.', remediation: 'HTML-encode all untrusted output in the correct context and apply a strict Content-Security-Policy. Validate or reject unexpected markup server-side.', correlationKey: `xss:${t.base}:${t.param}`, validationMethod: 'Non-destructive marker probe: unique custom tag reflected unescaped in the response body; no script was executed.', details: { parameter: t.param, probe: payload },
      });
    } else if (r.bodyText.includes(encoded) || r.bodyText.includes(`dlx${nonce}`)) {
      escaped++; positives.push({ control: `Input reflection encoding (${t.param})`, status: 'verified', detail: `A marker sent in parameter "${t.param}" was reflected only in encoded/plain form, not as raw HTML. This checks reflection only, not every possible context.`, endpoint: t.base });
    }
    if (r.status === 403 || r.status === 406) notes.push(`Parameter "${t.param}" probe was rejected by the server (HTTP ${r.status}); a WAF or input filter may be active.`);
  }
  if (!tested) notes.push('No reflected-input probes completed.');
  else notes.push(`Reflected-input probes: ${tested} parameter(s) tested, ${escaped} reflected only in encoded form.`);
  return { findings, positives, notes };
}

const SQL_ERROR_SIGNATURES: { label: string; re: RegExp }[] = [
  { label: 'MySQL/MariaDB syntax error', re: /You have an error in your SQL syntax|check the manual that corresponds to your (?:MySQL|MariaDB) server/i },
  { label: 'SQLSTATE database error', re: /SQLSTATE\[[0-9A-Z]+\]/ },
  { label: 'PostgreSQL syntax error', re: /PG::SyntaxError|syntax error at or near|unterminated quoted string at or near/i },
  { label: 'SQLite error', re: /SQLite3?::|sqlite3\.OperationalError|near \\?["']?: syntax error/i },
  { label: 'Oracle error', re: /\bORA-\d{5}\b/ },
  { label: 'SQL Server error', re: /Unclosed quotation mark after the character string|Microsoft OLE DB Provider for SQL Server|Incorrect syntax near/i },
  { label: 'Generic SQL syntax error', re: /\bSQL syntax error\b|\b(?:mysql|mysqli|pg|sqlite|sqlite3)_(?:query|fetch_[a-z]+|error|connect|exec)[a-z_]*\s*\(/i },
  { label: 'ORM/driver error', re: /SequelizeDatabaseError|PrismaClientKnownRequestError|QueryFailedError|SQLAlchemy|psycopg2\.errors|mysqlclient\.err/i },
];

export async function runSqli(client: ScopedHttpClient, scope: ScopeConfig, inventory: ReconInventory): Promise<CheckResult> {
  const findings: FindingDraft[] = []; const positives: PositiveControl[] = []; const notes: string[] = [];
  const all = targetsWithParams(inventory, scope);
  const targets = [...all].sort((a, b) => Number(SQLI_PARAM_PRIORITY.test(b.param)) - Number(SQLI_PARAM_PRIORITY.test(a.param))).slice(0, 5);
  if (!targets.length) { notes.push('SQL injection indicator testing was not applicable: no in-scope parameterized URLs or GET forms were discovered.'); return { findings, positives, notes }; }
  if (client.remainingRequests < 12) { notes.push('SQL injection indicator testing skipped to preserve the remaining request budget.'); return { findings, positives, notes }; }
  let tested = 0;
  for (const t of targets) {
    if (client.remainingRequests < 10) { notes.push(`SQL injection indicator coverage stopped at ${tested}/${targets.length} parameters.`); break; }
    const baseUrl = new URL(t.base); baseUrl.searchParams.set(t.param, 'drylaunchbaseline');
    const probeUrl = new URL(t.base); probeUrl.searchParams.set(t.param, "drylaunch'");
    let baseRes; try { baseRes = await client.request(baseUrl.toString()); } catch (e: any) { if (e instanceof BudgetError) throw e; notes.push(`SQL baseline for "${t.param}" failed at the network layer.`); continue; }
    let probeRes; try { probeRes = await client.request(probeUrl.toString()); } catch (e: any) { if (e instanceof BudgetError) throw e; notes.push(`SQL probe for "${t.param}" failed (${e.message}).`); continue; }
    tested++;
    const combined = `${probeRes.bodyText}\n${JSON.stringify(probeRes.headers)}`;
    const baseCombined = `${baseRes.bodyText}\n${JSON.stringify(baseRes.headers)}`;
    const matched = SQL_ERROR_SIGNATURES.filter(sig => sig.re.test(combined) && !sig.re.test(baseCombined));
    if (matched.length) {
      findings.push({
        title: `SQL error triggered by a single quote in parameter "${t.param}"`, severity: 'high', confidence: 'likely', category: 'sql-injection', endpoint: `${t.base}?${t.param}=<probe>`,
        description: `A benign single-quote value in parameter "${t.param}" changed the response to include a database error signature (${matched.map(m => m.label).join(', ')}) that was absent from the baseline request. No data was extracted.`, impact: 'Input appears to reach a SQL query without parameterization. With crafted input this can lead to reading or modifying database contents, depending on database permissions.', remediation: 'Use parameterized queries/prepared statements for all input. Add server-side type validation for numeric identifiers and suppress detailed database errors in production.', correlationKey: `sqli:${t.base}:${t.param}`, validationMethod: 'Differential error-based probe: compared a normal value with a single-quote value and looked for newly introduced database error signatures. No exploitation or data extraction was attempted.', details: { parameter: t.param, signatures: matched.map(m => m.label) },
      });
    } else if (probeRes.status === 403 || probeRes.status === 406) {
      notes.push(`Parameter "${t.param}" quote probe was rejected with HTTP ${probeRes.status}.`);
    }
  }
  if (!tested) notes.push('No SQL injection indicator probes completed.');
  else notes.push(`SQL injection indicator probes: ${tested} parameter(s) tested with a single-quote differential; findings are error-based indicators only, not proof of exploitability.`);
  return { findings, positives, notes };
}

export async function runCors(client: ScopedHttpClient, scope: ScopeConfig, inventory: ReconInventory): Promise<CheckResult> {
  const findings: FindingDraft[] = []; const positives: PositiveControl[] = []; const notes: string[] = [];
  const probeOrigin = 'https://drylaunch-probe.example';
  const candidates = [inventory.finalUrl, ...inventory.links.filter(l => /\/api(?:\/|$)/i.test(l)).slice(0, 2)];
  const unique = [...new Set(candidates)];
  let tested = 0; let restrictive = 0;
  for (const url of unique) {
    if (!isUrlInScope(url, scope).ok) continue;
    if (client.remainingRequests < 8) { notes.push('CORS check stopped early to preserve budget.'); break; }
    let r; try { r = await client.request(url, { headers: { origin: probeOrigin } }); } catch (e) { if (e instanceof BudgetError) throw e; continue; }
    tested++;
    const acao = r.headers['access-control-allow-origin']; const acac = (r.headers['access-control-allow-credentials'] ?? '').toLowerCase();
    if (!acao) { restrictive++; continue; }
    const endpoint = new URL(url).origin + new URL(url).pathname;
    if (acao === probeOrigin || acao === '*') {
      if (acao === probeOrigin && acac === 'true') {
        findings.push({
          title: 'CORS reflects arbitrary origins with credentials enabled', severity: 'high', confidence: 'confirmed', category: 'cors', endpoint,
          description: `Sending Origin: ${probeOrigin} to ${endpoint} returned Access-Control-Allow-Origin: ${probeOrigin} and Access-Control-Allow-Credentials: true.`, impact: 'A malicious website can make credentialed cross-origin requests and read the responses on behalf of a signed-in user, exposing or modifying their data.', remediation: 'Use a strict allowlist of trusted origins. Never reflect the Origin header blindly, and do not combine credentialed CORS with wildcard or arbitrary origins.', correlationKey: `cors:reflect-credentials:${endpoint}`, validationMethod: 'Sent one GET request with a unique, non-resolving Origin header and inspected CORS response headers. No cookies were sent.',
        });
      } else if (acao === probeOrigin) {
        findings.push({
          title: 'CORS reflects arbitrary origins', severity: 'medium', confidence: 'confirmed', category: 'cors', endpoint,
          description: `Sending Origin: ${probeOrigin} to ${endpoint} returned Access-Control-Allow-Origin: ${probeOrigin} without Access-Control-Allow-Credentials: true.`, impact: 'Any website can read unauthenticated responses from this endpoint. This becomes severe if the endpoint exposes data without authentication or if credentials are later enabled.', remediation: 'Replace origin reflection with a strict allowlist of trusted origins.', correlationKey: `cors:reflect:${endpoint}`, validationMethod: 'Sent one GET request with a non-resolving Origin header and inspected CORS response headers.',
        });
      } else if (acac === 'true') {
        findings.push({
          title: 'Wildcard CORS combined with credentials', severity: 'high', confidence: 'confirmed', category: 'cors', endpoint,
          description: `The endpoint returned Access-Control-Allow-Origin: * together with Access-Control-Allow-Credentials: true. Browsers reject this combination, indicating a broken CORS configuration.`, impact: 'Credentialed cross-origin access should not work as intended, and the configuration suggests confusion about trust boundaries; investigate adjacent endpoints.', remediation: 'Use an explicit allowlist of origins for credentialed requests and remove Access-Control-Allow-Credentials on public endpoints.', correlationKey: `cors:wildcard-credentials:${endpoint}`, validationMethod: 'Sent one GET request with a non-resolving Origin header and inspected CORS response headers.',
        });
      } else { restrictive++; positives.push({ control: 'Restrictive CORS policy', status: 'verified', detail: `Endpoint returned Access-Control-Allow-Origin: ${acao} without credentials for an arbitrary Origin probe.`, endpoint }); }
    } else if (acao !== probeOrigin) {
      restrictive++;
      positives.push({ control: 'CORS origin allowlist', status: 'verified', detail: `An arbitrary Origin probe was not reflected (returned ACAO: ${acao}).`, endpoint });
    }
  }
  notes.push(`CORS probes: ${tested} endpoint(s) tested with an untrusted Origin header; ${restrictive} showed no permissive reflection.`);
  return { findings, positives, notes };
}

export async function runCsrf(client: ScopedHttpClient, scope: ScopeConfig, inventory: ReconInventory): Promise<CheckResult> {
  const findings: FindingDraft[] = []; const positives: PositiveControl[] = []; const notes: string[] = [];
  const postForms = inventory.forms.filter(f => f.method === 'post');
  if (!postForms.length) { notes.push('CSRF form review was not applicable: no POST forms were discovered during the crawl.'); return { findings, positives, notes }; }
  const tokenRe = /(?:csrf|xsrf|authenticity|__requestverificationtoken|_token|anti[-_]?forgery)/i;
  const sessionCookies = inventory.cookieFlags.filter(c => /sess|sid|token|auth|jwt/i.test(c.name));
  const sameSiteProtected = sessionCookies.length > 0 && sessionCookies.every(c => c.sameSite && ['lax', 'strict'].includes(c.sameSite.toLowerCase()));
  if (sameSiteProtected) positives.push({ control: 'SameSite session cookies', status: 'verified', detail: 'All observed session-like cookies explicitly set SameSite=Lax or Strict, which mitigates many cross-site POST attacks (not a complete CSRF defense).', endpoint: inventory.finalUrl });
  let tokenForms = 0; const missing = new Map<string, FormInfo>();
  for (const f of postForms) {
    if (!isUrlInScope(f.action, scope).ok) { notes.push(`POST form action outside scope was ignored: ${f.action}`); continue; }
    if (f.fields.some(fl => tokenRe.test(fl.name)) || (f as any).tokenRe) { tokenForms++; continue; }
    const key = `${new URL(f.action).origin}${new URL(f.action).pathname}:${f.fields.map(x => x.name).sort().join(',')}`;
    if (!missing.has(key)) missing.set(key, f);
  }
  if (tokenForms) positives.push({ control: 'Anti-CSRF tokens', status: 'verified', detail: `${tokenForms} of ${postForms.length} discovered POST form(s) include a hidden anti-CSRF token field.`, endpoint: inventory.finalUrl });
  for (const f of [...missing.values()].slice(0, 5)) {
    const action = new URL(f.action);
    findings.push({
      title: `POST form without an anti-CSRF token (${action.pathname})`, severity: sameSiteProtected ? 'low' : 'medium', confidence: 'potential', category: 'csrf', endpoint: action.origin + action.pathname,
      description: `A form on ${f.pageUrl} submits via POST to ${action.origin + action.pathname} with fields [${f.fields.map(x => x.name || '(unnamed)').join(', ')}] and no hidden anti-CSRF token field.${sameSiteProtected ? ' Session cookies use SameSite=Lax/Strict, which reduces exploitability in modern browsers.' : ' No SameSite-protected session cookie was observed to compensate.'}`, impact: sameSiteProtected ? 'Modern browsers provide partial protection via SameSite cookies; older clients or method overrides may still be vulnerable.' : 'A malicious site could submit this form using a signed-in visitor’s cookies, performing an unintended state change.', remediation: 'Implement synchronizer-token or double-submit CSRF protection on state-changing requests, verify Origin/Sec-Fetch-Site, and set session cookies to SameSite=Lax or Strict.', correlationKey: `csrf:${action.origin}${action.pathname}`, validationMethod: 'Inspected POST forms and hidden fields during the crawl. No cross-site form submissions were performed.', details: { formPage: f.pageUrl, fields: f.fields.map(x => x.name) },
    });
  }
  notes.push(`CSRF form review: ${postForms.length} POST form(s) inspected, ${tokenForms} include anti-CSRF token fields, ${missing.size} appear to lack one.`);
  return { findings, positives, notes };
}

export async function runOpenRedirect(client: ScopedHttpClient, scope: ScopeConfig, inventory: ReconInventory): Promise<CheckResult> {
  const findings: FindingDraft[] = []; const positives: PositiveControl[] = []; const notes: string[] = [];
  const paramRe = /^(redirect|redirect_uri|redirect_url|next|url|return|returnurl|return_url|continue|dest|destination|callback|target|goto|r)$/i;
  const targets = targetsWithParams(inventory, scope).filter(t => paramRe.test(t.param)).slice(0, 4);
  if (!targets.length) { notes.push('Open-redirect testing was not applicable: no common redirect parameter names were found in discovered links or forms.'); return { findings, positives, notes }; }
  const external = 'https://drylaunch-redirect-check.invalid/';
  let tested = 0;
  for (const t of targets) {
    if (client.remainingRequests < 7) { notes.push('Open-redirect probes stopped early to preserve budget.'); break; }
    const u = new URL(t.base); u.searchParams.set(t.param, external);
    let r; try { r = await client.request(u.toString(), { followRedirects: false }); } catch (e: any) { if (e instanceof BudgetError) throw e; notes.push(`Open-redirect probe on "${t.param}" failed (${e.message}).`); continue; }
    tested++;
    const loc = r.headers.location;
    if ([301, 302, 303, 307, 308].includes(r.status) && loc) {
      try {
        const target = new URL(loc, r.url);
        if (target.hostname.toLowerCase() === 'drylaunch-redirect-check.invalid') {
          findings.push({
            title: `Open redirect via parameter "${t.param}"`, severity: 'medium', confidence: 'confirmed', category: 'open-redirect', endpoint: `${t.base}?${t.param}=<external-url>`,
            description: `Setting "${t.param}" to an external URL caused ${t.base} to respond with HTTP ${r.status} and Location: ${target.origin}${target.pathname}. The marker host does not resolve and was not contacted.`, impact: 'Attackers can craft links on the trusted domain that redirect victims to phishing or malware sites, borrowing the application’s credibility.', remediation: 'Redirect only to relative paths or validate destinations against an explicit allowlist of trusted hosts; reject external URLs.', correlationKey: `redirect:${t.base}:${t.param}`, validationMethod: 'Non-destructive redirect probe with an inert external destination; the redirect was not followed.', details: { parameter: t.param, status: r.status, locationHost: target.hostname },
          });
        } else if (target.origin === new URL(t.base).origin) {
          positives.push({ control: `Redirect target validation (${t.param})`, status: 'verified', detail: `An external value in "${t.param}" was redirected only to the same origin (${target.pathname}).`, endpoint: t.base });
        }
      } catch {}
    }
  }
  notes.push(`Open-redirect probes: ${tested} parameter(s) tested with an inert external destination.`);
  return { findings, positives, notes };
}

const RATE_LIMIT_RE = /too many (?:requests|attempts|failed)|rate[- ]?limit|try again (?:later|in \d+)|account (?:is |has been )?(?:locked|temporarily locked)|locked out|temporarily blocked|slow down|challenge required|captcha/i;

export async function runAuthRateLimit(client: ScopedHttpClient, scope: ScopeConfig, inventory: ReconInventory, newNonce: string): Promise<CheckResult> {
  const findings: FindingDraft[] = []; const positives: PositiveControl[] = []; const notes: string[] = [];
  const loginForms = inventory.forms.filter(f => f.hasPassword && f.method === 'post');
  const signupForms = inventory.forms.filter(f => f.hasPassword && !loginForms.includes(f));
  // Password policy hints (client-side only; clearly labelled as such)
  const policyForm = signupForms[0] ?? loginForms[0];
  if (policyForm) {
    const pw = policyForm.fields.find(f => f.type === 'password');
    if (pw?.minlength && pw.minlength >= 8) positives.push({ control: 'Client-side password length requirement', status: 'verified', detail: `The ${signupForms.length ? 'signup' : 'login'} form declares minlength=${pw.minlength} on its password field. Server-side enforcement was not verified.`, endpoint: policyForm.action });
    else if (signupForms.length) findings.push({
      title: 'Password field has no declared minimum length on signup form', severity: 'low', confidence: 'potential', category: 'authentication', endpoint: policyForm.action,
      description: `The signup form at ${policyForm.pageUrl} does not declare a minlength or pattern attribute on its password field. Server-side policy may still exist but cannot be confirmed from the client.`, impact: 'If the server does not enforce a stronger policy, users may choose weak passwords that are easy to guess or crack.', remediation: 'Enforce a minimum length of at least 8–12 characters server-side (for example NIST SP 800-63B guidance), expose clear requirements to users, and check passwords against breached-password lists.', correlationKey: 'auth:password-policy-hint', validationMethod: 'Inspected signup form markup only; no account was created.',
    });
  } else notes.push('Password policy evaluation: no signup or login password form was discovered, so policy hints could not be inspected.');
  checkMfaNotes(inventory, notes);

  if (!loginForms.length) { notes.push('Login rate-limit testing was not applicable: no POST login form with a password field was discovered.'); return { findings, positives, notes }; }
  const account = scope.testAccounts.find(a => a.email || a.username);
  if (!account) { notes.push('Login rate-limit testing was skipped: no explicitly supplied test account was provided. Real user accounts are never targeted.'); return { findings, positives, notes }; }
  if (client.remainingRequests < 12) { notes.push('Login rate-limit testing skipped: insufficient request budget remains.'); return { findings, positives, notes }; }
  const form = loginForms[0];
  // Refresh the form and cookie jar so hidden CSRF fields are valid for this session
  let freshHtml = ''; let jar = new Map<string, string>();
  try {
    const pageUrl = isUrlInScope(form.pageUrl, scope).ok ? form.pageUrl : inventory.finalUrl;
    if (client.remainingRequests > 12) { const g = await client.request(pageUrl); freshHtml = g.bodyText; mergeCookieJar(jar, g.setCookies); }
  } catch (e) { if (e instanceof BudgetError) noteBudget(notes); }
  const freshForms = freshHtml ? extractForms(freshHtml, form.pageUrl) : [];
  const freshForm = freshForms.find(f => f.hasPassword && f.method === 'post') ?? form;
  if (freshForm.action !== form.action) notes.push('Login form action changed between crawl and auth test; using the freshly parsed action.');
  const userField = freshForm.fields.find(f => f.type === 'email' || /user|email|login/i.test(f.name)) ?? freshForm.fields.find(f => f.type === 'text');
  const pwField = freshForm.fields.find(f => f.type === 'password');
  if (!userField?.name || !pwField?.name) { notes.push('Login rate-limit testing skipped: could not identify username and password field names reliably.'); return { findings, positives, notes }; }
  const hidden = freshForm.fields.filter(f => f.type === 'hidden' && f.name);
  const identity = account.email || account.username || '';
  const maxAttempts = 6; let attempts = 0; let throttledAt = 0; let firstIndicator = ''; let unexpected: { status: number; location?: string } | null = null;
  for (let i = 1; i <= maxAttempts; i++) {
    if (client.remainingRequests < 8) { notes.push(`Login rate-limit test stopped after ${attempts} attempt(s) to preserve budget.`); break; }
    const params = new URLSearchParams();
    for (const h of hidden) params.set(h.name, h.value);
    params.set(userField.name, identity); params.set(pwField.name, `DryLaunch-Wrong-${newNonce}-${i}`);
    const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', origin: new URL(freshForm.action).origin, referer: freshForm.pageUrl, accept: 'text/html,application/json' };
    const cookie = cookieHeader(jar); if (cookie) headers.cookie = cookie;
    let r; try { r = await client.request(freshForm.action, { method: 'POST', body: params.toString(), headers, allowPost: true, followRedirects: false }); } catch (e) { if (e instanceof BudgetError) { noteBudget(notes); break; } if (e instanceof ScopeError) { notes.push(`Login attempt blocked by scope enforcement: ${e.message}`); break; } notes.push(`Login attempt ${i} failed at the network layer.`); continue; }
    attempts = i; mergeCookieJar(jar, r.setCookies);
    const retryAfter = r.headers['retry-after'];
    if (r.status === 429 || r.status === 423 || retryAfter || RATE_LIMIT_RE.test(r.bodyText)) {
      throttledAt = i; firstIndicator = r.status === 429 ? 'HTTP 429 Too Many Requests' : r.status === 423 ? 'HTTP 423 Locked' : retryAfter ? `Retry-After: ${retryAfter}` : 'rate-limit/lockout message in response'; break;
    }
    if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.location && !/login|signin|sign-in|auth|error/i.test(r.headers.location)) { unexpected = { status: r.status, location: r.headers.location }; break; }
    if (r.status >= 200 && r.status < 300) await new Promise(res => setTimeout(res, 120));
  }
  if (throttledAt) positives.push({ control: 'Login rate limiting / lockout', status: 'verified', detail: `After ${throttledAt} incorrect password attempt(s) against the supplied test account ${identity}, the login endpoint responded with ${firstIndicator}.`, endpoint: freshForm.action });
  else if (unexpected) {
    notes.push(`Login test stopped on attempt ${attempts}: unexpected HTTP ${unexpected.status} redirect to ${unexpected.location} after an incorrect password. This was not classified as a finding; manual verification is recommended.`);
  } else if (attempts >= 5) {
    findings.push({
      title: `No login throttling observed after ${attempts} failed test-account attempts`, severity: 'medium', confidence: 'potential', category: 'authentication', endpoint: freshForm.action,
      description: `The login endpoint accepted ${attempts} consecutive incorrect-password responses for the supplied test account (${identity}) without returning HTTP 429/423, Retry-After, or a rate-limit/lockout message. This bounded test does not prove that no throttling exists (for example, delays may be time-based or thresholds higher).`, impact: 'Without effective throttling, attackers can make large numbers of password guesses against accounts, increasing account-takeover risk.', remediation: 'Add rate limiting per account and per IP, progressive delays or temporary lockout after repeated failures, alerting, and strong multi-factor authentication. Return consistent generic errors.', correlationKey: 'auth:login-throttling', validationMethod: `Bounded test: ${attempts} failed logins against an explicitly supplied test account only; no real accounts, credential stuffing or unrestricted brute force.`, details: { attempts, testAccount: identity },
    });
  } else notes.push(`Login rate-limit test inconclusive after ${attempts} attempt(s).`);
  notes.push(`Login throttling test: ${attempts} bounded failed attempt(s) against the supplied test account ${identity}; ${throttledAt ? `throttled at attempt ${throttledAt}` : 'no throttling indicator observed'}.`);
  return { findings, positives, notes };
}

function noteBudget(notes: string[]) { notes.push('Authentication test stopped early because the request/time budget was exhausted.'); }
function checkMfaNotes(inventory: ReconInventory, notes: string[]) {
  const corpus = inventory.pages.map(p => p.title).join(' ').toLowerCase();
  if (/two[- ]factor|2fa|mfa|authenticator/.test(corpus)) notes.push('Multi-factor authentication wording appears in page titles; enforcement was not tested because no authenticated journey was performed.');
  else notes.push('Multi-factor authentication enforcement was not verified (requires an authenticated test account journey and is outside the safe automated checks).');
}
