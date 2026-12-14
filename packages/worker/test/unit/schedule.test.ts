import { describe, expect, it } from 'vitest';
import {
  SCHEDULE_PRESETS, buildCalendar, parseCutoff, periodContaining, periodOf, resolveDayKind, scheduleOn, weeklyDays, type WorkSchedule,
} from '../../src/domain/schedule';
import { countLeaveDays } from '../../src/domain/leave';

const sched = (days: WorkSchedule['days'], effectiveFrom = '2026-01-01', altAnchor: string | null = null): WorkSchedule => ({
  effectiveFrom, days, halfDayEnd: '12:00', altAnchor,
});

// 2026-12-14 is a Monday; 2026-12-19 and 2026-12-26 are Saturdays.
describe('work week', () => {
  it('the five presets give 5, 6, 6, 5.5 and 5 or 6 working days a week', () => {
    expect(weeklyDays(sched(SCHEDULE_PRESETS.mon_fri), '2026-12-14')).toBe(5);
    expect(weeklyDays(sched(SCHEDULE_PRESETS.mon_sat), '2026-12-14')).toBe(6);
    expect(weeklyDays(sched(SCHEDULE_PRESETS.tue_sun), '2026-12-14')).toBe(6);
    expect(weeklyDays(sched(SCHEDULE_PRESETS.sat_morning), '2026-12-14')).toBe(5.5);
    const alt = sched(SCHEDULE_PRESETS.sat_alternate, '2026-01-01', '2026-12-19');
    expect(weeklyDays(alt, '2026-12-14')).toBe(6);
    expect(weeklyDays(alt, '2026-12-21')).toBe(5);
    expect(weeklyDays(alt, '2026-12-28')).toBe(6);
    expect(weeklyDays(alt, '2026-12-07')).toBe(5); // also works backwards from the anchor
  });

  it('Monday-off weeks work on Sunday and not Monday', () => {
    const s = sched(SCHEDULE_PRESETS.tue_sun);
    expect(resolveDayKind(s, '2026-12-14')).toBe('off');
    expect(resolveDayKind(s, '2026-12-20')).toBe('full');
  });

  it('uses the version in force on each date, and the shift work days before the first version', () => {
    const cal = buildCalendar({
      schedules: [sched(SCHEDULE_PRESETS.mon_sat, '2027-01-01'), sched(SCHEDULE_PRESETS.sat_morning, '2027-02-01')],
      holidays: ['2027-01-01'],
      fallbackWorkDays: [1, 2, 3, 4, 5],
    });
    expect(cal.weight('2026-12-19')).toBe(0); // before any version: Mon-Fri
    expect(cal.weight('2027-01-01')).toBe(0); // holiday
    expect(cal.weight('2027-01-02')).toBe(1); // Saturday under Mon-Sat
    expect(cal.weight('2027-02-06')).toBe(0.5); // Saturday morning
    expect(cal.endTimeOverride('2027-02-06')).toBe('12:00');
    expect(cal.endTimeOverride('2027-02-05')).toBeNull();
    expect(scheduleOn([sched(SCHEDULE_PRESETS.mon_sat, '2027-01-01')], '2026-12-31')).toBeNull();
  });

  it('leave on a Saturday morning day uses half a day', () => {
    const cal = buildCalendar({ schedules: [sched(SCHEDULE_PRESETS.sat_morning)], holidays: [], fallbackWorkDays: [1, 2, 3, 4, 5] });
    expect(countLeaveDays({ start: '2026-12-14', end: '2026-12-20', halfDay: null }, cal.weight)).toBe(5.5);
    expect(countLeaveDays({ start: '2026-12-19', end: '2026-12-19', halfDay: 'am' }, cal.weight)).toBe(0.5);
    expect(countLeaveDays({ start: '2026-12-20', end: '2026-12-20', halfDay: null }, cal.weight)).toBe(0);
  });
});

describe('attendance periods', () => {
  it('end of month is the calendar month', () => {
    expect(periodOf('2026-12', 'eom')).toEqual({ month: '2026-12', start: '2026-12-01', end: '2026-12-31' });
    expect(periodOf('2028-02', 'eom').end).toBe('2028-02-29');
  });

  it('cutoff 25: the December period runs from 26 November to 25 December, across the new year too', () => {
    expect(periodOf('2026-12', 25)).toEqual({ month: '2026-12', start: '2026-11-26', end: '2026-12-25' });
    expect(periodOf('2027-01', 25)).toEqual({ month: '2027-01', start: '2026-12-26', end: '2027-01-25' });
    expect(periodOf('2027-03', 28)).toEqual({ month: '2027-03', start: '2027-03-01', end: '2027-03-28' });
  });

  it('finds the period holding a date', () => {
    expect(periodContaining('2026-12-25', 25).month).toBe('2026-12');
    expect(periodContaining('2026-12-26', 25).month).toBe('2027-01');
    expect(periodContaining('2026-12-26', 'eom').month).toBe('2026-12');
  });

  it('reads the stored value, defaulting to end of month', () => {
    expect(parseCutoff(null)).toBe('eom');
    expect(parseCutoff('25')).toBe(25);
    expect(parseCutoff('31')).toBe('eom');
    expect(parseCutoff('x')).toBe('eom');
  });
});
