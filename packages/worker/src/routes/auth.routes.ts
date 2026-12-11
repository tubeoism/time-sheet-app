import { Hono } from 'hono';
import { loginRequestSchema, otpRequestSchema, otpVerifySchema, reauthVerifySchema, totpVerifyRequestSchema } from '@time-sheet/shared';
import type { AppEnv } from '../types';
import { requireAuth, requireRole } from '../middleware/auth';
import { ApiError, parseJsonBody } from '../lib/errors';
import * as usersRepo from '../db/users.repo';
import * as auditRepo from '../db/audit.repo';
import { verifyPassword } from '../lib/password';
import { generateTotpSecret, buildOtpAuthUri, verifyTotpCode } from '../lib/totp';
import { encryptSecret, decryptSecret } from '../lib/crypto';
import {
  createSession,
  getSession,
  setSessionCookie,
  clearSessionCookie,
  createPendingTotpToken,
  getPendingTotpToken,
  setPendingCookie,
  clearPendingCookie,
  createReauthToken,
  setReauthCookie,
  clearReauthCookie,
} from '../lib/session';
import { issueOtp, verifyOtp } from '../services/otp';
import { clientMeta } from '../lib/request-meta';
import { requiresAuthenticator } from '../domain/roles';

interface TotpActor {
  userId: number;
  /** true when reached via the mandatory-enrollment step of login, not an already-authenticated Settings visit */
  viaPendingEnroll: boolean;
}

export const authRoutes = new Hono<AppEnv>();

async function resolveTotpActor(request: Request, secret: string): Promise<TotpActor | null> {
  const session = await getSession(request, secret);
  if (session) return { userId: session.sub, viaPendingEnroll: false };

  const pending = await getPendingTotpToken(request, secret);
  if (pending && pending.purpose === 'totp_enroll') {
    return { userId: pending.sub, viaPendingEnroll: true };
  }
  return null;
}

authRoutes.post('/login', async (c) => {
  const body = await parseJsonBody(c, loginRequestSchema);
  const meta = clientMeta(c);
  const audit = (action: string, actorId: number | null, entityId?: number, reason?: string) =>
    auditRepo.write(c.env, {
      actorId, action, entity: 'auth', entityId, after: reason ? { reason } : undefined,
      channel: meta.channel, ip: meta.ip, requestId: meta.requestId,
    });

  const user = await usersRepo.findByEmail(c.env, body.email);
  if (!user || !user.password_hash) {
    await audit('login_failed', null, undefined, 'unknown_user');
    throw new ApiError(401, 'invalid_credentials', 'Invalid email or password');
  }

  const valid = await verifyPassword(body.password, user.password_hash);
  if (!valid) {
    await audit('login_failed', user.id, user.id, 'bad_password');
    throw new ApiError(401, 'invalid_credentials', 'Invalid email or password');
  }

  if (user.totp_enabled) {
    const pendingToken = await createPendingTotpToken(user.id, 'totp_verify', c.env.JWT_SECRET);
    c.header('Set-Cookie', setPendingCookie(pendingToken), { append: true });
    return c.json({ status: 'totp_required' as const });
  }

  // TOTP is mandatory for every account: not-yet-enrolled users must set it
  // up right now before getting a full session.
  const pendingToken = await createPendingTotpToken(user.id, 'totp_enroll', c.env.JWT_SECRET);
  c.header('Set-Cookie', setPendingCookie(pendingToken), { append: true });
  return c.json({ status: 'totp_enrollment_required' as const });
});

authRoutes.post('/login/totp', async (c) => {
  const pending = await getPendingTotpToken(c.req.raw, c.env.JWT_SECRET);
  if (!pending || pending.purpose !== 'totp_verify') {
    throw new ApiError(401, 'login_expired', 'Login session expired, please log in again');
  }

  const body = await parseJsonBody(c, totpVerifyRequestSchema);
  const meta = clientMeta(c);

  const user = await usersRepo.findById(c.env, pending.sub);
  if (!user || !user.totp_secret || !user.totp_enabled) {
    throw new ApiError(400, 'totp_not_set_up', 'TOTP not set up for this account');
  }

  const secret = await decryptSecret(user.totp_secret, c.env.TOTP_ENCRYPTION_KEY);
  if (!verifyTotpCode(secret, body.code)) {
    await auditRepo.write(c.env, { actorId: user.id, action: 'login_failed', entity: 'auth', entityId: user.id, after: { reason: 'bad_totp' }, channel: meta.channel, ip: meta.ip, requestId: meta.requestId });
    throw new ApiError(401, 'invalid_code', 'Invalid code');
  }

  const sessionToken = await createSession(user.id, user.email, user.role, c.env.JWT_SECRET);
  c.header('Set-Cookie', setSessionCookie(sessionToken, user.role), { append: true });
  c.header('Set-Cookie', clearPendingCookie(), { append: true });
  await auditRepo.write(c.env, { actorId: user.id, action: 'login', entity: 'auth', entityId: user.id, channel: meta.channel, ip: meta.ip, requestId: meta.requestId });
  return c.json({ user: usersRepo.toPublicUser(user) });
});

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

// ---- Email one-time code sign-in (P1). The answer is the same whether or not
// the email belongs to an account. After the code: the authenticator step when
// the account has it on; admin, HR and Directors without one must set it up
// first; everyone else gets a session.
authRoutes.post('/otp/request', async (c) => {
  const body = await parseJsonBody(c, otpRequestSchema);
  await issueOtp(c.env, body.email, 'login', clientMeta(c));
  return c.json({ status: 'sent' as const });
});

authRoutes.post('/otp/verify', async (c) => {
  const body = await parseJsonBody(c, otpVerifySchema);
  const meta = clientMeta(c);
  const user = await verifyOtp(c.env, body.email, body.code, 'login', meta);
  if (user.totp_enabled) {
    const pendingToken = await createPendingTotpToken(user.id, 'totp_verify', c.env.JWT_SECRET);
    c.header('Set-Cookie', setPendingCookie(pendingToken), { append: true });
    return c.json({ status: 'totp_required' as const });
  }
  if (requiresAuthenticator(user.role)) {
    const pendingToken = await createPendingTotpToken(user.id, 'totp_enroll', c.env.JWT_SECRET);
    c.header('Set-Cookie', setPendingCookie(pendingToken), { append: true });
    return c.json({ status: 'totp_enrollment_required' as const });
  }
  const sessionToken = await createSession(user.id, user.email, user.role, c.env.JWT_SECRET);
  c.header('Set-Cookie', setSessionCookie(sessionToken, user.role), { append: true });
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
  c.header('Set-Cookie', setReauthCookie(await createReauthToken(session.sub, c.env.JWT_SECRET)), { append: true });
  await auditRepo.write(c.env, { actorId: session.sub, action: 'reauth', entity: 'auth', entityId: session.sub, after: { method: body.method }, channel: meta.channel, ip: meta.ip, requestId: meta.requestId });
  return c.json({ success: true });
});

// Enroll/verify accept EITHER a full session (voluntary re-enroll from
// Settings) OR a pending_2fa cookie with purpose totp_enroll (mandatory
// first-time setup mid-login) — see resolveTotpActor.
authRoutes.post('/totp/enroll', async (c) => {
  const actor = await resolveTotpActor(c.req.raw, c.env.JWT_SECRET);
  if (!actor) throw new ApiError(401, 'unauthorized', 'Unauthorized');

  const user = await usersRepo.findById(c.env, actor.userId);
  if (!user) throw new ApiError(404, 'not_found', 'User not found');

  const secret = generateTotpSecret();
  const encrypted = await encryptSecret(secret, c.env.TOTP_ENCRYPTION_KEY);
  await usersRepo.updateTotpSecret(c.env, user.id, encrypted);

  return c.json({ secret, otpauthUri: buildOtpAuthUri(secret, user.email) });
});

authRoutes.post('/totp/verify', async (c) => {
  const actor = await resolveTotpActor(c.req.raw, c.env.JWT_SECRET);
  if (!actor) throw new ApiError(401, 'unauthorized', 'Unauthorized');

  const body = await parseJsonBody(c, totpVerifyRequestSchema);
  const meta = clientMeta(c);

  const user = await usersRepo.findById(c.env, actor.userId);
  if (!user || !user.totp_secret) throw new ApiError(400, 'no_pending_enrollment', 'No pending TOTP enrollment');

  const secret = await decryptSecret(user.totp_secret, c.env.TOTP_ENCRYPTION_KEY);
  if (!verifyTotpCode(secret, body.code)) throw new ApiError(401, 'invalid_code', 'Invalid code');

  await usersRepo.setTotpEnabled(c.env, user.id, true);
  await auditRepo.write(c.env, { actorId: user.id, action: 'totp_enabled', entity: 'user', entityId: user.id, channel: meta.channel, ip: meta.ip, requestId: meta.requestId });

  if (actor.viaPendingEnroll) {
    const sessionToken = await createSession(user.id, user.email, user.role, c.env.JWT_SECRET);
    c.header('Set-Cookie', setSessionCookie(sessionToken, user.role), { append: true });
    c.header('Set-Cookie', clearPendingCookie(), { append: true });
    return c.json({ user: usersRepo.toPublicUser(user) });
  }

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

  // TOTP is mandatory app-wide, so disabling just clears it — the user will
  // be forced through enrollment again on their next login.
  await usersRepo.clearTotp(c.env, user.id);
  await auditRepo.write(c.env, { actorId: user.id, action: 'totp_disabled', entity: 'user', entityId: user.id, channel: meta.channel, ip: meta.ip, requestId: meta.requestId });
  return c.json({ success: true });
});

// Admin escape hatch for a user who lost their authenticator device.
// Resets TOTP so the user re-enrolls (forced) on their next login.
export const adminAuthRoutes = new Hono<AppEnv>();

adminAuthRoutes.post('/users/:id/totp/disable', requireAuth, requireRole('admin'), async (c) => {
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
