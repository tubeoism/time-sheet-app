// Pure attendance rules: no DB, no clock. Every function takes the instants it
// needs, so tests are deterministic. Day bucketing/shift comparison use the
// local time zone via lib/time.ts.
import { APP_TIMEZONE, isoWeekday, parseClock, toLocal } from '../lib/time';

export type DayStatus = 'present' | 'late' | 'missing' | 'absent';

export interface ShiftRules {
  startTime: string; // "08:30"
  endTime: string; // "17:30"
  breakStart: string; // "12:00"
  breakMinutes: number;
  graceMinutes: number;
  workDays: number[]; // ISO weekdays, 1 = Monday
}

export function isWorkday(workDate: string, shift: Pick<ShiftRules, 'workDays'>): boolean {
  return shift.workDays.includes(isoWeekday(workDate));
}

/**
 * Late only once check-in is past start + grace; then the whole delay from the
 * shift start counts (existing behaviour, spec P0-Q1). e.g. 08:46 -> 16, 08:45 -> 0.
 */
export function lateMinutes(firstIn: string | Date, shift: ShiftRules, tz: string = APP_TIMEZONE): number {
  const start = parseClock(shift.startTime);
  const at = toLocal(firstIn, tz).minutes;
  return at > start + shift.graceMinutes ? at - start : 0;
}

export function earlyMinutes(lastOut: string | Date, shift: ShiftRules, tz: string = APP_TIMEZONE): number {
  const end = parseClock(shift.endTime);
  const at = toLocal(lastOut, tz).minutes;
  return at < end ? end - at : 0;
}

/**
 * Worked minutes = span minus only the part of the span that overlaps the
 * break window (spec P0-Q2), never negative. Same-day shifts only.
 */
export function workMinutes(
  firstIn: string | Date,
  lastOut: string | Date,
  shift: ShiftRules,
  tz: string = APP_TIMEZONE
): number {
  const a = toLocal(firstIn, tz);
  const b = toLocal(lastOut, tz);
  const from = a.minutes;
  const to = b.date === a.date ? b.minutes : b.minutes + 24 * 60;
  if (to <= from) return 0;
  const breakFrom = parseClock(shift.breakStart);
  const breakTo = breakFrom + shift.breakMinutes;
  const overlap = Math.max(0, Math.min(to, breakTo) - Math.max(from, breakFrom));
  return to - from - overlap;
}

export interface DayFacts {
  hasCheckIn: boolean;
  hasCheckOut: boolean;
  lateMinutes: number;
  isWorkday: boolean;
  /** true once the end-of-day job has run for this date */
  dayClosed: boolean;
}

/** null = no record should exist (non-working day, or day still open). */
export function computeDayStatus(f: DayFacts): DayStatus | null {
  if (!f.hasCheckIn) return f.dayClosed && f.isWorkday ? 'absent' : null;
  if (f.dayClosed && !f.hasCheckOut) return 'missing';
  return f.lateMinutes > 0 ? 'late' : 'present';
}
