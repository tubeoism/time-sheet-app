import type { Env } from '../env';
import { getSession, type SessionPayload } from '../lib/session';

export async function requireSession(request: Request, env: Env): Promise<SessionPayload | null> {
  return getSession(request, env.JWT_SECRET);
}

export function requireRole(session: SessionPayload, roles: string[]): boolean {
  return roles.includes(session.role);
}
