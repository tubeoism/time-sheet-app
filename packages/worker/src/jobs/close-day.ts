import type { Env } from '../env';
import * as attendanceRepo from '../db/attendance.repo';
import * as auditRepo from '../db/audit.repo';
import { computeDayStatus, isWorkday } from '../domain/attendance';
import { addDays, nowIso, workDateOf } from '../lib/time';

export interface CloseDayResult {
  workDate: string;
  absentCreated: number;
  statusChanged: number;
  skippedLocked: number;
}

/**
 * Finalises one local day: marks check-in-without-check-out as `missing`,
 * re-derives late/present, and (on working days) creates `absent` rows for
 * active users with no record. Idempotent; never touches locked days.
 */
export async function closeDay(env: Env, workDate: string, now: string = nowIso()): Promise<CloseDayResult> {
  const shiftRow = await attendanceRepo.getActiveShift(env);
  const workday = shiftRow ? isWorkday(workDate, attendanceRepo.toShiftRules(shiftRow)) : true;

  const { results: rows } = await env.DB.prepare('SELECT * FROM attendance_days WHERE date = ?')
    .bind(workDate)
    .all<attendanceRepo.AttendanceDayRow>();

  const statements: D1PreparedStatement[] = [];
  let statusChanged = 0;
  let skippedLocked = 0;
  for (const r of rows) {
    if (r.is_locked) { skippedLocked++; continue; }
    const status = computeDayStatus({
      hasCheckIn: Boolean(r.first_in), hasCheckOut: Boolean(r.last_out), lateMinutes: r.late_minutes,
      isWorkday: workday, dayClosed: true,
    });
    if (status && status !== r.status) statusChanged++;
    statements.push(
      env.DB.prepare('UPDATE attendance_days SET status = COALESCE(?, status), finalized_at = COALESCE(finalized_at, ?) WHERE id = ? AND is_locked = 0')
        .bind(status, now, r.id)
    );
  }

  let absentCreated = 0;
  if (workday) {
    const res = await env.DB.prepare(
      `INSERT INTO attendance_days (user_id, date, shift_id, status, finalized_at)
       SELECT u.id, ?1, ?2, 'absent', ?3 FROM users u
       WHERE u.status = 'active'
         AND substr(u.created_at, 1, 10) <= ?1
         AND NOT EXISTS (SELECT 1 FROM attendance_days d WHERE d.user_id = u.id AND d.date = ?1)`
    ).bind(workDate, shiftRow?.id ?? null, now).run();
    absentCreated = res.meta.changes ?? 0;
  }

  statements.push(
    env.DB.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES ('last_day_closed', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(workDate, now),
    auditRepo.insertStatement(env, {
      actorId: null, action: 'close_day', entity: 'attendance_day', entityId: workDate,
      after: { absentCreated, statusChanged, skippedLocked }, channel: 'system', at: now,
    })
  );
  await env.DB.batch(statements);
  return { workDate, absentCreated, statusChanged, skippedLocked };
}

/** Cron entry: runs at 00:30 local, so the day to close is the local day before the trigger time. */
export async function closePreviousDay(env: Env, scheduledTime: number): Promise<CloseDayResult> {
  const triggerLocalDate = workDateOf(new Date(scheduledTime));
  return closeDay(env, addDays(triggerLocalDate, -1), new Date(scheduledTime).toISOString());
}
