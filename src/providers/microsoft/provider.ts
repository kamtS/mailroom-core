import { QueryError } from '../../core/query.js';
import {
  MAILBOX_MAX_PAGE_SIZE,
  ProviderError,
  mapLimit,
  throwIfAborted,
  type MailMessage,
  type MailProvider,
  type MailQuery,
  type MailThread,
  type MailboxStats,
  type MessageMetadata,
  type MessageRefPage,
  type PageRequest,
} from '../../core/types.js';
import { log } from '../../log.js';
import type { GraphClient } from './client.js';
import {
  attachmentHandle,
  isEmbeddedItem,
  isDownloadable,
  parseMessage,
  parseMetadata,
  type GraphAttachment,
  type GraphEmbeddedItem,
  type GraphRawMessage,
} from './parse.js';

const FOLDER_CACHE_MS = 5 * 60_000;
const MAX_FOLDERS = 250;
const MAX_EXCLUDED_FOLDERS = 100;
/** Keep OData $filter compact for Exchange Online; every excluded folder is still dropped locally. */
const MAX_FILTER_EXCLUDED_FOLDERS = 10;
const MAX_LABEL_STATS = 100;
/** Exchange Online's own limit per message, so a longer list is not a normal message. */
const MAX_ATTACHMENTS = 250;
/** Each costs a request, and a hostile message chooses how many it holds. */
const MAX_EMBEDDED_ITEMS = 20;
/** Caps extra Graph GETs (attachments + embedded items) in one getThread call. */
const MAX_THREAD_ATTACHMENT_REQUESTS = 100;
const MAX_THREAD_MESSAGES = 200;
const THREAD_PAGE_SIZE = 50;
const SEARCH_DAY_MS = 86_400_000;

const REF_FIELDS = 'id,conversationId,receivedDateTime,isRead,hasAttachments,parentFolderId,categories';
const MESSAGE_FIELDS = `${REF_FIELDS},from,toRecipients,ccRecipients,subject,body,inferenceClassification`;
const METADATA_FIELDS = 'id,receivedDateTime,from,isRead,inferenceClassification,internetMessageHeaders';

const SYSTEM_FOLDERS = ['inbox', 'sentitems', 'drafts', 'deleteditems', 'junkemail', 'archive', 'outbox'];
/** Gmail search leaves these out too. Junk is also where prompt injection is likeliest. */
const EXCLUDED_FOLDERS = ['deleteditems', 'junkemail'];

interface GraphFolder {
  id: string;
  displayName?: string;
  totalItemCount?: number;
  unreadItemCount?: number;
  childFolderCount?: number;
}

interface RequestBudget {
  remaining: number;
}

function takeBudget(budget: RequestBudget | undefined, count: number): boolean {
  if (!budget) return true;
  if (budget.remaining < count) return false;
  budget.remaining -= count;
  return true;
}

/** Rejects synthetic Entra guest UPNs (...#EXT#@...), live.com# prefixes and malformed values. */
function validAddress(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed || trimmed.length > 254 || trimmed.includes('#')) return null;
  return /^[A-Za-z0-9.!$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(trimmed) ? trimmed : null;
}

interface Folders {
  list: GraphFolder[];
  names: Map<string, string>;
  system: Set<string>;
  excluded: string[];
  expires: number;
}

interface GraphPage<T> {
  value?: T[];
  '@odata.nextLink'?: string;
}

/** Graph ids are URL-safe tokens, which also keeps quotes out of an OData filter. */
function isGraphId(id: string): boolean {
  return /^[\w=+/-]{1,512}$/.test(id);
}

function literal(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function quote(value: string): string {
  return `"${value.replace(/["\\\r\n\t]/g, ' ').trim()}"`;
}

function day(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function needsSearch(query: MailQuery): boolean {
  return query.text.length > 0 || Boolean(query.from || query.to || query.subject);
}

/** Everything is quoted, so client text cannot introduce KQL operators. */
export function renderGraphSearch(query: MailQuery, category?: string): string {
  const terms = query.text.map(quote);
  if (query.from) terms.push(`from:${quote(query.from)}`);
  if (query.to) terms.push(`to:${quote(query.to)}`);
  if (query.subject) terms.push(`subject:${quote(query.subject)}`);
  if (category) terms.push(`category:${quote(category)}`);
  // A day wider each way: KQL dates are whole days and the exact bounds apply in `matches`.
  if (query.after) terms.push(`received>=${day(new Date(query.after.getTime() - SEARCH_DAY_MS))}`);
  if (query.before) terms.push(`received<=${day(new Date(query.before.getTime() + SEARCH_DAY_MS))}`);
  if (query.hasAttachment) terms.push('hasattachments:true');
  return `"${terms.join(' ').replace(/"/g, '\\"')}"`;
}

/** The ordered property must lead the filter, or Graph answers InefficientFilter. */
export function renderGraphFilter(query: MailQuery, excludedFolders: string[]): string {
  const terms = [`receivedDateTime ge ${(query.after ?? new Date(0)).toISOString()}`];
  if (query.before) terms.push(`receivedDateTime lt ${query.before.toISOString()}`);
  if (query.unread !== undefined) terms.push(`isRead eq ${!query.unread}`);
  if (query.hasAttachment) terms.push('hasAttachments eq true');
  for (const id of excludedFolders) terms.push(`parentFolderId ne ${literal(id)}`);
  return terms.join(' and ');
}

/**
 * The only part of a next link kept. Cursors pass through clients unsigned, so
 * following a returned URL would let a client send the bearer token anywhere.
 */
function cursorFrom(nextLink: string | undefined): string | undefined {
  if (!nextLink) return undefined;
  let params: URLSearchParams;
  try {
    params = new URL(nextLink).searchParams;
  } catch {
    log.warn('graph.cursor_unreadable', {});
    return undefined;
  }
  const token = params.get('$skiptoken');
  if (token) return `t${token}`;
  const skip = params.get('$skip');
  if (skip && /^\d+$/.test(skip)) return `s${skip}`;
  log.warn('graph.cursor_unreadable', {});
  return undefined;
}

function pagingParams(cursor: string | undefined): Record<string, string> {
  if (cursor === undefined) return {};
  if (cursor.startsWith('t') && cursor.length > 1) return { $skiptoken: cursor.slice(1) };
  if (/^s\d+$/.test(cursor)) return { $skip: cursor.slice(1) };
  throw new QueryError('Invalid cursor.');
}

export class MicrosoftProvider implements MailProvider {
  readonly kind = 'microsoft';
  private folderCache: Folders | null = null;

  constructor(private readonly client: GraphClient) {}

  async getAccountAddress(): Promise<string> {
    const me = await this.client.get<{ mail?: string | null; userPrincipalName?: string }>('', { $select: 'mail,userPrincipalName' });
    const address = validAddress(me?.mail) ?? validAddress(me?.userPrincipalName);
    if (!address) throw new ProviderError('upstream_error', 'Could not read the mailbox profile.');
    return address;
  }

  private async folders(signal?: AbortSignal): Promise<Folders> {
    if (this.folderCache && Date.now() < this.folderCache.expires) return this.folderCache;
    const page = await this.client.get<GraphPage<GraphFolder>>('mailFolders', { $top: MAX_FOLDERS, $select: 'id,displayName,totalItemCount,unreadItemCount' }, signal);
    const list = page?.value ?? [];
    const known = await mapLimit(SYSTEM_FOLDERS, 2, (name) => this.client.get<{ id?: string; childFolderCount?: number }>(`mailFolders/${name}`, { $select: 'id,childFolderCount' }, signal));
    const folderOf = (name: string) => known[SYSTEM_FOLDERS.indexOf(name)];
    const idOf = (name: string): string | undefined => folderOf(name)?.id;
    const excludedSet = new Set<string>();
    const queue: string[] = [];
    for (const name of EXCLUDED_FOLDERS) {
      const root = folderOf(name);
      if (!root?.id) {
        throw new ProviderError('upstream_error', 'Could not resolve excluded mail folders.');
      }
      excludedSet.add(root.id);
      if (root.childFolderCount !== 0) queue.push(root.id);
    }
    const visited = new Set<string>();
    let childPages = 0;
    while (queue.length > 0) {
      throwIfAborted(signal);
      const parentId = queue.shift() as string;
      if (visited.has(parentId)) continue;
      visited.add(parentId);
      let cursor: string | undefined;
      const seenCursors = new Set<string>();
      do {
        if (++childPages > MAX_EXCLUDED_FOLDERS) {
          throw new ProviderError('upstream_error', 'Could not resolve excluded mail folders.');
        }
        const childPage = await this.client.get<GraphPage<GraphFolder>>(
          `mailFolders/${encodeURIComponent(parentId)}/childFolders`,
          { $top: MAX_FOLDERS, $select: 'id,childFolderCount', ...pagingParams(cursor) },
          signal,
        );
        if (!childPage) {
          throw new ProviderError('upstream_error', 'Could not resolve excluded mail folders.');
        }
        for (const child of childPage.value ?? []) {
          if (!child.id || excludedSet.has(child.id)) continue;
          excludedSet.add(child.id);
          if (excludedSet.size > MAX_EXCLUDED_FOLDERS) {
            throw new ProviderError('upstream_error', 'Could not resolve excluded mail folders.');
          }
          if (child.childFolderCount !== 0) queue.push(child.id);
        }
        const nextLink = childPage['@odata.nextLink'];
        cursor = cursorFrom(nextLink);
        if (nextLink && (!cursor || seenCursors.has(cursor))) {
          throw new ProviderError('upstream_error', 'Could not resolve excluded mail folders.');
        }
        if (cursor) seenCursors.add(cursor);
      } while (cursor !== undefined);
    }
    this.folderCache = {
      list,
      names: new Map(list.map((folder) => [folder.id, folder.displayName ?? ''])),
      system: new Set(SYSTEM_FOLDERS.map(idOf).filter((id) => id !== undefined)),
      excluded: [...excludedSet],
      expires: Date.now() + FOLDER_CACHE_MS,
    };
    return this.folderCache;
  }

  async searchMessages(query: MailQuery, page: PageRequest): Promise<MessageRefPage> {
    const folders = await this.folders(page.signal);
    const wantedLabel = query.label?.toLowerCase();
    const folder = wantedLabel === undefined ? undefined : folders.list.find((item) => item.displayName?.toLowerCase() === wantedLabel);
    const category = folder ? undefined : query.label;
    const path = folder ? `mailFolders/${encodeURIComponent(folder.id)}/messages` : 'messages';
    const excluded = new Set(folders.excluded);
    if (folder && excluded.has(folder.id)) return { refs: [] };

    const params: Record<string, string | number | undefined> = { $select: REF_FIELDS, $top: Math.min(page.pageSize, MAILBOX_MAX_PAGE_SIZE), ...pagingParams(page.cursor) };
    // $search cannot be combined with $filter or $orderby, comes back by sent date,
    // and stops at 1,000 results, which also bounds the local filtering below.
    if (needsSearch(query) || category !== undefined) {
      params.$search = renderGraphSearch(query, category);
    } else {
      params.$filter = renderGraphFilter(query, folders.excluded.slice(0, MAX_FILTER_EXCLUDED_FOLDERS));
      params.$orderby = 'receivedDateTime desc';
    }
    const result = await this.client.get<GraphPage<GraphRawMessage>>(path, params, page.signal);
    const matches = (raw: GraphRawMessage): boolean => {
      const received = new Date(raw.receivedDateTime ?? 0);
      if (raw.parentFolderId && excluded.has(raw.parentFolderId)) return false;
      if (query.after && received < query.after) return false;
      if (query.before && received >= query.before) return false;
      if (query.unread !== undefined && (raw.isRead === false) !== query.unread) return false;
      if (query.hasAttachment && !raw.hasAttachments) return false;
      return category === undefined || (raw.categories ?? []).some((item) => item.toLowerCase() === category.toLowerCase());
    };
    return {
      refs: (result?.value ?? []).filter(matches).map((raw) => ({ id: raw.id, threadId: raw.conversationId })),
      nextCursor: cursorFrom(result?.['@odata.nextLink']),
    };
  }

  private async attachments(id: string, signal?: AbortSignal): Promise<GraphAttachment[] | null> {
    const page = await this.client.get<GraphPage<GraphAttachment>>(`messages/${encodeURIComponent(id)}/attachments`, { $top: MAX_ATTACHMENTS, $select: 'id,name,contentType,size' }, signal);
    if (!page) return null;
    if (page['@odata.nextLink']) {
      log.warn('graph.too_many_attachments', {});
      return null;
    }
    const attachments = page.value ?? [];
    // Without a type an embedded message could not be told from a file.
    return attachments.every((attachment) => attachment['@odata.type']) ? attachments : null;
  }

  /** Fails closed to null: the filter must never judge a message with its attachments unread. */
  private async complete(raw: GraphRawMessage, names: Map<string, string>, signal?: AbortSignal, budget?: RequestBudget): Promise<MailMessage | null> {
    throwIfAborted(signal);
    let attachments: GraphAttachment[] = [];
    let embedded: GraphEmbeddedItem[] = [];
    if (raw.hasAttachments) {
      if (!takeBudget(budget, 1)) return null;
      const listed = await this.attachments(raw.id, signal);
      if (!listed) return null;
      attachments = listed;
      const items = attachments.filter(isEmbeddedItem);
      if (items.length > MAX_EMBEDDED_ITEMS || !takeBudget(budget, items.length)) return null;
      let failed = false;
      const expanded = await mapLimit(items, 4, async (attachment) => {
        throwIfAborted(signal);
        if (failed) return null;
        const result = await this.client.get<{ item?: GraphEmbeddedItem }>(
          `messages/${encodeURIComponent(raw.id)}/attachments/${encodeURIComponent(attachment.id)}`,
          { $expand: 'microsoft.graph.itemAttachment/item' },
          signal,
        );
        if (!result?.item) failed = true;
        return result?.item ?? null;
      });
      if (failed) return null;
      embedded = expanded as GraphEmbeddedItem[];
    }
    return parseMessage(raw, attachments, embedded, (id) => names.get(id));
  }

  async getMessage(id: string, signal?: AbortSignal): Promise<MailMessage | null> {
    if (!isGraphId(id)) return null;
    const raw = await this.client.get<GraphRawMessage>(`messages/${encodeURIComponent(id)}`, { $select: MESSAGE_FIELDS }, signal);
    if (!raw) return null;
    return this.complete(raw, (await this.folders(signal)).names, signal);
  }

  async getThread(id: string, signal?: AbortSignal): Promise<MailThread | null> {
    if (!isGraphId(id)) return null;
    const rows: GraphRawMessage[] = [];
    let more = false;
    // Not ordered by Graph: conversationId and $orderby together are refused as inefficient.
    for (let skip = 0; skip < MAX_THREAD_MESSAGES && rows.length < MAX_THREAD_MESSAGES; skip += THREAD_PAGE_SIZE) {
      throwIfAborted(signal);
      const page = await this.client.get<GraphPage<GraphRawMessage>>(
        'messages',
        {
          $filter: `conversationId eq ${literal(id)}`,
          $select: MESSAGE_FIELDS,
          $top: THREAD_PAGE_SIZE,
          $skip: skip || undefined,
        },
        signal,
      );
      const batch = page?.value ?? [];
      rows.push(...batch);
      more = Boolean(page?.['@odata.nextLink']);
      if (!more || batch.length === 0) break;
    }
    if (rows.length === 0) return null;
    const { names, excluded } = await this.folders(signal);
    const excludedIds = new Set(excluded);
    const budget: RequestBudget = { remaining: MAX_THREAD_ATTACHMENT_REQUESTS };
    const completed = await mapLimit(rows.slice(0, MAX_THREAD_MESSAGES), 4, async (raw) => {
      throwIfAborted(signal);
      if (raw.parentFolderId && excludedIds.has(raw.parentFolderId)) return null;
      return this.complete(raw, names, signal, budget);
    });
    const messages = completed.filter((message): message is MailMessage => message !== null);
    const omittedCount = rows.length - messages.length;
    return { id, messages, partial: more || omittedCount > 0, omittedCount };
  }

  async getAttachmentContent(messageId: string, attachmentId: string): Promise<Uint8Array> {
    if (!isGraphId(messageId)) throw new ProviderError('not_found', 'Attachment not found.');
    const attachment = (await this.attachments(messageId))?.find((item) => isDownloadable(item) && attachmentHandle(item.id) === attachmentId);
    if (!attachment) throw new ProviderError('not_found', 'Attachment not found.');
    const content = await this.client.getBytes(`messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachment.id)}/$value`);
    if (!content) throw new ProviderError('not_found', 'Attachment not found.');
    return content;
  }

  async getMessageMetadata(id: string, signal?: AbortSignal): Promise<MessageMetadata | null> {
    if (!isGraphId(id)) return null;
    const raw = await this.client.get<GraphRawMessage>(`messages/${encodeURIComponent(id)}`, { $select: METADATA_FIELDS }, signal);
    return raw ? parseMetadata(raw) : null;
  }

  async getMailboxStats(signal?: AbortSignal): Promise<MailboxStats> {
    const { list, system } = await this.folders(signal);
    const ordered = [...list].sort((a, b) => Number(system.has(b.id)) - Number(system.has(a.id))).slice(0, MAX_LABEL_STATS);
    return {
      // Top-level folders only, and Graph has no count of conversations.
      totalMessages: list.reduce((sum, folder) => sum + (folder.totalItemCount ?? 0), 0),
      labels: ordered.map((folder) => ({ name: folder.displayName ?? '', system: system.has(folder.id), total: folder.totalItemCount ?? 0, unread: folder.unreadItemCount ?? 0 })),
    };
  }
}
