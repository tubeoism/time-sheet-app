import { describe, expect, it } from 'vitest';
import { buildStats } from '../../src/domain/stats';
import { SCHEDULE_PRESETS, buildCalendar } from '../../src/domain/schedule';

const cal = buildCalendar({
  schedules: [{ effectiveFrom: '2026-01-01', days: SCHEDULE_PRESETS.sat_morning, halfDayEnd: '12:00', altAnchor: null }],
  holidays: ['2026-12-16'],
  fallbackWorkDays: [1, 2, 3, 4, 5],
});

// Mon 14 Dec to Sun 20 Dec 2026, Wednesday a holiday: 4 full days + Saturday morning = 4.5.
const base = {
  start: '2026-12-14',
  through: '2026-12-20',
  departments: [{ id: 1, code: 'ACC', name: 'Kế toán' }, { id: 2, code: 'IT', name: 'CNTT' }],
  weight: cal.weight,
};

describe('attendance statistics', () => {
  it('counts worked, late, early, missing, absent and leave per person, grouped by department', () => {
    const out = buildStats({
      ...base,
      users: [
        { id: 1, full_name: 'An', employee_code: 'E1', dept_id: 1, start_date: '2020-01-01' },
        { id: 2, full_name: 'Bình', employee_code: 'E2', dept_id: 1, start_date: '2026-12-17' },
        { id: 3, full_name: 'Chi', employee_code: null, dept_id: null, start_date: '2020-01-01' },
        { id: 4, full_name: 'Dũng', employee_code: 'E4', dept_id: 2, start_date: '2020-01-01' },
      ],
      days: [
        { user_id: 1, date: '2026-12-14', status: 'late', late_minutes: 20, early_minutes: 0 },
        { user_id: 1, date: '2026-12-15', status: 'present', late_minutes: 0, early_minutes: 30 },
        { user_id: 1, date: '2026-12-17', status: 'missing', late_minutes: 0, early_minutes: 0 },
        { user_id: 1, date: '2026-12-18', status: 'absent', late_minutes: 0, early_minutes: 0 },
        { user_id: 1, date: '2026-12-19', status: 'present', late_minutes: 0, early_minutes: 0 },
        { user_id: 1, date: '2026-12-20', status: 'present', late_minutes: 0, early_minutes: 0 }, // worked on Sunday
        { user_id: 2, date: '2026-12-17', status: 'present', late_minutes: 0, early_minutes: 0 },
        { user_id: 2, date: '2026-12-21', status: 'present', late_minutes: 0, early_minutes: 0 }, // after `through`
      ],
      requests: [
        { user_id: 1, kind: 'late_arrival', leave_type: null, start_date: '2026-12-14', end_date: '2026-12-14', half_day: null, minutes: 20 },
        { user_id: 3, kind: 'leave', leave_type: 'annual', start_date: '2026-12-10', end_date: '2026-12-19', half_day: null, minutes: null },
        { user_id: 4, kind: 'leave', leave_type: 'sick', start_date: '2026-12-15', end_date: '2026-12-15', half_day: 'am', minutes: null },
      ],
    });

    expect(out.map((d) => d.name)).toEqual(['CNTT', 'Kế toán', null]); // no department last
    const acc = out[1];
    expect(acc.rows.map((r) => r.full_name)).toEqual(['An', 'Bình']);
    expect(acc.rows[0]).toMatchObject({
      standard_days: 4.5, worked_days: 4.5, late_count: 1, late_minutes: 20, early_count: 1, early_minutes: 30,
      missing_checkout: 1, absent_days: 1, excused_minutes: 20,
    });
    expect(acc.rows[1]).toMatchObject({ standard_days: 2.5, worked_days: 1 }); // joined on the 17th
    expect(acc.totals).toMatchObject({ standard_days: 7, worked_days: 5.5, late_minutes: 20 });
    expect(out[2].rows[0]).toMatchObject({ leave_annual: 4.5, standard_days: 4.5 });
    expect(out[0].rows[0]).toMatchObject({ leave_sick: 0.5 });
  });

  it('nothing counted before the first closed day', () => {
    const out = buildStats({ ...base, through: null, users: [{ id: 1, full_name: 'An', employee_code: null, dept_id: 1, start_date: '2020-01-01' }], days: [], requests: [] });
    expect(out[0].rows[0].standard_days).toBe(0);
  });
});
