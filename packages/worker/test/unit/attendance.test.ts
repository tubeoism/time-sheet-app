import { describe, expect, it } from 'vitest';
import {
  computeDayStatus,
  earlyMinutes,
  isWorkday,
  lateMinutes,
  workMinutes,
  type ShiftRules,
} from '../../src/domain/attendance';
import { addDays, isoWeekday, normalizeTimestamp, parseWorkDays, toLocal, workDateOf } from '../../src/lib/time';

const shift: ShiftRules = {
  startTime: '08:30',
  endTime: '17:30',
  breakStart: '12:00',
  breakMinutes: 60,
  graceMinutes: 15,
  workDays: [1, 2, 3, 4, 5],
};

// Local (UTC+7) -> UTC helper, only used to make the intent of each case readable.
const vn = (date: string, hhmm: string): string => {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMinutes(h * 60 + m - 7 * 60);
  return d.toISOString();
};

describe('lib/time', () => {
  it('buckets by Vietnam local date and minute', () => {
    expect(toLocal('2026-11-20T01:40:00Z')).toEqual({ date: '2026-11-20', minutes: 8 * 60 + 40 });
    expect(workDateOf('2026-11-19T23:30:00Z')).toBe('2026-11-20'); // T4
    expect(workDateOf('2026-11-20T17:10:00Z')).toBe('2026-11-21'); // T5
    expect(workDateOf('2026-11-20T16:59:59Z')).toBe('2026-11-20');
  });

  it('handles month and year boundaries', () => {
    expect(workDateOf('2026-12-31T17:00:00Z')).toBe('2027-01-01');
    expect(workDateOf('2026-02-28T17:00:00Z')).toBe('2026-03-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('computes ISO weekdays', () => {
    expect(isoWeekday('2026-11-20')).toBe(5); // Friday
    expect(isoWeekday('2026-11-22')).toBe(7); // Sunday
    expect(isoWeekday('2026-11-23')).toBe(1); // Monday
  });

  it('normalises legacy SQLite timestamps as UTC', () => {
    expect(normalizeTimestamp('2026-11-20 01:40:00')).toBe('2026-11-20T01:40:00Z');
    expect(normalizeTimestamp('2026-11-20T01:40:00.123Z')).toBe('2026-11-20T01:40:00.123Z');
    expect(workDateOf('2026-11-19 23:30:00')).toBe('2026-11-20');
  });

  it('parses work day lists defensively', () => {
    expect(parseWorkDays('1,2, 3,x,9,0')).toEqual([1, 2, 3]);
  });
});

describe('lateMinutes (T1-T3)', () => {
  it('T1: 08:40 is inside the grace period', () => {
    expect(lateMinutes('2026-11-20T01:40:00Z', shift)).toBe(0);
  });
  it('T2: 08:45 is the last on-time minute', () => {
    expect(lateMinutes('2026-11-20T01:45:00Z', shift)).toBe(0);
  });
  it('T3: 08:46 is late by 16 minutes counted from shift start', () => {
    expect(lateMinutes('2026-11-20T01:46:00Z', shift)).toBe(16);
  });
  it('P0-Q1 default: 08:50 is 20 minutes late', () => {
    expect(lateMinutes(vn('2026-11-20', '08:50'), shift)).toBe(20);
  });
  it('early arrival is never late', () => {
    expect(lateMinutes(vn('2026-11-20', '06:30'), shift)).toBe(0);
  });
});

describe('earlyMinutes and workMinutes (T6-T8)', () => {
  const inAt = vn('2026-11-20', '08:30');
  it('T6: leaving 17:00 is 30 minutes early with 450 worked', () => {
    const out = vn('2026-11-20', '17:00');
    expect(earlyMinutes(out, shift)).toBe(30);
    expect(workMinutes(inAt, out, shift)).toBe(450);
  });
  it('T7: leaving 17:30 is not early, 480 worked', () => {
    const out = vn('2026-11-20', '17:30');
    expect(earlyMinutes(out, shift)).toBe(0);
    expect(workMinutes(inAt, out, shift)).toBe(480);
  });
  it('T8: a morning-only day does not lose the lunch break (P0-Q2)', () => {
    const out = vn('2026-11-20', '11:00');
    expect(workMinutes(inAt, out, shift)).toBe(150);
    expect(earlyMinutes(out, shift)).toBe(390);
  });
  it('only the overlapping part of the break is deducted', () => {
    expect(workMinutes(vn('2026-11-20', '08:30'), vn('2026-11-20', '12:30'), shift)).toBe(210);
    expect(workMinutes(vn('2026-11-20', '12:30'), vn('2026-11-20', '17:30'), shift)).toBe(270);
  });
  it('never negative when out is before in', () => {
    expect(workMinutes(vn('2026-11-20', '10:00'), vn('2026-11-20', '09:00'), shift)).toBe(0);
  });
  it('leaving after the shift end is not early', () => {
    expect(earlyMinutes(vn('2026-11-20', '19:00'), shift)).toBe(0);
  });
});

describe('isWorkday and computeDayStatus (T11-T13)', () => {
  it('uses the shift work days', () => {
    expect(isWorkday('2026-11-23', shift)).toBe(true); // Monday
    expect(isWorkday('2026-11-22', shift)).toBe(false); // Sunday (T13)
  });

  const base = { hasCheckIn: false, hasCheckOut: false, lateMinutes: 0, isWorkday: true, dayClosed: true };
  it('T12: working day with no logs closes as absent', () => {
    expect(computeDayStatus(base)).toBe('absent');
  });
  it('T13: non-working day with no logs creates no record', () => {
    expect(computeDayStatus({ ...base, isWorkday: false })).toBeNull();
  });
  it('an open day with no logs is not yet absent', () => {
    expect(computeDayStatus({ ...base, dayClosed: false })).toBeNull();
  });
  it('T11: check-in without check-out closes as missing', () => {
    expect(computeDayStatus({ ...base, hasCheckIn: true })).toBe('missing');
  });
  it('late and present while the day is open or complete', () => {
    expect(computeDayStatus({ ...base, hasCheckIn: true, dayClosed: false, lateMinutes: 16 })).toBe('late');
    expect(computeDayStatus({ ...base, hasCheckIn: true, hasCheckOut: true, lateMinutes: 0 })).toBe('present');
  });
});
