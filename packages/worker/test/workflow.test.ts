import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, both, totpReauthCookieFor, cookieFor, reauthCookieFor, seedShift, seedUser, testEnv } from './helpers';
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

  it('the email code is enough even when the account has an authenticator', async () => {
    const id = await seedUser({ email: 'd@example.com', role: 'director' });
    const secret = await encryptSecret('JBSWY3DPEHPK3PXP', testEnv.TOTP_ENCRYPTION_KEY);
    await testEnv.DB.prepare('UPDATE users SET totp_secret = ?, totp_enabled = 1 WHERE id = ?').bind(secret, id).run();
    await post('/api/auth/otp/request', undefined, { email: 'd@example.com' });
    const res = await post('/api/auth/otp/verify', undefined, { email: 'd@example.com', code: codeIn(sent[0]) });
    expect(await json(res)).toMatchObject({ user: { id } });
    expect(sessionCookieFrom(res)).not.toBeNull();
  });

  it('the sign-in email is in Vietnamese', async () => {
    await seedUser({ email: 'vi@example.com' });
    await post('/api/auth/otp/request', undefined, { email: 'vi@example.com' });
    expect(sent[0].subject).toMatch(/^Mã xác nhận: \d{6}$/);
    expect(sent[0].text).toContain('Mã hết hạn sau');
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
  // Two Directors (final decision), a manager who acknowledges, HR (no longer decides).
  let director: number, director2: number, manager: number, staff: number, hr: number;
  let directorC: string, director2C: string, managerC: string, staffC: string, hrC: string;

  beforeEach(async () => {
    director = await seedUser({ role: 'director', name: 'Director One' });
    director2 = await seedUser({ role: 'director', name: 'Director Two' });
    manager = await seedUser({ role: 'manager', name: 'Manager' });
    staff = await seedUser({ managerId: manager, hireDate: '2020-03-01', name: 'Staff' }); // 13 days in 2026
    hr = await seedUser({ role: 'hr', name: 'HR' });
    [directorC, director2C, managerC, staffC, hrC] = await Promise.all([
      cookieFor(director, 'director'), cookieFor(director2, 'director'), cookieFor(manager, 'manager'), cookieFor(staff), cookieFor(hr, 'hr'),
    ]);
  });

  const balance = async (cookie: string) => (await json<{ annual: { available: number; pending: number } }>(await api('/api/requests/balance', { cookie }))).annual;
  const inboxIds = async (cookie: string) => (await json<{ id: number }[]>(await api('/api/requests/inbox', { cookie }))).map((r) => r.id);
  const leave = async (cookie: string, start: string, end = start) =>
    json<{ id: number; days: number; status: string }>(await post('/api/requests', cookie, { kind: 'leave', leave_type: 'annual', start_date: start, end_date: end, reason: 'Family' }));

  it('annual leave: the manager acknowledges, a Director approves, the balance goes down', async () => {
    expect(await balance(staffC)).toMatchObject({ available: 13, pending: 0 });
    const req = await leave(staffC, '2026-12-21', '2026-12-22'); // Mon–Tue = 2 working days
    expect(req).toMatchObject({ days: 2, status: 'pending' });
    expect(await balance(staffC)).toMatchObject({ available: 13, pending: 2 });

    expect(await inboxIds(managerC)).toEqual([req.id]);
    expect(await inboxIds(directorC)).toEqual([req.id]);
    expect(await inboxIds(director2C)).toEqual([req.id]);
    expect(await inboxIds(hrC)).toEqual([]);

    // Only a Director decides.
    for (const c of [staffC, managerC, hrC]) expect((await post(`/api/requests/${req.id}/approve`, c)).status).toBe(403);

    // The manager acknowledges; only the direct manager, only once.
    expect((await post(`/api/requests/${req.id}/acknowledge`, directorC, { ack: 'acknowledged' })).status).toBe(403);
    const ack = await post(`/api/requests/${req.id}/acknowledge`, managerC, { ack: 'acknowledged' });
    expect(ack.status).toBe(200);
    expect(await json(ack)).toMatchObject({ status: 'pending', manager_ack: 'acknowledged', manager_ack_by: manager });
    expect((await post(`/api/requests/${req.id}/acknowledge`, managerC, { ack: 'acknowledged' })).status).toBe(409);
    expect(await inboxIds(managerC)).toEqual([]); // nothing left for the manager to do

    const ok = await post(`/api/requests/${req.id}/approve`, directorC, { note: 'OK' });
    expect(ok.status).toBe(200);
    expect(await json(ok)).toMatchObject({ status: 'approved', decided_by: director, manager_ack: 'acknowledged' });
    expect(await balance(staffC)).toMatchObject({ available: 11, pending: 0 });
    expect((await post(`/api/requests/${req.id}/approve`, director2C)).status).toBe(409); // one Director is enough
  });

  it('a Director need not wait for the manager; the manager cannot acknowledge a decided request', async () => {
    const req = await leave(staffC, '2026-12-21');
    expect((await post(`/api/requests/${req.id}/approve`, director2C)).status).toBe(200);
    expect((await post(`/api/requests/${req.id}/acknowledge`, managerC, { ack: 'acknowledged' })).status).toBe(409);
  });

  it('a manager who disagrees must say why; the Director still decides', async () => {
    const req = await leave(staffC, '2026-12-21');
    const noReason = await post(`/api/requests/${req.id}/acknowledge`, managerC, { ack: 'disagreed' });
    expect(noReason.status).toBe(400);
    const res = await post(`/api/requests/${req.id}/acknowledge`, managerC, { ack: 'disagreed', note: 'Release week' });
    expect(await json(res)).toMatchObject({ manager_ack: 'disagreed', manager_ack_note: 'Release week' });
    expect((await post(`/api/requests/${req.id}/approve`, directorC)).status).toBe(200);
  });

  it('rejecting needs a reason, which is kept with the request and in the audit log', async () => {
    const req = await leave(staffC, '2026-12-21');
    const blank = await post(`/api/requests/${req.id}/reject`, directorC, { note: '   ' });
    expect(blank.status).toBe(400);
    expect((await post(`/api/requests/${req.id}/reject`, directorC, {})).status).toBe(400);
    const res = await post(`/api/requests/${req.id}/reject`, directorC, { note: 'Year-end closing' });
    expect(await json(res)).toMatchObject({ status: 'rejected', decision_note: 'Year-end closing' });
    const row = await testEnv.DB.prepare("SELECT after_json FROM audit_log WHERE action = 'request_rejected'").first<{ after_json: string }>();
    expect(JSON.parse(row!.after_json)).toMatchObject({ status: 'rejected', note: 'Year-end closing' });
  });

  it("a Director's own request goes to the other Director", async () => {
    const own = await json<{ id: number }>(await post('/api/requests', directorC, { kind: 'early_leave', start_date: '2026-12-16', minutes: 30 }));
    expect(await inboxIds(directorC)).toEqual([]);
    expect(await inboxIds(director2C)).toEqual([own.id]);
    expect((await post(`/api/requests/${own.id}/approve`, directorC)).status).toBe(403);
    expect((await post(`/api/requests/${own.id}/approve`, director2C)).status).toBe(200);
  });

  it('people with no manager go straight to a Director', async () => {
    const lone = await seedUser({ name: 'Lone' });
    const r = await json<{ id: number }>(await post('/api/requests', await cookieFor(lone), { kind: 'early_leave', start_date: '2026-12-16', minutes: 30 }));
    expect(await inboxIds(managerC)).toEqual([]);
    expect(await inboxIds(directorC)).toEqual([r.id]);
    expect((await post(`/api/requests/${r.id}/acknowledge`, managerC, { ack: 'acknowledged' })).status).toBe(403);
    expect((await post(`/api/requests/${r.id}/approve`, directorC)).status).toBe(200);
  });

  it('the requester cancels a pending request; an approved one only a Director can revoke, with a fresh check', async () => {
    const r1 = await leave(staffC, '2026-12-21');
    expect(await json(await post(`/api/requests/${r1.id}/cancel`, staffC))).toMatchObject({ status: 'cancelled' });

    const r2 = await leave(staffC, '2026-12-22', '2026-12-23');
    await post(`/api/requests/${r2.id}/approve`, directorC);
    expect(await balance(staffC)).toMatchObject({ available: 11 });
    expect((await post(`/api/requests/${r2.id}/cancel`, staffC)).status).toBe(409);
    for (const c of [managerC, hrC]) {
      expect((await post(`/api/requests/${r2.id}/revoke`, both(c, await reauthCookieFor(c === managerC ? manager : hr)), { note: 'x' })).status).toBe(403);
    }
    const noCheck = await post(`/api/requests/${r2.id}/revoke`, director2C, { note: 'Plans changed' });
    expect(await json(noCheck)).toMatchObject({ code: 'reauth_required' });
    expect((await post(`/api/requests/${r2.id}/revoke`, both(director2C, await reauthCookieFor(director2)), {})).status).toBe(400);

    expect((await api('/api/requests/approved', { cookie: hrC })).status).toBe(403);
    const approved = await json<{ id: number; requester_name: string }[]>(await api('/api/requests/approved', { cookie: director2C }));
    expect(approved).toEqual([expect.objectContaining({ id: r2.id, requester_name: 'Staff' })]);

    const revoked = await post(`/api/requests/${r2.id}/revoke`, both(director2C, await reauthCookieFor(director2)), { note: 'Plans changed' });
    expect(await json(revoked)).toMatchObject({ status: 'cancelled' });
    expect(await balance(staffC)).toMatchObject({ available: 13 });
    const { results } = await testEnv.DB.prepare('SELECT kind, amount FROM balance_ledger WHERE request_id = ? ORDER BY id').bind(r2.id).all();
    expect(results).toEqual([{ kind: 'request', amount: -2 }, { kind: 'reversal', amount: 2 }]);
  });

  it('a late arrival reported more than 3 working days later is flagged, and still decided by a Director', async () => {
    const late = await json<{ id: number; needs_hr: number }>(await post('/api/requests', staffC, { kind: 'late_arrival', start_date: '2026-12-10', minutes: 20 }));
    expect(late.needs_hr).toBe(1); // Thu 10 -> Wed 16 is 4 working days
    expect(await inboxIds(managerC)).toEqual([late.id]);
    expect(await inboxIds(hrC)).toEqual([]);
    expect((await post(`/api/requests/${late.id}/approve`, directorC)).status).toBe(200);
    const recent = await json<{ needs_hr: number }>(await post('/api/requests', staffC, { kind: 'late_arrival', start_date: '2026-12-11', minutes: 20 }));
    expect(recent.needs_hr).toBe(0);
  });

  it('a Director batch-approves late/early requests of 60 minutes or less; a manager cannot', async () => {
    const a = await json<{ id: number }>(await post('/api/requests', staffC, { kind: 'late_arrival', start_date: '2026-12-15', minutes: 30 }));
    const b = await json<{ id: number }>(await post('/api/requests', staffC, { kind: 'early_leave', start_date: '2026-12-16', minutes: 90 }));
    const c = await json<{ id: number }>(await post('/api/requests', staffC, { kind: 'leave', leave_type: 'sick', start_date: '2026-12-17' }));
    const byManager = await json<{ approved: number[] }>(await post('/api/requests/batch-approve', managerC, { ids: [a.id] }));
    expect(byManager.approved).toEqual([]);
    const res = await json<{ approved: number[]; skipped: { id: number; reason: string }[] }>(
      await post('/api/requests/batch-approve', directorC, { ids: [a.id, b.id, c.id] })
    );
    expect(res.approved).toEqual([a.id]);
    expect(res.skipped).toEqual([{ id: b.id, reason: 'not_batchable' }, { id: c.id, reason: 'not_batchable' }]);
  });

  it('approved make-up time is credited to the month it was worked', async () => {
    const m = await json<{ id: number }>(await post('/api/requests', staffC, { kind: 'makeup', start_date: '2026-12-15', minutes: 45 }));
    await post(`/api/requests/${m.id}/approve`, directorC);
    const b = await json<{ makeup_minutes_this_month: number }>(await api('/api/requests/balance', { cookie: staffC }));
    expect(b.makeup_minutes_this_month).toBe(45);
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
    expect((await post(`/api/admin/users/${staff}/balance-entries`, both(directorC, await reauthCookieFor(director)), entry)).status).toBe(403);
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

  it('only admin adds a leave policy version, confirmed with the authenticator app', async () => {
    const policy = { effective_from: '2027-01-01', annual_days: 14, seniority_step_years: 5, seniority_bonus_days: 1, carry_over_months: 3 };
    expect((await post('/api/admin/leave-policies', both(hrC, await totpReauthCookieFor(hr)), policy)).status).toBe(403);
    expect((await post('/api/admin/leave-policies', adminC, policy)).status).toBe(403);
    expect((await post('/api/admin/leave-policies', both(adminC, await reauthCookieFor(admin)), policy)).status).toBe(403);
    const res = await post('/api/admin/leave-policies', both(adminC, await totpReauthCookieFor(admin)), policy);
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

describe('Directors see the staff list but do not edit it', () => {
  it('a Director reads staff, departments and holidays; writes are refused', async () => {
    const d = await seedUser({ role: 'director' });
    const dC = await cookieFor(d, 'director');
    const target = await seedUser();
    for (const path of ['/api/admin/users', '/api/admin/departments', '/api/admin/holidays', '/api/admin/leave-policies', `/api/admin/users/${target}/balance`, '/api/admin/clients', '/api/admin/projects']) {
      expect((await api(path, { cookie: dC })).status, path).toBe(200);
    }
    const withCheck = both(dC, await reauthCookieFor(d));
    expect((await post('/api/admin/users', withCheck, { email: 'x@example.com', full_name: 'X' })).status).toBe(403);
    expect((await api(`/api/admin/users/${target}`, { method: 'PATCH', cookie: withCheck, body: JSON.stringify({ full_name: 'Y' }) })).status).toBe(403);
    expect((await post('/api/admin/departments', withCheck, { name: 'D' })).status).toBe(403);
    expect((await post('/api/admin/holidays', withCheck, { date: '2027-01-01', name: 'N' })).status).toBe(403);
    expect((await post('/api/admin/clients', withCheck, { code: 'C', name: 'C' })).status).toBe(403);
    expect((await post('/api/admin/import/users?dry_run=1', withCheck, { csv: 'email,full_name\n' })).status).toBe(403);
    // A plain employee sees none of it.
    expect((await api('/api/admin/users', { cookie: await cookieFor(target) })).status).toBe(403);
  });

  it('only admin makes someone a Director, confirmed with the authenticator app', async () => {
    const admin = await seedUser({ role: 'admin' });
    const target = await seedUser();
    const patch = (cookie: string, role: string) => api(`/api/admin/users/${target}`, { method: 'PATCH', cookie, body: JSON.stringify({ role }) });
    const emailOnly = await patch(both(await cookieFor(admin, 'admin'), await reauthCookieFor(admin)), 'director');
    expect(emailOnly.status).toBe(403);
    expect(await json(emailOnly)).toMatchObject({ code: 'totp_reauth_required' });
    expect(await json(await patch(both(await cookieFor(admin, 'admin'), await totpReauthCookieFor(admin)), 'director'))).toMatchObject({ role: 'director' });
    // Taking a privileged role away is a settings change too.
    expect((await patch(both(await cookieFor(admin, 'admin'), await reauthCookieFor(admin)), 'employee')).status).toBe(403);
    // Employee <-> manager stays an email-code confirmation.
    const other = await seedUser();
    const res = await api(`/api/admin/users/${other}`, { method: 'PATCH', cookie: both(await cookieFor(admin, 'admin'), await reauthCookieFor(admin)), body: JSON.stringify({ role: 'manager' }) });
    expect(await json(res)).toMatchObject({ role: 'manager' });
  });

  it('the staff list shows the approved leave balance, and pending days separately', async () => {
    const hr = await seedUser({ role: 'hr' });
    const d = await seedUser({ role: 'director' });
    const staff = await seedUser({ hireDate: '2020-03-01' }); // 13 days in 2026
    const c = await cookieFor(staff);
    const a = await json<{ id: number }>(await post('/api/requests', c, { kind: 'leave', leave_type: 'annual', start_date: '2026-12-21', end_date: '2026-12-22' }));
    await post(`/api/requests/${a.id}/approve`, await cookieFor(d, 'director'));
    await post('/api/requests', c, { kind: 'leave', leave_type: 'annual', start_date: '2026-12-28' });
    const list = await json<{ id: number; leave: { available: number; pending: number } }[]>(await api('/api/admin/users', { cookie: await cookieFor(hr, 'hr') }));
    expect(list.find((u) => u.id === staff)!.leave).toEqual({ available: 11, pending: 1 });
  });
});

describe('sign-in for admin, HR and Directors', () => {
  it('the email code signs everyone in; admin, HR and Directors get a 12-hour session', async () => {
    for (const role of ['admin', 'hr', 'director']) {
      sent = [];
      const email = `${role}@example.com`;
      await seedUser({ email, role });
      await post('/api/auth/otp/request', undefined, { email });
      const res = await post('/api/auth/otp/verify', undefined, { email, code: codeIn(sent[0]) });
      expect(await json(res), role).toMatchObject({ user: { email } });
      expect(res.headers.getSetCookie().find((h) => h.startsWith('auth_token=')), role).toContain('Max-Age=43200');
    }
    sent = [];
    await seedUser({ email: 'emp@example.com' });
    await post('/api/auth/otp/request', undefined, { email: 'emp@example.com' });
    const res = await post('/api/auth/otp/verify', undefined, { email: 'emp@example.com', code: codeIn(sent[0]) });
    expect(res.headers.getSetCookie().find((h) => h.startsWith('auth_token='))).toContain('Max-Age=604800');
  });

  it('someone made a Director must sign in again', async () => {
    const id = await seedUser({ role: 'manager' });
    const cookie = await cookieFor(id, 'manager');
    await testEnv.DB.prepare("UPDATE users SET role = 'director' WHERE id = ?").bind(id).run();
    expect((await api('/api/requests', { cookie })).status).toBe(401);
  });
});

describe('clients and projects', () => {
  it('HR adds a client and a project under it; projects list their client', async () => {
    const hr = await seedUser({ role: 'hr' });
    const hrC = await cookieFor(hr, 'hr');
    const client = await post('/api/admin/clients', hrC, { code: 'acme', name: 'Acme Corp' });
    expect(client.status).toBe(201);
    const cl = await json<{ id: number; code: string }>(client);
    expect(cl.code).toBe('ACME');
    expect((await post('/api/admin/clients', hrC, { code: 'ACME', name: 'Again' })).status).toBe(409);

    const project = await post('/api/admin/projects', hrC, { code: 'P-1', name: 'Website', client_id: cl.id });
    expect(project.status).toBe(201);
    const p = await json<{ id: number }>(project);
    expect((await post('/api/admin/projects', hrC, { code: 'P-2', name: 'X', client_id: 9999 })).status).toBe(400);

    const listed = await json<{ id: number; client_code: string | null; client_name: string | null }[]>(await api('/api/admin/projects', { cookie: hrC }));
    expect(listed).toEqual([expect.objectContaining({ id: p.id, code: 'P-1', client_code: 'ACME', client_name: 'Acme Corp', is_active: 1 })]);

    const off = await api(`/api/admin/projects/${p.id}`, { method: 'PATCH', cookie: hrC, body: JSON.stringify({ is_active: false }) });
    expect(await json(off)).toMatchObject({ is_active: 0 });
    expect(await json<unknown[]>(await api('/api/projects', { cookie: hrC }))).toEqual([]);
  });
});

describe('CSV import', () => {
  let hr: number, hrC: string;
  beforeEach(async () => {
    hr = await seedUser({ role: 'hr', email: 'hr@example.com' });
    hrC = await cookieFor(hr, 'hr');
  });
  const importCsv = (entity: string, csv: string, dryRun: boolean) =>
    post(`/api/admin/import/${entity}${dryRun ? '?dry_run=1' : ''}`, hrC, { csv });

  it('offers a template for each kind of file', async () => {
    const res = await api('/api/admin/import/users/template', { cookie: hrC });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/csv');
    expect((await res.text()).split('\r\n')[0]).toBe('\uFEFFemail,full_name,employee_code,phone,hire_date,department_code,manager_email,role');
    expect((await api('/api/admin/import/nope/template', { cookie: hrC })).status).toBe(404);
  });

  it('previews first and writes nothing, then imports; a second run updates instead of duplicating', async () => {
    const csv = 'code,name\nIT,Information Technology\nHR,Human Resources\n';
    const preview = await json<{ dry_run: boolean; created: number; updated: number; rows: unknown[] }>(await importCsv('departments', csv, true));
    expect(preview).toMatchObject({ dry_run: true, created: 2, updated: 0 });
    expect(await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM departments').first()).toEqual({ n: 0 });

    expect(await json(await importCsv('departments', csv, false))).toMatchObject({ dry_run: false, created: 2, updated: 0 });
    expect(await json(await importCsv('departments', 'code,name\nit,IT Department\n', false))).toMatchObject({ created: 0, updated: 1 });
    const { results } = await testEnv.DB.prepare('SELECT code, name FROM departments ORDER BY code').all();
    expect(results).toEqual([{ code: 'HR', name: 'Human Resources' }, { code: 'IT', name: 'IT Department' }]);
    const audit = await testEnv.DB.prepare("SELECT after_json FROM audit_log WHERE action = 'import_departments' ORDER BY id").all<{ after_json: string }>();
    expect(audit.results.map((r) => JSON.parse(r.after_json))).toEqual([
      expect.objectContaining({ created: 2, updated: 0 }), expect.objectContaining({ created: 0, updated: 1 }),
    ]);
  });

  it('any error in the file stops the whole import', async () => {
    const res = await importCsv('departments', 'code,name\nIT,IT\n,Missing code\n', false);
    expect(res.status).toBe(400);
    expect(await json(res)).toMatchObject({ code: 'import_invalid', errors: [{ line: 3 }] });
    expect(await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM departments').first()).toEqual({ n: 0 });
  });

  it('imports clients, then projects under them', async () => {
    await importCsv('clients', 'code,name\nACME,Acme Corp\n', false);
    const res = await json<{ created: number }>(await importCsv('projects', 'code,name,client_code,description,active\nP1,Website,acme,Site,yes\nP2,App,ACME,,no\n', false));
    expect(res.created).toBe(2);
    const { results } = await testEnv.DB.prepare('SELECT p.code, p.is_active, c.code AS client FROM projects p JOIN clients c ON c.id = p.client_id ORDER BY p.code').all();
    expect(results).toEqual([{ code: 'P1', is_active: 1, client: 'ACME' }, { code: 'P2', is_active: 0, client: 'ACME' }]);
  });

  it('imports staff with department and manager; existing people keep their role', async () => {
    await importCsv('departments', 'code,name\nIT,IT\n', false);
    const boss = await seedUser({ email: 'boss@example.com', role: 'director' });
    const csv = [
      'email,full_name,employee_code,phone,hire_date,department_code,manager_email,role',
      'lan@example.com,Lan,E01,0901,2024-05-02,IT,minh@example.com,',
      'minh@example.com,Minh,E02,,2021-01-04,IT,boss@example.com,manager',
      'BOSS@example.com,Boss Renamed,,,,,,',
    ].join('\n');
    const preview = await json<{ created: number; updated: number }>(await importCsv('users', csv, true));
    expect(preview).toMatchObject({ created: 2, updated: 1 });
    expect(await json(await importCsv('users', csv, false))).toMatchObject({ created: 2, updated: 1 });

    const lan = await testEnv.DB.prepare("SELECT u.full_name, u.role, u.hire_date, u.phone, u.employee_code, d.code AS dept, m.email AS manager FROM users u LEFT JOIN departments d ON d.id = u.dept_id LEFT JOIN users m ON m.id = u.manager_id WHERE u.email = 'lan@example.com'").first();
    expect(lan).toEqual({ full_name: 'Lan', role: 'employee', hire_date: '2024-05-02', phone: '0901', employee_code: 'E01', dept: 'IT', manager: 'minh@example.com' });
    const minh = await testEnv.DB.prepare("SELECT role, manager_id FROM users WHERE email = 'minh@example.com'").first();
    expect(minh).toEqual({ role: 'manager', manager_id: boss });
    expect(await testEnv.DB.prepare('SELECT full_name, role FROM users WHERE id = ?').bind(boss).first()).toEqual({ full_name: 'Boss Renamed', role: 'director' });
  });

  it('refuses to give admin, HR or Director through a file', async () => {
    const res = await importCsv('users', 'email,full_name,role\nx@example.com,X,director\n', true);
    expect(res.status).toBe(400);
    expect(await json(res)).toMatchObject({ errors: [{ line: 2, message: expect.stringMatching(/cannot be set by import/) }] });
  });
});

describe('approval reminders', () => {
  it('managers are reminded of what to acknowledge, Directors of everything to decide; overdue ones are marked; nothing is approved', async () => {
    const d1 = await seedUser({ role: 'director', email: 'd1@example.com' });
    await seedUser({ role: 'director', email: 'd2@example.com' });
    const manager = await seedUser({ role: 'manager', email: 'mgr@example.com' });
    const staff = await seedUser({ managerId: manager, name: 'Staff' });
    vi.setSystemTime(new Date('2026-12-14T03:00:00Z')); // Mon
    const r = await json<{ id: number }>(await post('/api/requests', await cookieFor(staff), { kind: 'late_arrival', start_date: '2026-12-14', minutes: 10 }));
    const own = await json<{ id: number }>(await post('/api/requests', await cookieFor(d1, 'director'), { kind: 'early_leave', start_date: '2026-12-14', minutes: 30 }));

    const tue = await sendApprovalReminders(testEnv, Date.parse('2026-12-15T01:30:00Z'));
    expect(tue).toMatchObject({ digests: 3, overdue: 0 });
    expect(sent.map((m) => m.to).sort()).toEqual(['d1@example.com', 'd2@example.com', 'mgr@example.com']);
    const mail = (to: string) => sent.find((m) => m.to === to)!.text;
    expect(mail('mgr@example.com')).toContain('Staff: Đi muộn, 14/12/2026, 10 phút');
    expect(mail('d1@example.com')).toContain('Staff: Đi muộn');
    expect(mail('d1@example.com')).not.toContain('Về sớm'); // their own request goes to the other Director
    expect(mail('d2@example.com')).toContain('Về sớm');
    void own;

    await post(`/api/requests/${r.id}/acknowledge`, await cookieFor(manager, 'manager'), { ack: 'acknowledged' });
    sent = [];
    const wed = await sendApprovalReminders(testEnv, Date.parse('2026-12-16T01:30:00Z'));
    expect(wed).toMatchObject({ digests: 2, overdue: 2 });
    expect(sent.map((m) => m.to).sort()).toEqual(['d1@example.com', 'd2@example.com']);
    expect(mail('d1@example.com')).toContain('đã chờ từ 2 ngày làm việc');
    expect(mail('d1@example.com')).toContain('quản lý đã xác nhận');

    sent = [];
    expect(await sendApprovalReminders(testEnv, Date.parse('2026-12-16T01:35:00Z'))).toMatchObject({ digests: 0 });
    expect(sent).toHaveLength(0);

    expect(await sendApprovalReminders(testEnv, Date.parse('2026-12-19T01:30:00Z'))).toMatchObject({ skipped: 'not_working_day' });
    const { results } = await testEnv.DB.prepare('SELECT DISTINCT status FROM requests').all();
    expect(results).toEqual([{ status: 'pending' }]);
  });

  it('sends nothing when nothing is waiting', async () => {
    await seedUser({ role: 'director' });
    expect(await sendApprovalReminders(testEnv, Date.parse('2026-12-16T01:30:00Z'))).toMatchObject({ digests: 0 });
    expect(sent).toHaveLength(0);
  });
});

describe('closing a day with leave and holidays', () => {
  it('approved full-day leave is recorded as leave, and a holiday creates no absences', async () => {
    const director = await seedUser({ role: 'director' });
    const staff = await seedUser({ managerId: director });
    const other = await seedUser();
    const r = await json<{ id: number }>(await post('/api/requests', await cookieFor(staff), { kind: 'leave', leave_type: 'sick', start_date: '2026-12-15' }));
    await post(`/api/requests/${r.id}/approve`, await cookieFor(director, 'director'));
    const res = await closeDay(testEnv, '2026-12-15');
    expect(res).toMatchObject({ leaveCreated: 1, absentCreated: 2 });
    const row = await testEnv.DB.prepare("SELECT status FROM attendance_days WHERE user_id = ? AND date = '2026-12-15'").bind(staff).first();
    expect(row).toEqual({ status: 'leave' });
    void other;

    await testEnv.DB.prepare("INSERT INTO holidays (date, name, created_at) VALUES ('2026-12-24', 'Day off', 'x')").run();
    expect(await closeDay(testEnv, '2026-12-24')).toMatchObject({ absentCreated: 0, leaveCreated: 0 });
  });
});
