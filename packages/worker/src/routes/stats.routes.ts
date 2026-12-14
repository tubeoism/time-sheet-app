import { Hono } from 'hono';
import { statsQuerySchema } from '@time-sheet/shared';
import type { AppEnv } from '../types';
import { requireAuth } from '../middleware/auth';
import { ApiError, parseWith } from '../lib/errors';
import { statsScope } from '../domain/roles';
import { STATS_COLUMNS, STATS_HEADERS } from '../domain/stats';
import { toCsv } from '../lib/csv';
import { attendanceStats } from '../services/stats';

// Monthly attendance statistics. Directors, admin and HR see every
// department; a manager sees their own department and direct reports.
export const statsRoutes = new Hono<AppEnv>();
statsRoutes.use('*', requireAuth);

function viewerOf(session: { sub: number; role: string }) {
  const scope = statsScope(session.role);
  if (scope === 'none') throw new ApiError(403, 'forbidden', 'Forbidden');
  return { id: session.sub, scope };
}

statsRoutes.get('/attendance', async (c) => {
  const q = parseWith(statsQuerySchema, Object.fromEntries(new URL(c.req.url).searchParams));
  return c.json(await attendanceStats(c.env, viewerOf(c.get('session')), q.month));
});

statsRoutes.get('/attendance.csv', async (c) => {
  const params = Object.fromEntries(new URL(c.req.url).searchParams);
  const q = parseWith(statsQuerySchema, { month: params.month });
  const lang = params.lang === 'en' ? 'en' : 'vi';
  const stats = await attendanceStats(c.env, viewerOf(c.get('session')), q.month);
  const h = STATS_HEADERS[lang];
  const noDept = lang === 'vi' ? 'Chưa có phòng ban' : 'No department';
  const rows = stats.departments.flatMap((d) =>
    d.rows.map((r) => [d.name ?? noDept, ...STATS_COLUMNS.map((k) => r[k])])
  );
  const csv = '﻿' + toCsv([h.department, ...STATS_COLUMNS.map((k) => h[k])], rows);
  return c.body(csv, 200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="attendance-${stats.month}.csv"`,
  });
});
