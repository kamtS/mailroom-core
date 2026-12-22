import type { FetchQueryObject, MessageStructureObject, SearchObject } from 'imapflow';
import { ProviderError } from '../../src/core/types.js';
import type {
  ImapBackend,
  ImapBackendFactory,
  ImapFetchedMessage,
  ImapFolderInfo,
  ImapFolderStatus,
  ImapLockedSession,
  ImapMailboxLock,
} from '../../src/providers/imap/client.js';
import type { ImapCredentials } from '../../src/providers/imap/config.js';
import { parseRawHeaders } from '../../src/providers/imap/parse.js';

export interface FakeImapMessage {
  uid: number;
  flags?: string[];
  internalDate: Date;
  raw: Buffer;
  /** Optional override to test > MAX_RAW_MESSAGE_BYTES large-message path. */
  size?: number;
  bodyStructure?: MessageStructureObject;
  /** Decoded part payloads keyed by IMAP part specifier (e.g. '1', '2', '1.2'). */
  parts?: Record<string, Buffer>;
}

export interface FakeImapFolder {
  path: string;
  name?: string;
  delimiter?: string;
  flags?: string[];
  specialUse?: string;
  uidValidity: bigint;
  messages: FakeImapMessage[];
}

export class FakeImapServer {
  folders = new Map<string, FakeImapFolder>();
  validPassword = 'app-password-imap-only';
  failWith: ProviderError | null = null;
  readonly stats = {
    sourceFetches: 0,
    headerOnlyFetches: 0,
    partDownloads: 0,
    closedCount: 0,
    lastCreds: null as ImapCredentials | null,
  };

  addFolder(folder: FakeImapFolder): this {
    this.folders.set(folder.path, folder);
    return this;
  }

  factory: ImapBackendFactory = (creds: ImapCredentials): ImapBackend => {
    this.stats.lastCreds = creds;
    return {
      list: async () => {
        this.checkAuth(creds);
        return [...this.folders.values()].map(
          (f): ImapFolderInfo => ({
            path: f.path,
            name: f.name ?? f.path.split(f.delimiter ?? '/').at(-1) ?? f.path,
            delimiter: f.delimiter ?? '/',
            flags: new Set(f.flags ?? []),
            specialUse: f.specialUse,
          }),
        );
      },
      status: async (path: string): Promise<ImapFolderStatus | null> => {
        this.checkAuth(creds);
        const folder = this.folders.get(path);
        if (!folder) return null;
        const unseen = folder.messages.filter((m) => !(m.flags ?? []).includes('\\Seen')).length;
        return { messages: folder.messages.length, unseen, uidValidity: folder.uidValidity };
      },
      withReadOnlyMailbox: async <T>(
        path: string,
        _signal: AbortSignal | undefined,
        fn: (lock: ImapMailboxLock, session: ImapLockedSession) => Promise<T>,
      ): Promise<T> => {
        this.checkAuth(creds);
        const folder = this.folders.get(path);
        if (!folder) throw new ProviderError('not_found', 'Mailbox folder not found.');
        const lock: ImapMailboxLock = { path: folder.path, uidValidity: folder.uidValidity, release: () => undefined };
        const session: ImapLockedSession = {
          search: async (query: SearchObject) => {
            return folder.messages.filter((msg) => matchesSearch(msg, query)).map((msg) => msg.uid);
          },
          fetchAll: async (uids: number[], query: FetchQueryObject) => {
            const set = new Set(uids);
            return folder.messages.filter((msg) => set.has(msg.uid)).map((msg) => this.buildFetched(msg, query));
          },
          fetchOne: async (uid: number, query: FetchQueryObject) => {
            const msg = folder.messages.find((item) => item.uid === uid);
            return msg ? this.buildFetched(msg, query) : null;
          },
          downloadPart: async (uid: number, part: string, maxBytes: number) => {
            this.stats.partDownloads += 1;
            const msg = folder.messages.find((item) => item.uid === uid);
            const buf = msg?.parts?.[part];
            if (!buf) return null;
            if (buf.length > maxBytes) throw new ProviderError('upstream_error', 'Attachment exceeds size cap.');
            return Buffer.from(buf);
          },
        };
        return fn(lock, session);
      },
      close: async () => {
        this.stats.closedCount += 1;
      },
    };
  };

  private checkAuth(creds: ImapCredentials): void {
    if (this.failWith) throw this.failWith;
    if (creds.password !== this.validPassword) {
      throw new ProviderError('auth_expired', 'IMAP authentication failed.');
    }
  }

  private buildFetched(msg: FakeImapMessage, query: FetchQueryObject): ImapFetchedMessage {
    if (query.source) this.stats.sourceFetches += 1;
    else if (query.headers) this.stats.headerOnlyFetches += 1;
    const rawStr = msg.raw.toString('utf8');
    const split = rawStr.indexOf('\r\n\r\n');
    const headerBlock = split >= 0 ? rawStr.slice(0, split) : rawStr.split('\n\n')[0] ?? '';
    return {
      uid: msg.uid,
      flags: new Set(msg.flags ?? []),
      internalDate: msg.internalDate,
      size: msg.size ?? msg.raw.length,
      bodyStructure: query.bodyStructure ? msg.bodyStructure : undefined,
      source: query.source ? Buffer.from(msg.raw) : undefined,
      headers: query.headers ? Buffer.from(headerBlock, 'utf8') : undefined,
    };
  }
}

function matchesSearch(msg: FakeImapMessage, query: SearchObject): boolean {
  const headers = parseRawHeaders(msg.raw);
  const fullLower = msg.raw.toString('utf8').toLowerCase();
  const flags = new Set(msg.flags ?? []);

  if (query.uid !== undefined) {
    const allowed = new Set(String(query.uid).split(',').map(Number));
    if (!allowed.has(msg.uid)) return false;
  }
  if (query.seen === true && !flags.has('\\Seen')) return false;
  if (query.seen === false && flags.has('\\Seen')) return false;
  if (query.from && !(headers.get('from') ?? '').toLowerCase().includes(query.from.toLowerCase())) return false;
  if (query.to && !(headers.get('to') ?? '').toLowerCase().includes(query.to.toLowerCase())) return false;
  if (query.subject && !(headers.get('subject') ?? '').toLowerCase().includes(query.subject.toLowerCase())) return false;
  if (query.text && !fullLower.includes(query.text.toLowerCase())) return false;
  if (query.since) {
    const sinceDay = new Date(query.since);
    sinceDay.setUTCHours(0, 0, 0, 0);
    if (msg.internalDate.getTime() < sinceDay.getTime()) return false;
  }
  if (query.before) {
    const beforeDay = new Date(query.before);
    beforeDay.setUTCHours(0, 0, 0, 0);
    if (msg.internalDate.getTime() >= beforeDay.getTime()) return false;
  }
  if (query.header) {
    for (const [key, val] of Object.entries(query.header)) {
      const actual = headers.get(key.toLowerCase()) ?? '';
      if (val === true && !actual) return false;
      if (typeof val === 'string' && !actual.toLowerCase().includes(val.toLowerCase())) return false;
    }
  }
  return true;
}

let boundarySeq = 0;

export function rfc822(opts: {
  from: string;
  to?: string;
  cc?: string;
  subject: string;
  date?: string;
  messageId?: string;
  inReplyTo?: string;
  references?: string;
  listId?: string;
  listUnsubscribe?: string;
  text?: string;
  html?: string;
  attachments?: { filename: string; mimeType: string; content: string | Buffer }[];
}): Buffer {
  const lines = [
    `From: ${opts.from}`,
    `To: ${opts.to ?? 'owner@example.com'}`,
    ...(opts.cc ? [`Cc: ${opts.cc}`] : []),
    `Subject: ${opts.subject}`,
    `Date: ${opts.date ?? 'Mon, 23 Nov 2026 01:00:00 +0000'}`,
    ...(opts.messageId ? [`Message-ID: ${opts.messageId}`] : []),
    ...(opts.inReplyTo ? [`In-Reply-To: ${opts.inReplyTo}`] : []),
    ...(opts.references ? [`References: ${opts.references}`] : []),
    ...(opts.listId ? [`List-Id: ${opts.listId}`] : []),
    ...(opts.listUnsubscribe ? [`List-Unsubscribe: ${opts.listUnsubscribe}`] : []),
    'MIME-Version: 1.0',
  ];

  const hasAttachments = (opts.attachments?.length ?? 0) > 0;
  if (!hasAttachments && !opts.html) {
    lines.push('Content-Type: text/plain; charset=utf-8', '', opts.text ?? '');
    return Buffer.from(lines.join('\r\n'), 'utf8');
  }

  const boundary = `----mailroom-test-boundary-${++boundarySeq}`;
  lines.push(`Content-Type: multipart/mixed; boundary="${boundary}"`, '');
  if (opts.text !== undefined) {
    lines.push(`--${boundary}`, 'Content-Type: text/plain; charset=utf-8', '', opts.text);
  }
  if (opts.html !== undefined) {
    lines.push(`--${boundary}`, 'Content-Type: text/html; charset=utf-8', '', opts.html);
  }
  for (const att of opts.attachments ?? []) {
    const isRfc822 = att.mimeType.toLowerCase() === 'message/rfc822';
    lines.push(
      `--${boundary}`,
      `Content-Type: ${att.mimeType}; name="${att.filename}"`,
      `Content-Disposition: attachment; filename="${att.filename}"`,
      ...(isRfc822 ? [] : ['Content-Transfer-Encoding: base64']),
      '',
      isRfc822
        ? typeof att.content === 'string'
          ? att.content
          : att.content.toString('utf8')
        : Buffer.from(att.content).toString('base64'),
    );
  }
  lines.push(`--${boundary}--`, '');
  return Buffer.from(lines.join('\r\n'), 'utf8');
}
