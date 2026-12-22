import type { BusyInterval, CalendarEvent, CalendarInfo } from '../../core/calendar.js';

interface RawCalendar {
  id?: string;
  summary?: string;
  summaryOverride?: string;
  primary?: boolean;
  timeZone?: string;
}

interface RawTime {
  dateTime?: string;
  date?: string;
  timeZone?: string;
}

interface RawEvent {
  id?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: RawTime;
  end?: RawTime;
  recurringEventId?: string;
  attendees?: unknown[];
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const WITH_OFFSET = /(?:Z|[+-]\d{2}:\d{2})$/i;
const LOCAL_DATETIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?$/;

/** Wall-clock time in an IANA zone to a UTC instant. Null for an unknown zone. Two passes settle DST offsets. */
function zonedInstant(local: string, timeZone: string): Date | null {
  const m = LOCAL_DATETIME.exec(local);
  if (!m) return null;
  const [y, mo, d, h, mi, sec] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  const wall = Date.UTC(y, mo - 1, d, h, mi, sec);
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  } catch {
    return null;
  }
  const offsetAt = (utc: number): number => {
    const parts = Object.fromEntries(format.formatToParts(new Date(utc)).map((p) => [p.type, Number(p.value)]));
    return Date.UTC(parts.year as number, (parts.month as number) - 1, parts.day as number, parts.hour as number, parts.minute as number, parts.second as number) - utc;
  };
  const first = wall - offsetAt(wall);
  return new Date(wall - offsetAt(first));
}

function instant(time: RawTime | undefined): { at: Date; allDay: boolean } | null {
  if (time?.dateTime) {
    // Google requires an offset unless a zone is given; without either the instant is unknowable.
    const at = WITH_OFFSET.test(time.dateTime) ? new Date(time.dateTime) : time.timeZone ? zonedInstant(time.dateTime, time.timeZone) : null;
    return !at || Number.isNaN(at.getTime()) ? null : { at, allDay: false };
  }
  if (time?.date && DATE_ONLY.test(time.date)) {
    const at = new Date(`${time.date}T00:00:00.000Z`);
    return Number.isNaN(at.getTime()) ? null : { at, allDay: true };
  }
  return null;
}

export function parseCalendar(raw: RawCalendar): CalendarInfo | null {
  if (!raw.id) return null;
  return { id: raw.id, summary: raw.summaryOverride ?? raw.summary ?? '', primary: raw.primary === true, timeZone: raw.timeZone };
}

export function parseEvent(calendarId: string, raw: RawEvent): CalendarEvent | null {
  // Cancelled instances of a series carry no times; they are not events to show.
  if (!raw.id || raw.status === 'cancelled') return null;
  const start = instant(raw.start);
  const end = instant(raw.end);
  if (!start || !end) return null;
  return {
    id: raw.id,
    calendarId,
    summary: raw.summary ?? '',
    description: raw.description,
    location: raw.location,
    start: start.at,
    end: end.at,
    allDay: start.allDay,
    timeZone: raw.start?.timeZone ?? raw.end?.timeZone,
    status: raw.status ?? 'confirmed',
    recurring: raw.recurringEventId !== undefined,
    attendeeCount: Array.isArray(raw.attendees) ? raw.attendees.length : 0,
  };
}

export function parseBusy(raw: { start?: string; end?: string }): BusyInterval | null {
  if (!raw.start || !raw.end) return null;
  const start = new Date(raw.start);
  const end = new Date(raw.end);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  return { start, end };
}
