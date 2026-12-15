import { Hono } from 'hono';
import type { Context } from 'hono';
import { cutoffSchema, shiftSettingsSchema, workScheduleSchema, signInSwitchSchema } from '@time-sheet/shared';
import type { AppSettingsView, ShiftSettings, WorkScheduleView } from '@time-sheet/shared';
import type { AppEnv } from '../types';
import type { Env } from '../env';
import { requireAuth, requireRole, requireTotpReauth } from '../middleware/auth';
import { ApiError, parseJsonBody } from '../lib/errors';
import { clientMeta } from '../lib/request-meta';
import { addDays, nowIso, parseWorkDays, workDateOf } from '../lib/time';
import * as auditRepo from '../db/audit.repo';
import * as attendanceRepo from '../db/attendance.repo';
import * as settingsRepo from '../db/settings.repo';
import { zaloConfig } from '../lib/zalo';
import { telegramConfig } from '../lib/telegram';

// Company settings: attendance cutoff day, work week, work hours, Zalo and Telegram sign-in. Admin,
// HR and Directors read them; only admin changes them, each change confirmed
// with the authenticator app (requireTotpReauth) and written to the audit log.
export const settingsRoutes = new Hono<AppEnv>();
settingsRoutes.use('*', requireAuth);

const audit = (c: Context<AppEnv>, action: string, entityId: string, before?: unknown, after?: unknown) => {
  const meta = clientMeta(c);
  return auditRepo.insertStatement(c.env, {
    actorId: c.get('session').sub, action, entity: 'settings', entityId, before, after, channel: meta.channel, ip: meta.ip, requestId: meta.requestId,
  });
};

function scheduleView(s: settingsRepo.ScheduleRecord): WorkScheduleView {
  return { id: s.id, effective_from: s.effectiveFrom, days: s.days, half_day_end: s.halfDayEnd, alt_anchor: s.altAnchor, created_at: s.createdAt };
}

function shiftView(row: attendanceRepo.ShiftRow | null): ShiftSettings | null {
  if (!row) return null;
  return {
    start_time: row.start_time, end_time: row.end_time, break_start: row.break_start,
    break_minutes: row.break_duration_minutes, grace_minutes: row.grace_period_minutes,
  };
}

/** Days already closed keep the work week they were closed under. */
async function earliestScheduleDate(env: Env): Promise<string> {
  const last = await settingsRepo.getSetting(env, 'last_day_closed');
  return last ? addDays(last, 1) : workDateOf(nowIso());
}

async function view(env: Env): Promise<AppSettingsView> {
  const [cutoff, schedules, shift, earliest, zaloOn, telegramOn] = await Promise.all([
    settingsRepo.getCutoff(env),
    settingsRepo.listSchedules(env),
    attendanceRepo.getActiveShift(env),
    earliestScheduleDate(env),
    settingsRepo.getZaloSignIn(env),
    settingsRepo.getTelegramSignIn(env),
  ]);
  return {
    cutoff_day: cutoff,
    schedules: schedules.map(scheduleView),
    fallback_work_days: shift ? parseWorkDays(shift.work_days) : [1, 2, 3, 4, 5],
    shift: shiftView(shift),
    earliest_schedule_date: earliest,
    zalo_sign_in: { enabled: zaloOn, configured: zaloConfig(env) !== null },
    telegram_sign_in: { enabled: telegramOn, configured: telegramConfig(env) !== null },
  };
}

settingsRoutes.get('/settings', requireRole('admin', 'hr', 'director'), async (c) => c.json(await view(c.env)));

settingsRoutes.put('/settings/cutoff', requireRole('admin'), requireTotpReauth, async (c) => {
  const body = await parseJsonBody(c, cutoffSchema);
  const before = await settingsRepo.getCutoff(c.env);
  const value = String(body.cutoff_day);
  await c.env.DB.batch([
    settingsRepo.setSettingStatement(c.env, settingsRepo.CUTOFF_KEY, value, c.get('session').sub, nowIso()),
    audit(c, 'cutoff_changed', settingsRepo.CUTOFF_KEY, { cutoff_day: before }, { cutoff_day: body.cutoff_day }),
  ]);
  return c.json(await view(c.env));
});

// A new version of the work week from a date on; earlier versions stay so
// past periods are still counted under the week they were worked.
settingsRoutes.post('/settings/work-schedules', requireRole('admin'), requireTotpReauth, async (c) => {
  const body = await parseJsonBody(c, workScheduleSchema);
  const earliest = await earliestScheduleDate(c.env);
  if (body.effective_from < earliest) {
    throw new ApiError(400, 'validation_error', `effective_from: days up to ${addDays(earliest, -1)} are already closed; pick ${earliest} or later`);
  }
  const schedule = {
    effectiveFrom: body.effective_from,
    days: body.days,
    halfDayEnd: body.half_day_end,
    altAnchor: body.days.includes('alt') ? body.alt_anchor ?? null : null,
  };
  const existing = (await settingsRepo.listSchedules(c.env)).find((s) => s.effectiveFrom === body.effective_from);
  await c.env.DB.batch([
    settingsRepo.upsertScheduleStatement(c.env, schedule, c.get('session').sub, nowIso()),
    audit(c, 'work_schedule_set', body.effective_from, existing ? scheduleView(existing) : undefined, body),
  ]);
  return c.json(await view(c.env), 201);
});

// Work hours apply to check-ins from now on; days already recorded keep their minutes.
settingsRoutes.put('/settings/shift', requireRole('admin'), requireTotpReauth, async (c) => {
  const body = await parseJsonBody(c, shiftSettingsSchema);
  const shift = await attendanceRepo.getActiveShift(c.env);
  if (!shift) throw new ApiError(404, 'not_found', 'No active shift');
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE shifts SET start_time = ?, end_time = ?, break_start = ?, break_duration_minutes = ?, grace_period_minutes = ? WHERE id = ?`
    ).bind(body.start_time, body.end_time, body.break_start, body.break_minutes, body.grace_minutes, shift.id),
    audit(c, 'shift_changed', String(shift.id), shiftView(shift), body),
  ]);
  return c.json(await view(c.env));
});

// Zalo sign-in on or off for this company. Off hides the button and refuses new
// sign-ins and links; linked accounts stay recorded so turning it back on needs no relinking.
settingsRoutes.put('/settings/zalo', requireRole('admin'), requireTotpReauth, async (c) => {
  const body = await parseJsonBody(c, signInSwitchSchema);
  const before = await settingsRepo.getZaloSignIn(c.env);
  await c.env.DB.batch([
    settingsRepo.setSettingStatement(c.env, settingsRepo.ZALO_SIGN_IN_KEY, body.enabled ? 'on' : 'off', c.get('session').sub, nowIso()),
    audit(c, 'zalo_sign_in_changed', settingsRepo.ZALO_SIGN_IN_KEY, { enabled: before }, { enabled: body.enabled }),
  ]);
  return c.json(await view(c.env));
});

settingsRoutes.put('/settings/telegram', requireRole('admin'), requireTotpReauth, async (c) => {
  const body = await parseJsonBody(c, signInSwitchSchema);
  const before = await settingsRepo.getTelegramSignIn(c.env);
  await c.env.DB.batch([
    settingsRepo.setSettingStatement(c.env, settingsRepo.TELEGRAM_SIGN_IN_KEY, body.enabled ? 'on' : 'off', c.get('session').sub, nowIso()),
    audit(c, 'telegram_sign_in_changed', settingsRepo.TELEGRAM_SIGN_IN_KEY, { enabled: before }, { enabled: body.enabled }),
  ]);
  return c.json(await view(c.env));
});
