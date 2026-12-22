import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createClient } from '../src/auth/bearer.js';
import { loadServerConfig } from '../src/config.js';
import { parseEncryptionKey } from '../src/crypto.js';
import { newOwnerCredential, ownerSettings } from '../src/dashboard/owner.js';
import { startServer, type RunningServer } from '../src/http/start.js';
import { GMAIL_READONLY_SCOPE } from '../src/providers/gmail/oauth.js';
import { scopesForCapabilities } from '../src/providers/gmail/scopes.js';
import { Store } from '../src/store/store.js';
import { FakeGmail } from './helpers/fake-gmail.js';
import { TEST_KEY, unwrap } from './helpers/harness.js';

const WINDOW = { time_min: '2026-12-21T00:00:00+11:00', time_max: '2026-12-22T00:00:00+11:00' };

describe('synthetic end-to-end setup flows (Research Calendar-only and first-time T3 Code)', () => {
  let dir: string;
  let gmail: FakeGmail;
  let running: RunningServer;
  let base: string;
  let cookie: string;
  let csrf: string;
  let mailboxId: string;
  const origin = 'https://mailroom.example';
  const owner = newOwnerCredential();
  const mcpClients: Client[] = [];

  async function api(path: string, body?: unknown) {
    return fetch(`${base}/owner/api/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { origin, cookie, 'x-mailroom-csrf': csrf, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async function connectMcp(token: string): Promise<Client> {
    const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    });
    const client = new Client({ name: 'synthetic-client', version: '1.0.0' });
    await client.connect(transport);
    mcpClients.push(client);
    return client;
  }

  async function callTool(client: Client, name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0]?.text ?? '';
    return { text, isError: result.isError === true, ...unwrap(text) };
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'mailroom-setup-test-'));
    const db = join(dir, 'mailroom.db');
    gmail = new FakeGmail();
    await gmail.start();
    gmail.state.messages = [{ id: 'msg1', subject: 'Quarterly update', from: 'alex@example.com', text: 'Ordinary mail body.' }];
    gmail.state.calendars = [{ id: 'synthetic@example.com', summary: 'Synthetic Primary', primary: true, timeZone: 'Australia/Sydney' }];
    gmail.state.calendarEvents = [
      { id: 'ev1', calendarId: 'synthetic@example.com', summary: 'Project sync', start: { dateTime: '2026-12-21T10:00:00+11:00', timeZone: 'Australia/Sydney' }, end: { dateTime: '2026-12-21T11:00:00+11:00', timeZone: 'Australia/Sydney' } },
    ];

    const key = parseEncryptionKey(TEST_KEY);
    const setup = new Store(db);
    setup.initialiseKey(key);
    const scopes = scopesForCapabilities(['read', 'calendar_read']);
    gmail.state.tokenScope = scopes.join(' ');
    const mailbox = setup.upsertMailbox(key, {
      provider: 'gmail',
      address: 'synthetic@example.com',
      oauthClient: 'default',
      refreshToken: 'synthetic-refresh',
      scopes,
      capabilities: ['read', 'calendar_read'],
    });
    mailboxId = mailbox.id;
    createClient(setup, 'seed-owner');
    setup.close();

    running = await startServer({
      paths: { db },
      config: { ...loadServerConfig({}), port: 0 },
      encryptionKey: TEST_KEY,
      oauthClients: { default: { clientId: 'cid', clientSecret: 'csecret' } },
      providerOverrides: { endpoints: gmail.endpoints },
      dashboard: ownerSettings({ MAILROOM_OWNER_TOKEN_HASH: owner.hash, MAILROOM_DASHBOARD_ORIGIN: origin })!,
      sleep: async () => undefined,
    });
    base = `http://127.0.0.1:${running.port}`;
    cookie = '';
    csrf = '';
    const login = await api('login', { token: owner.token });
    expect(login.status).toBe(200);
    cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    csrf = ((await (await api('state')).json()) as { csrf: string }).csrf;
  });

  afterEach(async () => {
    await Promise.all(mcpClients.splice(0).map((c) => c.close().catch(() => undefined)));
    await running.close();
    await gmail.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('grants Calendar-only access to one Research connection while keeping sibling Research and T3 clients unchanged', async () => {
    const researchMac = (await (await api('client/create', { name: 'research-mac', agent: 'Research', runtime: 'VS Code', device: 'MacBook' })).json()) as { id: string; token: string };
    const researchPhone = (await (await api('client/create', { name: 'research-phone', agent: 'Research', runtime: 'Mobile', device: 'iPhone' })).json()) as { id: string; token: string };
    const t3 = (await (await api('client/create', { name: 't3-laptop', runtime: 'T3 Code', device: 'Work Mac' })).json()) as { id: string; token: string };

    // Give T3 mail read only, and give ONLY research-mac calendar_read.
    expect((await api('grant', { clientId: t3.id, mailboxId, capability: 'read', enabled: true })).status).toBe(200);
    expect((await api('grant', { clientId: researchMac.id, mailboxId, capability: 'calendar_read', enabled: true })).status).toBe(200);

    const researchMacMcp = await connectMcp(researchMac.token);
    const researchPhoneMcp = await connectMcp(researchPhone.token);
    const t3Mcp = await connectMcp(t3.token);

    // research-mac can list calendars and events, but mail read is denied with the same error as a missing mailbox.
    const cals = await callTool(researchMacMcp, 'list_calendars', { mailbox: mailboxId });
    expect(cals.isError).toBe(false);
    expect(cals.data.calendars.map((c: { name: string }) => c.name)).toEqual(['Synthetic Primary']);
    const events = await callTool(researchMacMcp, 'list_events', { mailbox: mailboxId, ...WINDOW });
    expect(events.isError).toBe(false);
    expect(events.data.events.map((e: { title: string }) => e.title)).toEqual(['Project sync']);

    const deniedMail = await callTool(researchMacMcp, 'search', { mailbox: mailboxId, query: 'Quarterly' });
    const missingMail = await callTool(researchMacMcp, 'search', { mailbox: 'mbx_missing', query: 'Quarterly' });
    expect(deniedMail.isError).toBe(true);
    expect(deniedMail.text).toBe(missingMail.text);

    // Sibling Research surface (research-phone) still has default deny on both calendar and mail.
    const phoneBoxes = await callTool(researchPhoneMcp, 'list_mailboxes');
    expect(phoneBoxes.isError).toBe(false);
    expect(phoneBoxes.text).toContain('[]');
    const phoneDeniedCal = await callTool(researchPhoneMcp, 'list_calendars', { mailbox: mailboxId });
    const phoneMissingCal = await callTool(researchPhoneMcp, 'list_calendars', { mailbox: 'mbx_missing' });
    expect(phoneDeniedCal.isError).toBe(true);
    expect(phoneDeniedCal.text).toBe(phoneMissingCal.text);

    // Unrelated T3 client retains its mail read grant and does NOT gain Calendar access.
    const t3Search = await callTool(t3Mcp, 'search', { mailbox: mailboxId, query: 'Quarterly' });
    expect(t3Search.isError).toBe(false);
    expect(t3Search.text).toContain('Quarterly update');
    const t3DeniedCal = await callTool(t3Mcp, 'list_calendars', { mailbox: mailboxId });
    const t3MissingCal = await callTool(t3Mcp, 'list_calendars', { mailbox: 'mbx_missing' });
    expect(t3DeniedCal.isError).toBe(true);
    expect(t3DeniedCal.text).toBe(t3MissingCal.text);

    // State exposes per-surface audit clientId and never redisplays any created token.
    const rawState = await (await api('state')).text();
    for (const token of [researchMac.token, researchPhone.token, t3.token]) expect(rawState).not.toContain(token);
    const parsed = JSON.parse(rawState) as {
      activity: { clientId: string; action: string }[];
      grants: { clientId: string; mailboxId: string; capability: string }[];
    };
    expect(parsed.grants).toEqual([
      { clientId: researchMac.id, mailboxId, capability: 'calendar_read' },
      { clientId: t3.id, mailboxId, capability: 'read' },
    ]);
    expect(parsed.activity.some((a) => a.clientId === researchMac.id && a.action === 'list_calendars')).toBe(true);
    expect(parsed.activity.some((a) => a.clientId === t3.id && a.action === 'search')).toBe(true);

    // Revoking research-phone stops only research-phone; research-mac and t3 continue working.
    expect((await api('client/revoke', { clientId: researchPhone.id })).status).toBe(200);
    const revokedStatus = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${researchPhone.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(revokedStatus.status).toBe(401);
    expect((await callTool(researchMacMcp, 'list_calendars', { mailbox: mailboxId })).isError).toBe(false);
    expect((await callTool(t3Mcp, 'search', { mailbox: mailboxId, query: 'Quarterly' })).isError).toBe(false);
  });

  it('completes first-time T3 Code setup with default deny, check-in tracking, and one-time credential display', async () => {
    // Also add a read-only inbox to ensure a brand-new T3 client sees none of them by default.
    running.store.upsertMailbox(parseEncryptionKey(TEST_KEY), {
      provider: 'gmail',
      address: 'second@example.com',
      oauthClient: 'default',
      refreshToken: 'synthetic-refresh-2',
      scopes: [GMAIL_READONLY_SCOPE],
    });

    const created = (await (await api('client/create', { name: 't3-first', runtime: 'T3 Code', device: 'MacBook Pro' })).json()) as { id: string; token: string };
    expect(created.token).toMatch(/^mr_/);

    const beforeRaw = await (await api('state')).text();
    expect(beforeRaw).not.toContain(created.token);
    const before = JSON.parse(beforeRaw) as { clients: { id: string; agent: string | null; runtime: string | null; device: string | null; lastUsedAt: string | null }[] };
    expect(before.clients.find((c) => c.id === created.id)).toMatchObject({
      agent: null,
      runtime: 'T3 Code',
      device: 'MacBook Pro',
      lastUsedAt: null,
    });

    const t3Client = await connectMcp(created.token);
    const listed = await callTool(t3Client, 'list_mailboxes');
    expect(listed.isError).toBe(false);
    expect(listed.text).toContain('[]');

    const ungranted = await callTool(t3Client, 'search', { mailbox: mailboxId, query: 'Quarterly' });
    const missing = await callTool(t3Client, 'search', { mailbox: 'mbx_nonexistent', query: 'Quarterly' });
    expect(ungranted.isError).toBe(true);
    expect(ungranted.text).toBe(missing.text);

    // After first request, dashboard state shows T3 checked in and still never redisplays the token.
    const afterRaw = await (await api('state')).text();
    expect(afterRaw).not.toContain(created.token);
    const after = JSON.parse(afterRaw) as { clients: { id: string; lastUsedAt: string | null }[] };
    expect(after.clients.find((c) => c.id === created.id)?.lastUsedAt).toBeTruthy();
  });
});
