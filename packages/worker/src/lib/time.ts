// The ONLY module allowed to turn an instant into a calendar date or a
// minute-of-day. Everything is stored as ISO-8601 UTC ("...Z"); anything that
// compares against a shift or buckets by day goes through here using the
// application time zone (default Asia/Ho_Chi_Minh, UTC+7, no DST).

export const APP_TIMEZONE = 'Asia/Ho_Chi_Minh';

export interface LocalMoment {
  /** Local calendar date, YYYY-MM-DD. */
  date: string;
  /** Minutes since local midnight, 0..1439. */
  minutes: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Accepts ISO strings (with Z) and legacy SQLite "YYYY-MM-DD HH:MM:SS" (UTC). */
export function parseInstant(value: string | Date): Date {
  if (value instanceof Date) return value;
  const d = new Date(normalizeTimestamp(value));
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid timestamp: ${value}`);
  return d;
}

/** Normalise to ISO-8601 UTC with a trailing Z; legacy SQLite values are UTC. */
export function normalizeTimestamp(value: string): string {
  const v = value.trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v)) return `${v.replace(' ', 'T')}Z`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(v)) return `${v}Z`;
  return v;
}

export function toLocal(instant: string | Date, timeZone: string = APP_TIMEZONE): LocalMoment {
  const parts = formatterFor(timeZone).formatToParts(parseInstant(instant));
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

export function workDateOf(instant: string | Date, timeZone: string = APP_TIMEZONE): string {
  return toLocal(instant, timeZone).date;
}

/** "HH:MM" -> minutes since midnight. */
export function parseClock(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) throw new Error(`Invalid HH:MM time: ${hhmm}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** ISO weekday of a YYYY-MM-DD date: 1 = Monday ... 7 = Sunday. */
export function isoWeekday(date: string): number {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function parseWorkDays(csv: string): number[] {
  return csv
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);
}

export function nowIso(): string {
  return new Date().toISOString();
}

/** UTC instant (ISO) at which the given local calendar day starts. Fixed-offset zones (e.g. Vietnam). */
export function startOfLocalDay(date: string, timeZone: string = APP_TIMEZONE): string {
  const guess = new Date(`${date}T00:00:00Z`);
  const local = toLocal(guess, timeZone);
  const dayShift = (Date.parse(`${local.date}T00:00:00Z`) - guess.getTime()) / 60_000;
  const offsetMinutes = dayShift + local.minutes; // minutes the local clock is ahead of UTC
  return new Date(guess.getTime() - offsetMinutes * 60_000).toISOString();
}
