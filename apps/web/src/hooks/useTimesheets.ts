import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { CreateTimesheetRequest, TimesheetEntry } from '@time-sheet/shared';

export function useTimesheets(date: string) {
  return useQuery({
    queryKey: ['timesheets', date],
    queryFn: async () => {
      const res = await api.get<TimesheetEntry[]>(`/timesheets?date=${date}`);
      return res.data;
    },
  });
}

export function useCreateTimesheet(date: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreateTimesheetRequest) => {
      const res = await api.post('/timesheets', body);
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['timesheets', date] }),
  });
}
