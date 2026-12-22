import { sanitizeInline, sanitizeText } from '../core/sanitize.js';
import { MAX_SCAN_CHARS } from '../core/filter.js';
import type { CalendarEvent, CalendarInfo, FreeBusyResult } from '../core/calendar.js';
import type { ChatMessage, ChatSpace } from '../core/chat.js';
import type { InboxReport } from '../core/report.js';
import type { MailAttachment, MailMessage } from '../core/types.js';
import type { ReportConfig } from '../store/store.js';

/** Explicit field picks: a provider adding a field must not automatically expose it. */
export function summaryView(mailboxId: string, message: MailMessage) {
  return {
    mailbox: mailboxId,
    id: message.id,
    thread_id: message.threadId,
    date: message.date.toISOString(),
    from: sanitizeInline(message.from),
    subject: sanitizeInline(message.subject),
    snippet: sanitizeInline(message.snippet),
    unread: message.unread,
    labels: message.labels.map(sanitizeInline),
    category: message.category,
    has_attachments: message.attachments.length > 0,
  };
}

export function attachmentMetadataView(attachment: MailAttachment, size = attachment.size) {
  return { filename: sanitizeInline(attachment.filename), mime_type: sanitizeInline(attachment.mimeType), size };
}

export function messageView(mailboxId: string, message: MailMessage) {
  return {
    mailbox: mailboxId,
    id: message.id,
    thread_id: message.threadId,
    date: message.date.toISOString(),
    from: sanitizeInline(message.from),
    to: message.to.map(sanitizeInline),
    cc: message.cc.map(sanitizeInline),
    subject: sanitizeInline(message.subject),
    unread: message.unread,
    labels: message.labels.map(sanitizeInline),
    category: message.category,
    attachments: message.attachments.map((attachment) => ({
      id: attachment.id,
      ...attachmentMetadataView(attachment),
    })),
    // Never longer than the filter's scan window, so nothing unscanned is returned.
    body: message.bodyText.slice(0, MAX_SCAN_CHARS),
    body_truncated: message.bodyText.length > MAX_SCAN_CHARS,
  };
}

export function reportView(mailboxId: string, report: InboxReport, config: ReportConfig | undefined) {
  const labels = config?.systemLabelsOnly ? report.labels.filter((label) => label.system) : report.labels;
  return {
    mailbox: mailboxId,
    window: report.window,
    sampling: report.sampling,
    mailboxTotals: report.mailboxTotals,
    window_totals: report.window_totals,
    categories: report.categories.map((item) => ({ ...item, category: sanitizeInline(item.category) })),
    topSenders: config?.omitTopSenders
      ? undefined
      : report.topSenders.map((item) => ({ ...item, sender: sanitizeInline(item.sender) })),
    neverOpenedNewsletters: report.neverOpenedNewsletters.map((item) => ({
      ...item,
      sender: sanitizeInline(item.sender),
      listId: item.listId === undefined ? undefined : sanitizeInline(item.listId),
    })),
    oldestUnread: report.oldestUnread,
    labels: labels.map((label) => ({ ...label, name: sanitizeInline(label.name) })),
    note: report.note,
  };
}

export function chatSpaceView(mailboxId: string, space: ChatSpace) {
  return {
    mailbox: mailboxId,
    name: space.name,
    display_name: sanitizeInline(space.displayName),
    type: space.type === undefined ? undefined : sanitizeInline(space.type),
  };
}

export function chatMessageSummaryView(mailboxId: string, message: ChatMessage) {
  const text = chatMessageText(message);
  return {
    mailbox: mailboxId,
    name: message.name,
    space: message.spaceName,
    thread_name: message.threadName,
    date: message.createTime.toISOString(),
    sender: sanitizeInline(message.senderDisplayName),
    text: text.slice(0, 240),
    text_truncated: message.text.length > MAX_SCAN_CHARS || text.length > 240,
  };
}

function chatMessageText(message: ChatMessage): string {
  // Sanitize before filtering; removals can join sensitive words together.
  return sanitizeText(message.text.slice(0, MAX_SCAN_CHARS)).slice(0, MAX_SCAN_CHARS);
}

export function chatMessageView(mailboxId: string, message: ChatMessage) {
  const text = chatMessageText(message);
  return {
    mailbox: mailboxId,
    name: message.name,
    space: message.spaceName,
    thread_name: message.threadName,
    date: message.createTime.toISOString(),
    sender: sanitizeInline(message.senderDisplayName),
    text,
    text_truncated: message.text.length > MAX_SCAN_CHARS,
  };
}

export function calendarView(mailboxId: string, calendar: CalendarInfo) {
  return {
    mailbox: mailboxId,
    id: calendar.id,
    name: sanitizeInline(calendar.summary),
    primary: calendar.primary,
    time_zone: calendar.timeZone === undefined ? undefined : sanitizeInline(calendar.timeZone),
  };
}

const EVENT_TEXT_CAP = 240;

/** Text fields exactly as returned, so the filter scans what the client would see. */
export function eventText(event: CalendarEvent, full: boolean): { title: string; description: string; location: string } {
  const cap = full ? MAX_SCAN_CHARS : EVENT_TEXT_CAP;
  return {
    title: event.summary.slice(0, cap),
    description: (event.description ?? '').slice(0, cap),
    location: (event.location ?? '').slice(0, cap),
  };
}

function eventFields(mailboxId: string, event: CalendarEvent, full: boolean) {
  const text = eventText(event, full);
  const truncated = text.title.length < event.summary.length || text.description.length < (event.description ?? '').length || text.location.length < (event.location ?? '').length;
  return {
    mailbox: mailboxId,
    calendar: event.calendarId,
    id: event.id,
    title: sanitizeInline(text.title),
    description: event.description === undefined ? undefined : sanitizeInline(text.description),
    location: event.location === undefined ? undefined : sanitizeInline(text.location),
    start: event.start.toISOString(),
    end: event.end.toISOString(),
    all_day: event.allDay,
    time_zone: event.timeZone === undefined ? undefined : sanitizeInline(event.timeZone),
    status: sanitizeInline(event.status),
    recurring: event.recurring,
    attendee_count: event.attendeeCount,
    text_truncated: truncated,
  };
}

export function eventSummaryView(mailboxId: string, event: CalendarEvent) {
  return eventFields(mailboxId, event, false);
}

export function eventDetailView(mailboxId: string, event: CalendarEvent) {
  return eventFields(mailboxId, event, true);
}

export function freeBusyView(result: FreeBusyResult) {
  return {
    calendar: result.calendarId,
    unavailable: result.unavailable,
    busy: result.busy.map((interval) => ({ start: interval.start.toISOString(), end: interval.end.toISOString() })),
  };
}
