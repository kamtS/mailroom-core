import { CAPABILITIES, isCapability, type Capability } from '../core/capabilities.js';
import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createClient } from '../auth/bearer.js';
import type { OAuthClientConfig } from '../config.js';
import { clientConfigSchema, type Store } from '../store/store.js';
import type { ProviderBackends, ProviderRegistry } from '../providers/registry.js';
import { connectorFor, UnsupportedCapabilityError, type Connector, type EndpointOverrides } from '../providers/connectors.js';
import { verifyImapConnection } from '../providers/imap/client.js';
import { IMAP_READ_SCOPE, ImapConfigError, encodeImapSecret, validateImapCredentials } from '../providers/imap/config.js';
import { ProviderError } from '../core/types.js';
import { clientIp } from '../http/client-ip.js';
import { RateLimiter } from '../http/ratelimit.js';
import { beginConnection } from './oauth.js';
import { equal, ownerHash, OWNER_SESSION_MS, type OwnerSettings } from './owner.js';
import { helpPage, HELP_PAGES } from './help.js';
import { page } from './view.js';

interface Pending { expires: number; clientName: string; version: number; connector: Connector; capabilities: Capability[]; mailboxId?: string; flow: ReturnType<typeof beginConnection> }
interface Session { csrf: string; expires: number; connectionVersion: number; pending?: Pending }
export interface DashboardDeps extends EndpointOverrides {
  settings: OwnerSettings; store: Store; encryptionKey: Buffer; oauthClients: Record<string, OAuthClientConfig>;
  providers: ProviderRegistry; backends?: ProviderBackends; now?: () => number;
}
class Rejected extends Error { constructor(readonly status: number, readonly code: string) { super(code); } }
function json(res: ServerResponse, status: number, body: unknown): void { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); }
function text(body: Record<string, unknown>, key: string, max = 128): string {
  const value = body[key];
  if (typeof value !== 'string' || !value.trim() || value.length > max || [...value].some((char) => char.charCodeAt(0) < 32)) throw new Rejected(400, 'invalid_input');
  return value.trim();
}
/** Absent or null is fine; anything else must pass the same checks as `text`. */
function optionalText(body: Record<string, unknown>, key: string): string | null {
  return body[key] === undefined || body[key] === null || body[key] === '' ? null : text(body, key, 60);
}
async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new Rejected(415, 'json_required');
  if (Number(req.headers['content-length'] ?? 0) > 8192) throw new Rejected(413, 'payload_too_large');
  const chunks: Buffer[] = []; let size = 0;
  for await (const part of req) { size += (part as Buffer).length; if (size > 8192) throw new Rejected(413, 'payload_too_large'); chunks.push(part as Buffer); }
  try { const result: unknown = JSON.parse(Buffer.concat(chunks).toString()); if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error(); return result as Record<string, unknown>; }
  catch { throw new Rejected(400, 'invalid_json'); }
}

/** Separate owner credential: MCP tokens are never considered for management. */
export function createDashboard(deps: DashboardDeps): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const { settings, store } = deps; const now = deps.now ?? Date.now;
  const sessions = new Map<string, Session>();
  const loginLimit = new RateLimiter(20, now);
  const globalLoginLimit = new RateLimiter(600, now);
  const takeGlobalLogin = () => globalLoginLimit.take('all');
  const actionLimit = new RateLimiter(120, now);
  const trustedProxies = new Set(settings.trustedProxies);
  const allowedOrigins = new Set(settings.origins);
  const secure = settings.origin.startsWith('https:');
  const cookieName = secure ? '__Host-mailroom_owner' : 'mailroom_owner_local';
  const cookie = (value: string, seconds: number): string => `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${secure ? '; Secure' : ''}`;
  function audit(action: string, mailboxId: string | null = null): void {
    store.writeAudit({ clientId: 'dashboard-owner', mailboxId, tool: `owner.${action}`, messageIds: [], blockedCount: 0, outcome: 'ok' });
  }
  function mutate(action: string, operation: () => unknown, mailboxId: string | null = null): unknown {
    store.db.exec('BEGIN IMMEDIATE');
    try { const result = operation(); audit(action, mailboxId); store.db.exec('COMMIT'); return result; }
    catch (error) { store.db.exec('ROLLBACK'); throw error; }
  }
  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=()');
    const nonce = randomBytes(18).toString('base64');
    res.setHeader('content-security-policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`);
    for (const [id, session] of sessions) { if (session.expires <= now()) sessions.delete(id); else if (session.pending && session.pending.expires <= now()) delete session.pending; }
    const rawCookie = (req.headers.cookie ?? '').split(';').map((part) => part.trim()).find((part) => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1) ?? '';
    const sessionId = ownerHash(rawCookie); const session = sessions.get(sessionId);
    const path = (req.url ?? '/').split('?')[0];
    if (req.headers.origin !== undefined && !allowedOrigins.has(req.headers.origin)) throw new Rejected(403, 'origin_not_allowed');
    if (req.headers['sec-fetch-site'] === 'cross-site') throw new Rejected(403, 'origin_not_allowed');
    if ((path === '/' || path === '/owner') && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(page(Boolean(session), nonce)); return;
    }
    if (path === '/owner/help' || path?.startsWith('/owner/help/')) {
      if (!HELP_PAGES.some((item) => '/owner/help' + (item.slug ? '/' + item.slug : '') === path)) throw new Rejected(404, 'not_found');
      if (req.method !== 'GET') throw new Rejected(405, 'method_not_allowed');
      const html = session ? helpPage(path, nonce) : page(false, nonce);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); return;
    }
    if (!path?.startsWith('/owner/api/')) throw new Rejected(404, 'not_found');
    if (req.method === 'POST' && !(req.headers.origin !== undefined && allowedOrigins.has(req.headers.origin))) throw new Rejected(403, 'origin_required');
    if (path === '/owner/api/login' && req.method === 'POST') {
      const ip = clientIp(req.socket.remoteAddress, req.headers['x-forwarded-for'], trustedProxies);
      const retryAfter = ip ? loginLimit.take(ip, takeGlobalLogin) : takeGlobalLogin();
      if (retryAfter > 0) {
        res.setHeader('retry-after', String(retryAfter));
        throw new Rejected(429, 'rate_limited');
      }
      const body = await readJson(req); const token = text(body, 'token', 128);
      if (!/^mro_[A-Za-z0-9_-]{43}$/.test(token) || !equal(ownerHash(token), settings.tokenHash)) throw new Rejected(401, 'unauthorized');
      if (sessions.size >= 32) throw new Rejected(429, 'too_many_sessions');
      if (session) sessions.delete(sessionId);
      const fresh = randomBytes(32).toString('base64url');
      sessions.set(ownerHash(fresh), { csrf: randomBytes(32).toString('base64url'), expires: now() + OWNER_SESSION_MS, connectionVersion: 0 });
      res.setHeader('set-cookie', cookie(fresh, OWNER_SESSION_MS / 1000)); json(res, 200, { ok: true }); return;
    }
    if (!session) throw new Rejected(401, 'unauthorized');
    if (actionLimit.take('owner') > 0) throw new Rejected(429, 'rate_limited');
    if (path === '/owner/api/state' && req.method === 'GET') {
      const clients = store.listClients();
      json(res, 200, {
        csrf: session.csrf, expiresAt: new Date(session.expires).toISOString(), oauthClients: Object.entries(deps.oauthClients).map(([name, client]) => ({ name, provider: client.provider ?? 'gmail' })),
        mailboxes: store.listMailboxes().map((m) => ({ id: m.id, address: m.address, provider: m.provider, capabilities: m.config.capabilities, providerCapabilities: deps.providers.availableCapabilities(m), filterEnabled: m.config.filter.enabled, disabledRuleCount: m.config.filter.disabledRules.length, customRuleCount: m.config.filter.customRules.length, allowedSenderCount: m.config.filter.allowSenders.length, omitTopSenders: m.config.report?.omitTopSenders ?? false, systemLabelsOnly: m.config.report?.systemLabelsOnly ?? false, createdAt: m.createdAt })),
        clients: clients.map((c) => ({ id: c.id, name: c.name, createdAt: c.createdAt, revokedAt: c.revokedAt, lastUsedAt: c.lastUsedAt, agent: c.agent, runtime: c.runtime, device: c.device, config: c.config })),
        grants: store.listGrants().map((g) => ({ clientId: g.clientId, mailboxId: g.mailboxId, capability: g.capability })),
        activity: store.tailAudit(30).reverse().map((a) => ({ time: a.time, clientId: a.clientId, client: a.clientId === 'dashboard-owner' ? 'Dashboard owner' : clients.find((c) => c.id === a.clientId)?.name ?? 'Removed client', action: a.tool, outcome: a.outcome, mailbox: a.mailboxId ? store.getMailbox(a.mailboxId)?.address ?? 'Disconnected inbox' : 'No single inbox' })),
      }); return;
    }
    if (req.method !== 'POST') throw new Rejected(405, 'method_not_allowed');
    if (!equal(req.headers['x-mailroom-csrf'] as string ?? '', session.csrf)) throw new Rejected(403, 'csrf_required');
    const body = await readJson(req);
    if (sessions.get(sessionId) !== session || session.expires <= now()) throw new Rejected(401, 'unauthorized');
    if (path === '/owner/api/logout') { sessions.delete(sessionId); res.setHeader('set-cookie', cookie('', 0)); json(res, 200, { ok: true }); return; }
    if (path === '/owner/api/client/create') {
      const name = text(body, 'name', 80);
      if (!/^[a-zA-Z0-9][a-zA-Z0-9 ._-]*$/.test(name) || store.listClients().some((c) => c.name === name && !c.revokedAt)) throw new Rejected(400, 'invalid_or_duplicate_name');
      const identity = { agent: optionalText(body, 'agent'), runtime: optionalText(body, 'runtime'), device: optionalText(body, 'device') };
      json(res, 200, mutate('client_create', () => createClient(store, name, identity))); return;
    }
    if (path === '/owner/api/client/config') {
      const client = store.getClientById(text(body, 'clientId'));
      if (!client || client.revokedAt) throw new Rejected(400, 'client_not_found');
      const config = clientConfigSchema.safeParse(body.config);
      if (!config.success) throw new Rejected(400, 'invalid_client_config');
      mutate('client_config', () => store.updateClientConfig(client.id, config.data));
      json(res, 200, { ok: true }); return;
    }
    if (path === '/owner/api/client/revoke') {
      const client = store.getClientById(text(body, 'clientId'));
      if (!client || client.revokedAt) throw new Rejected(400, 'client_not_found');
      if (store.countActiveClients() <= 1) throw new Rejected(409, 'last_client_required');
      mutate('client_revoke', () => store.revokeClient(client.id)); json(res, 200, { ok: true }); return;
    }
    if (path === '/owner/api/grant') {
      const client = store.getClientById(text(body, 'clientId')); const mailbox = store.getMailbox(text(body, 'mailboxId'));
      if (!client || client.revokedAt || !mailbox || typeof body.enabled !== 'boolean') throw new Rejected(400, 'invalid_grant');
      const capability = body.capability === undefined ? 'read' : body.capability;
      if (typeof capability !== 'string' || !isCapability(capability)) throw new Rejected(400, 'invalid_capability');
      if (body.enabled && (!mailbox.config.capabilities.includes(capability) || !deps.providers.availableCapabilities(mailbox).includes(capability))) throw new Rejected(400, 'capability_unavailable');
      mutate(body.enabled ? 'grant_add' : 'grant_remove', () => body.enabled ? store.addGrant(client.id, mailbox.id, capability) : store.removeGrant(client.id, mailbox.id, capability), mailbox.id);
      json(res, 200, { ok: true }); return;
    }
    if (path === '/owner/api/grants/remove-all') {
      const client = store.getClientById(text(body, 'clientId')); const mailbox = store.getMailbox(text(body, 'mailboxId'));
      if (!client || client.revokedAt || !mailbox) throw new Rejected(400, 'invalid_grant');
      mutate('grants_remove_all', () => { for (const capability of CAPABILITIES) store.removeGrant(client.id, mailbox.id, capability); }, mailbox.id);
      json(res, 200, { ok: true }); return;
    }
    if (path === '/owner/api/mailbox/capabilities') {
      const mailbox = store.getMailbox(text(body, 'mailboxId'));
      if (!mailbox || !Array.isArray(body.capabilities) || !body.capabilities.every(c => typeof c === 'string' && isCapability(c)) || new Set(body.capabilities).size !== body.capabilities.length) throw new Rejected(400, 'invalid_capability');
      const capabilities = body.capabilities as Capability[];
      if (capabilities.some(c => !deps.providers.availableCapabilities(mailbox).includes(c))) throw new Rejected(400, 'capability_unavailable');
      mutate('capability_ceiling', () => {
        // Removal deletes existing grants: re-enabling availability does not restore authority.
        for (const grant of store.listGrants().filter(g => g.mailboxId === mailbox.id && !capabilities.includes(g.capability))) store.removeGrant(grant.clientId, mailbox.id, grant.capability);
        store.updateMailboxConfig(mailbox.id, { ...mailbox.config, capabilities });
      }, mailbox.id);
      json(res, 200, { ok: true }); return;
    }
    if (path === '/owner/api/mailbox/disconnect' || path === '/owner/api/mailbox/filter') {
      const mailbox = store.getMailbox(text(body, 'mailboxId')); if (!mailbox) throw new Rejected(400, 'mailbox_not_found');
      if (path.endsWith('/disconnect')) { mutate('mailbox_disconnect', () => store.removeMailbox(mailbox.id), mailbox.id); deps.providers.invalidate(mailbox.id); }
      else { if (typeof body.enabled !== 'boolean') throw new Rejected(400, 'invalid_input'); mailbox.config.filter.enabled = body.enabled; mutate('filter_change', () => store.updateMailboxConfig(mailbox.id, mailbox.config), mailbox.id); }
      json(res, 200, { ok: true }); return;
    }
    if (path === '/owner/api/connect/cancel') { delete session.pending; session.connectionVersion++; json(res, 200, { ok: true }); return; }
    if (path === '/owner/api/connect/start') {
      const clientName = text(body, 'oauthClient'); const client = Object.hasOwn(deps.oauthClients, clientName) ? deps.oauthClients[clientName] : undefined;
      if (!client) throw new Rejected(400, 'oauth_client_not_found');
      const loginHint = body.loginHint ? text(body, 'loginHint', 254) : undefined;
      const connector = connectorFor(client, deps);
      const mailbox = body.mailboxId === undefined ? undefined : store.getMailbox(text(body, 'mailboxId'));
      // Only Gmail has write consent to ask for, and only through a Google client.
      if (body.mailboxId !== undefined && (!mailbox || mailbox.provider !== 'gmail' || connector.provider !== 'gmail')) throw new Rejected(400, 'mailbox_not_found');
      let capabilities: Capability[] = body.capabilities === undefined ? ['read'] : Array.isArray(body.capabilities) && body.capabilities.length > 0 && body.capabilities.every(c => typeof c === 'string' && isCapability(c)) && new Set(body.capabilities).size === body.capabilities.length ? body.capabilities as Capability[] : [];
      if (!capabilities.length || (!mailbox && capabilities.some(c => c !== 'read'))) throw new Rejected(400, 'explicit_upgrade_required');
      if (mailbox?.provider === 'gmail' && !capabilities.includes('read')) capabilities = ['read', ...capabilities];
      let flow: ReturnType<typeof beginConnection>;
      try { flow = beginConnection(connector, mailbox?.address ?? loginHint, capabilities); } catch (error) { if (error instanceof UnsupportedCapabilityError) throw new Rejected(400, 'explicit_upgrade_required'); throw error; }
      session.pending = { expires: now() + 600_000, clientName, connector, flow, capabilities, mailboxId: mailbox?.id, version: ++session.connectionVersion }; json(res, 200, { url: flow.url }); return;
    }
    if (path === '/owner/api/connect/finish') {
      const pending = session.pending; delete session.pending;
      if (!pending || pending.expires <= now()) throw new Rejected(400, 'connection_expired');
      const callback = text(body, 'callback', 4096);
      try {
        const result = await pending.flow.finish(callback);
        const { connector } = pending;
        const address = await connector.identify(result);
        if (pending.mailboxId && store.getMailbox(pending.mailboxId)?.address !== address.toLowerCase()) {
          const connected = store.listMailboxes().some(m => m.provider === connector.provider && m.address === address.toLowerCase());
          if (!connected) await connector.revoke?.(result.refreshToken);
          throw new Rejected(400, connected ? 'connection_wrong_account_connected' : 'connection_failed_start_again');
        }
        // Logout, cancellation, a newer attempt or expiry during either upstream request must not commit.
        if (sessions.get(sessionId) !== session || session.expires <= now() || pending.expires <= now() || session.connectionVersion !== pending.version) throw new Error();
        const mailbox = mutate('mailbox_connect', () => {
          const existingOther = store.getMailbox(address.toLowerCase());
          if (existingOther && existingOther.provider !== connector.provider) throw new Rejected(400, 'provider_conflict');
          const saved = store.upsertMailbox(deps.encryptionKey, { provider: connector.provider, address, oauthClient: pending.clientName, refreshToken: result.refreshToken, scopes: result.scopes, capabilities: pending.mailboxId ? pending.capabilities : undefined });
          return saved;
        }) as ReturnType<Store['upsertMailbox']>;
        deps.providers.invalidate(mailbox.id);
        json(res, 200, { ok: true, address: mailbox.address }); return;
      } catch (error) { if (error instanceof Rejected) throw error; throw new Rejected(400, 'connection_failed_start_again'); }
    }
    if (path === '/owner/api/connect/imap') {
      const host = text(body, 'host', 253);
      const username = text(body, 'username', 320);
      const rawPassword = body.password;
      if (typeof rawPassword !== 'string' || !rawPassword || rawPassword.length > 1024) throw new Rejected(400, 'invalid_imap_config');
      const secure = body.secure === undefined ? true : typeof body.secure === 'boolean' ? body.secure : (() => { throw new Rejected(400, 'invalid_imap_config'); })();
      const port = body.port === undefined || body.port === '' ? undefined : typeof body.port === 'number' ? body.port : Number(body.port);
      const address = body.address ? text(body, 'address', 254) : undefined;
      let creds;
      try {
        creds = validateImapCredentials({ host, port, secure, username, password: rawPassword, address });
      } catch (err) {
        if (err instanceof ImapConfigError) throw new Rejected(400, 'invalid_imap_config');
        throw err;
      }
      const existingOther = store.getMailbox(creds.address);
      if (existingOther && existingOther.provider !== 'imap') throw new Rejected(400, 'provider_conflict');
      const version = ++session.connectionVersion;
      try {
        await verifyImapConnection(creds, deps.backends?.imap);
      } catch (err) {
        if (err instanceof ProviderError && err.code === 'auth_expired') throw new Rejected(400, 'imap_auth_failed');
        throw new Rejected(400, 'imap_connection_failed');
      }
      if (sessions.get(sessionId) !== session || session.expires <= now() || session.connectionVersion !== version) throw new Rejected(401, 'unauthorized');
      const mailbox = mutate('mailbox_connect', () => {
        const conflict = store.getMailbox(creds.address);
        if (conflict && conflict.provider !== 'imap') throw new Rejected(400, 'provider_conflict');
        return store.upsertMailbox(deps.encryptionKey, {
          provider: 'imap',
          address: creds.address,
          oauthClient: `imap:${creds.host}:${creds.port}`,
          refreshToken: encodeImapSecret(creds),
          scopes: [IMAP_READ_SCOPE],
        });
      }) as ReturnType<Store['upsertMailbox']>;
      deps.providers.invalidate(mailbox.id);
      json(res, 200, { ok: true, address: mailbox.address, provider: 'imap' }); return;
    }
    throw new Rejected(404, 'not_found');
  };
  return async (req, res) => { try { await handle(req, res); } catch (error) { json(res, error instanceof Rejected ? error.status : 500, { error: error instanceof Rejected ? error.code : 'request_failed' }); } };
}
