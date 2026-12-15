import { parse, serialize } from 'cookie';
import type { Env } from '../env';
import { signJwt, verifyJwt } from './jwt';

// Zalo sign-in (OAuth v4 with PKCE). We keep nothing from Zalo but the user's
// id for this app and their display name; the access token is used once to
// read the profile and then dropped.
export const ZALO_AUTHORIZE_URL = 'https://oauth.zaloapp.com/v4/permission';
export const ZALO_TOKEN_URL = 'https://oauth.zaloapp.com/v4/access_token';
export const ZALO_PROFILE_URL = 'https://graph.zalo.me/v2.0/me?fields=id,name';

const FLOW_COOKIE = 'zalo_oauth';
const FLOW_COOKIE_PATH = '/api/auth/zalo';
const FLOW_TTL_SECONDS = 60 * 10;

export type ZaloMode = 'login' | 'link';

export interface ZaloFlow extends Record<string, unknown> {
  purpose: 'zalo_oauth';
  state: string;
  verifier: string;
  mode: ZaloMode;
  /** The signed-in user who started a link. */
  sub?: number;
  exp: number;
}

export interface ZaloConfig {
  appId: string;
  secret: string;
  appUrl: string;
  redirectUri: string;
}

export function zaloConfig(env: Env): ZaloConfig | null {
  const appId = env.ZALO_APP_ID?.trim();
  const secret = env.ZALO_APP_SECRET?.trim();
  const appUrl = env.APP_URL?.trim().replace(/\/+$/, '');
  if (!appId || !secret || !appUrl) return null;
  return { appId, secret, appUrl, redirectUri: `${appUrl}/api/auth/zalo/callback` };
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomToken(bytes = 32): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** PKCE S256: base64url(SHA-256(verifier)), no padding. */
export async function codeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

/** Starts a flow: returns the Zalo URL to send the browser to and the cookie that binds it to this browser. */
export async function startFlow(env: Env, cfg: ZaloConfig, mode: ZaloMode, sub?: number): Promise<{ url: string; cookie: string }> {
  const flow: ZaloFlow = {
    purpose: 'zalo_oauth',
    state: randomToken(16),
    verifier: randomToken(32),
    mode,
    ...(sub !== undefined ? { sub } : {}),
    exp: Math.floor(Date.now() / 1000) + FLOW_TTL_SECONDS,
  };
  const url = new URL(ZALO_AUTHORIZE_URL);
  url.searchParams.set('app_id', cfg.appId);
  url.searchParams.set('redirect_uri', cfg.redirectUri);
  url.searchParams.set('code_challenge', await codeChallenge(flow.verifier));
  url.searchParams.set('state', flow.state);
  const cookie = serialize(FLOW_COOKIE, await signJwt(flow, env.JWT_SECRET), {
    httpOnly: true,
    secure: true,
    // Lax: the cookie must come back on Zalo's top-level redirect to our callback.
    sameSite: 'lax',
    path: FLOW_COOKIE_PATH,
    maxAge: FLOW_TTL_SECONDS,
  });
  return { url: url.toString(), cookie };
}

export async function readFlow(request: Request, secret: string): Promise<ZaloFlow | null> {
  const header = request.headers.get('Cookie');
  const token = header ? parse(header)[FLOW_COOKIE] : undefined;
  if (!token) return null;
  try {
    const flow = await verifyJwt<ZaloFlow>(token, secret);
    return flow && flow.purpose === 'zalo_oauth' ? flow : null;
  } catch {
    return null;
  }
}

export function clearFlowCookie(): string {
  return serialize(FLOW_COOKIE, '', { httpOnly: true, secure: true, sameSite: 'lax', path: FLOW_COOKIE_PATH, maxAge: 0 });
}

/** Constant-time comparison for the state value. */
export function sameState(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export interface ZaloProfile {
  id: string;
  name: string | null;
}

/** A failed step with Zalo, with Zalo's own error code and name (never the token or secret). */
export class ZaloError extends Error {
  constructor(readonly step: 'token' | 'profile', readonly code: string, readonly zaloName: string) {
    super(`zalo ${step} failed (${code}${zaloName ? `, ${zaloName}` : ''})`);
  }

  /** Short, URL-safe reason shown to the person, e.g. "token_-14019 Invalid code verifier". */
  get reason(): string {
    return `${this.step}_${this.code}${this.zaloName ? ` ${this.zaloName}` : ''}`;
  }
}

function clean(v: unknown, max: number): string {
  return v === undefined || v === null ? '' : String(v).replace(/[^A-Za-z0-9 _.-]/g, '').trim().slice(0, max);
}

/** Exchanges the code and reads the profile. Throws ZaloError on any Zalo error; the token is never returned. */
export async function fetchZaloProfile(cfg: ZaloConfig, code: string, verifier: string): Promise<ZaloProfile> {
  const tokenRes = await fetch(ZALO_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', secret_key: cfg.secret },
    body: new URLSearchParams({ app_id: cfg.appId, code, grant_type: 'authorization_code', code_verifier: verifier }).toString(),
  });
  const token = (await tokenRes.json().catch(() => null)) as
    | { access_token?: string; error?: number | string; error_name?: string; error_description?: string; message?: string }
    | null;
  if (!tokenRes.ok || !token?.access_token) {
    throw new ZaloError('token', clean(token?.error ?? `http${tokenRes.status}`, 12) || 'none', clean(token?.error_name ?? token?.error_description ?? token?.message, 60));
  }

  const meRes = await fetch(ZALO_PROFILE_URL, { headers: { access_token: token.access_token } });
  const me = (await meRes.json().catch(() => null)) as { id?: string | number; name?: string; error?: number; message?: string } | null;
  if (!meRes.ok || !me || (me.error !== undefined && me.error !== 0) || me.id === undefined || me.id === null || String(me.id) === '') {
    throw new ZaloError('profile', clean(me?.error ?? `http${meRes.status}`, 12) || 'none', clean(me?.message, 60));
  }
  const name = typeof me.name === 'string' && me.name.trim() ? me.name.trim().slice(0, 100) : null;
  return { id: String(me.id), name };
}
