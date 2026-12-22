import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProviderError } from '../src/core/types.js';
import { CalendarClient } from '../src/providers/calendar/client.js';
import { GoogleCalendarProvider } from '../src/providers/calendar/provider.js';
import { RefreshingTokenSource } from '../src/providers/gmail/client.js';
import { GMAIL_READONLY_SCOPE, scopesForCapabilities } from '../src/providers/gmail/scopes.js';
import { FakeGmail } from './helpers/fake-gmail.js';

const WINDOW = { timeMin: new Date('2026-01-01T00:00:00Z'), timeMax: new Date('2027-01-01T00:00:00Z') };
const FULL = scopesForCapabilities(['read', 'calendar_read']);

let gmail: FakeGmail;
let tokens: RefreshingTokenSource;
let provider: GoogleCalendarProvider;

function paths(): string[] {
  return gmail.state.calendarRequests.map((r) => r.path);
}

beforeEach(async () => {
  gmail = new FakeGmail();
  await gmail.start();
  gmail.state.tokenScope = FULL.join(' ');
  tokens = new RefreshingTokenSource({
    tokenUrl: gmail.endpoints.tokenUrl, client: { clientId: 'client', clientSecret: 'secret' },
    getRefreshToken: () => 'refresh', onRotated: () => undefined, expectedScopes: () => FULL,
  });
  provider = new GoogleCalendarProvider(new CalendarClient({ baseUrl: gmail.endpoints.calendarApiBaseUrl, tokens, sleep: async () => undefined }), tokens);
  gmail.state.calendars = [{ id: 'owner@example.com', summary: 'Personal', primary: true, timeZone: 'Australia/Sydney' }];
});

afterEach(async () => {
  await gmail.stop();
});

describe('calendar listing and ID resolution', () => {
  it('lists hidden and secondary calendars, and finds a team calendar on a later page', async () => {
    for (let i = 0; i < 300; i++) gmail.state.calendars.push({ id: `cal-${i}@group.example.com`, summary: `Cal ${i}` });
    gmail.state.calendars.push({ id: 'team@example.com', summary: 'Team calendar', hidden: true });

    const first = await provider.listCalendars({ pageSize: 250 });
    expect(first.calendars).toHaveLength(250);
    expect(first.nextCursor).toBeTruthy();
    const second = await provider.listCalendars({ pageSize: 250, cursor: first.nextCursor });
    expect(second.calendars.map((c) => c.id)).toContain('team@example.com');
    expect(second.nextCursor).toBeUndefined();
    expect(gmail.state.calendarRequests.every((r) => r.query.includes('showHidden=true'))).toBe(true);

    gmail.state.calendarEvents = [{ id: 'teamevent1', calendarId: 'team@example.com', summary: 'Sync', start: { dateTime: '2026-12-21T09:00:00+11:00' }, end: { dateTime: '2026-12-21T10:00:00+11:00' } }];
    const events = await provider.listEvents('team@example.com', WINDOW, { pageSize: 10 });
    expect(events.events.map((e) => e.id)).toEqual(['teamevent1']);
    expect((await provider.getEvent('team@example.com', 'teamevent1'))?.id).toBe('teamevent1');
    const busy = await provider.freeBusy(['team@example.com'], WINDOW);
    expect(busy[0]).toMatchObject({ unavailable: false });
    expect(busy[0]?.busy).toHaveLength(1);
  });

  it('refuses calendar ids that are not on the account, without reading them', async () => {
    gmail.state.calendars.push({ id: 'stranger@example.com', summary: 'Shared elsewhere' });
    gmail.state.calendars.splice(1, 1);
    await expect(provider.listEvents('stranger@example.com', WINDOW, { pageSize: 10 })).rejects.toMatchObject({ code: 'not_found' });
    expect(await provider.getEvent('stranger@example.com', 'e1')).toBeNull();
    const [result] = await provider.freeBusy(['stranger@example.com'], WINDOW);
    expect(result).toEqual({ calendarId: 'stranger@example.com', unavailable: true, busy: [] });
    expect(paths().filter((p) => p.startsWith('calendars/') || p === 'freeBusy')).toEqual([]);
  });

  it('gives up resolving after a bounded number of pages', async () => {
    for (let i = 0; i < 5200; i++) gmail.state.calendars.push({ id: `cal-${i}@group.example.com`, summary: `Cal ${i}` });
    gmail.state.calendars.push({ id: 'late@example.com', summary: 'Late' });
    await expect(provider.listEvents('late@example.com', WINDOW, { pageSize: 10 })).rejects.toMatchObject({ code: 'not_found' });
    expect(paths().filter((p) => p === 'users/me/calendarList')).toHaveLength(20);
  });

  it('rejects malformed ids before any request', async () => {
    await expect(provider.listEvents('../secret', WINDOW, { pageSize: 10 })).rejects.toBeInstanceOf(ProviderError);
    expect(gmail.state.calendarRequests).toHaveLength(0);
  });
});

describe('event expansion and times', () => {
  it('expands recurring events, excludes cancelled instances and pages with a bounded size', async () => {
    gmail.state.calendarEvents = [1, 2, 3].map((n) => ({
      id: `s_${n}`, calendarId: 'owner@example.com', summary: 'Standup', recurringEventId: 's',
      start: { dateTime: `2026-12-2${n}T09:00:00+11:00` }, end: { dateTime: `2026-12-2${n}T09:15:00+11:00` },
      status: n === 2 ? 'cancelled' : 'confirmed',
    }));
    const page = await provider.listEvents('owner@example.com', WINDOW, { pageSize: 1 });
    expect(page.events.map((e) => e.id)).toEqual(['s_1']);
    expect(page.events[0]?.recurring).toBe(true);
    const next = await provider.listEvents('owner@example.com', WINDOW, { pageSize: 1, cursor: page.nextCursor });
    expect(next.events.map((e) => e.id)).toEqual(['s_3']);
    const request = gmail.state.calendarRequests.find((r) => r.path.endsWith('/events'));
    expect(request?.query).toContain('singleEvents=true');
    expect(request?.query).toContain('showDeleted=false');
    expect(await provider.getEvent('owner@example.com', 's_2')).toBeNull();
    await provider.listEvents('owner@example.com', WINDOW, { pageSize: 100000 });
    expect(gmail.state.calendarRequests.at(-1)?.query).toContain('maxResults=250');
  });

  it('keeps all-day dates, UTC instants and event zones across a DST change', async () => {
    gmail.state.calendarEvents = [
      { id: 'day', calendarId: 'owner@example.com', summary: 'Holiday', start: { date: '2026-04-05' }, end: { date: '2026-04-06' } },
      // Sydney DST ends 2026-04-05 03:00 (+11:00 -> +10:00).
      { id: 'before', calendarId: 'owner@example.com', summary: 'a', start: { dateTime: '2026-04-04T09:00:00+11:00', timeZone: 'Australia/Sydney' }, end: { dateTime: '2026-04-04T10:00:00+11:00' } },
      { id: 'after', calendarId: 'owner@example.com', summary: 'b', start: { dateTime: '2026-04-06T09:00:00+10:00', timeZone: 'Australia/Sydney' }, end: { dateTime: '2026-04-06T10:00:00+10:00' } },
      { id: 'utc', calendarId: 'owner@example.com', summary: 'c', start: { dateTime: '2026-04-06T09:00:00Z' }, end: { dateTime: '2026-04-06T10:00:00Z' } },
      // Offset-less times are resolved in the event zone, either side of the change.
      { id: 'local-before', calendarId: 'owner@example.com', summary: 'd', start: { dateTime: '2026-04-04T09:00:00', timeZone: 'Australia/Sydney' }, end: { dateTime: '2026-04-04T10:00:00', timeZone: 'Australia/Sydney' } },
      { id: 'local-after', calendarId: 'owner@example.com', summary: 'e', start: { dateTime: '2026-04-06T09:00:00', timeZone: 'Australia/Sydney' }, end: { dateTime: '2026-04-06T10:00:00', timeZone: 'Australia/Sydney' } },
      { id: 'local-gap', calendarId: 'owner@example.com', summary: 'f', start: { dateTime: '2026-03-08T12:00:00', timeZone: 'America/New_York' }, end: { dateTime: '2026-03-08T13:00:00', timeZone: 'America/New_York' } },
      { id: 'no-zone', calendarId: 'owner@example.com', summary: 'g', start: { dateTime: '2026-04-06T09:00:00' }, end: { dateTime: '2026-04-06T10:00:00' } },
      { id: 'bad-zone', calendarId: 'owner@example.com', summary: 'h', start: { dateTime: '2026-04-06T09:00:00', timeZone: 'Nowhere/Land' }, end: { dateTime: '2026-04-06T10:00:00', timeZone: 'Nowhere/Land' } },
    ];
    const { events } = await provider.listEvents('owner@example.com', WINDOW, { pageSize: 50 });
    const byId = Object.fromEntries(events.map((e) => [e.id, e]));
    expect(byId['day']).toMatchObject({ allDay: true });
    expect(byId['day']?.start.toISOString()).toBe('2026-04-05T00:00:00.000Z');
    expect(byId['day']?.end.toISOString()).toBe('2026-04-06T00:00:00.000Z');
    expect(byId['before']?.start.toISOString()).toBe('2026-04-03T22:00:00.000Z');
    expect(byId['before']?.timeZone).toBe('Australia/Sydney');
    expect(byId['after']?.start.toISOString()).toBe('2026-04-05T23:00:00.000Z');
    expect(byId['utc']?.start.toISOString()).toBe('2026-04-06T09:00:00.000Z');
    expect(byId['local-before']?.start.toISOString()).toBe('2026-04-03T22:00:00.000Z');
    expect(byId['local-after']?.start.toISOString()).toBe('2026-04-05T23:00:00.000Z');
    // New York is EDT (-04:00) from 2026-03-08 02:00.
    expect(byId['local-gap']?.start.toISOString()).toBe('2026-03-08T16:00:00.000Z');
    expect(byId['no-zone']).toBeUndefined();
    expect(byId['bad-zone']).toBeUndefined();
  });
});

describe('verified scope on every attempt', () => {
  it('refuses a downscoped token before any request', async () => {
    gmail.state.tokenScope = GMAIL_READONLY_SCOPE;
    await expect(provider.listCalendars({ pageSize: 10 })).rejects.toMatchObject({ code: 'scope_violation' });
    expect(gmail.state.calendarRequests).toHaveLength(0);
  });

  it('refuses to retry with a token that lost calendar scope on 401 refresh', async () => {
    await provider.listCalendars({ pageSize: 10 });
    const live = [...gmail.state.accessTokens.keys()][0] as string;
    gmail.state.rejectAccessToken = live;
    gmail.state.tokenScope = GMAIL_READONLY_SCOPE;
    const before = gmail.state.calendarRequests.length;
    await expect(provider.listCalendars({ pageSize: 10 })).rejects.toMatchObject({ code: 'scope_violation' });
    expect(gmail.state.calendarRequests.length - before).toBe(1);
  });

  it('retries once with a refreshed token that keeps scope', async () => {
    await provider.listCalendars({ pageSize: 10 });
    gmail.state.rejectAccessToken = [...gmail.state.accessTokens.keys()][0] as string;
    const result = await provider.listCalendars({ pageSize: 10 });
    expect(result.calendars).toHaveLength(1);
  });

  it('rechecks scope while resolving across pages, and for free/busy', async () => {
    for (let i = 0; i < 300; i++) gmail.state.calendars.push({ id: `cal-${i}@group.example.com`, summary: `Cal ${i}` });
    gmail.state.calendars.push({ id: 'team@example.com', summary: 'team calendar' });
    await provider.listCalendars({ pageSize: 10 });
    // Scope disappears between the first and second page of resolution.
    const original = gmail.state.calendarRequests;
    let seen = 0;
    const live = [...gmail.state.accessTokens.keys()][0] as string;
    const push = original.push.bind(original);
    original.push = (...items) => {
      seen += items.length;
      if (items[0]?.path === 'users/me/calendarList' && seen === 2) { gmail.state.rejectAccessToken = live; gmail.state.tokenScope = GMAIL_READONLY_SCOPE; }
      return push(...items);
    };
    await expect(provider.freeBusy(['team@example.com'], WINDOW)).rejects.toMatchObject({ code: 'scope_violation' });
    expect(paths().includes('freeBusy')).toBe(false);
  });
});
