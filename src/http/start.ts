import { createDashboard } from '../dashboard/server.js';
import type { OwnerSettings } from '../dashboard/owner.js';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { BearerAuthenticator } from '../auth/bearer.js';
import type { Authenticator } from '../auth/types.js';
import { ConfigError, type OAuthClientConfig, type Paths, type ServerConfig } from '../config.js';
import { parseEncryptionKey } from '../crypto.js';
import { TurnQueue } from '../core/turns.js';
import { log } from '../log.js';
import { InFlightCalls, handleMcpRequest } from '../mcp/handler.js';
import type { EndpointOverrides } from '../providers/connectors.js';
import { ProviderRegistry, type ProviderRegistryDeps } from '../providers/registry.js';
import { Store } from '../store/store.js';
import { createHttpServer } from './server.js';

export interface StartOptions {
  dashboard?: OwnerSettings;
  paths: Pick<Paths, 'db'>;
  config: ServerConfig;
  encryptionKey: string | undefined;
  oauthClients: Record<string, OAuthClientConfig>;
  /** Test seams; production uses the real provider endpoints. */
  providerOverrides?: EndpointOverrides;
  backends?: ProviderRegistryDeps['backends'];
  sleep?: ProviderRegistryDeps['sleep'];
}

export interface RunningServer {
  server: Server;
  port: number;
  store: Store;
  close(): Promise<void>;
}

function isLoopback(host: string): boolean {
  return host === '127.0.0.1' || host === '::1' || host === 'localhost';
}

/** Every refusal to start lives here, before the port is opened. */
export async function startServer(options: StartOptions): Promise<RunningServer> {
  const { config } = options;
  const encryptionKey = parseEncryptionKey(options.encryptionKey);
  if (!isLoopback(config.host)) {
    if (!config.allowNonLoopback) {
      throw new ConfigError('Refusing to bind a non-loopback address: terminate TLS in a proxy and bind 127.0.0.1, or set MAILROOM_ALLOW_NON_LOOPBACK=1.');
    }
    if (config.allowedHosts.length === 0) throw new ConfigError('A non-loopback bind needs MAILROOM_ALLOWED_HOSTS.');
  }

  const store = new Store(options.paths.db);
  try {
    store.verifyKey(encryptionKey);
    const authenticator: Authenticator = new BearerAuthenticator(store);
    if (!authenticator.isConfigured()) {
      throw new ConfigError('No client credentials exist, so no one could authenticate. Run: mailroom client add <name>');
    }
    const providers = new ProviderRegistry({
      store,
      encryptionKey,
      oauthClients: options.oauthClients,
      ...options.providerOverrides,
      backends: options.backends,
      sleep: options.sleep,
    });
    const limits = { attachmentMaxBytes: config.attachmentMaxBytes, reportSampleCap: config.reportSampleCap, reportTimeBudgetMs: config.reportTimeBudgetMs };
    const reportsInFlight = new Set<string>();
    const largeAttachments = new TurnQueue(8);
    const calls = new InFlightCalls();
    const server = createHttpServer({
      config,
      authenticator,
      handleDashboard: options.dashboard ? createDashboard({ settings: options.dashboard, store, encryptionKey, oauthClients: options.oauthClients, providers, ...options.providerOverrides, backends: options.backends }) : undefined,
      handleMcp: (req, res, body, principal) => handleMcpRequest(req, res, body, { principal, store, providers, limits, reportsInFlight, largeAttachments, calls }),
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, resolve);
    });
    const port = (server.address() as AddressInfo).port;
    log.info('server.listening', { host: config.host, port });
    return {
      server,
      port,
      store,
      close: () =>
        new Promise((resolve) => {
          server.close(() => {
            void providers.close().finally(() => {
              store.close();
              resolve();
            });
          });
          server.closeAllConnections();
        }),
    };
  } catch (err) {
    store.close();
    throw err;
  }
}
