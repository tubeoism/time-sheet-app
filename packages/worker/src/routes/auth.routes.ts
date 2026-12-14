import { Hono } from 'hono';
import { otpRequestSchema, otpVerifySchema, reauthVerifySchema, totpVerifyRequestSchema } from '@time-sheet/shared';
import type { AppEnv } from '../types';
import { assertTotpReauth, requireAuth, requireRole, requireTotpReauth } from '../middleware/auth';
import { ApiError, parseJsonBody } from '../lib/errors';
import * as usersRepo from '../db/users.repo';
import * as auditRepo from '../db/audit.repo';
import { generateTotpSecret, buildOtpAuthUri, verifyTotpCode } from '../lib/totp';
import { encryptSecret, decryptSecret } from '../lib/crypto';
import {
  createSession,
  getSession,
  setSessionCookie,
  clearSessionCookie,
  clearPendingCookie,
  createReauthToken,
  setReauthCookie,
  clearReauthCookie,
} from '../lib/session';
import { issueOtp, verifyOtp } from '../services/otp';
import { clientMeta } from '../lib/request-meta';

export const authRoutes = new Hono<AppEnv>();

// P1.2: everyone signs in with an email code only. The password and
// authenticator sign-in steps are gone; the authenticator is used only by
// admin to confirm changes to settings (see requireTotpReauth).
authRoutes.get('/me', async (c) => {
  const session = await getSession(c.req.raw, c.env.JWT_SECRET);
  if (!session) return c.json({ authenticated: false }, 401);

  const user = await usersRepo.findById(c.env, session.sub);
  if (!user || user.status !== 'active') return c.json({ authenticated: false }, 401);

  return c.json({ authenticated: true, user: usersRepo.toPublicUser(user) });
});

authRoutes.post('/logout', async (c) => {
  c.header('Set-Cookie', clearSessionCookie(), { append: true });
  c.header('Set-Cookie', clearPendingCookie(), { append: true });
  c.header('Set-Cookie', clearReauthCookie(), { append: true });
  return c.json({ success: true });
});

// ---- Email one-time code sign-in. The answer is the same whether or not
// the email belongs to an account. A valid code gives a session for every role.
authRoutes.post('/otp/request', async (c) => {
  const body = await parseJsonBody(c, otpRequestSchema);
  await issueOtp(c.env, body.email, 'login', clientMeta(c));
  return c.json({ status: 'sent' as const });
});

authRoutes.post('/otp/verify', async (c) => {
  const body = await parseJsonBody(c, otpVerifySchema);
  const meta = clientMeta(c);
  const user = await verifyOtp(c.env, body.email, body.code, 'login', meta);
  const sessionToken = await createSession(user.id, user.email, user.role, c.env.JWT_SECRET);
  c.header('Set-Cookie', setSessionCookie(sessionToken, user.role), { append: true });
  c.header('Set-Cookie', clearPendingCookie(), { append: true });
  await auditRepo.write(c.env, { actorId: user.id, action: 'login', entity: 'auth', entityId: user.id, after: { method: 'email_otp' }, channel: meta.channel, ip: meta.ip, requestId: meta.requestId });
  return c.json({ user: usersRepo.toPublicUser(user) });
});

// ---- Re-confirmation for sensitive actions: a fresh email code, or the
// authenticator code when TOTP is on. Grants a 10-minute reauth cookie.
authRoutes.post('/reauth/request', requireAuth, async (c) => {
  await issueOtp(c.env, c.get('session').email, 'reauth', clientMeta(c));
  return c.json({ status: 'sent' as const });
});

authRoutes.post('/reauth/verify', requireAuth, async (c) => {
  const body = await parseJsonBody(c, reauthVerifySchema);
  const session = c.get('session');
  const meta = clientMeta(c);
  if (body.method === 'totp') {
    const user = await usersRepo.findById(c.env, session.sub);
    if (!user?.totp_enabled || !user.totp_secret) throw new ApiError(400, 'totp_not_enabled', 'TOTP is not enabled');
    const secret = await decryptSecret(user.totp_secret, c.env.TOTP_ENCRYPTION_KEY);
    if (!verifyTotpCode(secret, body.code)) {
      await auditRepo.write(c.env, { actorId: user.id, action: 'reauth_failed', entity: 'auth', entityId: user.id, channel: meta.channel, ip: meta.ip, requestId: meta.requestId });
      throw new ApiError(401, 'invalid_code', 'Invalid code');
    }
  } else {
    const user = await verifyOtp(c.env, session.email, body.code, 'reauth', meta);
    if (user.id !== session.sub) throw new ApiError(401, 'invalid_code', 'Invalid code');
  }
  c.header('Set-Cookie', setReauthCookie(await createReauthToken(session.sub, c.env.JWT_SECRET, body.method === 'totp' ? 'totp' : 'email')), { append: true });
  await auditRepo.write(c.env, { actorId: session.sub, action: 'reauth', entity: 'auth', entityId: session.sub, after: { method: body.method }, channel: meta.channel, ip: meta.ip, requestId: meta.requestId });
  return c.json({ success: true });
});

// The authenticator is set up from Settings while signed in. Only admin needs
// it (to change settings); anyone else may still set one up, but sign-in never asks for it.
authRoutes.post('/totp/enroll', requireAuth, async (c) => {
  const user = await usersRepo.findById(c.env, c.get('session').sub);
  if (!user) throw new ApiError(404, 'not_found', 'User not found');
  // Replacing a working authenticator is itself a settings change for admin.
  if (user.totp_enabled && user.role === 'admin') await assertTotpReauth(c.req.raw, c.env.JWT_SECRET, user.id);

  const secret = generateTotpSecret();
  const encrypted = await encryptSecret(secret, c.env.TOTP_ENCRYPTION_KEY);
  await usersRepo.updateTotpSecret(c.env, user.id, encrypted);

  return c.json({ secret, otpauthUri: buildOtpAuthUri(secret, user.email) });
});

authRoutes.post('/totp/verify', requireAuth, async (c) => {
  const body = await parseJsonBody(c, totpVerifyRequestSchema);
  const meta = clientMeta(c);

  const user = await usersRepo.findById(c.env, c.get('session').sub);
  if (!user || !user.totp_secret) throw new ApiError(400, 'no_pending_enrollment', 'No pending TOTP enrollment');

  const secret = await decryptSecret(user.totp_secret, c.env.TOTP_ENCRYPTION_KEY);
  if (!verifyTotpCode(secret, body.code)) throw new ApiError(401, 'invalid_code', 'Invalid code');

  await usersRepo.setTotpEnabled(c.env, user.id, true);
  await auditRepo.write(c.env, { actorId: user.id, action: 'totp_enabled', entity: 'user', entityId: user.id, channel: meta.channel, ip: meta.ip, requestId: meta.requestId });
  return c.json({ success: true });
});

authRoutes.post('/totp/disable', requireAuth, async (c) => {
  const session = c.get('session');
  const body = await parseJsonBody(c, totpVerifyRequestSchema);
  const meta = clientMeta(c);

  const user = await usersRepo.findById(c.env, session.sub);
  if (!user || !user.totp_secret || !user.totp_enabled) throw new ApiError(400, 'totp_not_enabled', 'TOTP is not enabled');

  const secret = await decryptSecret(user.totp_secret, c.env.TOTP_ENCRYPTION_KEY);
  if (!verifyTotpCode(secret, body.code)) throw new ApiError(401, 'invalid_code', 'Invalid code');

  await usersRepo.clearTotp(c.env, user.id);
  await auditRepo.write(c.env, { actorId: user.id, action: 'totp_disabled', entity: 'user', entityId: user.id, channel: meta.channel, ip: meta.ip, requestId: meta.requestId });
  return c.json({ success: true });
});

// Admin escape hatch for someone who lost their authenticator device. A
// settings change: needs admin's own authenticator code.
export const adminAuthRoutes = new Hono<AppEnv>();

adminAuthRoutes.post('/users/:id/totp/disable', requireAuth, requireRole('admin'), requireTotpReauth, async (c) => {
  const userId = Number(c.req.param('id'));
  if (!Number.isInteger(userId) || userId <= 0) throw new ApiError(400, 'validation_error', 'Invalid user id');

  const user = await usersRepo.findById(c.env, userId);
  if (!user) throw new ApiError(404, 'not_found', 'User not found');

  const meta = clientMeta(c);
  await usersRepo.clearTotp(c.env, user.id);
  await auditRepo.write(c.env, {
    actorId: c.get('session').sub, action: 'totp_reset_by_admin', entity: 'user', entityId: user.id,
    channel: meta.channel, ip: meta.ip, requestId: meta.requestId,
  });
  return c.json({ success: true });
});
