import type { Env } from '../env';
import type { BatchApproveResult, CreateRequestBody, RequestItem } from '@time-sheet/shared';
import * as requestsRepo from '../db/requests.repo';
import * as ledgerRepo from '../db/ledger.repo';
import * as usersRepo from '../db/users.repo';
import * as auditRepo from '../db/audit.repo';
import { allocateDebit, availableOn, countLeaveDays } from '../domain/leave';
import {
  acknowledgeNoteProblem,
  canAcknowledge,
  canBatchApprove,
  canDecide,
  decisionNoteProblem,
  isLateReport,
  nextStatus,
  validateRequestInput,
  type ManagerAck,
  type RequestKind,
} from '../domain/requests';
import { ApiError } from '../lib/errors';
import type { ClientMeta } from '../lib/request-meta';
import { nowIso, workDateOf } from '../lib/time';
import { leaveBuckets } from './balance';
import { workCalendar } from './calendar';

export interface Actor {
  id: number;
  role: string;
}

const publicView = (r: requestsRepo.RequestRow): RequestItem => ({
  id: r.id, user_id: r.user_id, kind: r.kind, leave_type: r.leave_type, start_date: r.start_date, end_date: r.end_date,
  half_day: r.half_day, days: r.days, minutes: r.minutes, reason: r.reason, status: r.status, needs_hr: r.needs_hr,
  manager_ack: r.manager_ack, manager_ack_by: r.manager_ack_by, manager_ack_at: r.manager_ack_at, manager_ack_note: r.manager_ack_note,
  decided_by: r.decided_by, decided_at: r.decided_at, decision_note: r.decision_note, created_at: r.created_at,
});

const auditMeta = (meta: ClientMeta) => ({ channel: meta.channel, ip: meta.ip, requestId: meta.requestId });

export async function createRequest(env: Env, actor: Actor, body: CreateRequestBody, meta: ClientMeta, now: string = nowIso()): Promise<RequestItem> {
  const today = workDateOf(now);
  const endDate = body.kind === 'leave' ? body.end_date ?? body.start_date : body.start_date;
  const input = { ...body, end_date: endDate };
  const problem = validateRequestInput(input, today);
  if (problem) throw new ApiError(400, 'validation_error', problem);

  const calendar = await workCalendar(env);
  const isWorkingDay = (date: string) => calendar.weight(date) > 0;
  let days: number | null = null;
  if (body.kind === 'leave') {
    days = countLeaveDays({ start: body.start_date, end: endDate, halfDay: body.half_day ?? null }, calendar.weight);
    if (days <= 0) throw new ApiError(400, 'no_working_days', 'The selected dates contain no working day');
    if (body.leave_type === 'annual') {
      const buckets = await leaveBuckets(env, actor.id, Number(body.start_date.slice(0, 4)));
      const pending = await requestsRepo.pendingAnnualDays(env, actor.id);
      const available = availableOn(buckets, body.start_date) - pending;
      if (days > available) {
        throw new ApiError(409, 'insufficient_balance', `Not enough annual leave: ${available} day(s) available, ${days} requested`);
      }
    }
  }

  const kind = body.kind as RequestKind;
  const id = await requestsRepo.insert(env, {
    userId: actor.id,
    kind,
    leaveType: body.kind === 'leave' ? body.leave_type ?? null : null,
    startDate: body.start_date,
    endDate,
    halfDay: body.kind === 'leave' ? body.half_day ?? null : null,
    days,
    minutes: body.kind === 'leave' ? null : body.minutes ?? null,
    reason: body.reason || null,
    needsHr: isLateReport(kind, body.start_date, today, isWorkingDay),
    ip: meta.ip,
    deviceInfo: meta.deviceInfo,
    channel: meta.channel,
    at: now,
  });
  const row = (await requestsRepo.findById(env, id))!;
  await auditRepo.write(env, { actorId: actor.id, action: 'request_created', entity: 'request', entityId: id, after: publicView(row), at: now, ...auditMeta(meta) });
  return publicView(row);
}

async function loadForDecision(env: Env, id: number): Promise<{ req: requestsRepo.RequestRow; requester: usersRepo.UserRow }> {
  const req = await requestsRepo.findById(env, id);
  if (!req) throw new ApiError(404, 'not_found', 'Request not found');
  const requester = await usersRepo.findById(env, req.user_id);
  if (!requester) throw new ApiError(404, 'not_found', 'Requester not found');
  return { req, requester };
}

/** Approve or reject. Approval and its ledger entries commit in one batch. */
export async function decide(
  env: Env,
  actor: Actor,
  id: number,
  action: 'approve' | 'reject',
  note: string | null,
  meta: ClientMeta,
  now: string = nowIso()
): Promise<RequestItem> {
  const { req } = await loadForDecision(env, id);
  if (!canDecide(actor, req)) throw new ApiError(403, 'forbidden', 'Only a Director can decide this request');
  const problem = decisionNoteProblem(action, note);
  if (problem) throw new ApiError(400, 'validation_error', problem);
  const to = nextStatus(req.status, action, 'director');
  if (!to) throw new ApiError(409, 'invalid_state', `Request is already ${req.status}`);

  const statements: D1PreparedStatement[] = [requestsRepo.decideStatement(env, id, 'pending', to, actor.id, now, note)];
  const guard = { status: 'approved', stampColumn: 'decided_at' as const, stamp: now };

  if (to === 'approved' && req.kind === 'leave' && req.leave_type === 'annual' && req.days) {
    const buckets = await leaveBuckets(env, req.user_id, Number(req.start_date.slice(0, 4)));
    const debits = allocateDebit(buckets, req.days, req.start_date);
    if (!debits) throw new ApiError(409, 'insufficient_balance', 'The requester no longer has enough annual leave for this request');
    for (const d of debits) {
      statements.push(ledgerRepo.insertIfRequestStatement(env, {
        userId: req.user_id, account: 'annual_leave', bucket: d.bucket, amount: d.amount, kind: 'request', requestId: id, createdBy: actor.id, at: now,
      }, guard));
    }
  }
  if (to === 'approved' && req.kind === 'makeup' && req.minutes) {
    statements.push(ledgerRepo.insertIfRequestStatement(env, {
      userId: req.user_id, account: 'makeup_minutes', bucket: req.start_date.slice(0, 7), amount: req.minutes, kind: 'request', requestId: id, createdBy: actor.id, at: now,
    }, guard));
  }
  statements.push(auditRepo.insertStatement(env, {
    actorId: actor.id, action: to === 'approved' ? 'request_approved' : 'request_rejected', entity: 'request', entityId: id,
    before: { status: req.status }, after: { status: to, note }, at: now, ...auditMeta(meta),
  }));

  const results = await env.DB.batch(statements);
  if (!results[0].meta.changes) throw new ApiError(409, 'invalid_state', 'Request was changed by someone else');
  return publicView((await requestsRepo.findById(env, id))!);
}

/**
 * The direct manager acknowledges a pending request, or records that they
 * disagree (with a reason). It does not change the status: a Director decides.
 */
export async function acknowledge(
  env: Env,
  actor: Actor,
  id: number,
  ack: ManagerAck,
  note: string | null,
  meta: ClientMeta,
  now: string = nowIso()
): Promise<RequestItem> {
  const { req, requester } = await loadForDecision(env, id);
  if (requester.manager_id !== actor.id || req.user_id === actor.id) throw new ApiError(403, 'forbidden', 'Only the direct manager can acknowledge this request');
  if (!canAcknowledge(actor, req, requester)) throw new ApiError(409, 'invalid_state', req.status === 'pending' ? 'Already acknowledged' : `Request is already ${req.status}`);
  const problem = acknowledgeNoteProblem(ack, note);
  if (problem) throw new ApiError(400, 'validation_error', problem);
  const results = await env.DB.batch([
    requestsRepo.acknowledgeStatement(env, id, ack, actor.id, now, note),
    auditRepo.insertStatement(env, {
      actorId: actor.id, action: ack === 'acknowledged' ? 'request_acknowledged' : 'request_disagreed', entity: 'request', entityId: id,
      before: { manager_ack: null }, after: { manager_ack: ack, note }, at: now, ...auditMeta(meta),
    }),
  ]);
  if (!results[0].meta.changes) throw new ApiError(409, 'invalid_state', 'Request was changed by someone else');
  return publicView((await requestsRepo.findById(env, id))!);
}

/**
 * The requester cancels their own pending request. A Director cancels an approved one;
 * every ledger entry the approval made is reversed in the same batch.
 */
export async function cancel(env: Env, actor: Actor, id: number, note: string | null, meta: ClientMeta, now: string = nowIso()): Promise<RequestItem> {
  const { req } = await loadForDecision(env, id);
  // Your own request: only while pending (a Director cannot revoke their own approved one).
  const as = req.user_id === actor.id ? 'requester' : actor.role === 'director' ? 'director' : null;
  if (!as) throw new ApiError(403, 'forbidden', 'You cannot cancel this request');
  const to = nextStatus(req.status, 'cancel', as);
  if (!to) throw new ApiError(409, 'invalid_state', `Request is ${req.status}`);

  const statements: D1PreparedStatement[] = [requestsRepo.cancelStatement(env, id, req.status, actor.id, now, note)];
  if (req.status === 'approved') {
    const entries = await ledgerRepo.listForRequest(env, id);
    for (const e of entries) {
      statements.push(ledgerRepo.insertIfRequestStatement(env, {
        userId: e.user_id, account: e.account, bucket: e.bucket, amount: -e.amount, kind: 'reversal', requestId: id,
        note: `Reverses entry ${e.id}`, createdBy: actor.id, at: now,
      }, { status: 'cancelled', stampColumn: 'cancelled_at', stamp: now }));
    }
  }
  statements.push(auditRepo.insertStatement(env, {
    actorId: actor.id, action: 'request_cancelled', entity: 'request', entityId: id,
    before: { status: req.status }, after: { status: 'cancelled', note }, at: now, ...auditMeta(meta),
  }));
  const results = await env.DB.batch(statements);
  if (!results[0].meta.changes) throw new ApiError(409, 'invalid_state', 'Request was changed by someone else');
  return publicView((await requestsRepo.findById(env, id))!);
}

export async function batchApprove(env: Env, actor: Actor, ids: number[], meta: ClientMeta, now: string = nowIso()): Promise<BatchApproveResult> {
  const result: BatchApproveResult = { approved: [], skipped: [] };
  for (const id of [...new Set(ids)]) {
    const req = await requestsRepo.findById(env, id);
    if (!req) { result.skipped.push({ id, reason: 'not_found' }); continue; }
    if (!canBatchApprove(req)) { result.skipped.push({ id, reason: 'not_batchable' }); continue; }
    try {
      await decide(env, actor, id, 'approve', null, meta, now);
      result.approved.push(id);
    } catch (err) {
      result.skipped.push({ id, reason: err instanceof ApiError ? err.code : 'error' });
    }
  }
  return result;
}
