/** Disposable in-memory fixtures only. Never opens the installation's database. */
import { createClient, BearerAuthenticator } from '../auth/bearer.js';
import { loadServerConfig } from '../config.js';
import { createDashboard } from '../dashboard/server.js';
import { ownerHash } from '../dashboard/owner.js';
import { createHttpServer } from '../http/server.js';
import { ProviderRegistry } from '../providers/registry.js';
import { Store } from '../store/store.js';

const store = new Store(':memory:');
const key = Buffer.alloc(32, 7);
store.initialiseKey(key);
const mailbox = store.upsertMailbox(key, { provider: 'gmail', address: 'owner@example.com', oauthClient: 'preview', refreshToken: 'fake-only', scopes: ['https://www.googleapis.com/auth/gmail.readonly'] });
for (const name of ['owner', 'research-laptop', 'planning-desktop']) {
  const client = createClient(store, name); store.touchClient(client.id); store.addGrant(client.id, mailbox.id, 'read');
  store.writeAudit({ clientId: client.id, mailboxId: mailbox.id, tool: 'inbox_report', messageIds: [], blockedCount: 0, outcome: 'ok' });
}
const oauthClients = { preview: { clientId: 'fake-preview-client', clientSecret: 'fake-only' } };
const endpoints = { authUrl: 'http://127.0.0.1:18788/auth', tokenUrl: 'http://127.0.0.1:18788/token', revokeUrl: 'http://127.0.0.1:18788/revoke', apiBaseUrl: 'http://127.0.0.1:18788', chatApiBaseUrl: 'http://127.0.0.1:18788', calendarApiBaseUrl: 'http://127.0.0.1:18788' };
const providers = new ProviderRegistry({ store, encryptionKey: key, oauthClients, endpoints });
const config = loadServerConfig({ MAILROOM_PORT: process.argv[2] ?? '18787' });
const token = 'mro_' + 'A'.repeat(43);
let dashboard: ReturnType<typeof createDashboard>;
const server = createHttpServer({
  config,
  authenticator: new BearerAuthenticator(store),
  handleMcp: async (_req, res) => { res.writeHead(404); res.end(); },
  handleDashboard: (req, res) => dashboard(req, res),
});
server.listen(config.port, config.host, () => {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Preview requires a TCP listener.');
  const origin = 'http://127.0.0.1:' + address.port;
  dashboard = createDashboard({
    settings: { origin, origins: [origin], tokenHash: ownerHash(token) },
    store, encryptionKey: key, oauthClients, providers, endpoints,
  });
  console.log('Fake-store preview on ' + origin + '. Fixture key: ' + token);
});
process.once('SIGTERM', () => { server.close(); server.closeAllConnections(); store.close(); });
