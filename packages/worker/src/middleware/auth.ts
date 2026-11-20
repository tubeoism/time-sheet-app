import type { MiddlewareHandler } from 'hono';
import { ApiError } from '../lib/errors';
import { getSession } from '../lib/session';
import type { AppEnv } from '../types';

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const session = await getSession(c.req.raw, c.env.JWT_SECRET);
  if (!session) throw new ApiError(401, 'unauthorized', 'Unauthorized');
  c.set('session', session);
  await next();
};

export function requireRole(...roles: string[]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!roles.includes(c.get('session').role)) throw new ApiError(403, 'forbidden', 'Forbidden');
    await next();
  };
}
