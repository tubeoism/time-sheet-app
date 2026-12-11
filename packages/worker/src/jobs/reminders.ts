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
  escalations: number;
  failed: number;
}

type Pending = RequestItem & { manager_id: number | null; requester_name: string };

const KIND_LABEL: Record<string, string> = {
  leave: 'Leave',
  late_arrival: 'Late arrival',
  early_leave: 'Early leave',
  makeup: 'Make-up time',
};

function line(r: Pending): string {
  const what = KIND_LABEL[r.kind] ?? r.kind;
  const when = r.end_date && r.end_date !== r.start_date ? `${r.start_date} to ${r.end_date}` : r.start_date;
  const size = r.days ? `${r.days} day(s)` : r.minutes ? `${r.minutes} min` : '';
  return `- ${r.requester_name}: ${what}, ${when}${size ? `, ${size}` : ''} (sent ${r.created_at.slice(0, 10)})`;
}

/**
 * 08:30 local on working days: one digest to each person with requests to
 * decide, and one escalation to the next level up (manager's manager, or HR
 * when there is none) for requests waiting 2+ working days. Never approves
 * anything. Each recipient gets at most one of each per day.
 */
export async function sendApprovalReminders(env: Env, scheduledTime: number): Promise<ReminderResult> {
  const now = new Date(scheduledTime).toISOString();
  const today = workDateOf(now);
  const isWorkingDay = await workingDayChecker(env);
  if (!isWorkingDay(today)) return { date: today, skipped: 'not_working_day', digests: 0, escalations: 0, failed: 0 };

  const pending = await requestsRepo.listPending(env);
  const hr = (await usersRepo.listByRole(env, 'hr')).map((u) => u.id);
  const users = new Map((await usersRepo.listAll(env)).map((u) => [u.id, u]));
  const active = (id: number | null | undefined): id is number => id !== null && id !== undefined && users.get(id)?.status === 'active';

  const digest = new Map<number, Pending[]>();
  const escalate = new Map<number, Pending[]>();
  const add = (m: Map<number, Pending[]>, id: number, r: Pending) => m.set(id, [...(m.get(id) ?? []), r]);

  for (const r of pending) {
    const hrDecides = Boolean(r.needs_hr) || !active(r.manager_id);
    const approvers = hrDecides ? hr.filter((id) => id !== r.user_id) : [r.manager_id as number];
    for (const a of approvers) add(digest, a, r);

    if (!hrDecides && isOverdue(workDateOf(r.created_at), today, isWorkingDay)) {
      const up = users.get(r.manager_id as number)?.manager_id;
      const targets = active(up) && up !== r.user_id ? [up] : hr.filter((id) => id !== r.user_id && id !== r.manager_id);
      for (const t of targets) add(escalate, t, r);
    }
  }

  const appUrl = env.APP_URL ?? '';
  let digests = 0;
  let escalations = 0;
  let failed = 0;

  const deliver = async (userId: number, kind: 'approval_digest' | 'approval_escalation', items: Pending[]) => {
    const user = users.get(userId);
    if (!user || user.status !== 'active') return;
    // Claim first, so a retried cron run does not send twice.
    const claim = await env.DB.prepare(
      "INSERT OR IGNORE INTO notifications (user_id, kind, ref, status, created_at) VALUES (?, ?, ?, 'sending', ?)"
    ).bind(userId, kind, today, now).run();
    if (!claim.meta.changes) return;

    const subject = kind === 'approval_digest'
      ? `${items.length} request(s) waiting for your approval`
      : `${items.length} request(s) waiting more than 2 working days`;
    const intro = kind === 'approval_digest'
      ? 'These requests are waiting for your decision:'
      : 'These requests to people in your line have waited more than 2 working days. You may want to remind their manager:';
    const res = await sendEmail(env, {
      to: user.email,
      toName: user.full_name,
      subject,
      text: `${intro}\n\n${items.map(line).join('\n')}\n\n${appUrl ? `Open: ${appUrl}/approvals\n` : ''}`,
    });
    await env.DB.prepare('UPDATE notifications SET status = ?, detail = ? WHERE user_id = ? AND kind = ? AND ref = ?')
      .bind(res.ok ? 'sent' : 'failed', res.ok ? `${items.length} item(s)` : res.reason, userId, kind, today)
      .run();
    if (res.ok) {
      if (kind === 'approval_digest') digests++;
      else escalations++;
    } else failed++;
  };

  for (const [id, items] of digest) await deliver(id, 'approval_digest', items);
  for (const [id, items] of escalate) await deliver(id, 'approval_escalation', items);

  await auditRepo.write(env, {
    actorId: null, action: 'approval_reminders', entity: 'notification', entityId: today,
    after: { pending: pending.length, digests, escalations, failed }, channel: 'system', at: now,
  });
  return { date: today, digests, escalations, failed };
}
