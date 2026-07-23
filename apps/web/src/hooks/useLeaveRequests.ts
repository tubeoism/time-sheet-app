import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { CreateLeaveRequestBody, LeaveRequest } from '@time-sheet/shared';

const LEAVE_REQUESTS_KEY = ['leave-requests'];

export function useLeaveRequests() {
  return useQuery({
    queryKey: LEAVE_REQUESTS_KEY,
    queryFn: async () => {
      const res = await api.get<LeaveRequest[]>('/leave-requests');
      return res.data;
    },
  });
}

export function useCreateLeaveRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreateLeaveRequestBody) => {
      const res = await api.post('/leave-requests', body);
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: LEAVE_REQUESTS_KEY }),
  });
}
