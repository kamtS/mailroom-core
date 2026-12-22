import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { request } from 'node:http';
import { registerMailbox } from '../src/cli/register-mailbox.js';
import { connectorFor } from '../src/providers/connectors.js';
import { ProviderError } from '../src/core/types.js';
import { GMAIL_READONLY_SCOPE, assertReadOnlyScopes, codeFromPastedInput, runLoopbackFlow, runManualFlow } from '../src/providers/gmail/oauth.js';
import { Store } from '../src/store/store.js';
import { randomBytes } from 'node:crypto';
import { FakeGmail } from './helpers/fake-gmail.js';

const client = { clientId: 'cid', clientSecret: 'csecret' };
let gmail: FakeGmail;

beforeEach(async () => {
  gmail = new FakeGmail();
  await gmail.start();
});

afterEach(async () => {
  await gmail.stop();
});

function flow(respond: (url: URL) => string | Promise<string>) {
  return runLoopbackFlow({
    client,
    endpoints: gmail.endpoints,
    timeoutMs: 3000,
    onAuthUrl: (raw) => {
      void (async () => {
        const url = new URL(raw);
        await fetch(await respond(url)).then((res) => res.text()).catch(() => undefined);
      })();
    },
  });
}

describe('loopback OAuth flow', () => {
  it('requests only gmail.readonly, offline, with consent, PKCE and state', async () => {
    let auth!: URL;
    const result = await flow((url) => {
      auth = url;
      return `${url.searchParams.get('redirect_uri')}?code=abc&state=${url.searchParams.get('state')}`;
    });
    expect(auth.searchParams.get('scope')).toBe(GMAIL_READONLY_SCOPE);
    expect(auth.searchParams.get('access_type')).toBe('offline');
    expect(auth.searchParams.get('prompt')).toBe('consent');
    expect(auth.searchParams.get('code_challenge_method')).toBe('S256');
    expect(auth.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);

    const exchange = gmail.state.tokenRequests[0] as URLSearchParams;
    const verifier = exchange.get('code_verifier') as string;
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(auth.searchParams.get('code_challenge'));
    expect(result.refreshToken).toBe('refresh-from-code');
  });

  it('ignores a forged state, keeps waiting, and still completes (poc2)', async () => {
    const result = await flow(async (url) => {
      const redirect = url.searchParams.get('redirect_uri') as string;
      const forged = await fetch(`${redirect}?code=stolen&state=forged`);
      expect(forged.status).toBe(400);
      return `${redirect}?code=abc&state=${url.searchParams.get('state')}`;
    });
    expect(result.refreshToken).toBe('refresh-from-code');
    expect(gmail.state.tokenRequests).toHaveLength(1);
    expect(gmail.state.tokenRequests[0]?.get('code')).toBe('abc');
  });

  it('never exchanges a code carrying a forged state', async () => {
    await expect(
      runLoopbackFlow({
        client,
        endpoints: gmail.endpoints,
        timeoutMs: 200,
        onAuthUrl: (raw) => void fetch(`${new URL(raw).searchParams.get('redirect_uri')}?code=abc&state=forged`).catch(() => undefined),
      }),
    ).rejects.toThrow(/Timed out/);
    expect(gmail.state.tokenRequests).toHaveLength(0);
  });

  it.each(['//', '/callback?state=wrong', '/%', '/other'])('survives a junk request to %s', async (path) => {
    const result = await flow(async (url) => {
      const redirect = new URL(url.searchParams.get('redirect_uri') as string);
      await new Promise<void>((done) => {
        const req = request({ host: '127.0.0.1', port: redirect.port, path }, (res) => {
          res.resume();
          res.on('end', done);
        });
        req.on('error', () => done());
        req.end();
      });
      return `${redirect}?code=abc&state=${url.searchParams.get('state')}`;
    });
    expect(result.refreshToken).toBe('refresh-from-code');
  });

  it('rejects a user cancellation', async () => {
    await expect(flow((url) => `${url.searchParams.get('redirect_uri')}?error=access_denied&state=${url.searchParams.get('state')}`)).rejects.toThrow(/refused or cancelled/);
  });

  it('refuses a grant wider than read-only', async () => {
    gmail.state.tokenScope = 'https://mail.google.com/';
    await expect(flow((url) => `${url.searchParams.get('redirect_uri')}?code=abc&state=${url.searchParams.get('state')}`)).rejects.toMatchObject({ code: 'scope_violation' });
    expect(gmail.state.revoked).toEqual(['refresh-from-code']);
  });

  it('keeps the excess-scope error free of upstream values', () => {
    const error = (() => {
      try {
        assertReadOnlyScopes(`${GMAIL_READONLY_SCOPE} https://attacker.example/scope`);
      } catch (err) {
        return err as ProviderError;
      }
      return null;
    })();
    expect(error).toBeInstanceOf(ProviderError);
    expect(error?.message).toBe('Token carries scopes wider than read-only.');
  });

  it('a successful grant revokes nothing', async () => {
    await flow((url) => `${url.searchParams.get('redirect_uri')}?code=abc&state=${url.searchParams.get('state')}`);
    expect(gmail.state.revoked).toEqual([]);
  });
});

describe('headless flow', () => {
  const run = (paste: (url: URL) => string) => {
    let auth!: URL;
    return runManualFlow({
      client,
      endpoints: gmail.endpoints,
      onAuthUrl: (raw) => {
        auth = new URL(raw);
      },
      readInput: async () => paste(auth),
    });
  };

  it('completes from a pasted redirect URL, with PKCE and offline consent', async () => {
    let auth!: URL;
    const result = await run((url) => {
      auth = url;
      return `  ${url.searchParams.get('redirect_uri')}?state=${url.searchParams.get('state')}&code=4/0Aabc&scope=x\n`;
    });
    expect(result.refreshToken).toBe('refresh-from-code');
    const exchange = gmail.state.tokenRequests[0] as URLSearchParams;
    expect(exchange.get('code')).toBe('4/0Aabc');
    expect(exchange.get('redirect_uri')).toBe(auth.searchParams.get('redirect_uri'));
    expect(createHash('sha256').update(exchange.get('code_verifier') as string).digest('base64url')).toBe(auth.searchParams.get('code_challenge'));
    expect(auth.searchParams.get('access_type')).toBe('offline');
    expect(auth.searchParams.get('prompt')).toBe('consent');
    expect(auth.searchParams.get('scope')).toBe(GMAIL_READONLY_SCOPE);
  });

  it('completes from a pasted bare code', async () => {
    await run(() => '4/0AbareCode_xyz');
    expect(gmail.state.tokenRequests[0]?.get('code')).toBe('4/0AbareCode_xyz');
  });

  it('refuses a pasted URL from another sign-in', async () => {
    await expect(run((url) => `${url.searchParams.get('redirect_uri')}?state=other&code=abc`)).rejects.toThrow(/state mismatch/i);
    expect(gmail.state.tokenRequests).toHaveLength(0);
  });

  it('refuses excess scope and revokes', async () => {
    gmail.state.tokenScope = 'https://www.googleapis.com/auth/gmail.modify';
    await expect(run(() => '4/0AbareCode_xyz')).rejects.toMatchObject({ code: 'scope_violation' });
    expect(gmail.state.revoked).toHaveLength(1);
  });

  it('reports a cancelled sign-in, garbage, and a URL with no code', () => {
    expect(() => codeFromPastedInput('http://127.0.0.1:1/callback?state=s&error=access_denied', 's')).toThrow(/refused or cancelled/);
    expect(() => codeFromPastedInput('not a code', 's')).toThrow(/does not look like/);
    expect(() => codeFromPastedInput('http://127.0.0.1:1/callback?state=s', 's')).toThrow(/no authorization code/);
  });
});

describe('registerMailbox', () => {
  it.each([false, true])('wrong account cleanup preserves connected inbox grants (connected=%s)', async connected => {
    const key = randomBytes(32), store = new Store(':memory:'); store.initialiseKey(key);
    try {
      const target = store.upsertMailbox(key, { provider: 'gmail', address: 'target@example.com', oauthClient: 'default', refreshToken: 'target-token', scopes: [GMAIL_READONLY_SCOPE] });
      if (connected) store.upsertMailbox(key, { provider: 'gmail', address: 'owner@example.com', oauthClient: 'default', refreshToken: 'existing-owner-token', scopes: [GMAIL_READONLY_SCOPE] });
      gmail.state.accessTokens.set('wrong-account-access', 'new-consent');
      await expect(registerMailbox(store, key, 'default', connectorFor({ clientId: 'c', clientSecret: 's' }, { endpoints: gmail.endpoints }), { refreshToken: 'new-consent', accessToken: 'wrong-account-access', scopes: [GMAIL_READONLY_SCOPE], expiresIn: 3600 }, { mailboxId: target.id, capabilities: ['read', 'send'] })).rejects.toThrow(connected ? /different connected inbox/ : /does not match/);
      expect(gmail.state.revoked).toEqual(connected ? [] : ['new-consent']);
      expect(store.getRefreshToken(key, target.id)).toBe('target-token');
      if (connected) expect(store.getRefreshToken(key, store.getMailbox('owner@example.com')!.id)).toBe('existing-owner-token');
    } finally { store.close(); }
  });
  it('identifies the account and stores the token encrypted', async () => {
    const key = randomBytes(32);
    const store = new Store(':memory:');
    store.initialiseKey(key);
    const access = 'access-from-flow';
    gmail.state.accessTokens.set(access, 'refresh-from-code');
    const record = await registerMailbox(store, key, 'acme', connectorFor({ clientId: 'c', clientSecret: 's' }, { endpoints: gmail.endpoints }), { refreshToken: 'refresh-from-code', accessToken: access, expiresIn: 3600, scopes: [GMAIL_READONLY_SCOPE] });
    expect(record).toMatchObject({ address: 'owner@example.com', oauthClient: 'acme', scopes: [GMAIL_READONLY_SCOPE] });
    expect(store.getRefreshToken(key, record.id)).toBe('refresh-from-code');
    expect(JSON.stringify(store.db.prepare('SELECT * FROM mailboxes').all())).not.toContain('refresh-from-code');
    store.close();
  });
});
