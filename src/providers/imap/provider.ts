import type { SearchObject } from 'imapflow';
import {
  MAX_ATTACHMENT_BYTES,
  MAILBOX_MAX_PAGE_SIZE,
  ProviderError,
  throwIfAborted,
  yieldToEventLoop,
  type MailLabelStats,
  type MailMessage,
  type MailProvider,
  type MailQuery,
  type MailThread,
  type MailboxStats,
  type MessageMetadata,
  type MessageRefPage,
  type PageRequest,
} from '../../core/types.js';
import type { ImapBackend, ImapFolderInfo } from './client.js';
import { decodeImapAttachmentId, decodeImapMessageId, encodeImapMessageId } from './ids.js';
import {
  MAX_EMBEDDED_BYTES,
  MAX_EMBEDDED_COUNT,
  MAX_PART_FETCH_BYTES,
  MAX_RAW_MESSAGE_BYTES,
  classifyBodyStructure,
  parseImapMessage,
  parseImapMetadata,
  parseThreadHeaders,
} from './parse.js';

const FOLDER_CACHE_MS = 5 * 60_000;
const MAX_FOLDERS = 100;
const MAX_SEARCH_FOLDERS = 50;
const MAX_CURSOR_OFFSET = 100_000;
const MAX_FOLDER_CANDIDATES = 1000;
const MAX_TEXT_TERMS = 8;
const MAX_THREAD_MESSAGES = 50;
const DAY_MS = 86_400_000;

const EXCLUDED_SPECIAL_USE = new Set(['\\Trash', '\\Junk', '\\All']);
const SYSTEM_SPECIAL_USE = new Set(['\\Inbox', '\\Sent', '\\Drafts', '\\Trash', '\\Junk', '\\Archive', '\\Flagged', '\\All']);
const EXCLUDED_NAMES = new Set(['trash', 'deleted items', 'deleted messages', 'bin', 'junk', 'junk email', 'junk e-mail', 'spam']);

const METADATA_HEADERS = ['from', 'list-id', 'list-unsubscribe', 'date'];
const MESSAGE_HEADERS = ['from', 'to', 'cc', 'subject', 'date', 'message-id', 'in-reply-to', 'references'];
const THREAD_HEADERS = ['message-id', 'in-reply-to', 'references'];

function isSelectable(folder: ImapFolderInfo): boolean {
  return !folder.flags.has('\\Noselect') && !folder.flags.has('\\NonExistent');
}

export function isExcludedFolder(folder: ImapFolderInfo): boolean {
  if (!isSelectable(folder)) return true;
  if (folder.specialUse && EXCLUDED_SPECIAL_USE.has(folder.specialUse)) return true;
  const segments = folder.delimiter ? folder.path.split(folder.delimiter) : [folder.path];
  return segments.some((segment) => EXCLUDED_NAMES.has(segment.trim().toLowerCase()));
}

function isSystemFolder(folder: ImapFolderInfo): boolean {
  if (folder.path.toUpperCase() === 'INBOX') return true;
  return Boolean(folder.specialUse && SYSTEM_SPECIAL_USE.has(folder.specialUse));
}

function parseCursorOffset(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  if (!/^(?:0|[1-9][0-9]{0,5})$/.test(cursor)) {
    throw new ProviderError('upstream_error', 'Invalid search cursor.');
  }
  const offset = Number(cursor);
  if (offset > MAX_CURSOR_OFFSET) {
    throw new ProviderError('upstream_error', 'Search cursor exceeds maximum offset.');
  }
  return offset;
}

/** Builds a structured ImapFlow SearchObject; never concatenates raw IMAP syntax. */
export function buildImapSearch(query: MailQuery): { base: SearchObject; extraTerms: string[] } {
  const base: SearchObject = {};
  if (query.from) base.from = query.from;
  if (query.to) base.to = query.to;
  if (query.subject) base.subject = query.subject;
  if (query.unread === true) base.seen = false;
  if (query.unread === false) base.seen = true;
  // Pad by 1-2 days for IMAP date-only SEARCH so server timezone cannot drop boundary messages;
  // exact timestamps are refined against INTERNALDATE below.
  if (query.after) base.since = new Date(query.after.getTime() - DAY_MS);
  if (query.before) base.before = new Date(query.before.getTime() + 2 * DAY_MS);
  const terms = query.text.slice(0, MAX_TEXT_TERMS);
  if (terms[0]) base.text = terms[0];
  if (Object.keys(base).length === 0) base.all = true;
  return { base, extraTerms: terms.slice(1) };
}

function toTimestamp(value: Date | string | undefined): number {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.getTime();
  if (typeof value === 'string' && value) {
    const t = Date.parse(value);
    if (!Number.isNaN(t)) return t;
  }
  return 0;
}

export class ImapProvider implements MailProvider {
  readonly kind = 'imap';
  /** Phase 1 is strictly read-only; leaving writes undefined fails closed. */
  readonly writes = undefined;
  private folderCache: { folders: ImapFolderInfo[]; expires: number } | null = null;

  constructor(
    private readonly backend: ImapBackend,
    private readonly address: string,
  ) {}

  async close(): Promise<void> {
    await this.backend.close();
  }

  async getAccountAddress(): Promise<string> {
    return this.address;
  }

  private async listFolders(signal?: AbortSignal): Promise<ImapFolderInfo[]> {
    if (this.folderCache && Date.now() < this.folderCache.expires) return this.folderCache.folders;
    const listed = (await this.backend.list(signal)).slice(0, MAX_FOLDERS);
    // Keep INBOX first for predictable ordering and fast common-case hits.
    listed.sort((a, b) => Number(b.path.toUpperCase() === 'INBOX') - Number(a.path.toUpperCase() === 'INBOX') || a.path.localeCompare(b.path));
    this.folderCache = { folders: listed, expires: Date.now() + FOLDER_CACHE_MS };
    return listed;
  }

  async searchMessages(query: MailQuery, page: PageRequest): Promise<MessageRefPage> {
    throwIfAborted(page.signal);
    const offset = parseCursorOffset(page.cursor);
    const pageSize = Math.min(Math.max(1, page.pageSize), MAILBOX_MAX_PAGE_SIZE);
    const folders = await this.listFolders(page.signal);
    const searchable = folders.filter((f) => !isExcludedFolder(f));

    let targets: ImapFolderInfo[];
    if (query.label) {
      const wanted = query.label.trim().toLowerCase();
      targets = searchable.filter((f) => f.path.toLowerCase() === wanted || f.name.toLowerCase() === wanted);
    } else {
      targets = searchable.slice(0, MAX_SEARCH_FOLDERS);
    }
    if (targets.length === 0) return { refs: [], estimatedTotal: 0 };

    const { base, extraTerms } = buildImapSearch(query);
    const needsRefinement = Boolean(query.after || query.before || query.hasAttachment);
    const singleFastPath = targets.length === 1 && !needsRefinement;

    interface Candidate {
      id: string;
      time: number;
    }

    const candidates: Candidate[] = [];
    let totalEstimated = 0;
    let truncatedAnyFolder = false;

    for (const folder of targets) {
      throwIfAborted(page.signal);
      let folderResult: { candidates: Candidate[]; total: number; truncated: boolean };
      try {
        folderResult = await this.backend.withReadOnlyMailbox(folder.path, page.signal, async (lock, session) => {
          let uids = await session.search(base);
          for (const term of extraTerms) {
            if (uids.length === 0) break;
            throwIfAborted(page.signal);
            // Avoid serializing huge UID lists into one IMAP line; intersect in memory.
            const narrowed = await session.search({ ...base, text: term });
            const allowed = new Set(narrowed);
            uids = uids.filter((uid) => allowed.has(uid));
          }
          if (uids.length === 0) return { candidates: [], total: 0, truncated: false };
          // Newest UIDs first within the folder.
          uids.sort((a, b) => b - a);

          if (singleFastPath) {
            const slice = uids.slice(offset, offset + pageSize);
            const list: Candidate[] = [];
            for (const uid of slice) {
              const id = encodeImapMessageId(folder.path, lock.uidValidity, uid);
              if (id) list.push({ id, time: uid });
            }
            return { candidates: list, total: uids.length, truncated: offset + pageSize < uids.length };
          }

          const takeCount = Math.min(
            uids.length,
            MAX_FOLDER_CANDIDATES,
            offset + pageSize + (needsRefinement ? 100 : 1),
          );
          const slice = uids.slice(0, takeCount);
          const fetched = await session.fetchAll(slice, {
            uid: true,
            internalDate: true,
            ...(query.hasAttachment ? { bodyStructure: true } : {}),
          });
          const list: Candidate[] = [];
          for (const msg of fetched) {
            const time = toTimestamp(msg.internalDate);
            if (query.after && time < query.after.getTime()) continue;
            if (query.before && time >= query.before.getTime()) continue;
            if (query.hasAttachment) {
              try {
                if (classifyBodyStructure(msg.bodyStructure).attachments.length === 0) continue;
              } catch {
                continue;
              }
            }
            const id = encodeImapMessageId(folder.path, lock.uidValidity, msg.uid);
            if (id) list.push({ id, time });
          }
          return { candidates: list, total: uids.length, truncated: takeCount < uids.length };
        });
      } catch (err) {
        if (err instanceof ProviderError && err.code === 'not_found') continue;
        throw err;
      }

      totalEstimated += folderResult.total;
      if (folderResult.truncated) truncatedAnyFolder = true;
      candidates.push(...folderResult.candidates);
      await yieldToEventLoop();
    }

    if (singleFastPath) {
      return {
        refs: candidates.map(({ id }) => ({ id, threadId: id })),
        nextCursor: truncatedAnyFolder ? String(offset + pageSize) : undefined,
        estimatedTotal: totalEstimated,
      };
    }

    candidates.sort((a, b) => b.time - a.time || b.id.localeCompare(a.id));
    const slice = candidates.slice(offset, offset + pageSize);
    const hasMore = offset + pageSize < candidates.length || (truncatedAnyFolder && slice.length === pageSize);
    return {
      refs: slice.map(({ id }) => ({ id, threadId: id })),
      nextCursor: hasMore ? String(offset + pageSize) : undefined,
      estimatedTotal: totalEstimated,
    };
  }

  private async fetchParsedMessage(
    folder: string,
    expectedValidity: bigint,
    uid: number,
    id: string,
    threadId: string,
    signal?: AbortSignal,
  ): Promise<MailMessage | null> {
    try {
      return await this.backend.withReadOnlyMailbox(folder, signal, async (lock, session) => {
        if (lock.uidValidity !== expectedValidity) return null;
        const meta = await session.fetchOne(uid, {
          uid: true,
          flags: true,
          internalDate: true,
          size: true,
          bodyStructure: true,
        });
        if (!meta) return null;
        const structure = classifyBodyStructure(meta.bodyStructure);
        const reportedSize = meta.size;

        if (reportedSize !== undefined && reportedSize <= MAX_RAW_MESSAGE_BYTES) {
          const full = await session.fetchOne(uid, {
            uid: true,
            source: { start: 0, maxLength: MAX_RAW_MESSAGE_BYTES + 1 },
          });
          if (!full?.source) return null;
          if (full.source.byteLength <= MAX_RAW_MESSAGE_BYTES) {
            return parseImapMessage({
              id,
              threadId,
              folder,
              flags: meta.flags,
              internalDate: meta.internalDate,
              raw: full.source,
              structureAttachments: structure.attachments,
            });
          }
        }

        // Large message (or unknown/under-reported size): fail closed if embedded mail exceeds safety cap.
        if (structure.embeddedParts.length > MAX_EMBEDDED_COUNT) {
          throw new ProviderError('upstream_error', 'Embedded message nesting exceeds safety limit.');
        }
        const headerMsg = await session.fetchOne(uid, { uid: true, headers: MESSAGE_HEADERS });
        const textParts: { mimeType: string; content: string }[] = [];
        for (const part of structure.textParts.slice(0, 10)) {
          throwIfAborted(signal);
          const bytes = await session.downloadPart(uid, part.part, MAX_PART_FETCH_BYTES);
          if (bytes) textParts.push({ mimeType: part.mimeType, content: bytes.toString('utf8') });
        }
        const embeddedRawParts: Buffer[] = [];
        for (const part of structure.embeddedParts) {
          throwIfAborted(signal);
          const bytes = await session.downloadPart(uid, part.part, MAX_EMBEDDED_BYTES);
          if (!bytes) throw new ProviderError('upstream_error', 'Could not inspect embedded message.');
          embeddedRawParts.push(bytes);
        }
        return parseImapMessage({
          id,
          threadId,
          folder,
          flags: meta.flags,
          internalDate: meta.internalDate,
          headerBytes: headerMsg?.headers,
          textParts,
          embeddedRawParts,
          structureAttachments: structure.attachments,
        });
      });
    } catch (err) {
      if (err instanceof ProviderError && err.code === 'not_found') return null;
      throw err;
    }
  }

  async getMessage(id: string, signal?: AbortSignal): Promise<MailMessage | null> {
    const decoded = decodeImapMessageId(id);
    if (!decoded) return null;
    return this.fetchParsedMessage(decoded.folder, decoded.uidValidity, decoded.uid, id, id, signal);
  }

  async getThread(id: string, signal?: AbortSignal): Promise<MailThread | null> {
    throwIfAborted(signal);
    const decoded = decodeImapMessageId(id);
    if (!decoded) return null;

    // Fetch anchor headers to discover RFC 5322 thread identifiers.
    let anchorHeaders: Buffer | null;
    try {
      anchorHeaders = await this.backend.withReadOnlyMailbox(decoded.folder, signal, async (lock, session) => {
        if (lock.uidValidity !== decoded.uidValidity) return null;
        const msg = await session.fetchOne(decoded.uid, { uid: true, headers: THREAD_HEADERS });
        return msg?.headers ?? (msg ? Buffer.alloc(0) : null);
      });
    } catch (err) {
      if (err instanceof ProviderError && err.code === 'not_found') return null;
      throw err;
    }
    if (anchorHeaders === null) return null;

    const { messageId, references } = parseThreadHeaders(anchorHeaders);
    const searchIds = [...new Set([references[0], messageId, ...references.slice(-2)].filter((v): v is string => Boolean(v)))].slice(0, 4);

    // Search anchor folder, INBOX, and \Sent so replies and originals join in one thread.
    const folders = await this.listFolders(signal);
    const sent = folders.find((f) => !isExcludedFolder(f) && f.specialUse === '\\Sent');
    const inbox = folders.find((f) => !isExcludedFolder(f) && f.path.toUpperCase() === 'INBOX');
    const threadFolders = [...new Set([decoded.folder, inbox?.path, sent?.path].filter((v): v is string => Boolean(v)))];

    interface ThreadRef {
      folder: string;
      uidValidity: bigint;
      uid: number;
      id: string;
    }

    const refs = new Map<string, ThreadRef>();
    refs.set(id, { folder: decoded.folder, uidValidity: decoded.uidValidity, uid: decoded.uid, id });

    if (searchIds.length > 0) {
      for (const folderPath of threadFolders) {
        throwIfAborted(signal);
        if (refs.size >= MAX_THREAD_MESSAGES) break;
        try {
          const found = await this.backend.withReadOnlyMailbox(folderPath, signal, async (lock, session) => {
            const matchedUids = new Set<number>();
            for (const rid of searchIds) {
              for (const headerName of ['message-id', 'references', 'in-reply-to']) {
                const uids = await session.search({ header: { [headerName]: rid } });
                for (const uid of uids) matchedUids.add(uid);
              }
            }
            const out: ThreadRef[] = [];
            for (const uid of [...matchedUids].sort((a, b) => a - b)) {
              const encoded = encodeImapMessageId(folderPath, lock.uidValidity, uid);
              if (encoded) out.push({ folder: folderPath, uidValidity: lock.uidValidity, uid, id: encoded });
            }
            return out;
          });
          for (const item of found) {
            if (refs.size >= MAX_THREAD_MESSAGES) break;
            if (!refs.has(item.id)) refs.set(item.id, item);
          }
        } catch (err) {
          if (err instanceof ProviderError && err.code === 'not_found') continue;
          throw err;
        }
        await yieldToEventLoop();
      }
    }

    const messages: MailMessage[] = [];
    for (const ref of refs.values()) {
      throwIfAborted(signal);
      const parsed = await this.fetchParsedMessage(ref.folder, ref.uidValidity, ref.uid, ref.id, id, signal);
      if (parsed) messages.push(parsed);
      await yieldToEventLoop();
    }
    if (messages.length === 0) return null;
    messages.sort((a, b) => a.date.getTime() - b.date.getTime());
    return { id, messages };
  }

  async getAttachmentContent(messageId: string, attachmentId: string): Promise<Uint8Array> {
    const decoded = decodeImapMessageId(messageId);
    const part = decodeImapAttachmentId(attachmentId);
    if (!decoded || !part) throw new ProviderError('not_found', 'Attachment not found.');

    const bytes = await this.backend.withReadOnlyMailbox(decoded.folder, undefined, async (lock, session) => {
      if (lock.uidValidity !== decoded.uidValidity) throw new ProviderError('not_found', 'Attachment not found.');
      const meta = await session.fetchOne(decoded.uid, { uid: true, bodyStructure: true });
      if (!meta) throw new ProviderError('not_found', 'Attachment not found.');
      // Re-resolve against classified downloadable attachments so message/rfc822 / .eml parts are never downloadable.
      const allowed = classifyBodyStructure(meta.bodyStructure).attachments.find((att) => att.id === attachmentId);
      if (!allowed) throw new ProviderError('not_found', 'Attachment not found.');
      if (allowed.size > MAX_ATTACHMENT_BYTES) {
        throw new ProviderError('upstream_error', 'Attachment exceeds download cap.');
      }
      return session.downloadPart(decoded.uid, part, MAX_ATTACHMENT_BYTES);
    });
    if (!bytes) throw new ProviderError('not_found', 'Attachment not found.');
    return new Uint8Array(bytes);
  }

  async getMessageMetadata(id: string, signal?: AbortSignal): Promise<MessageMetadata | null> {
    const decoded = decodeImapMessageId(id);
    if (!decoded) return null;
    try {
      return await this.backend.withReadOnlyMailbox(decoded.folder, signal, async (lock, session) => {
        if (lock.uidValidity !== decoded.uidValidity) return null;
        const msg = await session.fetchOne(decoded.uid, {
          uid: true,
          flags: true,
          internalDate: true,
          headers: METADATA_HEADERS,
        });
        if (!msg) return null;
        return parseImapMetadata({
          id,
          flags: msg.flags,
          internalDate: msg.internalDate,
          headerBytes: msg.headers,
        });
      });
    } catch (err) {
      if (err instanceof ProviderError && err.code === 'not_found') return null;
      throw err;
    }
  }

  async getMailboxStats(signal?: AbortSignal): Promise<MailboxStats> {
    const folders = (await this.listFolders(signal)).filter(isSelectable).slice(0, MAX_FOLDERS);
    const labels: MailLabelStats[] = [];
    let totalMessages = 0;

    for (const folder of folders) {
      throwIfAborted(signal);
      const st = await this.backend.status(folder.path, signal);
      if (!st) continue;
      if (!isExcludedFolder(folder)) totalMessages += st.messages;
      labels.push({
        name: folder.path,
        system: isSystemFolder(folder),
        total: st.messages,
        unread: st.unseen,
      });
      await yieldToEventLoop();
    }

    return {
      totalMessages,
      // IMAP does not provide a mailbox-wide thread count without scanning every message.
      totalThreads: totalMessages,
      labels,
    };
  }
}
