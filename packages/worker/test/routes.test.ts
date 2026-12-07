import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, cookieFor, seedShift, seedUser, testEnv } from './helpers';
import * as auditRepo from '../src/db/audit.repo';

afterEach(() => vi.useRealTimers());

describe('cross-cutting', () => {
  it('unauthenticated requests get a 401 with the standard error shape', async () => {
    const res = await api('/api/attendance/today');
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string; code: string; requestId: string };
    expect(body).toMatchObject({ error: 'Unauthorized', code: 'unauthorized' });
    expect(body.requestId).toBe(res.headers.get('X-Request-Id'));
  });

  it('unknown routes return a JSON 404', async () => {
    const res = await api('/api/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: 'Not Found', code: 'not_found' });
  });

  it('CORS echoes an allowed origin and withholds others', async () => {
    const ok = await api('/api/health', { origin: 'http://localhost:5173' });
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    expect(ok.headers.get('Access-Control-Allow-Credentials')).toBe('true');
    const bad = await api('/api/health', { origin: 'https://evil.example' });
    expect(bad.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('answers preflight requests', async () => {
    const res = await api('/api/attendance/check-in', { method: 'OPTIONS', origin: 'http://localhost:5173', headers: { 'Access-Control-Request-Method': 'POST' } });
    expect(res.status).toBe(204);
  });

  it('never leaks internal error text on 500', async () => {
    const spy = vi.spyOn(auditRepo, 'list').mockRejectedValue(new Error('secret table detail'));
    const logs = vi.spyOn(console, 'error').mockImplementation(() => {});
    const hr = await seedUser({ role: 'hr' });
    const res = await api('/api/admin/audit-log', { cookie: await cookieFor(hr, 'hr') });
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain('secret table detail');
    expect(JSON.parse(text)).toMatchObject({ error: 'Internal Server Error', code: 'internal_error' });
    expect(logs).toHaveBeenCalled();
    spy.mockRestore();
    logs.mockRestore();
  });

  it('health reports liveness and the last closed day', async () => {
    let res = await api('/api/health');
    expect(await res.json()).toEqual({ status: 'ok', db: 'ok', last_day_closed: null });
    await testEnv.DB.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('last_day_closed', '2026-11-19', 'x')").run();
    res = await api('/api/health');
    expect(await res.json()).toMatchObject({ last_day_closed: '2026-11-19' });
  });
});

describe('attendance routes (Vietnam time)', () => {
  let cookie: string;
  beforeEach(async () => {
    await seedShift();
    cookie = await cookieFor(await seedUser());
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  it('check-in at 08:46 local (01:46 UTC) is late, and today reports the local date', async () => {
    vi.setSystemTime(new Date('2026-11-20T01:46:00Z'));
    expect((await api('/api/attendance/check-in', { method: 'POST', cookie })).status).toBe(200);
    const today = (await (await api('/api/attendance/today', { cookie })).json()) as { record: { late_minutes: number; status: string }; work_date: string; shift: unknown };
    expect(today.work_date).toBe('2026-11-20');
    expect(today.record).toMatchObject({ late_minutes: 16, status: 'late' });
    expect(today.shift).toMatchObject({ start_time: '08:30' });
  });

  it('at 06:30 local the day is already the new local date', async () => {
    vi.setSystemTime(new Date('2026-11-19T23:30:00Z'));
    await api('/api/attendance/check-in', { method: 'POST', cookie });
    const today = (await (await api('/api/attendance/today', { cookie })).json()) as { work_date: string };
    expect(today.work_date).toBe('2026-11-20');
  });

  it('check-out before check-in is a 400 with a code', async () => {
    vi.setSystemTime(new Date('2026-11-20T10:30:00Z'));
    const res = await api('/api/attendance/check-out', { method: 'POST', cookie });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'no_check_in' });
  });

  it('full day: check-in then check-out returns minutes worked', async () => {
    vi.setSystemTime(new Date('2026-11-20T01:30:00Z'));
    await api('/api/attendance/check-in', { method: 'POST', cookie });
    vi.setSystemTime(new Date('2026-11-20T10:30:00Z'));
    const res = await api('/api/attendance/check-out', { method: 'POST', cookie });
    expect(await res.json()).toMatchObject({ success: true, totalWork: 480 });
  });

  it('history returns own days newest first and validates the range', async () => {
    vi.setSystemTime(new Date('2026-11-20T01:30:00Z'));
    await api('/api/attendance/check-in', { method: 'POST', cookie });
    vi.setSystemTime(new Date('2026-11-19T01:30:00Z'));
    await api('/api/attendance/check-in', { method: 'POST', cookie });

    const ok = (await (await api('/api/attendance?from=2026-11-01&to=2026-11-30', { cookie })).json()) as { items: { date: string }[] };
    expect(ok.items.map((i) => i.date)).toEqual(['2026-11-20', '2026-11-19']);

    for (const q of ['', '?from=2026-11-30&to=2026-11-01', '?from=2026-01-01&to=2026-12-31', '?from=2026-02-30&to=2026-03-01']) {
      const bad = await api(`/api/attendance${q}`, { cookie });
      expect(bad.status, q).toBe(400);
      expect(await bad.json()).toMatchObject({ code: 'validation_error' });
    }
  });

  it('history never returns another user\'s days', async () => {
    vi.setSystemTime(new Date('2026-11-20T01:30:00Z'));
    const other = await cookieFor(await seedUser());
    await api('/api/attendance/check-in', { method: 'POST', cookie: other });
    const mine = (await (await api('/api/attendance?from=2026-11-01&to=2026-11-30', { cookie })).json()) as { items: unknown[] };
    expect(mine.items).toHaveLength(0);
  });
});

describe('audit log API', () => {
  async function seedAudit(n: number) {
    for (let i = 1; i <= n; i++) {
      await auditRepo.write(testEnv, { actorId: i % 2 ? 1 : 2, action: `a${i}`, entity: i % 3 ? 'user' : 'auth', at: `2026-11-${String(10 + i).padStart(2, '0')}T05:00:00Z` });
    }
  }

  it('is restricted to admin and hr', async () => {
    const emp = await seedUser();
    const mgr = await seedUser({ role: 'manager' });
    expect((await api('/api/admin/audit-log', { cookie: await cookieFor(emp) })).status).toBe(403);
    expect((await api('/api/admin/audit-log', { cookie: await cookieFor(mgr, 'manager') })).status).toBe(403);
    const hr = await seedUser({ role: 'hr' });
    expect((await api('/api/admin/audit-log', { cookie: await cookieFor(hr, 'hr') })).status).toBe(200);
    const admin = await seedUser({ role: 'admin' });
    expect((await api('/api/admin/audit-log', { cookie: await cookieFor(admin, 'admin') })).status).toBe(200);
  });

  it('paginates newest first with before_id', async () => {
    await seedAudit(5);
    const cookie = await cookieFor(await seedUser({ role: 'hr' }), 'hr');
    const p1 = (await (await api('/api/admin/audit-log?limit=2', { cookie })).json()) as { items: { action: string }[]; next_before_id: number | null };
    expect(p1.items.map((i) => i.action)).toEqual(['a5', 'a4']);
    expect(p1.next_before_id).not.toBeNull();
    const p2 = (await (await api(`/api/admin/audit-log?limit=2&before_id=${p1.next_before_id}`, { cookie })).json()) as { items: { action: string }[] };
    expect(p2.items.map((i) => i.action)).toEqual(['a3', 'a2']);
    const last = (await (await api('/api/admin/audit-log?limit=10', { cookie })).json()) as { next_before_id: number | null };
    expect(last.next_before_id).toBeNull();
  });

  it('filters by entity, actor and local date range', async () => {
    await seedAudit(6);
    const cookie = await cookieFor(await seedUser({ role: 'hr' }), 'hr');
    const byEntity = (await (await api('/api/admin/audit-log?entity=auth', { cookie })).json()) as { items: { entity: string }[] };
    expect(byEntity.items.every((i) => i.entity === 'auth')).toBe(true);
    const byActor = (await (await api('/api/admin/audit-log?actor=2', { cookie })).json()) as { items: { actor_id: number }[] };
    expect(byActor.items.length).toBeGreaterThan(0);
    expect(byActor.items.every((i) => i.actor_id === 2)).toBe(true);
    // a1 = 11 Nov 05:00 UTC = 12:00 local; a2 = 12 Nov
    const range = (await (await api('/api/admin/audit-log?from=2026-11-12&to=2026-11-13', { cookie })).json()) as { items: { action: string }[] };
    expect(range.items.map((i) => i.action).sort()).toEqual(['a2', 'a3']);
  });

  it('rejects an oversized limit', async () => {
    const cookie = await cookieFor(await seedUser({ role: 'hr' }), 'hr');
    expect((await api('/api/admin/audit-log?limit=500', { cookie })).status).toBe(400);
  });
});

describe('timesheet and leave validation', () => {
  it('rejects malformed timesheet and leave bodies with validation_error', async () => {
    const cookie = await cookieFor(await seedUser());
    for (const [path, body] of [
      ['/api/timesheets', { project_id: 'x', date: '2026-11-20', hours: 1 }],
      ['/api/timesheets', { project_id: 1, date: '20/11/2026', hours: 1 }],
      ['/api/timesheets', { project_id: 1, date: '2026-11-20', hours: 0 }],
      ['/api/leave-requests', { type: 'holiday', start_datetime: '2026-11-20', end_datetime: '2026-11-21' }],
      ['/api/leave-requests', { type: 'annual', start_datetime: 'not-a-date', end_datetime: '2026-11-21' }],
    ] as const) {
      const res = await api(path, { method: 'POST', cookie, body: JSON.stringify(body) });
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'validation_error' });
    }
    const notJson = await api('/api/leave-requests', { method: 'POST', cookie, body: 'oops' });
    expect(await notJson.json()).toMatchObject({ code: 'invalid_json' });
  });

  it('keeps the rule that logged hours cannot exceed worked hours', async () => {
    await seedShift();
    const userId = await seedUser();
    const cookie = await cookieFor(userId);
    await testEnv.DB.prepare("INSERT INTO projects (code, name) VALUES ('P1', 'Project')").run();
    await testEnv.DB.prepare("INSERT INTO attendance_days (user_id, date, total_work_minutes) VALUES (?, '2026-11-20', 120)").bind(userId).run();
    const ok = await api('/api/timesheets', { method: 'POST', cookie, body: JSON.stringify({ project_id: 1, date: '2026-11-20', hours: 2 }) });
    expect(ok.status).toBe(200);
    const over = await api('/api/timesheets', { method: 'POST', cookie, body: JSON.stringify({ project_id: 1, date: '2026-11-20', hours: 0.5 }) });
    expect(over.status).toBe(400);
    expect(await over.json()).toMatchObject({ code: 'hours_exceed_worked' });
  });

  it('creates and lists leave requests for the caller only', async () => {
    const userId = await seedUser();
    const cookie = await cookieFor(userId);
    const other = await cookieFor(await seedUser());
    const res = await api('/api/leave-requests', { method: 'POST', cookie, body: JSON.stringify({ type: 'annual', start_datetime: '2026-12-01T00:00:00Z', end_datetime: '2026-12-02T00:00:00Z' }) });
    expect(res.status).toBe(200);
    expect(((await (await api('/api/leave-requests', { cookie })).json()) as unknown[]).length).toBe(1);
    expect(((await (await api('/api/leave-requests', { cookie: other })).json()) as unknown[]).length).toBe(0);
  });
});
