import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { BearerAuthenticator, createClient } from '../src/auth/bearer.js';
import { Store, type MailboxRecord } from '../src/store/store.js';

const key = randomBytes(32);
let store: Store;
let mailbox: MailboxRecord;

beforeEach(() => {
  store = new Store(':memory:');
  store.initialiseKey(key);
  mailbox = store.upsertMailbox(key, { provider: 'gmail', address: 'Owner@Example.com', oauthClient: 'default', refreshToken: 'r', scopes: ['s'] });
});

describe('client tokens', () => {
  it('stores only a hash and authenticates the token', () => {
    const { id, token } = createClient(store, 'agent');
    const row = store.db.prepare('SELECT * FROM clients').get() as Record<string, string>;
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(new BearerAuthenticator(store).authenticate({ authorization: `Bearer ${token}` })).toEqual({ clientId: id, name: 'agent' });
  });

  it('rejects missing, malformed and wrong tokens', () => {
    const { id, token } = createClient(store, 'agent');
    const auth = new BearerAuthenticator(store);
    const flipped = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    for (const value of [undefined, '', 'Bearer', `Basic ${token}`, 'Bearer nope', `Bearer mr_${id}_short`, `Bearer ${flipped}`]) {
      expect(auth.authenticate({ authorization: value })).toBeNull();
    }
  });

  it('rejects a revoked token immediately', () => {
    const { id, token } = createClient(store, 'agent');
    const auth = new BearerAuthenticator(store);
    expect(store.revokeClient(id)).toBe(true);
    expect(auth.authenticate({ authorization: `Bearer ${token}` })).toBeNull();
    expect(auth.isConfigured()).toBe(false);
  });

  it('allows a name to be reused after revocation only', () => {
    const { id } = createClient(store, 'agent');
    expect(() => createClient(store, 'agent')).toThrow();
    store.revokeClient(id);
    expect(() => createClient(store, 'agent')).not.toThrow();
  });
});

describe('grants', () => {
  it('denies by default', () => {
    const { id } = createClient(store, 'agent');
    expect(store.grantedMailboxes(id, 'read')).toEqual([]);
  });

  it.each(['organize', 'draft', 'send'])('refuses to grant capability outside the default inbox ceiling %s', (capability) => {
    const { id } = createClient(store, 'agent');
    expect(() => store.addGrant(id, mailbox.id, capability)).toThrow(Error);
    expect(() => store.addGrant(id, mailbox.id, capability)).toThrow(/does not allow/);
    expect(store.listGrants()).toEqual([]);
  });

  it('refuses an unknown capability', () => {
    const { id } = createClient(store, 'agent');
    expect(() => store.addGrant(id, mailbox.id, 'admin')).toThrow(/Unknown capability/);
  });

  it('a stray write row does not confer read', () => {
    const { id } = createClient(store, 'agent');
    store.db.prepare("INSERT INTO grants VALUES (?, ?, 'send', 'now')").run(id, mailbox.id);
    expect(store.grantedMailboxes(id, 'read')).toEqual([]);
  });

  it('respects the per-mailbox capability ceiling', () => {
    const { id } = createClient(store, 'agent');
    store.updateMailboxConfig(mailbox.id, { ...mailbox.config, capabilities: [] });
    expect(() => store.addGrant(id, mailbox.id, 'read')).toThrow(/does not allow/);
  });

  it('removing a mailbox removes its grants but keeps audit history', () => {
    const { id } = createClient(store, 'agent');
    store.addGrant(id, mailbox.id, 'read');
    store.writeAudit({ clientId: id, mailboxId: mailbox.id, tool: 'search', messageIds: [], blockedCount: 0, outcome: 'ok' });
    store.removeMailbox(mailbox.id);
    expect(store.listGrants()).toEqual([]);
    expect(store.tailAudit(10)).toHaveLength(1);
  });
});

describe('mailboxes', () => {
  it('prunes write grants and ceiling on default reconnect; a later upgrade cannot revive them', () => {
    const agent = createClient(store, 'writer');
    store.updateMailboxConfig(mailbox.id, { ...mailbox.config, capabilities: ['read', 'send'] });
    store.addGrant(agent.id, mailbox.id, 'read'); store.addGrant(agent.id, mailbox.id, 'send');
    const input = { provider: 'gmail', address: mailbox.address, oauthClient: 'default', refreshToken: 'replacement', scopes: ['readonly'] };
    const reconnected = store.upsertMailbox(key, input);
    expect(reconnected.config.capabilities).toEqual(['read']);
    expect(reconnected.config.filter).toEqual(mailbox.config.filter);
    expect(store.listGrants().map(g => g.capability)).toEqual(['read']);
    store.upsertMailbox(key, { ...input, capabilities: ['read', 'send'], scopes: ['broader'] });
    expect(store.grantedMailboxes(agent.id, 'send')).toEqual([]);
  });
  it('reconnect cannot restore a deliberately disabled read ceiling', () => {
    store.updateMailboxConfig(mailbox.id, { ...mailbox.config, capabilities: [] });
    const record = store.upsertMailbox(key, { provider: 'gmail', address: mailbox.address, oauthClient: 'default', refreshToken: 'new', scopes: ['readonly'] });
    expect(record.config.capabilities).toEqual([]);
  });
  it('rolls back credentials, scopes, ceiling and grants together when pruning fails', () => {
    const agent = createClient(store, 'writer');
    store.updateMailboxConfig(mailbox.id, { ...mailbox.config, capabilities: ['read', 'send'] });
    store.addGrant(agent.id, mailbox.id, 'send');
    store.db.exec("CREATE TRIGGER fail_prune BEFORE DELETE ON grants BEGIN SELECT RAISE(ABORT, 'prune failed'); END;");
    expect(() => store.upsertMailbox(key, { provider: 'gmail', address: mailbox.address, oauthClient: 'new-client', refreshToken: 'new-token', scopes: ['compose'], capabilities: ['read', 'draft'] })).toThrow('prune failed');
    expect(store.getRefreshToken(key, mailbox.id)).toBe('r');
    expect(store.getMailbox(mailbox.id)).toMatchObject({ scopes: ['s'], oauthClient: 'default', config: { capabilities: ['read', 'send'] } });
    expect(store.listGrants().map(g => g.capability)).toEqual(['send']);
  });
  it('normalises the address and updates the token on re-consent', () => {
    expect(mailbox.address).toBe('owner@example.com');
    const again = store.upsertMailbox(key, { provider: 'gmail', address: 'owner@example.com', oauthClient: 'acme', refreshToken: 'r2', scopes: ['s'] });
    expect(again.id).toBe(mailbox.id);
    expect(again.oauthClient).toBe('acme');
    expect(store.getRefreshToken(key, mailbox.id)).toBe('r2');
  });

  it('defaults to the filter on and read capability only', () => {
    expect(mailbox.config.filter.enabled).toBe(true);
    expect(mailbox.config.capabilities).toEqual(['read']);
  });
});

describe('durable migration and replay records', () => {
  it('survives reopening and upgrades an old read-only install without expanding authority', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs'); const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
    const directory=mkdtempSync(join(tmpdir(),'mailroom-durable-')); const path=join(directory,'state.db');
    let persistent=new Store(path);
    try {
      persistent.initialiseKey(key);const m=persistent.upsertMailbox(key,{provider:'gmail',address:'migration@example.com',oauthClient:'default',refreshToken:'r',scopes:['readonly-synthetic']});const c=createClient(persistent,'migration-agent');persistent.addGrant(c.id,m.id,'read');
      persistent.db.exec('DROP TABLE write_intents; ALTER TABLE clients DROP COLUMN agent; ALTER TABLE clients DROP COLUMN runtime; ALTER TABLE clients DROP COLUMN device; UPDATE schema_version SET version = 1;');persistent.close();persistent=new Store(path);
      expect(persistent.listGrants().map(g=>g.capability)).toEqual(['read']);expect(persistent.getMailbox(m.id)!.config.capabilities).toEqual(['read']);expect(persistent.getMailbox(m.id)!.scopes).toEqual(['readonly-synthetic']);
      const entry={clientId:c.id,mailboxId:m.id,tool:'send_email',messageIds:[],blockedCount:0,outcome:'intent'};
      persistent.beginWrite(entry,'send','stable-pending-request','opaque-hash');persistent.close();persistent=new Store(path);
      expect(persistent.getWriteIntent(c.id,m.id,'send','stable-pending-request')).toEqual({payload_hash:'opaque-hash',outcome:'uncertain'});
      expect(()=>persistent.beginWrite(entry,'send','stable-pending-request','opaque-hash')).toThrow();
      persistent.finishWrite(entry,'send','stable-pending-request','ok');persistent.close();persistent=new Store(path);
      expect(persistent.getWriteIntent(c.id,m.id,'send','stable-pending-request')?.outcome).toBe('ok');
    } finally {persistent.close();rmSync(directory,{recursive:true,force:true});}
  });
});

describe('client identity', () => {
  it('stores optional agent, runtime and device, and upgrades old rows to null', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs'); const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
    const directory = mkdtempSync(join(tmpdir(), 'mailroom-identity-')); const path = join(directory, 'state.db');
    let persistent = new Store(path);
    try {
      const old = createClient(persistent, 'plain'); const full = createClient(persistent, 'laptop', { agent: 'synthetic-agent', runtime: 'T3 Code', device: 'Test laptop' });
      expect(persistent.getClientById(old.id)).toMatchObject({ agent: null, runtime: null, device: null });
      expect(persistent.getClientById(full.id)).toMatchObject({ agent: 'synthetic-agent', runtime: 'T3 Code', device: 'Test laptop' });
      persistent.db.exec('ALTER TABLE clients DROP COLUMN agent; ALTER TABLE clients DROP COLUMN runtime; ALTER TABLE clients DROP COLUMN device; UPDATE schema_version SET version = 2;');
      persistent.close(); persistent = new Store(path);
      expect(persistent.getClientById(full.id)).toMatchObject({ name: 'laptop', agent: null, runtime: null, device: null });
    } finally { persistent.close(); rmSync(directory, { recursive: true, force: true }); }
  });
});
