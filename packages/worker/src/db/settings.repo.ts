import type { Env } from '../env';
import type { DayKind, WorkSchedule } from '../domain/schedule';
import { parseCutoff, type CutoffDay } from '../domain/schedule';

export const CUTOFF_KEY = 'period_cutoff_day';
/** 'on' turns Zalo sign-in on for this company; anything else (or no row) keeps it off. */
export const ZALO_SIGN_IN_KEY = 'zalo_sign_in';
/** Same for Telegram sign-in. */
export const TELEGRAM_SIGN_IN_KEY = 'telegram_sign_in';

export async function getSetting(env: Env, key: string): Promise<string | null> {
  const row = await env.DB.prepare('SELECT value FROM app_settings WHERE key = ?').bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

export function setSettingStatement(env: Env, key: string, value: string, actorId: number | null, at: string): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).bind(key, value, at, actorId);
}

export async function getZaloSignIn(env: Env): Promise<boolean> {
  return (await getSetting(env, ZALO_SIGN_IN_KEY)) === 'on';
}

export async function getTelegramSignIn(env: Env): Promise<boolean> {
  return (await getSetting(env, TELEGRAM_SIGN_IN_KEY)) === 'on';
}

export async function getCutoff(env: Env): Promise<CutoffDay> {
  return parseCutoff(await getSetting(env, CUTOFF_KEY));
}

interface ScheduleRow {
  id: number;
  effective_from: string;
  days: string;
  half_day_end: string;
  alt_anchor: string | null;
  created_by: number | null;
  created_at: string;
}

export interface ScheduleRecord extends WorkSchedule {
  id: number;
  createdBy: number | null;
  createdAt: string;
}

function toSchedule(r: ScheduleRow): ScheduleRecord {
  let days: DayKind[];
  try {
    days = JSON.parse(r.days) as DayKind[];
  } catch {
    days = ['full', 'full', 'full', 'full', 'full', 'off', 'off'];
  }
  return { id: r.id, effectiveFrom: r.effective_from, days, halfDayEnd: r.half_day_end, altAnchor: r.alt_anchor, createdBy: r.created_by, createdAt: r.created_at };
}

export async function listSchedules(env: Env): Promise<ScheduleRecord[]> {
  const { results } = await env.DB.prepare('SELECT * FROM work_schedules ORDER BY effective_from').all<ScheduleRow>();
  return results.map(toSchedule);
}

/** Insert or replace the version that starts on `effective_from`. */
export function upsertScheduleStatement(env: Env, s: WorkSchedule, actorId: number, at: string): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO work_schedules (effective_from, days, half_day_end, alt_anchor, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(effective_from) DO UPDATE SET days = excluded.days, half_day_end = excluded.half_day_end,
       alt_anchor = excluded.alt_anchor, created_by = excluded.created_by, created_at = excluded.created_at`
  ).bind(s.effectiveFrom, JSON.stringify(s.days), s.halfDayEnd, s.altAnchor, actorId, at);
}
