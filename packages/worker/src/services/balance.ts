import type { Env } from '../env';
import type { BalanceSummary } from '@time-sheet/shared';
import * as ledgerRepo from '../db/ledger.repo';
import * as policyRepo from '../db/policy.repo';
import * as requestsRepo from '../db/requests.repo';
import * as usersRepo from '../db/users.repo';
import { availableOn, buildLeaveBuckets, type LeaveBucket } from '../domain/leave';
import { ApiError } from '../lib/errors';
import { nowIso, workDateOf } from '../lib/time';

export async function leaveBuckets(env: Env, userId: number, throughYear: number): Promise<LeaveBucket[]> {
  const [user, policies, ledger] = await Promise.all([
    usersRepo.findById(env, userId),
    policyRepo.listPolicies(env),
    ledgerRepo.listForUser(env, userId, 'annual_leave'),
  ]);
  if (!user) throw new ApiError(404, 'not_found', 'User not found');
  return buildLeaveBuckets({ policies, hireDate: user.hire_date, ledger, throughYear });
}

export async function balanceSummary(env: Env, userId: number, now: string = nowIso()): Promise<BalanceSummary> {
  const today = workDateOf(now);
  const year = Number(today.slice(0, 4));
  const [buckets, pending, makeup] = await Promise.all([
    leaveBuckets(env, userId, year),
    requestsRepo.pendingAnnualDays(env, userId),
    ledgerRepo.listForUser(env, userId, 'makeup_minutes'),
  ]);
  const month = today.slice(0, 7);
  return {
    user_id: userId,
    as_of: today,
    annual: { buckets, available: availableOn(buckets, today), pending },
    makeup_minutes_this_month: makeup.filter((e) => e.bucket === month).reduce((s, e) => s + e.amount, 0),
  };
}

/**
 * Annual leave for everyone at once, for the staff list: approved days usable
 * today, and days held by pending requests. A few queries, whatever the size.
 */
export async function leaveOverview(
  env: Env,
  users: { id: number; hire_date: string | null }[],
  now: string = nowIso()
): Promise<Map<number, { available: number; pending: number }>> {
  const today = workDateOf(now);
  const year = Number(today.slice(0, 4));
  const [policies, ledger, pending] = await Promise.all([
    policyRepo.listPolicies(env),
    ledgerRepo.listAllForAccount(env, 'annual_leave'),
    requestsRepo.pendingAnnualDaysByUser(env),
  ]);
  const byUser = new Map<number, ledgerRepo.LedgerRow[]>();
  for (const e of ledger) byUser.set(e.user_id, [...(byUser.get(e.user_id) ?? []), e]);
  const out = new Map<number, { available: number; pending: number }>();
  for (const u of users) {
    const buckets = buildLeaveBuckets({ policies, hireDate: u.hire_date, ledger: byUser.get(u.id) ?? [], throughYear: year });
    out.set(u.id, { available: availableOn(buckets, today), pending: pending.get(u.id) ?? 0 });
  }
  return out;
}
