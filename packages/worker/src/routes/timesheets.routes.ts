import { Hono } from 'hono';
import { createTimesheetRequestSchema, timesheetQuerySchema } from '@time-sheet/shared';
import type { AppEnv } from '../types';
import { requireAuth } from '../middleware/auth';
import { ApiError, parseJsonBody, parseWith } from '../lib/errors';
import * as timesheetsRepo from '../db/timesheets.repo';
import * as attendanceRepo from '../db/attendance.repo';

export const timesheetsRoutes = new Hono<AppEnv>();
timesheetsRoutes.use('*', requireAuth);

timesheetsRoutes.get('/', async (c) => {
  const { date } = parseWith(timesheetQuerySchema, { date: c.req.query('date') });
  return c.json(await timesheetsRepo.listByUserDate(c.env, c.get('session').sub, date));
});

timesheetsRoutes.post('/', async (c) => {
  const userId = c.get('session').sub;
  const body = await parseJsonBody(c, createTimesheetRequestSchema);

  const record = await attendanceRepo.getAttendanceDay(c.env, userId, body.date);
  if (!record) {
    throw new ApiError(400, 'no_attendance', 'No attendance record found for this date. Please check in/out first.');
  }

  const workedHours = (record.total_work_minutes || 0) / 60;
  const loggedTotal = await timesheetsRepo.sumHoursByUserDate(c.env, userId, body.date);

  if (loggedTotal + body.hours > workedHours) {
    throw new ApiError(
      400, 'hours_exceed_worked',
      `Cannot log ${body.hours}h. You only worked ${workedHours.toFixed(2)}h and already logged ${loggedTotal}h.`
    );
  }

  await timesheetsRepo.insert(c.env, userId, body.project_id, body.date, body.hours, body.notes || '');
  return c.json({ success: true });
});
