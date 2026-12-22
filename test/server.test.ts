import { mkdtempSync, rmSync, writeFileSync, chmodSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createClient } from '../src/auth/bearer.js';
import { ConfigError, loadOAuthClients, loadServerConfig } from '../src/config.js';
import { KeyError, parseEncryptionKey } from '../src/crypto.js';
import { RateLimiter } from '../src/http/ratelimit.js';
import { isAllowedHost } from '../src/http/server.js';
import { startServer } from '../src/http/start.js';
import { log } from '../src/log.js';
import { Store } from '../src/store/store.js';
import { TEST_KEY, startHarness, type Harness } from './helpers/harness.js';

const initialise = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } };
const headers = (token: string, extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${token}`,
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  ...extra,
});

describe('HTTP surface', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await startHarness({ maxRequestBytes: 2048, rateLimitPerMinute: 30 });
  });
  afterAll(async () => {
    await h.close();
  });

  it('binds loopback by default', () => {
    expect(h.running.server.address()).toMatchObject({ address: '127.0.0.1' });
  });

  it('/healthz exposes nothing sensitive and needs no auth', async () => {
    const response = await fetch(`${h.url}/healthz`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('rejects missing and bad tokens with a challenge', async () => {
    for (const authorization of [undefined, 'Bearer wrong']) {
      const response = await fetch(`${h.url}/mcp`, { method: 'POST', headers: authorization ? { authorization } : {}, body: JSON.stringify(initialise) });
      expect(response.status).toBe(401);
      expect(response.headers.get('www-authenticate')).toMatch(/^Bearer/);
    }
  });

  it('rejects a foreign Host (DNS rebinding)', async () => {
    const response = await rawRequest(h, { host: 'evil.example', token: h.owner.token });
    expect(response).toContain('403');
    expect(response).toContain('host_not_allowed');
  });

  it('rejects a foreign Origin before authentication', async () => {
    for (const origin of ['https://evil.example', 'null', 'http://localhost:3000']) {
      const response = await fetch(`${h.url}/mcp`, { method: 'POST', headers: headers(h.owner.token, { origin }), body: JSON.stringify(initialise) });
      expect(response.status).toBe(403);
    }
  });

  it('enforces the request size limit, declared and streamed', async () => {
    const big = JSON.stringify({ ...initialise, padding: 'x'.repeat(4096) });
    const declared = await fetch(`${h.url}/mcp`, { method: 'POST', headers: headers(h.owner.token), body: big });
    expect(declared.status).toBe(413);
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(big));
        controller.close();
      },
    });
    const chunked = await fetch(`${h.url}/mcp`, { method: 'POST', headers: headers(h.owner.token), body: stream, duplex: 'half' } as RequestInit);
    expect(chunked.status).toBe(413);
  });

  it('rejects invalid JSON, JSON that is not an object, and non-POST methods', async () => {
    for (const body of ['null', '1', '"x"']) expect((await fetch(`${h.url}/mcp`, { method: 'POST', headers: headers(h.owner.token), body })).status).toBe(400);
    expect((await fetch(`${h.url}/mcp`, { method: 'POST', headers: headers(h.owner.token), body: '{' })).status).toBe(400);
    expect((await fetch(`${h.url}/mcp`, { headers: headers(h.owner.token) })).status).toBe(405);
    expect((await fetch(`${h.url}/mcp`, { method: 'DELETE', headers: headers(h.owner.token) })).status).toBe(405);
  });

  it('refuses JSON-RPC batches, which would dodge the per-request rate limit', async () => {
    const response = await fetch(`${h.url}/mcp`, { method: 'POST', headers: headers(h.owner.token), body: JSON.stringify([initialise, initialise]) });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'batch_not_supported' });
  });

  it('does not route anything else', async () => {
    expect((await fetch(`${h.url}/`)).status).toBe(404);
  });

  it('logs a route constant, never the client-chosen path', async () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await fetch(`${h.url}/secret-path-value?token=abc`);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const lines = write.mock.calls.map(([line]) => String(line)).join('');
    write.mockRestore();
    expect(lines).toContain('"route":"other"');
    expect(lines).not.toContain('secret-path-value');
  });

  it('rate limits per client, without affecting others', async () => {
    const send = (token: string) => fetch(`${h.url}/mcp`, { method: 'POST', headers: headers(token), body: JSON.stringify(initialise) });
    let limited: Response | undefined;
    for (let i = 0; i < 60 && !limited; i++) {
      const response = await send(h.owner.token);
      if (response.status === 429) limited = response;
      else await response.text();
    }
    expect(limited?.headers.get('retry-after')).toBeTruthy();
    expect((await send(h.other.token)).status).toBe(200);
  });
});

async function rawRequest(h: Harness, input: { host: string; token: string }): Promise<string> {
  const { connect } = await import('node:net');
  const body = JSON.stringify(initialise);
  return new Promise((resolve, reject) => {
    const socket = connect(h.running.port, '127.0.0.1', () => {
      socket.write(`POST /mcp HTTP/1.1\r\nHost: ${input.host}\r\nAuthorization: Bearer ${input.token}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`);
    });
    let data = '';
    socket.on('data', (chunk) => (data += chunk.toString()));
    socket.on('end', () => resolve(data));
    socket.on('error', reject);
  });
}

describe('host and origin rules', () => {
  it('allows loopback and configured hosts, with or without a port', () => {
    expect(isAllowedHost('127.0.0.1:8787', [])).toBe(true);
    expect(isAllowedHost('localhost:1', [])).toBe(true);
    expect(isAllowedHost('localhost.evil.example', [])).toBe(false);
    expect(isAllowedHost('mail.example.com', ['mail.example.com'])).toBe(true);
    expect(isAllowedHost('mail.example.com:443', ['mail.example.com'])).toBe(true);
    expect(isAllowedHost('evil.example', ['mail.example.com'])).toBe(false);
    expect(isAllowedHost(undefined, [])).toBe(false);
  });

  it('a configured list replaces the loopback default', () => {
    expect(isAllowedHost('127.0.0.1:8787', ['mail.example.com'])).toBe(false);
    expect(isAllowedHost('localhost', ['mail.example.com'])).toBe(false);
    expect(isAllowedHost('127.0.0.1:8787', ['mail.example.com', '127.0.0.1'])).toBe(true);
  });
});

describe('allowed host list on a running server', () => {
  it('accepts both front-door Hosts and rejects rebinding, but /healthz still answers', async () => {
    const h = await startHarness({ allowedHosts: ['mail.example.com', 'lan.mail.example'] });
    const blocked = await fetch(`${h.url}/mcp`, { method: 'POST', headers: headers(h.owner.token), body: JSON.stringify(initialise) });
    expect(blocked.status).toBe(403);
    expect((await fetch(`${h.url}/healthz`)).status).toBe(200);
    expect(await rawRequest(h, { host: 'mail.example.com', token: h.owner.token })).toContain('200 OK');
    expect(await rawRequest(h, { host: 'lan.mail.example', token: h.owner.token })).toContain('200 OK');
    expect(await rawRequest(h, { host: 'lan.mail.example.evil.example', token: h.owner.token })).toContain('host_not_allowed');
    await h.close();
  });
});

describe('RateLimiter', () => {
  it('refills over time', () => {
    let now = 0;
    const limiter = new RateLimiter(60, () => now);
    for (let i = 0; i < 60; i++) expect(limiter.take('a')).toBe(0);
    expect(limiter.take('a')).toBeGreaterThan(0);
    now += 1000;
    expect(limiter.take('a')).toBe(0);
  });

  it('evicts fully refilled idle buckets on the next take, even for a different key', () => {
    let now = 0;
    const limiter = new RateLimiter(20, () => now);
    limiter.take('old');
    limiter.take('recent');
    now = 30_000;
    limiter.take('recent');
    now = 59_999;
    limiter.take('new');
    expect([...limiter['buckets'].keys()]).toEqual(['old', 'recent', 'new']);
    now = 60_000;
    limiter.take('new');
    expect([...limiter['buckets'].keys()]).toEqual(['recent', 'new']);
    now = 120_000;
    limiter.take('fresh');
    expect([...limiter['buckets'].keys()]).toEqual(['fresh']);
  });

  it('spends shared capacity only on eligible keys and stores only admitted attempts', () => {
    let now = 0;
    const limiter = new RateLimiter(1, () => now);
    const shared = new RateLimiter(2, () => now);
    const takeShared = () => shared.take('all');
    expect(limiter.take('a', takeShared)).toBe(0);
    for (let i = 0; i < 10; i++) expect(limiter.take('a', takeShared)).toBe(60);
    expect(limiter.take('b', takeShared)).toBe(0);
    expect(limiter.take('c', takeShared)).toBe(30);
    expect([...limiter['buckets'].keys()]).toEqual(['a', 'b']);
    now = 30_000;
    expect(limiter.take('c', takeShared)).toBe(0);
  });
});

describe('startup refusals', () => {
  const base = () => ({ ...loadServerConfig({}), port: 0 });

  function database(withClient: boolean): { db: string; dir: string } {
    const dir = mkdtempSync(join(tmpdir(), 'mailroom-start-'));
    const db = join(dir, 'm.db');
    const store = new Store(db);
    store.initialiseKey(parseEncryptionKey(TEST_KEY));
    if (withClient) createClient(store, 'agent');
    store.close();
    return { db, dir };
  }

  it('refuses with no client credentials', async () => {
    const { db, dir } = database(false);
    await expect(startServer({ paths: { db }, config: base(), encryptionKey: TEST_KEY, oauthClients: {} })).rejects.toThrow(/No client credentials/);
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses a missing, weak or wrong encryption key', async () => {
    const { db, dir } = database(true);
    await expect(startServer({ paths: { db }, config: base(), encryptionKey: undefined, oauthClients: {} })).rejects.toThrow(KeyError);
    await expect(startServer({ paths: { db }, config: base(), encryptionKey: 'weak', oauthClients: {} })).rejects.toThrow(KeyError);
    await expect(startServer({ paths: { db }, config: base(), encryptionKey: randomBytes(32).toString('base64'), oauthClients: {} })).rejects.toThrow(KeyError);
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses a non-loopback bind unless explicitly allowed with a host list', async () => {
    const { db, dir } = database(true);
    const start = (over: object) => startServer({ paths: { db }, config: { ...base(), host: '0.0.0.0', ...over }, encryptionKey: TEST_KEY, oauthClients: {} });
    await expect(start({})).rejects.toThrow(/non-loopback/);
    await expect(start({ allowNonLoopback: true })).rejects.toThrow(/ALLOWED_HOSTS/);
    rmSync(dir, { recursive: true, force: true });
  });

  it('starts on 0.0.0.0 with both settings, as the container does', async () => {
    const { db, dir } = database(true);
    const running = await startServer({ paths: { db }, config: { ...base(), host: '0.0.0.0', allowNonLoopback: true, allowedHosts: ['mail.internal'] }, encryptionKey: TEST_KEY, oauthClients: {} });
    expect(running.server.address()).toMatchObject({ address: '0.0.0.0' });
    await running.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('OAuth client configuration', () => {
  function paths(contents: string, mode = 0o600) {
    const dir = mkdtempSync(join(tmpdir(), 'mailroom-config-'));
    mkdirSync(dir, { recursive: true });
    const config = join(dir, 'config.json');
    writeFileSync(config, contents);
    chmodSync(config, mode);
    return { home: dir, db: join(dir, 'm.db'), config };
  }

  it('supports several named clients, with env filling the default slot', () => {
    const clients = loadOAuthClients(paths(JSON.stringify({ oauthClients: { acme: { clientId: 'a', clientSecret: 'b' } } })), { GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'y' });
    expect(Object.keys(clients).sort()).toEqual(['acme', 'default']);
  });

  it('refuses a config file others can read', () => {
    expect(() => loadOAuthClients(paths('{}', 0o644), {})).toThrow(ConfigError);
  });

  it('works with no config file', () => {
    expect(loadOAuthClients({ home: '/nonexistent', db: '', config: '/nonexistent/config.json' }, {})).toEqual({});
  });

  it('rejects out-of-range numeric settings', () => {
    expect(() => loadServerConfig({ MAILROOM_PORT: '99999' })).toThrow(ConfigError);
  });
});

describe('logging', () => {
  it('drops everything outside the field allow-list', () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    log.info('x', { tool: 'search', authorization: 'Bearer SECRET', token: 'SECRET', body: 'SECRET', subject: 'SECRET' });
    const line = String(write.mock.calls[0]?.[0]);
    write.mockRestore();
    expect(line).toContain('search');
    expect(line).not.toContain('SECRET');
  });
});
