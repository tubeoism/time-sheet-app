import { describe, expect, it } from 'vitest';
import {
  allocateDebit,
  buildLeaveBuckets,
  bucketExpiry,
  countLeaveDays,
  entitlementForYear,
  fullYearsOfService,
  policyForYear,
  type LeavePolicy,
} from '../../src/domain/leave';

const policy: LeavePolicy = {
  effective_from: '2026-01-01',
  annual_days: 12,
  seniority_step_years: 5,
  seniority_bonus_days: 1,
  carry_over_months: 12,
};

// Mon–Fri, with 2026-12-24 as a company holiday.
const holidays = new Set(['2026-12-24']);
const isWorkingDay = (d: string): boolean => {
  const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
  return wd >= 1 && wd <= 5 && !holidays.has(d);
};

describe('leave policy', () => {
  it('picks the latest version in force on 1 January of the year', () => {
    const v2 = { ...policy, effective_from: '2027-06-01', annual_days: 14 };
    const v3 = { ...policy, effective_from: '2028-01-01', annual_days: 15 };
    expect(policyForYear([policy, v2, v3], 2026)?.annual_days).toBe(12);
    expect(policyForYear([policy, v2, v3], 2027)?.annual_days).toBe(12); // v2 starts mid-year: applies from 2028 on
    expect(policyForYear([v3, policy, v2], 2028)?.annual_days).toBe(15);
    expect(policyForYear([policy], 2025)).toBeNull();
  });

  it('counts only full years of service', () => {
    expect(fullYearsOfService('2021-06-01', '2026-05-31')).toBe(4);
    expect(fullYearsOfService('2021-06-01', '2026-06-01')).toBe(5);
    expect(fullYearsOfService('2024-02-29', '2025-02-28')).toBe(0);
    expect(fullYearsOfService('2027-01-01', '2026-01-01')).toBe(0);
  });
});

describe('entitlement', () => {
  it('gives 12 days, plus 1 for every 5 full years completed before the year starts', () => {
    expect(entitlementForYear(policy, '2023-01-01', 2026)).toBe(12); // 3 full years
    expect(entitlementForYear(policy, '2020-01-01', 2026)).toBe(13); // 6 full years
  });

  it('adds the seniority day from the year after the 5th anniversary', () => {
    expect(entitlementForYear(policy, '2021-06-01', 2026)).toBe(12); // 4 full years on 1 Jan 2026
    expect(entitlementForYear(policy, '2021-06-01', 2027)).toBe(13); // 5 full years on 1 Jan 2027
    expect(entitlementForYear(policy, '2016-01-01', 2026)).toBe(14); // 10 full years
  });

  it('prorates the hire year by months, rounded down to half a day', () => {
    expect(entitlementForYear(policy, '2026-07-15', 2026)).toBe(6); // Jul–Dec = 6 months
    expect(entitlementForYear(policy, '2026-12-01', 2026)).toBe(1);
    expect(entitlementForYear(policy, '2026-02-10', 2026)).toBe(11); // 11 months
  });

  it('gives nothing before the hire year, and the full base when no hire date is known', () => {
    expect(entitlementForYear(policy, '2027-03-01', 2026)).toBe(0);
    expect(entitlementForYear(policy, null, 2026)).toBe(12);
  });
});

describe('counting leave days', () => {
  it('counts working days only, skipping weekends and holidays', () => {
    // Mon 21 Dec .. Fri 25 Dec 2026, with Thu 24 a holiday -> 4 days
    expect(countLeaveDays({ start: '2026-12-21', end: '2026-12-25', halfDay: null }, isWorkingDay)).toBe(4);
    // Fri 18 .. Mon 21 -> 2 days
    expect(countLeaveDays({ start: '2026-12-18', end: '2026-12-21', halfDay: null }, isWorkingDay)).toBe(2);
  });

  it('counts a half day as 0.5, only on a single working day', () => {
    expect(countLeaveDays({ start: '2026-12-21', end: '2026-12-21', halfDay: 'am' }, isWorkingDay)).toBe(0.5);
    expect(() => countLeaveDays({ start: '2026-12-21', end: '2026-12-22', halfDay: 'pm' }, isWorkingDay)).toThrow();
  });

  it('returns 0 for a range with no working day and rejects a reversed range', () => {
    expect(countLeaveDays({ start: '2026-12-19', end: '2026-12-20', halfDay: null }, isWorkingDay)).toBe(0);
    expect(() => countLeaveDays({ start: '2026-12-22', end: '2026-12-21', halfDay: null }, isWorkingDay)).toThrow();
  });
});

describe('balance buckets', () => {
  it('a year\'s days stay usable until 31 December of the next year', () => {
    expect(bucketExpiry(2026, 12)).toBe('2027-12-31');
    expect(bucketExpiry(2026, 3)).toBe('2027-03-31');
    expect(bucketExpiry(2026, 0)).toBe('2026-12-31');
  });

  it('builds each year from the policy plus ledger entries', () => {
    const buckets = buildLeaveBuckets({
      policies: [policy],
      hireDate: '2020-01-01',
      ledger: [{ bucket: '2026', amount: -3, kind: 'request' }],
      throughYear: 2027,
    });
    expect(buckets).toEqual([
      { year: 2026, balance: 10, expires: '2027-12-31' }, // 13 - 3
      { year: 2027, balance: 13, expires: '2028-12-31' },
    ]);
  });

  it('an opening balance replaces the computed entitlement for that year and earlier', () => {
    const buckets = buildLeaveBuckets({
      policies: [policy],
      hireDate: '2015-01-01',
      ledger: [
        { bucket: '2026', amount: 7.5, kind: 'opening' },
        { bucket: '2026', amount: -1, kind: 'request' },
      ],
      throughYear: 2027,
    });
    expect(buckets.find((b) => b.year === 2026)?.balance).toBe(6.5);
    expect(buckets.find((b) => b.year === 2027)?.balance).toBe(14); // computed again from 2027
  });
});

describe('allocating a debit', () => {
  const buckets = [
    { year: 2026, balance: 2, expires: '2027-12-31' },
    { year: 2027, balance: 13, expires: '2028-12-31' },
  ];

  it('uses the oldest usable year first and splits across years', () => {
    expect(allocateDebit(buckets, 3.5, '2027-03-02')).toEqual([
      { bucket: '2026', amount: -2 },
      { bucket: '2027', amount: -1.5 },
    ]);
  });

  it('skips expired years and years after the leave date', () => {
    expect(allocateDebit(buckets, 1, '2028-01-05')).toEqual([{ bucket: '2027', amount: -1 }]);
    expect(allocateDebit(buckets, 3, '2026-12-28')).toBeNull(); // 2027 days are not usable in 2026
  });

  it('returns null when the usable balance is short', () => {
    expect(allocateDebit(buckets, 15.5, '2027-03-02')).toBeNull();
  });
});
