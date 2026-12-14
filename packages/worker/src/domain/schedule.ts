// Company work week and attendance periods. Pure: no DB, no clock.
import { addDays, isoWeekday } from '../lib/time';

/** full = whole day, half = morning only, off = day off, alt = worked every other week (from alt_anchor). */
export type DayKind = 'full' | 'half' | 'off' | 'alt';
export const DAY_KINDS: readonly DayKind[] = ['full', 'half', 'off', 'alt'];

export interface WorkSchedule {
  effectiveFrom: string;
  /** Index 0 = Monday … 6 = Sunday. */
  days: DayKind[];
  halfDayEnd: string;
  altAnchor: string | null;
}

export type SchedulePreset = 'mon_fri' | 'mon_sat' | 'tue_sun' | 'sat_morning' | 'sat_alternate';

export const SCHEDULE_PRESETS: Record<SchedulePreset, DayKind[]> = {
  mon_fri: ['full', 'full', 'full', 'full', 'full', 'off', 'off'],
  mon_sat: ['full', 'full', 'full', 'full', 'full', 'full', 'off'],
  tue_sun: ['off', 'full', 'full', 'full', 'full', 'full', 'full'],
  sat_morning: ['full', 'full', 'full', 'full', 'full', 'half', 'off'],
  sat_alternate: ['full', 'full', 'full', 'full', 'full', 'alt', 'off'],
};

/** Monday of the ISO week holding `date`. */
export function weekStart(date: string): string {
  return addDays(date, 1 - isoWeekday(date));
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** The schedule in force on `date` (latest effective_from on or before it), or null. */
export function scheduleOn(schedules: WorkSchedule[], date: string): WorkSchedule | null {
  let best: WorkSchedule | null = null;
  for (const s of schedules) {
    if (s.effectiveFrom <= date && (!best || s.effectiveFrom > best.effectiveFrom)) best = s;
  }
  return best;
}

/** What kind of day `date` is under `schedule`, with 'alt' resolved to 'full' or 'off'. */
export function resolveDayKind(schedule: WorkSchedule, date: string): Exclude<DayKind, 'alt'> {
  const kind = schedule.days[isoWeekday(date) - 1] ?? 'off';
  if (kind !== 'alt') return kind;
  if (!schedule.altAnchor) return 'off';
  const weeks = Math.round(daysBetween(weekStart(schedule.altAnchor), weekStart(date)) / 7);
  return weeks % 2 === 0 ? 'full' : 'off';
}

export const DAY_WEIGHT: Record<Exclude<DayKind, 'alt'>, number> = { full: 1, half: 0.5, off: 0 };

export interface WorkCalendar {
  /** Working-day weight of a date: 1, 0.5 (morning only) or 0 (off or holiday). */
  weight(date: string): number;
  kind(date: string): Exclude<DayKind, 'alt'>;
  /** End of the working day when it differs from the shift (morning-only days). */
  endTimeOverride(date: string): string | null;
}

/**
 * Builds the calendar from the schedule history, the holidays and the shift's
 * work days (used for dates before the first schedule, i.e. the old behaviour).
 */
export function buildCalendar(input: { schedules: WorkSchedule[]; holidays: Iterable<string>; fallbackWorkDays: number[] }): WorkCalendar {
  const off = new Set(input.holidays);
  const kind = (date: string): Exclude<DayKind, 'alt'> => {
    if (off.has(date)) return 'off';
    const s = scheduleOn(input.schedules, date);
    if (!s) return input.fallbackWorkDays.includes(isoWeekday(date)) ? 'full' : 'off';
    return resolveDayKind(s, date);
  };
  return {
    kind,
    weight: (date) => DAY_WEIGHT[kind(date)],
    endTimeOverride: (date) => {
      if (kind(date) !== 'half') return null;
      return scheduleOn(input.schedules, date)?.halfDayEnd ?? null;
    },
  };
}

/** Working days (weights) in the week starting on `monday`. */
export function weeklyDays(schedule: WorkSchedule, monday: string): number {
  let total = 0;
  for (let i = 0; i < 7; i++) total += DAY_WEIGHT[resolveDayKind(schedule, addDays(monday, i))];
  return total;
}

// ---- Attendance periods -------------------------------------------------

/** 'eom' = calendar month; 1..28 = the period of month M runs from day d+1 of M-1 to day d of M. */
export type CutoffDay = 'eom' | number;

export function parseCutoff(value: string | null | undefined): CutoffDay {
  if (!value || value === 'eom') return 'eom';
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 28 ? n : 'eom';
}

export interface Period {
  /** YYYY-MM of the month the period ends in; the period is named after it. */
  month: string;
  start: string;
  end: string;
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

const pad = (n: number) => String(n).padStart(2, '0');

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const idx = y * 12 + (m - 1) + delta;
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
}

export function periodOf(month: string, cutoff: CutoffDay): Period {
  const [y, m] = month.split('-').map(Number);
  if (cutoff === 'eom') {
    return { month, start: `${month}-01`, end: `${month}-${pad(lastDayOfMonth(y, m))}` };
  }
  const prev = shiftMonth(month, -1);
  return { month, start: addDays(`${prev}-${pad(cutoff)}`, 1), end: `${month}-${pad(cutoff)}` };
}

/** The period holding `date`. */
export function periodContaining(date: string, cutoff: CutoffDay): Period {
  const month = date.slice(0, 7);
  if (cutoff === 'eom') return periodOf(month, cutoff);
  return Number(date.slice(8, 10)) <= cutoff ? periodOf(month, cutoff) : periodOf(shiftMonth(month, 1), cutoff);
}

export function isMonth(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}
