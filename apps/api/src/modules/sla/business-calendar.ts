/**
 * Business-hours arithmetic for SLA due dates (docs/06-business-rules.md §2).
 *
 * Everything here works in the calendar's own timezone, not a fixed offset, because Cairo
 * observes daylight saving and an offset captured once would drift by an hour for part of the
 * year (SLA-T11). Minutes are added one working window at a time, so a target that spills past
 * the end of a day continues into the next working day (SLA-T03, SLA-T12), and a ticket created
 * outside working hours starts counting at the next window (SLA-T01).
 */

export interface WorkingWindow {
  /** Minutes from midnight, local to the calendar's timezone. */
  startMinute: number;
  endMinute: number;
}

/** Keyed by the day of week the calendar uses: 0 is Sunday, matching Date#getUTCDay after conversion. */
export type WeeklySchedule = Record<number, WorkingWindow[]>;

export interface BusinessCalendar {
  timezone: string;
  weeklySchedule: WeeklySchedule;
  /** ISO dates (`YYYY-MM-DD`) in the calendar's timezone that never count. */
  holidays: string[];
}

const DAY_MINUTES = 24 * 60;

function zonedParts(date: Date, timeZone: string): { year: number; month: number; day: number; weekday: number; minutes: number } {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });
  const parts = formatter.formatToParts(date);
  const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? '0';
  const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const hour = Number(pick('hour')) % 24;
  return {
    year: Number(pick('year')),
    month: Number(pick('month')),
    day: Number(pick('day')),
    weekday: weekdayNames.indexOf(pick('weekday')),
    minutes: hour * 60 + Number(pick('minute'))
  };
}

/** The offset of a zone at an instant, in minutes east of UTC, without a fixed table. */
function zoneOffsetMinutes(date: Date, timeZone: string): number {
  const parts = zonedParts(date, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, Math.floor(parts.minutes / 60), parts.minutes % 60);
  return Math.round((asUtc - date.getTime()) / 60000);
}

function isoDate(parts: { year: number; month: number; day: number }): string {
  return `${parts.year.toString().padStart(4, '0')}-${parts.month.toString().padStart(2, '0')}-${parts.day
    .toString()
    .padStart(2, '0')}`;
}

/** Converts a local wall-clock time in the calendar's zone into an instant, handling DST. */
function fromZoned(year: number, month: number, day: number, minutes: number, timeZone: string): Date {
  const naive = Date.UTC(year, month - 1, day, Math.floor(minutes / 60), minutes % 60);
  let guess = new Date(naive);
  // Two passes are enough: the first lands near the instant, the second corrects the offset
  // that applies at that instant, which is what changes across a DST boundary.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const offset = zoneOffsetMinutes(guess, timeZone);
    guess = new Date(naive - offset * 60000);
  }
  return guess;
}

function windowsFor(calendar: BusinessCalendar, day: { weekday: number; iso: string }): WorkingWindow[] {
  if (calendar.holidays.includes(day.iso)) return [];
  return (calendar.weeklySchedule[day.weekday] ?? []).filter((window) => window.endMinute > window.startMinute);
}

export interface ConsumedTime {
  /** The instant the requested minutes run out. */
  dueAt: Date;
  /** Working minutes that were actually counted. */
  minutesCounted: number;
}

/**
 * Adds working minutes to a start instant and returns when they run out. A start outside a
 * working window is moved to the next one before counting begins.
 */
export function addWorkingMinutes(calendar: BusinessCalendar, start: Date, minutes: number): ConsumedTime {
  if (minutes <= 0) return { dueAt: start, minutesCounted: 0 };

  let remaining = minutes;
  let cursor = start;
  // A year of searching is far beyond any real target and stops a bad schedule looping forever.
  const limit = new Date(start.getTime() + 366 * DAY_MINUTES * 60000);
  let guard = 0;

  while (cursor <= limit) {
    guard += 1;
    if (guard > 4000) break;

    const parts = zonedParts(cursor, calendar.timezone);
    const windows = windowsFor(calendar, { weekday: parts.weekday, iso: isoDate(parts) });

    let movedToWindowEnd = false;
    for (const window of windows) {
      if (parts.minutes >= window.endMinute) continue;
      const windowStart = Math.max(window.startMinute, parts.minutes);
      const available = window.endMinute - windowStart;
      if (available <= 0) continue;
      if (remaining <= available) {
        return { dueAt: fromZoned(parts.year, parts.month, parts.day, windowStart + remaining, calendar.timezone), minutesCounted: minutes };
      }
      remaining -= available;
      // Carry on from the end of this window. When that lands on the next day's midnight the
      // loop must continue there and not skip a day - which is what the old code did whenever a
      // target spilled over the end of a window (SLA-T03).
      cursor = fromZoned(parts.year, parts.month, parts.day, window.endMinute, calendar.timezone);
      movedToWindowEnd = true;
      break;
    }

    if (!movedToWindowEnd) {
      // Nothing left today: the next chance is the start of the next day.
      cursor = fromZoned(parts.year, parts.month, parts.day, DAY_MINUTES, calendar.timezone);
    }
  }

  return { dueAt: limit, minutesCounted: minutes - remaining };
}

/** Working minutes between two instants, which is how much of an SLA budget a reply used. */
export function workingMinutesBetween(calendar: BusinessCalendar, from: Date, to: Date): number {
  if (to <= from) return 0;
  let total = 0;
  let cursor = from;
  let guard = 0;
  while (cursor < to) {
    guard += 1;
    if (guard > 4000) break;
    const parts = zonedParts(cursor, calendar.timezone);
    const windows = windowsFor(calendar, { weekday: parts.weekday, iso: isoDate(parts) });
    let moved = false;
    for (const window of windows) {
      if (parts.minutes >= window.endMinute) continue;
      const windowStart = Math.max(window.startMinute, parts.minutes);
      const windowEndInstant = fromZoned(parts.year, parts.month, parts.day, window.endMinute, calendar.timezone);
      const stop = to < windowEndInstant ? to : windowEndInstant;
      const stopParts = zonedParts(stop, calendar.timezone);
      const stopMinutes = stop === windowEndInstant ? window.endMinute : stopParts.minutes;
      total += Math.max(0, stopMinutes - windowStart);
      if (to <= windowEndInstant) return total;
      cursor = windowEndInstant;
      moved = true;
      break;
    }
    if (!moved) {
      const after = zonedParts(cursor, calendar.timezone);
      cursor = fromZoned(after.year, after.month, after.day, DAY_MINUTES, calendar.timezone);
    }
  }
  return total;
}

/** A calendar that counts every minute, for organizations with no business hours configured. */
export function alwaysOnCalendar(timezone: string): BusinessCalendar {
  const allDay: WeeklySchedule = {};
  for (let day = 0; day < 7; day += 1) allDay[day] = [{ startMinute: 0, endMinute: DAY_MINUTES }];
  return { timezone, weeklySchedule: allDay, holidays: [] };
}
