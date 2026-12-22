import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createClient, BearerAuthenticator } from '../src/auth/bearer.js';
import { loadServerConfig } from '../src/config.js';
import { createDashboard } from '../src/dashboard/server.js';
import { newOwnerCredential, ownerHash, ownerSettings, OWNER_SESSION_MS } from '../src/dashboard/owner.js';
import { createHttpServer } from '../src/http/server.js';
import { ProviderRegistry } from '../src/providers/registry.js';
import { scopesForCapabilities } from '../src/providers/gmail/scopes.js';
import { Store } from '../src/store/store.js';
import { FakeGmail } from './helpers/fake-gmail.js';
import { FakeGraph } from './helpers/fake-graph.js';

describe('private owner dashboard', () => {
  let store: Store, server: Server, fake: FakeGmail, graph: FakeGraph, base: string, cookie: string, csrf: string, clock: number, bearer: string;
  const key = Buffer.alloc(32, 9); const owner = newOwnerCredential(); const origin = 'https://mailroom.example'; const lanOrigin = 'https://lan.mail.example';
  const headers = () => ({ origin, cookie, 'x-mailroom-csrf': csrf, 'content-type': 'application/json' });
  async function call(path: string, body?: unknown, extra: Record<string, string> = {}) {
    return fetch(base + '/owner/api/' + path, { method: body === undefined ? 'GET' : 'POST', headers: { ...headers(), ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
  }
  async function login() {
    const response = await call('login', { token: owner.token });
    expect(response.status).toBe(200); cookie = response.headers.get('set-cookie')!.split(';')[0]!;
    csrf = ((await (await call('state')).json()) as { csrf: string }).csrf;
    return response;
  }
  async function start() { return new URL(((await (await call('connect/start', { oauthClient: 'default' })).json()) as { url: string }).url); }
  function callback(url: URL) { const result = new URL(url.searchParams.get('redirect_uri')!); result.searchParams.set('state', url.searchParams.get('state')!); result.searchParams.set('code', 'fake-authorisation-code'); return result.toString(); }
  beforeEach(async () => {
    clock = Date.now(); cookie = ''; csrf = ''; store = new Store(':memory:'); store.initialiseKey(key);
    bearer = createClient(store, 'owner').token;
    fake = new FakeGmail(); await fake.start(); graph = new FakeGraph(); await graph.start();
    const oauthClients = { default: { clientId: 'test-client', clientSecret: 'test-secret' }, tf: { provider: 'microsoft' as const, clientId: 'ms-client', clientSecret: '' } };
    const providers = new ProviderRegistry({ store, encryptionKey: key, oauthClients, endpoints: fake.endpoints, microsoftEndpoints: graph.endpoints });
    const settings = ownerSettings({
      MAILROOM_OWNER_TOKEN_HASH: owner.hash,
      MAILROOM_DASHBOARD_ORIGIN: origin,
      MAILROOM_DASHBOARD_ORIGINS: lanOrigin,
      MAILROOM_DASHBOARD_TRUSTED_PROXIES: '127.0.0.1',
    })!;
    server = createHttpServer({ config: loadServerConfig({}), authenticator: new BearerAuthenticator(store), handleMcp: async (_req, res) => { res.writeHead(200); res.end(); }, handleDashboard: createDashboard({ settings, store, encryptionKey: key, oauthClients, providers, endpoints: fake.endpoints, microsoftEndpoints: graph.endpoints, now: () => clock }) });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  });
  afterEach(async () => { await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }); store.close(); await fake.stop(); await graph.stop(); });

  it('connects an Outlook inbox through a Microsoft client, with no secret and no grants', async () => {
    await login();
    expect(((await (await call('state')).json()) as { oauthClients: unknown }).oauthClients).toEqual([{ name: 'default', provider: 'gmail' }, { name: 'tf', provider: 'microsoft' }]);
    const url = new URL(((await (await call('connect/start', { oauthClient: 'tf' })).json()) as { url: string }).url);
    expect(url.searchParams.get('redirect_uri')).toMatch(/^http:\/\/localhost:\d+\/callback$/);
    expect((await call('connect/finish', { callback: callback(url) })).status).toBe(200);
    const [mailbox] = store.listMailboxes();
    expect(mailbox).toMatchObject({ provider: 'microsoft', address: 'owner@contoso.com', oauthClient: 'tf' });
    expect(store.listGrants()).toEqual([]); expect(graph.tokenRequests[0]?.has('client_secret')).toBe(false);
  });
  it('never asks Microsoft for write access, for a new inbox or an upgrade', async () => {
    await login();
    expect((await call('connect/start', { oauthClient: 'tf', capabilities: ['read', 'send'] })).status).toBe(400);
    const gmail = store.upsertMailbox(key, { provider: 'gmail', address: 'gmail-owner@example.com', oauthClient: 'default', refreshToken: 'r', scopes: ['https://www.googleapis.com/auth/gmail.readonly'] });
    const upgrade = await call('connect/start', { oauthClient: 'tf', mailboxId: gmail.id, capabilities: ['read', 'draft'] });
    expect(upgrade.status).toBe(400); expect(((await upgrade.json()) as { error: string }).error).toBe('mailbox_not_found');
    const outlook = store.upsertMailbox(key, { provider: 'microsoft', address: 'owner@contoso.com', oauthClient: 'tf', refreshToken: 'r', scopes: ['Mail.Read', 'User.Read'] });
    expect((await call('connect/start', { oauthClient: 'tf', mailboxId: outlook.id, capabilities: ['read', 'send'] })).status).toBe(400);
    const state = (await (await call('state')).json()) as { mailboxes: { address: string; providerCapabilities: string[] }[] };
    expect(state.mailboxes.find((m) => m.address === 'owner@contoso.com')?.providerCapabilities).toEqual(['read']);
  });
  it('stores nothing when a Microsoft token carries write access', async () => {
    await login(); graph.tokenScope = 'Mail.Read Mail.Send';
    const url = new URL(((await (await call('connect/start', { oauthClient: 'tf' })).json()) as { url: string }).url);
    expect((await call('connect/finish', { callback: callback(url) })).status).toBe(400); expect(store.listMailboxes()).toEqual([]);
  });
  it('requires independent owner credentials and exposes no installation details before login', async () => {
    expect((await call('state')).status).toBe(401);
    expect((await call('login', { token: bearer })).status).toBe(401);
    expect((await fetch(base + '/owner/api/state', { headers: { authorization: 'Bearer ' + bearer } })).status).toBe(401);
    const html = await (await fetch(base)).text(); expect(html).toContain('Owner sign-in key'); expect(html).not.toContain('Connected inboxes');
    expect((await call('login', { token: 'mro_' + 'B'.repeat(43) })).status).toBe(401);
  });
  it('limits a busy IP while another IP can sign in and the owner page stays reachable', async () => {
    const badToken = { token: 'mro_' + 'B'.repeat(43) };
    const busyIp = { 'x-forwarded-for': '203.0.113.4' };
    for (let attempt = 0; attempt < 20; attempt++) {
      expect((await call('login', badToken, busyIp)).status).toBe(401);
    }
    const mappedBusyIp = { 'x-forwarded-for': '::ffff:203.0.113.4' };
    const limited = await call('login', badToken, mappedBusyIp);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('3');
    expect(await limited.json()).toEqual({ error: 'rate_limited' });
    expect((await fetch(base + '/owner')).status).toBe(200);
    expect((await call('login', { token: owner.token }, { 'x-forwarded-for': '203.0.113.5' })).status).toBe(200);

    clock += 60_000;
    expect((await call('login', badToken, busyIp)).status).toBe(401);
  });
  it('uses the shared proxy socket address for missing or invalid forwarding headers', async () => {
    const badToken = { token: 'mro_' + 'B'.repeat(43) };
    for (let attempt = 0; attempt < 20; attempt++) {
      expect((await call('login', badToken)).status).toBe(401);
    }
    expect((await call('login', badToken, { 'x-forwarded-for': '203.0.113.4, 192.0.2.1' })).status).toBe(429);
    expect((await call('login', badToken, { 'cf-connecting-ip': '203.0.113.5' })).status).toBe(429);
  });
  it('sets a secure private cookie; logout and expiry invalidate it', async () => {
    const response = await login(); const setCookie = response.headers.get('set-cookie')!;
    expect(setCookie).toContain('__Host-mailroom_owner='); expect(setCookie).toContain('HttpOnly'); expect(setCookie).toContain('Secure'); expect(setCookie).toContain('SameSite=Strict');
    expect((await call('logout', {})).status).toBe(200); expect((await call('state')).status).toBe(401);
    await login(); clock += OWNER_SESSION_MS + 1; expect((await call('state')).status).toBe(401);
  });
  it('records optional client identity, rejects bad values and never returns the token in state', async () => {
    await login();
    const created = await (await call('client/create', { name: 'identity-one', agent: 'synthetic-agent', runtime: 'T3 Code', device: 'Test laptop' })).json() as { id: string; token: string };
    expect((await call('client/create', { name: 'identity-two', device: 'x'.repeat(61) })).status).toBe(400);
    expect((await call('client/create', { name: 'identity-three', runtime: 7 })).status).toBe(400);
    const plain = await (await call('client/create', { name: 'identity-four' })).json() as { id: string };
    const raw = await (await call('state')).text(); const state = JSON.parse(raw) as { clients: Array<Record<string, unknown>> };
    expect(state.clients.find((c) => c.id === created.id)).toMatchObject({ agent: 'synthetic-agent', runtime: 'T3 Code', device: 'Test laptop' });
    expect(state.clients.find((c) => c.id === plain.id)).toMatchObject({ agent: null, runtime: null, device: null });
    expect(raw).not.toContain(created.token); expect(raw).not.toContain('token_hash'); expect(raw).not.toContain('tokenHash');
  });
  it('validates and audits owner changes to an assistant mail policy', async () => {
    const clientId = store.getClient('owner')!.id;
    const config = { sendsPerHour: 7, recipientDomains: ['Example.COM'], binaryAttachments: 'allow' };
    expect((await call('client/config', { clientId, config })).status).toBe(401);
    await login();
    const defaults = { sendsPerHour: 60, recipientDomains: [], binaryAttachments: 'deny' };
    expect(await (await call('state')).json()).toMatchObject({ clients: [{ id: clientId, config: defaults }] });
    const refusals: Array<[Record<string, string>, number]> = [[{ 'x-mailroom-csrf': '' }, 403], [{ 'x-mailroom-csrf': 'wrong' }, 403], [{ origin: 'https://evil.example' }, 403], [{ cookie: '' }, 401]];
    for (const [extra, status] of refusals) expect((await call('client/config', { clientId, config }, extra)).status).toBe(status);
    const noOrigin = await fetch(base + '/owner/api/client/config', { method: 'POST', headers: { cookie, 'x-mailroom-csrf': csrf, 'content-type': 'application/json' }, body: JSON.stringify({ clientId, config }) });
    expect(noOrigin.status).toBe(403);
    expect(store.getClientById(clientId)!.config).toEqual(defaults);
    for (const invalid of [{ sendsPerHour: 0 }, { recipientDomains: ['*.example.com'] }, { binaryAttachments: true }]) {
      const response = await call('client/config', { clientId, config: { ...config, ...invalid } });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: 'invalid_client_config' });
    }
    expect((await call('client/config', { clientId, config })).status).toBe(200);
    expect(await (await call('state')).json()).toMatchObject({ clients: [{ id: clientId, config: { ...config, recipientDomains: ['example.com'] } }] });
    expect(store.tailAudit(1)[0]).toMatchObject({ tool: 'owner.client_config', outcome: 'ok' });
    const revoked = createClient(store, 'revoked'); store.revokeClient(revoked.id);
    for (const missing of [revoked.id, 'unknown']) {
      const response = await call('client/config', { clientId: missing, config });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: 'client_not_found' });
    }
    expect(store.getClientById(revoked.id)!.config).toEqual(defaults);
  });
  it('enforces origin, CSRF, host, JSON and byte limits while MCP still rejects browser origins', async () => {
    await login();
    expect((await call('client/create', { name: 'test' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await call('client/create', { name: 'test' }, { origin: 'https://lan.mail.example.evil.example' })).status).toBe(403);
    expect((await call('client/create', { name: 'test' }, { origin: 'http://lan.mail.example' })).status).toBe(403);
    expect((await call('client/create', { name: 'test' }, { origin: lanOrigin })).status).toBe(200);
    expect((await call('client/create', { name: 'test' }, { 'x-mailroom-csrf': '' })).status).toBe(403);
    expect((await call('client/create', { name: 'test' }, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await call('client/create', { name: 'X'.repeat(9000) })).status).toBe(413);
    expect((await fetch(base + '/mcp', { headers: { origin, authorization: 'Bearer ' + bearer } })).status).toBe(403);
    const response = await new Promise<number>(resolve => { const req = request(base + '/', { headers: { host: 'evil.example' } }, res => { res.resume(); resolve(res.statusCode!); }); req.end(); }); expect(response).toBe(403);
    expect(store.countActiveClients()).toBe(2);
  });
  it('returns a new client token once, starts with no grants, redacts audit and client secrets', async () => {
    await login(); const result = await (await call('client/create', { name: 'new-assistant' })).json() as { id: string; token: string };
    expect(result.token).toMatch(/^mr_/); expect(store.grantedMailboxes(result.id, 'read')).toEqual([]);
    store.writeAudit({ clientId: result.id, mailboxId: null, tool: 'search', query: 'private query', messageIds: ['secret-message-id'], blockedCount: 17, outcome: 'ok' });
    const text = await (await call('state')).text(); expect(text).not.toContain(result.token); expect(text).not.toContain('tokenHash'); expect(text).not.toContain('private query'); expect(text).not.toContain('secret-message-id'); expect(text).not.toContain('blockedCount');
    expect((await call('client/revoke', { clientId: result.id })).status).toBe(200);
    expect(new BearerAuthenticator(store).authenticate({ authorization: 'Bearer ' + result.token })).toBeNull();
  });
  it('grants only read explicitly, preserves filters, removes grants on disconnect', async () => {
    await login(); const m = store.upsertMailbox(key, { provider: 'gmail', address: 'owner@example.com', oauthClient: 'default', refreshToken: 'fake', scopes: ['https://www.googleapis.com/auth/gmail.readonly'] }); const c = store.listClients()[0]!;
    expect((await call('grant', { clientId: c.id, mailboxId: m.id, enabled: true, capability: 'send' })).status).toBe(400);
    expect((await call('grant', { clientId: c.id, mailboxId: m.id, enabled: true })).status).toBe(200);
    expect(store.listGrants().map(g => g.capability)).toEqual(['read']); expect(store.getMailbox(m.id)!.config.filter.enabled).toBe(true);
    expect((await call('mailbox/filter', { mailboxId: m.id, enabled: false })).status).toBe(200); expect(store.getMailbox(m.id)!.config.filter.enabled).toBe(false);
    expect((await call('mailbox/disconnect', { mailboxId: m.id })).status).toBe(200); expect(store.listGrants()).toEqual([]);
  });
  it('honours exact capabilities, separates remove-one/remove-all/revoke, and prunes disabled ceiling grants', async () => {
    await login(); const scopes=scopesForCapabilities(['read','draft','organize','send']);
    const m=store.upsertMailbox(key,{provider:'gmail',address:'owner@example.com',oauthClient:'default',refreshToken:'fake',scopes});
    const c=store.listClients()[0]!;store.updateMailboxConfig(m.id,{...m.config,capabilities:['read','draft','organize','send']});
    for(const capability of ['read','draft','organize','send']) expect((await call('grant',{clientId:c.id,mailboxId:m.id,enabled:true,capability})).status).toBe(200);
    expect((await call('grant',{clientId:c.id,mailboxId:m.id,enabled:true,capability:'READ'})).status).toBe(400);
    expect((await call('grant',{clientId:c.id,mailboxId:m.id,enabled:false,capability:'draft'})).status).toBe(200);
    expect(store.listGrants().map(g=>g.capability).sort()).toEqual(['organize','read','send']);
    expect((await call('mailbox/capabilities',{mailboxId:m.id,capabilities:['read','organize']})).status).toBe(200);
    expect(store.listGrants().map(g=>g.capability).sort()).toEqual(['organize','read']);
    expect((await call('mailbox/capabilities',{mailboxId:m.id,capabilities:['read','organize','send']})).status).toBe(200);
    expect(store.listGrants()).toHaveLength(2);
    expect((await call('grants/remove-all',{clientId:c.id,mailboxId:m.id})).status).toBe(200);expect(store.listGrants()).toEqual([]);expect(store.getClientById(c.id)!.revokedAt).toBeNull();
  });
  it('explicit inbox upgrade selects availability without granting assistants; default reconnect cannot expand it', async () => {
    await login(); let url=await start();await call('connect/finish',{callback:callback(url)});const m=store.listMailboxes()[0]!;
    store.addGrant(store.listClients()[0]!.id,m.id,'read');
    expect((await call('connect/start',{oauthClient:'default',capabilities:['send']})).status).toBe(400);
    expect((await call('connect/start',{oauthClient:'default',mailboxId:m.id,capabilities:['send','send']})).status).toBe(400);
    const scopes=scopesForCapabilities(['read','draft','organize','send']);fake.state.tokenScope=scopes.join(' ');
    url=new URL((await (await call('connect/start',{oauthClient:'default',mailboxId:m.id,capabilities:['read','draft','organize','send']})).json() as {url:string}).url);
    expect(url.searchParams.get('scope')?.split(' ')).toEqual(scopes);expect((await call('connect/finish',{callback:callback(url)})).status).toBe(200);
    expect(store.getMailbox(m.id)!.config.capabilities).toEqual(['read','draft','organize','send']);expect(store.listGrants().map(g=>g.capability)).toEqual(['read']);
    store.addGrant(store.listClients()[0]!.id,m.id,'send');
    fake.state.tokenScope='https://www.googleapis.com/auth/gmail.readonly';url=await start();expect((await call('connect/finish',{callback:callback(url)})).status).toBe(200);
    expect(store.getMailbox(m.id)!.config.capabilities).toEqual(['read']);
    expect(store.listGrants().map(g=>g.capability)).toEqual(['read']);
    expect((await call('grant',{clientId:store.listClients()[0]!.id,mailboxId:m.id,capability:'send',enabled:true})).status).toBe(400);
  });
  it('chat upgrade consent keeps read in the mailbox ceiling', async () => {
    await login();
    const url = await start();
    await call('connect/finish', { callback: callback(url) });
    const m = store.listMailboxes()[0]!;
    store.addGrant(store.listClients()[0]!.id, m.id, 'read');
    const scopes = scopesForCapabilities(['read', 'chat_read']);
    fake.state.tokenScope = scopes.join(' ');
    const upgrade = new URL((await (await call('connect/start', { oauthClient: 'default', mailboxId: m.id, capabilities: ['chat_read'] })).json() as { url: string }).url);
    expect(upgrade.searchParams.get('scope')?.split(' ')).toEqual(scopes);
    expect((await call('connect/finish', { callback: callback(upgrade) })).status).toBe(200);
    expect(store.getMailbox(m.id)!.config.capabilities).toEqual(['read', 'chat_read']);
    expect(store.listGrants().map((g) => g.capability)).toEqual(['read']);
  });
  it('partial upgrade consent preserves the connected inbox without revocation', async () => {
    await login(); const url = await start(); await call('connect/finish', { callback: callback(url) });
    const m = store.listMailboxes()[0]!; const token = store.getRefreshToken(key, m.id);
    const upgrade = new URL((await (await call('connect/start', { oauthClient: 'default', mailboxId: m.id, capabilities: ['read', 'send'] })).json() as { url: string }).url);
    expect((await call('connect/finish', { callback: callback(upgrade) })).status).toBe(400);
    expect(fake.state.revoked).toEqual([]);
    expect(store.getRefreshToken(key, m.id)).toBe(token);
    expect(store.getMailbox(m.id)!.config.capabilities).toEqual(['read']);
  });
  it('rolls back management mutations if auditing fails', async () => {
    await login(); store.db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT, 'test'); END;");
    expect((await call('client/create', { name: 'should-not-exist' })).status).toBe(500); expect(store.countActiveClients()).toBe(1);
  });
  it('uses PKCE and exact state/redirect, rejects bare codes, never expands grants on reconnect', async () => {
    await login(); let url = await start(); expect(url.searchParams.get('code_challenge_method')).toBe('S256'); expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/gmail.readonly');
    expect((await call('connect/finish', { callback: 'bare-code-123456' })).status).toBe(400); expect(fake.state.tokenRequests).toHaveLength(0);
    url = await start(); const wrong = new URL(callback(url)); wrong.searchParams.set('state', 'wrong'); expect((await call('connect/finish', { callback: wrong.toString() })).status).toBe(400);
    url = await start(); const full = callback(url); expect((await call('connect/finish', { callback: full })).status).toBe(200); expect(fake.state.tokenRequests[0]?.get('code_verifier')).toBeTruthy();
    const mailbox = store.listMailboxes()[0]!; expect(mailbox.config.filter.enabled).toBe(true); expect(store.listGrants()).toEqual([]);
    store.addGrant(store.listClients()[0]!.id, mailbox.id, 'read');
    url = await start(); expect((await call('connect/finish', { callback: callback(url) })).status).toBe(200); expect(store.listMailboxes()).toHaveLength(1); expect(store.listGrants()).toHaveLength(1);
    expect((await call('connect/finish', { callback: full })).status).toBe(400);
  });
  it('cancels, expires and isolates pending connections per session', async () => {
    await login(); let url = await start(); await call('connect/cancel', {}); expect((await call('connect/finish', { callback: callback(url) })).status).toBe(400);
    url = await start(); clock += 600_001; expect((await call('connect/finish', { callback: callback(url) })).status).toBe(400);
    url = await start(); await login(); expect((await call('connect/finish', { callback: callback(url) })).status).toBe(400); expect(store.listMailboxes()).toEqual([]);
  });
  it('refuses wider OAuth scopes without storing mailboxes', async () => {
    await login(); fake.state.tokenScope = 'https://mail.google.com/'; const url = await start(); expect((await call('connect/finish', { callback: callback(url) })).status).toBe(400); expect(store.listMailboxes()).toEqual([]); expect(fake.state.revoked).toHaveLength(1);
  });
  it('cancellation during the profile await cannot commit, including start-then-cancel', async () => {
    await login(); fake.state.delayMs = 100; const url = await start();
    const finish = call('connect/finish', { callback: callback(url) });
    while (!fake.state.requests.length) await new Promise(resolve => setTimeout(resolve, 5));
    await start(); await call('connect/cancel', {});
    expect((await finish).status).toBe(400); expect(store.listMailboxes()).toEqual([]);
  });
  it('rechecks session after a delayed body, so logout wins against a pending mutation', async () => {
    await login();
    const body = JSON.stringify({ name: 'late-client' });
    let finish!: () => void;
    const pending = new Promise<number>(resolve => {
      const req = request(base + '/owner/api/client/create', { method: 'POST', headers: { ...headers(), 'content-length': Buffer.byteLength(body) } }, res => { res.resume(); resolve(res.statusCode!); });
      req.write(body.slice(0, 5)); finish = () => req.end(body.slice(5));
    });
    await new Promise(resolve => setTimeout(resolve, 20)); await call('logout', {}); finish();
    expect(await pending).toBe(401); expect(store.getClient('late-client')).toBeNull();
  });
  it('protects Help with owner sessions, refuses traversal and keeps headers', async () => {
    const loggedOut = await fetch(base + '/owner/help/operations');
    const shell = await loggedOut.text(); expect(shell).toContain('Owner sign-in key'); expect(shell).not.toContain('Operate Mailroom');
    const assistant = await fetch(base + '/owner/help/operations', { headers: { authorization: 'Bearer ' + bearer } });
    expect(await assistant.text()).not.toContain('Operate Mailroom');
    await login();
    const help = await fetch(base + '/owner/help/operations', { headers: { cookie } });
    expect(help.status).toBe(200); expect(await help.text()).toContain('Operate Mailroom');
    expect(help.headers.get('cache-control')).toBe('no-store'); expect(help.headers.get('content-security-policy')).toContain("default-src 'none'");
    const traversal = await new Promise<number>(resolve => { const url = new URL(base); const req = request({ hostname: url.hostname, port: url.port, path: '/owner/help/%2e%2e/config.json', headers: { cookie } }, res => { res.resume(); resolve(res.statusCode!); }); req.end(); });
    expect(traversal).toBe(404);
    expect((await fetch(base + '/owner/help', { headers: { cookie, origin: 'https://evil.example' } })).status).toBe(403);
  });

  it('keeps content inert and installs a nonce CSP with no third-party resources', async () => {
    await login(); const response = await fetch(base, { headers: { cookie } }); const html = await response.text();
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'"); expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'"); expect(html).not.toContain('innerHTML'); expect(html).not.toContain('fonts.googleapis.com');
  });
});

it('validates owner configuration and creates credentials separate from MCP', () => {
  expect(ownerSettings({})).toBeUndefined(); expect(() => ownerSettings({ MAILROOM_OWNER_TOKEN_HASH: 'bad' })).toThrow();
  expect(() => ownerSettings({ MAILROOM_OWNER_TOKEN_HASH: ownerHash('x'), MAILROOM_DASHBOARD_ORIGIN: 'http://public.example' })).toThrow();
  const h = ownerHash('x');
  expect(ownerSettings({ MAILROOM_OWNER_TOKEN_HASH: h, MAILROOM_DASHBOARD_ORIGIN: 'https://a.example', MAILROOM_DASHBOARD_ORIGINS: 'https://b.example, https://a.example' })?.origins).toEqual(['https://a.example', 'https://b.example']);
  expect(ownerSettings({ MAILROOM_OWNER_TOKEN_HASH: h, MAILROOM_DASHBOARD_ORIGINS: 'https://b.example' })?.origin).toBe('https://b.example');
  expect(() => ownerSettings({ MAILROOM_OWNER_TOKEN_HASH: h, MAILROOM_DASHBOARD_ORIGIN: 'https://a.example', MAILROOM_DASHBOARD_ORIGINS: 'http://192.0.2.10' })).toThrow();
  expect(() => ownerSettings({ MAILROOM_OWNER_TOKEN_HASH: h, MAILROOM_DASHBOARD_ORIGIN: 'https://a.example', MAILROOM_DASHBOARD_ORIGINS: 'not a url' })).toThrow();
  expect(() => ownerSettings({ MAILROOM_OWNER_TOKEN_HASH: h, MAILROOM_DASHBOARD_ORIGIN: 'https://a.example', MAILROOM_DASHBOARD_TRUSTED_PROXIES: '192.0.2.0/24' })).toThrow(/must contain only IP addresses/);
  const value = newOwnerCredential(); expect(value.token).toMatch(/^mro_[\w-]{43}$/); expect(value.hash).toBe(ownerHash(value.token));
});
