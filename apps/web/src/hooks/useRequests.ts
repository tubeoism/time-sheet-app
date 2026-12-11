import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { BalanceSummary, BatchApproveResult, CreateRequestBody, ManagerAck, RequestItem } from '@time-sheet/shared';

const MINE = ['requests', 'mine'];
const INBOX = ['requests', 'inbox'];
const BALANCE = ['requests', 'balance'];

export function useMyRequests() {
  return useQuery({ queryKey: MINE, queryFn: async () => (await api.get<RequestItem[]>('/requests')).data });
}

export function useInbox() {
  return useQuery({
    queryKey: INBOX,
    queryFn: async () => (await api.get<RequestItem[]>('/requests/inbox')).data,
    refetchInterval: 5 * 60_000,
  });
}

export function useBalance() {
  return useQuery({ queryKey: BALANCE, queryFn: async () => (await api.get<BalanceSummary>('/requests/balance')).data });
}

function useInvalidateRequests() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['requests'] });
}

export function useCreateRequest() {
  const invalidate = useInvalidateRequests();
  return useMutation({
    mutationFn: async (body: CreateRequestBody) => (await api.post<RequestItem>('/requests', body)).data,
    onSuccess: invalidate,
  });
}

export function useRequestAction() {
  const invalidate = useInvalidateRequests();
  return useMutation({
    mutationFn: async ({ id, action, note }: { id: number; action: 'approve' | 'reject' | 'cancel'; note?: string }) =>
      (await api.post<RequestItem>(`/requests/${id}/${action}`, note ? { note } : {})).data,
    onSuccess: invalidate,
  });
}

export function useAcknowledge() {
  const invalidate = useInvalidateRequests();
  return useMutation({
    mutationFn: async ({ id, ack, note }: { id: number; ack: ManagerAck; note?: string }) =>
      (await api.post<RequestItem>(`/requests/${id}/acknowledge`, { ack, ...(note ? { note } : {}) })).data,
    onSuccess: invalidate,
  });
}

/** Directors only: recently approved requests, to revoke one. */
export function useRecentlyApproved(enabled: boolean) {
  return useQuery({
    queryKey: ['requests', 'approved'],
    queryFn: async () => (await api.get<RequestItem[]>('/requests/approved')).data,
    enabled,
  });
}

export function useRevoke() {
  const invalidate = useInvalidateRequests();
  return useMutation({
    mutationFn: async ({ id, note }: { id: number; note: string }) => (await api.post<RequestItem>(`/requests/${id}/revoke`, { note })).data,
    onSuccess: invalidate,
  });
}

export function useBatchApprove() {
  const invalidate = useInvalidateRequests();
  return useMutation({
    mutationFn: async (ids: number[]) => (await api.post<BatchApproveResult>('/requests/batch-approve', { ids })).data,
    onSuccess: invalidate,
  });
}
