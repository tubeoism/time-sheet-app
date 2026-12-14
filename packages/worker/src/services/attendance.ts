import type { Env } from '../env';
import * as attendanceRepo from '../db/attendance.repo';
import * as auditRepo from '../db/audit.repo';
import { computeDayStatus, earlyMinutes, lateMinutes, workMinutes } from '../domain/attendance';
import { ApiError } from '../lib/errors';
import { nowIso, workDateOf } from '../lib/time';
import { workCalendar } from './calendar';

export interface RequestMeta {
  ip: string | null;
  deviceInfo: string | null;
  channel: string;
  requestId: string;
}

export interface CheckInResult {
  timestamp: string;
  workDate: string;
}

export interface CheckOutResult extends CheckInResult {
  totalWork: number;
}

/** `now` is injected so rules stay deterministic; routes pass nowIso(). */
export async function checkIn(env: Env, userId: number, meta: RequestMeta, now: string = nowIso()): Promise<CheckInResult> {
  const workDate = workDateOf(now);
  const existing = await attendanceRepo.getAttendanceDay(env, userId, workDate);
  if (existing?.is_locked) throw new ApiError(409, 'day_locked', 'This day is locked');

  const shiftRow = await attendanceRepo.getActiveShift(env);
  const rules = shiftRow ? attendanceRepo.toShiftRules(shiftRow) : null;
  const late = rules ? lateMinutes(now, rules) : 0;

  const statements = [
    attendanceRepo.insertRawLogStatement(env, { userId, type: 'IN', timestamp: now, workDate, ip: meta.ip, deviceInfo: meta.deviceInfo, channel: meta.channel }),
  ];
  if (!existing) {
    statements.push(
      attendanceRepo.insertCheckInStatement(env, userId, workDate, shiftRow?.id ?? null, now, late, late > 0 ? 'late' : 'present')
    );
  }
  statements.push(
    auditRepo.insertStatement(env, {
      actorId: userId, action: 'check_in', entity: 'attendance_day', entityId: `${userId}:${workDate}`,
      after: { timestamp: now, first_in_kept: Boolean(existing) }, channel: meta.channel, ip: meta.ip, requestId: meta.requestId, at: now,
    })
  );
  await env.DB.batch(statements);
  return { timestamp: now, workDate };
}

export async function checkOut(env: Env, userId: number, meta: RequestMeta, now: string = nowIso()): Promise<CheckOutResult> {
  const workDate = workDateOf(now);
  const record = await attendanceRepo.getAttendanceDay(env, userId, workDate);
  // Validate BEFORE writing anything so a rejected check-out leaves no trace.
  if (!record || !record.first_in) throw new ApiError(400, 'no_check_in', 'Cannot check out without check in');
  if (record.is_locked) throw new ApiError(409, 'day_locked', 'This day is locked');

  const shiftRow = record.shift_id ? await attendanceRepo.getShiftById(env, record.shift_id) : null;
  const baseRules = shiftRow ? attendanceRepo.toShiftRules(shiftRow) : null;
  // A morning-only day (e.g. a half Saturday) ends earlier than the shift.
  const halfDayEnd = baseRules ? (await workCalendar(env)).endTimeOverride(workDate) : null;
  const rules = baseRules && halfDayEnd ? { ...baseRules, endTime: halfDayEnd } : baseRules;
  const totalWork = rules ? workMinutes(record.first_in, now, rules) : 0;
  const early = rules ? earlyMinutes(now, rules) : 0;
  const status = computeDayStatus({
    hasCheckIn: true, hasCheckOut: true, lateMinutes: record.late_minutes, isWorkday: true, dayClosed: false,
  }) ?? 'present';

  await env.DB.batch([
    attendanceRepo.insertRawLogStatement(env, { userId, type: 'OUT', timestamp: now, workDate, ip: meta.ip, deviceInfo: meta.deviceInfo, channel: meta.channel }),
    attendanceRepo.updateCheckOutStatement(env, record.id, now, totalWork, early, status),
    auditRepo.insertStatement(env, {
      actorId: userId, action: 'check_out', entity: 'attendance_day', entityId: `${userId}:${workDate}`,
      before: { last_out: record.last_out }, after: { last_out: now, total_work_minutes: totalWork, early_minutes: early },
      channel: meta.channel, ip: meta.ip, requestId: meta.requestId, at: now,
    }),
  ]);
  return { timestamp: now, workDate, totalWork };
}
