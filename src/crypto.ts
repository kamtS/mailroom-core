import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
/** Random 32-byte keys have about 31 distinct bytes; below this is a typed-in or patterned value. */
const MIN_DISTINCT_BYTES = 16;
const CANARY_PLAINTEXT = 'mailroom-key-check';
const CANARY_AAD = 'meta:key-canary';

export class KeyError extends Error {
  override name = 'KeyError';
}

/**
 * Decodes and validates MAILROOM_ENCRYPTION_KEY. Accepts 32 bytes as 64 hex
 * characters or base64. Error messages never echo the value.
 */
export function parseEncryptionKey(value: string | undefined): Buffer {
  const hint = 'Generate one with: openssl rand -base64 32';
  if (!value) throw new KeyError(`MAILROOM_ENCRYPTION_KEY is not set. ${hint}`);
  const trimmed = value.trim();
  let key: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    key = Buffer.from(trimmed, 'hex');
  } else if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(trimmed)) {
    key = Buffer.from(trimmed, 'base64');
  } else {
    throw new KeyError(`MAILROOM_ENCRYPTION_KEY is not valid base64 or hex. ${hint}`);
  }
  if (key.length !== KEY_BYTES) {
    throw new KeyError(`MAILROOM_ENCRYPTION_KEY must decode to exactly ${KEY_BYTES} bytes. ${hint}`);
  }
  if (new Set(key).size < MIN_DISTINCT_BYTES) {
    throw new KeyError(`MAILROOM_ENCRYPTION_KEY is too weak (not random enough). ${hint}`);
  }
  return key;
}

/** AES-256-GCM. `aad` binds a ciphertext to its row so values cannot be swapped between mailboxes. */
export function encrypt(key: Buffer, plaintext: string, aad: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return `${VERSION}:${Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64')}`;
}

export function decrypt(key: Buffer, encoded: string, aad: string): string {
  const [version, payload] = encoded.split(':');
  if (version !== VERSION || !payload) throw new KeyError('Unsupported ciphertext format.');
  const raw = Buffer.from(payload, 'base64');
  if (raw.length < IV_BYTES + TAG_BYTES) throw new KeyError('Ciphertext is truncated.');
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_BYTES));
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  try {
    return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
  } catch {
    throw new KeyError('Decryption failed: wrong MAILROOM_ENCRYPTION_KEY or corrupted data.');
  }
}

export function makeKeyCanary(key: Buffer): string {
  return encrypt(key, CANARY_PLAINTEXT, CANARY_AAD);
}

/** Throws KeyError unless `key` is the key this database was initialised with. */
export function verifyKeyCanary(key: Buffer, canary: string): void {
  if (decrypt(key, canary, CANARY_AAD) !== CANARY_PLAINTEXT) {
    throw new KeyError('Key check failed: MAILROOM_ENCRYPTION_KEY does not match this database.');
  }
}
