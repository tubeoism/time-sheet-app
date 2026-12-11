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
  needs_hr: number;
  decided_by: number | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
  /** Present on inbox items. */
  requester_name?: string;
  requester_email?: string;
}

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
}

export interface Department {
  id: number;
  name: string;
  code: string | null;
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

export type OtpVerifyResponse = { user: User } | { status: 'totp_required' };
