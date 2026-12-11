import type { MiddlewareHandler } from 'hono';
import { ApiError } from '../lib/errors';
import { getReauth, getSession } from '../lib/session';
import * as usersRepo from '../db/users.repo';
import type { AppEnv } from '../types';

/**
 * Valid signed session AND the account is still active. The role is taken
 * from the database, so a role change or deactivation applies at once rather
 * than when the cookie expires.
 */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const session = await getSession(c.req.raw, c.env.JWT_SECRET);
  if (!session) throw new ApiError(401, 'unauthorized', 'Unauthorized');
  const user = await usersRepo.findById(c.env, session.sub);
  if (!user || user.status !== 'active') throw new ApiError(401, 'unauthorized', 'Unauthorized');
  // Someone promoted to admin/HR still holds a 7-day cookie from before:
  // make them sign in again so they get the 12-hour privileged session.
  const privileged = (r: string) => r === 'admin' || r === 'hr';
  if (privileged(user.role) && !privileged(session.role)) throw new ApiError(401, 'unauthorized', 'Unauthorized');
  c.set('session', { ...session, role: user.role, email: user.email });
  await next();
};

export function requireRole(...roles: string[]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!roles.includes(c.get('session').role)) throw new ApiError(403, 'forbidden', 'Forbidden');
    await next();
  };
}

/** Sensitive actions need a second check in the last few minutes (POST /api/auth/reauth/*). */
export const requireReauth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const reauth = await getReauth(c.req.raw, c.env.JWT_SECRET);
  if (!reauth || reauth.sub !== c.get('session').sub) {
    throw new ApiError(403, 'reauth_required', 'Please confirm with a new code to continue');
  }
  await next();
};
