import { chmodSync, closeSync, mkdirSync, openSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { assertGrantable, type Capability } from '../core/capabilities.js';
import { DEFAULT_FILTER_CONFIG, type FilterConfig } from '../core/filter.js';
import { ProviderError } from '../core/types.js';
import { decrypt, encrypt, makeKeyCanary, verifyKeyCanary } from '../crypto.js';

const SEND_WINDOW_MS = 60 * 60 * 1000;
export const clientConfigSchema = z.object({
  sendsPerHour: z.int().min(1),
  recipientDomains: z.array(z.string().trim().toLowerCase().max(253).regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/)),
  binaryAttachments: z.enum(['allow', 'deny']),
});
export type ClientConfig = z.infer<typeof clientConfigSchema>;

const MIGRATIONS = [
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE mailboxes (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    address TEXT NOT NULL,
    oauth_client TEXT NOT NULL,
    refresh_token_enc TEXT NOT NULL,
    scopes TEXT NOT NULL,
    config_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (provider, address)
  );
  CREATE TABLE clients (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    revoked_at TEXT,
    last_used_at TEXT
  );
  CREATE UNIQUE INDEX clients_active_name ON clients (name) WHERE revoked_at IS NULL;
  CREATE TABLE grants (
    client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
    mailbox_id TEXT NOT NULL REFERENCES mailboxes (id) ON DELETE CASCADE,
    capability TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (client_id, mailbox_id, capability)
  );
  CREATE TABLE audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    time TEXT NOT NULL,
    client_id TEXT NOT NULL,
    mailbox_id TEXT,
    tool TEXT NOT NULL,
    query TEXT,
    message_ids TEXT NOT NULL,
    blocked_count INTEGER NOT NULL,
    outcome TEXT NOT NULL
  );
  CREATE INDEX audit_time ON audit (time);
  `,
  `CREATE TABLE write_intents (
    client_id TEXT NOT NULL, mailbox_id TEXT NOT NULL, capability TEXT NOT NULL,
    request_id TEXT NOT NULL, payload_hash TEXT NOT NULL, outcome TEXT NOT NULL,
    PRIMARY KEY (client_id, mailbox_id, capability, request_id)
  );`,
  // Optional owner-declared identity. Never inferred from the client name.
  `ALTER TABLE clients ADD COLUMN agent TEXT;
  ALTER TABLE clients ADD COLUMN runtime TEXT;
  ALTER TABLE clients ADD COLUMN device TEXT;`,
  `ALTER TABLE clients ADD COLUMN config_json TEXT NOT NULL
    DEFAULT '{"sendsPerHour":60,"recipientDomains":[],"binaryAttachments":"deny"}';
  UPDATE clients SET config_json = json_set(config_json, '$.binaryAttachments', 'allow');
  CREATE INDEX audit_send_intents ON audit (client_id, time)
    WHERE tool = 'send_email' AND outcome = 'intent';`,
];

export interface ReportConfig {
  /** Leave the named sender list out of inbox_report. */
  omitTopSenders: boolean;
  /** Leave the owner's own label names out of inbox_report. */
  systemLabelsOnly: boolean;
}

/** Per-mailbox settings. New write features extend this JSON, not the schema. */
export interface MailboxConfig {
  /** Upper bound on what may be granted for this mailbox. */
  capabilities: Capability[];
  /** Changes on explicit reconnect so running provider caches cannot reuse old consent. */
  credentialVersion?: string;
  filter: FilterConfig;
  /** Optional: rows written before this existed have none. */
  report?: ReportConfig;
}

export interface MailboxRecord {
  id: string;
  provider: string;
  address: string;
  oauthClient: string;
  scopes: string[];
  config: MailboxConfig;
  createdAt: string;
}

export interface ClientRecord {
  id: string;
  name: string;
  tokenHash: string;
  createdAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  /** Owner-declared identity; null for connections created without one. */
  agent: string | null;
  runtime: string | null;
  device: string | null;
  config: ClientConfig;
}

export interface ClientIdentity {
  agent?: string | null;
  runtime?: string | null;
  device?: string | null;
}

export interface GrantRecord {
  clientId: string;
  clientName: string;
  mailboxId: string;
  address: string;
  capability: Capability;
}

export interface AuditEntry {
  clientId: string;
  mailboxId: string | null;
  tool: string;
  query?: string | null;
  messageIds: string[];
  blockedCount: number;
  outcome: string;
}

export interface AuditRecord extends AuditEntry {
  id: number;
  time: string;
}

export function defaultMailboxConfig(): MailboxConfig {
  return { capabilities: ['read'], filter: structuredClone(DEFAULT_FILTER_CONFIG) };
}

type Row = Record<string, unknown>;

export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      // Set before SQLite opens it: the -wal and -shm files copy this file's mode.
      closeSync(openSync(path, 'a', 0o600));
      chmodSync(path, 0o600);
    }
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
      const row = this.db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined;
      let version = row?.version ?? 0;
      if (!row) this.db.exec('INSERT INTO schema_version (version) VALUES (0)');
      for (; version < MIGRATIONS.length; version++) {
        this.db.exec(MIGRATIONS[version] as string);
        this.db.prepare('UPDATE schema_version SET version = ?').run(version + 1);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }

  // ---- encryption key binding ----

  isInitialised(): boolean {
    return this.db.prepare("SELECT 1 FROM meta WHERE key = 'key_canary'").get() !== undefined;
  }

  initialiseKey(key: Buffer): void {
    this.db.prepare("INSERT INTO meta (key, value) VALUES ('key_canary', ?)").run(makeKeyCanary(key));
  }

  /** Throws KeyError unless `key` matches the key the database was initialised with. */
  verifyKey(key: Buffer): void {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'key_canary'").get() as { value: string } | undefined;
    if (!row) throw new Error('Database is not initialised. Run: mailroom init');
    verifyKeyCanary(key, row.value);
  }

  // ---- mailboxes ----

  private mailboxFrom(row: Row): MailboxRecord {
    return {
      id: row.id as string,
      provider: row.provider as string,
      address: row.address as string,
      oauthClient: row.oauth_client as string,
      scopes: (row.scopes as string).split(' '),
      config: JSON.parse(row.config_json as string) as MailboxConfig,
      createdAt: row.created_at as string,
    };
  }

  /** Adds a mailbox, or replaces the token of an existing one (re-consent). */
  upsertMailbox(
    key: Buffer,
    input: { provider: string; address: string; oauthClient: string; refreshToken: string; scopes: string[]; capabilities?: readonly Capability[] },
  ): MailboxRecord {
    this.db.exec('SAVEPOINT replace_mailbox');
    try {
      const address = input.address.toLowerCase();
      // Grants, rules and audit rows reach a mailbox by address, so one address means one mailbox.
      const elsewhere = this.db.prepare('SELECT id FROM mailboxes WHERE provider <> ? AND address = ?').get(input.provider, address);
      if (elsewhere) throw new Error('That address is already connected through another provider. Remove it first.');
      const existing = this.db.prepare('SELECT * FROM mailboxes WHERE provider = ? AND address = ?').get(input.provider, address) as Row | undefined;
      const capabilities: Capability[] = [...(input.capabilities ?? (existing ? this.mailboxFrom(existing).config.capabilities.filter(c => c === 'read') : ['read']))];
      capabilities.forEach(assertGrantable);
      const id = (existing?.id as string | undefined) ?? `mbx_${randomBytes(8).toString('hex')}`;
      const token = encrypt(key, input.refreshToken, `mailbox:${id}`);
      if (existing) {
        this.db
          .prepare('UPDATE mailboxes SET refresh_token_enc = ?, scopes = ?, oauth_client = ?, config_json = ? WHERE id = ?')
          .run(token, input.scopes.join(' '), input.oauthClient, JSON.stringify({ ...this.mailboxFrom(existing).config, capabilities, credentialVersion: randomBytes(8).toString('hex') }), id);
        // A reconnect must not leave dormant write grants that a later upgrade
        // silently reactivates. Consent, ceiling and pruning commit together.
        for (const grant of this.listGrants().filter(g => g.mailboxId === id && !capabilities.includes(g.capability))) {
          this.removeGrant(grant.clientId, id, grant.capability);
        }
      } else {
        this.db
          .prepare('INSERT INTO mailboxes (id, provider, address, oauth_client, refresh_token_enc, scopes, config_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(id, input.provider, address, input.oauthClient, token, input.scopes.join(' '), JSON.stringify({ ...defaultMailboxConfig(), capabilities }), new Date().toISOString());
      }
      const record = this.getMailbox(id) as MailboxRecord;
      this.db.exec('RELEASE replace_mailbox');
      return record;
    } catch (error) {
      this.db.exec('ROLLBACK TO replace_mailbox');
      this.db.exec('RELEASE replace_mailbox');
      throw error;
    }
  }

  getMailbox(idOrAddress: string): MailboxRecord | null {
    const row = this.db.prepare('SELECT * FROM mailboxes WHERE id = ? OR address = ?').get(idOrAddress, idOrAddress.toLowerCase()) as Row | undefined;
    return row ? this.mailboxFrom(row) : null;
  }

  listMailboxes(): MailboxRecord[] {
    return (this.db.prepare('SELECT * FROM mailboxes ORDER BY created_at').all() as Row[]).map((row) => this.mailboxFrom(row));
  }

  removeMailbox(id: string): boolean {
    return this.db.prepare('DELETE FROM mailboxes WHERE id = ?').run(id).changes > 0;
  }

  updateMailboxConfig(id: string, config: MailboxConfig): void {
    this.db.prepare('UPDATE mailboxes SET config_json = ? WHERE id = ?').run(JSON.stringify(config), id);
  }

  getRefreshToken(key: Buffer, mailboxId: string): string {
    const row = this.db.prepare('SELECT refresh_token_enc FROM mailboxes WHERE id = ?').get(mailboxId) as { refresh_token_enc: string } | undefined;
    if (!row) throw new Error('Mailbox does not exist.');
    return decrypt(key, row.refresh_token_enc, `mailbox:${mailboxId}`);
  }

  setRefreshToken(key: Buffer, mailboxId: string, refreshToken: string): void {
    this.db.prepare('UPDATE mailboxes SET refresh_token_enc = ? WHERE id = ?').run(encrypt(key, refreshToken, `mailbox:${mailboxId}`), mailboxId);
  }

  // ---- clients ----

  private clientFrom(row: Row): ClientRecord {
    return {
      id: row.id as string,
      name: row.name as string,
      tokenHash: row.token_hash as string,
      createdAt: row.created_at as string,
      revokedAt: row.revoked_at as string | null,
      lastUsedAt: row.last_used_at as string | null,
      agent: (row.agent as string | null) ?? null,
      runtime: (row.runtime as string | null) ?? null,
      device: (row.device as string | null) ?? null,
      config: clientConfigSchema.parse(JSON.parse(row.config_json as string)),
    };
  }

  insertClient(id: string, name: string, tokenHash: string, identity: ClientIdentity = {}): void {
    this.db.prepare('INSERT INTO clients (id, name, token_hash, created_at, agent, runtime, device) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, name, tokenHash, new Date().toISOString(), identity.agent ?? null, identity.runtime ?? null, identity.device ?? null);
  }

  getClientById(id: string): ClientRecord | null {
    const row = this.db.prepare('SELECT * FROM clients WHERE id = ?').get(id) as Row | undefined;
    return row ? this.clientFrom(row) : null;
  }

  getClient(idOrName: string): ClientRecord | null {
    const row = this.db.prepare('SELECT * FROM clients WHERE id = ? OR (name = ? AND revoked_at IS NULL)').get(idOrName, idOrName) as Row | undefined;
    return row ? this.clientFrom(row) : null;
  }

  listClients(): ClientRecord[] {
    return (this.db.prepare('SELECT * FROM clients ORDER BY created_at').all() as Row[]).map((row) => this.clientFrom(row));
  }

  countActiveClients(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM clients WHERE revoked_at IS NULL').get() as { n: number }).n;
  }

  updateClientConfig(id: string, config: ClientConfig): void {
    this.db.prepare('UPDATE clients SET config_json = ? WHERE id = ?').run(JSON.stringify(clientConfigSchema.parse(config)), id);
  }

  revokeClient(id: string): boolean {
    return this.db.prepare('UPDATE clients SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(new Date().toISOString(), id).changes > 0;
  }

  touchClient(id: string): void {
    this.db.prepare('UPDATE clients SET last_used_at = ? WHERE id = ?').run(new Date().toISOString(), id);
  }

  // ---- grants ----

  addGrant(clientId: string, mailboxId: string, capability: string): void {
    assertGrantable(capability);
    const client = this.getClientById(clientId);
    if (!client || client.revokedAt) throw new Error('Client does not exist or was revoked.');
    const mailbox = this.getMailbox(mailboxId);
    if (!mailbox) throw new Error('Mailbox does not exist.');
    if (!mailbox.config.capabilities.includes(capability)) {
      throw new Error(`Mailbox ${mailbox.address} does not allow capability "${capability}".`);
    }
    this.db
      .prepare('INSERT OR IGNORE INTO grants (client_id, mailbox_id, capability, created_at) VALUES (?, ?, ?, ?)')
      .run(clientId, mailboxId, capability, new Date().toISOString());
  }

  removeGrant(clientId: string, mailboxId: string, capability: string): boolean {
    assertGrantable(capability);
    return this.db.prepare('DELETE FROM grants WHERE client_id = ? AND mailbox_id = ? AND capability = ?').run(clientId, mailboxId, capability).changes > 0;
  }

  listGrants(): GrantRecord[] {
    const rows = this.db
      .prepare(
        `SELECT g.client_id, c.name, g.mailbox_id, m.address, g.capability
         FROM grants g JOIN clients c ON c.id = g.client_id JOIN mailboxes m ON m.id = g.mailbox_id
         WHERE c.revoked_at IS NULL ORDER BY c.name, m.address, g.capability`,
      )
      .all() as Row[];
    return rows.map((row) => ({
      clientId: row.client_id as string,
      clientName: row.name as string,
      mailboxId: row.mailbox_id as string,
      address: row.address as string,
      capability: row.capability as Capability,
    }));
  }

  /** The single authorisation query: mailboxes where this client holds `capability`. */
  grantedMailboxes(clientId: string, capability: Capability): MailboxRecord[] {
    const rows = this.db
      .prepare(
        `SELECT m.* FROM mailboxes m JOIN grants g ON g.mailbox_id = m.id
         WHERE g.client_id = ? AND g.capability = ? ORDER BY m.created_at`,
      )
      .all(clientId, capability) as Row[];
    const client = this.getClientById(clientId);
    if (!client || client.revokedAt) return [];
    return rows.map((row) => this.mailboxFrom(row)).filter((mailbox) => mailbox.config.capabilities.includes(capability));
  }

  setMailboxScopes(id: string, scopes: string[]): void {
    this.db.prepare('UPDATE mailboxes SET scopes = ? WHERE id = ?').run(scopes.join(' '), id);
  }

  getWriteIntent(clientId: string, mailboxId: string, capability: Capability, requestId: string): { payload_hash: string; outcome: string } | undefined {
    return this.db.prepare('SELECT payload_hash, outcome FROM write_intents WHERE client_id = ? AND mailbox_id = ? AND capability = ? AND request_id = ?').get(clientId, mailboxId, capability, requestId) as { payload_hash: string; outcome: string } | undefined;
  }

  beginWrite(entry: AuditEntry, capability: Capability, requestId: string, hash: string, recipients?: readonly string[]): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const now = Date.now();
      if (capability === 'send') {
        if (!recipients?.length) throw new Error('Send intent requires recipients.');
        this.checkSendPolicy(entry.clientId, recipients, now);
      }
      this.db.prepare('INSERT INTO write_intents VALUES (?, ?, ?, ?, ?, ?)').run(entry.clientId, entry.mailboxId, capability, requestId, hash, 'uncertain');
      this.writeAudit({ ...entry, outcome: 'intent' }, new Date(now));
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  private checkSendPolicy(clientId: string, recipients: readonly string[], now: number): void {
    const client = this.getClientById(clientId);
    if (!client || client.revokedAt) throw new ProviderError('not_found', 'Mailbox not found or not granted to this client.');
    const { recipientDomains, sendsPerHour } = client.config;
    if (recipientDomains.length && recipients.some(address => !recipientDomains.includes(address.slice(address.lastIndexOf('@') + 1).toLowerCase()))) {
      throw new ProviderError('recipient_not_allowed', 'Every recipient must belong to a domain allowed for this client.');
    }
    // Intent rows are recorded once, immediately before an attempt, across all mailboxes.
    // The Nth most recent attempt must expire before another send fits under a cap of N.
    const oldestAtCap = this.db.prepare(`
      SELECT time FROM audit
      WHERE tool = 'send_email' AND outcome = 'intent' AND client_id = ? AND time > ?
      ORDER BY time DESC LIMIT 1 OFFSET ?
    `).get(clientId, new Date(now - SEND_WINDOW_MS).toISOString(), sendsPerHour - 1) as { time: string } | undefined;
    if (oldestAtCap) {
      const retryAfter = Math.ceil((Date.parse(oldestAtCap.time) + SEND_WINDOW_MS - now) / 1000);
      throw new ProviderError('rate_limited', 'Hourly send limit reached. Retry after the indicated delay.', 429, retryAfter);
    }
  }

  finishWrite(entry: AuditEntry, capability: Capability, requestId: string, outcome: string): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.writeAudit({ ...entry, outcome });
      this.db.prepare('UPDATE write_intents SET outcome = ? WHERE client_id = ? AND mailbox_id = ? AND capability = ? AND request_id = ?').run(outcome, entry.clientId, entry.mailboxId, capability, requestId);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  // ---- audit ----

  writeAudit(entry: AuditEntry, time = new Date()): void {
    this.db
      .prepare('INSERT INTO audit (time, client_id, mailbox_id, tool, query, message_ids, blocked_count, outcome) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(time.toISOString(), entry.clientId, entry.mailboxId, entry.tool, entry.query ?? null, JSON.stringify(entry.messageIds), entry.blockedCount, entry.outcome);
  }

  tailAudit(limit: number, afterId = 0): AuditRecord[] {
    const rows = this.db.prepare('SELECT * FROM audit WHERE id > ? ORDER BY id DESC LIMIT ?').all(afterId, limit) as Row[];
    return rows.reverse().map((row) => ({
      id: row.id as number,
      time: row.time as string,
      clientId: row.client_id as string,
      mailboxId: row.mailbox_id as string | null,
      tool: row.tool as string,
      query: row.query as string | null,
      messageIds: JSON.parse(row.message_ids as string) as string[],
      blockedCount: row.blocked_count as number,
      outcome: row.outcome as string,
    }));
  }
}
