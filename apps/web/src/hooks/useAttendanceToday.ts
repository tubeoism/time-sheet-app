import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { AttendanceTodayResponse, CheckInResponse, CheckOutResponse } from '@time-sheet/shared';

const ATTENDANCE_TODAY_KEY = ['attendance', 'today'];

export function useAttendanceToday() {
  return useQuery({
    queryKey: ATTENDANCE_TODAY_KEY,
    queryFn: async () => {
      const res = await api.get<AttendanceTodayResponse>('/attendance/today');
      return res.data;
    },
  });
}

export function useCheckIn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await api.post<CheckInResponse>('/attendance/check-in');
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ATTENDANCE_TODAY_KEY }),
  });
}

export function useCheckOut() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await api.post<CheckOutResponse>('/attendance/check-out');
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ATTENDANCE_TODAY_KEY }),
  });
}
