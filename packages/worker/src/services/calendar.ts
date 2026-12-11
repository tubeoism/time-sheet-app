import type { Env } from '../env';
import * as attendanceRepo from '../db/attendance.repo';
import * as policyRepo from '../db/policy.repo';
import { isoWeekday, parseWorkDays } from '../lib/time';

/** Working-day test from the active shift's work days and the holiday table. */
export async function workingDayChecker(env: Env): Promise<(date: string) => boolean> {
  const [shift, holidays] = await Promise.all([attendanceRepo.getActiveShift(env), policyRepo.listHolidays(env)]);
  const workDays = shift ? parseWorkDays(shift.work_days) : [1, 2, 3, 4, 5];
  const off = new Set(holidays.map((h) => h.date));
  return (date: string) => workDays.includes(isoWeekday(date)) && !off.has(date);
}
