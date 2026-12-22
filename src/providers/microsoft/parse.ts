import { createHash } from 'node:crypto';
import { MAX_SCAN_CHARS } from '../../core/filter.js';
import { bodyToText, sanitizeInline, sanitizeText } from '../../core/sanitize.js';
import type { MailAttachment, MailMessage, MessageMetadata } from '../../core/types.js';

interface GraphAddress {
  emailAddress?: { name?: string; address?: string };
}

interface GraphBody {
  contentType?: string;
  content?: string;
}

export interface GraphAttachment {
  '@odata.type'?: string;
  id: string;
  name?: string;
  contentType?: string;
  size?: number;
}

/** A message, or any other Outlook item, embedded as an attachment. */
export interface GraphEmbeddedItem {
  from?: GraphAddress;
  sender?: GraphAddress;
  subject?: string;
  body?: GraphBody;
}

export interface GraphRawMessage {
  id: string;
  conversationId: string;
  receivedDateTime?: string;
  from?: GraphAddress;
  toRecipients?: GraphAddress[];
  ccRecipients?: GraphAddress[];
  subject?: string;
  body?: GraphBody;
  isRead?: boolean;
  hasAttachments?: boolean;
  parentFolderId?: string;
  categories?: string[];
  inferenceClassification?: string;
  internetMessageHeaders?: { name: string; value: string }[];
}

function displayAddress(value: GraphAddress | undefined): string {
  const { name, address } = value?.emailAddress ?? {};
  if (name && address && name !== address) return sanitizeInline(`${name} <${address}>`);
  return sanitizeInline(address ?? name ?? '');
}

function addressList(values: GraphAddress[] | undefined): string[] {
  return (values ?? []).map(displayAddress).filter(Boolean);
}

function dateOf(raw: GraphRawMessage): Date {
  return new Date(raw.receivedDateTime ?? 0);
}

function categoryOf(raw: GraphRawMessage): string | undefined {
  return raw.inferenceClassification?.toLowerCase();
}

function header(raw: GraphRawMessage, name: string): string | undefined {
  const wanted = name.toLowerCase();
  return raw.internetMessageHeaders?.find((item) => item.name.toLowerCase() === wanted)?.value;
}

/** Attachment ids can outrun the tool schema, so clients get a stable hash of one instead. */
export function attachmentHandle(id: string): string {
  return createHash('sha256').update(id).digest('base64url').slice(0, 32);
}

/**
 * Only plain files are offered to clients. A link holds no content here, and the
 * raw MIME of embedded mail would carry encoded text and deeper messages past the
 * scan, so its body reaches clients through `bodyText` instead.
 */
export function isDownloadable(attachment: GraphAttachment): boolean {
  if (attachment['@odata.type'] !== '#microsoft.graph.fileAttachment') return false;
  return attachment.contentType?.toLowerCase() !== 'message/rfc822' && !/\.eml$/i.test(attachment.name ?? '');
}

export function isEmbeddedItem(attachment: GraphAttachment): boolean {
  return attachment['@odata.type'] === '#microsoft.graph.itemAttachment';
}

/** Always Mailroom's own reduction of the HTML: Graph's text form keeps hidden text. */
export function parseMessage(raw: GraphRawMessage, attachments: GraphAttachment[], embedded: GraphEmbeddedItem[], folderName: (id: string) => string | undefined): MailMessage {
  // One at a time: bodyToText treats its two inputs as alternatives of a single body.
  const bodies = [raw.body, ...embedded.map((item) => item.body)]
    .filter((body) => body?.content)
    .map((body) => (body?.contentType?.toLowerCase() === 'html' ? bodyToText(undefined, body.content) : bodyToText(body?.content, undefined)))
    .filter(Boolean);
  const total = bodies.reduce((sum, body) => sum + body.length + 1, 0);
  const share = Math.floor(MAX_SCAN_CHARS / Math.max(bodies.length, 1));
  const joined = (total <= MAX_SCAN_CHARS ? bodies : bodies.map((body) => body.slice(0, share))).join('\n').slice(0, MAX_SCAN_CHARS);
  // Removing content can join its neighbours, including across body boundaries.
  const bodyText = sanitizeText(joined).slice(0, MAX_SCAN_CHARS);
  const listed: MailAttachment[] = attachments.filter(isDownloadable).map((attachment) => ({
    id: attachmentHandle(attachment.id),
    filename: sanitizeInline(attachment.name || 'attachment'),
    mimeType: attachment.contentType ?? 'application/octet-stream',
    size: attachment.size ?? 0,
  }));
  const folder = raw.parentFolderId ? folderName(raw.parentFolderId) : undefined;
  return {
    id: raw.id,
    threadId: raw.conversationId,
    date: dateOf(raw),
    from: displayAddress(raw.from),
    to: addressList(raw.toRecipients),
    cc: addressList(raw.ccRecipients),
    subject: sanitizeInline(raw.subject ?? ''),
    nestedSenders: embedded.flatMap((item) => [item.from, item.sender]).map(displayAddress).filter(Boolean),
    nestedSubjects: embedded.map((item) => sanitizeInline(item.subject ?? '')).filter(Boolean),
    unlistedAttachmentNames: attachments.filter((attachment) => !isDownloadable(attachment)).map((attachment) => sanitizeInline(attachment.name ?? '')).filter(Boolean),
    // Graph's bodyPreview can include hidden preheader text; ours is scanned text.
    snippet: sanitizeInline(bodyText.slice(0, 200)),
    labels: [...(folder ? [folder] : []), ...(raw.categories ?? [])].map(sanitizeInline),
    unread: raw.isRead === false,
    category: categoryOf(raw),
    bodyText,
    attachments: listed,
  };
}

export function parseMetadata(raw: GraphRawMessage): MessageMetadata {
  const listId = header(raw, 'List-Id');
  return {
    id: raw.id,
    date: dateOf(raw),
    from: displayAddress(raw.from),
    listId: listId ? sanitizeInline(listId) : undefined,
    hasListUnsubscribe: header(raw, 'List-Unsubscribe') !== undefined,
    unread: raw.isRead === false,
    category: categoryOf(raw),
  };
}
