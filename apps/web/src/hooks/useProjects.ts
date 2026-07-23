import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { Project } from '@time-sheet/shared';

export function useProjects() {
  return useQuery({
    queryKey: ['projects'],
    queryFn: async () => {
      const res = await api.get<Project[]>('/projects');
      return res.data;
    },
    staleTime: 5 * 60 * 1000,
  });
}
