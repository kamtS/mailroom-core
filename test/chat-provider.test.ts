import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProviderRegistry } from '../src/providers/registry.js';
import { scopesForCapabilities } from '../src/providers/gmail/scopes.js';
import { Store } from '../src/store/store.js';
import { randomBytes } from 'node:crypto';
import { FakeGmail } from './helpers/fake-gmail.js';

describe('Google Chat provider', () => {
  let gmail: FakeGmail;
  let registry: ProviderRegistry;
  let store: Store;
  const key = randomBytes(32);

  beforeEach(async () => {
    gmail = new FakeGmail();
    await gmail.start();
    gmail.state.tokenScope = scopesForCapabilities(['read', 'chat_read']).join(' ');
    gmail.state.spaces = [{ name: 'spaces/ROOM', displayName: 'Engineering', type: 'ROOM' }];
    gmail.state.chatMessages = [
      {
        name: 'spaces/ROOM/messages/m1',
        spaceName: 'spaces/ROOM',
        threadName: 'spaces/ROOM/threads/t1',
        createTime: '2026-02-01T12:00:00.000Z',
        senderDisplayName: 'Alice',
        text: 'Ship chat adapter',
      },
      {
        name: 'spaces/ROOM/messages/m2',
        spaceName: 'spaces/ROOM',
        threadName: 'spaces/ROOM/threads/t1',
        createTime: '2026-02-01T12:01:00.000Z',
        senderDisplayName: 'Bob',
        text: 'On it',
      },
    ];
    store = new Store(':memory:');
    store.initialiseKey(key);
    store.upsertMailbox(key, {
      provider: 'gmail',
      address: 'owner@example.com',
      oauthClient: 'default',
      refreshToken: 'refresh',
      scopes: scopesForCapabilities(['read', 'chat_read']),
    });
    registry = new ProviderRegistry({
      store,
      encryptionKey: key,
      oauthClients: { default: { clientId: 'client', clientSecret: 'secret' } },
      endpoints: gmail.endpoints,
    });
  });

  afterEach(async () => {
    store.close();
    await registry.close();
    await gmail.stop();
  });

  it('lists spaces and thread messages for chat_read consent', async () => {
    const mailbox = store.listMailboxes()[0]!;
    const chat = registry.getChat(mailbox);
    const spaces = await chat.listSpaces({ pageSize: 10 });
    expect(spaces.spaces).toEqual([{ name: 'spaces/ROOM', displayName: 'Engineering', type: 'ROOM' }]);
    const thread = await chat.listMessages('spaces/ROOM', 'thread.name = "spaces/ROOM/threads/t1"', { pageSize: 10 });
    expect(thread.messages.map((m) => m.text)).toEqual(['Ship chat adapter', 'On it']);
    const one = await chat.getMessage('spaces/ROOM/messages/m1');
    expect(one?.senderDisplayName).toBe('Alice');
    expect(gmail.state.chatRequests.some((r) => r.path === 'spaces')).toBe(true);
  });

  it('refuses Chat reads when the token no longer carries chat_read', async () => {
    gmail.state.tokenScope = scopesForCapabilities(['read']).join(' ');
    const mailbox = store.listMailboxes()[0]!;
    const chat = registry.getChat(mailbox);
    await expect(chat.listSpaces({ pageSize: 10 })).rejects.toMatchObject({ code: 'scope_violation' });
  });
});
describe('Google Chat provider hardening', () => {
  let gmail: FakeGmail;
  let registry: ProviderRegistry;
  let store: Store;
  const key = randomBytes(32);

  beforeEach(async () => {
    gmail = new FakeGmail();
    await gmail.start();
    gmail.state.tokenScope = scopesForCapabilities(['read', 'chat_read']).join(' ');
    store = new Store(':memory:');
    store.initialiseKey(key);
    store.upsertMailbox(key, { provider: 'gmail', address: 'owner@example.com', oauthClient: 'default', refreshToken: 'refresh', scopes: scopesForCapabilities(['read', 'chat_read']) });
    registry = new ProviderRegistry({ store, encryptionKey: key, oauthClients: { default: { clientId: 'client', clientSecret: 'secret' } }, endpoints: gmail.endpoints });
  });

  afterEach(async () => {
    store.close();
    await registry.close();
    await gmail.stop();
  });

  it('keeps direct messages without displayName and prefers spaceType', async () => {
    gmail.state.spaces = [
      { name: 'spaces/DM1', spaceType: 'DIRECT_MESSAGE' },
      { name: 'spaces/DM2' },
      { name: 'spaces/G1', displayName: 'Team', spaceType: 'SPACE', type: 'ROOM' },
    ] as never;
    const chat = registry.getChat(store.listMailboxes()[0]!);
    const { spaces } = await chat.listSpaces({ pageSize: 10 });
    expect(spaces).toEqual([
      { name: 'spaces/DM1', displayName: 'Direct message', type: 'DIRECT_MESSAGE' },
      { name: 'spaces/DM2', displayName: 'Unnamed space', type: undefined },
      { name: 'spaces/G1', displayName: 'Team', type: 'SPACE' },
    ]);
  });

  it('rejects malformed resource names before any request', async () => {
    const chat = registry.getChat(store.listMailboxes()[0]!);
    for (const bad of ['spaces/', 'spaces/A/B', 'spaces/A?x=1', 'spaces/A#f', 'spaces/%2e%2e', 'spaces/../x', 'https://evil.example/spaces/A', 'spaces/A/messages/m']) {
      await expect(chat.listMessages(bad, undefined, { pageSize: 5 })).rejects.toMatchObject({ code: 'unsupported' });
    }
    for (const bad of ['spaces/A/messages/', 'spaces/A/messages/m?x=1', 'spaces/A/messages/../m', 'spaces/A/threads/t', 'spaces/A/messages/m/extra']) {
      await expect(chat.getMessage(bad)).rejects.toMatchObject({ code: 'unsupported' });
    }
    expect(gmail.state.chatRequests).toEqual([]);
  });

  it('passes page tokens as opaque query values on the fixed origin', async () => {
    gmail.state.spaces = Array.from({ length: 3 }, (_, i) => ({ name: `spaces/S${i}`, displayName: `S${i}` }));
    const chat = registry.getChat(store.listMailboxes()[0]!);
    const first = await chat.listSpaces({ pageSize: 2 });
    expect(first.nextCursor).toBe('2');
    const rest = await chat.listSpaces({ pageSize: 2, cursor: first.nextCursor });
    expect(rest.spaces.map(s => s.name)).toEqual(['spaces/S2']);
    await chat.listSpaces({ pageSize: 2, cursor: 'https://evil.example/x' });
    expect(gmail.state.chatRequests.every(r => r.path === 'spaces')).toBe(true);
  });

  it('refreshes once after a 401 and then fails closed', async () => {
    gmail.state.spaces = [{ name: 'spaces/S0', displayName: 'S0' }];
    const chat = registry.getChat(store.listMailboxes()[0]!);
    await chat.listSpaces({ pageSize: 1 });
    const first = gmail.state.tokenRequests.length;
    gmail.state.rejectAccessToken = [...gmail.state.accessTokens.keys()][0]!;
    await expect(chat.listSpaces({ pageSize: 1 })).resolves.toMatchObject({ spaces: [{ name: 'spaces/S0' }] });
    expect(gmail.state.tokenRequests.length).toBe(first + 1);
  });

  it('rechecks scope after a refresh that lost chat_read', async () => {
    const chat = registry.getChat(store.listMailboxes()[0]!);
    await chat.listSpaces({ pageSize: 1 });
    gmail.state.tokenScope = scopesForCapabilities(['read']).join(' ');
    gmail.state.rejectAccessToken = [...gmail.state.accessTokens.keys()][0]!;
    await expect(chat.listSpaces({ pageSize: 1 })).rejects.toMatchObject({ code: 'scope_violation' });
  });
});
