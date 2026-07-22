import type { Env } from '../env';

export interface ShiftRow {
  id: number;
  name: string;
  start_time: string;
  end_time: string;
  break_duration_minutes: number;
  grace_period_minutes: number;
  is_active: number;
}

export interface AttendanceDayRow {
  id: number;
  user_id: number;
  date: string;
  shift_id: number | null;
  first_in: string | null;
  last_out: string | null;
  total_work_minutes: number;
  late_minutes: number;
  early_minutes: number;
  status: string;
}

export async function getActiveShift(env: Env): Promise<ShiftRow | null> {
  const row = await env.DB.prepare('SELECT * FROM shifts WHERE is_active = 1 LIMIT 1').first<ShiftRow>();
  return row ?? null;
}

export async function getShiftById(env: Env, id: number): Promise<ShiftRow | null> {
  const row = await env.DB.prepare('SELECT * FROM shifts WHERE id = ?').bind(id).first<ShiftRow>();
  return row ?? null;
}

export async function getAttendanceDay(env: Env, userId: number, date: string): Promise<AttendanceDayRow | null> {
  const row = await env.DB.prepare('SELECT * FROM attendance_days WHERE user_id = ? AND date = ?')
    .bind(userId, date)
    .first<AttendanceDayRow>();
  return row ?? null;
}

export async function insertCheckIn(
  env: Env,
  userId: number,
  date: string,
  shiftId: number | undefined,
  timestamp: string,
  lateMinutes: number
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO attendance_days (user_id, date, shift_id, first_in, late_minutes, status)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(userId, date, shiftId ?? null, timestamp, lateMinutes, 'present')
    .run();
}

export async function updateCheckOut(
  env: Env,
  recordId: number,
  timestamp: string,
  totalWorkMinutes: number,
  earlyMinutes: number
): Promise<void> {
  await env.DB.prepare(
    `UPDATE attendance_days
     SET last_out = ?, total_work_minutes = ?, early_minutes = ?
     WHERE id = ?`
  )
    .bind(timestamp, totalWorkMinutes, earlyMinutes, recordId)
    .run();
}

export async function insertRawLog(env: Env, userId: number, type: 'IN' | 'OUT', timestamp: string): Promise<void> {
  await env.DB.prepare('INSERT INTO attendance_raw_logs (user_id, type, timestamp) VALUES (?, ?, ?)')
    .bind(userId, type, timestamp)
    .run();
}
