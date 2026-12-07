import { describe, expect, it } from 'vitest';
import { Secret, TOTP } from 'otpauth';
import { api, cookieFor, seedUser, testEnv } from './helpers';

function cookiesFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .filter((c) => !c.endsWith('='))
    .join('; ');
}

const code = (secret: string): string => new TOTP({ algorithm: 'SHA1', digits: 6, period: 30, secret: Secret.fromBase32(secret) }).generate();
const post = (path: string, body: unknown, cookie?: string) => api(path, { method: 'POST', body: JSON.stringify(body), cookie });

async function auditActions(): Promise<string[]> {
  const { results } = await testEnv.DB.prepare('SELECT action FROM audit_log ORDER BY id').all<{ action: string }>();
  return results.map((r) => r.action);
}

describe('password + TOTP login (regression)', () => {
  it('rejects bad credentials identically for unknown user and wrong password, and audits both', async () => {
    await seedUser({ email: 'a@example.com', password: 'Correct-Horse-1' });
    const unknown = await post('/api/auth/login', { email: 'nobody@example.com', password: 'x' });
    const wrong = await post('/api/auth/login', { email: 'a@example.com', password: 'wrong' });
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    const [u, w] = [(await unknown.json()) as { error: string }, (await wrong.json()) as { error: string }];
    expect(u.error).toBe(w.error);
    expect(await auditActions()).toEqual(['login_failed', 'login_failed']);
  });

  it('validates the login body', async () => {
    const res = await post('/api/auth/login', { email: 'a@example.com' });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'validation_error' });
  });

  it('forces enrolment on first login, then asks for a code afterwards', async () => {
    await seedUser({ email: 'a@example.com', password: 'Correct-Horse-1' });

    const first = await post('/api/auth/login', { email: 'a@example.com', password: 'Correct-Horse-1' });
    expect(await first.json()).toEqual({ status: 'totp_enrollment_required' });
    const pending = cookiesFrom(first);
    expect(pending).toContain('pending_2fa=');
    expect(pending).not.toContain('auth_token');

    const enroll = (await (await post('/api/auth/totp/enroll', {}, pending)).json()) as { secret: string; otpauthUri: string };
    expect(enroll.otpauthUri).toMatch(/^otpauth:\/\/totp\//);

    const wrongCode = await post('/api/auth/totp/verify', { code: '000000' }, pending);
    expect(wrongCode.status).toBe(401);

    const verify = await post('/api/auth/totp/verify', { code: code(enroll.secret) }, pending);
    expect(verify.status).toBe(200);
    const session = cookiesFrom(verify);
    expect(session).toContain('auth_token=');
    const me = (await (await api('/api/auth/me', { cookie: session })).json()) as { authenticated: boolean; user: { email: string } };
    expect(me).toMatchObject({ authenticated: true, user: { email: 'a@example.com' } });

    const second = await post('/api/auth/login', { email: 'a@example.com', password: 'Correct-Horse-1' });
    expect(await second.json()).toEqual({ status: 'totp_required' });
    const pending2 = cookiesFrom(second);

    expect((await post('/api/auth/login/totp', { code: '000000' }, pending2)).status).toBe(401);
    const ok = await post('/api/auth/login/totp', { code: code(enroll.secret) }, pending2);
    expect(ok.status).toBe(200);
    expect(cookiesFrom(ok)).toContain('auth_token=');

    const actions = await auditActions();
    expect(actions).toContain('totp_enabled');
    expect(actions).toContain('login');
    expect(actions.filter((a) => a === 'login_failed')).toHaveLength(1); // the bad login TOTP code
  });

  it('never stores or logs secrets or codes in the audit trail', async () => {
    await seedUser({ email: 'a@example.com', password: 'Correct-Horse-1' });
    const first = await post('/api/auth/login', { email: 'a@example.com', password: 'wrong-password-123' });
    expect(first.status).toBe(401);
    const { results } = await testEnv.DB.prepare('SELECT before_json, after_json FROM audit_log').all<Record<string, string | null>>();
    const dump = JSON.stringify(results);
    expect(dump).not.toContain('wrong-password-123');
    expect(dump).not.toContain('a@example.com');
  });

  it('login/totp without a pending cookie is rejected', async () => {
    expect((await post('/api/auth/login/totp', { code: '123456' })).status).toBe(401);
  });

  it('logout clears both cookies', async () => {
    const res = await post('/api/auth/logout', {});
    const cleared = res.headers.getSetCookie().join('\n');
    expect(cleared).toContain('auth_token=;');
    expect(cleared).toContain('pending_2fa=;');
  });

  it('totp/disable requires a session and a valid code', async () => {
    const id = await seedUser({ email: 'a@example.com', password: 'Correct-Horse-1' });
    expect((await post('/api/auth/totp/disable', { code: '123456' })).status).toBe(401);
    expect((await post('/api/auth/totp/disable', { code: '123456' }, await cookieFor(id))).status).toBe(400); // not enabled
  });
});

describe('admin TOTP reset', () => {
  it('is admin-only, validates the id, and is audited with the acting admin', async () => {
    const admin = await seedUser({ role: 'admin' });
    const emp = await seedUser();
    await testEnv.DB.prepare("UPDATE users SET totp_secret = 'x', totp_enabled = 1 WHERE id = ?").bind(emp).run();

    expect((await post(`/api/admin/users/${emp}/totp/disable`, {}, await cookieFor(emp))).status).toBe(403);
    expect((await post(`/api/admin/users/${emp}/totp/disable`, {})).status).toBe(401);
    expect((await post('/api/admin/users/abc/totp/disable', {}, await cookieFor(admin, 'admin'))).status).toBe(400);
    expect((await post('/api/admin/users/9999/totp/disable', {}, await cookieFor(admin, 'admin'))).status).toBe(404);

    const ok = await post(`/api/admin/users/${emp}/totp/disable`, {}, await cookieFor(admin, 'admin'));
    expect(ok.status).toBe(200);
    expect(await testEnv.DB.prepare('SELECT totp_secret, totp_enabled FROM users WHERE id = ?').bind(emp).first()).toEqual({ totp_secret: null, totp_enabled: 0 });
    expect(await testEnv.DB.prepare("SELECT actor_id, entity_id FROM audit_log WHERE action = 'totp_reset_by_admin'").first()).toEqual({ actor_id: admin, entity_id: String(emp) });
  });
});
