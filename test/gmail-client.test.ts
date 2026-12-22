import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProviderError, RequestAborted } from '../src/core/types.js';
import { GmailClient, RefreshingTokenSource } from '../src/providers/gmail/client.js';
import { GMAIL_READONLY_SCOPE, assertReadOnlyScopes } from '../src/providers/gmail/oauth.js';
import { GmailProvider, renderGmailQuery } from '../src/providers/gmail/provider.js';
import { parseQuery } from '../src/core/query.js';
import { FakeGmail } from './helpers/fake-gmail.js';

let gmail: FakeGmail;
let refreshToken: string;
let now: number;
let sleeps: number[];

function source(): RefreshingTokenSource {
  return new RefreshingTokenSource({
    tokenUrl: gmail.endpoints.tokenUrl,
    client: { clientId: 'cid', clientSecret: 'csecret' },
    getRefreshToken: () => refreshToken,
    onRotated: (token) => {
      refreshToken = token;
    },
    now: () => now,
  });
}

function provider(tokens = source(), maxRetries?: number): GmailProvider {
  return new GmailProvider(
    new GmailClient({
      baseUrl: gmail.endpoints.apiBaseUrl,
      tokens,
      maxRetries,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    }),
  );
}

beforeEach(async () => {
  gmail = new FakeGmail();
  await gmail.start();
  refreshToken = 'refresh-1';
  now = 1_000_000;
  sleeps = [];
});

afterEach(async () => {
  await gmail.stop();
});

describe('token refresh', () => {
  it('sends the stored refresh token and caches the access token', async () => {
    const p = provider();
    await p.getAccountAddress();
    await p.getAccountAddress();
    expect(gmail.state.tokenRequests).toHaveLength(1);
    const params = gmail.state.tokenRequests[0] as URLSearchParams;
    expect(params.get('grant_type')).toBe('refresh_token');
    expect(params.get('refresh_token')).toBe('refresh-1');
  });

  it('refreshes after expiry', async () => {
    const p = provider();
    await p.getAccountAddress();
    now += 3_600_000;
    await p.getAccountAddress();
    expect(gmail.state.tokenRequests).toHaveLength(2);
  });

  it('refreshes once and retries on a 401', async () => {
    const p = provider();
    await p.getAccountAddress();
    gmail.state.rejectAccessToken = 'access-1';
    await expect(p.getAccountAddress()).resolves.toBe('owner@example.com');
    expect(gmail.state.tokenRequests).toHaveLength(2);
  });

  it('collapses concurrent refreshes into one', async () => {
    const p = provider();
    await Promise.all([p.getAccountAddress(), p.getAccountAddress(), p.getAccountAddress()]);
    expect(gmail.state.tokenRequests).toHaveLength(1);
  });

  it('persists a rotated refresh token', async () => {
    gmail.state.rotateRefreshTo = 'refresh-2';
    await provider().getAccountAddress();
    expect(refreshToken).toBe('refresh-2');
  });

  it('reports a revoked grant as auth_expired', async () => {
    gmail.state.invalidGrant = true;
    await expect(provider().getAccountAddress()).rejects.toMatchObject({ code: 'auth_expired' });
  });

  it('reports an unreachable token endpoint as a provider error', async () => {
    const p = provider(
      new RefreshingTokenSource({ tokenUrl: 'http://127.0.0.1:1/token', client: { clientId: 'c', clientSecret: 's' }, getRefreshToken: () => 'r', onRotated: () => undefined }),
    );
    await expect(p.getAccountAddress()).rejects.toMatchObject({ code: 'upstream_error' });
  });

  it('refuses a refreshed token whose scope is wider than read-only', async () => {
    gmail.state.tokenScope = `${GMAIL_READONLY_SCOPE} https://www.googleapis.com/auth/gmail.send`;
    await expect(provider().getAccountAddress()).rejects.toMatchObject({ code: 'scope_violation' });
    expect(gmail.state.requests).toHaveLength(0);
  });
});

describe('missing scope', () => {
  it('treats a refresh response with no scope as a violation (poc2)', async () => {
    gmail.state.tokenScope = null;
    await expect(provider().getAccountAddress()).rejects.toMatchObject({ code: 'scope_violation' });
    expect(gmail.state.requests).toHaveLength(0);
  });
});

describe('scope check', () => {
  it('accepts read-only with identity scopes only', () => {
    expect(assertReadOnlyScopes(`${GMAIL_READONLY_SCOPE} openid email`)).toHaveLength(3);
  });

  it.each(['https://mail.google.com/', 'https://www.googleapis.com/auth/gmail.modify', 'https://www.googleapis.com/auth/gmail.send'])('refuses %s', (scope) => {
    expect(() => assertReadOnlyScopes(`${GMAIL_READONLY_SCOPE} ${scope}`)).toThrow(ProviderError);
  });

  it('refuses a token without gmail.readonly', () => {
    expect(() => assertReadOnlyScopes('openid email')).toThrow(ProviderError);
  });
});

describe('rate limits', () => {
  it('backs off and succeeds after 429s', async () => {
    gmail.state.failures.push({ status: 429 }, { status: 429 }, { status: 429 });
    await expect(provider().getAccountAddress()).resolves.toBe('owner@example.com');
    expect(sleeps).toHaveLength(3);
  });

  it('grows the delay exponentially', async () => {
    gmail.state.failures.push(...Array.from({ length: 4 }, () => ({ status: 429 })));
    await provider().getAccountAddress();
    // Jitter sits between half and all of each ceiling (500, 1000, 2000, 4000).
    expect(sleeps[0]).toBeLessThanOrEqual(500);
    expect(sleeps[3]).toBeGreaterThanOrEqual(2000);
  });

  it('honours Retry-After', async () => {
    gmail.state.failures.push({ status: 429, headers: { 'retry-after': '7' } });
    await provider().getAccountAddress();
    expect(sleeps).toEqual([7000]);
  });

  it.each(['rateLimitExceeded', 'userRateLimitExceeded'])('retries 403 %s', async (reason) => {
    gmail.state.failures.push({ status: 403, body: { error: { errors: [{ reason }] } } });
    await expect(provider().getAccountAddress()).resolves.toBe('owner@example.com');
    expect(sleeps).toHaveLength(1);
  });

  function client(): GmailClient {
    return new GmailClient({
      baseUrl: gmail.endpoints.apiBaseUrl,
      tokens: source(),
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
  }

  it.each(['rateLimitExceeded', 'userRateLimitExceeded'])('stops a signaled 403 %s after one retry', async (reason) => {
    const failure = { status: 403, body: { error: { errors: [{ reason }] } } };
    gmail.state.failures.push(failure, failure);
    await expect(client().get('profile', {}, new AbortController().signal)).rejects.toMatchObject({ code: 'rate_limited', status: 403 });
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toBeLessThanOrEqual(500);
  });

  it('still recovers from one signaled 403 quota error', async () => {
    gmail.state.failures.push({ status: 403, body: { error: { errors: [{ reason: 'rateLimitExceeded' }] } } });
    await expect(client().get<{ emailAddress: string }>('profile', {}, new AbortController().signal)).resolves.toMatchObject({ emailAddress: 'owner@example.com' });
    expect(sleeps).toHaveLength(1);
  });

  it('still backs off a signaled 429', async () => {
    gmail.state.failures.push({ status: 429 });
    await expect(client().get('profile', {}, new AbortController().signal)).resolves.toMatchObject({ emailAddress: 'owner@example.com' });
    expect(sleeps).toHaveLength(1);
  });

  it('does not retry other 403s, and surfaces no upstream text', async () => {
    gmail.state.failures.push({ status: 403, body: { error: { errors: [{ reason: 'domainPolicy' }], message: 'UPSTREAM-DETAIL' } } });
    const error = await provider().getAccountAddress().catch((err: Error) => err);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as Error).message).not.toContain('UPSTREAM-DETAIL');
    expect(sleeps).toHaveLength(0);
  });

  it('leaves a backoff as soon as the caller stops waiting', async () => {
    gmail.state.failures.push({ status: 429 });
    const stopping = new AbortController();
    const client = new GmailClient({ baseUrl: gmail.endpoints.apiBaseUrl, tokens: source(), sleep: () => new Promise(() => undefined) });
    const read = client.get('profile', {}, stopping.signal);
    setTimeout(() => stopping.abort(), 20);
    await expect(read).rejects.toBeInstanceOf(RequestAborted);
  });

  it('abandons a slow response when the caller stops waiting', async () => {
    gmail.state.delayMs = 5_000;
    const stopping = new AbortController();
    const read = new GmailClient({ baseUrl: gmail.endpoints.apiBaseUrl, tokens: source() }).get('profile', {}, stopping.signal);
    setTimeout(() => stopping.abort(), 20);
    await expect(read).rejects.toBeInstanceOf(RequestAborted);
    gmail.state.delayMs = 0;
  });

  it('gives up after the retry budget', async () => {
    gmail.state.failures.push(...Array.from({ length: 10 }, () => ({ status: 429 })));
    await expect(provider(undefined, 2).getAccountAddress()).rejects.toMatchObject({ code: 'rate_limited' });
    expect(sleeps).toHaveLength(2);
  });
});

describe('query rendering', () => {
  it('renders the neutral language into Gmail syntax', () => {
    const rendered = renderGmailQuery(parseQuery('from:alice@example.com subject:"Q3 plan" after:2026-01-02 is:unread has:attachment budget'));
    expect(rendered).toContain('from:"alice@example.com"');
    expect(rendered).toContain('subject:"Q3 plan"');
    expect(rendered).toContain(`after:${Date.UTC(2026, 0, 2) / 1000}`);
    expect(rendered).toContain('is:unread');
    expect(rendered).toContain('has:attachment');
    expect(rendered).toContain('"budget"');
  });

  it('cannot be used to inject Gmail operators', () => {
    expect(renderGmailQuery(parseQuery('in:trash'))).toBe('"in:trash"');
    expect(renderGmailQuery({ text: ['a" OR in:spam "b'] })).toBe('"a  OR in:spam  b"');
  });

  it('rejects a malformed date, or one that would roll over', () => {
    expect(() => parseQuery('after:yesterday')).toThrow(/YYYY-MM-DD/);
    expect(() => parseQuery('after:2026-02-31')).toThrow(/YYYY-MM-DD/);
    expect(() => parseQuery('before:2026-13-01')).toThrow(/YYYY-MM-DD/);
  });

  it('keeps a quoted value on one line', () => {
    expect(renderGmailQuery(parseQuery('label:"a\nb"'))).toBe('label:"a b"');
  });
});
