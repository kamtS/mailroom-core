import { runInNewContext } from 'node:vm';
import { dashboardScript, page } from '../../src/dashboard/view.js';

/** Deliberately small DOM surface: executes the actual shipped script, without a browser or network. */
export class DomNode {
  children: DomNode[] = [];
  parent?: DomNode;
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  id = ''; className = ''; value = ''; disabled = false; checked = false; open = false; hidden = false; tabIndex = 0;
  style: Record<string, string> = {};
  private content = '';
  onclick?: () => unknown;
  onchange?: (event: unknown) => unknown;
  onkeydown?: (event: unknown) => unknown;
  onfocus?: () => void;
  onblur?: () => void;
  onmouseenter?: () => void;
  onmouseleave?: () => void;
  listeners = new Map<string, (event: unknown) => unknown>();
  constructor(readonly tagName: string, readonly document: DomDocument) {}
  get textContent(): string { return this.content + this.children.map(n => n.textContent).join(''); }
  set textContent(value: string) { this.content = String(value); this.replaceChildren(); }
  get parentElement(): DomNode | undefined { return this.parent; }
  contains(node?: DomNode): boolean { for (let n = node; n; n = n.parent) if (n === this) return true; return false; }
  get isConnected(): boolean { return this.parent ? this.parent.isConnected : this === this.document.root; }
  append(...nodes: DomNode[]): void { for (const node of nodes) { if (node.parent) node.parent.children = node.parent.children.filter(n => n !== node); node.parent = this; this.children.push(node); } }
  replaceChildren(...nodes: DomNode[]): void { this.children.forEach(n => { n.parent = undefined; }); this.children = []; this.append(...nodes); }
  setAttribute(name: string, value: string): void { this.attributes[name] = value; if (name === 'id') this.id = value; if (name === 'class') this.className = value; if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = value; }
  getAttribute(name: string): string | undefined { return this.attributes[name]; }
  get classList() { return { toggle: (name: string, force?: boolean) => { const classes = new Set(this.className.split(' ').filter(Boolean)); const add = force ?? !classes.has(name); if (add) classes.add(name); else classes.delete(name); this.className = [...classes].join(' '); return add; } }; }
  querySelectorAll(selector: string): DomNode[] { return this.children.flatMap(n => [...(matches(n, selector) ? [n] : []), ...n.querySelectorAll(selector)]); }
  querySelector(selector: string): DomNode | undefined { return this.querySelectorAll(selector)[0]; }
  get valueAsNumber(): number { return this.value === '' ? NaN : Number(this.value); }
  reportValidity(): boolean { const n = this.valueAsNumber; return Number.isInteger(n) && n >= Number(this.attributes.min ?? -Infinity); }
  focus(): void { this.document.activeElement = this; }
  scrollIntoView(): void { this.document.scrolled = this; }
  getBoundingClientRect() { return { width: 700, height: 600, left: 0, right: 700, top: 0 }; }
  showModal(): void { this.open = true; }
  close(): void { this.open = false; this.listeners.get('close')?.({}); }
  addEventListener(name: string, fn: (event: unknown) => unknown): void { this.listeners.set(name, fn); }
}
function matches(node: DomNode, selector: string): boolean {
  return selector.split(',').some(part => {
    const s = part.trim();
    if (s.startsWith('[data-')) { const key = s.slice(6, -1).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()); return key in node.dataset; }
    return node.tagName === s;
  });
}
export class DomDocument {
  root = new DomNode('body', this);
  activeElement?: DomNode;
  scrolled?: DomNode;
  documentElement = new DomNode('html', this);
  listeners = new Map<string, (event: unknown) => unknown>();
  addEventListener(name: string, fn: (event: unknown) => unknown): void { this.listeners.set(name, fn); }
  constructor() {
    // Only the fixed page shell is parsed. User data always enters via the actual script's DOM methods.
    for (const match of page(true, 'test-nonce').matchAll(/<([a-z][\w-]*)\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
      const node = this.createElement(match[1]!); node.id = match[2]!; this.root.append(node);
    }
  }
  createElement(tag: string): DomNode { return new DomNode(tag, this); }
  createElementNS(_ns: string, tag: string): DomNode { return this.createElement(tag); }
  getElementById(id: string): DomNode | undefined { return this.all().find(n => n.id === id); }
  querySelectorAll(selector: string): DomNode[] { return this.root.querySelectorAll(selector); }
  all(): DomNode[] { const visit = (n: DomNode): DomNode[] => [n, ...n.children.flatMap(visit)]; return visit(this.root); }
}
export interface ViewState {
  csrf: string;
  mailboxes: { id: string; address: string; provider: string; capabilities?: string[]; providerCapabilities?: string[]; filterEnabled: boolean; disabledRuleCount: number; customRuleCount: number; allowedSenderCount: number; omitTopSenders: boolean; systemLabelsOnly: boolean }[];
  clients: { id: string; name: string; revokedAt: string | null; lastUsedAt: string | null; agent?: string | null; runtime?: string | null; device?: string | null; config?: { sendsPerHour: number; recipientDomains: string[]; binaryAttachments: string } }[];
  grants: { clientId: string; mailboxId: string; capability: string }[];
  oauthClients: { name: string; provider: string }[];
  activity: { time: string; clientId?: string; client: string; mailbox: string; action: string; outcome: string }[];
}
export function viewState(inboxes = 3, assistants = 3): ViewState {
  return { csrf: 'synthetic-csrf', oauthClients: [{ name: 'fictional', provider: 'gmail' }],
    mailboxes: Array.from({ length: inboxes }, (_, i) => ({ id: 'm' + i, address: `inbox${i}@mail.example`, provider: 'gmail', filterEnabled: i !== 2, disabledRuleCount: 0, customRuleCount: 0, allowedSenderCount: 0, omitTopSenders: false, systemLabelsOnly: false })),
    clients: Array.from({ length: assistants }, (_, i) => ({ id: 'c' + i, name: 'Assistant ' + i, revokedAt: null, lastUsedAt: null })),
    grants: [], activity: [] };
}
export async function dashboardDom(state = viewState()) {
  const document = new DomDocument(); const requests: { path: string; body?: Record<string, unknown>; headers: Record<string, string> }[] = [];
  let reloads = 0, fail: 'network' | 'auth' | undefined;
  const context = { document, window: { addEventListener() {} }, queueMicrotask, navigator: { clipboard: { async writeText() {} } }, location: { reload() { reloads++; } },
    fetch: async (url: string, options: { body?: string; headers: Record<string, string> }) => {
      if (fail === 'network') throw new Error('network');
      const path = url.replace('/owner/api/', ''); const body = options.body ? JSON.parse(options.body) as Record<string, unknown> : undefined;
      requests.push({ path, body, headers: options.headers });
      if (fail === 'auth') return { ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) };
      let result: unknown = { ok: true };
      if (path === 'state') result = structuredClone(state);
      if (path === 'grant') { state.grants = state.grants.filter(g => !(g.mailboxId === body!.mailboxId && g.clientId === body!.clientId && g.capability === (body!.capability || 'read'))); if (body!.enabled) state.grants.push({ mailboxId: String(body!.mailboxId), clientId: String(body!.clientId), capability: String(body!.capability || 'read') }); }
      if (path === 'grants/remove-all') state.grants=state.grants.filter(g=>g.mailboxId!==body!.mailboxId||g.clientId!==body!.clientId);
      if (path === 'mailbox/capabilities') {const m=state.mailboxes.find(m=>m.id===body!.mailboxId)!;m.capabilities=body!.capabilities as string[];state.grants=state.grants.filter(g=>g.mailboxId!==m.id||m.capabilities!.includes(g.capability));}
      if (path === 'mailbox/filter') state.mailboxes.find(m => m.id === body!.mailboxId)!.filterEnabled = Boolean(body!.enabled);
      if (path === 'client/config') state.clients.find(c => c.id === body!.clientId)!.config = body!.config as ViewState['clients'][number]['config'];
      if (path === 'client/revoke') { state.clients.find(c => c.id === body!.clientId)!.revokedAt = '2026-11-05'; }
      if (path === 'mailbox/disconnect') { state.mailboxes = state.mailboxes.filter(m => m.id !== body!.mailboxId); state.grants = state.grants.filter(g => g.mailboxId !== body!.mailboxId); }
      if (path === 'client/create') { const id = state.clients.some(c => c.id === 'new-client') ? 'new-client-' + state.clients.length : 'new-client'; state.clients.push({ id, name: String(body!.name), revokedAt: null, lastUsedAt: null, agent: (body!.agent as string | null | undefined) ?? null, runtime: (body!.runtime as string | null | undefined) ?? null, device: (body!.device as string | null | undefined) ?? null }); result = { id, token: 'synthetic-one-time-token' }; }
      if (path === 'connect/start') result = { url: 'https://oauth.example/fictional' };
      if (path === 'connect/finish') result = { address: 'connected@mail.example' };
      return { ok: true, status: 200, json: async () => result };
    } };
  runInNewContext(dashboardScript, context);
  const settle = async () => { await new Promise(resolve => setImmediate(resolve)); };
  await settle();
  const id = (name: string) => { const node = document.getElementById(name); if (!node) throw new Error('Missing id: ' + name); return node; };
  const buttons = (text: string, within = document.root) => within.querySelectorAll('button').filter(n => n.textContent === text);
  const click = async (node: DomNode | undefined) => { if (!node) throw new Error('Missing button'); if (!node.disabled) node.onclick?.(); await settle(); };
  return { document, state, requests, id, buttons, click, settle, setFailure: (kind?: 'network' | 'auth') => { fail = kind; }, reloads: () => reloads };
}
