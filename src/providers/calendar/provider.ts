import type { Capability } from '../../core/capabilities.js';
import type { BusyInterval, CalendarEvent, CalendarPage, CalendarReader, EventPage, EventWindow, FreeBusyResult } from '../../core/calendar.js';
import { MAILBOX_MAX_PAGE_SIZE, ProviderError, type PageRequest } from '../../core/types.js';
import type { AccessTokenSource } from '../gmail/client.js';
import { CalendarClient } from './client.js';
import { parseBusy, parseCalendar, parseEvent } from './parse.js';

const CALENDAR_CAPABILITY: Capability = 'calendar_read';
const CALENDAR_MAX_PAGE = 250;
const MAX_FREEBUSY_CALENDARS = 50;
/** Upper bound on calendarList pages walked to resolve one id: 20 x 250 calendars. */
const MAX_RESOLVE_PAGES = 20;

interface ListCalendarsResponse {
  items?: unknown[];
  nextPageToken?: string;
}

interface ListEventsResponse {
  items?: unknown[];
  nextPageToken?: string;
}

interface FreeBusyResponse {
  calendars?: Record<string, { busy?: { start?: string; end?: string }[]; errors?: unknown[] }>;
}

/** Calendar ids are email-like or opaque (holiday calendars carry a #); they go into a path, so refuse anything else. */
function assertCalendarId(id: string): void {
  if (!/^[\w@.+#%=:-]{1,320}$/.test(id) || id.includes('..')) throw new ProviderError('unsupported', 'Invalid calendar id.');
}

function assertEventId(id: string): void {
  if (!/^[A-Za-z0-9_]{1,1024}$/.test(id)) throw new ProviderError('unsupported', 'Invalid event id.');
}

async function requireCalendar(tokens: AccessTokenSource): Promise<void> {
  await tokens.getAccessToken();
  if (!tokens.assertCapability) throw new ProviderError('unsupported', 'Calendar read is unavailable for this mailbox.');
  tokens.assertCapability(CALENDAR_CAPABILITY);
}

function pageSize(page: PageRequest): number {
  return Math.min(page.pageSize, CALENDAR_MAX_PAGE, MAILBOX_MAX_PAGE_SIZE);
}

export class GoogleCalendarProvider implements CalendarReader {
  constructor(private readonly client: CalendarClient, private readonly tokens: AccessTokenSource) {}

  /**
   * Only calendars on this account's own list are readable, hidden and secondary ones included.
   * "primary" is Google's alias for the account's own calendar. Null means not on the account.
   */
  private async resolveCalendar(calendarId: string, signal: AbortSignal | undefined): Promise<string | null> {
    assertCalendarId(calendarId);
    if (calendarId === 'primary') return calendarId;
    let cursor: string | undefined;
    for (let pages = 0; pages < MAX_RESOLVE_PAGES; pages++) {
      const result = await this.client.get<ListCalendarsResponse>('users/me/calendarList', { maxResults: CALENDAR_MAX_PAGE, pageToken: cursor, showHidden: true }, signal);
      if ((result?.items ?? []).some((item) => (item as { id?: string }).id === calendarId)) return calendarId;
      cursor = result?.nextPageToken || undefined;
      if (!cursor) return null;
    }
    return null;
  }

  async listCalendars(page: PageRequest): Promise<CalendarPage> {
    await requireCalendar(this.tokens);
    const result = await this.client.get<ListCalendarsResponse>('users/me/calendarList', { maxResults: pageSize(page), pageToken: page.cursor, showHidden: true }, page.signal);
    const calendars = (result?.items ?? []).map((item) => parseCalendar(item as Parameters<typeof parseCalendar>[0])).filter((item): item is NonNullable<typeof item> => item !== null);
    return { calendars, nextCursor: result?.nextPageToken || undefined };
  }

  async listEvents(calendarId: string, window: EventWindow, page: PageRequest): Promise<EventPage> {
    await requireCalendar(this.tokens);
    if ((await this.resolveCalendar(calendarId, page.signal)) === null) throw new ProviderError('not_found', 'Calendar not found.');
    const result = await this.client.get<ListEventsResponse>(`calendars/${encodeURIComponent(calendarId)}/events`, {
      timeMin: window.timeMin.toISOString(),
      timeMax: window.timeMax.toISOString(),
      // Expands recurring series into instances, which only works ordered by start time.
      singleEvents: true,
      showDeleted: false,
      orderBy: 'startTime',
      maxResults: pageSize(page),
      pageToken: page.cursor,
    }, page.signal);
    if (result === null) throw new ProviderError('not_found', 'Calendar not found.');
    const events = (result.items ?? []).map((item) => parseEvent(calendarId, item as Parameters<typeof parseEvent>[1])).filter((item): item is CalendarEvent => item !== null);
    return { events, nextCursor: result.nextPageToken || undefined };
  }

  async getEvent(calendarId: string, eventId: string, signal?: AbortSignal): Promise<CalendarEvent | null> {
    await requireCalendar(this.tokens);
    assertEventId(eventId);
    if ((await this.resolveCalendar(calendarId, signal)) === null) return null;
    const raw = await this.client.get<Parameters<typeof parseEvent>[1]>(`calendars/${encodeURIComponent(calendarId)}/events/${eventId}`, {}, signal);
    return raw ? parseEvent(calendarId, raw) : null;
  }

  async freeBusy(calendarIds: string[], window: EventWindow, signal?: AbortSignal): Promise<FreeBusyResult[]> {
    await requireCalendar(this.tokens);
    if (calendarIds.length === 0 || calendarIds.length > MAX_FREEBUSY_CALENDARS) throw new ProviderError('unsupported', 'Invalid calendar list.');
    const resolved = new Set<string>();
    for (const id of calendarIds) if ((await this.resolveCalendar(id, signal)) !== null) resolved.add(id);
    const known = calendarIds.filter((id) => resolved.has(id));
    const result = known.length === 0 ? null : await this.client.queryFreeBusy<FreeBusyResponse>({
      timeMin: window.timeMin.toISOString(),
      timeMax: window.timeMax.toISOString(),
      items: known.map((id) => ({ id })),
    }, signal);
    return calendarIds.map((calendarId) => {
      if (!resolved.has(calendarId)) return { calendarId, unavailable: true, busy: [] };
      const entries = result?.calendars ?? {};
      const keys = Object.keys(entries);
      // An alias such as "primary" may come back under the account's own id.
      const entry = entries[calendarId] ?? (known.length === 1 && keys.length === 1 ? entries[keys[0] as string] : undefined);
      if (!entry || (entry.errors?.length ?? 0) > 0) return { calendarId, unavailable: true, busy: [] };
      const busy = (entry.busy ?? []).map(parseBusy).filter((item): item is BusyInterval => item !== null);
      return { calendarId, unavailable: false, busy };
    });
  }
}
