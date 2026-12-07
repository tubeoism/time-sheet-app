import { Hono } from 'hono';
import { auditLogQuerySchema } from '@time-sheet/shared';
import type { AuditLogResponse } from '@time-sheet/shared';
import type { AppEnv } from '../types';
import { requireAuth, requireRole } from '../middleware/auth';
import { parseWith } from '../lib/errors';
import * as auditRepo from '../db/audit.repo';

export const adminRoutes = new Hono<AppEnv>();
adminRoutes.use('*', requireAuth);

adminRoutes.get('/audit-log', requireRole('admin', 'hr'), async (c) => {
  const q = parseWith(auditLogQuerySchema, Object.fromEntries(new URL(c.req.url).searchParams));
  const { items, nextBeforeId } = await auditRepo.list(c.env, q);
  const body: AuditLogResponse = { items, next_before_id: nextBeforeId };
  return c.json(body);
});
