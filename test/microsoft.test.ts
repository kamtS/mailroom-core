import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connectorFor } from '../src/providers/connectors.js';
import { loopbackFlow } from '../src/providers/oauth.js';
import { loadOAuthClients, ConfigError, type Paths } from '../src/config.js';
import { GraphClient, MicrosoftTokenSource } from '../src/providers/microsoft/client.js';
import { assertMailReadScopes, capabilitiesForMicrosoftScopes, microsoftEndpoints, microsoftProfile } from '../src/providers/microsoft/oauth.js';
import { availableCapabilitiesForMailbox } from '../src/providers/registry.js';
import { MicrosoftProvider, renderGraphFilter, renderGraphSearch } from '../src/providers/microsoft/provider.js';
import { attachmentHandle, parseMessage } from '../src/providers/microsoft/parse.js';
import { parseQuery } from '../src/core/query.js';
import { DEFAULT_FILTER_CONFIG, MAX_SCAN_CHARS, SensitiveFilter } from '../src/core/filter.js';
import { sanitizeText } from '../src/core/sanitize.js';
import { buildInboxReport } from '../src/core/report.js';
import { searchMailboxes } from '../src/core/search.js';
import { ProviderError, RequestAborted, type MailProvider } from '../src/core/types.js';
import { TEST_KEY, startHarness, type Harness } from './helpers/harness.js';
import { FakeGraph } from './helpers/fake-graph.js';

const client = { provider: 'microsoft' as const, clientId: 'app-id', clientSecret: '' };

describe('Microsoft scopes', () => {
  it('accepts Mail.Read with identity scopes, short or as full resource URLs', () => {
    expect(assertMailReadScopes('Mail.Read User.Read profile openid email')).toHaveLength(5);
    expect(assertMailReadScopes('https://graph.microsoft.com/Mail.Read offline_access')).toHaveLength(2);
    expect(assertMailReadScopes('mail.read')).toHaveLength(1);
  });

  it.each(['Mail.Read Mail.ReadWrite', 'Mail.Read Mail.Send', 'Mail.Read https://graph.microsoft.com/Mail.ReadWrite', 'Mail.Read Files.Read.All', 'Mail.Read Mail.Read.Shared'])('refuses %s', (scope) => {
    expect(() => assertMailReadScopes(scope)).toThrow(/wider than read-only/);
  });

  it.each(['', 'User.Read', 'Mail.ReadBasic'])('refuses a token without Mail.Read: "%s"', (scope) => {
    expect(() => assertMailReadScopes(scope)).toThrow(ProviderError);
  });
});

describe('Microsoft capabilities', () => {
  it('maps Mail.Read to read only, and anything unknown or wider to nothing', () => {
    expect(capabilitiesForMicrosoftScopes(['https://graph.microsoft.com/Mail.Read', 'User.Read', 'openid', 'profile', 'email', 'offline_access'])).toEqual(['read']);
    expect(capabilitiesForMicrosoftScopes(['Mail.Read', 'Mail.Send'])).toEqual([]);
    expect(capabilitiesForMicrosoftScopes(['Mail.Read', 'Mail.ReadWrite'])).toEqual([]);
    expect(capabilitiesForMicrosoftScopes(['Mail.Read', 'Calendars.Read'])).toEqual([]);
    expect(capabilitiesForMicrosoftScopes(['User.Read'])).toEqual([]);
    expect(capabilitiesForMicrosoftScopes([])).toEqual([]);
  });

  it('resolves a stored Outlook row through the provider-neutral seam', () => {
    const row = (scopes: string[]) => ({ provider: 'microsoft', scopes }) as Parameters<typeof availableCapabilitiesForMailbox>[0];
    expect(availableCapabilitiesForMailbox(row(['Mail.Read', 'User.Read']))).toEqual(['read']);
    expect(availableCapabilitiesForMailbox(row(['Mail.Read', 'Mail.Send']))).toEqual([]);
  });

  it('refuses before sign-in to ask Microsoft for anything but read', () => {
    const connector = connectorFor({ provider: 'microsoft', clientId: 'c', clientSecret: '' });
    expect(connector.consentable).toEqual(['read']);
    expect(() => connector.profile(undefined, ['read', 'send'])).toThrow(/read-only/);
    expect(connector.profile(undefined, ['read']).label).toBe('Microsoft');
  });
});

describe('Microsoft sign-in', () => {
  let graph: FakeGraph;
  beforeEach(async () => {
    graph = new FakeGraph();
    await graph.start();
  });
  afterEach(() => graph.stop());

  it('asks for Mail.Read with PKCE, on a localhost redirect, without forcing consent', () => {
    const profile = microsoftProfile(client, microsoftEndpoints('contoso.com'), 'owner@contoso.com');
    const url = new URL(profile.authUrl({ state: 'st', verifier: 'v', challenge: 'ch' }, 'http://localhost:50000/callback'));
    expect(url.pathname).toBe('/contoso.com/oauth2/v2.0/authorize');
    expect(url.searchParams.get('scope')).toBe('https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/User.Read offline_access');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('login_hint')).toBe('owner@contoso.com');
    expect(url.searchParams.get('prompt')).toBe('select_account');
    expect(profile.loopbackHost).toBe('localhost');
  });

  it('exchanges a code as a public client, presenting no secret', async () => {
    const result = await microsoftProfile(client, graph.endpoints).exchange('code', 'http://localhost:1/callback', 'verifier');
    expect(result.refreshToken).toBe('refresh-next');
    const sent = graph.tokenRequests[0];
    expect(sent?.get('code_verifier')).toBe('verifier');
    expect(sent?.has('client_secret')).toBe(false);
  });

  it('presents a secret when the client has one', async () => {
    await microsoftProfile({ ...client, clientSecret: 'shh' }, graph.endpoints).exchange('code', 'http://localhost:1/callback', 'v');
    expect(graph.tokenRequests[0]?.get('client_secret')).toBe('shh');
  });

  it('refuses at consent a token that carries write access', async () => {
    graph.tokenScope = 'Mail.Read Mail.ReadWrite';
    await expect(microsoftProfile(client, graph.endpoints).exchange('code', 'http://localhost:1/callback', 'v')).rejects.toThrow(/wider than read-only/);
  });

  it('identifies the account by mail, falling back to a clean principal name for personal accounts', async () => {
    const connector = connectorFor(client, { microsoftEndpoints: graph.endpoints });
    const result = { refreshToken: 'r', accessToken: 'a', expiresIn: 3600, scopes: [] };
    await expect(connector.identify(result)).resolves.toBe('owner@contoso.com');
    graph.me = { mail: 'owner@contoso.com', userPrincipalName: 'owner_gmail.com#EXT#@contoso.onmicrosoft.com' };
    await expect(connector.identify(result)).resolves.toBe('owner@contoso.com');
    graph.me = { mail: null, userPrincipalName: 'sample@example.com' };
    await expect(connector.identify(result)).resolves.toBe('sample@example.com');
  });

  it.each([
    { mail: null, userPrincipalName: 'dan_gmail.com#EXT#@contoso.onmicrosoft.com' },
    { mail: '', userPrincipalName: 'live.com#sample@example.com' },
    { mail: '  ', userPrincipalName: 'not-an-address' },
    { mail: null, userPrincipalName: 'user@localhost' },
  ])('refuses synthetic or malformed profile identities %j', async (me) => {
    const connector = connectorFor(client, { microsoftEndpoints: graph.endpoints });
    const result = { refreshToken: 'r', accessToken: 'a', expiresIn: 3600, scopes: [] };
    graph.me = me;
    await expect(connector.identify(result)).rejects.toMatchObject({ code: 'upstream_error' });
  });

  it('accepts localhost loopback callbacks over both 127.0.0.1 and ::1', async () => {
    const profile = microsoftProfile(client, graph.endpoints);
    for (const targetHost of ['127.0.0.1', '[::1]']) {
      const result = await loopbackFlow(profile, {
        timeoutMs: 3000,
        onAuthUrl: (raw) => {
          void (async () => {
            const auth = new URL(raw);
            const redirect = new URL(auth.searchParams.get('redirect_uri') as string);
            expect(redirect.hostname).toBe('localhost');
            await fetch(`http://${targetHost}:${redirect.port}${redirect.pathname}?code=ok&state=${auth.searchParams.get('state')}`)
              .then((res) => res.text())
              .catch(() => undefined);
          })();
        },
      });
      expect(result.refreshToken).toBe('refresh-next');
    }
  });

  describe('token refresh', () => {
    const source = (refreshToken: string, rotated: string[] = []) =>
      new MicrosoftTokenSource({ tokenUrl: graph.endpoints.tokenUrl, client, getRefreshToken: () => refreshToken, onRotated: (token) => rotated.push(token) });

    it('persists the rotated refresh token', async () => {
      const rotated: string[] = [];
      graph.rotateTo = 'rotated';
      await source('refresh', rotated).getAccessToken();
      expect(rotated).toEqual(['rotated']);
      expect(graph.tokenRequests[0]?.has('client_secret')).toBe(false);
    });

    it('refuses a refresh that comes back wider', async () => {
      graph.tokenScope = 'Mail.Read Mail.Send';
      await expect(source('refresh').getAccessToken()).rejects.toMatchObject({ code: 'scope_violation' });
    });

    it('asks for reconnection when Microsoft wants the user back', async () => {
      await expect(source('interaction').getAccessToken()).rejects.toMatchObject({ code: 'auth_expired' });
    });

    it('reports an expired grant with a fixed message', async () => {
      const err = await source('revoked').getAccessToken().catch((e: unknown) => e) as ProviderError;
      expect(err.code).toBe('auth_expired');
      expect(err.message).not.toContain('AADSTS');
    });
  });
});

describe('Microsoft configuration', () => {
  let home: string;
  const paths = (): Paths => ({ home, db: join(home, 'm.db'), config: join(home, 'config.json') });
  beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'mailroom-ms-')); });
  afterEach(() => rmSync(home, { recursive: true, force: true }));
  const write = (oauthClients: unknown): void => writeFileSync(join(home, 'config.json'), JSON.stringify({ oauthClients }), { mode: 0o600 });

  it('takes a named public client with no secret, and leaves Gmail clients unchanged', () => {
    write({ tf: { provider: 'microsoft', clientId: 'a', tenant: 'tenant-id' }, g: { clientId: 'b', clientSecret: 'c' } });
    expect(loadOAuthClients(paths(), {})).toEqual({ tf: { provider: 'microsoft', clientId: 'a', clientSecret: '', tenant: 'tenant-id' }, g: { clientId: 'b', clientSecret: 'c' } });
  });

  it('fills the microsoft slot from the environment', () => {
    expect(loadOAuthClients(paths(), { MICROSOFT_CLIENT_ID: 'x', MICROSOFT_TENANT_ID: 'contoso.com' }).microsoft).toMatchObject({ provider: 'microsoft', clientId: 'x', tenant: 'contoso.com' });
  });

  it('refuses a tenant that could change the sign-in path, and unknown providers', () => {
    write({ tf: { provider: 'microsoft', clientId: 'a', tenant: '../evil' } });
    expect(() => loadOAuthClients(paths(), {})).toThrow(ConfigError);
    write({ tf: { provider: 'yahoo', clientId: 'a', clientSecret: 'b' } });
    expect(() => loadOAuthClients(paths(), {})).toThrow(ConfigError);
  });
});

describe('Graph query rendering', () => {
  it('cannot be escaped by client text', () => {
    const rendered = renderGraphSearch({ text: ['a" OR b:c', 'back\\slash'], from: 'x" subject:secret' });
    expect(rendered).toBe('"\\"a  OR b:c\\" \\"back slash\\" from:\\"x  subject:secret\\""');
  });

  it('leads the filter with the ordered property', () => {
    const filter = renderGraphFilter({ text: [], after: new Date('2026-01-01T00:00:00Z'), unread: true }, ["folder'x"]);
    expect(filter).toBe("receivedDateTime ge 2026-01-01T00:00:00.000Z and isRead eq false and parentFolderId ne 'folder''x'");
  });
});

describe('MicrosoftProvider', () => {
  let graph: FakeGraph;
  let provider: MicrosoftProvider;
  beforeEach(async () => {
    graph = new FakeGraph();
    await graph.start();
    provider = new MicrosoftProvider(
      new GraphClient({ baseUrl: graph.endpoints.graphBaseUrl, tokens: { getAccessToken: async () => 'token', invalidate: () => undefined }, sleep: async () => undefined }),
    );
  });
  afterEach(() => graph.stop());

  const search = (text: string, pageSize = 50, cursor?: string) => provider.searchMessages(parseQuery(text), { pageSize, cursor });

  it('sends only GETs, and always asks for immutable ids', async () => {
    graph.messages = [{ id: 'm1', attachments: [{ name: 'a.txt', contentType: 'text/plain', content: 'hi' }] }];
    await search('');
    await provider.getMessage('m1');
    expect(graph.requests.length).toBeGreaterThan(3);
    for (const request of graph.requests) {
      expect(request.method).toBe('GET');
      expect(request.prefer).toBe('IdType="ImmutableId"');
    }
  });

  it('lists newest first without search, and leaves out junk and deleted mail', async () => {
    graph.messages = [
      { id: 'old', received: '2026-01-01T00:00:00Z' },
      { id: 'new', received: '2026-06-01T00:00:00Z' },
      { id: 'junk', folder: 'junkemail', received: '2026-07-01T00:00:00Z' },
      { id: 'gone', folder: 'deleteditems', received: '2026-08-01T00:00:00Z' },
    ];
    expect((await search('')).refs.map((ref) => ref.id)).toEqual(['new', 'old']);
    const page = await search('hello');
    expect(page.refs.some((ref) => ref.id === 'junk' || ref.id === 'gone')).toBe(false);
  });

  it('text search never combines $search with $filter or $orderby', async () => {
    graph.messages = [
      { id: 'match', subject: 'Invoice', received: '2026-06-01T00:00:00Z', isRead: false },
      { id: 'read', subject: 'Invoice', received: '2026-06-02T00:00:00Z' },
      { id: 'early', subject: 'Invoice', received: '2026-01-01T00:00:00Z', isRead: false },
      { id: 'other', subject: 'Lunch', received: '2026-06-03T00:00:00Z', isRead: false },
    ];
    const page = await search('invoice is:unread after:2026-05-01');
    expect(page.refs.map((ref) => ref.id)).toEqual(['match']);
    const request = graph.requests.find((item) => item.params.has('$search'));
    expect(request?.params.has('$filter')).toBe(false);
    expect(request?.params.has('$orderby')).toBe(false);
  });

  it('a label names a folder, or else a category', async () => {
    graph.messages = [
      { id: 'in-folder', folder: 'folder-projects' },
      { id: 'tagged', categories: ['Clients'] },
      { id: 'plain' },
    ];
    expect((await search('label:projects')).refs.map((ref) => ref.id)).toEqual(['in-folder']);
    expect((await search('label:clients')).refs.map((ref) => ref.id)).toEqual(['tagged']);
    expect((await search('label:nothing')).refs).toEqual([]);
  });

  it('never searches Junk Email or Deleted Items by label', async () => {
    graph.messages = [
      { id: 'junk', folder: 'junkemail' },
      { id: 'deleted', folder: 'deleteditems' },
    ];
    const before = graph.requests.length;
    expect((await search('label:"Junk Email"')).refs).toEqual([]);
    expect((await search('label:"Deleted Items"')).refs).toEqual([]);
    expect(graph.requests.slice(before).some((request) => request.path.endsWith('/messages'))).toBe(false);
  });

  it('excludes subfolders nested under Deleted Items and Junk Email from search and threads', async () => {
    graph.childFolders = {
      'folder-deleted': [{ id: 'folder-deleted-sub', displayName: 'Old Trash' }],
      'folder-deleted-sub': [{ id: 'folder-deleted-deep', displayName: 'Very Old' }],
      'folder-junk': [{ id: 'folder-junk-sub', displayName: 'Phish' }],
    };
    graph.childFolderPageSize = 1;
    graph.messages = [
      { id: 'ok', conversationId: 'c-sub', subject: 'Hello', text: 'visible' },
      { id: 'd1', conversationId: 'c-sub', folder: 'folder-deleted-sub', subject: 'Hello', text: 'sub trash', attachments: [{ name: 'a.txt', contentType: 'text/plain', content: 'x' }] },
      { id: 'd2', conversationId: 'c-sub', folder: 'folder-deleted-deep', subject: 'Hello', text: 'deep trash' },
      { id: 'j1', conversationId: 'c-sub', folder: 'folder-junk-sub', subject: 'Hello', categories: ['Phish'], text: 'sub junk' },
    ];
    expect((await search('')).refs.map((ref) => ref.id)).toEqual(['ok']);
    expect((await search('hello')).refs.map((ref) => ref.id)).toEqual(['ok']);
    expect((await search('label:Phish')).refs).toEqual([]);
    const thread = await provider.getThread('c-sub');
    expect(thread?.messages.map((message) => message.id)).toEqual(['ok']);
    expect(thread?.partial).toBe(true);
    expect(thread?.omittedCount).toBe(3);
    expect(graph.requests.some((request) => request.path.includes('/messages/d1/attachments'))).toBe(false);
  });

  it('fails closed when Junk Email or Deleted Items cannot be resolved (404), and does not cache the failure', async () => {
    graph.messages = [{ id: 'junk', folder: 'junkemail', subject: 'Phishing' }];
    graph.missingWellKnown.add('junkemail');
    await expect(search('')).rejects.toMatchObject({ code: 'upstream_error' });
    await expect(provider.getThread('conv-junk')).rejects.toMatchObject({ code: 'upstream_error' });
    graph.missingWellKnown.delete('junkemail');
    expect((await search('')).refs).toEqual([]);
  });

  it('fails closed when excluded subfolders exceed the traversal cap', async () => {
    graph.childFolders = {
      'folder-deleted': Array.from({ length: 105 }, (_, i) => ({ id: `deleted-sub-${i}`, displayName: `Sub ${i}` })),
    };
    await expect(search('')).rejects.toMatchObject({ code: 'upstream_error' });
  });

  it('pages by skip value, not by the returned URL', async () => {
    graph.messages = Array.from({ length: 5 }, (_, index) => ({ id: `m${index}`, received: `2026-06-0${index + 1}T00:00:00Z` }));
    graph.nextLinkOrigin = 'http://evil.example';
    const first = await search('', 2);
    expect(first.nextCursor).toBe('s2');
    const second = await search('', 2, first.nextCursor);
    expect(second.refs.map((ref) => ref.id)).toEqual(['m2', 'm1']);
    expect(graph.requests.every((request) => request.authorization === 'Bearer token')).toBe(true);
  });

  it('a forged cursor cannot redirect a request or smuggle a parameter', async () => {
    await expect(search('', 2, 'http://evil.example/steal')).rejects.toThrow(/Invalid cursor/);
    await expect(search('', 2, 's1&$filter=x')).rejects.toThrow(/Invalid cursor/);
    await search('', 2, 'tabc&$top=999');
    expect(graph.requests.at(-1)?.params.get('$skiptoken')).toBe('abc&$top=999');
    expect(graph.requests.at(-1)?.params.get('$top')).toBe('2');
    expect(graph.requests.at(-1)?.path).toBe('/v1.0/me/messages');
  });

  it('reports a forged cursor as the client\'s error, not a mailbox failure', async () => {
    const cursor = Buffer.from(JSON.stringify({ q: createHash('sha256').update('').digest('base64url').slice(0, 16), m: { mb: { c: 'bogus', s: 0 } } })).toString('base64url');
    await expect(searchMailboxes({ targets: [{ mailboxId: 'mb', provider, filter: new SensitiveFilter(DEFAULT_FILTER_CONFIG) }], query: parseQuery(''), rawQuery: '', limit: 5, cursor })).rejects.toThrow(/Invalid cursor/);
  });

  it('reduces HTML itself and never uses the bodyPreview', async () => {
    graph.messages = [{ id: 'm1', html: '<p>Visible</p><span style="display:none">Hidden</span>', fromName: 'Alice', from: 'alice@example.com', categories: ['Red'], isRead: false }];
    const message = await provider.getMessage('m1');
    expect(message).toMatchObject({ from: 'Alice <alice@example.com>', unread: true, threadId: 'conv-m1', labels: ['Inbox', 'Red'], category: 'focused' });
    expect(message?.bodyText).toContain('Visible');
    expect(message?.bodyText).not.toContain('Hidden');
    expect(message?.snippet).not.toContain('PREVIEW');
  });

  it('returns null for missing, invalid and malformed ids alike', async () => {
    expect(await provider.getMessage('nope')).toBeNull();
    expect(await provider.getMessage('../../me')).toBeNull();
    expect(await provider.getThread("x' or '1' eq '1")).toBeNull();
    graph.failures = [{ status: 400, body: { error: { code: 'ErrorInvalidIdMalformed' } } }];
    expect(await provider.getMessage('wellformedbutwrong')).toBeNull();
    expect(graph.requests.filter((request) => request.path.includes('..'))).toEqual([]);
  });

  it('gives the filter embedded senders, subjects and bodies', async () => {
    graph.messages = [{ id: 'm1', html: '<p>fyi</p>', embedded: { from: 'noreply@commbank.com.au', subject: 'Your statement', html: '<p>Inner secret text</p>' } }];
    const message = await provider.getMessage('m1');
    expect(message?.nestedSenders).toContain('noreply@commbank.com.au');
    expect(message?.nestedSubjects).toEqual(['Your statement']);
    expect(message?.bodyText).toContain('Inner secret text');
    expect(new SensitiveFilter({ ...DEFAULT_FILTER_CONFIG, allowSenders: ['alice@example.com'] }).isWithheld(message!)).toBe(true);
  });

  it('withholds a message with an embedded password reset', async () => {
    graph.messages = [{ id: 'm1', text: 'fyi', embedded: { from: 'someone@example.com', subject: 'Reset your password', html: 'Click here to reset your password' } }];
    expect(new SensitiveFilter(DEFAULT_FILTER_CONFIG).isWithheld((await provider.getMessage('m1'))!)).toBe(true);
  });

  it('hides a message whose attachments cannot all be read, rather than judging it blind', async () => {
    graph.messages = [{ id: 'm1', text: 'fyi', embedded: { subject: 'x' } }];
    graph.hideEmbedded = true;
    expect(await provider.getMessage('m1')).toBeNull();
  });

  it('never offers embedded mail or an attached .eml for download, so raw MIME cannot pass the scan', async () => {
    graph.messages = [{ id: 'm1', text: 'see attached', embedded: { subject: 'Note', html: 'inner' }, attachments: [{ id: 'eml', name: 'mail.eml', contentType: 'application/octet-stream', content: 'x' }, { id: 'rfc', name: 'x', contentType: 'message/rfc822', content: 'y' }] }];
    const message = await provider.getMessage('m1');
    expect(message?.attachments).toEqual([]);
    for (const id of ['item-0', 'eml', 'rfc']) await expect(provider.getAttachmentContent('m1', attachmentHandle(id))).rejects.toMatchObject({ code: 'not_found' });
    expect(graph.requests.some((request) => request.path.endsWith('$value'))).toBe(false);
  });

  it('scans an embedded body whatever types the outer and inner bodies have', async () => {
    graph.messages = [
      { id: 'plain-outer', text: 'see attached', embedded: { subject: 'Note', html: 'Your verification code is 482913' } },
      { id: 'html-outer', html: '<p>Real outer body</p>', embedded: { subject: 'Note', html: 'Second part' } },
    ];
    const filter = new SensitiveFilter(DEFAULT_FILTER_CONFIG);
    expect(filter.isWithheld((await provider.getMessage('plain-outer'))!)).toBe(true);
    const both = await provider.getMessage('html-outer');
    expect(both?.bodyText).toContain('Real outer body');
    expect(both?.bodyText).toContain('Second part');
  });

  it('scans and returns the joined body within the scan window', async () => {
    graph.messages = [{ id: 'm1', text: 'a'.repeat(MAX_SCAN_CHARS), embedded: { subject: 'Note', html: 'Your verification code is 482913' } }];
    const body = (await provider.getMessage('m1'))?.bodyText ?? '';
    expect(body.length).toBeLessThanOrEqual(MAX_SCAN_CHARS);
    expect(body).toContain('Your verification code is 482913');
    expect(body).toBe(sanitizeText(body));
  });

  it('bounds the final sanitation pass for many embedded bodies', () => {
    const started = performance.now();
    const body = parseMessage(
      { id: 'm1', conversationId: 'c1', body: { contentType: 'text', content: '![a'.repeat(70_000) } },
      [],
      Array.from({ length: 20 }, () => ({ body: { contentType: 'text', content: '[image:'.repeat(30_000) } })),
      () => undefined,
    ).bodyText;
    expect(body.length).toBeLessThanOrEqual(MAX_SCAN_CHARS);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('judges the names of attachments it does not offer', async () => {
    graph.messages = [{ id: 'm1', text: 'link', links: [{ name: 'passport.pdf' }] }];
    const message = await provider.getMessage('m1');
    expect(message?.attachments).toEqual([]);
    expect(new SensitiveFilter(DEFAULT_FILTER_CONFIG).isWithheld(message!)).toBe(true);
  });

  it('fails closed when an embedded item comes back empty, or an attachment has no type', async () => {
    graph.messages = [{ id: 'm1', text: 'fyi', embedded: { subject: 'x' } }];
    graph.emptyEmbedded = true;
    expect(await provider.getMessage('m1')).toBeNull();
    graph.emptyEmbedded = false;
    graph.untyped = true;
    expect(await provider.getMessage('m1')).toBeNull();
  });

  it('marks a thread partial when part of it is left out', async () => {
    graph.messages = Array.from({ length: 220 }, (_, index) => ({ id: `m${index}`, conversationId: 'c1' }));
    expect((await provider.getThread('c1'))?.partial).toBe(true);
    graph.messages = [{ id: 'a', conversationId: 'c2' }, { id: 'b', conversationId: 'c2', text: 'x', embedded: { subject: 's' } }];
    graph.hideEmbedded = true;
    const thread = await provider.getThread('c2');
    expect(thread?.messages.map((message) => message.id)).toEqual(['a']);
    expect(thread?.partial).toBe(true);
  });

  it('keeps a complete thread unmarked', async () => {
    graph.messages = [{ id: 'a', conversationId: 'c3' }];
    expect((await provider.getThread('c3'))?.partial).toBe(false);
  });

  it('leaves Junk Email and Deleted Items out of a conversation', async () => {
    graph.messages = [
      { id: 'inbox', conversationId: 'c4', text: 'ordinary' },
      { id: 'junk', conversationId: 'c4', folder: 'junkemail', text: 'junk body', attachments: [{ name: 'junk.txt', contentType: 'text/plain', content: 'x' }] },
      { id: 'deleted', conversationId: 'c4', folder: 'deleteditems', text: 'deleted body', attachments: [{ name: 'deleted.txt', contentType: 'text/plain', content: 'y' }] },
    ];
    const thread = await provider.getThread('c4');
    expect(thread?.messages.map((message) => message.id)).toEqual(['inbox']);
    expect(thread?.partial).toBe(true);
    expect(thread?.omittedCount).toBe(2);
    expect(graph.requests.some((request) => request.path.includes('/messages/junk/attachments') || request.path.includes('/messages/deleted/attachments'))).toBe(false);
  });

  it('stops reading a message that embeds too many items', async () => {
    graph.messages = [{ id: 'm1', text: 'x', embedded: { subject: 's' } }];
    graph.extraEmbedded = 20;
    expect(await provider.getMessage('m1')).toBeNull();
    expect(graph.requests.filter((request) => /attachments\/item-/.test(request.path))).toEqual([]);
  });

  it('gives attachments short stable handles, and fetches their raw bytes', async () => {
    const id = `long-${'y'.repeat(300)}`;
    graph.messages = [{ id: 'm1', text: 'see attached', attachments: [{ id, name: 'notes.txt', contentType: 'text/plain', content: 'attachment body' }], links: [{ name: 'OneDrive link' }] }];
    const message = await provider.getMessage('m1');
    expect(message?.attachments).toEqual([{ id: attachmentHandle(id), filename: 'notes.txt', mimeType: 'text/plain', size: 15 }]);
    expect(message?.attachments[0]?.id.length).toBeLessThanOrEqual(32);
    expect(Buffer.from(await provider.getAttachmentContent('m1', attachmentHandle(id))).toString()).toBe('attachment body');
    await expect(provider.getAttachmentContent('m1', 'unknown')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('builds a conversation without asking Graph to order it', async () => {
    graph.messages = [
      { id: 'a', conversationId: 'c1', received: '2026-06-01T00:00:00Z' },
      { id: 'b', conversationId: 'c1', received: '2026-06-02T00:00:00Z' },
      { id: 'z', conversationId: 'c2' },
    ];
    const thread = await provider.getThread('c1');
    expect(thread?.messages.map((message) => message.id).sort()).toEqual(['a', 'b']);
    expect(await provider.getThread('missing')).toBeNull();
  });

  it('pages a long conversation and stops at the cap', async () => {
    graph.messages = Array.from({ length: 220 }, (_, index) => ({ id: `m${index}`, conversationId: 'c1' }));
    expect((await provider.getThread('c1'))?.messages).toHaveLength(200);
  });

  it('bounds Graph requests in getThread when many messages carry embedded items', async () => {
    graph.extraEmbedded = 19; // 20 embedded items per message
    graph.messages = Array.from({ length: 200 }, (_, index) => ({
      id: `m${index}`,
      conversationId: 'c-heavy',
      text: 'outer',
      embedded: { subject: 'inner', html: '<p>inner</p>' },
    }));
    const before = graph.requests.length;
    const thread = await provider.getThread('c-heavy');
    const attachmentRequests = graph.requests.slice(before).filter((request) => request.path.includes('/attachments'));
    expect(attachmentRequests.length).toBeLessThanOrEqual(100);
    expect(thread?.partial).toBe(true);
    expect(thread?.omittedCount).toBeGreaterThan(0);
    expect((thread?.messages.length ?? 0) + (thread?.omittedCount ?? 0)).toBe(200);
  });

  it('aborts getThread promptly when its AbortSignal fires', async () => {
    const controller = new AbortController();
    controller.abort();
    const before = graph.requests.length;
    await expect(provider.getThread('c1', controller.signal)).rejects.toBeInstanceOf(RequestAborted);
    expect(graph.requests.length).toBe(before);

    const never = new MicrosoftProvider(new GraphClient({ baseUrl: graph.endpoints.graphBaseUrl, tokens: { getAccessToken: async () => 'token', invalidate: () => undefined }, sleep: () => new Promise(() => undefined) }));
    graph.messages = [{ id: 'm1', conversationId: 'c-abort' }];
    graph.failures = [{ status: 429, headers: { 'retry-after': '30' } }];
    const live = new AbortController();
    const pending = never.getThread('c-abort', live.signal);
    await new Promise((resolve) => setTimeout(resolve, 50));
    live.abort();
    await expect(pending).rejects.toBeInstanceOf(RequestAborted);
  });

  it('reads metadata without touching bodies', async () => {
    graph.messages = [{ id: 'm1', html: '<p>secret</p>', isRead: false, focused: false, headers: { 'List-Id': '<news.example.com>', 'List-Unsubscribe': '<mailto:u@example.com>' } }];
    const meta = await provider.getMessageMetadata('m1');
    expect(meta).toMatchObject({ unread: true, category: 'other', listId: '<news.example.com>', hasListUnsubscribe: true });
    expect(graph.requests.at(-1)?.params.get('$select')).not.toMatch(/body/i);
  });

  it('reports folders as labels, with no thread count', async () => {
    const stats = await provider.getMailboxStats();
    expect(stats.totalMessages).toBe(22);
    expect(stats.totalThreads).toBeUndefined();
    expect(stats.labels[0]).toMatchObject({ system: true });
    expect(stats.labels.find((label) => label.name === 'Projects')).toEqual({ name: 'Projects', system: false, total: 5, unread: 1 });
  });

  it('runs a full inbox report through the core', async () => {
    graph.messages = [
      { id: 'm1', from: 'news@example.com', isRead: false, received: '2026-10-30T00:00:00Z', headers: { 'List-Unsubscribe': '<mailto:u@example.com>' } },
      { id: 'm2', from: 'news@example.com', isRead: false, received: '2026-10-29T00:00:00Z', headers: { 'List-Unsubscribe': '<mailto:u@example.com>' } },
    ];
    const report = await buildInboxReport(provider, new SensitiveFilter(DEFAULT_FILTER_CONFIG), { window: '30d', sampleCap: 100, now: () => new Date('2026-11-02T00:00:00Z') });
    expect(report.window_totals).toMatchObject({ examined: 2, unread: 2 });
    expect(report.neverOpenedNewsletters[0]).toMatchObject({ sender: 'news@example.com', count: 2 });
    expect(report.mailboxTotals.threads).toBeUndefined();
  });

  it('merges with another provider in a core search', async () => {
    graph.messages = [{ id: 'm1', subject: 'Plain mail' }, { id: 'm2', subject: 'Reset your password', text: 'Click to reset your password' }];
    const outcome = await searchMailboxes({ targets: [{ mailboxId: 'mb', provider: provider as MailProvider, filter: new SensitiveFilter(DEFAULT_FILTER_CONFIG) }], query: parseQuery(''), rawQuery: '', limit: 10 });
    expect(outcome.hits.map((hit) => hit.message.id)).toEqual(['m1']);
  });

  it('never runs more than four requests at once', async () => {
    graph.delayMs = 5;
    graph.messages = Array.from({ length: 30 }, (_, index) => ({ id: `m${index}` }));
    await Promise.all(graph.messages.map((message) => provider.getMessageMetadata(message.id)));
    expect(graph.peak).toBeLessThanOrEqual(4);
    expect(graph.peak).toBeGreaterThan(1);
  });

  it('backs off on 429 and keeps upstream detail out of errors', async () => {
    graph.messages = [{ id: 'm1' }];
    graph.failures = [{ status: 429, headers: { 'retry-after': '1' } }];
    expect((await provider.getMessageMetadata('m1'))?.id).toBe('m1');
    graph.failures = Array.from({ length: 10 }, () => ({ status: 503 }));
    const err = await provider.getMessageMetadata('m1').catch((e: unknown) => e) as ProviderError;
    expect(err.code).toBe('upstream_error');
    expect(err.message).not.toContain('secret');
  });

  it('stops during backoff when the caller aborts, and never starts once aborted', async () => {
    const never = new MicrosoftProvider(new GraphClient({ baseUrl: graph.endpoints.graphBaseUrl, tokens: { getAccessToken: async () => 'token', invalidate: () => undefined }, sleep: () => new Promise(() => undefined) }));
    graph.messages = [{ id: 'm1' }];
    graph.failures = [{ status: 429, headers: { 'retry-after': '30' } }];
    const controller = new AbortController();
    const pending = never.getMessageMetadata('m1', controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 50));
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(RequestAborted);
    const before = graph.requests.length;
    await expect(never.getMailboxStats(controller.signal)).rejects.toBeInstanceOf(RequestAborted);
    await expect(never.searchMessages(parseQuery(''), { pageSize: 10, signal: controller.signal })).rejects.toBeInstanceOf(RequestAborted);
    expect(graph.requests.length).toBe(before);
  });

  it('turns 403 into a scope error', async () => {
    graph.messages = [{ id: 'm1' }];
    graph.failures = [{ status: 403 }];
    await expect(provider.getMessageMetadata('m1')).rejects.toMatchObject({ code: 'scope_violation' });
  });

  it('refreshes once after a 401', async () => {
    const seen: string[] = [];
    const flaky = new MicrosoftProvider(new GraphClient({ baseUrl: graph.endpoints.graphBaseUrl, tokens: { getAccessToken: async () => 'token', invalidate: (token) => seen.push(token) }, sleep: async () => undefined }));
    graph.messages = [{ id: 'm1' }];
    graph.failures = [{ status: 401 }];
    expect((await flaky.getMessageMetadata('m1'))?.id).toBe('m1');
    expect(seen).toEqual(['token']);
  });
});

describe('a next link naming another host', () => {
  let server: Server;
  let received: (string | undefined)[];
  beforeEach(async () => {
    received = [];
    server = createServer((req, res) => {
      received.push(req.headers.authorization);
      res.end('{}');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  });
  afterEach(() => new Promise((resolve) => server.close(resolve)));

  it('never contacts a host named in a next link', async () => {
    const graph = new FakeGraph();
    await graph.start();
    graph.messages = Array.from({ length: 3 }, (_, index) => ({ id: `m${index}` }));
    const address = server.address() as { port: number };
    graph.nextLinkOrigin = `http://127.0.0.1:${address.port}`;
    const provider = new MicrosoftProvider(new GraphClient({ baseUrl: graph.endpoints.graphBaseUrl, tokens: { getAccessToken: async () => 'token', invalidate: () => undefined } }));
    const outcome = await searchMailboxes({ targets: [{ mailboxId: 'mb', provider, filter: new SensitiveFilter(DEFAULT_FILTER_CONFIG) }], query: parseQuery(''), rawQuery: '', limit: 3 });
    expect(outcome.hits).toHaveLength(3);
    expect(received).toEqual([]);
    await graph.stop();
  });
});

describe('one address, one mailbox', () => {
  it('refuses an address already connected through another provider', async () => {
    const h = await startHarness();
    const key = Buffer.from(TEST_KEY, 'base64');
    expect(() => h.store.upsertMailbox(key, { provider: 'microsoft', address: 'owner@example.com', oauthClient: 'outlook', refreshToken: 'r', scopes: [] })).toThrow(/another provider/);
    await h.close();
  });
});

describe('an Outlook mailbox over MCP', () => {
  let h: Harness;
  beforeEach(async () => { h = await startHarness(); });
  afterEach(() => h.close());

  it('searches, reads and withholds exactly as a Gmail mailbox does', async () => {
    h.graph.messages = [
      { id: `long-${'a'.repeat(350)}`, subject: 'Quarterly plan', html: '<p>Ship it</p>', received: '2026-10-02T00:00:00Z' },
      { id: 'reset', subject: 'Reset your password', text: 'Click to reset your password', received: '2026-10-01T00:00:00Z' },
    ];
    h.store.addGrant(h.owner.id, h.microsoftMailboxId, 'read');
    const client = await h.connect(h.owner.token);
    const listed = await h.call(client, 'list_mailboxes');
    expect(listed.text).toContain('microsoft');
    const found = await h.call(client, 'search', { mailbox: h.microsoftMailboxId });
    expect(found.data.messages.map((message: { subject: string }) => message.subject)).toEqual(['Quarterly plan']);
    const read = await h.call(client, 'get_message', { mailbox: h.microsoftMailboxId, message_id: found.data.messages[0].id });
    expect(read.data.body).toContain('Ship it');
    const withheld = await h.call(client, 'get_message', { mailbox: h.microsoftMailboxId, message_id: 'reset' });
    expect(withheld.data).toEqual({ messages: [] });
    expect(withheld.meta.someWithheld).toBe(true);
    h.graph.messages.push({ id: 'p', conversationId: 'cp', text: 'x', embedded: { subject: 's' } });
    h.graph.hideEmbedded = true;
    const thread = await h.call(client, 'get_thread', { mailbox: h.microsoftMailboxId, thread_id: 'cp' });
    expect(thread.meta.someWithheld).toBe(true);
    expect(h.graph.tokenRequests[0]?.get('grant_type')).toBe('refresh_token');
  });

  it('audits excluded thread rows without exposing their details', async () => {
    h.graph.messages = [
      { id: 'inbox', conversationId: 'c5', text: 'ordinary' },
      { id: 'junk', conversationId: 'c5', folder: 'junkemail', text: 'junk body' },
    ];
    h.store.addGrant(h.owner.id, h.microsoftMailboxId, 'read');
    const client = await h.connect(h.owner.token);
    const thread = await h.call(client, 'get_thread', { mailbox: h.microsoftMailboxId, thread_id: 'c5' });
    expect(thread.data.messages.map((message: { id: string }) => message.id)).toEqual(['inbox']);
    expect(thread.meta.someWithheld).toBe(true);
    const audit = h.store.tailAudit(1).at(-1);
    expect(audit).toMatchObject({ tool: 'get_thread', messageIds: ['inbox'], blockedCount: 1 });
    expect(audit?.query).toMatch(/^sha256:/);
  });
});
