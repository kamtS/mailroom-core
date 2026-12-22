import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { MicrosoftEndpoints } from '../../src/providers/microsoft/oauth.js';

export interface FakeGraphMessage {
  id: string;
  conversationId?: string;
  from?: string;
  fromName?: string;
  subject?: string;
  received?: string;
  sent?: string;
  html?: string;
  text?: string;
  isRead?: boolean;
  folder?: string;
  categories?: string[];
  focused?: boolean;
  headers?: Record<string, string>;
  attachments?: { id?: string; name: string; contentType: string; content: string | Buffer }[];
  links?: { id?: string; name: string }[];
  embedded?: { from?: string; subject: string; html?: string };
}

const WELL_KNOWN: Record<string, string> = { inbox: 'folder-inbox', sentitems: 'folder-sent', drafts: 'folder-drafts', deleteditems: 'folder-deleted', junkemail: 'folder-junk', archive: 'folder-archive' };

/**
 * Enforces the Graph rules a query can break, so a request real Graph would
 * refuse fails here too: $search excludes $filter and $orderby, $orderby must lead
 * $filter, and more than four requests at once get a 429.
 */
export class FakeGraph {
  messages: FakeGraphMessage[] = [];
  folders = [
    { id: 'folder-inbox', displayName: 'Inbox', totalItemCount: 10, unreadItemCount: 3 },
    { id: 'folder-sent', displayName: 'Sent Items', totalItemCount: 4, unreadItemCount: 0 },
    { id: 'folder-deleted', displayName: 'Deleted Items', totalItemCount: 2, unreadItemCount: 0 },
    { id: 'folder-junk', displayName: 'Junk Email', totalItemCount: 1, unreadItemCount: 1 },
    { id: 'folder-projects', displayName: 'Projects', totalItemCount: 5, unreadItemCount: 1 },
  ];
  /** Child folders keyed by parent folder id, for nested-folder exclusion tests. */
  childFolders: Record<string, { id: string; displayName: string; childFolderCount?: number }[]> = {};
  /** Page size cap for childFolders responses, to exercise pagination. */
  childFolderPageSize = 250;
  /** Well-known folder names that should return 404. */
  missingWellKnown = new Set<string>();
  requests: { method: string; path: string; params: URLSearchParams; prefer?: string; authorization?: string }[] = [];
  tokenRequests: URLSearchParams[] = [];
  failures: { status: number; body?: unknown; headers?: Record<string, string> }[] = [];
  me: { mail?: string | null; userPrincipalName?: string } = { mail: 'owner@contoso.com', userPrincipalName: 'owner@contoso.com' };
  tokenScope = 'Mail.Read User.Read profile openid email';
  rotateTo?: string;
  /** The embedded item vanishes between listing and reading it. */
  hideEmbedded = false;
  emptyEmbedded = false;
  untyped = false;
  extraEmbedded = 0;
  nextLinkOrigin?: string;
  /** Extra latency, so concurrency can actually overlap. */
  delayMs = 0;
  active = 0;
  peak = 0;
  responseDelay?: Promise<void>;
  private server: Server | undefined;
  private port = 0;

  get endpoints(): MicrosoftEndpoints {
    const base = `http://127.0.0.1:${this.port}`;
    return { authUrl: `${base}/authorize`, tokenUrl: `${base}/token`, graphBaseUrl: base };
  }

  async start(): Promise<void> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    this.port = (this.server?.address() as AddressInfo).port;
  }

  async stop(): Promise<void> {
    await new Promise((resolve) => this.server?.close(resolve));
  }

  private json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.port}`);
    if (url.pathname === '/token') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const params = new URLSearchParams(Buffer.concat(chunks).toString());
      this.tokenRequests.push(params);
      if (params.get('refresh_token') === 'interaction') return this.json(res, 400, { error: 'interaction_required' });
      if (params.get('refresh_token') === 'revoked') return this.json(res, 400, { error: 'invalid_grant', error_description: 'AADSTS70000 secret body' });
      return this.json(res, 200, { access_token: `access-${this.tokenRequests.length}`, refresh_token: this.rotateTo ?? 'refresh-next', expires_in: 3600, scope: this.tokenScope });
    }
    this.requests.push({ method: req.method ?? '', path: url.pathname, params: url.searchParams, prefer: req.headers.prefer as string | undefined, authorization: req.headers.authorization });
    this.active += 1;
    this.peak = Math.max(this.peak, this.active);
    try {
      if (this.delayMs) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
      if (this.active > 4) return this.json(res, 429, { error: { code: 'ApplicationThrottled' } }, { 'retry-after': '0' });
      const failure = this.failures.shift();
      if (failure) return this.json(res, failure.status, failure.body ?? { error: { code: 'Fail', message: 'secret upstream detail' } }, failure.headers);
      this.route(url, res);
    } finally {
      this.active -= 1;
    }
  }

  private graphMessage(m: FakeGraphMessage, select: string | null): Record<string, unknown> {
    const full: Record<string, unknown> = {
      id: m.id,
      conversationId: m.conversationId ?? `conv-${m.id}`,
      receivedDateTime: m.received ?? '2026-10-01T00:00:00Z',
      from: { emailAddress: { address: m.from ?? 'alice@example.com', name: m.fromName ?? 'Alice' } },
      toRecipients: [{ emailAddress: { address: 'owner@contoso.com', name: 'Owner' } }],
      ccRecipients: [],
      subject: m.subject ?? 'Hello',
      body: m.html !== undefined ? { contentType: 'html', content: m.html } : { contentType: 'text', content: m.text ?? '' },
      bodyPreview: 'PREVIEW-MUST-NOT-BE-USED',
      isRead: m.isRead ?? true,
      hasAttachments: Boolean(m.attachments?.length || m.embedded || m.links?.length),
      parentFolderId: WELL_KNOWN[m.folder ?? 'inbox'] ?? m.folder,
      categories: m.categories ?? [],
      inferenceClassification: m.focused === false ? 'other' : 'focused',
      internetMessageHeaders: Object.entries(m.headers ?? {}).map(([name, value]) => ({ name, value })),
    };
    if (!select) return full;
    return Object.fromEntries(select.split(',').map((field) => [field, full[field]]));
  }

  private attachmentsOf(m: FakeGraphMessage): Record<string, unknown>[] {
    const files = (m.attachments ?? []).map((item, index) => ({ '@odata.type': '#microsoft.graph.fileAttachment', id: item.id ?? `file-${index}-${'x'.repeat(280)}`, name: item.name, contentType: item.contentType, size: Buffer.byteLength(item.content) }));
    const links = (m.links ?? []).map((item, index) => ({ '@odata.type': '#microsoft.graph.referenceAttachment', id: item.id ?? `link-${index}`, name: item.name, contentType: null, size: 0 }));
    const items = m.embedded ? Array.from({ length: 1 + this.extraEmbedded }, (_, index) => ({ '@odata.type': '#microsoft.graph.itemAttachment', id: `item-${index}`, name: 'Forwarded', contentType: null, size: 100 })) : [];
    const all: Record<string, unknown>[] = [...files, ...links, ...items];
    return this.untyped ? all.map(({ '@odata.type': _type, ...rest }) => rest) : all;
  }

  private list(url: URL, res: ServerResponse, folder?: string): void {
    const params = url.searchParams;
    const search = params.get('$search');
    const filter = params.get('$filter');
    const orderby = params.get('$orderby');
    if (search !== null && (filter !== null || orderby !== null)) return this.json(res, 400, { error: { code: 'ErrorInvalidUrlQuery' } });
    if (orderby !== null && !filter?.startsWith(orderby.split(' ')[0] as string)) return this.json(res, 400, { error: { code: 'InefficientFilter' } });
    if (filter?.includes('conversationId') && orderby !== null) return this.json(res, 400, { error: { code: 'InefficientFilter' } });
    let rows = [...this.messages];
    if (folder) rows = rows.filter((m) => (WELL_KNOWN[m.folder ?? 'inbox'] ?? m.folder) === folder);
    const conversation = /conversationId eq '([^']+)'/.exec(filter ?? '')?.[1];
    if (conversation) rows = rows.filter((m) => (m.conversationId ?? `conv-${m.id}`) === conversation);
    const received = /receivedDateTime ge (\S+)/.exec(filter ?? '')?.[1];
    if (received) rows = rows.filter((m) => (m.received ?? '2026-10-01T00:00:00Z') >= received);
    for (const match of (filter ?? '').matchAll(/parentFolderId ne '([^']+)'/g)) rows = rows.filter((m) => (WELL_KNOWN[m.folder ?? 'inbox'] ?? m.folder) !== match[1]);
    if (/isRead eq false/.test(filter ?? '')) rows = rows.filter((m) => m.isRead === false);
    if (search !== null) {
      // Terms are matched as a client would see them, so a KQL injection test sees the literal text.
      const terms = [...search.slice(1, -1).matchAll(/(?:(\w+):)?\\"([^"\\]*)\\"/g)];
      rows = rows.filter((m) => terms.every((term) => {
        const value = (term[2] as string).toLowerCase();
        if (term[1] === 'from') return (m.from ?? 'alice@example.com').toLowerCase().includes(value);
        if (term[1] === 'subject') return (m.subject ?? 'Hello').toLowerCase().includes(value);
        if (term[1] === 'category') return (m.categories ?? []).some((item) => item.toLowerCase() === value);
        return `${m.subject ?? ''} ${m.html ?? ''} ${m.text ?? ''}`.toLowerCase().includes(value);
      }));
    }
    rows.sort((a, b) => (search !== null ? (b.sent ?? b.received ?? '').localeCompare(a.sent ?? a.received ?? '') : (b.received ?? '').localeCompare(a.received ?? '')));
    const top = Number(params.get('$top') ?? 10);
    const skip = Number(params.get('$skip') ?? 0);
    const page = rows.slice(skip, skip + top);
    const body: Record<string, unknown> = { value: page.map((m) => this.graphMessage(m, params.get('$select'))) };
    if (skip + top < rows.length) {
      const next = new URL(url);
      if (this.nextLinkOrigin) { const evil = new URL(this.nextLinkOrigin); next.protocol = evil.protocol; next.host = evil.host; }
      next.searchParams.set('$skip', String(skip + top));
      body['@odata.nextLink'] = next.toString();
    }
    this.json(res, 200, body);
  }

  private route(url: URL, res: ServerResponse): void {
    const path = url.pathname.replace(/^\/v1\.0\/me\/?/, '');
    if (path === '') return this.json(res, 200, this.me);
    if (path === 'mailFolders') return this.json(res, 200, { value: this.folders });
    let match = /^mailFolders\/([^/]+)$/.exec(path);
    if (match) {
      const name = match[1] as string;
      const id = this.missingWellKnown.has(name) ? undefined : WELL_KNOWN[name];
      if (!id) return this.json(res, 404, { error: { code: 'ErrorItemNotFound' } });
      const children = this.childFolders[id] ?? [];
      return this.json(res, 200, { id, childFolderCount: children.length });
    }
    match = /^mailFolders\/([^/]+)\/childFolders$/.exec(path);
    if (match) {
      const parentId = decodeURIComponent(match[1] as string);
      const children = (this.childFolders[parentId] ?? []).map((child) => ({
        ...child,
        childFolderCount: child.childFolderCount ?? (this.childFolders[child.id]?.length ?? 0),
      }));
      const top = Math.min(Number(url.searchParams.get('$top') ?? 250), this.childFolderPageSize);
      const skip = Number(url.searchParams.get('$skip') ?? 0);
      const page = children.slice(skip, skip + top);
      const body: Record<string, unknown> = { value: page };
      if (skip + top < children.length) {
        const next = new URL(url);
        if (this.nextLinkOrigin) { const evil = new URL(this.nextLinkOrigin); next.protocol = evil.protocol; next.host = evil.host; }
        next.searchParams.set('$skip', String(skip + top));
        body['@odata.nextLink'] = next.toString();
      }
      return this.json(res, 200, body);
    }
    match = /^mailFolders\/([^/]+)\/messages$/.exec(path);
    if (match) return this.list(url, res, decodeURIComponent(match[1] as string));
    if (path === 'messages') return this.list(url, res);
    match = /^messages\/([^/]+)(?:\/attachments(?:\/([^/]+)(\/\$value)?)?)?$/.exec(path);
    const message = match && this.messages.find((m) => m.id === decodeURIComponent(match[1] as string));
    if (!match || !message) return this.json(res, 404, { error: { code: 'ErrorItemNotFound' } });
    if (!path.includes('/attachments')) return this.json(res, 200, this.graphMessage(message, url.searchParams.get('$select')));
    const attachments = this.attachmentsOf(message);
    if (match[2] === undefined) return this.json(res, 200, { value: attachments.slice(0, Number(url.searchParams.get('$top') ?? 10)) });
    const id = decodeURIComponent(match[2]);
    const attachment = attachments.find((item) => item.id === id);
    if (!attachment) return this.json(res, 404, { error: { code: 'ErrorItemNotFound' } });
    if (match[3]) {
      const index = attachments.indexOf(attachment);
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(Buffer.from(message.attachments?.[index]?.content ?? ''));
      return;
    }
    if (this.hideEmbedded) return this.json(res, 404, { error: { code: 'ErrorItemNotFound' } });
    const embedded = this.emptyEmbedded ? undefined : message.embedded;
    this.json(res, 200, { ...attachment, item: embedded && { '@odata.type': '#microsoft.graph.message', subject: embedded.subject, from: { emailAddress: { address: embedded.from ?? 'bank@example.com' } }, body: { contentType: 'html', content: embedded.html ?? '' } } });
  }
}
