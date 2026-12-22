import { ImapFlow, type FetchQueryObject, type MessageStructureObject, type SearchObject } from 'imapflow';
import type { Readable } from 'node:stream';
import { ProviderError, RequestAborted, throwIfAborted } from '../../core/types.js';
import { log } from '../../log.js';
import type { ImapCredentials } from './config.js';

const CONNECTION_TIMEOUT_MS = 15_000;
const GREETING_TIMEOUT_MS = 15_000;
const SOCKET_TIMEOUT_MS = 30_000;
const IDLE_CLOSE_MS = 60_000;
const MAX_LINE_BYTES = 1024 * 1024;
const MAX_LITERAL_BYTES = 25 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

export interface ImapFolderInfo {
  path: string;
  name: string;
  delimiter: string;
  flags: Set<string>;
  specialUse?: string;
}

export interface ImapFolderStatus {
  messages: number;
  unseen: number;
  uidValidity: bigint;
}

export interface ImapFetchedMessage {
  uid: number;
  flags: Set<string>;
  internalDate?: Date | string;
  size?: number;
  bodyStructure?: MessageStructureObject;
  source?: Buffer;
  headers?: Buffer;
}

export interface ImapMailboxLock {
  readonly path: string;
  readonly uidValidity: bigint;
  release(): void;
}

/**
 * Strictly read-only IMAP operations. No write, flag-mutation, move, copy,
 * append or folder-modification methods exist on this boundary.
 */
export interface ImapBackend {
  list(signal?: AbortSignal): Promise<ImapFolderInfo[]>;
  status(path: string, signal?: AbortSignal): Promise<ImapFolderStatus | null>;
  withReadOnlyMailbox<T>(
    path: string,
    signal: AbortSignal | undefined,
    fn: (lock: ImapMailboxLock, session: ImapLockedSession) => Promise<T>,
  ): Promise<T>;
  close(): Promise<void>;
}

export interface ImapLockedSession {
  search(query: SearchObject): Promise<number[]>;
  fetchAll(uids: number[], query: FetchQueryObject): Promise<ImapFetchedMessage[]>;
  fetchOne(uid: number, query: FetchQueryObject): Promise<ImapFetchedMessage | null>;
  downloadPart(uid: number, part: string, maxBytes: number): Promise<Buffer | null>;
}

export type ImapBackendFactory = (creds: ImapCredentials) => ImapBackend;

function classifyImapError(err: unknown): ProviderError {
  if (err instanceof ProviderError) return err;
  const obj = err as {
    authenticationFailed?: boolean;
    mailboxMissing?: boolean;
    code?: string;
    serverResponseCode?: string;
  } | null;
  if (obj?.authenticationFailed || obj?.code === 'AUTHENTICATIONFAILED') {
    return new ProviderError('auth_expired', 'IMAP authentication failed.');
  }
  if (obj?.mailboxMissing || obj?.code === 'NotFound' || obj?.serverResponseCode === 'NONEXISTENT') {
    return new ProviderError('not_found', 'Mailbox folder not found.');
  }
  return new ProviderError('upstream_error', 'IMAP request failed.');
}

async function readStreamCapped(stream: Readable, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buf.length;
    if (total > maxBytes) {
      stream.destroy();
      throw new ProviderError('upstream_error', 'Attachment exceeds size cap.');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total);
}

function toFetchedMessage(raw: {
  uid: number;
  flags?: Set<string>;
  internalDate?: Date | string;
  size?: number;
  bodyStructure?: MessageStructureObject;
  source?: Buffer;
  headers?: Buffer;
}): ImapFetchedMessage {
  return {
    uid: raw.uid,
    flags: raw.flags ?? new Set<string>(),
    internalDate: raw.internalDate,
    size: raw.size,
    bodyStructure: raw.bodyStructure,
    source: raw.source,
    headers: raw.headers,
  };
}

function buildFlowOptions(creds: ImapCredentials, verifyOnly = false) {
  return {
    host: creds.host,
    port: creds.port,
    secure: creds.secure,
    // Require STARTTLS when not using implicit TLS so credentials never cross the wire in cleartext.
    ...(creds.secure ? {} : { doSTARTTLS: true }),
    auth: { user: creds.username, pass: creds.password },
    logger: false as const,
    disableAutoIdle: true,
    verifyOnly,
    connectionTimeout: CONNECTION_TIMEOUT_MS,
    greetingTimeout: GREETING_TIMEOUT_MS,
    socketTimeout: verifyOnly ? CONNECTION_TIMEOUT_MS : SOCKET_TIMEOUT_MS,
    maxLineLength: MAX_LINE_BYTES,
    maxLiteralSize: MAX_LITERAL_BYTES,
    maxResponseSize: MAX_RESPONSE_BYTES,
  };
}

/** Verifies IMAP connectivity, TLS negotiation, and credentials without leaving a socket open. */
export async function verifyImapConnection(
  creds: ImapCredentials,
  factory?: ImapBackendFactory,
): Promise<void> {
  if (factory) {
    const backend = factory(creds);
    try {
      await backend.list();
    } finally {
      await backend.close();
    }
    return;
  }
  const client = new ImapFlow(buildFlowOptions(creds, true));
  client.on('error', () => undefined);
  try {
    await client.connect();
    if (!client.tls) {
      client.close();
      throw new ProviderError('upstream_error', 'IMAP server did not negotiate TLS.');
    }
  } catch (err) {
    client.close();
    const mapped = classifyImapError(err);
    log.warn('imap.verify_failed', { code: mapped.code });
    throw mapped;
  }
}

export class ImapFlowBackend implements ImapBackend {
  private client: ImapFlow | null = null;
  private connecting: Promise<ImapFlow> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(private readonly creds: ImapCredentials) {}

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private armIdleTimer(): void {
    this.clearIdleTimer();
    if (!this.client) return;
    this.idleTimer = setTimeout(() => {
      void this.dropClient();
    }, IDLE_CLOSE_MS);
    this.idleTimer.unref();
  }

  private async dropClient(): Promise<void> {
    this.clearIdleTimer();
    const current = this.client;
    this.client = null;
    if (current) {
      try {
        current.close();
      } catch {
        // Best-effort close.
      }
    }
  }

  private async ensureClient(signal?: AbortSignal): Promise<ImapFlow> {
    throwIfAborted(signal);
    if (this.closed) throw new ProviderError('upstream_error', 'IMAP connection was closed.');
    if (this.client?.usable) return this.client;
    if (this.connecting) return this.connecting;

    const promise = (async (): Promise<ImapFlow> => {
      await this.dropClient();
      const client = new ImapFlow(buildFlowOptions(this.creds, false));
      client.on('error', () => {
        if (this.client === client) this.client = null;
      });
      client.on('close', () => {
        if (this.client === client) this.client = null;
      });
      try {
        await client.connect();
        if (this.closed) {
          client.close();
          throw new ProviderError('upstream_error', 'IMAP connection was closed.');
        }
        if (!client.tls) {
          client.close();
          throw new ProviderError('upstream_error', 'IMAP server did not negotiate TLS.');
        }
        this.client = client;
        return client;
      } catch (err) {
        client.close();
        throw classifyImapError(err);
      } finally {
        this.connecting = null;
      }
    })();

    this.connecting = promise;
    return promise;
  }

  /** Serializes IMAP commands on the single connection so mailbox selection cannot race. */
  private runExclusive<T>(signal: AbortSignal | undefined, fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(async () => {
      throwIfAborted(signal);
      this.clearIdleTimer();
      try {
        return await fn();
      } finally {
        this.armIdleTimer();
      }
    });
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async list(signal?: AbortSignal): Promise<ImapFolderInfo[]> {
    return this.runExclusive(signal, async () => {
      const client = await this.ensureClient(signal);
      try {
        const items = await client.list();
        throwIfAborted(signal);
        return items.map((item) => ({
          path: item.path,
          name: item.name,
          delimiter: item.delimiter,
          flags: item.flags,
          specialUse: item.specialUse || undefined,
        }));
      } catch (err) {
        if (err instanceof RequestAborted) throw err;
        await this.dropClient();
        throw classifyImapError(err);
      }
    });
  }

  async status(path: string, signal?: AbortSignal): Promise<ImapFolderStatus | null> {
    return this.runExclusive(signal, async () => {
      const client = await this.ensureClient(signal);
      try {
        const result = await client.status(path, { messages: true, unseen: true, uidValidity: true });
        throwIfAborted(signal);
        if (!result) return null;
        return {
          messages: result.messages ?? 0,
          unseen: result.unseen ?? 0,
          uidValidity: result.uidValidity ?? 0n,
        };
      } catch (err) {
        if (err instanceof RequestAborted) throw err;
        const mapped = classifyImapError(err);
        if (mapped.code === 'not_found') return null;
        await this.dropClient();
        throw mapped;
      }
    });
  }

  async withReadOnlyMailbox<T>(
    path: string,
    signal: AbortSignal | undefined,
    fn: (lock: ImapMailboxLock, session: ImapLockedSession) => Promise<T>,
  ): Promise<T> {
    return this.runExclusive(signal, async () => {
      const client = await this.ensureClient(signal);
      let lock: Awaited<ReturnType<ImapFlow['getMailboxLock']>> | null = null;
      try {
        // Strictly EXAMINE (read-only) — Mailroom never opens IMAP mailboxes read-write here.
        lock = await client.getMailboxLock(path, { readOnly: true });
        throwIfAborted(signal);
        const mailbox = client.mailbox;
        const uidValidity = mailbox && typeof mailbox === 'object' && typeof mailbox.uidValidity === 'bigint' ? mailbox.uidValidity : 0n;
        const handle: ImapMailboxLock = {
          path,
          uidValidity,
          release: () => lock?.release(),
        };
        const session: ImapLockedSession = {
          search: async (query) => {
            throwIfAborted(signal);
            const result = await client.search(query, { uid: true });
            return Array.isArray(result) ? result : [];
          },
          fetchAll: async (uids, query) => {
            throwIfAborted(signal);
            if (uids.length === 0) return [];
            const messages = await client.fetchAll(uids, query, { uid: true });
            return messages.map(toFetchedMessage);
          },
          fetchOne: async (uid, query) => {
            throwIfAborted(signal);
            const msg = await client.fetchOne(String(uid), query, { uid: true });
            return msg ? toFetchedMessage(msg) : null;
          },
          downloadPart: async (uid, part, maxBytes) => {
            throwIfAborted(signal);
            const downloaded = await client.download(String(uid), part, { uid: true, maxBytes: maxBytes + 1 });
            if (!('content' in downloaded) || !downloaded.content) return null;
            return readStreamCapped(downloaded.content, maxBytes);
          },
        };
        return await fn(handle, session);
      } catch (err) {
        if (err instanceof RequestAborted) throw err;
        const mapped = classifyImapError(err);
        if (mapped.code !== 'not_found') await this.dropClient();
        throw mapped;
      } finally {
        lock?.release();
      }
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.dropClient();
  }
}

export const defaultImapFactory: ImapBackendFactory = (creds) => new ImapFlowBackend(creds);
