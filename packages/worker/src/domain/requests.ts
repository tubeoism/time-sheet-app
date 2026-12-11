// Pure request/approval rules: no DB, no clock.
import { addDays } from '../lib/time';

export type RequestKind = 'leave' | 'late_arrival' | 'early_leave' | 'makeup';
export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type RequestAction = 'approve' | 'reject' | 'cancel';
/** requester = owner of the request; director = a Director deciding someone else's request. */
export type ActingAs = 'requester' | 'director';
export type ManagerAck = 'acknowledged' | 'disagreed';

/** Late/early requests filed more than this many working days after the day are flagged. */
export const RETRO_WINDOW_WORKING_DAYS = 3;
/** Reminders flag a request that has waited this many working days. */
export const ESCALATE_AFTER_WORKING_DAYS = 2;
export const BATCH_MAX_MINUTES = 60;
export const MAX_LATE_EARLY_MINUTES = 240;
export const MAX_MAKEUP_MINUTES = 480;
export const MAX_DAYS_AHEAD = 30;

/**
 * Two steps. The requester's direct manager acknowledges (or records that they
 * disagree, with a reason); a Director makes the final decision, and need not
 * wait for the manager. One Director is enough. Nobody decides their own
 * request, so a Director's request goes to the other Director.
 */
export function canDecide(actor: { id: number; role: string }, req: { user_id: number }): boolean {
  return actor.role === 'director' && actor.id !== req.user_id;
}

export function needsAcknowledgement(requester: { manager_id: number | null }): boolean {
  return requester.manager_id !== null && requester.manager_id !== undefined;
}

export function canAcknowledge(
  actor: { id: number; role: string },
  req: { user_id: number; status: string; manager_ack: string | null },
  requester: { manager_id: number | null }
): boolean {
  if (req.status !== 'pending' || req.manager_ack) return false;
  if (actor.id === req.user_id) return false;
  return needsAcknowledgement(requester) && requester.manager_id === actor.id;
}

const blank = (s: string | null | undefined) => !s || !s.trim();

/** A rejection must say why, for later disputes. */
export function decisionNoteProblem(action: 'approve' | 'reject', note: string | null | undefined): string | null {
  return action === 'reject' && blank(note) ? 'A reason is required to reject a request' : null;
}

export function acknowledgeNoteProblem(ack: ManagerAck, note: string | null | undefined): string | null {
  return ack === 'disagreed' && blank(note) ? 'A reason is required when you disagree' : null;
}

export function nextStatus(current: RequestStatus, action: RequestAction, as: ActingAs): RequestStatus | null {
  if (current === 'pending') {
    if (action === 'approve' && as === 'director') return 'approved';
    if (action === 'reject' && as === 'director') return 'rejected';
    if (action === 'cancel' && as === 'requester') return 'cancelled';
    return null;
  }
  if (current === 'approved' && action === 'cancel' && as === 'director') return 'cancelled';
  return null;
}

export function canBatchApprove(req: { kind: string; minutes: number | null }): boolean {
  return (req.kind === 'late_arrival' || req.kind === 'early_leave') && req.minutes !== null && req.minutes <= BATCH_MAX_MINUTES;
}

/** Working days strictly after `from`, up to and including `to`. 0 if to <= from. */
export function workingDaysAfter(from: string, to: string, isWorkingDay: (d: string) => boolean): number {
  let n = 0;
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) {
    if (isWorkingDay(d)) n++;
    if (n > 400) break;
  }
  return n;
}

/** Kept in requests.needs_hr (name from P1) as an informational flag. */
export function isLateReport(
  kind: RequestKind,
  workDate: string,
  today: string,
  isWorkingDay: (d: string) => boolean
): boolean {
  if (kind !== 'late_arrival' && kind !== 'early_leave') return false;
  return workingDaysAfter(workDate, today, isWorkingDay) > RETRO_WINDOW_WORKING_DAYS;
}

export function isOverdue(createdDate: string, today: string, isWorkingDay: (d: string) => boolean): boolean {
  return workingDaysAfter(createdDate, today, isWorkingDay) >= ESCALATE_AFTER_WORKING_DAYS;
}

export interface RequestInput {
  kind: RequestKind;
  leave_type?: string | null;
  start_date: string;
  end_date?: string | null;
  half_day?: 'am' | 'pm' | null;
  minutes?: number | null;
}

/** Returns an error message, or null when the input is consistent. */
export function validateRequestInput(input: RequestInput, today: string): string | null {
  const lastAhead = addDays(today, MAX_DAYS_AHEAD);
  if (input.kind === 'leave') {
    if (!input.leave_type) return 'leave_type is required for a leave request';
    const end = input.end_date ?? input.start_date;
    if (end < input.start_date) return 'end_date must not be before start_date';
    if (input.half_day && end !== input.start_date) return 'half_day is only allowed for a single day';
    return null;
  }
  const m = input.minutes;
  const max = input.kind === 'makeup' ? MAX_MAKEUP_MINUTES : MAX_LATE_EARLY_MINUTES;
  if (m === undefined || m === null || !Number.isInteger(m) || m < 1 || m > max) return `minutes must be between 1 and ${max}`;
  if (input.end_date && input.end_date !== input.start_date) return 'end_date must equal start_date for this kind';
  if (input.kind === 'makeup' && input.start_date > today) return 'make-up time cannot be in the future';
  if (input.start_date > lastAhead) return `date must be within ${MAX_DAYS_AHEAD} days from today`;
  return null;
}

/** True if making `managerId` the manager of `userId` would loop the line. */
export function wouldCreateManagerCycle(
  userId: number,
  managerId: number | null,
  managerOf: (id: number) => number | null
): boolean {
  let cur = managerId;
  for (let i = 0; cur !== null && i < 1000; i++) {
    if (cur === userId) return true;
    cur = managerOf(cur);
  }
  return false;
}
