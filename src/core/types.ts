/** Provider-neutral mail model. The tool layer depends on this file, never on a provider. */

export interface MailQuery {
  text: string[];
  from?: string;
  to?: string;
  subject?: string;
  after?: Date;
  before?: Date;
  unread?: boolean;
  hasAttachment?: boolean;
  label?: string;
}

export interface MailAttachment {
  /** Stable for the message. Providers must not expose volatile handles here. */
  id: string;
  filename: string;
  mimeType: string;
  size: number;
}

export interface MailMessage {
  id: string;
  threadId: string;
  date: Date;
  from: string;
  to: string[];
  cc: string[];
  subject: string;
  /** From and Subject of messages embedded in this one. Filter input only, never returned. */
  nestedSenders: string[];
  nestedSubjects: string[];
  /** Names of attachments not offered to clients. Filter input only, never returned. */
  unlistedAttachmentNames?: string[];
  snippet: string;
  labels: string[];
  unread: boolean;
  category?: string;
  /** Plain text, already reduced from HTML where needed. */
  bodyText: string;
  attachments: MailAttachment[];
}

export interface MailThread {
  id: string;
  messages: MailMessage[];
  /** The provider left some of the thread out, so clients must be told it is partial. */
  partial?: boolean;
  /** Omitted rows known to the provider; audit only, never a client count. */
  omittedCount?: number;
}

export interface MessageMetadata {
  id: string;
  date: Date;
  /** Raw sender header. */
  from: string;
  listId?: string;
  hasListUnsubscribe: boolean;
  unread: boolean;
  category?: string;
}

export interface MailLabelStats {
  name: string;
  system: boolean;
  total: number;
  unread: number;
}

export interface MailboxStats {
  totalMessages: number;
  /** Absent where the provider does not count conversations. */
  totalThreads?: number;
  labels: MailLabelStats[];
}

export interface MessageRef {
  id: string;
  threadId: string;
}

export interface MessageRefPage {
  refs: MessageRef[];
  nextCursor?: string;
  /** Provider estimate of total matches, not an exact count. */
  estimatedTotal?: number;
}

export interface PageRequest {
  pageSize: number;
  cursor?: string;
  signal?: AbortSignal;
}

/** Largest attachment returned: 25 MiB, which covers the usual 25 MB sending limit. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export const MAILBOX_MAX_PAGE_SIZE = 500;

export interface TextEmail {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
}
export interface OrganizeMessage {
  messageId: string;
  addLabels: string[];
  removeLabels: string[];
  archive?: boolean;
  unread?: boolean;
}
/** Synchronous final authority + durable intent check, invoked after all async preparation. */
export type BeforeWrite = () => void;
export interface MailWrites {
  createDraft(email: TextEmail, beforeEffect: BeforeWrite): Promise<void>;
  sendEmail(email: TextEmail, beforeEffect: BeforeWrite): Promise<void>;
  organizeMessage(change: OrganizeMessage, beforeEffect: BeforeWrite, signal?: AbortSignal): Promise<void>;
}

/**
 * All a provider must do. Implementations return null for a message or thread
 * that no longer exists, and throw ProviderError otherwise. A provider given a
 * signal stops promptly when it fires, including during backoff, and throws
 * RequestAborted.
 */
export interface MailProvider {
  readonly kind: string;
  /** Optional: absence means every write is unsupported. */
  readonly writes?: MailWrites;
  getAccountAddress(): Promise<string>;
  /** Refs for a query, newest first. */
  searchMessages(query: MailQuery, page: PageRequest): Promise<MessageRefPage>;
  getMessage(id: string, signal?: AbortSignal): Promise<MailMessage | null>;
  getThread(id: string, signal?: AbortSignal): Promise<MailThread | null>;
  getAttachmentContent(messageId: string, attachmentId: string): Promise<Uint8Array>;
  /** Headers and flags only: must not fetch message bodies. */
  getMessageMetadata(id: string, signal?: AbortSignal): Promise<MessageMetadata | null>;
  getMailboxStats(signal?: AbortSignal): Promise<MailboxStats>;
}

export type ProviderErrorCode =
  | 'not_found'
  | 'auth_expired'
  | 'scope_violation'
  | 'rate_limited'
  | 'recipient_not_allowed'
  | 'upstream_error'
  | 'uncertain'
  | 'unsupported';

/** Messages are fixed strings: upstream response bodies must never reach one. */
export class ProviderError extends Error {
  override name = 'ProviderError';
  constructor(
    readonly code: ProviderErrorCode,
    message: string,
    readonly status?: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

/** The caller stopped waiting, so remaining provider calls would be wasted quota. */
export class RequestAborted extends Error {
  override name = 'RequestAborted';
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new RequestAborted('The request was cancelled.');
}

/** Lets queued I/O run between pieces of synchronous work on hostile content. */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index] as T, index);
      await yieldToEventLoop();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
