import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { MAX_ATTACHMENT_BYTES } from './core/types.js';

export type OAuthProvider = 'gmail' | 'microsoft';

export interface OAuthClientConfig {
  clientId: string;
  /** Empty for a Microsoft public (desktop) client, which authenticates with PKCE alone. */
  clientSecret: string;
  /** Which provider this client belongs to. Absent means Gmail. */
  provider?: OAuthProvider;
  /** Microsoft only: tenant id or domain, `organizations`, `consumers` or `common` (default). */
  tenant?: string;
}

export interface ServerConfig {
  host: string;
  port: number;
  allowedHosts: string[];
  allowNonLoopback: boolean;
  rateLimitPerMinute: number;
  maxRequestBytes: number;
  attachmentMaxBytes: number;
  reportSampleCap: number;
  reportTimeBudgetMs: number;
}

export interface Paths {
  home: string;
  db: string;
  config: string;
}

export const DEFAULT_OAUTH_CLIENT = 'default';
export const MICROSOFT_OAUTH_CLIENT = 'microsoft';

export class ConfigError extends Error {
  override name = 'ConfigError';
}

function intEnv(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ConfigError(`${name} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

function listEnv(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function resolvePaths(env: NodeJS.ProcessEnv = process.env): Paths {
  const home = env.MAILROOM_HOME ? resolve(env.MAILROOM_HOME) : join(homedir(), '.mailroom');
  return { home, db: join(home, 'mailroom.db'), config: join(home, 'config.json') };
}

export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return {
    host: env.MAILROOM_HOST || '127.0.0.1',
    port: intEnv(env, 'MAILROOM_PORT', 8787, 0, 65535),
    allowedHosts: listEnv(env.MAILROOM_ALLOWED_HOSTS),
    allowNonLoopback: env.MAILROOM_ALLOW_NON_LOOPBACK === '1',
    rateLimitPerMinute: intEnv(env, 'MAILROOM_RATE_LIMIT_PER_MINUTE', 120, 1, 100_000),
    maxRequestBytes: intEnv(env, 'MAILROOM_MAX_REQUEST_BYTES', 1_048_576, 1024, 16_777_216),
    attachmentMaxBytes: intEnv(env, 'MAILROOM_ATTACHMENT_MAX_BYTES', MAX_ATTACHMENT_BYTES, 1024, MAX_ATTACHMENT_BYTES),
    reportSampleCap: intEnv(env, 'MAILROOM_REPORT_SAMPLE_CAP', 5000, 10, 100_000),
    // Under the 60s default request timeout of common MCP clients.
    reportTimeBudgetMs: intEnv(env, 'MAILROOM_REPORT_TIME_BUDGET_MS', 50_000, 1000, 280_000),
  };
}

/**
 * OAuth clients come from config.json (`oauthClients`, one entry per Cloud
 * project, because each Workspace org may need its own) and/or the
 * GOOGLE_CLIENT_ID/SECRET env pair, which fills the "default" slot. Microsoft
 * clients set `provider: "microsoft"`; MICROSOFT_CLIENT_ID and optional
 * MICROSOFT_TENANT_ID fill the "microsoft" slot.
 */
export function loadOAuthClients(paths: Paths, env: NodeJS.ProcessEnv = process.env): Record<string, OAuthClientConfig> {
  const clients: Record<string, OAuthClientConfig> = {};
  let raw: string | undefined;
  try {
    raw = readFileSync(paths.config, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  if (raw !== undefined) {
    assertOutsideCwdRepo(paths.config);
    if ((statSync(paths.config).mode & 0o077) !== 0) {
      throw new ConfigError(`${paths.config} holds OAuth secrets and must not be group/world accessible (chmod 600).`);
    }
    let parsed: { oauthClients?: Record<string, Partial<OAuthClientConfig>> };
    try {
      parsed = JSON.parse(raw) as typeof parsed;
    } catch {
      throw new ConfigError(`${paths.config} is not valid JSON.`);
    }
    for (const [name, entry] of Object.entries(parsed.oauthClients ?? {})) {
      clients[name] = parseOAuthClient(name, entry);
    }
  }
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    clients[DEFAULT_OAUTH_CLIENT] = { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET };
  }
  if (env.MICROSOFT_CLIENT_ID) {
    clients[MICROSOFT_OAUTH_CLIENT] = parseOAuthClient(MICROSOFT_OAUTH_CLIENT, { provider: 'microsoft', clientId: env.MICROSOFT_CLIENT_ID, tenant: env.MICROSOFT_TENANT_ID || undefined });
  }
  return clients;
}

function parseOAuthClient(name: string, entry: Partial<OAuthClientConfig>): OAuthClientConfig {
  if (entry.provider === 'microsoft') {
    if (!entry.clientId) throw new ConfigError(`OAuth client "${name}" needs clientId.`);
    // The tenant lands in the sign-in URL path, so it must not be able to change the path.
    if (entry.tenant !== undefined && !/^[\w.-]{1,128}$/.test(entry.tenant)) throw new ConfigError(`OAuth client "${name}" has an invalid tenant.`);
    return { provider: 'microsoft', clientId: entry.clientId, clientSecret: entry.clientSecret ?? '', tenant: entry.tenant };
  }
  if (entry.provider !== undefined && entry.provider !== 'gmail') throw new ConfigError(`OAuth client "${name}" has an unknown provider.`);
  if (!entry.clientId || !entry.clientSecret) {
    throw new ConfigError(`OAuth client "${name}" needs clientId and clientSecret.`);
  }
  return { clientId: entry.clientId, clientSecret: entry.clientSecret };
}

function assertOutsideCwdRepo(path: string): void {
  // Compiled and source layouts both sit one level below the checkout root.
  const here = resolve(import.meta.dirname, '..');
  if (isAbsolute(path) && path.startsWith(here + sep)) {
    throw new ConfigError('config.json must live outside the mailroom repository.');
  }
}
