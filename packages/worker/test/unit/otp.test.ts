import { describe, expect, it } from 'vitest';
import {
  OTP_MAX_ATTEMPTS,
  OTP_TTL_SECONDS,
  canIssueOtp,
  challengeState,
  generateOtpCode,
  hashOtp,
  normalizeEmail,
} from '../../src/lib/otp';

const now = new Date('2026-12-16T02:00:00Z');
const minutesAgo = (m: number): string => new Date(now.getTime() - m * 60_000).toISOString();

describe('OTP codes', () => {
  it('are always 6 digits', () => {
    for (let i = 0; i < 200; i++) expect(generateOtpCode()).toMatch(/^\d{6}$/);
  });

  it('are stored as a keyed hash bound to the challenge', async () => {
    const a = await hashOtp('123456', 'c1', 'pepper');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toContain('123456');
    expect(await hashOtp('123456', 'c1', 'pepper')).toBe(a);
    expect(await hashOtp('123456', 'c2', 'pepper')).not.toBe(a);
    expect(await hashOtp('123456', 'c1', 'other')).not.toBe(a);
  });

  it('live for 5 minutes and allow 5 attempts', () => {
    expect(OTP_TTL_SECONDS).toBe(300);
    expect(OTP_MAX_ATTEMPTS).toBe(5);
  });
});

describe('challenge state', () => {
  const fresh = { attempts: 0, expires_at: new Date(now.getTime() + 60_000).toISOString(), consumed_at: null };

  it('is open while unexpired, unused and under the attempt limit', () => {
    expect(challengeState(fresh, now)).toBe('open');
    expect(challengeState({ ...fresh, attempts: 4 }, now)).toBe('open');
  });

  it('locks after 5 attempts, expires after its time, and cannot be reused', () => {
    expect(challengeState({ ...fresh, attempts: 5 }, now)).toBe('locked');
    expect(challengeState({ ...fresh, expires_at: minutesAgo(0) }, now)).toBe('expired');
    expect(challengeState({ ...fresh, consumed_at: minutesAgo(1) }, now)).toBe('used');
  });
});

describe('issuing limits', () => {
  it('allows 3 codes per email in any 15 minutes', () => {
    expect(canIssueOtp([], now)).toBe(true);
    expect(canIssueOtp([minutesAgo(1), minutesAgo(5)], now)).toBe(true);
    expect(canIssueOtp([minutesAgo(1), minutesAgo(5), minutesAgo(14)], now)).toBe(false);
    expect(canIssueOtp([minutesAgo(1), minutesAgo(5), minutesAgo(16)], now)).toBe(true);
  });

  it('normalises the email it keys on', () => {
    expect(normalizeEmail('  Tu@Example.COM ')).toBe('tu@example.com');
  });
});
