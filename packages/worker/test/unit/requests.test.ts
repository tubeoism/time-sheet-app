import { describe, expect, it } from 'vitest';
import {
  acknowledgeNoteProblem,
  canAcknowledge,
  canBatchApprove,
  canDecide,
  decisionNoteProblem,
  isLateReport,
  isOverdue,
  needsAcknowledgement,
  nextStatus,
  validateRequestInput,
  wouldCreateManagerCycle,
  workingDaysAfter,
} from '../../src/domain/requests';

const isWorkingDay = (d: string): boolean => {
  const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
  return wd >= 1 && wd <= 5 && d !== '2026-12-24';
};

describe('who decides a request (two steps: manager acknowledges, Director decides)', () => {
  const pending = { user_id: 10, status: 'pending', manager_ack: null };

  it('only a Director makes the final decision, for anyone, including people with no manager', () => {
    expect(canDecide({ id: 40, role: 'director' }, pending)).toBe(true);
    expect(canDecide({ id: 20, role: 'manager' }, pending)).toBe(false);
    expect(canDecide({ id: 30, role: 'hr' }, pending)).toBe(false);
    expect(canDecide({ id: 1, role: 'admin' }, pending)).toBe(false);
  });

  it('a Director never decides their own request; the other Director does', () => {
    expect(canDecide({ id: 40, role: 'director' }, { ...pending, user_id: 40 })).toBe(false);
    expect(canDecide({ id: 41, role: 'director' }, { ...pending, user_id: 40 })).toBe(true);
  });

  it('a Director need not wait for the manager to acknowledge', () => {
    expect(canDecide({ id: 40, role: 'director' }, { ...pending, manager_ack: null })).toBe(true);
    expect(canDecide({ id: 40, role: 'director' }, { ...pending, manager_ack: 'disagreed' })).toBe(true);
  });

  it('only the direct manager acknowledges, once, while the request is pending', () => {
    const requester = { manager_id: 20 };
    expect(canAcknowledge({ id: 20, role: 'manager' }, pending, requester)).toBe(true);
    expect(canAcknowledge({ id: 21, role: 'manager' }, pending, requester)).toBe(false);
    expect(canAcknowledge({ id: 40, role: 'director' }, pending, requester)).toBe(false);
    expect(canAcknowledge({ id: 20, role: 'manager' }, { ...pending, manager_ack: 'acknowledged' }, requester)).toBe(false);
    expect(canAcknowledge({ id: 20, role: 'manager' }, { ...pending, status: 'approved' }, requester)).toBe(false);
    expect(canAcknowledge({ id: 10, role: 'manager' }, pending, { manager_id: 10 })).toBe(false);
  });

  it('a request from someone with no manager has no acknowledge step', () => {
    expect(needsAcknowledgement({ manager_id: null })).toBe(false);
    expect(needsAcknowledgement({ manager_id: 20 })).toBe(true);
  });
});

describe('reasons', () => {
  it('a rejection needs a reason; an approval does not', () => {
    expect(decisionNoteProblem('reject', null)).toMatch(/reason/);
    expect(decisionNoteProblem('reject', '   ')).toMatch(/reason/);
    expect(decisionNoteProblem('reject', 'Overlaps the audit fieldwork')).toBeNull();
    expect(decisionNoteProblem('approve', null)).toBeNull();
  });

  it('a manager who disagrees must say why; a plain acknowledgement needs nothing', () => {
    expect(acknowledgeNoteProblem('disagreed', '')).toMatch(/reason/);
    expect(acknowledgeNoteProblem('disagreed', 'Team is short that week')).toBeNull();
    expect(acknowledgeNoteProblem('acknowledged', null)).toBeNull();
  });
});

describe('request state machine', () => {
  it('pending can be approved or rejected by a Director, or cancelled by the requester', () => {
    expect(nextStatus('pending', 'approve', 'director')).toBe('approved');
    expect(nextStatus('pending', 'reject', 'director')).toBe('rejected');
    expect(nextStatus('pending', 'cancel', 'requester')).toBe('cancelled');
  });

  it('the requester cannot approve, and only a Director revokes an approved request', () => {
    expect(nextStatus('pending', 'approve', 'requester')).toBeNull();
    expect(nextStatus('approved', 'cancel', 'requester')).toBeNull();
    expect(nextStatus('approved', 'cancel', 'director')).toBe('cancelled');
  });

  it('rejected and cancelled are final', () => {
    for (const s of ['rejected', 'cancelled'] as const) {
      for (const a of ['approve', 'reject', 'cancel'] as const) {
        for (const w of ['requester', 'director'] as const) expect(nextStatus(s, a, w)).toBeNull();
      }
    }
    expect(nextStatus('approved', 'approve', 'director')).toBeNull();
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

  it('a late or early request filed more than 3 working days after the day is flagged as a late report', () => {
    expect(isLateReport('late_arrival', '2026-12-14', '2026-12-17', isWorkingDay)).toBe(false);
    expect(isLateReport('late_arrival', '2026-12-14', '2026-12-18', isWorkingDay)).toBe(true);
    expect(isLateReport('early_leave', '2026-12-11', '2026-12-16', isWorkingDay)).toBe(false); // Fri -> Wed = 3
    expect(isLateReport('late_arrival', '2026-12-20', '2026-12-17', isWorkingDay)).toBe(false); // announced ahead
    expect(isLateReport('leave', '2026-12-01', '2026-12-17', isWorkingDay)).toBe(false);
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
