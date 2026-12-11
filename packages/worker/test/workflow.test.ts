import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, both, cookieFor, reauthCookieFor, seedShift, seedUser, testEnv } from './helpers';
import { sendApprovalReminders } from '../src/jobs/reminders';
import { closeDay } from '../src/jobs/close-day';
import { encryptSecret } from '../src/lib/crypto';

interface SentMail { to: string; subject: string; text: string }
let sent: SentMail[] = [];

beforeEach(async () => {
  sent = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://api.brevo.com/')) {
      const body = JSON.parse(String(init?.body)) as { to: { email: string }[]; subject: string; textContent: string };
      sent.push({ to: body.to[0].email, subject: body.subject, text: body.textContent });
      return new Response('{"messageId":"x"}', { status: 201 });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  await seedShift();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-16T03:00:00Z')); // Wed 16 Dec 2026, 10:00 in Vietnam
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const post = (path: string, cookie: string | undefined, body: unknown = {}) =>
  api(path, { method: 'POST', cookie, body: JSON.stringify(body) });
const json = async <T = Record<string, unknown>>(res: Response): Promise<T> => (await res.json()) as T;
const codeIn = (mail: SentMail): string => /\b(\d{6})\b/.exec(mail.subject)![1];
const sessionCookieFrom = (res: Response): string | null => {
  const c = res.headers.getSetCookie().find((h) => h.startsWith('auth_token='));
  return c ? c.split(';')[0] : null;
};

describe('email code sign-in', () => {
  it('sends a code to a known address and signs in with it', async () => {
    await seedUser({ email: 'Lan@Example.com' });
    const res = await post('/api/auth/otp/request', undefined, { email: ' lan@example.com ' });
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('Lan@Example.com');

    const ok = await post('/api/auth/otp/verify', undefined, { email: 'LAN@example.com', code: codeIn(sent[0]) });
    expect(ok.status).toBe(200);
    expect(await json(ok)).toMatchObject({ user: { email: 'Lan@Example.com' } });
    const cookie = sessionCookieFrom(ok)!;
    expect((await api('/api/auth/me', { cookie })).status).toBe(200);

    // A code works once.
    const again = await post('/api/auth/otp/verify', undefined, { email: 'lan@example.com', code: codeIn(sent[0]) });
    expect(again.status).toBe(401);
  });

  it('answers an unknown address exactly like a known one, and sends nothing', async () => {
    const res = await post('/api/auth/otp/request', undefined, { email: 'nobody@example.com' });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ status: 'sent' });
    expect(sent).toHaveLength(0);
    const verify = await post('/api/auth/otp/verify', undefined, { email: 'nobody@example.com', code: '000000' });
    expect(verify.status).toBe(401);
  });

  it('does not send to a deactivated account', async () => {
    await seedUser({ email: 'gone@example.com', status: 'inactive' });
    await post('/api/auth/otp/request', undefined, { email: 'gone@example.com' });
    expect(sent).toHaveLength(0);
  });

  it('allows 3 codes per address in 15 minutes', async () => {
    await seedUser({ email: 'a@example.com' });
    for (let i = 0; i < 3; i++) expect((await post('/api/auth/otp/request', undefined, { email: 'a@example.com' })).status).toBe(200);
    const fourth = await post('/api/auth/otp/request', undefined, { email: 'a@example.com' });
    expect(fourth.status).toBe(429);
    vi.setSystemTime(new Date('2026-12-16T03:16:00Z'));
    expect((await post('/api/auth/otp/request', undefined, { email: 'a@example.com' })).status).toBe(200);
  });

  it('locks a code after 5 wrong tries, even if the right one comes next', async () => {
    await seedUser({ email: 'b@example.com' });
    await post('/api/auth/otp/request', undefined, { email: 'b@example.com' });
    const right = codeIn(sent[0]);
    const wrong = right === '111111' ? '222222' : '111111';
    for (let i = 0; i < 5; i++) expect((await post('/api/auth/otp/verify', undefined, { email: 'b@example.com', code: wrong })).status).toBe(401);
    expect((await post('/api/auth/otp/verify', undefined, { email: 'b@example.com', code: right })).status).toBe(401);
  });

  it('expires a code after 5 minutes', async () => {
    await seedUser({ email: 'c@example.com' });
    await post('/api/auth/otp/request', undefined, { email: 'c@example.com' });
    vi.setSystemTime(new Date('2026-12-16T03:05:01Z'));
    expect((await post('/api/auth/otp/verify', undefined, { email: 'c@example.com', code: codeIn(sent[0]) })).status).toBe(401);
  });

  it('asks for the authenticator code next when the account has TOTP on', async () => {
    const id = await seedUser({ email: 'd@example.com' });
    const secret = await encryptSecret('JBSWY3DPEHPK3PXP', testEnv.TOTP_ENCRYPTION_KEY);
    await testEnv.DB.prepare('UPDATE users SET totp_secret = ?, totp_enabled = 1 WHERE id = ?').bind(secret, id).run();
    await post('/api/auth/otp/request', undefined, { email: 'd@example.com' });
    const res = await post('/api/auth/otp/verify', undefined, { email: 'd@example.com', code: codeIn(sent[0]) });
    expect(await json(res)).toEqual({ status: 'totp_required' });
    expect(sessionCookieFrom(res)).toBeNull();
  });

  it('gives admin and HR a 12-hour session, others 7 days', async () => {
    await seedUser({ email: 'hr@example.com', role: 'hr' });
    await post('/api/auth/otp/request', undefined, { email: 'hr@example.com' });
    const res = await post('/api/auth/otp/verify', undefined, { email: 'hr@example.com', code: codeIn(sent[0]) });
    expect(res.headers.getSetCookie().find((h) => h.startsWith('auth_token='))).toContain('Max-Age=43200');
  });

  it('confirms a sensitive action with a fresh emailed code', async () => {
    const id = await seedUser({ email: 'e@example.com', role: 'hr' });
    const cookie = await cookieFor(id, 'hr');
    await post('/api/auth/reauth/request', cookie);
    const res = await post('/api/auth/reauth/verify', cookie, { code: codeIn(sent[0]) });
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie().some((h) => h.startsWith('reauth='))).toBe(true);
  });
});

describe('sessions follow the account', () => {
  it('a deactivated account is signed out at once', async () => {
    const id = await seedUser();
    const cookie = await cookieFor(id);
    expect((await api('/api/requests', { cookie })).status).toBe(200);
    await testEnv.DB.prepare("UPDATE users SET status = 'inactive' WHERE id = ?").bind(id).run();
    expect((await api('/api/requests', { cookie })).status).toBe(401);
  });

  it('someone promoted to HR must sign in again for a short session', async () => {
    const id = await seedUser();
    const cookie = await cookieFor(id); // 7-day token
    await testEnv.DB.prepare("UPDATE users SET role = 'hr' WHERE id = ?").bind(id).run();
    expect((await api('/api/requests', { cookie })).status).toBe(401);
  });
});

describe('requests and approval', () => {
  let boss: number, manager: number, staff: number, hr: number;
  let bossC: string, managerC: string, staffC: string, hrC: string;

  beforeEach(async () => {
    boss = await seedUser({ role: 'manager', name: 'Boss' });
    manager = await seedUser({ role: 'manager', managerId: boss, name: 'Manager' });
    staff = await seedUser({ managerId: manager, hireDate: '2020-03-01', name: 'Staff' }); // 13 days in 2026
    hr = await seedUser({ role: 'hr', name: 'HR' });
    [bossC, managerC, staffC, hrC] = await Promise.all([
      cookieFor(boss, 'manager'), cookieFor(manager, 'manager'), cookieFor(staff), cookieFor(hr, 'hr'),
    ]);
  });

  const balance = async (cookie: string) => (await json<{ annual: { available: number; pending: number } }>(await api('/api/requests/balance', { cookie }))).annual;

  it('annual leave: request, manager approves, balance goes down', async () => {
    expect(await balance(staffC)).toMatchObject({ available: 13, pending: 0 });
    // Mon 21 – Tue 22 Dec = 2 working days
    const created = await post('/api/requests', staffC, { kind: 'leave', leave_type: 'annual', start_date: '2026-12-21', end_date: '2026-12-22', reason: 'Family' });
    expect(created.status).toBe(201);
    const req = await json<{ id: number; days: number; status: string }>(created);
    expect(req).toMatchObject({ days: 2, status: 'pending' });
    expect(await balance(staffC)).toMatchObject({ available: 13, pending: 2 });

    const inbox = await json<{ id: number }[]>(await api('/api/requests/inbox', { cookie: managerC }));
    expect(inbox.map((r) => r.id)).toEqual([req.id]);
    expect(await json<unknown[]>(await api('/api/requests/inbox', { cookie: bossC }))).toEqual([]);
    expect(await json<unknown[]>(await api('/api/requests/inbox', { cookie: hrC }))).toEqual([]);

    expect((await post(`/api/requests/${req.id}/approve`, staffC)).status).toBe(403); // own request
    expect((await post(`/api/requests/${req.id}/approve`, bossC)).status).toBe(403); // not the direct manager
    expect((await post(`/api/requests/${req.id}/approve`, hrC)).status).toBe(403);

    const ok = await post(`/api/requests/${req.id}/approve`, managerC, { note: 'OK' });
    expect(ok.status).toBe(200);
    expect(await json(ok)).toMatchObject({ status: 'approved', decided_by: manager });
    expect(await balance(staffC)).toMatchObject({ available: 11, pending: 0 });
    expect((await post(`/api/requests/${req.id}/approve`, managerC)).status).toBe(409);
  });

  it('refuses annual leave beyond the balance, counting pending requests', async () => {
    const big = await post('/api/requests', staffC, { kind: 'leave', leave_type: 'annual', start_date: '2026-12-01', end_date: '2026-12-18' }); // 14 days
    expect(big.status).toBe(409);
    expect(await json(big)).toMatchObject({ code: 'insufficient_balance' });
    expect((await post('/api/requests', staffC, { kind: 'leave', leave_type: 'annual', start_date: '2026-12-07', end_date: '2026-12-18' })).status).toBe(201); // 10
    expect((await post('/api/requests', staffC, { kind: 'leave', leave_type: 'annual', start_date: '2026-12-28', end_date: '2026-12-31' })).status).toBe(409); // 4 > 3 left
  });

  it('sick leave needs no balance; a weekend-only range is refused', async () => {
    expect((await post('/api/requests', staffC, { kind: 'leave', leave_type: 'sick', start_date: '2026-12-01', end_date: '2026-12-31' })).status).toBe(201);
    const weekend = await post('/api/requests', staffC, { kind: 'leave', leave_type: 'sick', start_date: '2026-12-19', end_date: '2026-12-20' });
    expect(await json(weekend)).toMatchObject({ code: 'no_working_days' });
  });

  it('holidays are not counted as leave days', async () => {
    await post('/api/admin/holidays', hrC, { date: '2026-12-24', name: 'Company day' });
    const res = await json<{ days: number }>(await post('/api/requests', staffC, { kind: 'leave', leave_type: 'annual', start_date: '2026-12-21', end_date: '2026-12-25' }));
    expect(res.days).toBe(4);
  });

  it('the requester cancels a pending request; an approved one only HR can revoke, with a fresh check', async () => {
    const r1 = await json<{ id: number }>(await post('/api/requests', staffC, { kind: 'leave', leave_type: 'annual', start_date: '2026-12-21', end_date: '2026-12-21' }));
    expect(await json(await post(`/api/requests/${r1.id}/cancel`, staffC))).toMatchObject({ status: 'cancelled' });

    const r2 = await json<{ id: number }>(await post('/api/requests', staffC, { kind: 'leave', leave_type: 'annual', start_date: '2026-12-22', end_date: '2026-12-23' }));
    await post(`/api/requests/${r2.id}/approve`, managerC);
    expect(await balance(staffC)).toMatchObject({ available: 11 });
    expect((await post(`/api/requests/${r2.id}/cancel`, staffC)).status).toBe(409);
    expect((await post(`/api/requests/${r2.id}/revoke`, managerC, { note: 'x' })).status).toBe(403);
    const noCheck = await post(`/api/requests/${r2.id}/revoke`, hrC, { note: 'Plans changed' });
    expect(await json(noCheck)).toMatchObject({ code: 'reauth_required' });

    const revoked = await post(`/api/requests/${r2.id}/revoke`, both(hrC, await reauthCookieFor(hr)), { note: 'Plans changed' });
    expect(await json(revoked)).toMatchObject({ status: 'cancelled' });
    expect(await balance(staffC)).toMatchObject({ available: 13 });
    const { results } = await testEnv.DB.prepare('SELECT kind, amount FROM balance_ledger WHERE request_id = ? ORDER BY id').bind(r2.id).all();
    expect(results).toEqual([{ kind: 'request', amount: -2 }, { kind: 'reversal', amount: 2 }]);
  });

  it('a late arrival older than 3 working days goes to HR, not the manager', async () => {
    const late = await json<{ id: number; needs_hr: number }>(await post('/api/requests', staffC, { kind: 'late_arrival', start_date: '2026-12-10', minutes: 20 }));
    expect(late.needs_hr).toBe(1); // Thu 10 -> Wed 16 is 4 working days
    expect((await post(`/api/requests/${late.id}/approve`, managerC)).status).toBe(403);
    expect((await json<{ id: number }[]>(await api('/api/requests/inbox', { cookie: hrC }))).map((r) => r.id)).toEqual([late.id]);
    expect((await post(`/api/requests/${late.id}/approve`, hrC)).status).toBe(200);
    const recent = await json<{ needs_hr: number }>(await post('/api/requests', staffC, { kind: 'late_arrival', start_date: '2026-12-11', minutes: 20 }));
    expect(recent.needs_hr).toBe(0);
  });

  it('HR decides for people with no manager, but never their own', async () => {
    const lone = await seedUser({ name: 'Lone' });
    const r = await json<{ id: number }>(await post('/api/requests', await cookieFor(lone), { kind: 'early_leave', start_date: '2026-12-16', minutes: 30 }));
    expect((await post(`/api/requests/${r.id}/approve`, hrC)).status).toBe(200);
    const own = await json<{ id: number }>(await post('/api/requests', hrC, { kind: 'early_leave', start_date: '2026-12-16', minutes: 30 }));
    expect((await post(`/api/requests/${own.id}/approve`, hrC)).status).toBe(403);
  });

  it('batch approval takes only late/early requests of 60 minutes or less', async () => {
    const a = await json<{ id: number }>(await post('/api/requests', staffC, { kind: 'late_arrival', start_date: '2026-12-15', minutes: 30 }));
    const b = await json<{ id: number }>(await post('/api/requests', staffC, { kind: 'early_leave', start_date: '2026-12-16', minutes: 90 }));
    const c = await json<{ id: number }>(await post('/api/requests', staffC, { kind: 'leave', leave_type: 'sick', start_date: '2026-12-17' }));
    const res = await json<{ approved: number[]; skipped: { id: number; reason: string }[] }>(
      await post('/api/requests/batch-approve', managerC, { ids: [a.id, b.id, c.id] })
    );
    expect(res.approved).toEqual([a.id]);
    expect(res.skipped).toEqual([{ id: b.id, reason: 'not_batchable' }, { id: c.id, reason: 'not_batchable' }]);
  });

  it('approved make-up time is credited to the month it was worked', async () => {
    const m = await json<{ id: number }>(await post('/api/requests', staffC, { kind: 'makeup', start_date: '2026-12-15', minutes: 45 }));
    await post(`/api/requests/${m.id}/approve`, managerC);
    const b = await json<{ makeup_minutes_this_month: number }>(await api('/api/requests/balance', { cookie: staffC }));
    expect(b.makeup_minutes_this_month).toBe(45);
  });

  it('records where a request came from', async () => {
    const r = await json<{ id: number }>(
      await api('/api/requests', { method: 'POST', cookie: staffC, body: JSON.stringify({ kind: 'late_arrival', start_date: '2026-12-16', minutes: 10 }), headers: { 'CF-Connecting-IP': '198.51.100.4', 'User-Agent': 'phone' } })
    );
    const row = await testEnv.DB.prepare('SELECT ip, device_info, channel FROM requests WHERE id = ?').bind(r.id).first();
    expect(row).toEqual({ ip: '198.51.100.4', device_info: 'phone', channel: 'web' });
  });

  it('the balance ledger cannot be edited or deleted', async () => {
    await testEnv.DB.prepare("INSERT INTO balance_ledger (user_id, account, bucket, amount, kind, created_at) VALUES (?, 'annual_leave', '2026', 1, 'adjustment', 'x')").bind(staff).run();
    await expect(testEnv.DB.prepare('UPDATE balance_ledger SET amount = 5').run()).rejects.toThrow(/append-only/);
    await expect(testEnv.DB.prepare('DELETE FROM balance_ledger').run()).rejects.toThrow(/append-only/);
  });

  it('HR enters an opening balance with a fresh check; it replaces the computed days', async () => {
    const entry = { account: 'annual_leave', year: 2026, kind: 'opening', amount: 4.5, note: 'From the old spreadsheet' };
    expect((await post(`/api/admin/users/${staff}/balance-entries`, hrC, entry)).status).toBe(403);
    expect((await post(`/api/admin/users/${staff}/balance-entries`, both(await cookieFor(boss, 'manager'), await reauthCookieFor(boss)), entry)).status).toBe(403);
    const res = await post(`/api/admin/users/${staff}/balance-entries`, both(hrC, await reauthCookieFor(hr)), entry);
    expect(res.status).toBe(201);
    expect(await balance(staffC)).toMatchObject({ available: 4.5 });
    const half = await post(`/api/admin/users/${staff}/balance-entries`, both(hrC, await reauthCookieFor(hr)), { ...entry, amount: 0.3 });
    expect(half.status).toBe(400);
  });
});

describe('staff management', () => {
  let admin: number, hr: number;
  let adminC: string, hrC: string;
  beforeEach(async () => {
    admin = await seedUser({ role: 'admin' });
    hr = await seedUser({ role: 'hr' });
    adminC = await cookieFor(admin, 'admin');
    hrC = await cookieFor(hr, 'hr');
  });

  it('HR adds an employee with their manager and hire date; nobody else below HR can', async () => {
    const res = await post('/api/admin/users', hrC, { email: 'new@example.com', full_name: 'New Person', manager_id: hr, hire_date: '2026-12-01' });
    expect(res.status).toBe(201);
    const u = await json<Record<string, unknown>>(res);
    expect(u).toMatchObject({ role: 'employee', manager_id: hr, hire_date: '2026-12-01' });
    expect(u).not.toHaveProperty('password_hash');
    expect((await post('/api/admin/users', await cookieFor(await seedUser({ role: 'manager' }), 'manager'), { email: 'x@example.com', full_name: 'X' })).status).toBe(403);
    expect((await post('/api/admin/users', hrC, { email: 'NEW@example.com', full_name: 'Dup' })).status).toBe(409);
  });

  it('only admin gives roles, and only with a fresh check', async () => {
    expect((await post('/api/admin/users', hrC, { email: 'm@example.com', full_name: 'M', role: 'manager' })).status).toBe(403);
    const target = await seedUser();
    const patch = (cookie: string, body: unknown) => api(`/api/admin/users/${target}`, { method: 'PATCH', cookie, body: JSON.stringify(body) });
    expect((await patch(hrC, { role: 'manager' })).status).toBe(403);
    expect(await json(await patch(adminC, { role: 'manager' }))).toMatchObject({ code: 'reauth_required' });
    expect(await json(await patch(both(adminC, await reauthCookieFor(admin)), { role: 'manager' }))).toMatchObject({ role: 'manager' });
    expect((await patch(hrC, { full_name: 'Renamed', phone: '0900' })).status).toBe(200);
  });

  it('refuses a management line that loops', async () => {
    const a = await seedUser();
    const b = await seedUser({ managerId: a });
    const res = await api(`/api/admin/users/${a}`, { method: 'PATCH', cookie: hrC, body: JSON.stringify({ manager_id: b }) });
    expect(res.status).toBe(400);
  });

  it('only admin adds a leave policy version, with a fresh check', async () => {
    const policy = { effective_from: '2027-01-01', annual_days: 14, seniority_step_years: 5, seniority_bonus_days: 1, carry_over_months: 3 };
    expect((await post('/api/admin/leave-policies', both(hrC, await reauthCookieFor(hr)), policy)).status).toBe(403);
    expect((await post('/api/admin/leave-policies', adminC, policy)).status).toBe(403);
    const res = await post('/api/admin/leave-policies', both(adminC, await reauthCookieFor(admin)), policy);
    expect(res.status).toBe(201);
    expect((await json<unknown[]>(res)).length).toBe(2);
  });

  it('every change lands in the audit log', async () => {
    await post('/api/admin/users', hrC, { email: 'aud@example.com', full_name: 'Aud' });
    await post('/api/admin/holidays', hrC, { date: '2027-01-01', name: 'New Year' });
    const { results } = await testEnv.DB.prepare("SELECT action FROM audit_log WHERE actor_id = ? ORDER BY id").bind(hr).all<{ action: string }>();
    expect(results.map((r) => r.action)).toEqual(['user_created', 'holiday_set']);
  });
});

describe('approval reminders', () => {
  it('sends one digest per approver, escalates after 2 working days, and never approves', async () => {
    const boss = await seedUser({ role: 'manager', email: 'boss@example.com' });
    const manager = await seedUser({ role: 'manager', managerId: boss, email: 'mgr@example.com' });
    const staff = await seedUser({ managerId: manager, name: 'Staff' });
    vi.setSystemTime(new Date('2026-12-14T03:00:00Z')); // Mon
    await post('/api/requests', await cookieFor(staff), { kind: 'late_arrival', start_date: '2026-12-14', minutes: 10 });

    const tue = await sendApprovalReminders(testEnv, Date.parse('2026-12-15T01:30:00Z'));
    expect(tue).toMatchObject({ digests: 1, escalations: 0 });
    expect(sent.map((m) => m.to)).toEqual(['mgr@example.com']);
    expect(sent[0].text).toContain('Staff: Late arrival, 2026-12-14, 10 min');

    sent = [];
    const wed = await sendApprovalReminders(testEnv, Date.parse('2026-12-16T01:30:00Z'));
    expect(wed).toMatchObject({ digests: 1, escalations: 1 });
    expect(sent.map((m) => m.to).sort()).toEqual(['boss@example.com', 'mgr@example.com']);

    sent = [];
    expect(await sendApprovalReminders(testEnv, Date.parse('2026-12-16T01:35:00Z'))).toMatchObject({ digests: 0, escalations: 0 });
    expect(sent).toHaveLength(0);

    expect(await sendApprovalReminders(testEnv, Date.parse('2026-12-19T01:30:00Z'))).toMatchObject({ skipped: 'not_working_day' });
    const status = await testEnv.DB.prepare('SELECT status FROM requests').first();
    expect(status).toEqual({ status: 'pending' });
  });

  it('sends nothing when nothing is waiting', async () => {
    expect(await sendApprovalReminders(testEnv, Date.parse('2026-12-16T01:30:00Z'))).toMatchObject({ digests: 0 });
    expect(sent).toHaveLength(0);
  });
});

describe('closing a day with leave and holidays', () => {
  it('approved full-day leave is recorded as leave, and a holiday creates no absences', async () => {
    const manager = await seedUser({ role: 'manager' });
    const staff = await seedUser({ managerId: manager });
    const other = await seedUser();
    const r = await json<{ id: number }>(await post('/api/requests', await cookieFor(staff), { kind: 'leave', leave_type: 'sick', start_date: '2026-12-15' }));
    await post(`/api/requests/${r.id}/approve`, await cookieFor(manager, 'manager'));
    const res = await closeDay(testEnv, '2026-12-15');
    expect(res).toMatchObject({ leaveCreated: 1, absentCreated: 2 });
    const row = await testEnv.DB.prepare("SELECT status FROM attendance_days WHERE user_id = ? AND date = '2026-12-15'").bind(staff).first();
    expect(row).toEqual({ status: 'leave' });
    void other;

    await testEnv.DB.prepare("INSERT INTO holidays (date, name, created_at) VALUES ('2026-12-24', 'Day off', 'x')").run();
    expect(await closeDay(testEnv, '2026-12-24')).toMatchObject({ absentCreated: 0, leaveCreated: 0 });
  });
});
