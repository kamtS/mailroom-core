import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = resolve(import.meta.dirname, '../src');

function sources(dir: string): string[] {
  return readdirSync(join(src, dir), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .map((file) => join(src, dir, file));
}

describe('provider neutrality', () => {
  it.each(['core', 'mcp', 'http', 'auth', 'store'])('nothing provider-specific appears in src/%s', (dir) => {
    for (const file of sources(dir)) {
      const content = readFileSync(file, 'utf8');
      expect(content, file).not.toMatch(/gmail/i);
      expect(content, file).not.toMatch(/imap/i);
      // Only core's sensitive-mail filter names Microsoft's security-alert sender domain.
      expect(content, file).not.toMatch(dir === 'core' ? /providers\/microsoft|MicrosoftProvider|GraphClient/ : /microsoft/i);
    }
  });
});

describe('read-only Outlook by construction', () => {
  it('the Graph client has no way to send anything but a GET', () => {
    const client = readFileSync(join(src, 'providers/microsoft/client.ts'), 'utf8');
    expect(client).not.toMatch(/method:/);
    expect(client).not.toMatch(/async (post|put|patch|delete)\b/i);
  });

  it('only Mail.Read and identity scopes are requested from Microsoft, and only read is mapped', () => {
    const oauth = readFileSync(join(src, 'providers/microsoft/oauth.ts'), 'utf8');
    expect(oauth).not.toMatch(/Mail\.(?:ReadWrite|Send)/);
    expect(oauth.match(/^const REQUESTED_SCOPES = .+$/m)?.[0].match(/\$\{[A-Z_]+\}/g)).toEqual(['${GRAPH_RESOURCE}', '${MAIL_READ_SCOPE}', '${GRAPH_RESOURCE}', '${USER_READ_SCOPE}']);
    expect(oauth).toMatch(/MICROSOFT_CAPABILITIES: readonly Capability\[\] = \['read'\];/);
  });

  it('the Outlook provider offers no writes', () => {
    for (const file of sources('providers/microsoft')) expect(readFileSync(file, 'utf8'), file).not.toMatch(/\bwrites\b|MailWrites/);
  });
});

describe('read-only IMAP by construction', () => {
  it('never calls mutating IMAP methods and always opens mailboxes read-only', () => {
    for (const file of sources('providers/imap')) {
      const content = readFileSync(file, 'utf8');
      expect(content, file).not.toMatch(/\b(?:messageFlagsSet|messageFlagsAdd|messageFlagsRemove|messageDelete|messageCopy|messageMove|mailboxCreate|mailboxRename|mailboxDelete|mailboxOpen|setFlagColor)\b/);
      expect(content, file).not.toMatch(/\.append\s*\(/);
    }
    const client = readFileSync(join(src, 'providers/imap/client.ts'), 'utf8');
    expect(client).toContain('getMailboxLock(path, { readOnly: true })');
    expect(client).toContain('doSTARTTLS: true');
    expect(client).toContain('if (!client.tls)');
  });
});

describe('bounded writes by construction', () => {
  it('isolates writes from read retry machinery', () => {
    const client = readFileSync(join(src, 'providers/gmail/client.ts'), 'utf8');
    const write = client.slice(client.indexOf('async write('), client.indexOf('/** A backoff'));
    expect(write).toContain('beforeEffect();'); expect(write).not.toMatch(/continue|this.pause|attempt/);
    expect(write).toContain("'drafts' | 'messages/send'");
  });
  it('rejects full scope rather than accepting arbitrary provider authority', () => {
    const scopes = readFileSync(join(src, 'providers/gmail/scopes.ts'), 'utf8');
    expect(scopes).not.toContain('https://mail.google.com/');
    expect(scopes).toContain('expected.includes(s)');
  });
});

describe('container image', () => {
  const dockerfile = readFileSync(resolve(src, '../Dockerfile'), 'utf8');

  it('pins every base image by digest', () => {
    const froms = dockerfile.match(/^FROM .+$/gm) ?? [];
    const external = froms.filter((line) => !/^FROM base\b/.test(line));
    expect(external.length).toBeGreaterThanOrEqual(2);
    for (const line of external) expect(line).toMatch(/^FROM node:22[\w.-]*@sha256:[0-9a-f]{64}/);
  });

  it('ends as uid 1000, with state in /data and the container bind', () => {
    expect(dockerfile).toMatch(/^USER 1000:1000$/m);
    expect(dockerfile).toContain('MAILROOM_HOME=/data');
    expect(dockerfile).toContain('MAILROOM_HOST=0.0.0.0');
    expect(dockerfile).toContain('MAILROOM_ALLOW_NON_LOOPBACK=1');
    expect(dockerfile.lastIndexOf('USER 1000:1000')).toBeLessThan(dockerfile.indexOf('CMD ["node", "--disable-warning'));
  });

  it('health-checks with node, not curl, and keeps secrets out of the context', () => {
    expect(dockerfile).toMatch(/HEALTHCHECK[\s\S]+\/healthz/);
    expect(dockerfile).not.toContain('curl');
    const ignore = readFileSync(resolve(src, '../.dockerignore'), 'utf8').split('\n');
    for (const entry of ['.env', '*.db', 'config.json', '.git', 'node_modules']) expect(ignore).toContain(entry);
  });
});
