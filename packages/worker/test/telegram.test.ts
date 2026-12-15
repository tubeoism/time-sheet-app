import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, both, cookieFor, reauthCookieFor, seedUser, testEnv, totpReauthCookieFor } from './helpers';
import { resetJwksCache } from '../src/lib/telegram';
import { setInitDataPublicKeyForTests } from '../src/lib/telegram-webapp';

// Fake Telegram: the authorization code "code-<n>" belongs to Telegram user id <n>,
// whose ID token carries the opaque subject "opaque-<n>" and the numeric claim id = <n>.
const CLIENT_ID = '123456789';
let goodKey: CryptoKeyPair;
let otherKey: CryptoKeyPair;
let tokenCalls: { headers: Headers; body: URLSearchParams }[] = [];
let jwksCalls = 0;
let tokenError: string | null = null;
let signWith: 'good' | 'other' = 'good';
let claimOverrides: Record<string, unknown> = {};

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));

async function idToken(sub: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = enc({ alg: 'RS256', kid: 'k1', typ: 'JWT' });
  const payload = enc({ iss: 'https://oauth.telegram.org', aud: Number(CLIENT_ID), sub: `opaque-${sub}`, iat: now, exp: now + 3600, id: Number(sub) || sub, name: `Tele ${sub}`, preferred_username: `u${sub}`, ...claimOverrides });
  const key = signWith === 'good' ? goodKey.privateKey : otherKey.privateKey;
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${payload}`)));
  return `${header}.${payload}.${b64url(sig)}`;
}

const rsa = () =>
  crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']) as Promise<CryptoKeyPair>;

beforeAll(async () => {
  goodKey = await rsa();
  otherKey = await rsa();
});

beforeEach(async () => {
  await testEnv.DB.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES ('telegram_sign_in', 'on', '2026-12-15T00:00:00Z')`).run();
  resetJwksCache();
  tokenCalls = [];
  jwksCalls = 0;
  tokenError = null;
  signWith = 'good';
  claimOverrides = {};
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === 'https://oauth.telegram.org/token') {
      const body = new URLSearchParams(String(init?.body));
      tokenCalls.push({ headers: new Headers(init?.headers), body });
      if (tokenError) return Response.json({ error: tokenError, error_description: 'Code is invalid' }, { status: 400 });
      const sub = (body.get('code') ?? '').replace(/^code-/, '');
      return Response.json({ access_token: 'at', token_type: 'Bearer', expires_in: 3600, id_token: await idToken(sub) });
    }
    if (url === 'https://oauth.telegram.org/.well-known/jwks.json') {
      jwksCalls++;
      const jwk = (await crypto.subtle.exportKey('jwk', goodKey.publicKey)) as JsonWebKey;
      return Response.json({ keys: [{ ...jwk, kid: 'k1', alg: 'RS256', use: 'sig' }] });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
});

afterEach(() => vi.restoreAllMocks());

const flowCookieFrom = (res: Response): string => res.headers.getSetCookie().find((h) => h.startsWith('tg_oauth='))!.split(';')[0];
const sessionCookieFrom = (res: Response): string | null => {
  const c = res.headers.getSetCookie().find((h) => h.startsWith('auth_token=') && !h.startsWith('auth_token=;'));
  return c ? c.split(';')[0] : null;
};
const callback = (query: string, cookie: string) => api(`/api/auth/telegram/callback?${query}`, { cookie, redirect: 'manual' });

async function startLink(userId: number): Promise<{ state: string; cookie: string }> {
  const start = await api('/api/auth/telegram/link/start', { method: 'POST', cookie: both(await cookieFor(userId), await reauthCookieFor(userId)) });
  expect(start.status).toBe(200);
  const state = new URL(((await start.json()) as { url: string }).url).searchParams.get('state')!;
  return { state, cookie: flowCookieFrom(start) };
}

async function link(userId: number, sub: string): Promise<Response> {
  const { state, cookie } = await startLink(userId);
  return callback(`code=code-${sub}&state=${state}`, both(await cookieFor(userId), cookie));
}

describe('Telegram sign-in', () => {
  it('shows the button only when switched on', async () => {
    expect(await (await api('/api/auth/providers')).json()).toMatchObject({ telegram: true });
    await testEnv.DB.prepare(`DELETE FROM app_settings WHERE key = 'telegram_sign_in'`).run();
    expect(await (await api('/api/auth/providers')).json()).toMatchObject({ telegram: false });
    const res = await api('/api/auth/telegram/login', { redirect: 'manual' });
    expect(res.headers.get('Location')).toBe('https://ts.example.com/login?telegram=off');
  });

  it('sends the browser to Telegram with PKCE and no phone scope', async () => {
    const res = await api('/api/auth/telegram/login', { redirect: 'manual' });
    expect(res.status).toBe(302);
    const url = new URL(res.headers.get('Location')!);
    expect(url.origin + url.pathname).toBe('https://oauth.telegram.org/auth');
    expect(url.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(url.searchParams.get('redirect_uri')).toBe('https://ts.example.com/api/auth/telegram/callback');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toBe('openid profile');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get('state')).toBeTruthy();
    expect(url.searchParams.get('origin')).toBe('https://ts.example.com');
    const cookie = res.headers.getSetCookie().find((h) => h.startsWith('tg_oauth='))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\/api\/auth\/telegram/);
  });

  it('links an account, then signs in with it', async () => {
    const a = await seedUser();
    const linked = await link(a, '555');
    expect(linked.headers.get('Location')).toBe('https://ts.example.com/settings/security?telegram=linked');
    expect(await testEnv.DB.prepare('SELECT provider, provider_user_id, display_name FROM user_identities').first()).toEqual({ provider: 'telegram', provider_user_id: '555', display_name: 'Tele 555' });

    // The token call authenticates with HTTP Basic; the secret is never in the body.
    const call = tokenCalls[0];
    expect(call.headers.get('Authorization')).toBe(`Basic ${btoa(`${CLIENT_ID}:test-only-telegram-secret`)}`);
    expect(call.body.get('grant_type')).toBe('authorization_code');
    expect(call.body.get('redirect_uri')).toBe('https://ts.example.com/api/auth/telegram/callback');
    expect(call.body.get('client_id')).toBe(CLIENT_ID);
    expect(call.body.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(call.body.toString()).not.toContain('test-only-telegram-secret');

    const start = await api('/api/auth/telegram/login', { redirect: 'manual' });
    const state = new URL(start.headers.get('Location')!).searchParams.get('state')!;
    const res = await callback(`code=code-555&state=${state}`, flowCookieFrom(start));
    expect(res.headers.get('Location')).toBe('https://ts.example.com/');
    expect(sessionCookieFrom(res)).toBeTruthy();
    const audit = await testEnv.DB.prepare(`SELECT action, after_json FROM audit_log WHERE action IN ('telegram_linked', 'login') ORDER BY id`).all();
    expect(audit.results.map((r) => r.action)).toEqual(['telegram_linked', 'login']);
    expect(audit.results[1].after_json).toBe('{"method":"telegram"}');
    // Keys were fetched once and cached.
    expect(jwksCalls).toBe(1);
  });

  it('does not sign in an account nobody linked', async () => {
    const start = await api('/api/auth/telegram/login', { redirect: 'manual' });
    const state = new URL(start.headers.get('Location')!).searchParams.get('state')!;
    const res = await callback(`code=code-999&state=${state}`, flowCookieFrom(start));
    expect(res.headers.get('Location')).toBe('https://ts.example.com/login?telegram=not_linked');
    expect(sessionCookieFrom(res)).toBeNull();
  });

  it('rejects an ID token not signed by Telegram', async () => {
    const a = await seedUser();
    signWith = 'other';
    const res = await link(a, '555');
    expect(res.headers.get('Location')).toBe('https://ts.example.com/settings/security?telegram=error&reason=id_token_bad_signature');
    expect(await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM user_identities').first()).toEqual({ n: 0 });
  });

  it('rejects an ID token for another bot, from another issuer, or expired', async () => {
    const a = await seedUser();
    claimOverrides = { aud: 111 };
    expect((await link(a, '555')).headers.get('Location')).toContain('reason=id_token_bad_audience');
    claimOverrides = { iss: 'https://evil.example' };
    expect((await link(a, '555')).headers.get('Location')).toContain('reason=id_token_bad_issuer');
    claimOverrides = { exp: Math.floor(Date.now() / 1000) - 600 };
    expect((await link(a, '555')).headers.get('Location')).toContain('reason=id_token_expired');
    expect(await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM user_identities').first()).toEqual({ n: 0 });
  });

  it('says when the code exchange fails', async () => {
    const a = await seedUser();
    tokenError = 'invalid_grant';
    const res = await link(a, '555');
    expect(res.headers.get('Location')).toBe('https://ts.example.com/settings/security?telegram=error&reason=token_invalid_grant+Code+is+invalid');
  });

  it('rejects a wrong state', async () => {
    const a = await seedUser();
    const { cookie } = await startLink(a);
    const res = await callback('code=code-555&state=forged', both(await cookieFor(a), cookie));
    expect(res.headers.get('Location')).toBe('https://ts.example.com/settings/security?telegram=error&reason=state_mismatch');
  });

  it('a Telegram account links to one person only', async () => {
    const a = await seedUser();
    const b = await seedUser();
    await link(a, '555');
    expect((await link(b, '555')).headers.get('Location')).toBe('https://ts.example.com/settings/security?telegram=taken');
  });

  it('lets people unlink their own, and admin or HR unlink anyone', async () => {
    const a = await seedUser();
    await link(a, '555');
    expect(await (await api('/api/auth/telegram/status', { cookie: await cookieFor(a) })).json()).toMatchObject({ enabled: true, linked: { display_name: 'Tele 555' } });
    expect((await api('/api/auth/telegram/link', { method: 'DELETE', cookie: await cookieFor(a) })).status).toBe(200);
    await link(a, '556');
    const hr = await seedUser({ role: 'hr' });
    const res = await api(`/api/admin/users/${a}/telegram/unlink`, { method: 'POST', cookie: both(await cookieFor(hr, 'hr'), await reauthCookieFor(hr)) });
    expect(res.status).toBe(200);
    expect(await testEnv.DB.prepare('SELECT COUNT(*) AS n FROM user_identities').first()).toEqual({ n: 0 });
    const staff = await seedUser({ role: 'employee' });
    expect((await api(`/api/admin/users/${a}/telegram/unlink`, { method: 'POST', cookie: both(await cookieFor(staff), await reauthCookieFor(staff)) })).status).toBe(403);
    const actions = await testEnv.DB.prepare(`SELECT action FROM audit_log WHERE action LIKE 'telegram_%' ORDER BY id`).all();
    expect(actions.results.map((r) => r.action)).toEqual(['telegram_linked', 'telegram_unlinked', 'telegram_linked', 'telegram_unlinked_by_admin']);
  });

  it('only admin with the authenticator code switches it on or off', async () => {
    const id = await seedUser({ role: 'admin' });
    const put = (cookie: string, enabled: unknown) => api('/api/admin/settings/telegram', { method: 'PUT', cookie, body: JSON.stringify({ enabled }) });
    expect((await put(both(await cookieFor(id, 'admin'), await reauthCookieFor(id)), false)).status).toBe(403);
    const ok = await put(both(await cookieFor(id, 'admin'), await totpReauthCookieFor(id)), false);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ telegram_sign_in: { enabled: false, configured: true } });
    expect(await (await api('/api/auth/providers')).json()).toMatchObject({ telegram: false });
    const log = await testEnv.DB.prepare(`SELECT before_json, after_json FROM audit_log WHERE action = 'telegram_sign_in_changed'`).first();
    expect(log).toEqual({ before_json: '{"enabled":true}', after_json: '{"enabled":false}' });
  });

  it('moves a link saved under the old subject to the numeric Telegram id', async () => {
    const a = await seedUser();
    await testEnv.DB.prepare(`INSERT INTO user_identities (user_id, provider, provider_user_id, display_name, linked_at) VALUES (?, 'telegram', 'opaque-777', 'Old', '2026-12-15T00:00:00Z')`).bind(a).run();
    const start = await api('/api/auth/telegram/login', { redirect: 'manual' });
    const state = new URL(start.headers.get('Location')!).searchParams.get('state')!;
    const res = await callback(`code=code-777&state=${state}`, flowCookieFrom(start));
    expect(res.headers.get('Location')).toBe('https://ts.example.com/');
    expect(await testEnv.DB.prepare('SELECT user_id, provider_user_id FROM user_identities').first()).toEqual({ user_id: a, provider_user_id: '777' });
  });
});

// Fake Telegram Mini App: init data signed with a test Ed25519 key in place of Telegram's.
describe('Telegram Mini App sign-in', () => {
  let edKey: CryptoKeyPair;
  let edOther: CryptoKeyPair;
  const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

  beforeAll(async () => {
    edKey = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    edOther = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    setInitDataPublicKeyForTests(hex(await crypto.subtle.exportKey('raw', edKey.publicKey)));
  });
  afterAll(() => setInitDataPublicKeyForTests(null));

  async function initData(opts: { userId?: number; authDate?: number; botId?: string; key?: CryptoKeyPair; extra?: Record<string, string> } = {}): Promise<string> {
    const params = new URLSearchParams({
      auth_date: String(opts.authDate ?? Math.floor(Date.now() / 1000)),
      query_id: 'AAH',
      user: JSON.stringify({ id: opts.userId ?? 555, first_name: 'Tele', last_name: 'Mini', username: 'tele' }),
      ...opts.extra,
    });
    const lines = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort();
    const text = [`${opts.botId ?? CLIENT_ID}:WebAppData`, ...lines].join('\n');
    const sig = await crypto.subtle.sign('Ed25519', (opts.key ?? edKey).privateKey, new TextEncoder().encode(text));
    params.set('signature', b64url(new Uint8Array(sig)));
    params.set('hash', 'not-checked-here');
    return params.toString();
  }
  const miniLogin = (init_data: string) => api('/api/auth/telegram/miniapp', { method: 'POST', body: JSON.stringify({ init_data }) });

  it('signs in a linked account from the Mini App', async () => {
    const a = await seedUser();
    await link(a, '555');
    const res = await miniLogin(await initData());
    expect(res.status).toBe(200);
    expect(sessionCookieFrom(res)).toBeTruthy();
    expect(((await res.json()) as { user: { id: number } }).user.id).toBe(a);
    const log = await testEnv.DB.prepare(`SELECT after_json FROM audit_log WHERE action = 'login' ORDER BY id DESC`).first();
    expect(log).toEqual({ after_json: '{"method":"telegram_miniapp"}' });
    expect(await testEnv.DB.prepare('SELECT display_name, last_login_at IS NOT NULL AS seen FROM user_identities').first()).toEqual({ display_name: 'Tele Mini', seen: 1 });
  });

  it('refuses an account nobody linked, or one that is no longer active', async () => {
    const res = await miniLogin(await initData({ userId: 999 }));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'telegram_not_linked' });
    const a = await seedUser({ status: 'inactive' });
    await testEnv.DB.prepare(`INSERT INTO user_identities (user_id, provider, provider_user_id, display_name, linked_at) VALUES (?, 'telegram', '444', null, '2026-12-15T00:00:00Z')`).bind(a).run();
    expect((await miniLogin(await initData({ userId: 444 }))).status).toBe(403);
  });

  it('refuses data not signed by Telegram, for another bot, edited, too old or from the future', async () => {
    const a = await seedUser();
    await link(a, '555');
    const now = Math.floor(Date.now() / 1000);
    const code = async (data: string) => {
      const res = await miniLogin(data);
      expect(res.status).toBe(401);
      expect(sessionCookieFrom(res)).toBeNull();
      return ((await res.json()) as { error: string }).error;
    };
    expect(await code(await initData({ key: edOther }))).toContain('bad_signature');
    expect(await code(await initData({ botId: '111' }))).toContain('bad_signature');
    const edited = (await initData()).replace('query_id=AAH', 'query_id=AAX');
    expect(await code(edited)).toContain('bad_signature');
    expect(await code(await initData({ authDate: now - 2 * 3600 }))).toContain('expired');
    expect(await code(await initData({ authDate: now + 600 }))).toContain('not_yet_valid');
    expect(await code('auth_date=1&user=%7B%7D')).toContain('no_signature');
  });

  it('is refused while Telegram sign-in is switched off', async () => {
    await testEnv.DB.prepare(`DELETE FROM app_settings WHERE key = 'telegram_sign_in'`).run();
    const res = await miniLogin(await initData());
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'telegram_off' });
  });
});
