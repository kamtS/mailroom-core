import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { ownerHash } from '../src/dashboard/owner.js';

it('creates an exclusive private owner key outside the repo and prints only its hash', () => {
  const root = resolve(import.meta.dirname, '..');
  const dir = mkdtempSync(join(tmpdir(), 'mailroom-owner-key-'));
  const destination = join(dir, 'owner-key.txt');
  const run = (path: string) => spawnSync(process.execPath, [join(root, 'dist/cli/index.js'), 'owner-key', path], { encoding: 'utf8' });
  try {
    const result = run(destination); expect(result.status).toBe(0);
    const token = readFileSync(destination, 'utf8').trim();
    expect(token).toMatch(/^mro_[\w-]{43}$/); expect(statSync(destination).mode & 0o777).toBe(0o600);
    expect(result.stdout).not.toContain(token); expect(result.stdout).toContain('MAILROOM_OWNER_TOKEN_HASH=' + ownerHash(token));
    expect(run(destination).status).toBe(1); expect(readFileSync(destination, 'utf8').trim()).toBe(token);
    const forbidden = join(root, 'dashboard-owner-key-test.txt');
    expect(run(forbidden).status).toBe(1); expect(existsSync(forbidden)).toBe(false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
