import type { Env } from '../env';
import type { Holiday, LeavePolicyView } from '@time-sheet/shared';

export async function listPolicies(env: Env): Promise<LeavePolicyView[]> {
  const { results } = await env.DB.prepare('SELECT * FROM leave_policies ORDER BY effective_from, id').all<LeavePolicyView>();
  return results;
}

export function insertPolicyStatement(env: Env, p: Omit<LeavePolicyView, 'id' | 'created_at'>, actorId: number, at: string): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO leave_policies (effective_from, annual_days, seniority_step_years, seniority_bonus_days, carry_over_months, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(p.effective_from, p.annual_days, p.seniority_step_years, p.seniority_bonus_days, p.carry_over_months, actorId, at);
}

export async function listHolidays(env: Env, from?: string, to?: string): Promise<Holiday[]> {
  const { results } = await env.DB.prepare('SELECT date, name FROM holidays WHERE date >= ? AND date <= ? ORDER BY date')
    .bind(from ?? '0000-01-01', to ?? '9999-12-31')
    .all<Holiday>();
  return results;
}
