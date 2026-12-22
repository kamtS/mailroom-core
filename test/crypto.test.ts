import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KeyError, decrypt, encrypt, parseEncryptionKey } from '../src/crypto.js';
import { Store } from '../src/store/store.js';

const key = randomBytes(32);

describe('encryption', () => {
  it('round trips and produces distinct ciphertexts', () => {
    const a = encrypt(key, 'refresh-token', 'mailbox:1');
    const b = encrypt(key, 'refresh-token', 'mailbox:1');
    expect(a).not.toBe(b);
    expect(a).not.toContain('refresh-token');
    expect(decrypt(key, a, 'mailbox:1')).toBe('refresh-token');
  });

  it('refuses the wrong key, a tampered value, and a value moved to another row', () => {
    const value = encrypt(key, 'secret', 'mailbox:1');
    expect(() => decrypt(randomBytes(32), value, 'mailbox:1')).toThrow(KeyError);
    expect(() => decrypt(key, value, 'mailbox:2')).toThrow(KeyError);
    const raw = Buffer.from(value.slice(3), 'base64');
    raw[raw.length - 1]! ^= 1;
    expect(() => decrypt(key, `v1:${raw.toString('base64')}`, 'mailbox:1')).toThrow(KeyError);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['short', randomBytes(16).toString('base64')],
    ['long', randomBytes(48).toString('base64')],
    ['all zero', Buffer.alloc(32).toString('base64')],
    ['repeating pattern', Buffer.alloc(32, 'abcd').toString('base64')],
    ['not encoded', 'correct horse battery staple!!'],
  ])('rejects a %s key without echoing it', (_label, value) => {
    let message = '';
    try {
      parseEncryptionKey(value);
    } catch (err) {
      expect(err).toBeInstanceOf(KeyError);
      message = (err as Error).message;
    }
    expect(message).not.toBe('');
    if (value) expect(message).not.toContain(value);
  });

  it('accepts base64 and hex forms of a strong key', () => {
    expect(parseEncryptionKey(key.toString('base64')).equals(key)).toBe(true);
    expect(parseEncryptionKey(key.toString('hex')).equals(key)).toBe(true);
  });

  it('stores refresh tokens encrypted and detects the wrong key at open', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mailroom-crypto-'));
    const store = new Store(join(dir, 'm.db'));
    store.initialiseKey(key);
    const mailbox = store.upsertMailbox(key, { provider: 'gmail', address: 'a@example.com', oauthClient: 'default', refreshToken: 'plain-refresh', scopes: ['s'] });
    const row = store.db.prepare('SELECT refresh_token_enc FROM mailboxes').get() as { refresh_token_enc: string };
    expect(row.refresh_token_enc).not.toContain('plain-refresh');
    expect(store.getRefreshToken(key, mailbox.id)).toBe('plain-refresh');
    expect(() => store.verifyKey(randomBytes(32))).toThrow(KeyError);
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
