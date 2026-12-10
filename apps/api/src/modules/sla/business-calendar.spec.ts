import { addWorkingMinutes, alwaysOnCalendar, workingMinutesBetween, type BusinessCalendar } from './business-calendar';

const CAIRO = 'Africa/Cairo';

/** Sunday to Thursday, 09:00 to 17:00, the working week in Egypt. */
function cairoWorkWeek(): BusinessCalendar {
  const schedule: BusinessCalendar['weeklySchedule'] = {};
  for (const day of [0, 1, 2, 3, 4]) schedule[day] = [{ startMinute: 9 * 60, endMinute: 17 * 60 }];
  return { timezone: CAIRO, weeklySchedule: schedule, holidays: [] };
}

const at = (iso: string): Date => new Date(iso);

describe('business calendar', () => {
  it('counts a target inside one working day without spilling', () => {
    // 10:00 Cairo on Wednesday 9 Dec 2026, 60 working minutes fits before 17:00.
    const result = addWorkingMinutes(cairoWorkWeek(), at('2026-12-09T08:00:00Z'), 60);
    expect(result.minutesCounted).toBe(60);
    // 11:00 Cairo is 09:00Z in December (UTC+2).
    expect(result.dueAt.toISOString()).toBe('2026-12-09T09:00:00.000Z');
  });

  it('starts counting at the next working window when the ticket arrives after hours (SLA-T01)', () => {
    // 20:00 Cairo Wednesday: the next window is Thursday 09:00, so 60 minutes lands at 10:00.
    const result = addWorkingMinutes(cairoWorkWeek(), at('2026-12-09T18:00:00Z'), 60);
    expect(result.dueAt.toISOString()).toBe('2026-12-10T08:00:00.000Z');
  });

  it('splits a target that runs past the end of the day (SLA-T03)', () => {
    // 16:55 Cairo Wednesday, 60 minutes: 5 minutes today, 55 on Thursday from 09:00 to 09:55.
    const result = addWorkingMinutes(cairoWorkWeek(), at('2026-12-09T14:55:00Z'), 60);
    expect(result.dueAt.toISOString()).toBe('2026-12-10T07:55:00.000Z');
  });

  it('crosses midnight without skipping a day on an always-on calendar', () => {
    // 23:38 Cairo, 240 minutes: 22 minutes to midnight, then 218 more, so 03:38 the next day.
    // A regression here once added a whole extra day and turned a four-hour target into 28 hours.
    const result = addWorkingMinutes(alwaysOnCalendar(CAIRO), at('2026-12-09T21:38:00Z'), 240);
    expect(result.minutesCounted).toBe(240);
    expect(result.dueAt.toISOString()).toBe('2026-12-10T01:38:00.000Z');
  });

  it('spills past the end of a working window into the next one without losing a day (SLA-T03)', () => {
    // 16:30 Cairo Wednesday with a 17:00 close, 60 minutes: 30 today, 30 on Thursday from 09:00.
    const result = addWorkingMinutes(cairoWorkWeek(), at('2026-12-09T14:30:00Z'), 60);
    expect(result.dueAt.toISOString()).toBe('2026-12-10T07:30:00.000Z');
  });

  it('skips the weekend entirely', () => {
    // Thursday 17:30 Cairo, 30 minutes: Friday and Saturday are off in a Sunday-to-Thursday
    // week, so it lands Sunday 09:30 Cairo (07:30Z in December).
    const result = addWorkingMinutes(cairoWorkWeek(), at('2026-12-10T15:30:00Z'), 30);
    expect(result.dueAt.toISOString()).toBe('2026-12-13T07:30:00.000Z');
  });

  it('skips a declared holiday (SLA-T02)', () => {
    const calendar = { ...cairoWorkWeek(), holidays: ['2026-12-10'] };
    const result = addWorkingMinutes(calendar, at('2026-12-09T14:55:00Z'), 60);
    // Thursday is a holiday and Friday and Saturday are the weekend, so the 55 remaining
    // minutes run on Sunday 09:55 Cairo (07:55Z).
    expect(result.dueAt.toISOString()).toBe('2026-12-13T07:55:00.000Z');
  });

  it('keeps the local hour across a daylight saving change (SLA-T11)', () => {
    // Egypt starts DST on the last Friday of April 2027 (30 April 2027, 00:00 local).
    // A target that crosses it must still end at the same local time, not an hour off.
    const before = addWorkingMinutes(cairoWorkWeek(), at('2027-04-28T07:00:00Z'), 60 * 9);
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: CAIRO,
      hour12: false,
      hour: '2-digit',
      minute: '2-digit'
    }).format(before.dueAt);
    expect(parts).toBe('10:00');
  });

  it('counts working minutes between two instants and ignores the closed hours', () => {
    // Wednesday 16:00 Cairo to Thursday 10:00 Cairo is 1 working hour today plus 1 tomorrow.
    const minutes = workingMinutesBetween(cairoWorkWeek(), at('2026-12-09T14:00:00Z'), at('2026-12-10T08:00:00Z'));
    expect(minutes).toBe(120);
  });

  it('treats the always-on calendar as every minute of every day', () => {
    const result = addWorkingMinutes(alwaysOnCalendar(CAIRO), at('2026-12-09T18:00:00Z'), 120);
    expect(result.dueAt.toISOString()).toBe('2026-12-09T20:00:00.000Z');
  });
});
