import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_KEY } from './helpers/harness.js';

const root = resolve(import.meta.dirname, '..');
const bin = join(root, 'dist/cli/index.js');
let home: string;

function cli(args: string[], env: Record<string, string> = {}) {
  const base: Record<string, string> = { PATH: process.env.PATH ?? '', MAILROOM_HOME: home, MAILROOM_ENCRYPTION_KEY: TEST_KEY, ...env };
  const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', bin, ...args], { env: base, encoding: 'utf8' });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

beforeAll(() => {
  execFileSync(join(root, 'node_modules/.bin/tsc'), ['-p', 'tsconfig.build.json'], { cwd: root });
  home = mkdtempSync(join(tmpdir(), 'mailroom-cli-'));
}, 60_000);

afterAll(() => {
  rmSync(home, { recursive: true, force: true });
});

describe('mailroom CLI', () => {
  let token = '';

  it('refuses init without a strong key', () => {
    const missing = cli(['init'], { MAILROOM_ENCRYPTION_KEY: '' });
    expect(missing.code).toBe(1);
    expect(missing.err).toMatch(/not set/);
    expect(cli(['init'], { MAILROOM_ENCRYPTION_KEY: 'weak' }).code).toBe(1);
  });

  it('initialises with private file modes', () => {
    expect(cli(['init']).code).toBe(0);
    expect(statSync(join(home, 'mailroom.db')).mode & 0o077).toBe(0);
    expect(statSync(join(home, 'config.json')).mode & 0o077).toBe(0);
    expect(statSync(home).mode & 0o077).toBe(0);
    for (const sidecar of ['mailroom.db-wal', 'mailroom.db-shm']) {
      const path = join(home, sidecar);
      if (existsSync(path)) expect(statSync(path).mode & 0o077).toBe(0);
    }
    expect(cli(['init']).out).toMatch(/Already initialised/);
  });

  it('adds an Outlook mailbox through --provider outlook or graph, read-only only', () => {
    const ms = { MICROSOFT_CLIENT_ID: 'fictional-ms-client', MICROSOFT_TENANT_ID: 'organizations', GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 's' };
    for (const provider of ['outlook', 'graph']) {
      // Headless with no stdin: prints the sign-in URL, then stops at the paste prompt. Nothing reaches Microsoft.
      const run = cli(['mailbox', 'add', '--provider', provider, '--headless'], ms);
      expect(run.code).toBe(1);
      const url = new URL(run.out.match(/https:\/\/login\.microsoftonline\.com\S+/)![0]);
      expect(url.pathname).toBe('/organizations/oauth2/v2.0/authorize');
      expect(url.searchParams.get('client_id')).toBe('fictional-ms-client');
      expect(url.searchParams.get('scope')).toBe('https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/User.Read offline_access');
      expect(url.searchParams.get('redirect_uri')).toMatch(/^http:\/\/localhost:\d+\/callback$/);
      expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    }
    expect(cli(['mailbox', 'add', '--provider', 'outlook', '--capabilities', 'read,send', '--headless'], ms).err).toMatch(/mailbox upgrade/);
    expect(cli(['mailbox', 'add', '--provider', 'outlook', '--oauth-client', 'default', '--headless'], ms).err).toMatch(/is a Google client/);
    expect(cli(['mailbox', 'add', '--provider', 'outlook', '--headless']).err).toMatch(/MICROSOFT_CLIENT_ID/);
    expect(cli(['mailbox', 'add', '--provider', 'constructor', '--headless'], ms).err).toMatch(/Unsupported provider/);
  });

  it('tightens a data directory that already existed with open permissions', () => {
    const parent = mkdtempSync(join(tmpdir(), 'mailroom-open-'));
    const open = join(parent, 'home');
    mkdirSync(open);
    chmodSync(open, 0o755);
    const saved = home;
    home = open;
    expect(cli(['init']).code).toBe(0);
    home = saved;
    expect(statSync(open).mode & 0o077).toBe(0);
    rmSync(parent, { recursive: true, force: true });
  });

  it('refuses a different key against an existing database', () => {
    const other = Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 53 + 7) % 256)).toString('base64');
    expect(cli(['init'], { MAILROOM_ENCRYPTION_KEY: other }).code).toBe(1);
  });

  it('refuses to serve with no clients', () => {
    const result = cli(['serve'], { MAILROOM_PORT: '0' });
    expect(result.code).toBe(1);
    expect(result.err).toMatch(/No client credentials/);
  });

  it('adds a client, shows the token once, and lists without it', () => {
    const result = cli(['client', 'add', 'agent']);
    expect(result.code).toBe(0);
    token = /mr_[0-9a-f]{16}_[\w-]{43}/.exec(result.out)?.[0] as string;
    expect(token).toBeDefined();
    const list = cli(['client', 'list']);
    expect(list.out).toContain('agent');
    expect(list.out).not.toContain(token);
  });

  it('starts as a real process and serves MCP', async () => {
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', bin, 'serve'], {
      env: { PATH: process.env.PATH ?? '', MAILROOM_HOME: home, MAILROOM_ENCRYPTION_KEY: TEST_KEY, MAILROOM_PORT: '0' },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    try {
      const port = await new Promise<number>((done, fail) => {
        child.stderr.on('data', (chunk: Buffer) => {
          const match = /"event":"server\.listening".*"port":(\d+)/.exec(chunk.toString());
          if (match) done(Number(match[1]));
        });
        child.once('exit', () => fail(new Error('server exited')));
      });
      expect(await (await fetch(`http://127.0.0.1:${port}/healthz`)).json()).toEqual({ status: 'ok' });
      const client = new Client({ name: 'cli-test', version: '1' });
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
      expect((await client.listTools()).tools).toHaveLength(6);
      await client.close();
    } finally {
      child.kill('SIGTERM');
      await new Promise((done) => child.once('exit', done));
    }
    expect(child.exitCode).toBe(0);
  });

  it('shows audit rows from the served process, with no secrets', () => {
    const result = cli(['audit', 'tail', '-n', '5']);
    expect(result.code).toBe(0);
    expect(result.out).not.toContain(token);
  });

  it('refuses a mailbox add with no OAuth client configured', () => {
    const result = cli(['mailbox', 'add']);
    expect(result.code).toBe(1);
    expect(result.err).toMatch(/not configured/);
  });

  it('headless add fails clearly when stdin closes, storing nothing', () => {
    const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', bin, 'mailbox', 'add', '--headless'], {
      env: { PATH: process.env.PATH ?? '', MAILROOM_HOME: home, MAILROOM_ENCRYPTION_KEY: TEST_KEY, GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'csecret' },
      encoding: 'utf8',
      input: '',
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('accounts.google.com');
    expect(result.stdout).toContain('code_challenge_method=S256');
    expect(result.stderr).toMatch(/No input received/);
    expect(cli(['mailbox', 'list']).out).toContain('(none)');
  });

  it('headless add refuses a pasted URL with the wrong state, without contacting Google', () => {
    const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', bin, 'mailbox', 'add', '--headless'], {
      env: { PATH: process.env.PATH ?? '', MAILROOM_HOME: home, MAILROOM_ENCRYPTION_KEY: TEST_KEY, GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'csecret' },
      encoding: 'utf8',
      input: 'http://127.0.0.1:50000/callback?state=wrong&code=abc\n',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/state mismatch/i);
  });

  it('reports the default rule list', () => {
    expect(cli(['rules', 'list']).out).toContain('password-reset-subject');
  });

  it('revokes a client', () => {
    expect(cli(['client', 'revoke', 'agent']).code).toBe(0);
    expect(cli(['client', 'list']).out).toContain('revoked');
    expect(cli(['serve'], { MAILROOM_PORT: '0' }).err).toMatch(/No client credentials/);
  });
});

describe('grants and rules through the CLI', () => {
  // `mailbox add` needs Google, so seed a mailbox directly and drive the rest by CLI.
  let mailboxHome: string;

  const run = (args: string[]) => {
    const saved = home;
    home = mailboxHome;
    try {
      return cli(args);
    } finally {
      home = saved;
    }
  };

  beforeAll(async () => {
    mailboxHome = mkdtempSync(join(tmpdir(), 'mailroom-cli2-'));
    const saved = home;
    home = mailboxHome;
    cli(['init']);
    home = saved;
    const { Store } = await import('../src/store/store.js');
    const { parseEncryptionKey } = await import('../src/crypto.js');
    const store = new Store(join(mailboxHome, 'mailroom.db'));
    store.upsertMailbox(parseEncryptionKey(TEST_KEY), { provider: 'gmail', address: 'owner@example.com', oauthClient: 'default', refreshToken: 'r', scopes: ['https://www.googleapis.com/auth/gmail.readonly'] });
    store.close();
    run(['client', 'add', 'agent']);
  });

  afterAll(() => {
    rmSync(mailboxHome, { recursive: true, force: true });
  });

  it('grants read and refuses write capabilities clearly', () => {
    expect(run(['grant', 'add', 'agent', 'owner@example.com']).code).toBe(0);
    expect(run(['grant', 'list']).out).toContain('read');
    const refused = run(['grant', 'add', 'agent', 'owner@example.com', '--capability', 'send']);
    expect(refused.code).toBe(1);
    expect(refused.err).toMatch(/consent unavailable|does not allow/);
    expect(run(['grant', 'remove', 'agent', 'owner@example.com']).code).toBe(0);
    expect(run(['grant', 'list']).out).toContain('(none)');
  });

  it('tunes rules per mailbox', () => {
    const mailbox = 'owner@example.com';
    expect(run(['rules', 'disable', mailbox, 'password-reset-subject']).code).toBe(0);
    expect(run(['rules', 'list', mailbox]).out).toMatch(/password-reset-subject\tpassword_reset\tdisabled/);
    expect(run(['rules', 'enable', mailbox, 'password-reset-subject']).code).toBe(0);
    expect(run(['rules', 'disable', mailbox, 'nonsense']).code).toBe(1);
    expect(run(['rules', 'add', mailbox, '--id', 'hr', '--field', 'sender', '--pattern', '@hr\\.example$']).code).toBe(0);
    expect(run(['rules', 'add', mailbox, '--id', 'bad', '--field', 'sender', '--pattern', '(']).code).toBe(1);
    expect(run(['rules', 'add', mailbox, '--id', 'hr', '--field', 'sender', '--pattern', 'x']).code).toBe(1);
    expect(run(['rules', 'list', mailbox]).out).toContain('hr\tcustom');
    expect(run(['rules', 'remove', mailbox, 'hr']).code).toBe(0);
    expect(run(['rules', 'allow-sender', mailbox, '@Acme.com']).code).toBe(0);
    expect(run(['rules', 'list', mailbox]).out).toContain('@acme.com');
    expect(run(['rules', 'unallow-sender', mailbox, '@acme.com']).code).toBe(0);
    expect(run(['rules', 'filter', mailbox, 'off']).code).toBe(0);
    expect(run(['mailbox', 'list']).out).toContain('filter:OFF');
    expect(run(['rules', 'filter', mailbox, 'on']).code).toBe(0);
  });

  it('sets report options per mailbox', () => {
    const mailbox = 'owner@example.com';
    expect(run(['rules', 'report', mailbox, 'top-senders', 'off']).code).toBe(0);
    expect(run(['rules', 'report', mailbox, 'labels', 'system']).code).toBe(0);
    expect(run(['rules', 'list', mailbox]).out).toContain('Report: top senders off, labels system');
    expect(run(['rules', 'report', mailbox, 'nonsense', 'x']).code).toBe(1);
  });

  it('removes a mailbox', () => {
    expect(run(['mailbox', 'remove', 'owner@example.com']).code).toBe(0);
    expect(run(['mailbox', 'list']).out).toContain('(none)');
  });
});
