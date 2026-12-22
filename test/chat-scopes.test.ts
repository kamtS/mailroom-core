import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Store } from '../src/store/store.js';
import { createClient } from '../src/auth/bearer.js';
import { availableCapabilitiesForMailbox } from '../src/providers/registry.js';
import { RefreshingTokenSource } from '../src/providers/gmail/client.js';
import { buildAuthUrl } from '../src/providers/gmail/oauth.js';
import {
  CHAT_MEMBERSHIPS_READONLY_SCOPE,
  CHAT_MESSAGES_READONLY_SCOPE,
  CHAT_SPACES_READONLY_SCOPE,
  GMAIL_READONLY_SCOPE,
  scopesForCapabilities,
  validateScopes,
} from '../src/providers/gmail/scopes.js';
import { FakeGmail } from './helpers/fake-gmail.js';

const chatScopes = [CHAT_SPACES_READONLY_SCOPE, CHAT_MESSAGES_READONLY_SCOPE, CHAT_MEMBERSHIPS_READONLY_SCOPE];

describe('Google Chat consent boundary', () => {
  it('requests Chat read scopes only on an explicit capability upgrade', () => {
    const auth = (capabilities: ('read' | 'chat_read')[]) => new URL(buildAuthUrl({
      authUrl: 'https://accounts.google.com/o/oauth2/v2/auth', clientId: 'client',
      redirectUri: 'http://127.0.0.1/callback', state: 'state', codeChallenge: 'challenge', capabilities,
    })).searchParams.get('scope')?.split(' ');
    expect(auth(['read'])).toEqual([GMAIL_READONLY_SCOPE]);
    expect(auth(['read', 'chat_read'])).toEqual([GMAIL_READONLY_SCOPE, ...chatScopes]);
  });

  it('requires all three approved scopes and refuses unrequested or wider scopes', () => {
    const expected = scopesForCapabilities(['read', 'chat_read']);
    expect(validateScopes(expected.join(' '), expected, true)).toEqual(expected);
    for (const missing of chatScopes) {
      expect(() => validateScopes(expected.filter(s => s !== missing).join(' '), expected, true)).toThrow();
    }
    expect(() => validateScopes(expected.join(' '), [GMAIL_READONLY_SCOPE], true)).toThrow();
    expect(() => validateScopes([...expected, 'https://www.googleapis.com/auth/chat.messages'].join(' '), expected, true)).toThrow();
  });

  it('keeps Chat grant separate and drops it on a plain reconnect', () => {
    const key = randomBytes(32);
    const store = new Store(':memory:');
    store.initialiseKey(key);
    const mailbox = store.upsertMailbox(key, { provider: 'gmail', address: 'owner@example.com', oauthClient: 'default', refreshToken: 'first', scopes: scopesForCapabilities(['read', 'chat_read']), capabilities: ['read', 'chat_read'] });
    const client = createClient(store, 'agent');
    store.addGrant(client.id, mailbox.id, 'chat_read');
    expect(store.grantedMailboxes(client.id, 'read')).toEqual([]);
    expect(store.grantedMailboxes(client.id, 'chat_read')).toHaveLength(1);
    store.upsertMailbox(key, { provider: 'gmail', address: mailbox.address, oauthClient: 'default', refreshToken: 'second', scopes: [GMAIL_READONLY_SCOPE] });
    expect(store.grantedMailboxes(client.id, 'chat_read')).toEqual([]);
    expect(store.getMailbox(mailbox.id)?.config.capabilities).toEqual(['read']);
    store.close();
  });

  it('maps partial or unknown stored scope sets to no Chat capability', () => {
    const key = randomBytes(32);
    const store = new Store(':memory:');
    store.initialiseKey(key);
    const mailbox = store.upsertMailbox(key, { provider: 'gmail', address: 'owner@example.com', oauthClient: 'default', refreshToken: 'first', scopes: [GMAIL_READONLY_SCOPE] });
    for (const scopes of [[GMAIL_READONLY_SCOPE, ...chatScopes.slice(0, 2)], [GMAIL_READONLY_SCOPE, ...chatScopes, 'https://www.googleapis.com/auth/chat.messages']]) {
      store.setMailboxScopes(mailbox.id, scopes);
      expect(availableCapabilitiesForMailbox(store.getMailbox(mailbox.id)!)).not.toContain('chat_read');
    }
    store.close();
  });
});

describe('Google Chat refresh boundary', () => {
  let gmail: FakeGmail;
  beforeEach(async () => { gmail = new FakeGmail(); await gmail.start(); });
  afterEach(async () => { await gmail.stop(); });

  it('rejects a downscoped token before Chat use', async () => {
    gmail.state.tokenScope = GMAIL_READONLY_SCOPE;
    const source = new RefreshingTokenSource({
      tokenUrl: gmail.endpoints.tokenUrl, client: { clientId: 'client', clientSecret: 'secret' },
      getRefreshToken: () => 'refresh', onRotated: () => undefined,
      expectedScopes: () => scopesForCapabilities(['read', 'chat_read']),
    });
    await source.getAccessToken();
    expect(() => source.assertCapability('chat_read')).toThrow();
  });
});
