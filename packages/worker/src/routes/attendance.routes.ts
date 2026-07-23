import type { Router } from '../router';
import { jsonResponse, jsonError } from '../middleware/json';
import { requireSession } from '../middleware/auth';
import * as attendanceRepo from '../db/attendance.repo';
import { calculateLateMinutes, calculateEarlyMinutes, calculateWorkMinutes } from '../lib/attendance';

function todayDate(): string {
  return new Date().toISOString().split('T')[0];
}

export function registerAttendanceRoutes(router: Router): void {
  router.get('/api/attendance/today', async ({ request, env, corsHeaders }) => {
    const session = await requireSession(request, env);
    if (!session) return jsonError('Unauthorized', 401, corsHeaders);

    const record = await attendanceRepo.getAttendanceDay(env, session.sub, todayDate());
    const shift = await attendanceRepo.getActiveShift(env);

    return jsonResponse({ record, shift }, 200, corsHeaders);
  });

  router.post('/api/attendance/check-in', async ({ request, env, corsHeaders }) => {
    const session = await requireSession(request, env);
    if (!session) return jsonError('Unauthorized', 401, corsHeaders);

    const now = new Date();
    const date = todayDate();
    const timestamp = now.toISOString();

    await attendanceRepo.insertRawLog(env, session.sub, 'IN', timestamp);

    const shift = await attendanceRepo.getActiveShift(env);
    const lateMinutes = shift ? calculateLateMinutes(now, shift) : 0;

    const existing = await attendanceRepo.getAttendanceDay(env, session.sub, date);
    if (!existing) {
      // first_in is immutable for the day once set.
      await attendanceRepo.insertCheckIn(env, session.sub, date, shift?.id, timestamp, lateMinutes);
    }

    return jsonResponse({ success: true, timestamp }, 200, corsHeaders);
  });

  router.post('/api/attendance/check-out', async ({ request, env, corsHeaders }) => {
    const session = await requireSession(request, env);
    if (!session) return jsonError('Unauthorized', 401, corsHeaders);

    const now = new Date();
    const date = todayDate();
    const timestamp = now.toISOString();

    await attendanceRepo.insertRawLog(env, session.sub, 'OUT', timestamp);

    const record = await attendanceRepo.getAttendanceDay(env, session.sub, date);
    if (!record) {
      return jsonError('Cannot check out without check in', 400, corsHeaders);
    }

    const shift = record.shift_id ? await attendanceRepo.getShiftById(env, record.shift_id) : null;
    const firstIn = new Date(record.first_in as string);
    const totalWork = shift ? calculateWorkMinutes(firstIn, now, shift) : 0;
    const earlyMinutes = shift ? calculateEarlyMinutes(now, shift) : 0;

    await attendanceRepo.updateCheckOut(env, record.id, timestamp, totalWork, earlyMinutes);

    return jsonResponse({ success: true, timestamp, totalWork }, 200, corsHeaders);
  });
}
