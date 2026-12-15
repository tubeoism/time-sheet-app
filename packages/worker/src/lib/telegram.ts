import { parse, serialize } from 'cookie';
import type { Env } from '../env';
import { signJwt, verifyJwt } from './jwt';
import { codeChallenge, randomToken } from './zalo';

// "Log In With Telegram": OpenID Connect, authorization code flow with PKCE.
// We keep only Telegram's subject id for this bot and the display name; the
// access token is never used and the ID token is dropped after it is checked.
// https://core.telegram.org/bots/telegram-login
export const TELEGRAM_ISSUER = 'https://oauth.telegram.org';
export const TELEGRAM_AUTHORIZE_URL = 'https://oauth.telegram.org/auth';
export const TELEGRAM_TOKEN_URL = 'https://oauth.telegram.org/token';
export const TELEGRAM_JWKS_URL = 'https://oauth.telegram.org/.well-known/jwks.json';
/** No phone scope: we do not want staff phone numbers. */
const SCOPE = 'openid profile';

const FLOW_COOKIE = 'tg_oauth';
const FLOW_COOKIE_PATH = '/api/auth/telegram';
const FLOW_TTL_SECONDS = 60 * 10;
const CLOCK_SKEW_SECONDS = 60;
const JWKS_TTL_MS = 60 * 60 * 1000;

export type TelegramMode = 'login' | 'link';

export interface TelegramFlow extends Record<string, unknown> {
  purpose: 'telegram_oauth';
  state: string;
  verifier: string;
  mode: TelegramMode;
  /** The signed-in user who started a link. */
  sub?: number;
  exp: number;
}

export interface TelegramConfig {
  /** The bot's numeric id, which is also the ID token's audience. */
  clientId: string;
  secret: string;
  appUrl: string;
  redirectUri: string;
}

export function telegramConfig(env: Env): TelegramConfig | null {
  const clientId = env.TELEGRAM_CLIENT_ID?.trim();
  const secret = env.TELEGRAM_CLIENT_SECRET?.trim();
  const appUrl = env.APP_URL?.trim().replace(/\/+$/, '');
  if (!clientId || !secret || !appUrl) return null;
  return { clientId, secret, appUrl, redirectUri: `${appUrl}/api/auth/telegram/callback` };
}

export async function startFlow(env: Env, cfg: TelegramConfig, mode: TelegramMode, sub?: number): Promise<{ url: string; cookie: string }> {
  const flow: TelegramFlow = {
    purpose: 'telegram_oauth',
    state: randomToken(16),
    verifier: randomToken(32),
    mode,
    ...(sub !== undefined ? { sub } : {}),
    exp: Math.floor(Date.now() / 1000) + FLOW_TTL_SECONDS,
  };
  const url = new URL(TELEGRAM_AUTHORIZE_URL);
  url.searchParams.set('client_id', cfg.clientId);
  url.searchParams.set('redirect_uri', cfg.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', SCOPE);
  url.searchParams.set('state', flow.state);
  url.searchParams.set('code_challenge', await codeChallenge(flow.verifier));
  url.searchParams.set('code_challenge_method', 'S256');
  // Not in Telegram's written docs, but oauth.telegram.org/auth answers
  // "origin required" without it. It must be one of the bot's Allowed URLs.
  url.searchParams.set('origin', new URL(cfg.appUrl).origin);
  const cookie = serialize(FLOW_COOKIE, await signJwt(flow, env.JWT_SECRET), {
    httpOnly: true,
    secure: true,
    // Lax: the cookie must come back on Telegram's top-level redirect to our callback.
    sameSite: 'lax',
    path: FLOW_COOKIE_PATH,
    maxAge: FLOW_TTL_SECONDS,
  });
  return { url: url.toString(), cookie };
}

export async function readFlow(request: Request, secret: string): Promise<TelegramFlow | null> {
  const header = request.headers.get('Cookie');
  const token = header ? parse(header)[FLOW_COOKIE] : undefined;
  if (!token) return null;
  try {
    const flow = await verifyJwt<TelegramFlow>(token, secret);
    return flow && flow.purpose === 'telegram_oauth' ? flow : null;
  } catch {
    return null;
  }
}

export function clearFlowCookie(): string {
  return serialize(FLOW_COOKIE, '', { httpOnly: true, secure: true, sameSite: 'lax', path: FLOW_COOKIE_PATH, maxAge: 0 });
}

export interface TelegramProfile {
  /** Numeric Telegram user id: the same id a Mini App sees, so links are keyed by it. */
  id: string;
  /** The ID token's opaque subject; older links were stored under it. */
  sub: string;
  name: string | null;
}

/** A failed step with Telegram (never holds a token or the secret). */
export class TelegramError extends Error {
  constructor(readonly step: 'token' | 'id_token', readonly code: string, readonly detail: string) {
    super(`telegram ${step} failed (${code}${detail ? `, ${detail}` : ''})`);
  }

  /** Short, URL-safe reason shown to the person, e.g. "id_token_bad_signature". */
  get reason(): string {
    return `${this.step}_${this.code}${this.detail ? ` ${this.detail}` : ''}`;
  }
}

function clean(v: unknown, max: number): string {
  return v === undefined || v === null ? '' : String(v).replace(/[^A-Za-z0-9 _.-]/g, '').trim().slice(0, max);
}

function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

function b64urlJson<T>(s: string): T | null {
  try {
    return JSON.parse(new TextDecoder().decode(b64urlToBytes(s))) as T;
  } catch {
    return null;
  }
}

interface Jwk extends JsonWebKey {
  kid?: string;
  alg?: string;
}

let jwksCache: { at: number; keys: Jwk[] } | null = null;

/** Test hook: forget cached signing keys. */
export function resetJwksCache(): void {
  jwksCache = null;
}

async function signingKeys(force: boolean): Promise<Jwk[]> {
  if (!force && jwksCache && Date.now() - jwksCache.at < JWKS_TTL_MS) return jwksCache.keys;
  const res = await fetch(TELEGRAM_JWKS_URL);
  const body = (await res.json().catch(() => null)) as { keys?: Jwk[] } | null;
  if (!res.ok || !Array.isArray(body?.keys)) throw new TelegramError('id_token', 'no_jwks', `http${res.status}`);
  jwksCache = { at: Date.now(), keys: body.keys };
  return body.keys;
}

type KeyImport = Parameters<SubtleCrypto['importKey']>[2];
type VerifyAlg = Parameters<SubtleCrypto['verify']>[0];
const ALGS: Record<string, { import: KeyImport; verify: VerifyAlg }> = {
  RS256: { import: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, verify: { name: 'RSASSA-PKCS1-v1_5' } },
  ES256: { import: { name: 'ECDSA', namedCurve: 'P-256' }, verify: { name: 'ECDSA', hash: 'SHA-256' } },
};

interface IdTokenClaims {
  iss?: string;
  aud?: string | number | (string | number)[];
  sub?: string | number;
  /** The numeric Telegram user id (profile scope); the same id Mini Apps get. */
  id?: string | number;
  exp?: number;
  iat?: number;
  name?: string;
  given_name?: string;
  family_name?: string;
  preferred_username?: string;
}

/** Checks the ID token's signature against Telegram's published keys, then issuer, audience and expiry. */
export async function verifyIdToken(idToken: string, cfg: TelegramConfig, nowSeconds = Math.floor(Date.now() / 1000)): Promise<IdTokenClaims> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new TelegramError('id_token', 'malformed', '');
  const header = b64urlJson<{ alg?: string; kid?: string }>(parts[0]);
  const claims = b64urlJson<IdTokenClaims>(parts[1]);
  if (!header || !claims) throw new TelegramError('id_token', 'malformed', '');
  const alg = header.alg ? ALGS[header.alg] : undefined;
  if (!alg) throw new TelegramError('id_token', 'unsupported_alg', clean(header.alg, 10));

  const pick = (keys: Jwk[]) => (header.kid ? keys.find((k) => k.kid === header.kid) : keys.find((k) => !k.alg || k.alg === header.alg));
  // A key we have not seen yet may be a rotation: refetch once.
  const jwk = pick(await signingKeys(false)) ?? pick(await signingKeys(true));
  if (!jwk) throw new TelegramError('id_token', 'unknown_key', '');

  let valid = false;
  try {
    const key = await crypto.subtle.importKey('jwk', jwk, alg.import, false, ['verify']);
    valid = await crypto.subtle.verify(alg.verify, key, b64urlToBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  } catch {
    valid = false;
  }
  if (!valid) throw new TelegramError('id_token', 'bad_signature', '');

  if (claims.iss !== TELEGRAM_ISSUER) throw new TelegramError('id_token', 'bad_issuer', '');
  const aud = Array.isArray(claims.aud) ? claims.aud.map(String) : [String(claims.aud ?? '')];
  if (!aud.includes(cfg.clientId)) throw new TelegramError('id_token', 'bad_audience', '');
  if (typeof claims.exp !== 'number' || claims.exp + CLOCK_SKEW_SECONDS < nowSeconds) throw new TelegramError('id_token', 'expired', '');
  if (typeof claims.iat === 'number' && claims.iat - CLOCK_SKEW_SECONDS > nowSeconds) throw new TelegramError('id_token', 'not_yet_valid', '');
  if (claims.sub === undefined || claims.sub === null || String(claims.sub) === '') throw new TelegramError('id_token', 'no_subject', '');
  return claims;
}

/** Exchanges the code and checks the ID token. Throws TelegramError on any failure. */
export async function fetchTelegramProfile(cfg: TelegramConfig, code: string, verifier: string): Promise<TelegramProfile> {
  const res = await fetch(TELEGRAM_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${btoa(`${cfg.clientId}:${cfg.secret}`)}`,
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: cfg.redirectUri,
      client_id: cfg.clientId,
      code_verifier: verifier,
    }).toString(),
  });
  const token = (await res.json().catch(() => null)) as { id_token?: string; error?: string; error_description?: string } | null;
  if (!res.ok || !token?.id_token) {
    throw new TelegramError('token', clean(token?.error ?? `http${res.status}`, 30) || 'none', clean(token?.error_description, 60));
  }
  const claims = await verifyIdToken(token.id_token, cfg);
  const fullName = claims.name ?? [claims.given_name, claims.family_name].filter(Boolean).join(' ');
  const display = (fullName || claims.preferred_username || '').trim().slice(0, 100);
  // Keyed by the numeric Telegram user id, so the Mini App (which only knows
  // that id) finds the same link. `sub` is an opaque id Telegram may make
  // different from it; links made before this change are keyed by `sub`.
  const telegramId = claims.id !== undefined && claims.id !== null && String(claims.id) !== '' ? String(claims.id) : String(claims.sub);
  return { id: telegramId, sub: String(claims.sub), name: display || null };
}
