import type { Env } from '../env';
import type { RequestItem } from '@time-sheet/shared';
import * as requestsRepo from '../db/requests.repo';
import * as usersRepo from '../db/users.repo';
import * as auditRepo from '../db/audit.repo';
import { isOverdue } from '../domain/requests';
import { sendEmail } from '../lib/email';
import { workDateOf } from '../lib/time';
import { workingDayChecker } from '../services/calendar';

export interface ReminderResult {
  date: string;
  skipped?: 'not_working_day';
  digests: number;
  /** Requests waiting 2+ working days, marked in the Directors' digest. */
  overdue: number;
  failed: number;
}

type Pending = RequestItem & { manager_id: number | null; requester_name: string };

// Emails are in Vietnamese (P1.2).
const KIND_LABEL: Record<string, string> = {
  leave: 'Nghỉ phép',
  late_arrival: 'Đi muộn',
  early_leave: 'Về sớm',
  makeup: 'Làm bù',
};

const ACK_LABEL: Record<string, string> = { acknowledged: 'quản lý đã xác nhận', disagreed: 'quản lý không đồng ý' };

const vnDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

function line(r: Pending, opts: { overdue?: boolean; ack?: boolean } = {}): string {
  const what = KIND_LABEL[r.kind] ?? r.kind;
  const when = r.end_date && r.end_date !== r.start_date ? `${vnDate(r.start_date)} đến ${vnDate(r.end_date)}` : vnDate(r.start_date);
  const size = r.days ? `${r.days} ngày` : r.minutes ? `${r.minutes} phút` : '';
  const notes = [
    opts.ack && r.manager_ack ? ACK_LABEL[r.manager_ack] : null,
    opts.overdue ? 'đã chờ từ 2 ngày làm việc' : null,
  ].filter(Boolean);
  return `- ${r.requester_name}: ${what}, ${when}${size ? `, ${size}` : ''} (gửi ngày ${vnDate(r.created_at.slice(0, 10))})${notes.length ? ` [${notes.join('; ')}]` : ''}`;
}

/**
 * 08:30 local on working days, one email per person per day:
 * - each direct manager: their reports' requests they have not acknowledged;
 * - each Director: every pending request except their own, with the manager's
 *   acknowledgement and requests waiting 2+ working days marked.
 * Never approves anything.
 */
export async function sendApprovalReminders(env: Env, scheduledTime: number): Promise<ReminderResult> {
  const now = new Date(scheduledTime).toISOString();
  const today = workDateOf(now);
  const isWorkingDay = await workingDayChecker(env);
  if (!isWorkingDay(today)) return { date: today, skipped: 'not_working_day', digests: 0, overdue: 0, failed: 0 };

  const pending = await requestsRepo.listPending(env);
  const users = new Map((await usersRepo.listAll(env)).map((u) => [u.id, u]));
  const directors = [...users.values()].filter((u) => u.role === 'director' && u.status === 'active').map((u) => u.id);
  const active = (id: number | null | undefined): id is number => id !== null && id !== undefined && users.get(id)?.status === 'active';

  const toAck = new Map<number, Pending[]>();
  const toDecide = new Map<number, Pending[]>();
  const add = (m: Map<number, Pending[]>, id: number, r: Pending) => m.set(id, [...(m.get(id) ?? []), r]);
  const overdueIds = new Set<number>();

  for (const r of pending) {
    if (isOverdue(workDateOf(r.created_at), today, isWorkingDay)) overdueIds.add(r.id);
    if (!r.manager_ack && active(r.manager_id) && r.manager_id !== r.user_id) add(toAck, r.manager_id, r);
    for (const d of directors) if (d !== r.user_id) add(toDecide, d, r);
  }

  const appUrl = env.APP_URL ?? '';
  let digests = 0;
  let failed = 0;

  const deliver = async (userId: number) => {
    const user = users.get(userId);
    if (!user || user.status !== 'active') return;
    const ack = toAck.get(userId) ?? [];
    const decide = toDecide.get(userId) ?? [];
    if (!ack.length && !decide.length) return;
    // Claim first, so a retried cron run does not send twice.
    const claim = await env.DB.prepare(
      "INSERT OR IGNORE INTO notifications (user_id, kind, ref, status, created_at) VALUES (?, 'approval_digest', ?, 'sending', ?)"
    ).bind(userId, today, now).run();
    if (!claim.meta.changes) return;

    const parts: string[] = [];
    if (decide.length) {
      parts.push(`Các đơn đang chờ anh/chị duyệt:\n\n${decide.map((r) => line(r, { overdue: overdueIds.has(r.id), ack: true })).join('\n')}`);
    }
    if (ack.length) {
      parts.push(`Các đơn của nhóm đang chờ anh/chị xác nhận (Giám đốc duyệt cuối):\n\n${ack.map((r) => line(r)).join('\n')}`);
    }
    const count = new Set([...decide, ...ack].map((r) => r.id)).size;
    const res = await sendEmail(env, {
      to: user.email,
      toName: user.full_name,
      subject: decide.length ? `${count} đơn chờ anh/chị duyệt` : `${count} đơn của nhóm chờ xác nhận`,
      text: `${parts.join('\n\n')}\n\n${appUrl ? `Mở trang duyệt: ${appUrl}/approvals\n` : ''}`,
    });
    await env.DB.prepare("UPDATE notifications SET status = ?, detail = ? WHERE user_id = ? AND kind = 'approval_digest' AND ref = ?")
      .bind(res.ok ? 'sent' : 'failed', res.ok ? `${count} item(s)` : res.reason, userId, today)
      .run();
    if (res.ok) digests++;
    else failed++;
  };

  for (const id of new Set([...toDecide.keys(), ...toAck.keys()])) await deliver(id);

  await auditRepo.write(env, {
    actorId: null, action: 'approval_reminders', entity: 'notification', entityId: today,
    after: { pending: pending.length, digests, overdue: overdueIds.size, failed }, channel: 'system', at: now,
  });
  return { date: today, digests, overdue: overdueIds.size, failed };
}
