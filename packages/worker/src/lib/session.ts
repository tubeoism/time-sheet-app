import { parse, serialize } from 'cookie';
import { signJwt, verifyJwt } from './jwt';

const SESSION_COOKIE = 'auth_token';
const PENDING_COOKIE = 'pending_2fa';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const PENDING_TTL_SECONDS = 60 * 5; // 5 minutes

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
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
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

export function setSessionCookie(token: string): string {
  return serialize(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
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
