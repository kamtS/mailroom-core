import PostalMime, { decodeWords, type Address, type Email } from 'postal-mime';
import type { MessageStructureObject } from 'imapflow';
import { MAX_SCAN_CHARS } from '../../core/filter.js';
import { bodyToText, sanitizeInline, sanitizeText } from '../../core/sanitize.js';
import { ProviderError, type MailAttachment, type MailMessage, type MessageMetadata } from '../../core/types.js';
import { encodeImapAttachmentId } from './ids.js';

export const MAX_RAW_MESSAGE_BYTES = 4 * 1024 * 1024;
export const MAX_PART_FETCH_BYTES = 1024 * 1024;
export const MAX_EMBEDDED_COUNT = 10;
export const MAX_EMBEDDED_BYTES = 512 * 1024;
const MAX_STRUCTURE_DEPTH = 16;
const MAX_STRUCTURE_PARTS = 200;
const MAX_EMBEDDED_DEPTH = 2;
const MAX_HEADER_BYTES = 64 * 1024;

export interface StructurePart {
  part: string;
  mimeType: string;
  filename: string;
  size: number;
  charset?: string;
}

export interface ClassifiedStructure {
  textParts: StructurePart[];
  embeddedParts: StructurePart[];
  attachments: MailAttachment[];
}

export function isEmbeddedMail(mimeType: string | undefined, filename: string | null | undefined): boolean {
  const mime = (mimeType ?? '').split(';', 1)[0]!.trim().toLowerCase();
  if (mime === 'message/rfc822' || mime === 'message/global') return true;
  return Boolean(filename && /\.eml$/i.test(filename.trim()));
}

function structureFilename(node: MessageStructureObject): string {
  const raw = node.dispositionParameters?.filename ?? node.parameters?.name ?? '';
  if (!raw) return '';
  try {
    return sanitizeInline(decodeWords(raw));
  } catch {
    return sanitizeInline(raw);
  }
}

/**
 * BODYSTRUCTURE gives the size on the wire. Base64 with 76-character lines and CRLF is
 * 78 octets for every 57 bytes, so a 25 MiB file is listed as about 36 MiB.
 * Padding can hide two bytes, so this rounds down: a file at the cap must not be refused.
 */
function decodedSize(size: number, encoding: string | undefined): number {
  return encoding?.toLowerCase() === 'base64' ? Math.max(0, Math.floor((size * 57) / 78) - 2) : size;
}

/** Walks IMAP BODYSTRUCTURE with strict depth/node bounds. Never exposes embedded mail for download. */
export function classifyBodyStructure(root: MessageStructureObject | undefined): ClassifiedStructure {
  const textParts: StructurePart[] = [];
  const embeddedParts: StructurePart[] = [];
  const attachments: MailAttachment[] = [];
  if (!root) return { textParts, embeddedParts, attachments };

  let visited = 0;
  const walk = (node: MessageStructureObject, depth: number): void => {
    if (depth > MAX_STRUCTURE_DEPTH || ++visited > MAX_STRUCTURE_PARTS) {
      throw new ProviderError('upstream_error', 'Message structure is too complex to parse safely.');
    }
    const type = (node.type ?? '').toLowerCase();
    if (node.childNodes && node.childNodes.length > 0 && type.startsWith('multipart/')) {
      for (const child of node.childNodes) walk(child, depth + 1);
      return;
    }
    const part = node.part ?? '1';
    const filename = structureFilename(node);
    const size = Math.max(0, Number.isFinite(node.size) ? Number(node.size) : 0);
    const disposition = (node.disposition ?? '').toLowerCase();

    if (isEmbeddedMail(type, filename)) {
      embeddedParts.push({ part, mimeType: type || 'message/rfc822', filename: filename || 'embedded.eml', size });
      return;
    }

    const isExplicitAttachment = disposition === 'attachment' || Boolean(filename);
    if (!isExplicitAttachment && (type === 'text/plain' || type === 'text/html')) {
      textParts.push({ part, mimeType: type, filename: '', size, charset: node.parameters?.charset });
      return;
    }

    if (isExplicitAttachment || (!type.startsWith('multipart/') && disposition !== 'inline')) {
      const id = encodeImapAttachmentId(part);
      if (id) {
        attachments.push({
          id,
          filename: filename || 'attachment',
          mimeType: type || 'application/octet-stream',
          size: decodedSize(size, node.encoding),
        });
      }
    }
  };

  walk(root, 0);
  return { textParts, embeddedParts, attachments };
}

function formatAddress(addr: Address | undefined): string[] {
  if (!addr) return [];
  if (addr.group) {
    return addr.group.flatMap((member) => formatAddress(member));
  }
  const name = addr.name ? sanitizeInline(addr.name) : '';
  const email = addr.address ? sanitizeInline(addr.address) : '';
  if (name && email && name.toLowerCase() !== email.toLowerCase()) return [`${name} <${email}>`];
  if (email) return [email];
  if (name) return [name];
  return [];
}

function formatAddressList(list: Address[] | undefined): string[] {
  return (list ?? []).flatMap((addr) => formatAddress(addr)).filter(Boolean);
}

function parseMime(raw: Buffer | Uint8Array): Promise<Email> {
  return PostalMime.parse(raw, {
    forceRfc822Attachments: true,
    maxNestingDepth: 32,
    maxHeadersSize: 512 * 1024,
    maxPartCount: 256,
    maxRfc822NestingDepth: 0,
  });
}

function attachmentBytes(content: ArrayBuffer | Uint8Array | string): Uint8Array {
  if (content instanceof Uint8Array) return content;
  if (content instanceof ArrayBuffer) return new Uint8Array(content);
  return Buffer.from(content, 'utf8');
}

/**
 * Always reduce through Mailroom's own HTML sanitizer when HTML is present:
 * postal-mime's synthesized `email.text` strips tags without checking hidden styles.
 */
function reduceEmailBody(email: Email): string {
  const reduced = email.html ? bodyToText(undefined, email.html) : bodyToText(email.text, undefined);
  return reduced.length > MAX_SCAN_CHARS ? sanitizeText(reduced.slice(0, MAX_SCAN_CHARS)) : reduced;
}

async function extractEmbedded(
  email: Email,
  depth: number,
  state: { count: number; senders: string[]; subjects: string[]; bodies: string[] },
): Promise<void> {
  for (const att of email.attachments) {
    if (!isEmbeddedMail(att.mimeType, att.filename)) continue;
    if (depth >= MAX_EMBEDDED_DEPTH || ++state.count > MAX_EMBEDDED_COUNT) {
      throw new ProviderError('upstream_error', 'Embedded message nesting exceeds safety limit.');
    }
    const bytes = attachmentBytes(att.content);
    if (bytes.byteLength > MAX_EMBEDDED_BYTES) {
      throw new ProviderError('upstream_error', 'Embedded message exceeds safety size limit.');
    }
    let nested: Email;
    try {
      nested = await parseMime(bytes);
    } catch {
      throw new ProviderError('upstream_error', 'Could not safely parse embedded message.');
    }
    for (const s of [...formatAddress(nested.from), ...formatAddress(nested.sender)]) {
      if (s) state.senders.push(s);
    }
    if (nested.subject) state.subjects.push(sanitizeInline(nested.subject));
    const reduced = reduceEmailBody(nested);
    if (reduced) state.bodies.push(reduced);
    await extractEmbedded(nested, depth + 1, state);
  }
}

/**
 * Joins outer and embedded reduced bodies within MAX_SCAN_CHARS so an oversized outer
 * body cannot push an embedded message past the filter window, and runs sanitizeText last.
 */
function combineBodies(outer: string, embedded: string[]): string {
  if (embedded.length === 0) return outer.length > MAX_SCAN_CHARS ? sanitizeText(outer.slice(0, MAX_SCAN_CHARS)) : outer;
  const parts = [outer, ...embedded].filter(Boolean);
  if (parts.length === 0) return '';
  const total = parts.reduce((sum, p) => sum + p.length, 0) + (parts.length - 1);
  if (total <= MAX_SCAN_CHARS) return sanitizeText(parts.join('\n'));
  const share = Math.max(256, Math.floor((MAX_SCAN_CHARS - parts.length) / parts.length));
  return sanitizeText(parts.map((part) => part.slice(0, share)).join('\n')).slice(0, MAX_SCAN_CHARS);
}

export interface ParseImapMessageInput {
  id: string;
  threadId: string;
  folder: string;
  flags: Set<string>;
  internalDate?: Date | string;
  raw?: Buffer;
  /** Used when raw message exceeded MAX_RAW_MESSAGE_BYTES and only headers + parts were fetched. */
  headerBytes?: Buffer;
  textParts?: { mimeType: string; content: string }[];
  embeddedRawParts?: Buffer[];
  structureAttachments?: MailAttachment[];
}

function validDate(value: Date | string | undefined, fallback: Date | string | undefined): Date {
  for (const candidate of [value, fallback]) {
    if (candidate instanceof Date && !Number.isNaN(candidate.getTime())) return candidate;
    if (typeof candidate === 'string' && candidate) {
      const parsed = new Date(candidate);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
  }
  return new Date(0);
}

export async function parseImapMessage(input: ParseImapMessageInput): Promise<MailMessage> {
  const unread = !input.flags.has('\\Seen');
  const labels = [sanitizeInline(input.folder)].filter(Boolean);

  if (input.raw) {
    let email: Email;
    try {
      email = await parseMime(input.raw);
    } catch {
      throw new ProviderError('upstream_error', 'Could not safely parse message content.');
    }
    const embedded = { count: 0, senders: [] as string[], subjects: [] as string[], bodies: [] as string[] };
    await extractEmbedded(email, 0, embedded);
    const outerBody = reduceEmailBody(email);
    const bodyText = combineBodies(outerBody, embedded.bodies);
    const attachments: MailAttachment[] = input.structureAttachments
      ? input.structureAttachments.filter((att) => !isEmbeddedMail(att.mimeType, att.filename))
      : [];
    return {
      id: input.id,
      threadId: input.threadId,
      date: validDate(email.date, input.internalDate),
      from: formatAddress(email.from)[0] ?? '',
      to: formatAddressList(email.to),
      cc: formatAddressList(email.cc),
      subject: sanitizeInline(email.subject ?? ''),
      nestedSenders: embedded.senders,
      nestedSubjects: embedded.subjects,
      snippet: sanitizeInline(bodyText.slice(0, 200)),
      labels,
      unread,
      bodyText,
      attachments,
    };
  }

  // Fallback path for very large messages (> MAX_RAW_MESSAGE_BYTES) where only headers + text/embedded parts were fetched.
  const headers = parseRawHeaders(input.headerBytes ?? Buffer.alloc(0));
  const plain: string[] = [];
  const html: string[] = [];
  for (const part of input.textParts ?? []) {
    if (part.mimeType === 'text/plain') plain.push(part.content);
    else if (part.mimeType === 'text/html') html.push(part.content);
  }
  const embedded = { count: 0, senders: [] as string[], subjects: [] as string[], bodies: [] as string[] };
  for (const rawEmbedded of input.embeddedRawParts ?? []) {
    if (++embedded.count > MAX_EMBEDDED_COUNT || rawEmbedded.byteLength > MAX_EMBEDDED_BYTES) {
      throw new ProviderError('upstream_error', 'Embedded message exceeds safety limit.');
    }
    let nested: Email;
    try {
      nested = await parseMime(rawEmbedded);
    } catch {
      throw new ProviderError('upstream_error', 'Could not safely parse embedded message.');
    }
    for (const s of [...formatAddress(nested.from), ...formatAddress(nested.sender)]) {
      if (s) embedded.senders.push(s);
    }
    if (nested.subject) embedded.subjects.push(sanitizeInline(nested.subject));
    const reduced = reduceEmailBody(nested);
    if (reduced) embedded.bodies.push(reduced);
    await extractEmbedded(nested, 1, embedded);
  }
  const outerBody = bodyToText(plain.join('\n'), html.join('\n'));
  const bodyText = combineBodies(outerBody, embedded.bodies);
  const attachments = (input.structureAttachments ?? []).filter((att) => !isEmbeddedMail(att.mimeType, att.filename));
  return {
    id: input.id,
    threadId: input.threadId,
    date: validDate(headers.get('date'), input.internalDate),
    from: decodeHeaderValue(headers.get('from') ?? ''),
    to: splitAddressHeader(headers.get('to')),
    cc: splitAddressHeader(headers.get('cc')),
    subject: decodeHeaderValue(headers.get('subject') ?? ''),
    nestedSenders: embedded.senders,
    nestedSubjects: embedded.subjects,
    snippet: sanitizeInline(bodyText.slice(0, 200)),
    labels,
    unread,
    bodyText,
    attachments,
  };
}

/** Linear-time RFC 5322 header parser bounded to MAX_HEADER_BYTES. */
export function parseRawHeaders(raw: Buffer): Map<string, string> {
  const text = raw.subarray(0, MAX_HEADER_BYTES).toString('utf8');
  const lines = text.split(/\r?\n/);
  const headers = new Map<string, string>();
  let currentKey = '';
  for (const line of lines) {
    if (line === '') break;
    if ((line.startsWith(' ') || line.startsWith('\t')) && currentKey) {
      headers.set(currentKey, `${headers.get(currentKey) ?? ''} ${line.trim()}`);
      continue;
    }
    const colon = line.indexOf(':');
    if (colon <= 0) {
      currentKey = '';
      continue;
    }
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (!headers.has(key)) {
      headers.set(key, value);
      currentKey = key;
    } else {
      // Do not fold continuation lines from a duplicate header onto the first occurrence.
      currentKey = '';
    }
  }
  return headers;
}

function decodeHeaderValue(value: string): string {
  if (!value) return '';
  try {
    return sanitizeInline(decodeWords(value));
  } catch {
    return sanitizeInline(value);
  }
}

function splitAddressHeader(value: string | undefined): string[] {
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
  return items.map(decodeHeaderValue).filter(Boolean);
}

export function parseImapMetadata(input: {
  id: string;
  flags: Set<string>;
  internalDate?: Date | string;
  headerBytes?: Buffer;
}): MessageMetadata {
  const headers = parseRawHeaders(input.headerBytes ?? Buffer.alloc(0));
  const listId = headers.get('list-id');
  return {
    id: input.id,
    date: validDate(headers.get('date'), input.internalDate),
    from: decodeHeaderValue(headers.get('from') ?? ''),
    listId: listId ? decodeHeaderValue(listId) : undefined,
    hasListUnsubscribe: headers.has('list-unsubscribe'),
    unread: !input.flags.has('\\Seen'),
  };
}

// Printable ASCII only (RFC 5322 msg-id characters, excluding angle brackets, whitespace, and controls).
const MSG_ID_TOKEN = /<([\x21-\x3b\x3d\x3f-\x7e]{1,250})>/g;

export function extractMessageIds(value: string | undefined): string[] {
  if (!value) return [];
  const out: string[] = [];
  for (const match of value.slice(0, 4096).matchAll(MSG_ID_TOKEN)) {
    out.push(`<${match[1]!}>`);
    if (out.length >= 20) break;
  }
  return out;
}

export function parseThreadHeaders(headerBytes: Buffer): { messageId?: string; references: string[] } {
  const headers = parseRawHeaders(headerBytes);
  const messageId = extractMessageIds(headers.get('message-id'))[0];
  const refs = [
    ...extractMessageIds(headers.get('references')),
    ...extractMessageIds(headers.get('in-reply-to')),
  ];
  const unique = [...new Set(refs)];
  return { messageId, references: unique };
}
