/** Provider-neutral calendar read model. MCP depends on this file, not on a provider. */

import type { PageRequest } from './types.js';

export interface CalendarInfo {
  id: string;
  summary: string;
  primary: boolean;
  timeZone?: string;
}

export interface CalendarEvent {
  id: string;
  calendarId: string;
  summary: string;
  description?: string;
  location?: string;
  /** UTC instants. All-day events start and end at midnight UTC of their dates. */
  start: Date;
  end: Date;
  allDay: boolean;
  /** The event's own IANA time zone, when the provider reports one. */
  timeZone?: string;
  status: string;
  recurring: boolean;
  attendeeCount: number;
}

export interface CalendarPage {
  calendars: CalendarInfo[];
  nextCursor?: string;
}

export interface EventPage {
  events: CalendarEvent[];
  nextCursor?: string;
}

export interface BusyInterval {
  start: Date;
  end: Date;
}

export interface FreeBusyResult {
  calendarId: string;
  /** True when the provider could not report this calendar; busy is then empty and means nothing. */
  unavailable: boolean;
  busy: BusyInterval[];
}

export interface EventWindow {
  timeMin: Date;
  timeMax: Date;
}

export interface CalendarReader {
  listCalendars(page: PageRequest): Promise<CalendarPage>;
  /** Recurring events are expanded inside the window. */
  listEvents(calendarId: string, window: EventWindow, page: PageRequest): Promise<EventPage>;
  getEvent(calendarId: string, eventId: string, signal?: AbortSignal): Promise<CalendarEvent | null>;
  freeBusy(calendarIds: string[], window: EventWindow, signal?: AbortSignal): Promise<FreeBusyResult[]>;
}
