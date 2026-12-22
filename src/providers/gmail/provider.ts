import {
  MAILBOX_MAX_PAGE_SIZE,
  ProviderError,
  mapLimit,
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
import type { MailWrites, TextEmail } from '../../core/types.js';
import type { GmailClient } from './client.js';
import { findPart, parseMessage, parseMetadata, type GmailRawMessage } from './parse.js';

const LABEL_CACHE_MS = 5 * 60_000;
const MAX_LABEL_STATS = 100;
const METADATA_HEADERS = ['From', 'List-Id', 'List-Unsubscribe', 'Date'];

interface GmailLabel {
  id: string;
  name: string;
  type?: string;
  messagesTotal?: number;
  messagesUnread?: number;
}

/** Gmail ids are URL-safe tokens. This also stops `..` being normalised out of a request path. */
function isGmailId(id: string): boolean {
  return /^[\w-]{1,256}$/.test(id);
}

function quote(value: string): string {
  return `"${value.replace(/["\\\r\n\t]/g, ' ').trim()}"`;
}

/** Everything is quoted, so client text cannot introduce Gmail operators. */
export function renderGmailQuery(query: MailQuery): string {
  const terms = query.text.map(quote);
  if (query.from) terms.push(`from:${quote(query.from)}`);
  if (query.to) terms.push(`to:${quote(query.to)}`);
  if (query.subject) terms.push(`subject:${quote(query.subject)}`);
  if (query.label) terms.push(`label:${quote(query.label)}`);
  if (query.after) terms.push(`after:${Math.floor(query.after.getTime() / 1000)}`);
  if (query.before) terms.push(`before:${Math.floor(query.before.getTime() / 1000)}`);
  if (query.unread === true) terms.push('is:unread');
  if (query.unread === false) terms.push('-is:unread');
  if (query.hasAttachment) terms.push('has:attachment');
  return terms.join(' ');
}

export class GmailProvider implements MailProvider {
  readonly kind = 'gmail';
  private labels: { names: Map<string, string>; userIds: Set<string>; expires: number } | null = null;

  readonly writes: MailWrites;
  constructor(private readonly client: GmailClient, private readonly accountAddress?: string) {
    this.writes = {
      createDraft: (email, before) => this.client.write('drafts', 'draft', { message: { raw: encodeEmail(email, this.accountAddress) } }, before),
      sendEmail: (email, before) => this.client.write('messages/send', 'send', { raw: encodeEmail(email, this.accountAddress) }, before),
      organizeMessage: async (change, before, signal) => {
        if (!isGmailId(change.messageId)) throw new ProviderError('not_found', 'Target unavailable.');
        const names = await this.labelNames(signal);
        const resolve = (label: string): string => {
          const id = [...names.entries()].find(([id, name]) => name === label && this.labels?.userIds.has(id))?.[0];
          if (!id) throw new ProviderError('not_found', 'Label unavailable. Use an existing user label.');
          return id;
        };
        const addLabelIds = change.addLabels.map(resolve), removeLabelIds = change.removeLabels.map(resolve);
        if (change.archive === true) removeLabelIds.push('INBOX');
        if (change.unread === true) addLabelIds.push('UNREAD');
        if (change.unread === false) removeLabelIds.push('UNREAD');
        await this.client.write(`messages/${encodeURIComponent(change.messageId)}/modify`, 'organize', { addLabelIds, removeLabelIds }, before);
      },
    };
  }

  async getAccountAddress(): Promise<string> {
    const profile = await this.client.get<{ emailAddress: string }>('profile');
    if (!profile) throw new ProviderError('upstream_error', 'Could not read the mailbox profile.');
    return profile.emailAddress;
  }

  private async labelNames(signal?: AbortSignal): Promise<Map<string, string>> {
    if (this.labels && Date.now() < this.labels.expires) return this.labels.names;
    const list = await this.client.get<{ labels?: GmailLabel[] }>('labels', {}, signal);
    const names = new Map((list?.labels ?? []).map((label) => [label.id, label.name]));
    this.labels = { names, userIds: new Set((list?.labels ?? []).filter(label => label.type === 'user').map(label => label.id)), expires: Date.now() + LABEL_CACHE_MS };
    return names;
  }

  async searchMessages(query: MailQuery, page: PageRequest): Promise<MessageRefPage> {
    const q = renderGmailQuery(query);
    const result = await this.client.get<{
      messages?: { id: string; threadId: string }[];
      nextPageToken?: string;
      resultSizeEstimate?: number;
    }>(
      'messages',
      {
        q: q || undefined,
        maxResults: Math.min(page.pageSize, MAILBOX_MAX_PAGE_SIZE),
        pageToken: page.cursor,
      },
      page.signal,
    );
    return {
      refs: (result?.messages ?? []).map(({ id, threadId }) => ({ id, threadId })),
      nextCursor: result?.nextPageToken,
      estimatedTotal: result?.resultSizeEstimate,
    };
  }

  private async rawMessage(id: string, signal?: AbortSignal): Promise<GmailRawMessage | null> {
    if (!isGmailId(id)) return null;
    return this.client.get<GmailRawMessage>(`messages/${encodeURIComponent(id)}`, { format: 'full' }, signal);
  }

  async getMessage(id: string, signal?: AbortSignal): Promise<MailMessage | null> {
    const raw = await this.rawMessage(id, signal);
    if (!raw) return null;
    const names = await this.labelNames(signal);
    return parseMessage(raw, (label) => names.get(label) ?? label);
  }

  async getThread(id: string, signal?: AbortSignal): Promise<MailThread | null> {
    if (!isGmailId(id)) return null;
    const raw = await this.client.get<{ id: string; messages?: GmailRawMessage[] }>(`threads/${encodeURIComponent(id)}`, { format: 'full' }, signal);
    if (!raw) return null;
    const names = await this.labelNames(signal);
    const messages: MailMessage[] = [];
    for (const message of raw.messages ?? []) {
      throwIfAborted(signal);
      messages.push(parseMessage(message, (label) => names.get(label) ?? label));
      await yieldToEventLoop();
    }
    return { id: raw.id, messages };
  }

  async getAttachmentContent(messageId: string, attachmentId: string): Promise<Uint8Array> {
    // Re-resolved from the message: Gmail's own attachment ids are not stable.
    const part = findPart((await this.rawMessage(messageId))?.payload, attachmentId);
    if (!part) throw new ProviderError('not_found', 'Attachment not found.');
    if (part.body?.data) return Buffer.from(part.body.data, 'base64url');
    if (!part.body?.attachmentId) return new Uint8Array();
    const body = await this.client.get<{ data?: string }>(
      `messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(part.body.attachmentId)}`,
    );
    if (!body?.data) throw new ProviderError('not_found', 'Attachment not found.');
    return Buffer.from(body.data, 'base64url');
  }

  async getMessageMetadata(id: string, signal?: AbortSignal): Promise<MessageMetadata | null> {
    if (!isGmailId(id)) return null;
    const raw = await this.client.get<GmailRawMessage>(
      `messages/${encodeURIComponent(id)}`,
      {
        format: 'metadata',
        metadataHeaders: METADATA_HEADERS,
      },
      signal,
    );
    return raw ? parseMetadata(raw) : null;
  }

  async getMailboxStats(signal?: AbortSignal): Promise<MailboxStats> {
    const profile = await this.client.get<{ messagesTotal?: number; threadsTotal?: number }>('profile', {}, signal);
    const list = await this.client.get<{ labels?: GmailLabel[] }>('labels', {}, signal);
    const ordered = (list?.labels ?? []).sort((a, b) => Number(b.type === 'system') - Number(a.type === 'system')).slice(0, MAX_LABEL_STATS);
    const labels = await mapLimit(ordered, 5, async (label): Promise<MailLabelStats> => {
      const detail = await this.client.get<GmailLabel>(`labels/${encodeURIComponent(label.id)}`, {}, signal);
      return {
        name: label.name,
        system: label.type === 'system',
        total: detail?.messagesTotal ?? 0,
        unread: detail?.messagesUnread ?? 0,
      };
    });
    return { totalMessages: profile?.messagesTotal ?? 0, totalThreads: profile?.threadsTotal ?? 0, labels };
  }
}

/** Structured UTF-8 plain text only. No caller-controlled From, headers or MIME. */
export function encodeEmail(email: TextEmail, sender?: string): string {
  if (!sender || !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+$/.test(sender) || sender.length > 254) throw new ProviderError('scope_violation', 'Account sender address is invalid.');
  const words: string[] = [];
  let chunk = '';
  for (const char of email.subject) {
    if (Buffer.byteLength(chunk + char) > 36) { words.push(`=?UTF-8?B?${Buffer.from(chunk).toString('base64')}?=`); chunk = ''; }
    chunk += char;
  }
  if (chunk) words.push(`=?UTF-8?B?${Buffer.from(chunk).toString('base64')}?=`);
  const header = [`From: ${sender}`, `To: ${email.to.join(',\r\n ')}`, ...(email.cc.length ? [`Cc: ${email.cc.join(',\r\n ')}`] : []), ...(email.bcc.length ? [`Bcc: ${email.bcc.join(',\r\n ')}`] : []), `Subject: ${words.join('\r\n ')}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64'];
  const body = Buffer.from(email.body.replace(/\r?\n/g, '\r\n')).toString('base64').match(/.{1,76}/g)?.join('\r\n') ?? '';
  return Buffer.from(header.join('\r\n') + '\r\n\r\n' + body + '\r\n').toString('base64url');
}
