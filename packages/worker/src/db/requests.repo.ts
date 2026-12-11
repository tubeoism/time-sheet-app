import type { Env } from '../env';
import type { RequestItem, RequestKind, RequestStatus } from '@time-sheet/shared';

export interface RequestRow extends RequestItem {
  cancelled_by: number | null;
  cancelled_at: string | null;
  ip: string | null;
  device_info: string | null;
  channel: string;
}

export const PUBLIC_COLUMNS =
  'r.id, r.user_id, r.kind, r.leave_type, r.start_date, r.end_date, r.half_day, r.days, r.minutes, r.reason, r.status, r.needs_hr, r.decided_by, r.decided_at, r.decision_note, r.created_at';

export async function findById(env: Env, id: number): Promise<RequestRow | null> {
  const row = await env.DB.prepare('SELECT * FROM requests WHERE id = ?').bind(id).first<RequestRow>();
  return row ?? null;
}

export async function listByUser(env: Env, userId: number, limit = 100): Promise<RequestItem[]> {
  const { results } = await env.DB.prepare(`SELECT ${PUBLIC_COLUMNS} FROM requests r WHERE r.user_id = ? ORDER BY r.id DESC LIMIT ?`)
    .bind(userId, limit)
    .all<RequestItem>();
  return results;
}

/**
 * Pending requests this person may decide (mirrors domain canDecide): reports'
 * requests for a direct manager; for HR, requests flagged for HR and those of
 * people with no manager. Never the person's own.
 */
export async function listInbox(env: Env, actor: { id: number; role: string }): Promise<RequestItem[]> {
  const isHr = actor.role === 'hr' ? 1 : 0;
  const { results } = await env.DB.prepare(
    `SELECT ${PUBLIC_COLUMNS}, u.full_name AS requester_name, u.email AS requester_email
     FROM requests r JOIN users u ON u.id = r.user_id
     WHERE r.status = 'pending' AND r.user_id != ?1
       AND ((r.needs_hr = 0 AND u.manager_id = ?1)
         OR (?2 = 1 AND (r.needs_hr = 1 OR u.manager_id IS NULL)))
     ORDER BY r.id`
  )
    .bind(actor.id, isHr)
    .all<RequestItem>();
  return results;
}

export async function pendingAnnualDays(env: Env, userId: number): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT COALESCE(SUM(days), 0) AS d FROM requests WHERE user_id = ? AND status = 'pending' AND kind = 'leave' AND leave_type = 'annual'"
  )
    .bind(userId)
    .first<{ d: number }>();
  return row?.d ?? 0;
}

export async function listPending(env: Env): Promise<(RequestItem & { manager_id: number | null; requester_name: string })[]> {
  const { results } = await env.DB.prepare(
    `SELECT ${PUBLIC_COLUMNS}, u.manager_id AS manager_id, u.full_name AS requester_name
     FROM requests r JOIN users u ON u.id = r.user_id WHERE r.status = 'pending' ORDER BY r.id`
  ).all<RequestItem & { manager_id: number | null; requester_name: string }>();
  return results;
}

export interface RequestInsert {
  userId: number;
  kind: RequestKind;
  leaveType: string | null;
  startDate: string;
  endDate: string;
  halfDay: string | null;
  days: number | null;
  minutes: number | null;
  reason: string | null;
  needsHr: boolean;
  ip: string | null;
  deviceInfo: string | null;
  channel: string;
  at: string;
}

export async function insert(env: Env, r: RequestInsert): Promise<number> {
  const res = await env.DB.prepare(
    `INSERT INTO requests (user_id, kind, leave_type, start_date, end_date, half_day, days, minutes, reason, status, needs_hr, ip, device_info, channel, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`
  )
    .bind(r.userId, r.kind, r.leaveType, r.startDate, r.endDate, r.halfDay, r.days, r.minutes, r.reason, r.needsHr ? 1 : 0, r.ip, r.deviceInfo, r.channel, r.at)
    .run();
  return Number(res.meta.last_row_id);
}

/** Only moves a request that is still in `from`; check meta.changes. */
export function decideStatement(env: Env, id: number, from: RequestStatus, to: RequestStatus, actorId: number, at: string, note: string | null): D1PreparedStatement {
  return env.DB.prepare('UPDATE requests SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ? AND status = ?')
    .bind(to, actorId, at, note, id, from);
}

export function cancelStatement(env: Env, id: number, from: RequestStatus, actorId: number, at: string, note: string | null): D1PreparedStatement {
  return env.DB.prepare(
    "UPDATE requests SET status = 'cancelled', cancelled_by = ?, cancelled_at = ?, decision_note = COALESCE(?, decision_note) WHERE id = ? AND status = ?"
  ).bind(actorId, at, note, id, from);
}
