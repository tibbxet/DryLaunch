import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { ZodError } from 'zod';
import { config } from './config.ts';
import { initDb } from './db.ts';
import { authenticate } from './auth.ts';
import { bootstrapRoutes } from './ai.ts';
import { registerReviewHandlers } from './engines/review/index.ts';
import { registerGhostHandlers } from './engines/ghost/index.ts';
import { registerSecurityHandlers } from './engines/security/index.ts';
import { registerCommunityEngine } from './engines/community/index.ts';
import { registerCoreRoutes } from './routes/core.ts';
import { registerReviewRoutes } from './routes/review.ts';
import { registerGhostRoutes } from './routes/ghost.ts';
import { registerSecurityRoutes } from './routes/security.ts';
import { registerCommunityRoutes } from './routes/community.ts';
import { registerMcpRoutes } from './mcp.ts';
import { registerOAuthRoutes } from './oauth.ts';

const PUBLIC_EXACT = new Set([
  '/api/health', '/api/system/status', '/api/auth/setup', '/api/auth/login', '/api/auth/logout', '/api/auth/me', '/api/webhooks/github', '/api/browser/relay/pair',
  // MCP OAuth: discovery, dynamic client registration, browser authorize/consent and token endpoints are public by design.
  '/oauth/authorize', '/oauth/token', '/oauth/register', '/oauth/revoke',
  '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/mcp', '/.well-known/openid-configuration',
]);

function isPublicRequest(method: string, routeUrl: string): boolean {
  if (method === 'OPTIONS') return true;
  if (PUBLIC_EXACT.has(routeUrl)) return true;
  // Relay protocol endpoints authenticated by the per-session relay token, not a user session.
  if (/^\/api\/browser\/relay\/:id\/(poll|events|result|disconnect)$/.test(routeUrl)) return true;
  // MCP GET is public documentation; POST enforces auth itself so unauthenticated callers receive a
  // proper JSON-RPC error object instead of the REST error envelope.
  if (routeUrl === '/mcp' || routeUrl === '/mcp/') return true;
  // Static web app assets and the SPA shell (non-API GET/HEAD) must be loadable before sign-in.
  // Every /api/* route except the explicit exemptions above still requires authentication.
  if ((method === 'GET' || method === 'HEAD') && !routeUrl.startsWith('/api') && routeUrl !== '/mcp' && routeUrl !== '/mcp/') return true;
  return false;
}

export async function buildApp(opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  initDb();
  bootstrapRoutes();

  const app = Fastify({
    logger: opts.logger ?? false,
    bodyLimit: 8 * 1024 * 1024,
    trustProxy: process.env.DRYLAUNCH_TRUST_PROXY === '1',
  });

  // Keep the raw JSON body for GitHub webhook HMAC verification.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8');
    (req as any).rawBody = text;
    if (!text) { done(null, {}); return; }
    try { done(null, JSON.parse(text)); } catch (e: any) { const err: any = Object.assign(new Error('Request body is not valid JSON'), { statusCode: 400, code: 'invalid_json' }); done(err, undefined); }
  });

  // HTML login/consent forms for the MCP OAuth flow submit application/x-www-form-urlencoded.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8');
    try { done(null, Object.fromEntries(new URLSearchParams(text))); }
    catch { done(Object.assign(new Error('Invalid form body'), { statusCode: 400, code: 'invalid_form' }), undefined); }
  });

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024, files: 1, fields: 20, fieldSize: 3 * 1024 * 1024 } });

  // CORS for the browser extension relay and for MCP / OAuth discovery. MCP and OAuth calls are
  // authenticated with bearer tokens, never cookies, so a wildcard origin does not expose a session.
  app.addHook('onRequest', async (request, reply) => {
    const url = request.url.split('?')[0];
    if (url.startsWith('/api/browser/relay')) {
      reply.header('access-control-allow-origin', '*');
      reply.header('access-control-allow-methods', 'GET, POST, DELETE, OPTIONS');
      reply.header('access-control-allow-headers', 'content-type, x-relay-token, authorization');
      reply.header('access-control-max-age', '600');
      if (request.method === 'OPTIONS') { reply.code(204).send(); return reply; }
    }
    if (url === '/mcp' || url === '/mcp/' || url.startsWith('/oauth/') || url.startsWith('/.well-known/')) {
      reply.header('access-control-allow-origin', '*');
      reply.header('access-control-allow-methods', 'GET, POST, DELETE, OPTIONS');
      reply.header('access-control-allow-headers', 'content-type, authorization, accept, mcp-protocol-version, mcp-session-id');
      reply.header('access-control-expose-headers', 'www-authenticate, mcp-session-id');
      reply.header('access-control-max-age', '600');
      if (request.method === 'OPTIONS') { reply.code(204).send(); return reply; }
    }
  });

  // Authentication hook. Public routes still resolve request.user when credentials are present
  // (e.g. /api/auth/me and /api/auth/logout).
  app.addHook('preHandler', async (request, reply) => {
    if (request.method === 'OPTIONS') return;
    const routeUrl = ((request as any).routeOptions?.url as string | undefined) ?? request.url.split('?')[0];
    const user = authenticate(request);
    request.user = user;
    if (isPublicRequest(request.method, routeUrl)) return;
    if (!user) {
      return reply.code(401).send({ error: { code: 'unauthorized', message: 'Sign in or provide an API token (Authorization: Bearer dl_...).' } });
    }
  });

  app.setErrorHandler((error: any, request, reply) => {
    if (error instanceof ZodError || error?.name === 'ZodError' || Array.isArray(error?.issues)) {
      const issues = (error.issues ?? []).map((i: any) => ({ path: Array.isArray(i.path) ? i.path.join('.') : String(i.path ?? ''), message: i.message }));
      return reply.code(400).send({ error: { code: 'validation_error', message: `Invalid request: ${issues[0]?.path ? issues[0].path + ' — ' : ''}${issues[0]?.message ?? 'validation failed'}`, details: issues } });
    }
    let status = Number(error?.statusCode) || 500;
    if (error?.code === 'FST_REQ_FILE_TOO_LARGE' || error?.code === 'FST_FILES_LIMIT' || error?.code === 'FST_PARTS_LIMIT') status = 413;
    const code = typeof error?.code === 'string' && !error.code.startsWith('FST_') ? error.code : status === 401 ? 'unauthorized' : status === 404 ? 'not_found' : status === 413 ? 'payload_too_large' : status >= 500 ? 'internal_error' : 'bad_request';
    let message = String(error?.message ?? 'Request failed');
    if (status >= 500 && !error?.expose) {
      request.log.error(error);
      if (process.env.DRYLAUNCH_DEBUG === '1') message = String(error?.stack ?? message); else message = 'Internal server error. Check the server logs for details.';
    } else if (status === 400 && /JSON/i.test(message)) message = 'Request body is not valid JSON';
    const body: any = { error: { code, message } };
    if (error?.details !== undefined) body.error.details = error.details;
    return reply.code(status).send(body);
  });

  // Engine job handlers
  registerReviewHandlers();
  registerGhostHandlers();
  registerSecurityHandlers();
  registerCommunityEngine();

  // REST routes
  registerCoreRoutes(app);
  registerReviewRoutes(app);
  registerGhostRoutes(app);
  registerSecurityRoutes(app);
  registerCommunityRoutes(app);
  registerOAuthRoutes(app);
  registerMcpRoutes(app);

  // Relay preflight for any relay path (Fastify requires a route for OPTIONS).
  app.options('/api/browser/relay/*', async (_request, reply) => reply.code(204).send());
  app.options('/api/*', async (_request, reply) => reply.code(204).send());
  app.options('/mcp', async (_request, reply) => reply.code(204).send());
  app.options('/mcp/', async (_request, reply) => reply.code(204).send());
  app.options('/oauth/*', async (_request, reply) => reply.code(204).send());
  app.options('/.well-known/*', async (_request, reply) => reply.code(204).send());

  // Static web app (built frontend) + SPA fallback
  const indexFile = path.join(config.webDist, 'index.html');
  const hasWeb = fs.existsSync(indexFile);
  if (hasWeb) {
    await app.register(fastifyStatic, { root: config.webDist, prefix: '/', wildcard: false, index: ['index.html'], cacheControl: true, maxAge: '1h' });
  }

  app.setNotFoundHandler((request, reply) => {
    const url = request.url.split('?')[0];
    if (url.startsWith('/api/') || url === '/api' || url === '/mcp') {
      return reply.code(404).send({ error: { code: 'not_found', message: `Route not found: ${request.method} ${url}` } });
    }
    if (hasWeb && (request.method === 'GET' || request.method === 'HEAD')) {
      reply.header('cache-control', 'no-cache');
      return reply.type('text/html; charset=utf-8').send(fs.readFileSync(indexFile));
    }
    return reply.code(404).type('text/plain').send('DryLaunch API is running. The web app has not been built yet — run "npm run build" or use "npm run dev".');
  });

  return app;
}
