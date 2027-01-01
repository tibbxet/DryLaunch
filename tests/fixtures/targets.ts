// Local HTTP fixtures for Security engine tests. They listen on an ephemeral loopback port only.
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface TargetFixture { url: string; port: number; close(): Promise<void>; }

function listen(server: http.Server): Promise<TargetFixture> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      resolve({
        url: `http://127.0.0.1:${port}`,
        port,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

/** Deliberately vulnerable shop: SQLi-like error, reflected XSS, open redirect, wildcard CORS, exposed .env/.git, no security headers, no rate limiting. */
export function createVulnerableTarget(): Promise<TargetFixture> {
  let loginAttempts = 0;
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1');
    const send = (status: number, body: string, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers }); res.end(body);
    };
    if (req.method === 'GET' && u.pathname === '/') {
      return send(200, `<!doctype html><html><head><title>VulnShop</title><script src="/app.js"></script></head><body>
        <h1>VulnShop</h1><p>Welcome to our test shop.</p>
        <a href="/search?q=widgets">Search</a> <a href="/redirect?next=/home">Go</a> <a href="/about">About</a> <a href="/api/users">Users API</a>
        <form method="post" action="/login"><input name="email" type="email"><input name="password" type="password"><button type="submit">Log in</button></form>
      </body></html>`);
    }
    if (req.method === 'GET' && u.pathname === '/about') return send(200, '<html><head><title>About</title><meta name="generator" content="TestShop 1.0"></head><body><h1>About</h1></body></html>');
    if (req.method === 'GET' && u.pathname === '/app.js') return send(200, 'console.log("vulnshop");', { 'content-type': 'application/javascript' });
    if (req.method === 'GET' && u.pathname === '/search') {
      const q = u.searchParams.get('q') ?? '';
      if (q.includes("'")) return send(500, `Error: SQL syntax error near "'" in query SELECT * FROM products WHERE name LIKE '%${q}%'`);
      return send(200, `<!doctype html><html><head><title>Search: ${q}</title></head><body><h1>Results for ${q}</h1><p>No products found.</p></body></html>`);
    }
    if (req.method === 'GET' && u.pathname === '/redirect') {
      const next = u.searchParams.get('next') ?? '/';
      res.writeHead(302, { location: next, 'content-type': 'text/plain' }); return res.end('redirecting');
    }
    if (req.method === 'POST' && u.pathname === '/login') {
      let body = ''; req.on('data', (c) => { body += c; if (body.length > 10000) req.destroy(); });
      return req.on('end', () => {
        loginAttempts++;
        send(200, `<html><head><title>Login</title></head><body><p>Invalid email or password.</p><form method="post" action="/login"><input name="email"><input name="password" type="password"><button>Log in</button></form></body></html>`);
      });
    }
    if (u.pathname === '/api/users') {
      const origin = req.headers.origin;
      const h = { 'content-type': 'application/json', 'access-control-allow-origin': origin || '*', 'access-control-allow-credentials': 'true' };
      return send(200, JSON.stringify([{ id: 1, email: 'admin@example.com' }]), h);
    }
    if (u.pathname === '/robots.txt') return send(200, 'User-agent: *\nDisallow: /admin\n', { 'content-type': 'text/plain' });
    if (u.pathname === '/.env') return send(200, 'APP_ENV=production\nDATABASE_URL=postgres://admin:supersecret@db.internal/vulnshop\nSTRIPE_SECRET=sk_live_1234567890abcdef\n', { 'content-type': 'text/plain' });
    if (u.pathname === '/.git/HEAD') return send(200, 'ref: refs/heads/main\n', { 'content-type': 'text/plain' });
    if (u.pathname === '/health') return send(200, JSON.stringify({ ok: true }), { 'content-type': 'application/json' });
    return send(404, '<html><head><title>Not found</title></head><body>Not found</body></html>');
  });
  return listen(server);
}

/** Hardened variant that should yield only verified positive controls (plus at most low/info notes). */
export function createHardenedTarget(): Promise<TargetFixture> {
  let attempts = 0;
  const SEC_HEADERS: Record<string, string> = {
    'content-security-policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'self'",
    'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'permissions-policy': 'camera=(), microphone=()',
  };
  const esc = (s: string) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c));
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1');
    const send = (status: number, body: string, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...SEC_HEADERS, ...headers }); res.end(body);
    };
    if (req.method === 'GET' && u.pathname === '/') {
      return send(200, `<!doctype html><html><head><title>SafeShop</title></head><body><h1>SafeShop</h1>
        <a href="/search?q=widgets">Search</a> <a href="/redirect?next=/home">Go</a> <a href="/api/users">Users API</a>
        <form method="post" action="/login"><input type="hidden" name="csrf_token" value="t0ken"><input name="email" type="email"><input name="password" type="password" minlength="12"><button type="submit">Log in</button></form>
        </body></html>`, { 'set-cookie': 'sid=sess-safe-1; HttpOnly; SameSite=Lax; Path=/' });
    }
    if (req.method === 'GET' && u.pathname === '/search') {
      const q = esc(u.searchParams.get('q') ?? '');
      return send(200, `<!doctype html><html><head><title>Search: ${q}</title></head><body><h1>Results for ${q}</h1><p>No products found.</p></body></html>`);
    }
    if (req.method === 'GET' && u.pathname === '/redirect') {
      const next = u.searchParams.get('next') ?? '/';
      const safe = next.startsWith('/') && !next.startsWith('//') ? next : '/';
      res.writeHead(302, { location: safe, 'content-type': 'text/plain', ...SEC_HEADERS }); return res.end('redirecting');
    }
    if (req.method === 'POST' && u.pathname === '/login') {
      let body = ''; req.on('data', (c) => { body += c; if (body.length > 10000) req.destroy(); });
      return req.on('end', () => {
        attempts++;
        if (attempts >= 4) { res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '60', ...SEC_HEADERS }); return res.end(JSON.stringify({ error: 'Too many requests' })); }
        send(401, '<html><head><title>Login</title></head><body><p>Invalid email or password.</p></body></html>');
      });
    }
    if (u.pathname === '/api/users') return send(200, JSON.stringify([{ id: 1 }]), { 'content-type': 'application/json', 'access-control-allow-origin': 'https://app.example.com' });
    if (u.pathname === '/robots.txt') return send(200, 'User-agent: *\nDisallow: /admin\n', { 'content-type': 'text/plain' });
    return send(404, '<html><head><title>Not found</title></head><body>Not found</body></html>');
  });
  return listen(server);
}
