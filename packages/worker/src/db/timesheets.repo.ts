import type { Env } from '../env';

export interface TimesheetRow {
  id: number;
  user_id: number;
  date: string;
  project_id: number;
  project_name: string;
  hours: number;
  notes: string;
}

export async function listByUserDate(env: Env, userId: number, date: string): Promise<TimesheetRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT t.*, p.name as project_name
     FROM timesheets t
     JOIN projects p ON t.project_id = p.id
     WHERE t.user_id = ? AND t.date = ?`
  )
    .bind(userId, date)
    .all<TimesheetRow>();
  return results;
}

export async function sumHoursByUserDate(env: Env, userId: number, date: string): Promise<number> {
  const row = await env.DB.prepare('SELECT SUM(hours) as total FROM timesheets WHERE user_id = ? AND date = ?')
    .bind(userId, date)
    .first<{ total: number | null }>();
  return row?.total ?? 0;
}

export async function insert(
  env: Env,
  userId: number,
  projectId: number,
  date: string,
  hours: number,
  notes: string
): Promise<void> {
  await env.DB.prepare('INSERT INTO timesheets (user_id, project_id, date, hours, notes) VALUES (?, ?, ?, ?, ?)')
    .bind(userId, projectId, date, hours, notes)
    .run();
}
