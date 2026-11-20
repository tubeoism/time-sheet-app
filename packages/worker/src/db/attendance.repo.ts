import type { Env } from '../env';
import type { ShiftRules } from '../domain/attendance';
import { parseWorkDays } from '../lib/time';

export interface ShiftRow {
  id: number;
  name: string;
  start_time: string;
  end_time: string;
  break_duration_minutes: number;
  grace_period_minutes: number;
  is_active: number;
  work_days: string;
  break_start: string;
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
  is_locked: number;
  finalized_at: string | null;
}

export function toShiftRules(row: ShiftRow): ShiftRules {
  return {
    startTime: row.start_time,
    endTime: row.end_time,
    breakStart: row.break_start,
    breakMinutes: row.break_duration_minutes,
    graceMinutes: row.grace_period_minutes,
    workDays: parseWorkDays(row.work_days),
  };
}

export async function getActiveShift(env: Env): Promise<ShiftRow | null> {
  const row = await env.DB.prepare('SELECT * FROM shifts WHERE is_active = 1 ORDER BY id LIMIT 1').first<ShiftRow>();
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

export async function listAttendanceDays(env: Env, userId: number, from: string, to: string): Promise<AttendanceDayRow[]> {
  const { results } = await env.DB.prepare(
    'SELECT * FROM attendance_days WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date DESC'
  )
    .bind(userId, from, to)
    .all<AttendanceDayRow>();
  return results;
}

export interface RawLogInput {
  userId: number;
  type: 'IN' | 'OUT';
  timestamp: string;
  workDate: string;
  ip: string | null;
  deviceInfo: string | null;
  channel: string;
}

export function insertRawLogStatement(env: Env, l: RawLogInput): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO attendance_raw_logs (user_id, type, timestamp, work_date, source_ip, device_info, channel)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(l.userId, l.type, l.timestamp, l.workDate, l.ip, l.deviceInfo, l.channel);
}

/** first_in is immutable: a conflicting insert (second check-in, or a concurrent one) is a no-op. */
export function insertCheckInStatement(
  env: Env,
  userId: number,
  date: string,
  shiftId: number | null,
  timestamp: string,
  lateMinutes: number,
  status: string
): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO attendance_days (user_id, date, shift_id, first_in, late_minutes, status)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, date) DO NOTHING`
  ).bind(userId, date, shiftId, timestamp, lateMinutes, status);
}

export function updateCheckOutStatement(
  env: Env,
  recordId: number,
  timestamp: string,
  totalWorkMinutes: number,
  earlyMinutes: number,
  status: string
): D1PreparedStatement {
  return env.DB.prepare(
    `UPDATE attendance_days
     SET last_out = ?, total_work_minutes = ?, early_minutes = ?, status = ?, last_updated_at = ?
     WHERE id = ? AND is_locked = 0`
  ).bind(timestamp, totalWorkMinutes, earlyMinutes, status, timestamp, recordId);
}
