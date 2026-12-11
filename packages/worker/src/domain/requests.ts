// Pure request/approval rules: no DB, no clock.
import { addDays } from '../lib/time';

export type RequestKind = 'leave' | 'late_arrival' | 'early_leave' | 'makeup';
export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type RequestAction = 'approve' | 'reject' | 'cancel';
/** requester = owner of the request; approver = whoever canDecide() allows; hr = an HR user. */
export type ActingAs = 'requester' | 'approver' | 'hr';

/** Late/early requests older than this many working days go to HR. */
export const RETRO_WINDOW_WORKING_DAYS = 3;
/** Reminders escalate after a request has waited this many working days. */
export const ESCALATE_AFTER_WORKING_DAYS = 2;
export const BATCH_MAX_MINUTES = 60;
export const MAX_LATE_EARLY_MINUTES = 240;
export const MAX_MAKEUP_MINUTES = 480;
export const MAX_DAYS_AHEAD = 30;

/**
 * One level of approval. The direct manager decides; HR decides when the
 * requester has no manager or the request is flagged for HR. Nobody decides
 * their own request. Admin configures the system and does not approve.
 */
export function canDecide(
  actor: { id: number; role: string },
  req: { user_id: number; needs_hr: number | boolean },
  requester: { manager_id: number | null }
): boolean {
  if (actor.id === req.user_id) return false;
  if (req.needs_hr) return actor.role === 'hr';
  if (requester.manager_id !== null && requester.manager_id !== undefined) return actor.id === requester.manager_id;
  return actor.role === 'hr';
}

export function nextStatus(current: RequestStatus, action: RequestAction, as: ActingAs): RequestStatus | null {
  if (current === 'pending') {
    if (action === 'approve' && as === 'approver') return 'approved';
    if (action === 'reject' && as === 'approver') return 'rejected';
    if (action === 'cancel' && as === 'requester') return 'cancelled';
    return null;
  }
  if (current === 'approved' && action === 'cancel' && as === 'hr') return 'cancelled';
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

export function needsHrDecision(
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
