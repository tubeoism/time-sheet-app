import type { Env } from '../env';
import type { Router } from '../router';
import { jsonResponse, jsonError } from '../middleware/json';
import { requireSession, requireRole } from '../middleware/auth';
import * as usersRepo from '../db/users.repo';
import { verifyPassword } from '../lib/password';
import { generateTotpSecret, buildOtpAuthUri, verifyTotpCode } from '../lib/totp';
import { encryptSecret, decryptSecret } from '../lib/crypto';
import {
  createSession,
  setSessionCookie,
  clearSessionCookie,
  createPendingTotpToken,
  getPendingTotpToken,
  setPendingCookie,
  clearPendingCookie,
} from '../lib/session';
import type { LoginRequest, TotpVerifyRequest } from '@time-sheet/shared';

interface TotpActor {
  userId: number;
  /** true when reached via the mandatory-enrollment step of login, not an already-authenticated Settings visit */
  viaPendingEnroll: boolean;
}

async function resolveTotpActor(request: Request, env: Env): Promise<TotpActor | null> {
  const session = await requireSession(request, env);
  if (session) return { userId: session.sub, viaPendingEnroll: false };

  const pending = await getPendingTotpToken(request, env.JWT_SECRET);
  if (pending && pending.purpose === 'totp_enroll') {
    return { userId: pending.sub, viaPendingEnroll: true };
  }
  return null;
}

export function registerAuthRoutes(router: Router): void {
  router.post('/api/auth/login', async ({ request, env, corsHeaders }) => {
    const body = (await request.json().catch(() => null)) as LoginRequest | null;
    if (!body?.email || !body?.password) {
      return jsonError('Email and password required', 400, corsHeaders);
    }

    const user = await usersRepo.findByEmail(env, body.email);
    if (!user || !user.password_hash) {
      return jsonError('Invalid email or password', 401, corsHeaders);
    }

    const valid = await verifyPassword(body.password, user.password_hash);
    if (!valid) {
      return jsonError('Invalid email or password', 401, corsHeaders);
    }

    if (user.totp_enabled) {
      const pendingToken = await createPendingTotpToken(user.id, 'totp_verify', env.JWT_SECRET);
      const headers = new Headers(corsHeaders);
      headers.set('Set-Cookie', setPendingCookie(pendingToken));
      return jsonResponse({ status: 'totp_required' }, 200, headers);
    }

    // TOTP is mandatory for every account: not-yet-enrolled users must set it
    // up right now before getting a full session.
    const pendingToken = await createPendingTotpToken(user.id, 'totp_enroll', env.JWT_SECRET);
    const headers = new Headers(corsHeaders);
    headers.set('Set-Cookie', setPendingCookie(pendingToken));
    return jsonResponse({ status: 'totp_enrollment_required' }, 200, headers);
  });

  router.post('/api/auth/login/totp', async ({ request, env, corsHeaders }) => {
    const pending = await getPendingTotpToken(request, env.JWT_SECRET);
    if (!pending || pending.purpose !== 'totp_verify') {
      return jsonError('Login session expired, please log in again', 401, corsHeaders);
    }

    const body = (await request.json().catch(() => null)) as TotpVerifyRequest | null;
    if (!body?.code) return jsonError('Code required', 400, corsHeaders);

    const user = await usersRepo.findById(env, pending.sub);
    if (!user || !user.totp_secret || !user.totp_enabled) {
      return jsonError('TOTP not set up for this account', 400, corsHeaders);
    }

    const secret = await decryptSecret(user.totp_secret, env.TOTP_ENCRYPTION_KEY);
    if (!verifyTotpCode(secret, body.code)) {
      return jsonError('Invalid code', 401, corsHeaders);
    }

    const sessionToken = await createSession(user.id, user.email, user.role, env.JWT_SECRET);
    const headers = new Headers(corsHeaders);
    headers.append('Set-Cookie', setSessionCookie(sessionToken));
    headers.append('Set-Cookie', clearPendingCookie());
    return jsonResponse({ user: usersRepo.toPublicUser(user) }, 200, headers);
  });

  router.get('/api/auth/me', async ({ request, env, corsHeaders }) => {
    const session = await requireSession(request, env);
    if (!session) return jsonResponse({ authenticated: false }, 401, corsHeaders);

    const user = await usersRepo.findById(env, session.sub);
    if (!user) return jsonResponse({ authenticated: false }, 401, corsHeaders);

    return jsonResponse({ authenticated: true, user: usersRepo.toPublicUser(user) }, 200, corsHeaders);
  });

  router.post('/api/auth/logout', async ({ corsHeaders }) => {
    const headers = new Headers(corsHeaders);
    headers.append('Set-Cookie', clearSessionCookie());
    headers.append('Set-Cookie', clearPendingCookie());
    return jsonResponse({ success: true }, 200, headers);
  });

  // Enroll/verify accept EITHER a full session (voluntary re-enroll from
  // Settings) OR a pending_2fa cookie with purpose totp_enroll (mandatory
  // first-time setup mid-login) — see resolveTotpActor.
  router.post('/api/auth/totp/enroll', async ({ request, env, corsHeaders }) => {
    const actor = await resolveTotpActor(request, env);
    if (!actor) return jsonError('Unauthorized', 401, corsHeaders);

    const user = await usersRepo.findById(env, actor.userId);
    if (!user) return jsonError('User not found', 404, corsHeaders);

    const secret = generateTotpSecret();
    const encrypted = await encryptSecret(secret, env.TOTP_ENCRYPTION_KEY);
    await usersRepo.updateTotpSecret(env, user.id, encrypted);

    const otpauthUri = buildOtpAuthUri(secret, user.email);
    return jsonResponse({ secret, otpauthUri }, 200, corsHeaders);
  });

  router.post('/api/auth/totp/verify', async ({ request, env, corsHeaders }) => {
    const actor = await resolveTotpActor(request, env);
    if (!actor) return jsonError('Unauthorized', 401, corsHeaders);

    const body = (await request.json().catch(() => null)) as TotpVerifyRequest | null;
    if (!body?.code) return jsonError('Code required', 400, corsHeaders);

    const user = await usersRepo.findById(env, actor.userId);
    if (!user || !user.totp_secret) {
      return jsonError('No pending TOTP enrollment', 400, corsHeaders);
    }

    const secret = await decryptSecret(user.totp_secret, env.TOTP_ENCRYPTION_KEY);
    if (!verifyTotpCode(secret, body.code)) {
      return jsonError('Invalid code', 401, corsHeaders);
    }

    await usersRepo.setTotpEnabled(env, user.id, true);

    if (actor.viaPendingEnroll) {
      const sessionToken = await createSession(user.id, user.email, user.role, env.JWT_SECRET);
      const headers = new Headers(corsHeaders);
      headers.append('Set-Cookie', setSessionCookie(sessionToken));
      headers.append('Set-Cookie', clearPendingCookie());
      return jsonResponse({ user: usersRepo.toPublicUser(user) }, 200, headers);
    }

    return jsonResponse({ success: true }, 200, corsHeaders);
  });

  router.post('/api/auth/totp/disable', async ({ request, env, corsHeaders }) => {
    const session = await requireSession(request, env);
    if (!session) return jsonError('Unauthorized', 401, corsHeaders);

    const body = (await request.json().catch(() => null)) as TotpVerifyRequest | null;
    if (!body?.code) return jsonError('Code required', 400, corsHeaders);

    const user = await usersRepo.findById(env, session.sub);
    if (!user || !user.totp_secret || !user.totp_enabled) {
      return jsonError('TOTP is not enabled', 400, corsHeaders);
    }

    const secret = await decryptSecret(user.totp_secret, env.TOTP_ENCRYPTION_KEY);
    if (!verifyTotpCode(secret, body.code)) {
      return jsonError('Invalid code', 401, corsHeaders);
    }

    // TOTP is mandatory app-wide, so disabling just clears it — the user will
    // be forced through enrollment again on their next login.
    await usersRepo.clearTotp(env, user.id);
    return jsonResponse({ success: true }, 200, corsHeaders);
  });

  // Admin escape hatch for a user who lost their authenticator device.
  // Resets TOTP so the user re-enrolls (forced) on their next login.
  router.post('/api/admin/users/:id/totp/disable', async ({ request, env, corsHeaders, params }) => {
    const session = await requireSession(request, env);
    if (!session || !requireRole(session, ['admin'])) {
      return jsonError('Forbidden', 403, corsHeaders);
    }

    const userId = Number(params.id);
    if (!Number.isInteger(userId)) return jsonError('Invalid user id', 400, corsHeaders);

    const user = await usersRepo.findById(env, userId);
    if (!user) return jsonError('User not found', 404, corsHeaders);

    await usersRepo.clearTotp(env, user.id);
    return jsonResponse({ success: true }, 200, corsHeaders);
  });
}
