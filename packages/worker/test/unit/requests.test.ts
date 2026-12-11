import { describe, expect, it } from 'vitest';
import {
  canBatchApprove,
  canDecide,
  isOverdue,
  needsHrDecision,
  nextStatus,
  validateRequestInput,
  wouldCreateManagerCycle,
  workingDaysAfter,
} from '../../src/domain/requests';

const isWorkingDay = (d: string): boolean => {
  const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
  return wd >= 1 && wd <= 5 && d !== '2026-12-24';
};

describe('who may decide a request', () => {
  const req = { user_id: 10, needs_hr: 0 };

  it('the direct manager decides', () => {
    expect(canDecide({ id: 20, role: 'manager' }, req, { manager_id: 20 })).toBe(true);
  });

  it('nobody else does: not another manager, not admin, not HR while a manager exists', () => {
    expect(canDecide({ id: 21, role: 'manager' }, req, { manager_id: 20 })).toBe(false);
    expect(canDecide({ id: 1, role: 'admin' }, req, { manager_id: 20 })).toBe(false);
    expect(canDecide({ id: 30, role: 'hr' }, req, { manager_id: 20 })).toBe(false);
  });

  it('nobody approves their own request, whatever their role', () => {
    expect(canDecide({ id: 10, role: 'hr' }, { user_id: 10, needs_hr: 1 }, { manager_id: null })).toBe(false);
    expect(canDecide({ id: 10, role: 'manager' }, req, { manager_id: 10 })).toBe(false);
  });

  it('HR decides when the requester has no manager, or the request is past the window', () => {
    expect(canDecide({ id: 30, role: 'hr' }, req, { manager_id: null })).toBe(true);
    expect(canDecide({ id: 30, role: 'hr' }, { user_id: 10, needs_hr: 1 }, { manager_id: 20 })).toBe(true);
    expect(canDecide({ id: 20, role: 'manager' }, { user_id: 10, needs_hr: 1 }, { manager_id: 20 })).toBe(false);
  });
});

describe('request state machine', () => {
  it('pending can be approved or rejected by the approver, or cancelled by the requester', () => {
    expect(nextStatus('pending', 'approve', 'approver')).toBe('approved');
    expect(nextStatus('pending', 'reject', 'approver')).toBe('rejected');
    expect(nextStatus('pending', 'cancel', 'requester')).toBe('cancelled');
  });

  it('the requester cannot approve, and only HR cancels an approved request', () => {
    expect(nextStatus('pending', 'approve', 'requester')).toBeNull();
    expect(nextStatus('approved', 'cancel', 'requester')).toBeNull();
    expect(nextStatus('approved', 'cancel', 'approver')).toBeNull();
    expect(nextStatus('approved', 'cancel', 'hr')).toBe('cancelled');
  });

  it('rejected and cancelled are final', () => {
    for (const s of ['rejected', 'cancelled'] as const) {
      for (const a of ['approve', 'reject', 'cancel'] as const) {
        for (const w of ['requester', 'approver', 'hr'] as const) expect(nextStatus(s, a, w)).toBeNull();
      }
    }
    expect(nextStatus('approved', 'approve', 'approver')).toBeNull();
  });
});

describe('batch approval', () => {
  it('only late or early requests of 60 minutes or less', () => {
    expect(canBatchApprove({ kind: 'late_arrival', minutes: 60 })).toBe(true);
    expect(canBatchApprove({ kind: 'early_leave', minutes: 15 })).toBe(true);
    expect(canBatchApprove({ kind: 'late_arrival', minutes: 61 })).toBe(false);
    expect(canBatchApprove({ kind: 'leave', minutes: null })).toBe(false);
    expect(canBatchApprove({ kind: 'makeup', minutes: 30 })).toBe(false);
  });
});

describe('working-day windows', () => {
  it('counts working days after a date, up to and including the other', () => {
    expect(workingDaysAfter('2026-12-14', '2026-12-17', isWorkingDay)).toBe(3); // Tue, Wed, Thu
    expect(workingDaysAfter('2026-12-18', '2026-12-21', isWorkingDay)).toBe(1); // over a weekend
    expect(workingDaysAfter('2026-12-23', '2026-12-28', isWorkingDay)).toBe(2); // 24 holiday, 25 Fri, 28 Mon
    expect(workingDaysAfter('2026-12-21', '2026-12-21', isWorkingDay)).toBe(0);
  });

  it('a late or early request older than 3 working days goes to HR', () => {
    expect(needsHrDecision('late_arrival', '2026-12-14', '2026-12-17', isWorkingDay)).toBe(false);
    expect(needsHrDecision('late_arrival', '2026-12-14', '2026-12-18', isWorkingDay)).toBe(true);
    expect(needsHrDecision('early_leave', '2026-12-11', '2026-12-16', isWorkingDay)).toBe(false); // Fri -> Wed = 3
    expect(needsHrDecision('late_arrival', '2026-12-20', '2026-12-17', isWorkingDay)).toBe(false); // announced ahead
    expect(needsHrDecision('leave', '2026-12-01', '2026-12-17', isWorkingDay)).toBe(false);
  });

  it('a pending request is overdue after 2 working days', () => {
    expect(isOverdue('2026-12-14', '2026-12-15', isWorkingDay)).toBe(false);
    expect(isOverdue('2026-12-14', '2026-12-16', isWorkingDay)).toBe(true);
    expect(isOverdue('2026-12-18', '2026-12-21', isWorkingDay)).toBe(false); // Fri -> Mon is 1
  });
});

describe('validating a new request', () => {
  const today = '2026-12-16';

  it('accepts a normal leave, late, early and make-up request', () => {
    expect(validateRequestInput({ kind: 'leave', leave_type: 'annual', start_date: '2026-12-21', end_date: '2026-12-22' }, today)).toBeNull();
    expect(validateRequestInput({ kind: 'late_arrival', start_date: '2026-12-16', minutes: 30 }, today)).toBeNull();
    expect(validateRequestInput({ kind: 'early_leave', start_date: '2026-12-18', minutes: 45 }, today)).toBeNull();
    expect(validateRequestInput({ kind: 'makeup', start_date: '2026-12-15', minutes: 60 }, today)).toBeNull();
  });

  it('rejects inconsistent input', () => {
    expect(validateRequestInput({ kind: 'leave', start_date: '2026-12-21', end_date: '2026-12-22' }, today)).toMatch(/leave_type/);
    expect(validateRequestInput({ kind: 'leave', leave_type: 'annual', start_date: '2026-12-22', end_date: '2026-12-21' }, today)).toMatch(/end_date/);
    expect(validateRequestInput({ kind: 'leave', leave_type: 'annual', start_date: '2026-12-21', end_date: '2026-12-22', half_day: 'am' }, today)).toMatch(/half_day/);
    expect(validateRequestInput({ kind: 'late_arrival', start_date: '2026-12-16' }, today)).toMatch(/minutes/);
    expect(validateRequestInput({ kind: 'late_arrival', start_date: '2026-12-16', minutes: 241 }, today)).toMatch(/minutes/);
    expect(validateRequestInput({ kind: 'makeup', start_date: '2026-12-17', minutes: 60 }, today)).toMatch(/future/);
    expect(validateRequestInput({ kind: 'late_arrival', start_date: '2027-02-01', minutes: 10 }, today)).toMatch(/30 days/);
  });
});

describe('management line', () => {
  // 2 reports to 1, 3 reports to 2
  const managers = new Map<number, number | null>([[1, null], [2, 1], [3, 2]]);
  const managerOf = (id: number): number | null => managers.get(id) ?? null;

  it('refuses a manager that would create a loop, or the user themselves', () => {
    expect(wouldCreateManagerCycle(1, 3, managerOf)).toBe(true);
    expect(wouldCreateManagerCycle(2, 2, managerOf)).toBe(true);
    expect(wouldCreateManagerCycle(3, 1, managerOf)).toBe(false);
    expect(wouldCreateManagerCycle(1, null, managerOf)).toBe(false);
  });
});
