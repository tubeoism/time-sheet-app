import type { Env } from '../env';
import type { Role, User } from '@time-sheet/shared';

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
}

export async function findByEmail(env: Env, email: string): Promise<UserRow | null> {
  const row = await env.DB.prepare('SELECT * FROM users WHERE email = ? AND status = ?')
    .bind(email, 'active')
    .first<UserRow>();
  return row ?? null;
}

export async function findById(env: Env, id: number): Promise<UserRow | null> {
  const row = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<UserRow>();
  return row ?? null;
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
  return { id: row.id, email: row.email, full_name: row.full_name, role: row.role };
}
