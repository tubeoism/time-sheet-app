import { Hono } from 'hono';
import { createLeaveRequestSchema } from '@time-sheet/shared';
import type { AppEnv } from '../types';
import { requireAuth } from '../middleware/auth';
import { parseJsonBody } from '../lib/errors';
import * as leaveRepo from '../db/leave.repo';

export const leaveRoutes = new Hono<AppEnv>();
leaveRoutes.use('*', requireAuth);

leaveRoutes.get('/', async (c) => c.json(await leaveRepo.listByUser(c.env, c.get('session').sub)));

leaveRoutes.post('/', async (c) => {
  const body = await parseJsonBody(c, createLeaveRequestSchema);
  await leaveRepo.insert(c.env, c.get('session').sub, body.type, body.start_datetime, body.end_datetime, body.reason ?? null);
  return c.json({ success: true });
});
