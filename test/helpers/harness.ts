import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createClient } from '../../src/auth/bearer.js';
import { loadServerConfig, type ServerConfig } from '../../src/config.js';
import { parseEncryptionKey } from '../../src/crypto.js';
import { startServer, type RunningServer } from '../../src/http/start.js';
import { GMAIL_READONLY_SCOPE } from '../../src/providers/gmail/oauth.js';
import { Store } from '../../src/store/store.js';
import { FakeGmail } from './fake-gmail.js';
import { FakeGraph } from './fake-graph.js';

/* eslint-disable @typescript-eslint/no-explicit-any -- test payloads are asserted on directly */
export const TEST_KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 37 + 11) % 256)).toString('base64');

export interface Harness {
  gmail: FakeGmail;
  graph: FakeGraph;
  running: RunningServer;
  store: Store;
  url: string;
  owner: { id: string; token: string };
  other: { id: string; token: string };
  mailboxId: string;
  microsoftMailboxId: string;
  connect(token: string): Promise<Client>;
  call(client: Client, name: string, args?: Record<string, unknown>): Promise<{ text: string; isError: boolean; data: any; meta: Record<string, unknown> }>;
  close(): Promise<void>;
}

/** Parses a wrapped tool result back into its header fields and JSON payload. */
export function unwrap(text: string): { data: any; meta: Record<string, unknown> } {
  const open = /<untrusted_email_data boundary="([0-9a-f]+)">\n/.exec(text);
  const meta: Record<string, unknown> = {};
  if (!open) return { data: undefined, meta };
  for (const line of text.slice(0, open.index).split('\n')) {
    const match = /^(\w+): (.*)$/.exec(line);
    if (match?.[1] && match[2] && match[1] !== 'SECURITY') meta[match[1]] = JSON.parse(match[2]);
  }
  const start = open.index + open[0].length;
  const end = text.indexOf(`\n</untrusted_email_data boundary="${open[1]}">`);
  return { data: JSON.parse(text.slice(start, end)), meta };
}

export async function startHarness(overrides: Partial<ServerConfig> = {}): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), 'mailroom-test-'));
  const db = join(dir, 'mailroom.db');
  const gmail = new FakeGmail();
  await gmail.start();
  const graph = new FakeGraph();
  await graph.start();

  const key = parseEncryptionKey(TEST_KEY);
  const setup = new Store(db);
  setup.initialiseKey(key);
  const mailbox = setup.upsertMailbox(key, { provider: 'gmail', address: 'owner@example.com', oauthClient: 'default', refreshToken: 'refresh-1', scopes: [GMAIL_READONLY_SCOPE] });
  const outlook = setup.upsertMailbox(key, { provider: 'microsoft', address: 'owner@contoso.com', oauthClient: 'outlook', refreshToken: 'refresh-ms', scopes: ['Mail.Read'] });
  const owner = createClient(setup, 'owner-agent');
  const other = createClient(setup, 'other-agent');
  setup.addGrant(owner.id, mailbox.id, 'read');
  setup.close();

  const running = await startServer({
    paths: { db },
    config: { ...loadServerConfig({}), port: 0, ...overrides },
    encryptionKey: TEST_KEY,
    oauthClients: { default: { clientId: 'cid', clientSecret: 'csecret' }, outlook: { provider: 'microsoft', clientId: 'ms', clientSecret: '' } },
    providerOverrides: { endpoints: gmail.endpoints, microsoftEndpoints: graph.endpoints },
    sleep: async () => undefined,
  });
  const url = `http://127.0.0.1:${running.port}`;
  const clients: Client[] = [];

  return {
    gmail,
    graph,
    running,
    store: running.store,
    url,
    owner,
    other,
    mailboxId: mailbox.id,
    microsoftMailboxId: outlook.id,
    async connect(token) {
      const transport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } });
      const client = new Client({ name: 'test', version: '1.0.0' });
      await client.connect(transport);
      clients.push(client);
      return client;
    },
    async call(client, name, args = {}) {
      const result = await client.callTool({ name, arguments: args });
      const text = (result.content as { text: string }[])[0]?.text ?? '';
      return { text, isError: result.isError === true, ...unwrap(text) };
    },
    async close() {
      await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
      await running.close();
      await gmail.stop();
      await graph.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
