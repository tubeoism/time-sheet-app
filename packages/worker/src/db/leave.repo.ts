import type { Env } from '../env';
import type { LeaveType } from '@time-sheet/shared';

export interface LeaveRequestRow {
  id: number;
  user_id: number;
  type: LeaveType;
  start_datetime: string;
  end_datetime: string;
  reason: string | null;
  approver_id: number | null;
  status: string;
  created_at: string;
}

export async function listByUser(env: Env, userId: number): Promise<LeaveRequestRow[]> {
  const { results } = await env.DB.prepare('SELECT * FROM leave_requests WHERE user_id = ? ORDER BY created_at DESC')
    .bind(userId)
    .all<LeaveRequestRow>();
  return results;
}

export async function insert(
  env: Env,
  userId: number,
  type: LeaveType,
  startDatetime: string,
  endDatetime: string,
  reason: string | null
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO leave_requests (user_id, type, start_datetime, end_datetime, reason, status)
     VALUES (?, ?, ?, ?, ?, 'pending')`
  )
    .bind(userId, type, startDatetime, endDatetime, reason)
    .run();
}
