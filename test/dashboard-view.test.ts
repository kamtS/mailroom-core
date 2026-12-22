import { describe, expect, it } from 'vitest';
import { dashboardDom, viewState, type DomNode } from './helpers/dashboard-dom.js';

const grant = (mailboxId: string, clientId: string, capability = 'read') => ({ mailboxId, clientId, capability });
type Ui = Awaited<ReturnType<typeof dashboardDom>>;
const node = (ui: Ui, key: string, value: string) => ui.document.querySelectorAll('[data-' + key + ']').find(n => n.dataset[key] === value);
const tick = async (ui: Ui, cap: string, on = true) => { const input = ui.id('cap-' + cap); input.checked = on; input.onchange?.({}); await ui.settle(); };
const allCaps = (state: ReturnType<typeof viewState>) => { for (const m of state.mailboxes) { m.capabilities = ['read', 'draft', 'organize', 'send']; m.providerCapabilities = ['read', 'draft', 'organize', 'send']; } };
const assistantCard = (ui: Ui, id: string) => ui.document.querySelectorAll('[data-hl-a]').find(n => n.dataset.hlA === id && n.className.split(' ').includes('card'));

describe('studio owner dashboard against the real script, without service access', () => {
  it('renders API state, ignores revoked or dangling grants and keeps hostile strings inert', async () => {
    const state = viewState(); state.mailboxes[0]!.address = '<img src=x onerror=alert(1)>@mail.example'; state.clients[0]!.name = '<script>alert(1)</script>';
    state.clients[2]!.revokedAt = 'yesterday'; state.grants = [grant('m1', 'c1'), grant('m0', 'c0'), grant('m0', 'c2'), grant('missing', 'c0')];
    const ui = await dashboardDom(state);
    expect(ui.id('board-area').textContent).toContain('<script>alert(1)</script>');
    expect(ui.id('board-area').textContent).not.toContain('Assistant 2');
    expect(ui.document.all().filter(n => n.tagName === 'img' || n.tagName === 'script')).toHaveLength(0);
    expect(ui.document.querySelectorAll('[data-slot]')).toHaveLength(2);
    expect(ui.id('notices').textContent).toContain('Filter off: inbox2@mail.example');
  });

  it('opens a new cable with nothing ticked and sends only the ticked grant, with CSRF', async () => {
    const state = viewState(2, 2); const ui = await dashboardDom(state);
    node(ui, 'plug', 'c0')!.onclick?.(); await ui.settle();
    expect(ui.id('hint').textContent).toContain('Now click an inbox to wire Assistant 0');
    await ui.click(node(ui, 'socket', 'm1'));
    expect(ui.id('pop').hidden).toBe(false);
    expect(ui.id('pop').querySelectorAll('input').filter(i => i.checked)).toHaveLength(0);
    expect(ui.id('pop-save').disabled).toBe(true);
    expect(ui.requests.filter(r => r.path === 'grant')).toHaveLength(0);
    await tick(ui, 'read');
    expect(ui.id('pop-save').textContent).toBe('Give Read');
    await ui.click(ui.id('pop-save'));
    expect(ui.requests.filter(r => r.path === 'grant')).toEqual([{ path: 'grant', body: { clientId: 'c0', mailboxId: 'm1', capability: 'read', enabled: true }, headers: { 'content-type': 'application/json', 'x-mailroom-csrf': 'synthetic-csrf' } }]);
    expect(state.grants).toEqual([grant('m1', 'c0')]);
    expect(ui.id('pop').hidden).toBe(true);
    expect(ui.id('message').hidden).toBe(false);
    expect(ui.id('message').textContent).toBe('Restart or reconnect Assistant 0 to pick up new tools.');
    expect(ui.id('toast').textContent).toContain('Restart or reconnect Assistant 0 to pick up new tools.');
  });

  it('needs a second confirmation for Send, and unplugging removes every permission on that cable only', async () => {
    const state = viewState(2, 2); allCaps(state); state.grants = [grant('m0', 'c0'), grant('m1', 'c0')];
    const ui = await dashboardDom(state);
    await ui.click(node(ui, 'slot', 'c0|m0'));
    await tick(ui, 'send');
    expect(ui.id('pop-save').textContent).toBe('Give Send');
    await ui.click(ui.id('pop-save'));
    expect(ui.requests.filter(r => r.path === 'grant')).toHaveLength(0);
    expect(ui.id('pop').textContent).toContain('can’t recall');
    await ui.click(ui.buttons('Yes, allow sending', ui.id('pop'))[0]);
    expect(state.grants.filter(g => g.mailboxId === 'm0').map(g => g.capability).sort()).toEqual(['read', 'send']);
    expect(ui.id('notices').textContent).toContain('Assistant 0 can send email');
    await ui.click(node(ui, 'slot', 'c0|m0'));
    await tick(ui, 'read', false); await tick(ui, 'send', false);
    expect(ui.id('pop-save').textContent).toBe('Unplug cable');
    await ui.click(ui.id('pop-save'));
    expect(ui.requests.at(-2)).toMatchObject({ path: 'grants/remove-all', body: { clientId: 'c0', mailboxId: 'm0' } });
    expect(state.grants).toEqual([grant('m1', 'c0')]);
    expect(ui.id('message').textContent).toBe('Restart or reconnect Assistant 0 to pick up new tools.');
  });

  it('keeps write permissions unavailable when the inbox or provider consent does not allow them', async () => {
    const state = viewState(1, 1); state.grants = [grant('m0', 'c0')]; const ui = await dashboardDom(state);
    await ui.click(node(ui, 'slot', 'c0|m0'));
    for (const cap of ['draft', 'organize', 'send']) expect(ui.id('cap-' + cap).disabled).toBe(true);
    expect(ui.id('pop').textContent).toContain('doesn’t allow this yet');
  });

  it('shows provider consent, local allowance, grants and effective access for each connection', async () => {
    const state = viewState(2, 2);
    state.mailboxes[0]!.providerCapabilities = ['read', 'calendar_read'];
    state.mailboxes[0]!.capabilities = ['calendar_read'];
    state.grants = [grant('m0', 'c0', 'calendar_read'), grant('m0', 'c1', 'read')];
    const ui = await dashboardDom(state);
    await ui.click(assistantCard(ui, 'c0'));
    const drawer = ui.id('drawer').textContent;
    expect(drawer).toContain('Verified provider consentRead, Calendar read');
    expect(drawer).toContain('Mailroom allowanceCalendar read');
    expect(drawer).toContain('Granted to this connectionCalendar read');
    expect(drawer).toContain('Effective nowCalendar read');
    expect(drawer).toContain('No grant yet. Edit access');
    expect(drawer).toContain('ask Google for consent in inbox settings first');
    expect(drawer).toContain('allow it in inbox settings before granting it');
    expect(state.grants).toEqual([grant('m0', 'c0', 'calendar_read'), grant('m0', 'c1', 'read')]);
    await ui.click(ui.buttons('Edit access', ui.id('drawer'))[0]);
    expect(ui.id('drawer').open).toBe(false);
    expect(ui.id('pop').hidden).toBe(false);
    expect(ui.id('cap-calendar_read').checked).toBe(true);
    expect(ui.id('cap-read').disabled).toBe(true);
  });

  it('confirms inbox-wide filter and disconnect changes before sending them', async () => {
    const state = viewState(2, 2); state.grants = [grant('m0', 'c0'), grant('m0', 'c1'), grant('m1', 'c1')];
    const ui = await dashboardDom(state);
    await ui.click(ui.document.querySelectorAll('[data-inbox]').find(n => n.dataset.inbox === 'm0'));
    expect(ui.id('drawer').open).toBe(true);
    await ui.click(ui.buttons('Turn filter off', ui.id('drawer'))[0]);
    expect(ui.id('modal').textContent).toContain('Assistant 0 and Assistant 1');
    expect(state.mailboxes[0]!.filterEnabled).toBe(true);
    await ui.click(ui.buttons('Turn filter off', ui.id('modal'))[0]);
    expect(state.mailboxes[0]!.filterEnabled).toBe(false);
    expect(ui.id('notices').textContent).toContain('Filter off: inbox0@mail.example');
    await ui.click(ui.buttons('Disconnect inbox', ui.id('drawer'))[0]);
    expect(state.mailboxes).toHaveLength(2);
    await ui.click(ui.buttons('Disconnect inbox', ui.id('modal'))[0]);
    expect(state.mailboxes.map(m => m.id)).toEqual(['m1']); expect(state.grants).toEqual([grant('m1', 'c1')]);
    expect(ui.id('drawer').open).toBe(false);
  });

  it('changes an inbox ceiling only after confirmation and never adds a grant', async () => {
    const state = viewState(1, 1); state.mailboxes[0]!.providerCapabilities = ['read', 'draft', 'organize', 'send']; state.grants = [grant('m0', 'c0')];
    const ui = await dashboardDom(state);
    await ui.click(ui.document.querySelectorAll('[data-inbox]')[0]);
    await ui.click(ui.buttons('Allow', ui.id('drawer'))[0]);
    expect(ui.id('modal').textContent).toContain('No assistant gets it now');
    await ui.click(ui.buttons('Allow', ui.id('modal'))[0]);
    expect(ui.requests.find(r => r.path === 'mailbox/capabilities')?.body).toEqual({ mailboxId: 'm0', capabilities: ['read', 'draft'] });
    expect(state.grants).toEqual([grant('m0', 'c0')]);
    expect(ui.id('message').textContent).not.toContain('Restart or reconnect');
  });

  it('asks the owner to restart the assistant after a ceiling drop removes a listed write grant', async () => {
    const state = viewState(1, 1); allCaps(state); state.grants = [grant('m0', 'c0'), grant('m0', 'c0', 'draft')];
    const ui = await dashboardDom(state);
    await ui.click(ui.document.querySelectorAll('[data-inbox]')[0]);
    await ui.click(ui.buttons('Disallow', ui.id('drawer'))[1]);
    expect(ui.id('modal').textContent).toContain('Assistant 0 will lose Draft here');
    await ui.click(ui.buttons('Disallow', ui.id('modal'))[0]);
    expect(state.mailboxes[0]!.capabilities).toEqual(['read', 'organize', 'send']);
    expect(state.grants).toEqual([grant('m0', 'c0')]);
    expect(ui.id('message').textContent).toBe('Restart or reconnect Assistant 0 to pick up new tools.');
    expect(ui.id('toast').textContent).toBe('Restart or reconnect Assistant 0 to pick up new tools.');
  });

  it('shows and saves the mail policy for one assistant, and refuses a zero send cap', async () => {
    const state = viewState(1, 2);
    for (const client of state.clients) client.config = { sendsPerHour: 60, recipientDomains: [], binaryAttachments: 'deny' };
    const ui = await dashboardDom(state);
    await ui.click(assistantCard(ui, 'c0'));
    const field = (label: string) => ui.id('drawer').querySelectorAll('label').find(n => n.textContent.startsWith(label))!.children.at(-1)!;
    const saves = () => ui.requests.filter(r => r.path === 'client/config');
    expect(ui.id('drawer').textContent).toContain('Leave blank to allow all domains.');
    field('Sends per hour').value = '0';
    await ui.click(ui.buttons('Save mail policy', ui.id('drawer'))[0]);
    expect(saves()).toHaveLength(0);
    field('Sends per hour').value = '5';
    field('Allowed recipient domains').value = ' example.com, ,partner.example ';
    field('Unscanned binary attachments').value = 'allow';
    await ui.click(ui.buttons('Save mail policy', ui.id('drawer'))[0]);
    expect(saves()).toEqual([{ path: 'client/config', body: { clientId: 'c0', config: { sendsPerHour: 5, recipientDomains: ['example.com', 'partner.example'], binaryAttachments: 'allow' } }, headers: { 'content-type': 'application/json', 'x-mailroom-csrf': 'synthetic-csrf' } }]);
    expect(field('Allowed recipient domains').value).toBe('example.com, partner.example');
    expect(state.clients[1]!.config).toEqual({ sendsPerHour: 60, recipientDomains: [], binaryAttachments: 'deny' });
  });

  it('disconnects an assistant after confirmation but never the last one', async () => {
    const one = await dashboardDom(viewState(1, 1));
    await one.click(assistantCard(one, 'c0'));
    expect(one.buttons('Disconnect Assistant 0', one.id('drawer'))[0]!.disabled).toBe(true);
    const state = viewState(1, 2); state.grants = [grant('m0', 'c0')]; const ui = await dashboardDom(state);
    await ui.click(assistantCard(ui, 'c0'));
    await ui.click(ui.buttons('Disconnect Assistant 0', ui.id('drawer'))[0]);
    expect(ui.id('modal').textContent).toContain('inbox0@mail.example');
    expect(state.clients[0]!.revokedAt).toBeNull();
    await ui.click(ui.buttons('Disconnect', ui.id('modal'))[0]);
    expect(state.clients[0]!.revokedAt).toBeTruthy();
    expect(ui.document.querySelectorAll('[data-plug]')).toHaveLength(1);
  });

  it('connects an existing app: one-time key, per-app steps, and the key is dropped when the panel closes', async () => {
    const ui = await dashboardDom(viewState(1, 1));
    await ui.click(ui.buttons('+ Connect assistant')[0]);
    expect(ui.id('app-claudeai').disabled).toBe(true);
    await ui.click(ui.buttons('Next', ui.id('drawer'))[0]);
    expect(ui.id('drawer-error').textContent).toContain('Pick the app');
    const app = ui.id('app-claudecode'); app.checked = true; app.onchange?.({});
    await ui.click(ui.buttons('Next', ui.id('drawer'))[0]);
    ui.id('connect-name').value = 'New Assistant';
    await ui.click(ui.buttons('Create key', ui.id('drawer'))[0]);
    expect(ui.requests.find(r => r.path === 'client/create')?.body).toEqual({ name: 'New Assistant', runtime: 'Claude Code', device: null });
    expect(ui.id('one-time-key').textContent).toBe('synthetic-one-time-token');
    const command = ui.id('drawer').querySelectorAll('pre').find(node => node.textContent.startsWith('claude mcp add-json'))?.textContent;
    expect(command).toContain('claude mcp add-json --scope user mailroom');
    expect(command).toContain('Bearer ${MAILROOM_ASSISTANT_TOKEN}');
    expect(command).not.toContain('synthetic-one-time-token');
    expect(ui.id('drawer').textContent).toContain('Waiting for New Assistant to check in');
    await ui.click(ui.buttons('Finish later', ui.id('drawer'))[0]);
    expect(ui.id('drawer').open).toBe(false); expect(ui.id('drawer').textContent).toBe('');
    expect(ui.document.all().some(n => n.textContent === 'synthetic-one-time-token')).toBe(false);
  });

  it('retains the Gmail localhost-callback flow and clears the pasted address', async () => {
    const ui = await dashboardDom(viewState(1, 1));
    await ui.click(ui.buttons('+ Connect inbox')[0]);
    await ui.click(ui.buttons('Gmail · sign in with Google', ui.id('drawer'))[0]);
    await ui.click(ui.buttons('Prepare Google sign-in', ui.id('drawer'))[0]);
    expect(ui.requests.find(r => r.path === 'connect/start')?.body).toMatchObject({ capabilities: ['read'] });
    const callback = ui.id('gmail-callback'); callback.value = 'http://127.0.0.1/?code=synthetic&state=synthetic';
    await ui.click(ui.buttons('Connect inbox', ui.id('drawer'))[0]);
    expect(ui.requests.find(r => r.path === 'connect/finish')?.body).toEqual({ callback: 'http://127.0.0.1/?code=synthetic&state=synthetic' });
    expect(callback.value).toBe('');
  });

  it('connects an Outlook inbox read-only through a Microsoft client only', async () => {
    const state = viewState(1, 1); state.oauthClients.push({ name: 'contoso', provider: 'microsoft' });
    const ui = await dashboardDom(state);
    await ui.click(ui.buttons('+ Connect inbox')[0]);
    await ui.click(ui.buttons('Outlook · Experimental read-only access', ui.id('drawer'))[0]);
    expect(ui.id('oauth-client').children.map(o => o.textContent)).toEqual(['contoso']);
    ui.id('oauth-client').value = 'contoso';
    await ui.click(ui.buttons('Prepare Microsoft sign-in', ui.id('drawer'))[0]);
    expect(ui.requests.find(r => r.path === 'connect/start')?.body).toMatchObject({ oauthClient: 'contoso', capabilities: ['read'] });
    const callback = ui.id('outlook-callback'); callback.value = 'http://localhost/?code=synthetic&state=synthetic';
    await ui.click(ui.buttons('Connect inbox', ui.id('drawer'))[0]);
    expect(ui.requests.find(r => r.path === 'connect/finish')?.body).toEqual({ callback: 'http://localhost/?code=synthetic&state=synthetic' });
    expect(callback.value).toBe('');
  });

  it('says Outlook is not set up when no Microsoft client exists, and keeps Gmail clients out of it', async () => {
    const ui = await dashboardDom(viewState(1, 1));
    await ui.click(ui.buttons('+ Connect inbox')[0]);
    await ui.click(ui.buttons('Outlook · Experimental read-only access', ui.id('drawer'))[0]);
    expect(ui.id('drawer').textContent).toContain('No Microsoft app registration is configured');
    expect(ui.buttons('Prepare Microsoft sign-in', ui.id('drawer'))).toEqual([]);
  });

  it('shows an Outlook inbox as read-only with no write-access upgrade', async () => {
    const state = viewState(1, 1); Object.assign(state.mailboxes[0]!, { provider: 'microsoft', capabilities: ['read'], providerCapabilities: ['read'] });
    const ui = await dashboardDom(state);
    expect(ui.document.root.textContent).toContain('Outlook');
    await ui.click(node(ui, 'inbox', 'm0'));
    expect(ui.id('drawer').textContent).toContain('Outlook read is experimental and tested against synthetic Microsoft Graph.');
    expect(ui.buttons('Ask Google for write access', ui.id('drawer'))).toEqual([]);
  });

  it('shows the same access in the grid, and the grid slot opens the same editor', async () => {
    const state = viewState(2, 3); state.grants = [grant('m1', 'c2')]; const ui = await dashboardDom(state);
    ui.id('view-grid').onclick?.(); await ui.settle();
    expect(ui.id('view-grid').getAttribute('aria-pressed')).toBe('true');
    expect(ui.document.querySelectorAll('[data-slot]')).toHaveLength(6);
    await ui.click(node(ui, 'slot', 'c2|m1'));
    expect(ui.id('pop-title').textContent).toBe('Assistant 2 → inbox1@mail.example');
    expect(ui.id('cap-read').checked).toBe(true);
  });

  it('traces one assistant’s cables on hover and clears them when the pointer leaves', async () => {
    const state = viewState(2, 2); state.grants = [grant('m0', 'c0'), grant('m1', 'c0'), grant('m1', 'c1')];
    const ui = await dashboardDom(state);
    const board = ui.id('board'); const hot = (n: DomNode) => n.className.split(' ').includes('hot');
    board.listeners.get('pointerover')!({ target: assistantCard(ui, 'c1') });
    expect(board.className).toContain('dim');
    expect(ui.document.querySelectorAll('[data-a]').filter(hot).every(n => n.dataset.a === 'c1')).toBe(true);
    expect(ui.document.querySelectorAll('[data-a]').filter(hot).length).toBeGreaterThan(0);
    expect(ui.document.querySelectorAll('[data-hl-i]').filter(n => hot(n) && n.className.includes('card')).map(n => n.dataset.hlI)).toEqual(['m1']);
    board.listeners.get('pointerleave')!({});
    expect(board.className).not.toContain('dim');
  });

  it('names every owner action in History and reports uncertain completion honestly', async () => {
    const state = viewState(1, 1);
    state.activity = [{ time: '2026-11-05', client: 'Dashboard owner', mailbox: 'inbox0@mail.example', action: 'owner.grants_remove_all', outcome: 'ok' }, { time: '2026-11-05', client: 'Dashboard owner', mailbox: 'inbox0@mail.example', action: 'owner.capability_ceiling', outcome: 'ok' }, { time: '2026-11-05', client: 'Assistant 0', mailbox: 'inbox0@mail.example', action: 'send_email', outcome: 'uncertain' }];
    const ui = await dashboardDom(state); await ui.click(ui.id('history'));
    const text = ui.id('drawer').textContent;
    expect(text).toContain('Unplugged a cable'); expect(text).toContain('Changed inbox permissions'); expect(text).toContain('Completion uncertain');
    expect(text).not.toContain('Tool request');
  });

  it('treats inherited property names as ordinary assistant names and focuses Back on the Send warning', async () => {
    const state = viewState(1, 2); allCaps(state); state.clients[0]!.name = 'constructor'; state.clients[1]!.name = 'toString'; state.grants = [grant('m0', 'c0')];
    const ui = await dashboardDom(state);
    expect(ui.id('board-area').textContent).toContain('constructor');
    await ui.click(node(ui, 'slot', 'c0|m0')); await tick(ui, 'send'); await ui.click(ui.id('pop-save'));
    expect(ui.document.activeElement).toBe(ui.id('pop-back'));
  });

  it('keeps a saved key visible even if the refresh after creating it fails', async () => {
    const ui = await dashboardDom(viewState(1, 1));
    await ui.click(ui.buttons('+ Connect assistant')[0]);
    const app = ui.id('app-vscode'); app.checked = true; app.onchange?.({});
    await ui.click(ui.buttons('Next', ui.id('drawer'))[0]);
    ui.id('connect-name').value = 'Laptop';
    await ui.click(ui.buttons('Create key', ui.id('drawer'))[0]);
    expect(ui.id('one-time-key').textContent).toBe('synthetic-one-time-token');
    expect(ui.id('drawer').textContent).toContain('promptString');
  });

  it('handles empty setup and network or auth failure without inventing state', async () => {
    const empty = await dashboardDom(viewState(0, 0));
    expect(empty.id('setup').hidden).toBe(false); expect(empty.id('setup').textContent).toContain('Connect an inbox');
    expect(empty.id('notices').textContent).toContain('Nothing passes yet');
    const ui = await dashboardDom(viewState(1, 1)); await ui.click(ui.id('history'));
    ui.setFailure('network'); await ui.click(ui.buttons('Refresh', ui.id('drawer'))[0]);
    expect(ui.id('notices').textContent).toContain('Connection interrupted'); expect(ui.id('drawer-error').textContent).toContain('Check your connection');
    ui.setFailure('auth'); await ui.click(ui.buttons('Refresh', ui.id('drawer'))[0]); expect(ui.reloads()).toBe(1);
  });
  it('offers existing-assistant change versus new-harness setup, including T3 Code, without creating a key', async () => {
    const state = viewState(1, 2); const ui = await dashboardDom(state);
    await ui.click(ui.buttons('+ Connect assistant')[0]);
    const drawer = ui.id('drawer').textContent;
    expect(drawer).toContain('Change an existing assistant'); expect(drawer).toContain('Or connect a new app or harness'); expect(drawer).toContain('T3 Code'); expect(drawer).toContain('Other MCP client');
    expect(ui.buttons('Assistant 0', ui.id('drawer')).length + ui.buttons('Assistant 0 · not checked in yet', ui.id('drawer')).length).toBeGreaterThan(0);
    const before = state.clients.length;
    const existing = ui.id('drawer').querySelectorAll('button').find(b => b.textContent.startsWith('Assistant 0'));
    await ui.click(existing);
    expect(ui.id('drawer').textContent).toContain('Disconnect Assistant 0');
    expect(state.clients).toHaveLength(before);
  });

  it('groups surfaces only by explicit agent identity, keeps lookalikes and T3 separate, and keeps status, audit and revocation per surface', async () => {
    const state = viewState(1, 4);
    state.clients[0] = { id: 'research-mac', name: 'research-mac', agent: 'Research', runtime: 'VS Code', device: 'MacBook', revokedAt: null, lastUsedAt: '2026-12-21T10:00:00Z' };
    state.clients[1] = { id: 'research-phone', name: 'research-phone', agent: 'Research', runtime: 'Mobile', device: 'iPhone', revokedAt: null, lastUsedAt: null };
    state.clients[2] = { id: 'research-lookalike', name: 'Research lookalike', agent: null, runtime: 'Cursor', device: 'Desk', revokedAt: null, lastUsedAt: null };
    state.clients[3] = { id: 't3-laptop', name: 't3-laptop', agent: null, runtime: 'T3 Code', device: 'Work Mac', revokedAt: null, lastUsedAt: null };
    state.activity = [
      { time: '2026-12-21T10:05:00Z', clientId: 'research-mac', client: 'research-mac', mailbox: 'inbox0@mail.example', action: 'list_calendars', outcome: 'ok' },
      { time: '2026-12-21T10:06:00Z', clientId: 't3-laptop', client: 't3-laptop', mailbox: 'inbox0@mail.example', action: 'search', outcome: 'ok' },
    ];
    const ui = await dashboardDom(state);
    // One Research entry + Research lookalike + t3-laptop = 3 plugs, not 4.
    expect(ui.document.querySelectorAll('[data-plug]').map(p => p.dataset.plug)).toEqual(['agent:Research', 'research-lookalike', 't3-laptop']);
    await ui.click(assistantCard(ui, 'agent:Research'));
    const drawer = ui.id('drawer').textContent;
    expect(drawer).toContain('Agent · 2 surfaces');
    expect(drawer).toContain('Connected · last request');
    expect(drawer).toContain('Waiting for first request');
    expect(drawer).toContain('Google Calendar');
    expect(drawer).toContain('Unavailable · needs Google consent');
    // Surface audit filters strictly to the chosen surface.
    await ui.click(ui.buttons('Surface audit', ui.id('drawer'))[0]);
    expect(ui.id('drawer').textContent).toContain('Listed calendars');
    expect(ui.id('drawer').textContent).not.toContain('Searched mail');
    // Back to Research group, disconnect only research-phone; sibling research-mac stays active.
    await ui.click(ui.buttons('Back to Research', ui.id('drawer'))[0]);
    await ui.click(ui.buttons('Disconnect research-phone', ui.id('drawer'))[0]);
    await ui.click(ui.buttons('Disconnect', ui.id('modal'))[0]);
    expect(state.clients.find(c => c.id === 'research-phone')!.revokedAt).toBeTruthy();
    expect(state.clients.find(c => c.id === 'research-mac')!.revokedAt).toBeNull();
    expect(state.clients.find(c => c.id === 't3-laptop')!.revokedAt).toBeNull();
  });

  it('previews shared Research permission changes, respects narrower per-surface restrictions, and confirms server effective access', async () => {
    const state = viewState(1, 3);
    state.mailboxes[0]!.providerCapabilities = ['read', 'calendar_read'];
    state.mailboxes[0]!.capabilities = ['read', 'calendar_read'];
    state.clients[0] = { id: 'research-mac', name: 'research-mac', agent: 'Research', runtime: 'VS Code', device: 'MacBook', revokedAt: null, lastUsedAt: '2026-12-21T10:00:00Z' };
    state.clients[1] = { id: 'research-phone', name: 'research-phone', agent: 'Research', runtime: 'Mobile', device: 'iPhone', revokedAt: null, lastUsedAt: null };
    state.clients[2] = { id: 't3-laptop', name: 't3-laptop', agent: null, runtime: 'T3 Code', device: 'Work Mac', revokedAt: null, lastUsedAt: null };
    // research-mac has read; research-phone has narrower restriction (no read); t3-laptop has read.
    state.grants = [grant('m0', 'research-mac', 'read'), grant('m0', 't3-laptop', 'read')];
    const ui = await dashboardDom(state);
    await ui.click(assistantCard(ui, 'agent:Research'));
    await ui.click(ui.buttons('Edit shared access', ui.id('drawer'))[0]);
    expect(ui.id('pop').hidden).toBe(false);
    // Read is mixed across surfaces and defaults to keep per-surface so research-phone stays restricted.
    expect(ui.id('gcap-read').value).toBe('keep');
    const cal = ui.id('gcap-calendar_read'); cal.checked = true; cal.onchange?.({}); await ui.settle();
    await ui.click(ui.id('pop-save'));
    // Preview step: zero grant mutations sent yet.
    expect(ui.requests.filter(r => r.path === 'grant')).toHaveLength(0);
    const preview = ui.id('pop').textContent;
    expect(preview).toContain('Preview changes');
    expect(preview).toContain('research-mac (VS Code · MacBook)');
    expect(preview).toContain('research-phone (Mobile · iPhone)');
    expect(preview).toContain('Effective: Read, Calendar read');
    expect(preview).toContain('Effective: Calendar read');
    await ui.click(ui.id('pop-confirm'));
    // Only calendar_read was added; research-phone did NOT gain read and t3-laptop stayed unchanged.
    expect(ui.requests.filter(r => r.path === 'grant').map(r => r.body)).toEqual([
      { clientId: 'research-mac', mailboxId: 'm0', capability: 'calendar_read', enabled: true },
      { clientId: 'research-phone', mailboxId: 'm0', capability: 'calendar_read', enabled: true },
    ]);
    expect(state.grants).toEqual([
      grant('m0', 'research-mac', 'read'),
      grant('m0', 't3-laptop', 'read'),
      grant('m0', 'research-mac', 'calendar_read'),
      grant('m0', 'research-phone', 'calendar_read'),
    ]);
    // Server-confirmed effective permissions readback shown in drawer and toast.
    expect(ui.id('drawer').textContent).toContain('Confirmed effective permissions on inbox0@mail.example');
    expect(ui.id('toast').textContent).toContain('Confirmed effective access on inbox0@mail.example');
  });

  it('previews and confirms a Calendar-only grant for one Research surface without changing siblings', async () => {
    const state = viewState(1, 3);
    state.mailboxes[0]!.providerCapabilities = ['read', 'calendar_read'];
    state.mailboxes[0]!.capabilities = ['read', 'calendar_read'];
    state.clients[0] = { id: 'research-mac', name: 'research-mac', agent: 'Research', runtime: 'VS Code', device: 'MacBook', revokedAt: null, lastUsedAt: '2026-12-21T10:00:00Z' };
    state.clients[1] = { id: 'research-phone', name: 'research-phone', agent: 'Research', runtime: 'Mobile', device: 'iPhone', revokedAt: null, lastUsedAt: null };
    state.clients[2] = { id: 't3-laptop', name: 't3-laptop', agent: null, runtime: 'T3 Code', device: 'Work Mac', revokedAt: null, lastUsedAt: null };
    state.grants = [grant('m0', 't3-laptop', 'read')];
    const ui = await dashboardDom(state);
    await ui.click(assistantCard(ui, 'agent:Research'));
    await ui.click(ui.buttons('Surface access', ui.id('drawer'))[0]);
    await ui.click(ui.buttons('Edit access', ui.id('drawer'))[0]);
    await tick(ui, 'calendar_read');
    expect(ui.id('pop').textContent).toContain('Preview changes');
    expect(ui.id('pop').textContent).toContain('Affects only research-mac (VS Code · MacBook) on inbox0@mail.example');
    expect(ui.id('pop').textContent).toContain('Effective after saveCalendar read');
    await ui.click(ui.id('pop-save'));
    expect(state.grants).toEqual([grant('m0', 't3-laptop', 'read'), grant('m0', 'research-mac', 'calendar_read')]);
    expect(ui.id('drawer').textContent).toContain('Confirmed effective permissions on inbox0@mail.example');
    expect(ui.id('toast').textContent).toContain('Confirmed effective access for research-mac on inbox0@mail.example: Calendar read');
  });

  it('walks through first-time T3 Code setup with default deny, standalone identity, and no credential redisplay', async () => {
    const state = viewState(1, 1);
    const ui = await dashboardDom(state);
    await ui.click(ui.buttons('+ Connect assistant')[0]);
    const t3 = ui.id('app-t3code'); t3.checked = true; t3.onchange?.({});
    await ui.click(ui.buttons('Next', ui.id('drawer'))[0]);
    ui.id('connect-name').value = 't3-work';
    ui.id('connect-device').value = 'MacBook Pro';
    await ui.click(ui.buttons('Create key', ui.id('drawer'))[0]);
    expect(ui.requests.find(r => r.path === 'client/create')?.body).toEqual({ name: 't3-work', runtime: 'T3 Code', device: 'MacBook Pro' });
    expect(ui.id('one-time-key').textContent).toBe('synthetic-one-time-token');
    expect(ui.id('drawer').textContent).toContain('In T3 Code, open the settings for the agent it runs');
    expect(state.grants).toEqual([]);
    await ui.click(ui.buttons('Finish later', ui.id('drawer'))[0]);
    expect(ui.document.all().some(n => n.textContent.includes('synthetic-one-time-token'))).toBe(false);
    // Standalone entry (not grouped); reopening setup steps never redisplays the credential.
    await ui.click(assistantCard(ui, 'new-client'));
    expect(ui.id('drawer').textContent).toContain('RuntimeT3 Code');
    expect(ui.id('drawer').textContent).toContain('DeviceMacBook Pro');
    await ui.click(ui.buttons('Show setup steps', ui.id('drawer'))[0]);
    await ui.click(ui.buttons('T3 Code', ui.id('drawer'))[0]);
    expect(ui.id('drawer').textContent).toContain('Use the key you saved when you connected it.');
    expect(ui.id('drawer').textContent).not.toContain('synthetic-one-time-token');
  });

  it('shows unconnected and unsupported integrations clearly when no Gmail inbox is ready', async () => {
    const emptyState = viewState(0, 1);
    emptyState.clients[0]!.agent = 'Research';
    const emptyUi = await dashboardDom(emptyState);
    await emptyUi.click(assistantCard(emptyUi, 'agent:Research'));
    expect(emptyUi.id('drawer').textContent).toContain('Unconnected · connect an inbox first');
    expect(emptyUi.id('drawer').textContent).toContain('Unconnected · connect a Gmail inbox first');

    const outlookState = viewState(1, 1);
    outlookState.mailboxes[0]!.provider = 'microsoft';
    outlookState.clients[0]!.agent = 'Research';
    const outlookUi = await dashboardDom(outlookState);
    await outlookUi.click(assistantCard(outlookUi, 'agent:Research'));
    expect(outlookUi.id('drawer').textContent).toContain('Unavailable · not supported on Outlook');
  });

  it('lets shared controls target a single enrolled surface and handles prototype-named agents safely', async () => {
    const state = viewState(1, 2);
    state.mailboxes[0]!.providerCapabilities = ['read', 'calendar_read'];
    state.mailboxes[0]!.capabilities = ['read', 'calendar_read'];
    state.clients[0] = { id: 'c0', name: 'surf-a', agent: 'constructor', runtime: 'VS Code', device: 'MacBook', revokedAt: null, lastUsedAt: null };
    state.clients[1] = { id: 'c1', name: 'surf-b', agent: 'constructor', runtime: 'Mobile', device: 'Phone', revokedAt: null, lastUsedAt: null };
    const ui = await dashboardDom(state);
    await ui.click(assistantCard(ui, 'agent:constructor'));
    await ui.click(ui.buttons('Edit shared access', ui.id('drawer'))[0]);
    // Exclude surf-b so only surf-a gets Calendar read.
    const surfB = ui.id('gsurf-c1'); surfB.checked = false; surfB.onchange?.({}); await ui.settle();
    const cal = ui.id('gcap-calendar_read'); cal.checked = true; cal.onchange?.({}); await ui.settle();
    await ui.click(ui.id('pop-save'));
    expect(ui.id('pop').textContent).toContain('surf-a (VS Code · MacBook)');
    expect(ui.id('pop').textContent).toContain('Unchanged');
    await ui.click(ui.id('pop-confirm'));
    expect(state.grants).toEqual([grant('m0', 'c0', 'calendar_read')]);
    expect(ui.id('drawer').textContent).toContain('surf-b (Mobile · Phone) (unchanged)');
  });
});
