import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CAPABILITIES, type Capability } from '../src/core/capabilities.js';
import { ProviderRegistry } from '../src/providers/registry.js';
import { parseEncryptionKey } from '../src/crypto.js';
import { scopesForCapabilities, GMAIL_COMPOSE_SCOPE, GMAIL_READONLY_SCOPE, GMAIL_MODIFY_SCOPE, validateScopes } from '../src/providers/gmail/scopes.js';
import { GmailProvider } from '../src/providers/gmail/provider.js';
import { GmailClient, RefreshingTokenSource } from '../src/providers/gmail/client.js';
import { buildAuthUrl, exchangeCode } from '../src/providers/gmail/oauth.js';
import { TEST_KEY, startHarness, type Harness } from './helpers/harness.js';
let h: Harness;
const email = { to: ['alice@example.com'], subject: 'Café progress', body: 'Hello\nWorld' };
const request_id = 'stable_request_0001';
const args = () => ({ mailbox: h.mailboxId, request_id, ...email });
const writes = () => h.gmail.state.requests.filter(r => r.method === 'POST');
function enable(grants: Capability[] = ['draft', 'organize', 'send'], scopes: string[] = scopesForCapabilities(CAPABILITIES)): void {
  const record = h.store.getMailbox(h.mailboxId)!;
  h.store.updateMailboxConfig(record.id, { ...record.config, capabilities: [...CAPABILITIES] });
  h.store.setMailboxScopes(record.id, scopes); h.gmail.state.tokenScope = scopes.join(' ');
  for (const capability of grants) h.store.addGrant(h.owner.id, record.id, capability);
}
beforeEach(async () => {
  h = await startHarness();
  h.gmail.state.messages = [ { id: 'visible', subject: 'Hello', text: 'Project progress' }, { id: 'withheld', subject: 'Reset your password', text: 'Your password reset code is 123456' } ];
});
afterEach(async () => { vi.restoreAllMocks(); await h.close(); });

describe('independent write authority', () => {
  it('broad upstream consent and inbox availability never lets read-only or ungranted clients write', async () => {
    enable([]); const owner = await h.connect(h.owner.token), other = await h.connect(h.other.token);
    for (const client of [owner, other]) for (const name of ['create_draft', 'send_email']) expect((await h.call(client, name, args())).isError).toBe(true);
    for (const client of [owner, other]) expect((await h.call(client, 'organize_message', { mailbox: h.mailboxId, request_id, message_id: 'visible', archive: true })).isError).toBe(true);
    expect(writes()).toHaveLength(0); expect(h.gmail.state.tokenRequests).toHaveLength(0);
    const listed = JSON.parse((await h.call(owner, 'list_mailboxes')).text); expect(listed.mailboxes[0].capabilities).toEqual(['read']);
    expect(JSON.parse((await h.call(other, 'list_mailboxes')).text)).toEqual({ mailboxes: [] });
  });
  it.each(['draft', 'organize'] as const)('%s cannot send, even with compose/modify consent', async capability => {
    enable([capability]); const client = await h.connect(h.owner.token);
    expect((await h.call(client, 'send_email', args())).isError).toBe(true); expect(writes()).toHaveLength(0);
    if (capability === 'draft') expect((await h.call(client, 'organize_message', { mailbox: h.mailboxId, request_id, message_id: 'visible', archive: true })).isError).toBe(true);
    else expect((await h.call(client, 'create_draft', args())).isError).toBe(true);
    expect(writes()).toHaveLength(0);
  });
  it('advertises only exactly granted write capabilities; read-only/no-grant discovery exposes none', async () => {
    enable([]);const owner=await h.connect(h.owner.token),other=await h.connect(h.other.token);
    const names=async (client: typeof owner)=>(await client.listTools()).tools.map(t=>t.name).filter(n=>['create_draft','send_email','organize_message'].includes(n));
    expect(await names(owner)).toEqual([]);expect(await names(other)).toEqual([]);
    h.store.addGrant(h.owner.id,h.mailboxId,'draft');expect(await names(owner)).toEqual(['create_draft']);
    h.store.addGrant(h.owner.id,h.mailboxId,'send');expect((await names(owner)).sort()).toEqual(['create_draft','send_email']);
    const mailbox=h.store.getMailbox(h.mailboxId)!;h.store.updateMailboxConfig(mailbox.id,{...mailbox.config,capabilities:['read','draft']});expect(await names(owner)).toEqual(['create_draft']);
    h.store.setMailboxScopes(mailbox.id,[GMAIL_READONLY_SCOPE]);expect(await names(owner)).toEqual([]);
    // Direct calls still hit denial gates and audit rather than gaining authority through discovery.
    expect((await h.call(other,'send_email',args())).isError).toBe(true);expect(writes()).toHaveLength(0);
  });
  it('annotates every write truthfully without treating provider consent as a grant', async () => {
    enable();const client=await h.connect(h.owner.token);const tools=(await client.listTools()).tools;
    for(const name of ['create_draft','send_email','organize_message']) {
      const tool=tools.find(t=>t.name===name)!;expect(tool.annotations).toMatchObject({readOnlyHint:false,destructiveHint:true,idempotentHint:name==='organize_message',openWorldHint:true});
    }
  });
  it('uses the same missing/ungranted inbox error across agents and inboxes', async () => {
    enable(); const client = await h.connect(h.other.token);
    const denied = await h.call(client, 'send_email', args());
    expect((await h.call(client, 'send_email', { ...args(), mailbox: 'missing' })).text).toBe(denied.text);
    const other = h.store.upsertMailbox(parseEncryptionKey(TEST_KEY), { provider: 'gmail', address: 'other@example.com', oauthClient: 'default', refreshToken: 'other', scopes: scopesForCapabilities(CAPABILITIES) });
    expect((await h.call(await h.connect(h.owner.token), 'send_email', { ...args(), mailbox: other.id })).text).toBe(denied.text); expect(writes()).toHaveLength(0);
  });
  it('checks a lowered ceiling despite a stale persisted grant', async () => {
    enable(); const m = h.store.getMailbox(h.mailboxId)!; h.store.updateMailboxConfig(m.id, { ...m.config, capabilities: ['read'] });
    expect((await h.call(await h.connect(h.owner.token), 'send_email', args())).isError).toBe(true); expect(writes()).toHaveLength(0);
  });
  it('does not turn a write-only receipt into read permission or disclose provider ids', async () => {
    enable(['draft']); h.store.removeGrant(h.owner.id, h.mailboxId, 'read'); const client = await h.connect(h.owner.token);
    const draft = await h.call(client, 'create_draft', args()); expect(draft.isError).toBe(false); expect(JSON.parse(draft.text)).toEqual({ operation_id: request_id, status: 'ok' });
    expect(draft.text).not.toMatch(/REMOTE|alice|Café|Hello/); expect((await h.call(client, 'get_message', { mailbox: h.mailboxId, message_id: 'visible' })).isError).toBe(true);
    expect(writes().map(r => r.path)).toEqual(['drafts']);
  });
});

describe('durable intent, replay and uncertain completion', () => {
  it('audits before the provider call and records success after it', async () => {
    enable(['send']); const audit = vi.spyOn(h.store, 'beginWrite'); const client = await h.connect(h.owner.token);
    expect((await h.call(client, 'send_email', args())).isError).toBe(false); expect(audit).toHaveBeenCalledOnce();
    expect(h.store.tailAudit(10).filter(a => a.tool === 'send_email').map(a => a.outcome)).toEqual(['intent', 'ok']);
    const raw = (h.gmail.state.writes[0]!.body as { raw: string }).raw; const mime = Buffer.from(raw, 'base64url').toString();
    expect(mime).toContain('Content-Type: text/plain; charset=UTF-8'); expect(mime).toContain('Subject: =?UTF-8?B?'); expect(mime).not.toContain('\nBcc: attacker');
  });
  it('audit failure makes zero provider write calls and no durable intent', async () => {
    enable(); h.store.db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END;");
    const result = await h.call(await h.connect(h.owner.token), 'send_email', args()); expect(result.isError).toBe(true); expect(writes()).toHaveLength(0);
    expect(h.store.getWriteIntent(h.owner.id, h.mailboxId, 'send', request_id)).toBeUndefined();
  });
  it('deduplicates concurrent identical requests and rejects changed-payload reuse', async () => {
    enable(); const a = await h.connect(h.owner.token), b = await h.connect(h.owner.token);
    const responses = await Promise.all([h.call(a, 'send_email', args()), h.call(b, 'send_email', args())]); expect(writes()).toHaveLength(1);
    const loser = responses.map(r => JSON.parse(r.text)).find(r => r.replayed);
    expect(loser).toBeDefined();
    expect(loser.status).toMatch(/^(ok|uncertain)$/);
    if (loser.status === 'uncertain') expect(loser.note).toContain('Do not resend');
    expect(responses.every(r => !r.text.includes('No write was attempted'))).toBe(true);
    const replay = await h.call(a, 'send_email', args()); expect(JSON.parse(replay.text)).toMatchObject({ status: 'ok', replayed: true });
    expect((await h.call(a, 'send_email', { ...args(), subject: 'different' })).isError).toBe(true); expect(writes()).toHaveLength(1);
  });
  it.each([0, 401, 429, 500])('never automatically retries write HTTP %s; replay remains uncertain', async status => {
    enable(); const client = await h.connect(h.owner.token); h.gmail.state.failures.push({ status });
    const failed = await h.call(client, 'send_email', args()); expect(JSON.parse(failed.text).status).toBe('uncertain'); expect(writes()).toHaveLength(1);
    const replay = await h.call(client, 'send_email', args()); expect(JSON.parse(replay.text)).toMatchObject({ status: 'uncertain', replayed: true }); expect(writes()).toHaveLength(1);
  });
  it('outcome audit failure reports uncertainty and leaves replay protection intact', async () => {
    enable(); h.store.db.exec("CREATE TRIGGER fail_outcome BEFORE INSERT ON audit WHEN NEW.outcome != 'intent' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END;");
    const client = await h.connect(h.owner.token); expect(JSON.parse((await h.call(client, 'send_email', args())).text).status).toBe('uncertain');
    expect(h.store.getWriteIntent(h.owner.id, h.mailboxId, 'send', request_id)?.outcome).toBe('uncertain');
    await h.call(client, 'send_email', args()); expect(writes()).toHaveLength(1);
  });
});

describe('send policy', () => {
  it('enforces the hourly limit across mailboxes and clients independently, including uncertain attempts and replays', async () => {
    enable(['send']);
    const ownerConfig = h.store.getClientById(h.owner.id)!.config;
    h.store.updateClientConfig(h.owner.id, { ...ownerConfig, sendsPerHour: 2 });
    const second = h.store.upsertMailbox(parseEncryptionKey(TEST_KEY), {
      provider: 'gmail', address: 'second@example.com', oauthClient: 'default', refreshToken: 'other',
      scopes: scopesForCapabilities(CAPABILITIES), capabilities: ['read', 'send'],
    });
    h.store.addGrant(h.owner.id, second.id, 'send');
    h.store.addGrant(h.other.id, h.mailboxId, 'send');
    const client = await h.connect(h.owner.token);
    const parallel = await h.connect(h.owner.token);
    const other = await h.connect(h.other.token);
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    h.gmail.state.failures.push({ status: 500 });
    const first = await h.call(client, 'send_email', args());
    expect(JSON.parse(first.text)).toMatchObject({ status: 'uncertain' });
    const secondArgs = { ...args(), mailbox: second.id };
    const thirdArgs = { ...args(), request_id: 'stable_request_0003' };
    const remaining = await Promise.all([
      h.call(client, 'send_email', secondArgs),
      h.call(parallel, 'send_email', thirdArgs),
    ]);
    expect(remaining.map(r => JSON.parse(r.text).status).sort()).toEqual(['ok', 'rate_limited']);
    const blockedArgs = remaining[0]!.isError ? secondArgs : thirdArgs;
    expect(JSON.parse(remaining.find(r => r.isError)!.text)).toMatchObject({ status: 'rate_limited', retry_after_seconds: 3600 });
    expect(h.store.tailAudit(10)).toEqual(expect.arrayContaining([expect.objectContaining({ tool: 'send_email', outcome: 'rate_limited', blockedCount: 1 })]));
    expect(JSON.parse((await h.call(client, 'send_email', args())).text)).toMatchObject({ status: 'uncertain', replayed: true });
    expect(writes()).toHaveLength(2);
    expect((await h.call(other, 'send_email', args())).isError).toBe(false);
    clock.mockReturnValue(start + 3_599_999);
    expect(JSON.parse((await h.call(client, 'send_email', blockedArgs)).text)).toMatchObject({ status: 'rate_limited', retry_after_seconds: 1 });
    clock.mockReturnValue(start + 3_600_000);
    expect((await h.call(client, 'send_email', blockedArgs)).isError).toBe(false);
    expect(writes()).toHaveLength(4);
  });

  it('applies an opt-in exact domain allowlist to all to, cc and bcc recipients', async () => {
    enable(['send']);
    const client = await h.connect(h.owner.token);
    const outside = { ...args(), to: ['person@other.test'] };
    expect((await h.call(client, 'send_email', outside)).isError).toBe(false);
    h.store.updateClientConfig(h.owner.id, { ...h.store.getClientById(h.owner.id)!.config, sendsPerHour: 2, recipientDomains: ['example.com'] });
    const next = { ...args(), request_id: 'stable_request_0002' };
    for (const field of ['to', 'cc', 'bcc']) {
      const response = await h.call(client, 'send_email', { ...next, [field]: ['person@sub.example.com'] });
      expect(response.isError).toBe(true);
      expect(JSON.parse(response.text)).toMatchObject({ status: 'recipient_not_allowed' });
      expect(h.store.tailAudit(1)[0]).toMatchObject({ outcome: 'recipient_not_allowed', blockedCount: 1 });
    }
    expect(writes()).toHaveLength(1);
    expect((await h.call(client, 'send_email', { ...next, cc: ['cc@EXAMPLE.com'], bcc: ['bcc@example.com'] })).isError).toBe(false);
    expect(writes()).toHaveLength(2);
  });
});

describe('send policy replays', () => {
  it('replays a stored receipt without using quota or being blocked by a later policy', async () => {
    enable(['send']);
    const setPolicy = (change: object) => h.store.updateClientConfig(h.owner.id, { ...h.store.getClientById(h.owner.id)!.config, ...change });
    const intents = () => h.store.tailAudit(100).filter(a => a.tool === 'send_email' && a.outcome === 'intent').length;
    setPolicy({ sendsPerHour: 2 });
    const client = await h.connect(h.owner.token);
    expect((await h.call(client, 'send_email', args())).isError).toBe(false);
    for (let replay = 0; replay < 3; replay++) expect(JSON.parse((await h.call(client, 'send_email', args())).text)).toMatchObject({ status: 'ok', replayed: true });
    expect(intents()).toBe(1);
    expect((await h.call(client, 'send_email', { ...args(), request_id: 'stable_request_0002' })).isError).toBe(false);
    setPolicy({ sendsPerHour: 1, recipientDomains: ['elsewhere.example'] });
    expect(JSON.parse((await h.call(client, 'send_email', args())).text)).toMatchObject({ status: 'ok', replayed: true });
    expect(JSON.parse((await h.call(client, 'send_email', { ...args(), request_id: 'stable_request_0003' })).text)).toMatchObject({ status: 'recipient_not_allowed' });
    expect(intents()).toBe(2); expect(writes()).toHaveLength(2);
  });

  it('never reports a racing duplicate as rate limited when its twin used the last slot', async () => {
    enable(['send']);
    h.store.updateClientConfig(h.owner.id, { ...h.store.getClientById(h.owner.id)!.config, sendsPerHour: 1 });
    const clients = await Promise.all([h.connect(h.owner.token), h.connect(h.owner.token)]);
    const statuses = (await Promise.all(clients.map(client => h.call(client, 'send_email', args())))).map(r => JSON.parse(r.text).status);
    expect(statuses).toContain('ok'); expect(statuses).not.toContain('rate_limited');
    expect(writes()).toHaveLength(1);
  });
});

describe('targets, races and bounded input', () => {
  it('cancels both targeted-message and label preparation before contacting Gmail', async () => {
    const provider = new GmailProvider(new GmailClient({ baseUrl: h.gmail.endpoints.apiBaseUrl, tokens: { getAccessToken: async () => 'unused', invalidate: () => undefined } }));
    const controller = new AbortController(); controller.abort();
    await expect(provider.getMessage('visible', controller.signal)).rejects.toThrow(/cancelled/);
    await expect(provider.writes.organizeMessage({ messageId: 'visible', addLabels: [], removeLabels: [], archive: true }, () => { throw new Error('effect must not begin'); }, controller.signal)).rejects.toThrow(/cancelled/);
    expect(h.gmail.state.requests).toHaveLength(0); expect(h.gmail.state.tokenRequests).toHaveLength(0);
  });
  it('organises visible targets without content and treats missing/withheld identically', async () => {
    enable(['organize']); const client = await h.connect(h.owner.token);
    const input = { mailbox: h.mailboxId, request_id, message_id: 'withheld', archive: true };
    const secret = await h.call(client, 'organize_message', input), missing = await h.call(client, 'organize_message', { ...input, message_id: 'missing' });
    expect(secret.text).toBe(missing.text); expect(writes()).toHaveLength(0);
    const ok = await h.call(client, 'organize_message', { ...input, message_id: 'visible', add_labels: ['Receipts'], unread: false });
    expect(ok.isError).toBe(false); expect(h.gmail.state.writes[0]).toEqual({ path: 'messages/visible/modify', body: { addLabelIds: ['Label_1'], removeLabelIds: ['INBOX', 'UNREAD'] } });
    expect(h.store.tailAudit(10).some(a => JSON.stringify(a).includes('withheld'))).toBe(false);
  });
  it('uses declared user-label type rather than guessing custom label id formats', async () => {
    enable(['organize']);h.gmail.state.labels.push({id:'custom_label',name:'Projects',type:'user'});
    const result=await h.call(await h.connect(h.owner.token),'organize_message',{mailbox:h.mailboxId,request_id,message_id:'visible',add_labels:['Projects']});
    expect(result.isError).toBe(false);expect(h.gmail.state.writes[0]!.body).toEqual({addLabelIds:['custom_label'],removeLabelIds:[]});
  });
  it.each(['revoke', 'ceiling', 'filter', 'connection'] as const)('checks fresh %s after async target preparation', async action => {
    enable(); const client = await h.connect(h.owner.token);
    const original = GmailProvider.prototype.getMessage;
    vi.spyOn(GmailProvider.prototype, 'getMessage').mockImplementation(async function (this: GmailProvider, id) {
      const message = await original.call(this, id); const m = h.store.getMailbox(h.mailboxId)!;
      if (action === 'revoke') h.store.revokeClient(h.owner.id);
      if (action === 'ceiling') h.store.updateMailboxConfig(m.id, { ...m.config, capabilities: ['read'] });
      if (action === 'connection') h.store.updateMailboxConfig(m.id, { ...m.config, credentialVersion: 'replaced' });
      if (action === 'filter') { m.config.filter.customRules.push({ id: 'new-rule', category: 'custom', description: '', all: [{ field: 'subject', pattern: 'Hello' }] }); h.store.updateMailboxConfig(m.id, m.config); }
      return message;
    });
    expect((await h.call(client, 'organize_message', { mailbox: h.mailboxId, request_id, message_id: 'visible', archive: true })).isError).toBe(true); expect(writes()).toHaveLength(0);
  });
  it.each([{ to: ['victim@example.com\r\nBcc: attacker@example.com'] }, { subject: 'Hi\r\nBcc: attacker@example.com' }, { body: 'a'.repeat(32_001) }, { to: ['bad address'] }, { to: Array(21).fill('a@example.com') }])('refuses malformed or oversized structured email %j', async invalid => {
    enable(); const result = await h.call(await h.connect(h.owner.token), 'send_email', { ...args(), ...invalid }); expect(result.isError).toBe(true); expect(writes()).toHaveLength(0);
  });
  it('rejects reserved labels, unknown labels and path traversal without writes', async () => {
    enable(); const client = await h.connect(h.owner.token);
    for (const label of ['TRASH', 'SENT', 'INBOX', 'missing']) expect((await h.call(client, 'organize_message', { mailbox: h.mailboxId, request_id, message_id: 'visible', add_labels: [label] })).isError).toBe(true);
    expect((await h.call(client, 'organize_message', { mailbox: h.mailboxId, request_id, message_id: '../profile', archive: true })).isError).toBe(true); expect(writes()).toHaveLength(0);
  });
});

describe('scope upgrade and downgrade', () => {
  it('rejects partial upgrade consent without revoking the existing Google grant', async () => {
    const before = h.store.getRefreshToken(parseEncryptionKey(TEST_KEY), h.mailboxId);
    h.gmail.state.tokenScope = GMAIL_READONLY_SCOPE;
    await expect(exchangeCode({ client: { clientId: 'c', clientSecret: 's' }, endpoints: h.gmail.endpoints, code: 'x', redirectUri: 'http://127.0.0.1', verifier: 'v', capabilities: ['read', 'send'] })).rejects.toMatchObject({ code: 'scope_violation' });
    expect(h.gmail.state.revoked).toHaveLength(0);
    expect(h.store.getRefreshToken(parseEncryptionKey(TEST_KEY), h.mailboxId)).toBe(before);
    expect(h.store.getMailbox(h.mailboxId)!.config.capabilities).toEqual(['read']);
  });
  it('lists only effective capabilities after provider downscope', async () => {
    enable(['send']); h.store.setMailboxScopes(h.mailboxId, [GMAIL_READONLY_SCOPE]);
    const listed = JSON.parse((await h.call(await h.connect(h.owner.token), 'list_mailboxes')).text);
    expect(listed.mailboxes[0].capabilities).toEqual(['read']);
    h.store.removeGrant(h.owner.id, h.mailboxId, 'read');
    expect(JSON.parse((await h.call(await h.connect(h.owner.token), 'list_mailboxes')).text).mailboxes).toEqual([]);
  });
  it('requires explicit known scope choices at consent and refuses arbitrary full scope', async () => {
    const url = new URL(buildAuthUrl({ authUrl: h.gmail.endpoints.authUrl, clientId: 'c', redirectUri: 'http://127.0.0.1/callback', state: 's', codeChallenge: 'c', capabilities: ['draft'] }));
    expect(url.searchParams.get('scope')?.split(' ')).toEqual([GMAIL_READONLY_SCOPE, GMAIL_COMPOSE_SCOPE]);
    expect(() => validateScopes(GMAIL_READONLY_SCOPE + ' https://mail.google.com/', [GMAIL_READONLY_SCOPE], true)).toThrow();
    h.gmail.state.tokenScope = [GMAIL_READONLY_SCOPE, GMAIL_COMPOSE_SCOPE].join(' ');
    await expect(exchangeCode({ client: { clientId: 'c', clientSecret: 's' }, endpoints: h.gmail.endpoints, code: 'x', redirectUri: 'http://127.0.0.1', verifier: 'v' })).rejects.toThrow();
  });
  it('scope downshift on refresh fails closed before write', async () => {
    enable(); h.gmail.state.tokenScope = GMAIL_READONLY_SCOPE;
    expect((await h.call(await h.connect(h.owner.token), 'send_email', args())).isError).toBe(true); expect(writes()).toHaveLength(0);
    expect(h.store.getMailbox(h.mailboxId)!.scopes).toEqual([GMAIL_READONLY_SCOPE]);
  });
  it.each([null, 'https://mail.google.com/', 'unexpected-scope'])('missing or unapproved refresh scope %s fails closed', async scope => {
    enable(); h.gmail.state.tokenScope = scope;
    expect((await h.call(await h.connect(h.owner.token), 'send_email', args())).isError).toBe(true); expect(writes()).toHaveLength(0);
  });
  it('revoked provider credentials fail before external effect', async () => {
    enable(); h.gmail.state.invalidGrant = true; expect((await h.call(await h.connect(h.owner.token), 'send_email', args())).isError).toBe(true); expect(writes()).toHaveLength(0);
  });
  it('checks local revocation after token refresh, before the effect', async () => {
    enable(); // Refresh callback runs during write preparation.
    vi.spyOn(h.store, 'setMailboxScopes').mockImplementation(() => { h.store.revokeClient(h.owner.id); });
    expect((await h.call(await h.connect(h.owner.token), 'send_email', args())).isError).toBe(true); expect(writes()).toHaveLength(0);
  });
  it('reconnect during refresh cannot overwrite new token or scopes with the old response', async () => {
    enable(); h.gmail.state.rotateRefreshTo = 'obsolete-rotated-token';
    h.gmail.state.beforeTokenResponse = () => {
      h.store.upsertMailbox(parseEncryptionKey(TEST_KEY), { provider: 'gmail', address: 'owner@example.com', oauthClient: 'default', refreshToken: 'new-owner-token', scopes: [GMAIL_READONLY_SCOPE] });
      h.gmail.state.beforeTokenResponse = undefined;
    };
    expect((await h.call(await h.connect(h.owner.token), 'send_email', args())).isError).toBe(true);
    expect(writes()).toHaveLength(0); expect(h.store.getRefreshToken(parseEncryptionKey(TEST_KEY), h.mailboxId)).toBe('new-owner-token');
    expect(h.store.getMailbox(h.mailboxId)!.scopes).toEqual([GMAIL_READONLY_SCOPE]);
  });
  it('unsupported providers fail closed without calling any write adapter', async () => {
    enable(); const original = ProviderRegistry.prototype.get;
    vi.spyOn(ProviderRegistry.prototype, 'get').mockImplementation(function(this: ProviderRegistry, mailbox) {
      const provider = original.call(this, mailbox); Object.defineProperty(provider, 'writes', { value: undefined }); return provider;
    });
    const result = await h.call(await h.connect(h.owner.token), 'send_email', args()); expect(result.text).toContain('unsupported'); expect(writes()).toHaveLength(0);
  });
  it('validates actual fresh scopes independently of stored consent', async () => {
    const tokens = new RefreshingTokenSource({ tokenUrl: h.gmail.endpoints.tokenUrl, client: { clientId: 'c', clientSecret: 's' }, getRefreshToken: () => 'r', onRotated: () => undefined, expectedScopes: () => [GMAIL_READONLY_SCOPE, GMAIL_MODIFY_SCOPE] });
    await tokens.getAccessToken(); expect(() => tokens.assertCapability('send')).toThrow();
  });
});
