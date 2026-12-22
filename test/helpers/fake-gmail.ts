import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { GoogleEndpoints } from '../../src/providers/gmail/oauth.js';
import { GMAIL_READONLY_SCOPE } from '../../src/providers/gmail/oauth.js';
import type { GmailPart, GmailRawMessage } from '../../src/providers/gmail/parse.js';

export interface FakeMessage {
  id: string;
  threadId?: string;
  from?: string;
  to?: string;
  subject?: string;
  date?: number;
  text?: string;
  html?: string;
  labels?: string[];
  headers?: Record<string, string>;
  attachments?: { filename: string; mimeType: string; content: string | Buffer }[];
  /** An embedded message/rfc822 part. */
  nested?: { from: string; subject: string; text: string };
}

function encode(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

export function rawMessage(m: FakeMessage): GmailRawMessage {
  const headers = Object.entries({ From: m.from ?? 'Alice <alice@example.com>', To: m.to ?? 'owner@example.com', Subject: m.subject ?? 'Hello', ...m.headers }).map(([name, value]) => ({ name, value }));
  const parts: GmailPart[] = [];
  if (m.text !== undefined) parts.push({ partId: '0', mimeType: 'text/plain', body: { data: encode(m.text) } });
  if (m.html !== undefined) parts.push({ partId: '1', mimeType: 'text/html', body: { data: encode(m.html) } });
  if (m.nested) {
    parts.push({
      partId: '9',
      mimeType: 'message/rfc822',
      parts: [
        {
          partId: '9.0',
          mimeType: 'text/plain',
          headers: [
            { name: 'From', value: m.nested.from },
            { name: 'Subject', value: m.nested.subject },
          ],
          body: { data: encode(m.nested.text) },
        },
      ],
    });
  }
  (m.attachments ?? []).forEach((attachment, index) => {
    parts.push({
      partId: String(index + 2),
      mimeType: attachment.mimeType,
      filename: attachment.filename,
      // Volatile on purpose: real Gmail attachment ids change per fetch.
      body: { size: Buffer.byteLength(attachment.content), attachmentId: `att-${index}-${Math.random().toString(36).slice(2)}` },
    });
  });
  return {
    id: m.id,
    threadId: m.threadId ?? m.id,
    labelIds: m.labels ?? ['INBOX'],
    internalDate: String(m.date ?? 1_700_000_000_000),
    payload: { mimeType: 'multipart/mixed', headers, parts },
  };
}

export interface FakeChatSpace {
  name: string;
  displayName?: string;
  type?: string;
  spaceType?: string;
}

export interface FakeChatMessage {
  name: string;
  spaceName: string;
  threadName?: string;
  createTime?: string;
  senderDisplayName?: string;
  text: string;
}

export interface FakeCalendar {
  id: string;
  summary: string;
  primary?: boolean;
  timeZone?: string;
  hidden?: boolean;
}

export interface FakeCalendarEvent {
  id: string;
  calendarId: string;
  summary: string;
  description?: string;
  location?: string;
  start: { dateTime?: string; date?: string; timeZone?: string };
  end: { dateTime?: string; date?: string; timeZone?: string };
  status?: string;
  recurringEventId?: string;
}

function withoutCalendar(event: FakeCalendarEvent): Omit<FakeCalendarEvent, 'calendarId'> {
  const copy: Partial<FakeCalendarEvent> = { ...event };
  delete copy.calendarId;
  return copy as Omit<FakeCalendarEvent, 'calendarId'>;
}

export interface FakeGmailState {
  calendars: FakeCalendar[];
  calendarEvents: FakeCalendarEvent[];
  calendarRequests: { method: string; path: string; query: string; body?: string; authorization?: string }[];
  messages: FakeMessage[];
  spaces: FakeChatSpace[];
  chatMessages: FakeChatMessage[];
  labels: { id: string; name: string; type?: string; messagesTotal?: number; messagesUnread?: number }[];
  /** Refresh token -> mailbox contents. */
  mailboxes: Map<string, FakeMessage[]>;
  requests: { method: string; path: string; format: string | null; authorization?: string }[];
  chatRequests: { method: string; path: string; authorization?: string }[];
  tokenRequests: URLSearchParams[];
  writes: { path: string; body: unknown }[];
  revoked: string[];
  /** Respond with this to the next N Gmail calls. */
  failures: { status: number; body?: unknown; headers?: Record<string, string> }[];
  accessTokens: Map<string, string>;
  tokenScope: string | null;
  rotateRefreshTo?: string;
  rejectAccessToken?: string;
  invalidGrant: boolean;
  /** Added to every Gmail API response. */
  delayMs: number;
  beforeTokenResponse?: () => void;
}

export class FakeGmail {
  readonly state: FakeGmailState = {
    messages: [],
    labels: [
      { id: 'INBOX', name: 'INBOX', type: 'system', messagesTotal: 10, messagesUnread: 3 },
      { id: 'UNREAD', name: 'UNREAD', type: 'system', messagesTotal: 3, messagesUnread: 3 },
      { id: 'Label_1', name: 'Receipts', type: 'user', messagesTotal: 2, messagesUnread: 0 },
    ],
    mailboxes: new Map(),
    calendars: [],
    calendarEvents: [],
    calendarRequests: [],
    spaces: [],
    chatMessages: [],
    requests: [],
    chatRequests: [],
    tokenRequests: [],
    writes: [],
    revoked: [],
    failures: [],
    accessTokens: new Map(),
    tokenScope: GMAIL_READONLY_SCOPE,
    invalidGrant: false,
    delayMs: 0,
  };
  /** Hard limit on page size, like Gmail's. */
  profileTotal = 12345;
  private server!: Server;
  private tokenCounter = 0;
  endpoints!: GoogleEndpoints;

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      this.handle(req, res).catch(() => res.writeHead(500).end());
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    this.endpoints = { authUrl: `${base}/auth`, tokenUrl: `${base}/token`, revokeUrl: `${base}/revoke`, apiBaseUrl: base, chatApiBaseUrl: base, calendarApiBaseUrl: base };
  }

  async stop(): Promise<void> {
    await new Promise((resolve) => {
      this.server.close(resolve);
      this.server.closeAllConnections();
    });
  }

  private mailboxFor(req: IncomingMessage): FakeMessage[] {
    const token = (req.headers.authorization ?? '').replace('Bearer ', '');
    const refresh = this.state.accessTokens.get(token);
    return (refresh ? this.state.mailboxes.get(refresh) : undefined) ?? this.state.messages;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://fake');
    const json = (status: number, body: unknown, headers: Record<string, string> = {}): void => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };

    if (url.pathname === '/revoke') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      this.state.revoked.push(new URLSearchParams(Buffer.concat(chunks).toString()).get('token') ?? '');
      return json(200, {});
    }

    if (url.pathname === '/token') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const params = new URLSearchParams(Buffer.concat(chunks).toString());
      this.state.tokenRequests.push(params);
      if (this.state.invalidGrant) return json(400, { error: 'invalid_grant' });
      const refresh = params.get('refresh_token') ?? 'refresh-from-code';
      const access = `access-${++this.tokenCounter}`;
      this.state.accessTokens.set(access, refresh);
      this.state.beforeTokenResponse?.();
      return json(200, {
        access_token: access,
        expires_in: 3600,
        ...(this.state.tokenScope === null ? {} : { scope: this.state.tokenScope }),
        ...(params.get('grant_type') === 'authorization_code' ? { refresh_token: 'refresh-from-code' } : {}),
        ...(this.state.rotateRefreshTo ? { refresh_token: this.state.rotateRefreshTo } : {}),
      });
    }

    if (url.pathname.startsWith('/calendar/v3/')) {
      const calendarPath = url.pathname.slice('/calendar/v3/'.length);
      let body: string | undefined;
      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        body = Buffer.concat(chunks).toString();
      }
      this.state.calendarRequests.push({ method: req.method ?? '', path: calendarPath, query: url.search, body, authorization: req.headers.authorization });
      const token = (req.headers.authorization ?? '').replace('Bearer ', '');
      if (!this.state.accessTokens.has(token) || token === this.state.rejectAccessToken) return json(401, {});
      const size = (max: number): number => Math.min(Number(url.searchParams.get('maxResults') ?? max), max);
      const offset = Number(url.searchParams.get('pageToken') ?? 0);
      if (calendarPath === 'users/me/calendarList') {
        const listed = this.state.calendars.filter((c) => !c.hidden || url.searchParams.get('showHidden') === 'true');
        const page = listed.slice(offset, offset + size(250));
        return json(200, { items: page, nextPageToken: offset + size(250) < listed.length ? String(offset + size(250)) : undefined });
      }
      const eventsMatch = /^calendars\/([^/]+)\/events$/.exec(calendarPath);
      if (eventsMatch) {
        const calendarId = decodeURIComponent(eventsMatch[1] as string);
        const resolved = calendarId === 'primary' ? this.state.calendars.find((c) => c.primary)?.id : calendarId;
        const min = new Date(url.searchParams.get('timeMin') ?? 0).getTime();
        const max = new Date(url.searchParams.get('timeMax') ?? 8.64e15).getTime();
        const startOf = (e: FakeCalendarEvent): number => new Date(e.start.dateTime ?? `${e.start.date}T00:00:00Z`).getTime();
        const endOf = (e: FakeCalendarEvent): number => new Date(e.end.dateTime ?? `${e.end.date}T00:00:00Z`).getTime();
        if (!this.state.calendars.some((c) => c.id === resolved)) return json(404, {});
        const events = this.state.calendarEvents
          .filter((e) => e.calendarId === resolved && endOf(e) > min && startOf(e) < max && (e.status !== 'cancelled' || url.searchParams.get('showDeleted') === 'true'))
          .sort((a, b) => startOf(a) - startOf(b));
        const page = events.slice(offset, offset + size(2500)).map(withoutCalendar);
        return json(200, { items: page, nextPageToken: offset + size(2500) < events.length ? String(offset + size(2500)) : undefined });
      }
      const eventMatch = /^calendars\/([^/]+)\/events\/([^/]+)$/.exec(calendarPath);
      if (eventMatch) {
        const calendarId = decodeURIComponent(eventMatch[1] as string);
        const resolved = calendarId === 'primary' ? this.state.calendars.find((c) => c.primary)?.id : calendarId;
        const event = this.state.calendarEvents.find((e) => e.calendarId === resolved && e.id === eventMatch[2]);
        if (!event) return json(404, {});
        return json(200, withoutCalendar(event));
      }
      if (calendarPath === 'freeBusy' && req.method === 'POST') {
        const query = JSON.parse(body ?? '{}') as { timeMin: string; timeMax: string; items: { id: string }[] };
        const min = new Date(query.timeMin).getTime();
        const max = new Date(query.timeMax).getTime();
        const calendars: Record<string, unknown> = {};
        for (const item of query.items) {
          const resolved = item.id === 'primary' ? this.state.calendars.find((c) => c.primary)?.id : item.id;
          if (!this.state.calendars.some((c) => c.id === resolved)) { calendars[item.id] = { errors: [{ reason: 'notFound' }], busy: [] }; continue; }
          calendars[item.id] = {
            busy: this.state.calendarEvents
              .filter((e) => e.calendarId === resolved && e.status !== 'cancelled' && e.start.dateTime && e.end.dateTime && new Date(e.end.dateTime).getTime() > min && new Date(e.start.dateTime).getTime() < max)
              .map((e) => ({ start: e.start.dateTime, end: e.end.dateTime })),
          };
        }
        return json(200, { calendars });
      }
      return json(404, {});
    }

    if (url.pathname.startsWith('/v1/')) {
      this.state.chatRequests.push({ method: req.method ?? '', path: url.pathname.slice('/v1/'.length), authorization: req.headers.authorization });
      if (this.state.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.state.delayMs));
      const token = (req.headers.authorization ?? '').replace('Bearer ', '');
      if (!this.state.accessTokens.has(token) || token === this.state.rejectAccessToken) return json(401, {});
      const chatPath = url.pathname.slice('/v1/'.length);
      if (chatPath === 'spaces') {
        const size = Math.min(Number(url.searchParams.get('pageSize') ?? 100), 1000);
        const offset = Number(url.searchParams.get('pageToken') ?? 0);
        const page = this.state.spaces.slice(offset, offset + size);
        return json(200, { spaces: page, nextPageToken: offset + size < this.state.spaces.length ? String(offset + size) : undefined });
      }
      const messageMatch = /^spaces\/([^/]+)\/messages$/.exec(chatPath);
      if (messageMatch) {
        const spaceName = `spaces/${messageMatch[1]}`;
        const filter = url.searchParams.get('filter') ?? '';
        const threadFilter = /thread\.name\s*=\s*"([^"]+)"/.exec(filter)?.[1];
        let messages = this.state.chatMessages.filter((m) => m.spaceName === spaceName);
        if (threadFilter) messages = messages.filter((m) => m.threadName === threadFilter);
        const size = Math.min(Number(url.searchParams.get('pageSize') ?? 100), 1000);
        const offset = Number(url.searchParams.get('pageToken') ?? 0);
        const page = messages.slice(offset, offset + size).map((m) => ({
          name: m.name,
          text: m.text,
          createTime: m.createTime ?? '2026-01-01T00:00:00.000Z',
          sender: { displayName: m.senderDisplayName ?? 'Someone' },
          thread: m.threadName ? { name: m.threadName } : undefined,
          space: { name: m.spaceName },
        }));
        return json(200, { messages: page, nextPageToken: offset + size < messages.length ? String(offset + size) : undefined });
      }
      const getMessage = /^spaces\/([^/]+)\/messages\/([^/]+)$/.exec(chatPath);
      if (getMessage) {
        const name = `spaces/${getMessage[1]}/messages/${getMessage[2]}`;
        const message = this.state.chatMessages.find((m) => m.name === name);
        if (!message) return json(404, {});
        return json(200, {
          name: message.name,
          text: message.text,
          createTime: message.createTime ?? '2026-01-01T00:00:00.000Z',
          sender: { displayName: message.senderDisplayName ?? 'Someone' },
          thread: message.threadName ? { name: message.threadName } : undefined,
          space: { name: message.spaceName },
        });
      }
      return json(404, {});
    }

    const prefix = '/gmail/v1/users/me/';
    if (!url.pathname.startsWith(prefix)) return json(404, {});
    this.state.requests.push({ method: req.method ?? '', path: url.pathname.slice(prefix.length), format: url.searchParams.get('format'), authorization: req.headers.authorization });
    if (this.state.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.state.delayMs));
    const failure = this.state.failures.shift();
    if (failure?.status === 0) { res.destroy(); return; }
    if (failure) return json(failure.status, failure.body ?? {}, failure.headers);
    const token = (req.headers.authorization ?? '').replace('Bearer ', '');
    if (!this.state.accessTokens.has(token) || token === this.state.rejectAccessToken) return json(401, {});

    if (req.method === 'POST') {
      const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer);
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString());
      this.state.writes.push({ path: url.pathname.slice(prefix.length), body });
      return json(200, { id: 'REMOTE_PRIVATE_ID', message: { id: 'REMOTE_MESSAGE_ID' } });
    }
    const path = url.pathname.slice(prefix.length).split('/').map(decodeURIComponent);
    const messages = [...this.mailboxFor(req)].sort((a, b) => (b.date ?? 0) - (a.date ?? 0));
    if (path[0] === 'profile') return json(200, { emailAddress: 'owner@example.com', messagesTotal: this.profileTotal, threadsTotal: 999 });
    if (path[0] === 'labels') {
      if (path[1]) return json(200, this.state.labels.find((label) => label.id === path[1]) ?? {});
      return json(200, { labels: this.state.labels.map(({ id, name, type }) => ({ id, name, type })) });
    }
    if (path[0] === 'messages' && path.length === 1) {
      const size = Math.min(Number(url.searchParams.get('maxResults') ?? 100), 500);
      const offset = Number(url.searchParams.get('pageToken') ?? 0);
      const q = url.searchParams.get('q') ?? '';
      const after = /after:(\d+)/.exec(q)?.[1];
      const filtered = after ? messages.filter((m) => (m.date ?? 0) >= Number(after) * 1000) : messages;
      const page = filtered.slice(offset, offset + size);
      return json(200, {
        messages: page.map((m) => ({ id: m.id, threadId: m.threadId ?? m.id })),
        nextPageToken: offset + size < filtered.length ? String(offset + size) : undefined,
        resultSizeEstimate: filtered.length,
      });
    }
    if (path[0] === 'messages' && path[2] === 'attachments') {
      const message = messages.find((m) => m.id === path[1]);
      const index = Number(/^att-(\d+)-/.exec(path[3] ?? '')?.[1]);
      const attachment = message?.attachments?.[index];
      return attachment ? json(200, { data: encode(attachment.content) }) : json(404, {});
    }
    if (path[0] === 'messages') {
      const message = messages.find((m) => m.id === path[1]);
      if (!message) return json(404, {});
      const raw = rawMessage(message);
      if (url.searchParams.get('format') === 'metadata') {
        const wanted = url.searchParams.getAll('metadataHeaders').map((name) => name.toLowerCase());
        return json(200, { ...raw, payload: { headers: raw.payload?.headers?.filter((h) => wanted.includes(h.name.toLowerCase())) } });
      }
      return json(200, raw);
    }
    if (path[0] === 'threads') {
      const thread = messages.filter((m) => (m.threadId ?? m.id) === path[1]);
      return thread.length > 0 ? json(200, { id: path[1], messages: thread.map(rawMessage) }) : json(404, {});
    }
    return json(404, {});
  }
}
