import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Authenticator, Principal } from '../auth/types.js';
import type { ServerConfig } from '../config.js';
import { log } from '../log.js';
import { RateLimiter } from './ratelimit.js';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export interface HttpDeps {
  config: ServerConfig;
  authenticator: Authenticator;
  handleMcp: (req: IncomingMessage, res: ServerResponse, body: unknown, principal: Principal) => Promise<void>;
  now?: () => number;
  handleDashboard?: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
}

function hostname(host: string): string {
  return host.replace(/:\d+$/, '').toLowerCase();
}

/**
 * DNS-rebinding defence: the Host header must name this server. A configured list
 * replaces the loopback default, so a deployment accepts only its public name.
 */
export function isAllowedHost(host: string | undefined, allowed: readonly string[]): boolean {
  if (!host) return false;
  const lower = host.toLowerCase();
  const name = hostname(lower);
  if (allowed.length === 0) return LOOPBACK_HOSTS.has(name);
  return allowed.some((entry) => entry.toLowerCase() === lower || entry.toLowerCase() === name);
}

/** A constant, so client-chosen paths never reach the log. */
function routeOf(req: IncomingMessage): string {
  const path = (req.url ?? '/').split('?')[0];
  return path === '/healthz' || path === '/mcp' ? path : 'other';
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

class BodyTooLarge extends Error {}

async function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > maxBytes) throw new BodyTooLarge();
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

export function createHttpServer(deps: HttpDeps): Server {
  const { config, authenticator } = deps;
  const limiter = new RateLimiter(config.rateLimitPerMinute, deps.now);

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    const path = (req.url ?? '/').split('?')[0];

    // Before the host check so proxy and monitor health probes work by IP.
    if (path === '/healthz') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'method_not_allowed' }, { allow: 'GET, HEAD' });
      return sendJson(res, 200, { status: 'ok' });
    }
    if (deps.handleDashboard && (path === '/' || path === '/owner' || path?.startsWith('/owner/'))) {
      if (!isAllowedHost(req.headers.host, config.allowedHosts)) return sendJson(res, 403, { error: 'host_not_allowed' });
      return deps.handleDashboard(req, res);
    }
    if (path !== '/mcp') return sendJson(res, 404, { error: 'not_found' });

    if (!isAllowedHost(req.headers.host, config.allowedHosts)) return sendJson(res, 403, { error: 'host_not_allowed' });
    // No CORS: only browsers send Origin, and no browser client is supported.
    if (req.headers.origin !== undefined) return sendJson(res, 403, { error: 'origin_not_allowed' });

    const principal = authenticator.authenticate({ authorization: req.headers.authorization });
    if (!principal) return sendJson(res, 401, { error: 'unauthorized' }, { 'www-authenticate': authenticator.challenge() });

    const retryAfter = limiter.take(principal.clientId);
    if (retryAfter > 0) return sendJson(res, 429, { error: 'rate_limited' }, { 'retry-after': String(retryAfter) });

    // Stateless server: no standalone SSE stream or session to delete.
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' }, { allow: 'POST' });

    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > config.maxRequestBytes) return sendJson(res, 413, { error: 'payload_too_large' }, { connection: 'close' });
    let raw: Buffer;
    try {
      raw = await readBody(req, config.maxRequestBytes);
    } catch (err) {
      if (err instanceof BodyTooLarge) return sendJson(res, 413, { error: 'payload_too_large' }, { connection: 'close' });
      throw err;
    }
    let body: unknown;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      return sendJson(res, 400, { error: 'invalid_json' });
    }
    if (typeof body !== 'object' || body === null) return sendJson(res, 400, { error: 'invalid_json' });
    // One HTTP request must stay one rate-limited call, so JSON-RPC batches are refused.
    if (Array.isArray(body)) return sendJson(res, 400, { error: 'batch_not_supported' });
    await deps.handleMcp(req, res, body, principal);
  };

  const server = createServer((req, res) => {
    const started = Date.now();
    res.on('finish', () => {
      log.info('http.request', { method: req.method, route: routeOf(req), status: res.statusCode, ms: Date.now() - started });
    });
    handle(req, res).catch(() => {
      log.error('http.unhandled');
      if (!res.headersSent) sendJson(res, 500, { error: 'internal_error' });
      else res.destroy();
    });
  });
  server.requestTimeout = 300_000;
  server.headersTimeout = 20_000;
  server.keepAliveTimeout = 65_000;
  return server;
}
