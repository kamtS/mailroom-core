import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Store } from '../src/store/store.js';
import { createClient } from '../src/auth/bearer.js';
import { availableCapabilitiesForMailbox } from '../src/providers/registry.js';
import { RefreshingTokenSource } from '../src/providers/gmail/client.js';
import { buildAuthUrl } from '../src/providers/gmail/oauth.js';
import { CALENDAR_READONLY_SCOPE, GMAIL_READONLY_SCOPE, scopesForCapabilities, validateScopes } from '../src/providers/gmail/scopes.js';
import { FakeGmail } from './helpers/fake-gmail.js';

describe('Google Calendar consent boundary', () => {
  it('requests calendar.readonly only on an explicit capability upgrade', () => {
    const auth = (capabilities: ('read' | 'calendar_read')[]) => new URL(buildAuthUrl({
      authUrl: 'https://accounts.google.com/o/oauth2/v2/auth', clientId: 'client',
      redirectUri: 'http://127.0.0.1/callback', state: 'state', codeChallenge: 'challenge', capabilities,
    })).searchParams.get('scope')?.split(' ');
    expect(auth(['read'])).toEqual([GMAIL_READONLY_SCOPE]);
    expect(auth(['read', 'calendar_read'])).toEqual([GMAIL_READONLY_SCOPE, CALENDAR_READONLY_SCOPE]);
  });

  it('requires the approved scope and refuses unrequested or wider scopes', () => {
    const expected = scopesForCapabilities(['read', 'calendar_read']);
    expect(validateScopes(expected.join(' '), expected, true)).toEqual(expected);
    expect(() => validateScopes(GMAIL_READONLY_SCOPE, expected, true)).toThrow();
    expect(() => validateScopes(expected.join(' '), [GMAIL_READONLY_SCOPE], true)).toThrow();
    for (const wider of ['calendar', 'calendar.events']) {
      expect(() => validateScopes([...expected, `https://www.googleapis.com/auth/${wider}`].join(' '), expected, true)).toThrow();
    }
  });

  it('keeps grants independent per client and capability, and drops calendar on a plain reconnect', () => {
    const key = randomBytes(32);
    const store = new Store(':memory:');
    store.initialiseKey(key);
    const mailbox = store.upsertMailbox(key, { provider: 'gmail', address: 'owner@example.com', oauthClient: 'default', refreshToken: 'first', scopes: scopesForCapabilities(['read', 'calendar_read']), capabilities: ['read', 'calendar_read'] });
    const calendarOnly = createClient(store, 'calendar-agent');
    const mailOnly = createClient(store, 'mail-agent');
    store.addGrant(calendarOnly.id, mailbox.id, 'calendar_read');
    store.addGrant(mailOnly.id, mailbox.id, 'read');
    expect(store.grantedMailboxes(calendarOnly.id, 'read')).toEqual([]);
    expect(store.grantedMailboxes(calendarOnly.id, 'calendar_read')).toHaveLength(1);
    expect(store.grantedMailboxes(mailOnly.id, 'calendar_read')).toEqual([]);
    expect(store.grantedMailboxes(mailOnly.id, 'read')).toHaveLength(1);
    store.upsertMailbox(key, { provider: 'gmail', address: mailbox.address, oauthClient: 'default', refreshToken: 'second', scopes: [GMAIL_READONLY_SCOPE] });
    expect(store.grantedMailboxes(calendarOnly.id, 'calendar_read')).toEqual([]);
    expect(store.getMailbox(mailbox.id)?.config.capabilities).toEqual(['read']);
    expect(store.grantedMailboxes(mailOnly.id, 'read')).toHaveLength(1);
    store.close();
  });

  it('maps wider stored scope sets to no calendar capability', () => {
    const key = randomBytes(32);
    const store = new Store(':memory:');
    store.initialiseKey(key);
    const mailbox = store.upsertMailbox(key, { provider: 'gmail', address: 'owner@example.com', oauthClient: 'default', refreshToken: 'first', scopes: [GMAIL_READONLY_SCOPE] });
    store.setMailboxScopes(mailbox.id, [GMAIL_READONLY_SCOPE, CALENDAR_READONLY_SCOPE, 'https://www.googleapis.com/auth/calendar']);
    expect(availableCapabilitiesForMailbox(store.getMailbox(mailbox.id)!)).not.toContain('calendar_read');
    store.close();
  });
});

describe('Google Calendar refresh boundary', () => {
  let gmail: FakeGmail;
  beforeEach(async () => { gmail = new FakeGmail(); await gmail.start(); });
  afterEach(async () => { await gmail.stop(); });

  it('rejects a downscoped token before Calendar use', async () => {
    gmail.state.tokenScope = GMAIL_READONLY_SCOPE;
    const source = new RefreshingTokenSource({
      tokenUrl: gmail.endpoints.tokenUrl, client: { clientId: 'client', clientSecret: 'secret' },
      getRefreshToken: () => 'refresh', onRotated: () => undefined,
      expectedScopes: () => scopesForCapabilities(['read', 'calendar_read']),
    });
    await source.getAccessToken();
    expect(() => source.assertCapability('calendar_read')).toThrow();
  });
});
