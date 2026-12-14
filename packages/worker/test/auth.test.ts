import { describe, expect, it } from 'vitest';
import { Secret, TOTP } from 'otpauth';
import { api, both, cookieFor, reauthCookieFor, seedUser, testEnv, totpReauthCookieFor } from './helpers';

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

describe('password sign-in is gone; the authenticator is set up from Settings', () => {
  it('the password and authenticator sign-in endpoints no longer exist', async () => {
    await seedUser({ email: 'a@example.com', password: 'Correct-Horse-1' });
    expect((await post('/api/auth/login', { email: 'a@example.com', password: 'Correct-Horse-1' })).status).toBe(404);
    expect((await post('/api/auth/login/totp', { code: '123456' })).status).toBe(404);
  });

  it('setting up an authenticator needs a session, and is audited without the secret', async () => {
    const id = await seedUser({ email: 'a@example.com', role: 'admin' });
    expect((await post('/api/auth/totp/enroll', {})).status).toBe(401);
    const session = await cookieFor(id, 'admin');

    const enroll = (await (await post('/api/auth/totp/enroll', {}, session)).json()) as { secret: string; otpauthUri: string };
    expect(enroll.otpauthUri).toMatch(/^otpauth:\/\/totp\//);
    expect((await post('/api/auth/totp/verify', { code: '000000' }, session)).status).toBe(401);
    expect((await post('/api/auth/totp/verify', { code: code(enroll.secret) }, session)).status).toBe(200);
    expect(await testEnv.DB.prepare('SELECT totp_enabled FROM users WHERE id = ?').bind(id).first()).toEqual({ totp_enabled: 1 });

    // Replacing a working authenticator is a settings change for admin.
    const again = await post('/api/auth/totp/enroll', {}, session);
    expect(again.status).toBe(403);
    expect(await again.json()).toMatchObject({ code: 'totp_reauth_required' });

    const dump = JSON.stringify((await testEnv.DB.prepare('SELECT before_json, after_json FROM audit_log').all()).results);
    expect(await auditActions()).toContain('totp_enabled');
    expect(dump).not.toContain(enroll.secret);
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
  it('is admin-only, needs the admin authenticator code, validates the id, and is audited with the acting admin', async () => {
    const admin = await seedUser({ role: 'admin' });
    const emp = await seedUser();
    await testEnv.DB.prepare("UPDATE users SET totp_secret = 'x', totp_enabled = 1 WHERE id = ?").bind(emp).run();
    const adminTotp = both(await cookieFor(admin, 'admin'), await totpReauthCookieFor(admin));

    expect((await post(`/api/admin/users/${emp}/totp/disable`, {}, await cookieFor(emp))).status).toBe(403);
    expect((await post(`/api/admin/users/${emp}/totp/disable`, {})).status).toBe(401);
    // An email-code confirmation is not enough for a settings change.
    const emailOnly = await post(`/api/admin/users/${emp}/totp/disable`, {}, both(await cookieFor(admin, 'admin'), await reauthCookieFor(admin)));
    expect(emailOnly.status).toBe(403);
    expect(await emailOnly.json()).toMatchObject({ code: 'totp_reauth_required' });
    expect((await post('/api/admin/users/abc/totp/disable', {}, adminTotp)).status).toBe(400);
    expect((await post('/api/admin/users/9999/totp/disable', {}, adminTotp)).status).toBe(404);

    const ok = await post(`/api/admin/users/${emp}/totp/disable`, {}, adminTotp);
    expect(ok.status).toBe(200);
    expect(await testEnv.DB.prepare('SELECT totp_secret, totp_enabled FROM users WHERE id = ?').bind(emp).first()).toEqual({ totp_secret: null, totp_enabled: 0 });
    expect(await testEnv.DB.prepare("SELECT actor_id, entity_id FROM audit_log WHERE action = 'totp_reset_by_admin'").first()).toEqual({ actor_id: admin, entity_id: String(emp) });
  });
});
