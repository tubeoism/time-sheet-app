// Monthly attendance statistics: pure aggregation over already-loaded rows.
import type { StatsDepartment, StatsRow } from '@time-sheet/shared';
import { addDays } from '../lib/time';

export interface StatsUser {
  id: number;
  full_name: string;
  employee_code: string | null;
  dept_id: number | null;
  /** First day the person is expected at work (the day their account was added). */
  start_date: string;
}

export interface StatsDay {
  user_id: number;
  date: string;
  status: string;
  late_minutes: number;
  early_minutes: number;
}

export interface StatsRequest {
  user_id: number;
  kind: string;
  leave_type: string | null;
  start_date: string;
  end_date: string;
  half_day: string | null;
  minutes: number | null;
}

export interface StatsDept {
  id: number;
  code: string | null;
  name: string;
}

type Totals = StatsDepartment['totals'];

const emptyTotals = (): Totals => ({
  standard_days: 0, worked_days: 0, late_count: 0, late_minutes: 0, early_count: 0, early_minutes: 0,
  missing_checkout: 0, absent_days: 0, leave_annual: 0, leave_sick: 0, leave_unpaid: 0, leave_comp: 0, excused_minutes: 0,
});

const LEAVE_FIELD: Record<string, keyof Totals> = { annual: 'leave_annual', sick: 'leave_sick', unpaid: 'leave_unpaid', comp: 'leave_comp' };
const WORKED = new Set(['present', 'late', 'missing']);
const round = (n: number) => Math.round(n * 100) / 100;

/**
 * One row per person over [start, through], grouped by department (people
 * without one last). `weight` is the company calendar: 1, 0.5 or 0 per date.
 */
export function buildStats(input: {
  start: string;
  through: string | null;
  users: StatsUser[];
  departments: StatsDept[];
  days: StatsDay[];
  requests: StatsRequest[];
  weight: (date: string) => number;
}): StatsDepartment[] {
  const { start, through, weight } = input;
  const rows = new Map<number, StatsRow>();
  for (const u of input.users) {
    rows.set(u.id, { user_id: u.id, employee_code: u.employee_code, full_name: u.full_name, ...emptyTotals() });
  }

  if (through && through >= start) {
    for (const u of input.users) {
      const row = rows.get(u.id)!;
      for (let d = u.start_date > start ? u.start_date : start; d <= through; d = addDays(d, 1)) row.standard_days += weight(d);
    }
    for (const day of input.days) {
      const row = rows.get(day.user_id);
      if (!row || day.date < start || day.date > through) continue;
      const w = weight(day.date);
      // Work on a day off still counts as a day worked.
      if (WORKED.has(day.status)) row.worked_days += w > 0 ? w : 1;
      if (day.status === 'missing') row.missing_checkout += 1;
      if (day.status === 'absent') row.absent_days += w;
      if (day.late_minutes > 0) { row.late_count += 1; row.late_minutes += day.late_minutes; }
      if (day.early_minutes > 0) { row.early_count += 1; row.early_minutes += day.early_minutes; }
    }
    for (const r of input.requests) {
      const row = rows.get(r.user_id);
      if (!row) continue;
      if (r.kind === 'leave') {
        const field = LEAVE_FIELD[r.leave_type ?? ''];
        if (!field) continue;
        const from = r.start_date > start ? r.start_date : start;
        const to = r.end_date < through ? r.end_date : through;
        for (let d = from; d <= to; d = addDays(d, 1)) {
          const w = weight(d);
          row[field] += r.half_day ? (w > 0 ? 0.5 : 0) : w;
        }
      } else if ((r.kind === 'late_arrival' || r.kind === 'early_leave') && r.start_date >= start && r.start_date <= through) {
        row.excused_minutes += r.minutes ?? 0;
      }
    }
  }

  const groups = new Map<number | null, StatsDepartment>();
  const deptById = new Map(input.departments.map((d) => [d.id, d]));
  for (const u of input.users) {
    const key = u.dept_id !== null && deptById.has(u.dept_id) ? u.dept_id : null;
    if (!groups.has(key)) {
      const d = key === null ? null : deptById.get(key)!;
      groups.set(key, { id: key, code: d?.code ?? null, name: d?.name ?? null, rows: [], totals: emptyTotals() });
    }
    const g = groups.get(key)!;
    const row = rows.get(u.id)!;
    for (const k of Object.keys(g.totals) as (keyof Totals)[]) {
      row[k] = round(row[k]);
      g.totals[k] = round(g.totals[k] + row[k]);
    }
    g.rows.push(row);
  }
  const list = [...groups.values()];
  for (const g of list) g.rows.sort((a, b) => a.full_name.localeCompare(b.full_name, 'vi'));
  return list.sort((a, b) => {
    if (a.id === null) return 1;
    if (b.id === null) return -1;
    return (a.name ?? '').localeCompare(b.name ?? '', 'vi');
  });
}

export const STATS_COLUMNS: (keyof StatsRow)[] = [
  'employee_code', 'full_name', 'standard_days', 'worked_days', 'late_count', 'late_minutes', 'early_count', 'early_minutes',
  'missing_checkout', 'absent_days', 'leave_annual', 'leave_sick', 'leave_unpaid', 'leave_comp', 'excused_minutes',
];

export const STATS_HEADERS: Record<'vi' | 'en', Record<string, string>> = {
  vi: {
    department: 'Phòng ban', employee_code: 'Mã NV', full_name: 'Họ tên', standard_days: 'Công chuẩn', worked_days: 'Công thực tế',
    late_count: 'Số lần đi muộn', late_minutes: 'Phút đi muộn', early_count: 'Số lần về sớm', early_minutes: 'Phút về sớm',
    missing_checkout: 'Thiếu chấm ra', absent_days: 'Vắng', leave_annual: 'Nghỉ phép năm', leave_sick: 'Nghỉ ốm',
    leave_unpaid: 'Nghỉ không lương', leave_comp: 'Nghỉ bù', excused_minutes: 'Phút muộn/sớm đã duyệt',
  },
  en: {
    department: 'Department', employee_code: 'Employee code', full_name: 'Name', standard_days: 'Standard days', worked_days: 'Days worked',
    late_count: 'Late (times)', late_minutes: 'Late (minutes)', early_count: 'Left early (times)', early_minutes: 'Left early (minutes)',
    missing_checkout: 'No check-out', absent_days: 'Absent', leave_annual: 'Annual leave', leave_sick: 'Sick leave',
    leave_unpaid: 'Unpaid leave', leave_comp: 'Comp. leave', excused_minutes: 'Approved late/early minutes',
  },
};
