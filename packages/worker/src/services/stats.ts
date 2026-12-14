import type { StatsResponse } from '@time-sheet/shared';
import type { Env } from '../env';
import * as settingsRepo from '../db/settings.repo';
import { buildStats, type StatsDay, type StatsDept, type StatsRequest, type StatsUser } from '../domain/stats';
import { periodContaining, periodOf } from '../domain/schedule';
import { nowIso, workDateOf } from '../lib/time';
import { workCalendar } from './calendar';

export interface StatsViewer {
  id: number;
  scope: 'all' | 'department';
}

/**
 * Attendance statistics for the period named `month` (YYYY-MM, default: the
 * running one). Counts only closed days. A manager sees their own department
 * plus their direct reports; everyone else with access sees all departments.
 */
export async function attendanceStats(env: Env, viewer: StatsViewer, month?: string, now: string = nowIso()): Promise<StatsResponse> {
  const cutoff = await settingsRepo.getCutoff(env);
  const period = month ? periodOf(month, cutoff) : periodContaining(workDateOf(now), cutoff);
  const lastClosed = await settingsRepo.getSetting(env, 'last_day_closed');
  const through = lastClosed && lastClosed >= period.start ? (lastClosed < period.end ? lastClosed : period.end) : null;

  let userSql = `SELECT u.id, u.full_name, u.employee_code, u.dept_id, substr(u.created_at, 1, 10) AS start_date FROM users u
     WHERE substr(u.created_at, 1, 10) <= ?1
       AND (u.status = 'active' OR EXISTS (SELECT 1 FROM attendance_days d WHERE d.user_id = u.id AND d.date >= ?2 AND d.date <= ?1))`;
  const binds: unknown[] = [period.end, period.start];
  if (viewer.scope === 'department') {
    userSql += ` AND (u.id = ?3 OR u.manager_id = ?3
       OR (u.dept_id IS NOT NULL AND u.dept_id = (SELECT dept_id FROM users WHERE id = ?3)))`;
    binds.push(viewer.id);
  }
  const [users, departments, days, requests, calendar] = await Promise.all([
    env.DB.prepare(userSql).bind(...binds).all<StatsUser>(),
    env.DB.prepare('SELECT id, code, name FROM departments').all<StatsDept>(),
    env.DB.prepare('SELECT user_id, date, status, late_minutes, early_minutes FROM attendance_days WHERE date >= ? AND date <= ?')
      .bind(period.start, period.end).all<StatsDay>(),
    env.DB.prepare(
      `SELECT user_id, kind, leave_type, start_date, end_date, half_day, minutes FROM requests
       WHERE status = 'approved' AND start_date <= ? AND end_date >= ?`
    ).bind(period.end, period.start).all<StatsRequest>(),
    workCalendar(env),
  ]);

  return {
    month: period.month,
    start: period.start,
    end: period.end,
    through,
    cutoff_day: cutoff,
    scope: viewer.scope,
    departments: buildStats({
      start: period.start, through, users: users.results, departments: departments.results,
      days: days.results, requests: requests.results, weight: calendar.weight,
    }),
  };
}
