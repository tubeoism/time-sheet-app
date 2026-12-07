import { Hono } from 'hono';
import type { AppEnv } from '../types';

export const healthRoutes = new Hono<AppEnv>();

// Public, so it reveals nothing beyond liveness and the last end-of-day run date.
healthRoutes.get('/', async (c) => {
  try {
    const row = await c.env.DB.prepare("SELECT value FROM app_settings WHERE key = 'last_day_closed'").first<{ value: string }>();
    return c.json({ status: 'ok', db: 'ok', last_day_closed: row?.value ?? null });
  } catch {
    return c.json({ status: 'degraded', db: 'error', last_day_closed: null }, 503);
  }
});
