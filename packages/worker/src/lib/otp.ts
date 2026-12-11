// Email one-time codes. Codes are never stored: only an HMAC keyed with a
// server secret and bound to the challenge id.

export const OTP_TTL_SECONDS = 5 * 60;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_MAX_PER_WINDOW = 3;
export const OTP_WINDOW_SECONDS = 15 * 60;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Uniform 000000–999999 (rejection sampling, no modulo bias). */
export function generateOtpCode(): string {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0xffffffff / 1_000_000) * 1_000_000;
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return String(buf[0] % 1_000_000).padStart(6, '0');
  }
}

export async function hashOtp(code: string, challengeKey: string, pepper: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`otp:${challengeKey}:${code}`));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export type ChallengeState = 'open' | 'expired' | 'locked' | 'used';

export function challengeState(
  c: { attempts: number; expires_at: string; consumed_at: string | null },
  now: Date
): ChallengeState {
  if (c.consumed_at) return 'used';
  if (c.attempts >= OTP_MAX_ATTEMPTS) return 'locked';
  if (Date.parse(c.expires_at) <= now.getTime()) return 'expired';
  return 'open';
}

/** At most OTP_MAX_PER_WINDOW codes for one email in any OTP_WINDOW_SECONDS. */
export function canIssueOtp(recentCreatedAts: string[], now: Date): boolean {
  const since = now.getTime() - OTP_WINDOW_SECONDS * 1000;
  return recentCreatedAts.filter((t) => Date.parse(t) > since).length < OTP_MAX_PER_WINDOW;
}
