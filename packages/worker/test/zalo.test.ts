import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, both, cookieFor, reauthCookieFor, seedUser, testEnv, totpReauthCookieFor } from './helpers';

// Fake Zalo: the authorization code "code-<zaloId>" belongs to Zalo user <zaloId>.
let tokenCalls: { headers: Headers; body: URLSearchParams }[] = [];
let zaloDown = false;
let profileDown = false;
let nameWithheld = false;
let meCalls: { url: string; headers: Headers }[] = [];

beforeEach(async () => {
  // Zalo is off for a company until admin turns it on.
  await testEnv.DB.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES ('zalo_sign_in', 'on', '2026-12-15T00:00:00Z')`).run();
  tokenCalls = [];
  zaloDown = false;
  profileDown = false;
  nameWithheld = false;
  meCalls = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === 'https://oauth.zaloapp.com/v4/access_token') {
      const body = new URLSearchParams(String(init?.body));
      tokenCalls.push({ headers: new Headers(init?.headers), body });
      if (zaloDown) return Response.json({ error: -14002, error_name: 'Invalid code' });
      return Response.json({ access_token: `at-${body.get('code')}`, refresh_token: 'rt', expires_in: '3600' });
    }
    if (url.startsWith('https://graph.zalo.me/v2.0/me')) {
      const headers = new Headers(init?.headers);
      meCalls.push({ url, headers });
      if (profileDown) return Response.json({ error: -501, message: 'Personal information is limited due to IP address not inside Vietnam' });
      const token = headers.get('access_token') ?? '';
      const id = token.replace(/^at-code-/, '');
      if (nameWithheld && url.includes('name')) return Response.json({ error: -501, message: 'Personal information is limited' });
      if (nameWithheld) return Response.json({ id, error: 0, message: 'Success' });
      return Response.json({ id, name: `Zalo ${id}`, error: 0, message: 'Success' });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
});

afterEach(() => vi.restoreAllMocks());

const flowCookieFrom = (res: Response): string => res.headers.getSetCookie().find((h) => h.startsWith('zalo_oauth='))!.split(';')[0];
const sessionCookieFrom = (res: Response): string | null => {
  const c = res.headers.getSetCookie().find((h) => h.startsWith('auth_token=') && !h.startsWith('auth_token=;'));
  return c ? c.split(';')[0] : null;
};

async function startLogin(): Promise<{ state: string; challenge: string; cookie: string }> {
  const res = await api('/api/auth/zalo/login', { redirect: 'manual' });
  expect(res.status).toBe(302);
  const to = new URL(res.headers.get('Location')!);
  expect(to.origin + to.pathname).toBe('https://oauth.zaloapp.com/v4/permission');
  expect(to.searchParams.get('app_id')).toBe('test-zalo-app');
  expect(to.searchParams.get('redirect_uri')).toBe('https://ts.example.com/api/auth/zalo/callback');
  const flowCookie = res.headers.getSetCookie().find((h) => h.startsWith('zalo_oauth='))!;
  expect(flowCookie).toMatch(/HttpOnly/i);
  expect(flowCookie).toMatch(/Path=\/api\/auth\/zalo/);
  return { state: to.searchParams.get('state')!, challenge: to.searchParams.get('code_challenge')!, cookie: flowCookieFrom(res) };
}

const callback = (query: string, cookie?: string) => api(`/api/auth/zalo/callback?${query}`, { cookie, redirect: 'manual' });

async function linkZalo(userId: number, role: string, zaloId: string): Promise<Response> {
  const session = await cookieFor(userId, role);
  const start = await api('/api/auth/zalo/link/start', { method: 'POST', cookie: both(session, await reauthCookieFor(userId)) });
  expect(start.status).toBe(200);
  const { url } = (await start.json()) as { url: string };
  const state = new URL(url).searchParams.get('state')!;
  return callback(`code=code-${zaloId}&state=${state}`, both(session, flowCookieFrom(start)));
}

const actions = async (): Promise<string[]> =>
  (await testEnv.DB.prepare('SELECT action FROM audit_log ORDER BY id').all<{ action: string }>()).results.map((r) => r.action);

describe('Zalo sign-in', () => {
  it('says Zalo is on when the app id and secret are set', async () => {
    expect(await (await api('/api/auth/providers')).json()).toMatchObject({ zalo: true });
  });

  it('signs in a linked, active user and keeps no Zalo token', async () => {
    const userId = await seedUser({ email: 'lan@example.com' });
    expect((await linkZalo(userId, 'employee', 'z-lan')).headers.get('Location')).toBe('https://ts.example.com/settings/security?zalo=linked');

    const { state, challenge, cookie } = await startLogin();
    const res = await callback(`code=code-z-lan&state=${state}`, cookie);
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('https://ts.example.com/');
    const session = sessionCookieFrom(res)!;
    const me = (await (await api('/api/auth/me', { cookie: session })).json()) as { user: { email: string } };
    expect(me.user.email).toBe('lan@example.com');

    // PKCE: the verifier sent to Zalo hashes to the challenge we gave Zalo.
    const last = tokenCalls[tokenCalls.length - 1];
    expect(last.headers.get('secret_key')).toBe('test-only-zalo-secret');
    expect(last.body.get('grant_type')).toBe('authorization_code');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(last.body.get('code_verifier')!)));
    expect(btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')).toBe(challenge);

    const row = await testEnv.DB.prepare('SELECT * FROM user_identities').first<Record<string, unknown>>();
    expect(row).toMatchObject({ user_id: userId, provider: 'zalo', provider_user_id: 'z-lan', display_name: 'Zalo z-lan' });
    expect(row!.last_login_at).not.toBeNull();
    expect(JSON.stringify(row)).not.toContain('at-code');
    const audit = JSON.stringify((await testEnv.DB.prepare('SELECT after_json, before_json FROM audit_log').all()).results);
    expect(audit).not.toContain('at-code');
    expect(await testEnv.DB.prepare("SELECT after_json FROM audit_log WHERE action = 'login'").first()).toEqual({ after_json: '{"method":"zalo"}' });
  });

  it('does not sign in a Zalo account nobody linked', async () => {
    await seedUser();
    const { state, cookie } = await startLogin();
    const res = await callback(`code=code-stranger&state=${state}`, cookie);
    expect(res.headers.get('Location')).toBe('https://ts.example.com/login?zalo=not_linked');
    expect(sessionCookieFrom(res)).toBeNull();
  });

  it('does not sign in a deactivated user', async () => {
    const userId = await seedUser();
    await linkZalo(userId, 'employee', 'z-old');
    await testEnv.DB.prepare("UPDATE users SET status = 'inactive' WHERE id = ?").bind(userId).run();
    const { state, cookie } = await startLogin();
    const res = await callback(`code=code-z-old&state=${state}`, cookie);
    expect(res.headers.get('Location')).toBe('https://ts.example.com/login?zalo=not_linked');
    expect(sessionCookieFrom(res)).toBeNull();
  });

  it('refuses a callback whose state does not match, or that has no flow cookie', async () => {
    const userId = await seedUser();
    await linkZalo(userId, 'employee', 'z1');
    const { cookie } = await startLogin();
    const wrong = await callback('code=code-z1&state=forged', cookie);
    expect(wrong.headers.get('Location')).toBe('https://ts.example.com/login?zalo=error&reason=state_mismatch');
    expect(sessionCookieFrom(wrong)).toBeNull();

    const { state } = await startLogin();
    const noCookie = await callback(`code=code-z1&state=${state}`);
    expect(noCookie.headers.get('Location')).toBe('https://ts.example.com/login?zalo=error&reason=no_flow_cookie');
    expect(sessionCookieFrom(noCookie)).toBeNull();
  });

  it('sends the person back when they cancel on Zalo or Zalo fails', async () => {
    const { state, cookie } = await startLogin();
    expect((await callback(`error=access_denied&state=${state}`, cookie)).headers.get('Location')).toBe('https://ts.example.com/login?zalo=cancelled');

    zaloDown = true;
    const again = await startLogin();
    const res = await callback(`code=code-x&state=${again.state}`, again.cookie);
    // Zalo's own error code and name come back so the person can report them; never the secret.
    expect(res.headers.get('Location')).toBe('https://ts.example.com/login?zalo=error&reason=token_-14002+Invalid+code');
    expect(res.headers.get('Location')).not.toContain('test-only-zalo-secret');
  });
});

describe('linking Zalo', () => {
  it('needs a fresh code first', async () => {
    const userId = await seedUser();
    const res = await api('/api/auth/zalo/link/start', { method: 'POST', cookie: await cookieFor(userId) });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'reauth_required' });
  });

  it('shows the link on Security and audits it', async () => {
    const userId = await seedUser();
    await linkZalo(userId, 'employee', 'z9');
    const status = await (await api('/api/auth/zalo/status', { cookie: await cookieFor(userId) })).json();
    expect(status).toMatchObject({ enabled: true, linked: { display_name: 'Zalo z9' } });
    expect(await actions()).toContain('zalo_linked');
  });

  it('will not link a Zalo account that belongs to someone else, or a second one', async () => {
    const a = await seedUser();
    const b = await seedUser();
    await linkZalo(a, 'employee', 'shared');
    expect((await linkZalo(b, 'employee', 'shared')).headers.get('Location')).toBe('https://ts.example.com/settings/security?zalo=taken');

    const again = await api('/api/auth/zalo/link/start', { method: 'POST', cookie: both(await cookieFor(a), await reauthCookieFor(a)) });
    expect(again.status).toBe(409);
    expect(await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM user_identities').first()).toEqual({ n: 1 });
  });

  it('links only to the person who started the link', async () => {
    const a = await seedUser();
    const b = await seedUser();
    const start = await api('/api/auth/zalo/link/start', { method: 'POST', cookie: both(await cookieFor(a), await reauthCookieFor(a)) });
    const state = new URL(((await start.json()) as { url: string }).url).searchParams.get('state')!;
    // The callback arrives in a browser signed in as someone else.
    const res = await callback(`code=code-zb&state=${state}`, both(await cookieFor(b), flowCookieFrom(start)));
    expect(res.headers.get('Location')).toBe('https://ts.example.com/settings/security?zalo=error&reason=other_account');
    expect(await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM user_identities').first()).toEqual({ n: 0 });
  });

  it('says when the profile step fails', async () => {
    const a = await seedUser();
    profileDown = true;
    const start = await api('/api/auth/zalo/link/start', { method: 'POST', cookie: both(await cookieFor(a), await reauthCookieFor(a)) });
    const state = new URL(((await start.json()) as { url: string }).url).searchParams.get('state')!;
    const res = await callback(`code=code-za&state=${state}`, both(await cookieFor(a), flowCookieFrom(start)));
    expect(res.headers.get('Location')).toBe(
      'https://ts.example.com/settings/security?zalo=error&reason=profile_id_-501+Personal+information+is+limited+due+to+IP+address+not+inside',
    );
    // Both the full profile and the id alone were asked for.
    expect(meCalls.map((m) => m.url)).toEqual(['https://graph.zalo.me/v2.0/me?fields=id,name', 'https://graph.zalo.me/v2.0/me?fields=id']);
  });

  it('signs profile calls with appsecret_proof', async () => {
    const a = await seedUser();
    const start = await api('/api/auth/zalo/link/start', { method: 'POST', cookie: both(await cookieFor(a), await reauthCookieFor(a)) });
    const state = new URL(((await start.json()) as { url: string }).url).searchParams.get('state')!;
    await callback(`code=code-za&state=${state}`, both(await cookieFor(a), flowCookieFrom(start)));
    // HMAC-SHA256("at-code-za", "test-only-zalo-secret"), hex.
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('test-only-zalo-secret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('at-code-za')));
    const expected = Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
    expect(meCalls[0].headers.get('appsecret_proof')).toBe(expected);
    expect(expected).toMatch(/^[0-9a-f]{64}$/);
  });

  it('links with the id alone when Zalo withholds the name', async () => {
    const a = await seedUser();
    nameWithheld = true;
    const start = await api('/api/auth/zalo/link/start', { method: 'POST', cookie: both(await cookieFor(a), await reauthCookieFor(a)) });
    const state = new URL(((await start.json()) as { url: string }).url).searchParams.get('state')!;
    const res = await callback(`code=code-za&state=${state}`, both(await cookieFor(a), flowCookieFrom(start)));
    expect(res.headers.get('Location')).toBe('https://ts.example.com/settings/security?zalo=linked');
    expect(await testEnv.DB.prepare('SELECT provider_user_id, display_name FROM user_identities').first()).toEqual({ provider_user_id: 'za', display_name: null });
  });

  it('a login flow cookie cannot be used to link, nor a link flow to sign in', async () => {
    const a = await seedUser();
    const { state, cookie } = await startLogin();
    const res = await callback(`code=code-za&state=${state}`, both(await cookieFor(a), cookie));
    expect(res.headers.get('Location')).toBe('https://ts.example.com/login?zalo=not_linked');
    expect(await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM user_identities').first()).toEqual({ n: 0 });
  });

  it('lets the person unlink their own Zalo', async () => {
    const userId = await seedUser();
    await linkZalo(userId, 'employee', 'z5');
    const res = await api('/api/auth/zalo/link', { method: 'DELETE', cookie: await cookieFor(userId) });
    expect(res.status).toBe(200);
    expect(await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM user_identities').first()).toEqual({ n: 0 });
    expect(await actions()).toContain('zalo_unlinked');

    const { state, cookie } = await startLogin();
    expect((await callback(`code=code-z5&state=${state}`, cookie)).headers.get('Location')).toBe('https://ts.example.com/login?zalo=not_linked');
  });
});

describe('admin and HR unlinking', () => {
  it('lets admin and HR remove someone else\'s Zalo with a fresh code, and lists it on Staff', async () => {
    const emp = await seedUser();
    const hr = await seedUser({ role: 'hr' });
    await linkZalo(emp, 'employee', 'ze');

    const list = (await (await api('/api/admin/users', { cookie: await cookieFor(hr, 'hr') })).json()) as { id: number; zalo: unknown }[];
    expect(list.find((u) => u.id === emp)!.zalo).toMatchObject({ display_name: 'Zalo ze' });
    expect(list.find((u) => u.id === hr)!.zalo).toBeNull();

    const noCode = await api(`/api/admin/users/${emp}/zalo/unlink`, { method: 'POST', cookie: await cookieFor(hr, 'hr') });
    expect(noCode.status).toBe(403);

    const ok = await api(`/api/admin/users/${emp}/zalo/unlink`, { method: 'POST', cookie: both(await cookieFor(hr, 'hr'), await reauthCookieFor(hr)) });
    expect(ok.status).toBe(200);
    expect(await testEnv.DB.prepare("SELECT actor_id, entity_id FROM audit_log WHERE action = 'zalo_unlinked_by_admin'").first()).toEqual({ actor_id: hr, entity_id: String(emp) });
  });

  it('does not let a manager or employee unlink someone else', async () => {
    const emp = await seedUser();
    const mgr = await seedUser({ role: 'manager' });
    await linkZalo(emp, 'employee', 'zm');
    const res = await api(`/api/admin/users/${emp}/zalo/unlink`, { method: 'POST', cookie: both(await cookieFor(mgr, 'manager'), await reauthCookieFor(mgr)) });
    expect(res.status).toBe(403);
    expect(await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM user_identities').first()).toEqual({ n: 1 });
  });
});

describe('Zalo on or off for the company', () => {
  const totpAdmin = async () => {
    const id = await seedUser({ role: 'admin' });
    return { id, cookie: both(await cookieFor(id, 'admin'), await totpReauthCookieFor(id)) };
  };
  const setZalo = (cookie: string, enabled: unknown) =>
    api('/api/admin/settings/zalo', { method: 'PUT', cookie, body: JSON.stringify({ enabled }), headers: { 'Content-Type': 'application/json' } });

  it('turning it off hides the button and refuses sign-in and linking, but keeps links', async () => {
    const a = await seedUser();
    await testEnv.DB.prepare(
      `INSERT INTO user_identities (user_id, provider, provider_user_id, display_name, linked_at) VALUES (?, 'zalo', 'za', 'Zalo za', '2026-12-15T00:00:00Z')`
    ).bind(a).run();
    const admin = await totpAdmin();
    const off = await setZalo(admin.cookie, false);
    expect(off.status).toBe(200);
    expect(await off.json()).toMatchObject({ zalo_sign_in: { enabled: false, configured: true } });

    expect(await (await api('/api/auth/providers')).json()).toMatchObject({ zalo: false });
    const login = await api('/api/auth/zalo/login', { redirect: 'manual' });
    expect(login.headers.get('Location')).toBe('https://ts.example.com/login?zalo=off');
    const start = await api('/api/auth/zalo/link/start', { method: 'POST', cookie: both(await cookieFor(a), await reauthCookieFor(a)) });
    expect(start.status).toBe(400);
    const status = await (await api('/api/auth/zalo/status', { cookie: await cookieFor(a) })).json();
    expect(status).toMatchObject({ enabled: false, linked: { display_name: 'Zalo za' } });
    expect(await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM user_identities').first()).toEqual({ n: 1 });

    const log = await testEnv.DB.prepare(`SELECT actor_id, before_json, after_json FROM audit_log WHERE action = 'zalo_sign_in_changed'`).first();
    expect(log).toMatchObject({ actor_id: admin.id, before_json: '{"enabled":true}', after_json: '{"enabled":false}' });

    const on = await setZalo(admin.cookie, true);
    expect(await on.json()).toMatchObject({ zalo_sign_in: { enabled: true } });
    expect(await (await api('/api/auth/providers')).json()).toMatchObject({ zalo: true });
  });

  it('is off when never set', async () => {
    await testEnv.DB.prepare(`DELETE FROM app_settings WHERE key = 'zalo_sign_in'`).run();
    expect(await (await api('/api/auth/providers')).json()).toMatchObject({ zalo: false });
  });

  it('only admin with the authenticator code can change it', async () => {
    const id = await seedUser({ role: 'admin' });
    expect((await setZalo(both(await cookieFor(id, 'admin'), await reauthCookieFor(id)), false)).status).toBe(403);
    const hr = await seedUser({ role: 'hr' });
    expect((await setZalo(both(await cookieFor(hr, 'hr'), await totpReauthCookieFor(hr)), false)).status).toBe(403);
    expect((await setZalo((await totpAdmin()).cookie, 'no')).status).toBe(400);
  });
});
