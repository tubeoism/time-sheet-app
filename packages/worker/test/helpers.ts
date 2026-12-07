import { env, exports } from 'cloudflare:workers';
import { createSession } from '../src/lib/session';
import { hashPassword } from '../src/lib/password';
import type { Env } from '../src/env';

export const testEnv = env as unknown as Env & { TEST_MIGRATIONS: { name: string; queries: string[] }[] };

export async function seedShift(overrides: Partial<{ start: string; end: string; grace: number; breakMin: number; workDays: string }> = {}): Promise<number> {
  const r = await testEnv.DB.prepare(
    `INSERT INTO shifts (name, start_time, end_time, break_duration_minutes, grace_period_minutes, is_active, work_days)
     VALUES ('Standard', ?, ?, ?, ?, 1, ?)`
  )
    .bind(overrides.start ?? '08:30', overrides.end ?? '17:30', overrides.breakMin ?? 60, overrides.grace ?? 15, overrides.workDays ?? '1,2,3,4,5')
    .run();
  return Number(r.meta.last_row_id);
}

export async function seedUser(
  opts: { role?: string; email?: string; status?: string; password?: string; createdAt?: string } = {}
): Promise<number> {
  const email = opts.email ?? `user${Math.random().toString(36).slice(2)}@example.com`;
  const hash = opts.password ? await hashPassword(opts.password) : null;
  const r = await testEnv.DB.prepare(
    `INSERT INTO users (email, full_name, role, status, password_hash, created_at) VALUES (?, 'Test User', ?, ?, ?, ?)`
  )
    .bind(email, opts.role ?? 'employee', opts.status ?? 'active', hash, opts.createdAt ?? '2020-01-01 00:00:00')
    .run();
  return Number(r.meta.last_row_id);
}

export async function cookieFor(userId: number, role = 'employee'): Promise<string> {
  const token = await createSession(userId, `u${userId}@example.com`, role, testEnv.JWT_SECRET);
  return `auth_token=${token}`;
}

export async function api(path: string, init: RequestInit & { cookie?: string; origin?: string } = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set('Cookie', init.cookie);
  if (init.origin) headers.set('Origin', init.origin);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return exports.default.fetch(new Request(`http://example.com${path}`, { ...init, headers }));
}

export const meta = { ip: '203.0.113.7', deviceInfo: 'vitest', channel: 'web', requestId: 'req-test' };

/** Vietnam local (UTC+7) wall clock to a UTC ISO instant, so each case reads like the spec. */
export function vn(date: string, hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMinutes(h * 60 + m - 7 * 60);
  return d.toISOString();
}
