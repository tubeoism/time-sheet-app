import type { Role, User } from './auth';

export type RequestKind = 'leave' | 'late_arrival' | 'early_leave' | 'makeup';
export type RequestLeaveType = 'annual' | 'sick' | 'unpaid' | 'comp';
export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface RequestItem {
  id: number;
  user_id: number;
  kind: RequestKind;
  leave_type: RequestLeaveType | null;
  start_date: string;
  end_date: string;
  half_day: 'am' | 'pm' | null;
  days: number | null;
  minutes: number | null;
  reason: string | null;
  status: RequestStatus;
  /** 1 when a late/early request was filed more than 3 working days after the day (informational). */
  needs_hr: number;
  /** The direct manager's acknowledgement; the Director decides either way. */
  manager_ack: ManagerAck | null;
  manager_ack_by: number | null;
  manager_ack_at: string | null;
  manager_ack_note: string | null;
  decided_by: number | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
  /** Present on inbox items. */
  requester_name?: string;
  requester_email?: string;
  /** On inbox items: what this person may do with it. */
  can_decide?: boolean;
  can_acknowledge?: boolean;
}

export type ManagerAck = 'acknowledged' | 'disagreed';

export interface LeaveBucketView {
  year: number;
  balance: number;
  expires: string;
}

export interface BalanceSummary {
  user_id: number;
  as_of: string;
  annual: {
    buckets: LeaveBucketView[];
    /** Usable today, before pending requests. */
    available: number;
    /** Annual days held by pending requests. */
    pending: number;
  };
  /** Approved make-up minutes this month. */
  makeup_minutes_this_month: number;
}

export interface StaffUser {
  id: number;
  email: string;
  full_name: string;
  role: Role;
  status: string;
  dept_id: number | null;
  manager_id: number | null;
  employee_code: string | null;
  phone: string | null;
  hire_date: string | null;
  totp_enabled: number;
  /** Annual leave days: approved and usable today, and held by pending requests. */
  leave?: { available: number; pending: number };
}

export interface Department {
  id: number;
  name: string;
  code: string | null;
}

export interface Client {
  id: number;
  code: string;
  name: string;
  is_active: number;
}

export interface ProjectAdmin {
  id: number;
  code: string;
  name: string;
  description: string | null;
  is_active: number;
  client_id: number | null;
  client_code: string | null;
  client_name: string | null;
}

export type ImportEntity = 'departments' | 'clients' | 'projects' | 'users';

export interface ImportResult {
  entity: ImportEntity;
  dry_run: boolean;
  created: number;
  updated: number;
  rows: { line: number; action: 'create' | 'update'; key: string }[];
}

export interface Holiday {
  date: string;
  name: string;
}

export interface LeavePolicyView {
  id: number;
  effective_from: string;
  annual_days: number;
  seniority_step_years: number;
  seniority_bonus_days: number;
  carry_over_months: number;
  created_at: string;
}

export interface BatchApproveResult {
  approved: number[];
  skipped: { id: number; reason: string }[];
}

export type OtpVerifyResponse = { user: User } | { status: 'totp_required' } | { status: 'totp_enrollment_required' };
