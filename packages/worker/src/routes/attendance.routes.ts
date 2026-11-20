import { Hono } from 'hono';
import { attendanceHistoryQuerySchema } from '@time-sheet/shared';
import type { AttendanceDayRecord } from '@time-sheet/shared';
import type { AppEnv } from '../types';
import { requireAuth } from '../middleware/auth';
import { parseWith } from '../lib/errors';
import { clientMeta } from '../lib/request-meta';
import { nowIso, workDateOf } from '../lib/time';
import * as attendanceRepo from '../db/attendance.repo';
import * as service from '../services/attendance';

export const attendanceRoutes = new Hono<AppEnv>();
attendanceRoutes.use('*', requireAuth);

function toRecord(row: attendanceRepo.AttendanceDayRow): AttendanceDayRecord {
  return {
    id: row.id, user_id: row.user_id, date: row.date, shift_id: row.shift_id,
    first_in: row.first_in, last_out: row.last_out, total_work_minutes: row.total_work_minutes,
    late_minutes: row.late_minutes, early_minutes: row.early_minutes, status: row.status as AttendanceDayRecord['status'],
  };
}

attendanceRoutes.get('/today', async (c) => {
  const workDate = workDateOf(nowIso());
  const row = await attendanceRepo.getAttendanceDay(c.env, c.get('session').sub, workDate);
  const shift = await attendanceRepo.getActiveShift(c.env);
  return c.json({
    record: row ? toRecord(row) : null,
    shift: shift && {
      id: shift.id, name: shift.name, start_time: shift.start_time, end_time: shift.end_time,
      break_duration_minutes: shift.break_duration_minutes, grace_period_minutes: shift.grace_period_minutes,
    },
    work_date: workDate,
  });
});

attendanceRoutes.get('/', async (c) => {
  const q = parseWith(attendanceHistoryQuerySchema, { from: c.req.query('from'), to: c.req.query('to') });
  const rows = await attendanceRepo.listAttendanceDays(c.env, c.get('session').sub, q.from, q.to);
  return c.json({ items: rows.map(toRecord) });
});

attendanceRoutes.post('/check-in', async (c) => {
  const result = await service.checkIn(c.env, c.get('session').sub, clientMeta(c));
  return c.json({ success: true, timestamp: result.timestamp });
});

attendanceRoutes.post('/check-out', async (c) => {
  const result = await service.checkOut(c.env, c.get('session').sub, clientMeta(c));
  return c.json({ success: true, timestamp: result.timestamp, totalWork: result.totalWork });
});
