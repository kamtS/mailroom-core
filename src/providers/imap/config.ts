import type { Capability } from '../../core/capabilities.js';

export const IMAP_READ_SCOPE = 'imap:read';

export interface ImapCredentials {
  host: string;
  port: number;
  /** True for implicit TLS (port 993); false requires STARTTLS (port 143). */
  secure: boolean;
  username: string;
  password: string;
  address: string;
}

export interface ImapCredentialsInput {
  host: string;
  port?: number;
  secure?: boolean;
  username: string;
  password: string;
  address?: string;
}

export class ImapConfigError extends Error {
  override name = 'ImapConfigError';
}

function hasControl(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

const HOST_PATTERN = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*|\[[0-9a-fA-F:]+\])$/;
const ADDRESS_PATTERN = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function validateImapCredentials(input: ImapCredentialsInput): ImapCredentials {
  const host = input.host.trim();
  if (!host || host.length > 253 || hasControl(host) || !HOST_PATTERN.test(host)) {
    throw new ImapConfigError('Invalid IMAP host.');
  }
  const secure = input.secure ?? true;
  const port = input.port ?? (secure ? 993 : 143);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ImapConfigError('IMAP port must be an integer between 1 and 65535.');
  }
  const username = input.username.trim();
  if (!username || username.length > 320 || hasControl(username)) {
    throw new ImapConfigError('Invalid IMAP username.');
  }
  const password = input.password;
  if (!password || password.length > 1024 || /[\0\r\n]/.test(password)) {
    throw new ImapConfigError('Invalid IMAP password.');
  }
  const address = (input.address ?? username).trim().toLowerCase();
  if (!address || address.length > 254 || hasControl(address) || !ADDRESS_PATTERN.test(address)) {
    throw new ImapConfigError('Invalid mailbox email address.');
  }
  return { host, port, secure, username, password, address };
}

export function capabilitiesForImapScopes(scopes: readonly string[]): Capability[] {
  // Phase 1 is read-only; unknown or extra scopes fail closed.
  if (scopes.length !== 1 || scopes[0] !== IMAP_READ_SCOPE) return [];
  return ['read'];
}

export function encodeImapSecret(creds: ImapCredentials): string {
  return JSON.stringify({
    v: 1,
    host: creds.host,
    port: creds.port,
    secure: creds.secure,
    username: creds.username,
    password: creds.password,
    address: creds.address,
  });
}

export function decodeImapSecret(raw: string): ImapCredentials {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ImapConfigError('Stored IMAP credentials are corrupted.');
  }
  if (!parsed || typeof parsed !== 'object' || (parsed as Record<string, unknown>).v !== 1) {
    throw new ImapConfigError('Stored IMAP credentials have an unsupported format.');
  }
  const obj = parsed as Record<string, unknown>;
  if (
    typeof obj.host !== 'string' ||
    typeof obj.port !== 'number' ||
    typeof obj.secure !== 'boolean' ||
    typeof obj.username !== 'string' ||
    typeof obj.password !== 'string' ||
    typeof obj.address !== 'string'
  ) {
    throw new ImapConfigError('Stored IMAP credentials are incomplete.');
  }
  return validateImapCredentials({
    host: obj.host,
    port: obj.port,
    secure: obj.secure,
    username: obj.username,
    password: obj.password,
    address: obj.address,
  });
}
