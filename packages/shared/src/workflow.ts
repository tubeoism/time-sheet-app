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
  /** Linked Zalo account, if any (list view only). */
  zalo?: { display_name: string | null; linked_at: string } | null;
  /** Linked Telegram account, if any (list view only). */
  telegram?: { display_name: string | null; linked_at: string } | null;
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

export type OtpVerifyResponse = { user: User };

// ---- P1.2: settings and statistics ----

export type DayKind = 'full' | 'half' | 'off' | 'alt';
export type CutoffDay = 'eom' | number;

export interface WorkScheduleView {
  id: number;
  effective_from: string;
  days: DayKind[];
  half_day_end: string;
  alt_anchor: string | null;
  created_at: string;
}

export interface ShiftSettings {
  start_time: string;
  end_time: string;
  break_start: string;
  break_minutes: number;
  grace_minutes: number;
}

export interface AppSettingsView {
  cutoff_day: CutoffDay;
  /** Work-week versions, oldest first. */
  schedules: WorkScheduleView[];
  /** Weekdays (1 = Monday) worked before the first schedule. */
  fallback_work_days: number[];
  shift: ShiftSettings | null;
  /** First date a new work week may start from: the day after the last closed day. */
  earliest_schedule_date: string;
  /** Zalo sign-in for this company: `configured` = the Zalo app keys are set on the server; `enabled` = admin turned it on. */
  zalo_sign_in: { enabled: boolean; configured: boolean };
  /** Same for Telegram sign-in (bot keys set / admin switch). */
  telegram_sign_in: { enabled: boolean; configured: boolean };
}

export interface StatsRow {
  user_id: number;
  employee_code: string | null;
  full_name: string;
  /** Working days the person was expected (from hire date), 0.5 for morning-only days. */
  standard_days: number;
  /** Days actually worked (present, late or missing check-out), weighted like standard_days. */
  worked_days: number;
  late_count: number;
  late_minutes: number;
  early_count: number;
  early_minutes: number;
  missing_checkout: number;
  absent_days: number;
  leave_annual: number;
  leave_sick: number;
  leave_unpaid: number;
  leave_comp: number;
  /** Late or early minutes covered by approved requests. */
  excused_minutes: number;
}

export interface StatsDepartment {
  id: number | null;
  code: string | null;
  name: string | null;
  rows: StatsRow[];
  totals: Omit<StatsRow, 'user_id' | 'employee_code' | 'full_name'>;
}

export interface StatsResponse {
  month: string;
  start: string;
  end: string;
  /** Last day counted: the end, or the last closed day if the period is still running. Null when nothing is closed yet. */
  through: string | null;
  cutoff_day: CutoffDay;
  scope: 'all' | 'department';
  departments: StatsDepartment[];
}
