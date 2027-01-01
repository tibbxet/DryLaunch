// Mock DryLaunch Relay "extension" client used to exercise the relay protocol + Ghost engine
// end-to-end without a real Chrome. It simulates a tiny signup flow website.
export function createMockPage() {
  const pages = {
    'http://127.0.0.1:8799/': {
      title: 'Acme — Home', text: 'Welcome to Acme. The easiest way to manage your widgets. Sign up today.', alerts: [], passwordFields: 0,
      elements: [
        { index: 0, tag: 'a', type: '', label: 'Sign up', selector: 'a.signup', href: 'http://127.0.0.1:8799/signup', placeholder: '', disabled: false },
        { index: 1, tag: 'a', type: '', label: 'Pricing', selector: 'a.pricing', href: 'http://127.0.0.1:8799/pricing', placeholder: '', disabled: false },
      ],
    },
    'http://127.0.0.1:8799/signup': {
      title: 'Sign up — Acme', text: 'Create your account Email Password Create account', alerts: [], passwordFields: 1,
      elements: [
        { index: 0, tag: 'input', type: 'email', label: 'Email', selector: '#email', href: '', placeholder: 'you@example.com', disabled: false },
        { index: 1, tag: 'input', type: 'password', label: 'Password', selector: '#password', href: '', placeholder: 'Password', disabled: false },
        { index: 2, tag: 'button', type: 'submit', label: 'Create account', selector: '#submit', href: '', placeholder: '', disabled: false },
      ],
    },
    'http://127.0.0.1:8799/welcome': {
      title: 'Welcome — Acme', text: 'Welcome! Your account was created. Check your email to verify your address.', alerts: [], passwordFields: 0,
      elements: [{ index: 0, tag: 'a', type: '', label: 'Go to dashboard', selector: 'a.dash', href: 'http://127.0.0.1:8799/dashboard', placeholder: '', disabled: false }],
    },
    'http://127.0.0.1:8799/pricing': {
      title: 'Pricing — Acme', text: 'Simple pricing. Free, Pro and Team plans.', alerts: [], passwordFields: 0, elements: [],
    },
  };
  let url = 'about:blank';
  let title = '';
  let values = {};
  let events = [];
  const commands = [];

  function emitEvents() {
    events.push(
      { type: 'console', level: 'error', text: 'Uncaught TypeError in signup widget: cannot read properties of undefined', url },
      { type: 'pageerror', message: "TypeError: Cannot read properties of undefined (reading 'plan')", url },
      { type: 'response', url: 'http://127.0.0.1:8799/api/plans', status: 500, method: 'GET', resourceType: 'fetch' },
      { type: 'requestfailed', url: 'http://127.0.0.1:8799/api/recommendations', method: 'GET', resourceType: 'fetch', failure: 'net::ERR_FAILED' },
      { type: 'blocked', url: 'https://tracker.example.net/pixel.js', resourceType: 'script' },
      { type: 'dialog', dialogType: 'alert', message: 'Welcome to Acme!' },
    );
  }

  async function execute(cmd) {
    commands.push(cmd.type);
    const cur = () => pages[url] ?? { title: '', text: '', alerts: [], passwordFields: 0, elements: [] };
    switch (cmd.type) {
      case 'reset':
        url = 'about:blank'; title = ''; values = {}; events = []; return { ok: true, url, title };
      case 'setScope': return { ok: true, domains: cmd.allowedDomains || [] };
      case 'navigate': {
        if (!(cmd.url in pages)) throw new Error(`Mock page not found: ${cmd.url}`);
        url = cmd.url; title = cur().title; return { url, title, status: 200 };
      }
      case 'title': return { title: cur().title };
      case 'evaluate': {
        const expr = String(cmd.expression || '');
        if (expr.includes("querySelectorAll('a, button, input, select, textarea")) return { value: cur().elements };
        if (expr.includes('document.body?.innerText')) return { value: { title: cur().title, url, text: cur().text, alerts: cur().alerts } };
        if (expr.includes('visibleSuffix')) {
          const m = expr.match(/input\[type=\\?"password\\?"\]/);
          const count = m && cur().passwordFields > 0 ? cur().passwordFields : 0;
          return { value: count };
        }
        if (expr.includes('location.href')) return { value: { url, title: cur().title, readyState: 'complete' } };
        return { value: null };
      }
      case 'click': {
        const sel = cmd.selector;
        if (url.endsWith('/') && sel === 'a.signup') { url = 'http://127.0.0.1:8799/signup'; title = cur().title; return { url, title, target: 'a' }; }
        if (url.endsWith('/signup') && sel === '#submit') {
          if (!values['#email'] || !values['#password']) throw new Error('Required fields are empty');
          url = 'http://127.0.0.1:8799/welcome'; title = cur().title; emitEvents(); return { url, title, target: 'button' };
        }
        if (url.endsWith('/welcome') && sel === 'a.dash') { throw new Error('Element not found or not visible: a.dash'); }
        throw new Error(`Element not found or not visible: ${sel}`);
      }
      case 'fill': values[cmd.selector] = String(cmd.value ?? ''); return { url, title: cur().title };
      case 'press': {
        if (url.endsWith('/signup') && cmd.key === 'Enter') {
          if (values['#email'] && values['#password']) { url = 'http://127.0.0.1:8799/welcome'; title = cur().title; emitEvents(); }
          return { url, title: cur().title };
        }
        return { url, title: cur().title };
      }
      case 'selectOption': return { url, title: cur().title, selected: cmd.option };
      case 'wheel': return { ok: true };
      case 'waitReady': return { url, title: cur().title, readyState: 'complete' };
      case 'screenshot': {
        // 1x1 transparent-ish PNG
        const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
        return { data: png, format: cmd.format || 'png', url, title: cur().title };
      }
      case 'flushEvents': return { ok: true };
      case 'release': return { url, title: cur().title };
      default: throw new Error(`Unsupported relay command: ${cmd.type}`);
    }
  }

  async function takeEvents() {
    const batch = events; events = []; return batch;
  }
  return { execute, takeEvents, get url() { return url; }, commands };
}

export function startMockExtension({ base, sessionId, relayToken, page = createMockPage(), log = () => {} }) {
  let running = true;
  let polls = 0;
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const headers = { 'content-type': 'application/json', 'x-relay-token': relayToken };

  async function updateSessionState() {
    for (let i = 0; i < 2; i++) {
      try {
        const r = await fetch(`${base}/api/browser/relay/${sessionId}/poll`, { method: 'POST', headers, body: JSON.stringify({ waitMs: 0, tabInfo: { id: 1, title: page.url, url: page.url }, browser: { name: 'MockChrome', version: 'test' } }) });
        if (!r.ok) return;
        const d = await r.json();
        if (d.command) { await handle(d.command); break; }
        break;
      } catch { return; }
    }
    // Mark seen + push any events via events endpoint.
    const evs = await page.takeEvents();
    if (evs.length) await fetch(`${base}/api/browser/relay/${sessionId}/events`, { method: 'POST', headers, body: JSON.stringify({ events: evs }) }).catch(() => {});
  }

  async function handle(cmd) {
    log(`[mock-ext] command ${cmd.type} ${cmd.id}`);
    let ok = true; let result; let error;
    try {
      result = await page.execute(cmd);
      // Simulate events being delivered just after execution, then flush them before the result.
      for (const ev of await page.takeEvents()) {
        await fetch(`${base}/api/browser/relay/${sessionId}/events`, { method: 'POST', headers, body: JSON.stringify({ events: [ev] }) }).catch(() => {});
      }
    } catch (e) { ok = false; error = String(e?.message || e); }
    try {
      const r = await fetch(`${base}/api/browser/relay/${sessionId}/result`, { method: 'POST', headers, body: JSON.stringify({ id: cmd.id, ok, result: ok ? result : undefined, error }) });
      if (!r.ok) log(`[mock-ext] result post failed ${r.status}`);
    } catch (e) { log(`[mock-ext] result post error ${e.message}`); }
  }

  async function loop() {
    while (running) {
      polls++;
      try {
        const res = await fetch(`${base}/api/browser/relay/${sessionId}/poll`, {
          method: 'POST', headers, body: JSON.stringify({ waitMs: 1500, tabInfo: { id: 1, title: page.url, url: page.url }, browser: { name: 'MockChrome', version: 'test' } }),
        });
        if (res.status === 401 || res.status === 404 || res.status === 410) { log(`[mock-ext] poll ended ${res.status}`); break; }
        if (!res.ok) { await sleep(200); continue; }
        const data = await res.json();
        if (data.command) await handle(data.command);
      } catch (e) { if (!running) break; await sleep(200); }
    }
  }
  const done = loop();
  return { stop() { running = false; }, done, get polls() { return polls; }, page };
}
