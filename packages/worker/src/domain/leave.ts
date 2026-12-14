// Pure leave-balance rules: no DB, no clock. Dates are local calendar dates
// (YYYY-MM-DD) already bucketed by lib/time.ts.
import { addDays } from '../lib/time';

export interface LeavePolicy {
  effective_from: string;
  annual_days: number;
  seniority_step_years: number;
  seniority_bonus_days: number;
  carry_over_months: number;
}

export interface LedgerEntryLike {
  bucket: string;
  amount: number;
  kind: string;
}

export interface LeaveBucket {
  year: number;
  balance: number;
  /** Last local date on which days from this year can be used. */
  expires: string;
}

export type HalfDay = 'am' | 'pm' | null;

const yearOf = (date: string): number => Number(date.slice(0, 4));
const round2 = (n: number): number => Math.round(n * 100) / 100;
export const floorToHalf = (n: number): number => Math.floor(n * 2 + 1e-9) / 2;

/** Latest version whose effective_from is on or before 1 January of `year`. */
export function policyForYear(policies: LeavePolicy[], year: number): LeavePolicy | null {
  const jan1 = `${year}-01-01`;
  let best: LeavePolicy | null = null;
  for (const p of policies) {
    if (p.effective_from <= jan1 && (!best || p.effective_from > best.effective_from)) best = p;
  }
  return best;
}

/** Whole years between hireDate and onDate (an anniversary counts on its day). */
export function fullYearsOfService(hireDate: string, onDate: string): number {
  if (onDate < hireDate) return 0;
  let years = yearOf(onDate) - yearOf(hireDate);
  if (onDate.slice(5) < hireDate.slice(5)) years -= 1;
  return Math.max(0, years);
}

/**
 * Days granted for `year`: base + bonus for every full seniority step completed
 * before the year starts. The hire year is prorated by the months from the hire
 * month to December, rounded down to half a day.
 */
export function entitlementForYear(policy: LeavePolicy, hireDate: string | null, year: number): number {
  if (!hireDate) return policy.annual_days;
  const hireYear = yearOf(hireDate);
  if (hireYear > year) return 0;
  const years = fullYearsOfService(hireDate, `${year}-01-01`);
  const step = policy.seniority_step_years > 0 ? Math.floor(years / policy.seniority_step_years) : 0;
  const full = policy.annual_days + step * policy.seniority_bonus_days;
  if (hireYear < year) return full;
  const months = 12 - Number(hireDate.slice(5, 7)) + 1;
  return floorToHalf((full * months) / 12);
}

/** Last day of the month `carryMonths` months after December of `year`. */
export function bucketExpiry(year: number, carryMonths: number): string {
  const monthIndex = 11 + carryMonths; // 0-based from January of `year`
  const y = year + Math.floor(monthIndex / 12);
  const m = (monthIndex % 12) + 1;
  const firstOfNext = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return addDays(firstOfNext, -1);
}

/**
 * Working days a leave covers. A half day is 0.5 and only on a single day.
 * Throws on a reversed range or a multi-day half day.
 */
export function countLeaveDays(
  input: { start: string; end: string; halfDay: HalfDay },
  /** true/false, or the day's weight (1 = full day, 0.5 = morning-only day, 0 = off). */
  dayWeight: (date: string) => boolean | number
): number {
  const weight = (d: string) => Number(dayWeight(d));
  if (input.end < input.start) throw new Error('end before start');
  if (input.halfDay) {
    if (input.start !== input.end) throw new Error('half day must be a single day');
    return weight(input.start) > 0 ? 0.5 : 0;
  }
  let days = 0;
  for (let d = input.start; d <= input.end; d = addDays(d, 1)) {
    days += weight(d);
    if (days > 366) throw new Error('range too long');
  }
  return days;
}

/**
 * Annual-leave balance per grant year, from the year the first policy applies
 * (or the hire year, if later) through `throughYear`. The computed entitlement
 * applies to a year only when HR has not entered an opening balance for that
 * year or a later one: the opening balance stands in for everything before it.
 */
export function buildLeaveBuckets(input: {
  policies: LeavePolicy[];
  hireDate: string | null;
  ledger: LedgerEntryLike[];
  throughYear: number;
}): LeaveBucket[] {
  const { policies, hireDate, ledger, throughYear } = input;
  const policyYears = policies.map((p) => {
    const y = yearOf(p.effective_from);
    return p.effective_from.slice(5) === '01-01' ? y : y + 1;
  });
  const years = new Set<number>();
  for (const e of ledger) years.add(Number(e.bucket));
  if (policyYears.length) {
    let first = Math.min(...policyYears);
    if (hireDate) first = Math.max(first, yearOf(hireDate));
    for (let y = first; y <= throughYear; y++) years.add(y);
  }
  const lastOpening = ledger.filter((e) => e.kind === 'opening').reduce((m, e) => Math.max(m, Number(e.bucket)), -Infinity);

  const fallbackCarry = policyForYear(policies, throughYear)?.carry_over_months ?? 12;
  return [...years]
    .filter((y) => y <= throughYear)
    .sort((a, b) => a - b)
    .map((year) => {
      const policy = policyForYear(policies, year);
      const auto = policy && year > lastOpening ? entitlementForYear(policy, hireDate, year) : 0;
      const entries = ledger.filter((e) => Number(e.bucket) === year).reduce((s, e) => s + e.amount, 0);
      return {
        year,
        balance: round2(auto + entries),
        expires: bucketExpiry(year, policy?.carry_over_months ?? fallbackCarry),
      };
    });
}

/** Days usable on `onDate`: years not after the date and not yet expired. */
export function usableBuckets(buckets: LeaveBucket[], onDate: string): LeaveBucket[] {
  const y = yearOf(onDate);
  return buckets.filter((b) => b.year <= y && b.expires >= onDate).sort((a, b) => a.year - b.year);
}

export function availableOn(buckets: LeaveBucket[], onDate: string): number {
  return round2(usableBuckets(buckets, onDate).reduce((s, b) => s + Math.max(0, b.balance), 0));
}

/** Oldest usable year first; null when the usable balance is short. */
export function allocateDebit(
  buckets: LeaveBucket[],
  amount: number,
  onDate: string
): { bucket: string; amount: number }[] | null {
  let left = amount;
  const out: { bucket: string; amount: number }[] = [];
  for (const b of usableBuckets(buckets, onDate)) {
    if (left <= 0) break;
    const take = Math.min(left, Math.max(0, b.balance));
    if (take > 0) {
      out.push({ bucket: String(b.year), amount: -round2(take) });
      left = round2(left - take);
    }
  }
  return left > 0 ? null : out;
}
