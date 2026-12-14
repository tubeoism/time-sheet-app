import type { Env } from '../env';
import * as usersRepo from '../db/users.repo';
import * as auditRepo from '../db/audit.repo';
import { sendEmail } from '../lib/email';
import { ApiError } from '../lib/errors';
import {
  OTP_MAX_ATTEMPTS,
  OTP_TTL_SECONDS,
  OTP_WINDOW_SECONDS,
  canIssueOtp,
  challengeState,
  generateOtpCode,
  hashOtp,
  normalizeEmail,
  timingSafeEqualHex,
} from '../lib/otp';
import type { ClientMeta } from '../lib/request-meta';

export type OtpPurpose = 'login' | 'reauth';

interface ChallengeRow {
  id: number;
  email: string;
  user_id: number | null;
  purpose: OtpPurpose;
  code_hash: string;
  attempts: number;
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
}

const challengeKey = (purpose: OtpPurpose, email: string, createdAt: string): string => `${purpose}:${email}:${createdAt}`;

/**
 * Issues a code for `email`. The response never says whether the email
 * belongs to an account: unknown emails get a challenge row too (so the rate
 * limit behaves the same) but no mail is sent.
 */
export async function issueOtp(
  env: Env,
  rawEmail: string,
  purpose: OtpPurpose,
  meta: ClientMeta,
  now: Date = new Date()
): Promise<void> {
  const email = normalizeEmail(rawEmail);
  const since = new Date(now.getTime() - OTP_WINDOW_SECONDS * 1000).toISOString();
  const { results } = await env.DB.prepare('SELECT created_at FROM otp_challenges WHERE email = ? AND purpose = ? AND created_at > ?')
    .bind(email, purpose, since)
    .all<{ created_at: string }>();
  if (!canIssueOtp(results.map((r) => r.created_at), now)) {
    throw new ApiError(429, 'too_many_requests', 'Too many codes requested. Please wait a few minutes and try again.');
  }

  const user = await usersRepo.findActiveByEmailCi(env, email);
  const code = generateOtpCode();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + OTP_TTL_SECONDS * 1000).toISOString();
  const codeHash = await hashOtp(code, challengeKey(purpose, email, createdAt), env.JWT_SECRET);
  await env.DB.prepare(
    `INSERT INTO otp_challenges (email, user_id, purpose, code_hash, attempts, expires_at, ip, created_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?)`
  )
    .bind(email, user?.id ?? null, purpose, codeHash, expiresAt, meta.ip, createdAt)
    .run();

  if (!user) return;
  const what = purpose === 'login' ? 'đăng nhập' : 'xác nhận thao tác trên';
  const result = await sendEmail(env, {
    to: user.email,
    toName: user.full_name,
    subject: `Mã xác nhận: ${code}`,
    text: `Mã để ${what} Time Sheet của anh/chị là ${code}.\n\nMã hết hạn sau ${OTP_TTL_SECONDS / 60} phút. Nếu anh/chị không yêu cầu mã này, hãy bỏ qua email.`,
  });
  if (!result.ok) {
    await auditRepo.write(env, {
      actorId: user.id, action: 'otp_email_failed', entity: 'auth', entityId: user.id, after: { purpose, reason: result.reason },
      channel: meta.channel, ip: meta.ip, requestId: meta.requestId,
    });
  }
}

/** Checks a code against the newest challenge for this email. Returns the user on success. */
export async function verifyOtp(
  env: Env,
  rawEmail: string,
  code: string,
  purpose: OtpPurpose,
  meta: ClientMeta,
  now: Date = new Date()
): Promise<usersRepo.UserRow> {
  const email = normalizeEmail(rawEmail);
  const ch = await env.DB.prepare('SELECT * FROM otp_challenges WHERE email = ? AND purpose = ? ORDER BY id DESC LIMIT 1')
    .bind(email, purpose)
    .first<ChallengeRow>();
  const fail = async (reason: string, userId: number | null) => {
    await auditRepo.write(env, {
      actorId: userId, action: 'otp_failed', entity: 'auth', entityId: userId, after: { purpose, reason },
      channel: meta.channel, ip: meta.ip, requestId: meta.requestId,
    });
    throw new ApiError(401, 'invalid_code', 'The code is wrong or has expired. Request a new one.');
  };
  if (!ch) return fail('no_challenge', null);

  const state = challengeState(ch, now);
  if (state !== 'open') return fail(state, ch.user_id);

  // Count the attempt before comparing, so parallel guesses cannot exceed the limit.
  const bump = await env.DB.prepare('UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = ? AND attempts < ? AND consumed_at IS NULL')
    .bind(ch.id, OTP_MAX_ATTEMPTS)
    .run();
  if (!bump.meta.changes) return fail('locked', ch.user_id);

  const expected = await hashOtp(code, challengeKey(purpose, email, ch.created_at), env.JWT_SECRET);
  if (!ch.user_id || !timingSafeEqualHex(expected, ch.code_hash)) return fail('wrong_code', ch.user_id);

  const used = await env.DB.prepare('UPDATE otp_challenges SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL')
    .bind(now.toISOString(), ch.id)
    .run();
  if (!used.meta.changes) return fail('used', ch.user_id);

  const user = await usersRepo.findById(env, ch.user_id);
  if (!user || user.status !== 'active') return fail('inactive_user', ch.user_id);
  return user;
}
