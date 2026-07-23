export type LeaveType = 'annual' | 'sick' | 'unpaid' | 'comp_off';
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface LeaveRequest {
  id: number;
  user_id: number;
  type: LeaveType;
  start_datetime: string;
  end_datetime: string;
  reason: string | null;
  approver_id: number | null;
  status: LeaveStatus;
  created_at: string;
}

export interface CreateLeaveRequestBody {
  type: LeaveType;
  start_datetime: string;
  end_datetime: string;
  reason?: string;
}
