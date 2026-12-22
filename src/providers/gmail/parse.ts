import { bodyToText, sanitizeInline } from '../../core/sanitize.js';
import type { MailAttachment, MailMessage, MessageMetadata } from '../../core/types.js';

export interface GmailHeader {
  name: string;
  value: string;
}

export interface GmailPart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailPart[];
}

export interface GmailRawMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  internalDate?: string;
  payload?: GmailPart;
}

const CATEGORIES: Record<string, string> = {
  CATEGORY_PERSONAL: 'primary',
  CATEGORY_SOCIAL: 'social',
  CATEGORY_PROMOTIONS: 'promotions',
  CATEGORY_UPDATES: 'updates',
  CATEGORY_FORUMS: 'forums',
};

export function header(part: GmailPart | undefined, name: string): string | undefined {
  const wanted = name.toLowerCase();
  return part?.headers?.find((item) => item.name.toLowerCase() === wanted)?.value;
}

function decode(data: string | undefined): string {
  return data ? Buffer.from(data, 'base64url').toString('utf8') : '';
}

function isAttachment(part: GmailPart): boolean {
  return Boolean(part.filename) || Boolean(part.body?.attachmentId);
}

function walk(part: GmailPart | undefined, visit: (part: GmailPart) => void): void {
  if (!part) return;
  visit(part);
  for (const child of part.parts ?? []) walk(child, visit);
}

function bodyOf(payload: GmailPart | undefined): string {
  const plain: string[] = [];
  const html: string[] = [];
  walk(payload, (part) => {
    if (isAttachment(part)) return;
    if (part.mimeType === 'text/plain') plain.push(decode(part.body?.data));
    else if (part.mimeType === 'text/html') html.push(decode(part.body?.data));
  });
  return bodyToText(plain.join('\n'), html.join('\n'));
}

function addressList(value: string | undefined): string[] {
  if (!value) return [];
  const items: string[] = [];
  let quoted = false;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '"') quoted = !quoted;
    else if (value[i] === ',' && !quoted) {
      items.push(value.slice(start, i));
      start = i + 1;
    }
  }
  items.push(value.slice(start));
  return items.map(sanitizeInline).filter(Boolean);
}

function categoryOf(raw: GmailRawMessage): string | undefined {
  for (const label of raw.labelIds ?? []) {
    const category = CATEGORIES[label];
    if (category) return category;
  }
  return undefined;
}

function dateOf(raw: GmailRawMessage): Date {
  return new Date(Number(raw.internalDate ?? 0));
}

/** Headers on any part below the root belong to an embedded message. */
function nestedHeaders(payload: GmailPart | undefined): { senders: string[]; subjects: string[] } {
  const senders: string[] = [];
  const subjects: string[] = [];
  walk(payload, (part) => {
    if (part === payload) return;
    const from = header(part, 'From');
    const subject = header(part, 'Subject');
    if (from) senders.push(sanitizeInline(from));
    if (subject) subjects.push(sanitizeInline(subject));
  });
  return { senders, subjects };
}

export function parseMessage(raw: GmailRawMessage, labelName: (id: string) => string): MailMessage {
  const attachments: MailAttachment[] = [];
  walk(raw.payload, (part) => {
    if (!isAttachment(part) || part.partId === undefined) return;
    attachments.push({
      // Gmail attachmentIds change between fetches, so partId is the stable handle.
      id: part.partId,
      filename: sanitizeInline(part.filename || 'attachment'),
      mimeType: part.mimeType ?? 'application/octet-stream',
      size: part.body?.size ?? 0,
    });
  });
  const bodyText = bodyOf(raw.payload);
  const nested = nestedHeaders(raw.payload);
  return {
    id: raw.id,
    threadId: raw.threadId,
    date: dateOf(raw),
    from: sanitizeInline(header(raw.payload, 'From') ?? ''),
    to: addressList(header(raw.payload, 'To')),
    cc: addressList(header(raw.payload, 'Cc')),
    subject: sanitizeInline(header(raw.payload, 'Subject') ?? ''),
    nestedSenders: nested.senders,
    nestedSubjects: nested.subjects,
    // Gmail's own snippet can include hidden preheader text; ours is scanned text.
    snippet: sanitizeInline(bodyText.slice(0, 200)),
    labels: (raw.labelIds ?? []).filter((id) => id !== 'UNREAD' && !id.startsWith('CATEGORY_')).map(labelName),
    unread: raw.labelIds?.includes('UNREAD') ?? false,
    category: categoryOf(raw),
    bodyText,
    attachments,
  };
}

export function parseMetadata(raw: GmailRawMessage): MessageMetadata {
  return {
    id: raw.id,
    date: dateOf(raw),
    from: sanitizeInline(header(raw.payload, 'From') ?? ''),
    listId: header(raw.payload, 'List-Id') ? sanitizeInline(header(raw.payload, 'List-Id') as string) : undefined,
    hasListUnsubscribe: header(raw.payload, 'List-Unsubscribe') !== undefined,
    unread: raw.labelIds?.includes('UNREAD') ?? false,
    category: categoryOf(raw),
  };
}

export function findPart(payload: GmailPart | undefined, partId: string): GmailPart | undefined {
  let found: GmailPart | undefined;
  walk(payload, (part) => {
    if (part.partId === partId && isAttachment(part)) found = part;
  });
  return found;
}
