import type { Env } from '../env';

export interface ProjectRow {
  id: number;
  code: string;
  name: string;
  description: string | null;
  is_active: number;
}

export async function listActive(env: Env): Promise<ProjectRow[]> {
  const { results } = await env.DB.prepare('SELECT * FROM projects WHERE is_active = 1').all<ProjectRow>();
  return results;
}
