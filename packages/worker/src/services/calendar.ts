import type { Env } from '../env';
import * as attendanceRepo from '../db/attendance.repo';
import * as policyRepo from '../db/policy.repo';
import * as settingsRepo from '../db/settings.repo';
import { buildCalendar, type WorkCalendar } from '../domain/schedule';
import { parseWorkDays } from '../lib/time';

/** The company calendar: work-week history, holidays, and the shift's work days as the fallback. */
export async function workCalendar(env: Env): Promise<WorkCalendar> {
  const [shift, holidays, schedules] = await Promise.all([
    attendanceRepo.getActiveShift(env),
    policyRepo.listHolidays(env),
    settingsRepo.listSchedules(env),
  ]);
  return buildCalendar({
    schedules,
    holidays: holidays.map((h) => h.date),
    fallbackWorkDays: shift ? parseWorkDays(shift.work_days) : [1, 2, 3, 4, 5],
  });
}

/** Working-day test (any day with a positive weight). */
export async function workingDayChecker(env: Env): Promise<(date: string) => boolean> {
  const cal = await workCalendar(env);
  return (date: string) => cal.weight(date) > 0;
}
