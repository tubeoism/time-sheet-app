export type AttendanceStatus = 'present' | 'late' | 'absent' | 'leave' | 'holiday' | 'missing';

export interface Shift {
  id: number;
  name: string;
  start_time: string;
  end_time: string;
  break_duration_minutes: number;
  grace_period_minutes: number;
}

export interface AttendanceDayRecord {
  id: number;
  user_id: number;
  date: string;
  shift_id: number | null;
  first_in: string | null;
  last_out: string | null;
  total_work_minutes: number;
  late_minutes: number;
  early_minutes: number;
  status: AttendanceStatus;
}

export interface AttendanceTodayResponse {
  record: AttendanceDayRecord | null;
  shift: Shift | null;
  /** Local (Asia/Ho_Chi_Minh) calendar date the record belongs to. */
  work_date: string;
}

export interface AttendanceHistoryResponse {
  items: AttendanceDayRecord[];
}

export interface CheckInResponse {
  success: true;
  timestamp: string;
}

export interface CheckOutResponse {
  success: true;
  timestamp: string;
  totalWork: number;
}
