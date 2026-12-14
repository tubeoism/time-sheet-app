import type { Env } from '../env';
import type { Role, StaffUser, User } from '@time-sheet/shared';

export interface UserRow {
  id: number;
  email: string;
  full_name: string;
  role: Role;
  dept_id: number | null;
  status: string;
  password_hash: string | null;
  totp_secret: string | null;
  totp_enabled: number;
  created_at: string;
  manager_id: number | null;
  employee_code: string | null;
  phone: string | null;
  hire_date: string | null;
}

export async function findByEmail(env: Env, email: string): Promise<UserRow | null> {
  const row = await env.DB.prepare('SELECT * FROM users WHERE email = ? AND status = ?')
    .bind(email, 'active')
    .first<UserRow>();
  return row ?? null;
}

/** Case-insensitive lookup used by email OTP (staff type their address however they like). */
export async function findActiveByEmailCi(env: Env, email: string): Promise<UserRow | null> {
  const row = await env.DB.prepare("SELECT * FROM users WHERE lower(email) = lower(?) AND status = 'active' ORDER BY id LIMIT 1")
    .bind(email)
    .first<UserRow>();
  return row ?? null;
}

export async function emailTaken(env: Env, email: string, exceptId?: number): Promise<boolean> {
  const row = await env.DB.prepare('SELECT id FROM users WHERE lower(email) = lower(?) AND id != ?')
    .bind(email, exceptId ?? 0)
    .first<{ id: number }>();
  return Boolean(row);
}

export async function findById(env: Env, id: number): Promise<UserRow | null> {
  const row = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<UserRow>();
  return row ?? null;
}

export async function listByRole(env: Env, role: Role): Promise<UserRow[]> {
  const { results } = await env.DB.prepare("SELECT * FROM users WHERE role = ? AND status = 'active' ORDER BY id")
    .bind(role)
    .all<UserRow>();
  return results;
}

export async function listAll(env: Env): Promise<UserRow[]> {
  const { results } = await env.DB.prepare('SELECT * FROM users ORDER BY status, full_name').all<UserRow>();
  return results;
}

/** id -> manager_id for every user, to check the management line for loops. */
export async function managerMap(env: Env): Promise<Map<number, number | null>> {
  const { results } = await env.DB.prepare('SELECT id, manager_id FROM users').all<{ id: number; manager_id: number | null }>();
  return new Map(results.map((r) => [r.id, r.manager_id]));
}

export async function hasReports(env: Env, userId: number): Promise<boolean> {
  const row = await env.DB.prepare("SELECT 1 AS x FROM users WHERE manager_id = ? AND status = 'active' LIMIT 1").bind(userId).first();
  return Boolean(row);
}

export async function updatePasswordHash(env: Env, userId: number, hash: string): Promise<void> {
  await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(hash, userId).run();
}

export async function updateTotpSecret(env: Env, userId: number, encryptedSecret: string): Promise<void> {
  await env.DB.prepare('UPDATE users SET totp_secret = ? WHERE id = ?').bind(encryptedSecret, userId).run();
}

export async function setTotpEnabled(env: Env, userId: number, enabled: boolean): Promise<void> {
  await env.DB.prepare('UPDATE users SET totp_enabled = ? WHERE id = ?').bind(enabled ? 1 : 0, userId).run();
}

export async function clearTotp(env: Env, userId: number): Promise<void> {
  await env.DB.prepare('UPDATE users SET totp_secret = NULL, totp_enabled = 0 WHERE id = ?').bind(userId).run();
}

export function toPublicUser(row: UserRow): User {
  return { id: row.id, email: row.email, full_name: row.full_name, role: row.role, totp_enabled: Boolean(row.totp_enabled) };
}

/** Never includes the password hash or TOTP secret. */
export function toStaffUser(row: UserRow): StaffUser {
  return {
    id: row.id,
    email: row.email,
    full_name: row.full_name,
    role: row.role,
    status: row.status,
    dept_id: row.dept_id,
    manager_id: row.manager_id,
    employee_code: row.employee_code,
    phone: row.phone,
    hire_date: row.hire_date,
    totp_enabled: row.totp_enabled,
  };
}
