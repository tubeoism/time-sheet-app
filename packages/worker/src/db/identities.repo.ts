import type { Env } from '../env';
import { nowIso } from '../lib/time';

export interface IdentityRow {
  id: number;
  user_id: number;
  provider: string;
  provider_user_id: string;
  display_name: string | null;
  linked_at: string;
  last_login_at: string | null;
}

export async function findByProviderId(env: Env, provider: string, providerUserId: string): Promise<IdentityRow | null> {
  return (await env.DB.prepare('SELECT * FROM user_identities WHERE provider = ? AND provider_user_id = ?')
    .bind(provider, providerUserId)
    .first<IdentityRow>()) ?? null;
}

export async function findForUser(env: Env, userId: number, provider: string): Promise<IdentityRow | null> {
  return (await env.DB.prepare('SELECT * FROM user_identities WHERE user_id = ? AND provider = ?')
    .bind(userId, provider)
    .first<IdentityRow>()) ?? null;
}

export async function listByProvider(env: Env, provider: string): Promise<Map<number, IdentityRow>> {
  const { results } = await env.DB.prepare('SELECT * FROM user_identities WHERE provider = ?').bind(provider).all<IdentityRow>();
  return new Map(results.map((r) => [r.user_id, r]));
}

export function insertStatement(env: Env, userId: number, provider: string, providerUserId: string, displayName: string | null): D1PreparedStatement {
  return env.DB.prepare('INSERT INTO user_identities (user_id, provider, provider_user_id, display_name, linked_at) VALUES (?, ?, ?, ?, ?)')
    .bind(userId, provider, providerUserId, displayName, nowIso());
}

export function deleteStatement(env: Env, userId: number, provider: string): D1PreparedStatement {
  return env.DB.prepare('DELETE FROM user_identities WHERE user_id = ? AND provider = ?').bind(userId, provider);
}

export async function touchLogin(env: Env, id: number, displayName: string | null): Promise<void> {
  await env.DB.prepare('UPDATE user_identities SET last_login_at = ?, display_name = COALESCE(?, display_name) WHERE id = ?')
    .bind(nowIso(), displayName, id)
    .run();
}

/** Moves a link to a new provider id (Telegram links first keyed by the OIDC `sub`). */
export async function rekey(env: Env, id: number, providerUserId: string): Promise<void> {
  await env.DB.prepare('UPDATE user_identities SET provider_user_id = ? WHERE id = ?').bind(providerUserId, id).run();
}
