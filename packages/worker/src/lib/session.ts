import { parse, serialize } from 'cookie';
import { signJwt, verifyJwt } from './jwt';
import { isPrivileged } from '../domain/roles';

const SESSION_COOKIE = 'auth_token';
const PENDING_COOKIE = 'pending_2fa';
const REAUTH_COOKIE = 'reauth';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const PRIVILEGED_SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours for admin, HR and Director
const PENDING_TTL_SECONDS = 60 * 5; // 5 minutes
export const REAUTH_TTL_SECONDS = 60 * 10; // 10 minutes

/** Admin, HR and Director sessions are short: they change staff data or decide requests. */
export function sessionTtlSeconds(role: string): number {
  return isPrivileged(role) ? PRIVILEGED_SESSION_TTL_SECONDS : SESSION_TTL_SECONDS;
}

export type ReauthMethod = 'email' | 'totp';

export interface ReauthPayload extends Record<string, unknown> {
  sub: number;
  purpose: 'reauth';
  /** How the user confirmed; admin settings need 'totp'. Older tokens have none (= email). */
  method?: ReauthMethod;
  exp: number;
}

export interface SessionPayload extends Record<string, unknown> {
  sub: number;
  email: string;
  role: string;
  purpose: 'session';
  exp: number;
}

export interface PendingTotpPayload extends Record<string, unknown> {
  sub: number;
  purpose: 'totp_verify' | 'totp_enroll';
  exp: number;
}

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get('Cookie');
  if (!header) return undefined;
  return parse(header)[name];
}

export async function createSession(userId: number, email: string, role: string, secret: string): Promise<string> {
  const payload: SessionPayload = {
    sub: userId,
    email,
    role,
    purpose: 'session',
    exp: Math.floor(Date.now() / 1000) + sessionTtlSeconds(role),
  };
  return signJwt(payload, secret);
}

export async function getSession(request: Request, secret: string): Promise<SessionPayload | null> {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const payload = await verifyJwt<SessionPayload>(token, secret);
  if (!payload || payload.purpose !== 'session') return null;
  return payload;
}

export function setSessionCookie(token: string, role: string): string {
  return serialize(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: sessionTtlSeconds(role),
  });
}

/** Proof of a fresh second check (email code or TOTP) for sensitive actions. */
export async function createReauthToken(userId: number, secret: string, method: ReauthMethod = 'email'): Promise<string> {
  const payload: ReauthPayload = { sub: userId, purpose: 'reauth', method, exp: Math.floor(Date.now() / 1000) + REAUTH_TTL_SECONDS };
  return signJwt(payload, secret);
}

export async function getReauth(request: Request, secret: string): Promise<ReauthPayload | null> {
  const token = readCookie(request, REAUTH_COOKIE);
  if (!token) return null;
  const payload = await verifyJwt<ReauthPayload>(token, secret);
  if (!payload || payload.purpose !== 'reauth') return null;
  return payload;
}

export function setReauthCookie(token: string): string {
  return serialize(REAUTH_COOKIE, token, { httpOnly: true, secure: true, sameSite: 'strict', path: '/api', maxAge: REAUTH_TTL_SECONDS });
}

export function clearReauthCookie(): string {
  return serialize(REAUTH_COOKIE, '', { httpOnly: true, secure: true, sameSite: 'strict', path: '/api', maxAge: 0 });
}

export function clearSessionCookie(): string {
  return serialize(SESSION_COOKIE, '', {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

export async function createPendingTotpToken(
  userId: number,
  purpose: 'totp_verify' | 'totp_enroll',
  secret: string
): Promise<string> {
  const payload: PendingTotpPayload = {
    sub: userId,
    purpose,
    exp: Math.floor(Date.now() / 1000) + PENDING_TTL_SECONDS,
  };
  return signJwt(payload, secret);
}

export async function getPendingTotpToken(request: Request, secret: string): Promise<PendingTotpPayload | null> {
  const token = readCookie(request, PENDING_COOKIE);
  if (!token) return null;
  const payload = await verifyJwt<PendingTotpPayload>(token, secret);
  if (!payload || (payload.purpose !== 'totp_verify' && payload.purpose !== 'totp_enroll')) return null;
  return payload;
}

export function setPendingCookie(token: string): string {
  return serialize(PENDING_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: PENDING_TTL_SECONDS,
  });
}

export function clearPendingCookie(): string {
  return serialize(PENDING_COOKIE, '', {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: 0,
  });
}
