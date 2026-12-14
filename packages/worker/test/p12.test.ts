import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, both, cookieFor, reauthCookieFor, seedShift, seedUser, testEnv, totpReauthCookieFor, vn, meta } from './helpers';
import { closeDay } from '../src/jobs/close-day';
import { checkIn, checkOut } from '../src/services/attendance';
import { SCHEDULE_PRESETS } from '../src/domain/schedule';

const json = async <T = Record<string, unknown>>(res: Response): Promise<T> => (await res.json()) as T;
const send = (method: string, path: string, cookie: string | undefined, body: unknown) =>
  api(path, { method, cookie, body: JSON.stringify(body) });

beforeEach(async () => {
  await seedShift();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-16T03:00:00Z')); // Wed 16 Dec 2026, 10:00 in Vietnam
});

afterEach(() => {
  vi.useRealTimers();
});

async function admin() {
  const id = await seedUser({ role: 'admin' });
  return { id, session: await cookieFor(id, 'admin') };
}

async function setSchedule(effective_from: string, days: string[], alt_anchor?: string) {
  const a = await admin();
  const res = await send('POST', '/api/admin/settings/work-schedules', both(a.session, await totpReauthCookieFor(a.id)), { effective_from, days, alt_anchor });
  expect(res.status).toBe(201);
}

describe('company settings', () => {
  it('HR and Directors can read them, staff cannot', async () => {
    const hr = await seedUser({ role: 'hr' });
    const res = await api('/api/admin/settings', { cookie: await cookieFor(hr, 'hr') });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ cutoff_day: 'eom', schedules: [], fallback_work_days: [1, 2, 3, 4, 5], earliest_schedule_date: '2026-12-16' });
    const d = await seedUser({ role: 'director' });
    expect((await api('/api/admin/settings', { cookie: await cookieFor(d, 'director') })).status).toBe(200);
    const e = await seedUser();
    expect((await api('/api/admin/settings', { cookie: await cookieFor(e) })).status).toBe(403);
  });

  it('only admin changes the cutoff day, and only after the authenticator code', async () => {
    const a = await admin();
    expect((await send('PUT', '/api/admin/settings/cutoff', a.session, { cutoff_day: 25 })).status).toBe(403);
    const email = await send('PUT', '/api/admin/settings/cutoff', both(a.session, await reauthCookieFor(a.id)), { cutoff_day: 25 });
    expect(email.status).toBe(403);
    expect(await json(email)).toMatchObject({ code: 'totp_reauth_required' });
    const hr = await seedUser({ role: 'hr' });
    expect((await send('PUT', '/api/admin/settings/cutoff', both(await cookieFor(hr, 'hr'), await totpReauthCookieFor(hr)), { cutoff_day: 25 })).status).toBe(403);

    const ok = await send('PUT', '/api/admin/settings/cutoff', both(a.session, await totpReauthCookieFor(a.id)), { cutoff_day: 25 });
    expect(ok.status).toBe(200);
    expect(await json(ok)).toMatchObject({ cutoff_day: 25 });
    expect((await send('PUT', '/api/admin/settings/cutoff', both(a.session, await totpReauthCookieFor(a.id)), { cutoff_day: 29 })).status).toBe(400);

    const log = await testEnv.DB.prepare(`SELECT actor_id, before_json, after_json FROM audit_log WHERE action = 'cutoff_changed'`).all();
    expect(log.results).toHaveLength(1);
    expect(log.results[0]).toMatchObject({ actor_id: a.id });
  });

  it('a new work week cannot start on a day that is already closed', async () => {
    await testEnv.DB.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES ('last_day_closed', '2026-12-15', '2026-12-15')`).run();
    const a = await admin();
    const cookie = both(a.session, await totpReauthCookieFor(a.id));
    const early = await send('POST', '/api/admin/settings/work-schedules', cookie, { effective_from: '2026-12-15', days: SCHEDULE_PRESETS.mon_sat });
    expect(early.status).toBe(400);
    const ok = await send('POST', '/api/admin/settings/work-schedules', cookie, { effective_from: '2026-12-16', days: SCHEDULE_PRESETS.mon_sat });
    expect(ok.status).toBe(201);
    expect((await json<{ schedules: unknown[] }>(ok)).schedules).toHaveLength(1);
    // Alternating Saturdays need a reference week.
    const noAnchor = await send('POST', '/api/admin/settings/work-schedules', cookie, { effective_from: '2026-12-21', days: SCHEDULE_PRESETS.sat_alternate });
    expect(noAnchor.status).toBe(400);
    const audit = await testEnv.DB.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'work_schedule_set'`).first<{ n: number }>();
    expect(audit?.n).toBe(1);
  });
});

describe('the work week drives attendance', () => {
  it('Saturday mornings: Saturday counts, Sunday does not, and leaving at 12:00 is not early', async () => {
    await setSchedule('2026-12-16', SCHEDULE_PRESETS.sat_morning);
    const u = await seedUser();
    expect((await closeDay(testEnv, '2026-12-19')).absentCreated).toBe(2); // the admin and u
    expect((await closeDay(testEnv, '2026-12-20')).absentCreated).toBe(0);

    await checkIn(testEnv, u, meta, vn('2026-12-26', '08:30'));
    await checkOut(testEnv, u, meta, vn('2026-12-26', '11:30'));
    const day = await testEnv.DB.prepare(`SELECT early_minutes FROM attendance_days WHERE user_id = ? AND date = '2026-12-26'`).bind(u).first<{ early_minutes: number }>();
    expect(day?.early_minutes).toBe(30);
  });

  it('alternating Saturdays: work one Saturday, off the next', async () => {
    await setSchedule('2026-12-16', SCHEDULE_PRESETS.sat_alternate, '2026-12-19');
    expect((await closeDay(testEnv, '2026-12-19')).absentCreated).toBe(1);
    expect((await closeDay(testEnv, '2026-12-26')).absentCreated).toBe(0);
  });

  it('days before the first work week keep the old Monday to Friday', async () => {
    await setSchedule('2026-12-16', SCHEDULE_PRESETS.mon_sat);
    await seedUser();
    expect((await closeDay(testEnv, '2026-12-12')).absentCreated).toBe(0);
  });
});

describe('attendance statistics', () => {
  async function org() {
    const acc = Number((await testEnv.DB.prepare(`INSERT INTO departments (name, code) VALUES ('Kế toán', 'ACC')`).run()).meta.last_row_id);
    const it = Number((await testEnv.DB.prepare(`INSERT INTO departments (name, code) VALUES ('CNTT', 'IT')`).run()).meta.last_row_id);
    const mgr = await seedUser({ role: 'manager', name: 'Quản lý' });
    const accStaff = await seedUser({ name: 'An' });
    const report = await seedUser({ name: 'Bình', managerId: mgr });
    const other = await seedUser({ name: 'Chi' });
    const dir = await seedUser({ role: 'director', name: 'Giám đốc' });
    const setDept = (id: number, dept: number) => testEnv.DB.prepare('UPDATE users SET dept_id = ? WHERE id = ?').bind(dept, id).run();
    await setDept(mgr, acc); await setDept(accStaff, acc); await setDept(report, it); await setDept(other, it);
    await testEnv.DB.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES ('last_day_closed', '2026-12-15', '2026-12-15')`).run();
    await testEnv.DB.prepare(`INSERT INTO attendance_days (user_id, date, status, late_minutes, early_minutes) VALUES (?, '2026-12-14', 'late', 25, 0), (?, '2026-12-15', 'absent', 0, 0)`).bind(accStaff, accStaff).run();
    return { mgr, accStaff, report, other, dir };
  }

  type Stats = { through: string | null; start: string; scope: string; departments: { name: string | null; rows: { user_id: number; late_minutes: number; absent_days: number; standard_days: number }[] }[] };

  it('a Director sees every department, counted up to the last closed day', async () => {
    const o = await org();
    const res = await api('/api/stats/attendance?month=2026-12', { cookie: await cookieFor(o.dir, 'director') });
    expect(res.status).toBe(200);
    const s = await json<Stats>(res);
    expect(s).toMatchObject({ through: '2026-12-15', start: '2026-12-01', scope: 'all' });
    expect(s.departments.map((d) => d.name)).toEqual(['CNTT', 'Kế toán', null]);
    const an = s.departments[1].rows.find((r) => r.user_id === o.accStaff)!;
    expect(an).toMatchObject({ late_minutes: 25, absent_days: 1, standard_days: 11 });
  });

  it('a manager sees their own department and their direct reports only', async () => {
    const o = await org();
    const s = await json<Stats>(await api('/api/stats/attendance?month=2026-12', { cookie: await cookieFor(o.mgr, 'manager') }));
    expect(s.scope).toBe('department');
    const ids = s.departments.flatMap((d) => d.rows.map((r) => r.user_id)).sort((a, b) => a - b);
    expect(ids).toEqual([o.mgr, o.accStaff, o.report].sort((a, b) => a - b));
  });

  it('staff cannot open it', async () => {
    const o = await org();
    expect((await api('/api/stats/attendance', { cookie: await cookieFor(o.other) })).status).toBe(403);
    expect((await api('/api/stats/attendance.csv', { cookie: await cookieFor(o.other) })).status).toBe(403);
  });

  it('follows the cutoff day: with 25, December runs from 26 November', async () => {
    const o = await org();
    await testEnv.DB.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES ('period_cutoff_day', '25', '2026-12-16')`).run();
    const s = await json<Stats & { end: string }>(await api('/api/stats/attendance?month=2026-12', { cookie: await cookieFor(o.dir, 'director') }));
    expect(s).toMatchObject({ start: '2026-11-26', end: '2026-12-25', through: '2026-12-15' });
  });

  it('downloads as CSV in Vietnamese, one line per person', async () => {
    const o = await org();
    const res = await api('/api/stats/attendance.csv?month=2026-12', { cookie: await cookieFor(o.dir, 'director') });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Disposition')).toContain('attendance-2026-12.csv');
    const text = await res.text();
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const lines = text.trim().split(/\r?\n/);
    expect(lines).toHaveLength(1 + 5);
    expect(text).toContain('Kế toán');
    expect(text).toContain('Chưa có phòng ban');
  });
});
