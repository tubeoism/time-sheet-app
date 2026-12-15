import { Hono } from 'hono';
import type { Context } from 'hono';
import { telegramMiniAppLoginSchema, type TelegramStatusResponse } from '@time-sheet/shared';
import type { AppEnv } from '../types';
import type { Env } from '../env';
import { requireAuth, requireReauth, requireRole } from '../middleware/auth';
import { ApiError, parseJsonBody } from '../lib/errors';
import { InitDataError, verifyInitData } from '../lib/telegram-webapp';
import { clientMeta } from '../lib/request-meta';
import { createSession, getSession, setSessionCookie } from '../lib/session';
import { sameState } from '../lib/zalo';
import { TelegramError, clearFlowCookie, fetchTelegramProfile, readFlow, startFlow, telegramConfig, type TelegramConfig } from '../lib/telegram';
import * as settingsRepo from '../db/settings.repo';
import * as usersRepo from '../db/users.repo';
import * as identitiesRepo from '../db/identities.repo';
import * as auditRepo from '../db/audit.repo';

const PROVIDER = 'telegram';
const LOGIN_PAGE = '/login';
const SECURITY_PAGE = '/settings/security';

/**
 * Telegram sign-in ("Log In With Telegram", OpenID Connect), next to the email
 * code. Works like Zalo: a Telegram account signs in only once its owner has
 * linked it from Security while signed in with the email code (and confirmed
 * with a fresh code). Sensitive actions still need the email code or the
 * authenticator app; admin settings still need the authenticator app.
 */
export const telegramRoutes = new Hono<AppEnv>();

/** Telegram is usable only when its bot keys are set AND admin has turned it on for the company. */
export async function activeTelegram(env: Env): Promise<TelegramConfig | null> {
  const cfg = telegramConfig(env);
  return cfg && (await settingsRepo.getTelegramSignIn(env)) ? cfg : null;
}

/** `reason` says which step failed, so the person can report it; it never holds a token or secret. */
function redirectTo(c: Context<AppEnv>, page: string, result?: string, reason?: string): Response {
  const base = telegramConfig(c.env)?.appUrl ?? c.env.APP_URL?.trim().replace(/\/+$/, '') ?? '';
  const query = new URLSearchParams();
  if (result) query.set('telegram', result);
  if (reason) query.set('reason', reason);
  const qs = query.toString();
  const url = qs ? `${base}${page}?${qs}` : `${base}${page}`;
  c.header('Cache-Control', 'no-store');
  return c.redirect(url, 302);
}

// Step 1 of sign-in: the Login page links here; we send the browser to Telegram.
telegramRoutes.get('/login', async (c) => {
  const cfg = await activeTelegram(c.env);
  if (!cfg) return redirectTo(c, LOGIN_PAGE, 'off');
  const { url, cookie } = await startFlow(c.env, cfg, 'login');
  c.header('Set-Cookie', cookie, { append: true });
  c.header('Cache-Control', 'no-store');
  return c.redirect(url, 302);
});

telegramRoutes.get('/status', requireAuth, async (c) => {
  const link = await identitiesRepo.findForUser(c.env, c.get('session').sub, PROVIDER);
  return c.json<TelegramStatusResponse>({
    enabled: (await activeTelegram(c.env)) !== null,
    linked: link ? { display_name: link.display_name, linked_at: link.linked_at } : null,
  });
});

// Linking adds a way into the account, so it needs a fresh code first.
telegramRoutes.post('/link/start', requireAuth, requireReauth, async (c) => {
  const cfg = await activeTelegram(c.env);
  if (!cfg) throw new ApiError(400, 'telegram_off', 'Telegram sign-in is not set up');
  const sub = c.get('session').sub;
  if (await identitiesRepo.findForUser(c.env, sub, PROVIDER)) throw new ApiError(409, 'telegram_already_linked', 'A Telegram account is already linked; unlink it first');
  const { url, cookie } = await startFlow(c.env, cfg, 'link', sub);
  c.header('Set-Cookie', cookie, { append: true });
  return c.json({ url });
});

telegramRoutes.delete('/link', requireAuth, async (c) => {
  const sub = c.get('session').sub;
  const link = await identitiesRepo.findForUser(c.env, sub, PROVIDER);
  if (!link) throw new ApiError(404, 'not_found', 'No Telegram account is linked');
  const meta = clientMeta(c);
  await c.env.DB.batch([
    identitiesRepo.deleteStatement(c.env, sub, PROVIDER),
    auditRepo.insertStatement(c.env, {
      actorId: sub, action: 'telegram_unlinked', entity: 'user', entityId: sub,
      before: { provider: PROVIDER, provider_user_id: link.provider_user_id, display_name: link.display_name },
      channel: meta.channel, ip: meta.ip, requestId: meta.requestId,
    }),
  ]);
  return c.json({ success: true });
});

// Step 2: Telegram sends the browser back here with a one-time code.
telegramRoutes.get('/callback', async (c) => {
  const cfg = await activeTelegram(c.env);
  const flow = await readFlow(c.req.raw, c.env.JWT_SECRET);
  c.header('Set-Cookie', clearFlowCookie(), { append: true });
  if (!cfg) return redirectTo(c, LOGIN_PAGE, 'off');
  if (!flow) return redirectTo(c, LOGIN_PAGE, 'error', 'no_flow_cookie');

  const page = flow.mode === 'link' ? SECURITY_PAGE : LOGIN_PAGE;
  const code = c.req.query('code');
  const state = c.req.query('state');
  if (!code || !state) return redirectTo(c, page, c.req.query('error') ? 'cancelled' : 'error', c.req.query('error') ? undefined : 'no_code');
  if (!sameState(state, flow.state)) return redirectTo(c, page, 'error', 'state_mismatch');

  let profile;
  try {
    profile = await fetchTelegramProfile(cfg, code, flow.verifier);
  } catch (err) {
    console.log(JSON.stringify({ level: 'warn', event: 'telegram_callback_failed', requestId: c.get('requestId'), message: err instanceof Error ? err.message : String(err) }));
    return redirectTo(c, page, 'error', err instanceof TelegramError ? err.reason : 'telegram_unreachable');
  }

  const meta = clientMeta(c);
  let existing = await identitiesRepo.findByProviderId(c.env, PROVIDER, profile.id);
  if (!existing && profile.sub !== profile.id) {
    // A link made before links were keyed by the numeric Telegram id: move it.
    existing = await identitiesRepo.findByProviderId(c.env, PROVIDER, profile.sub);
    if (existing) {
      await identitiesRepo.rekey(c.env, existing.id, profile.id);
      existing = { ...existing, provider_user_id: profile.id };
    }
  }

  if (flow.mode === 'login') {
    const user = existing ? await usersRepo.findById(c.env, existing.user_id) : null;
    if (!existing || !user || user.status !== 'active') return redirectTo(c, LOGIN_PAGE, 'not_linked');
    const token = await createSession(user.id, user.email, user.role, c.env.JWT_SECRET);
    c.header('Set-Cookie', setSessionCookie(token, user.role), { append: true });
    await identitiesRepo.touchLogin(c.env, existing.id, profile.name);
    await auditRepo.write(c.env, {
      actorId: user.id, action: 'login', entity: 'auth', entityId: user.id, after: { method: 'telegram' },
      channel: meta.channel, ip: meta.ip, requestId: meta.requestId,
    });
    return redirectTo(c, '/');
  }

  // Link: the browser must still hold the session of the person who started it.
  const session = await getSession(c.req.raw, c.env.JWT_SECRET);
  const user = session ? await usersRepo.findById(c.env, session.sub) : null;
  if (!session || !user || user.status !== 'active' || session.sub !== flow.sub) return redirectTo(c, SECURITY_PAGE, 'error', session ? 'other_account' : 'not_signed_in');
  if (existing) return redirectTo(c, SECURITY_PAGE, existing.user_id === user.id ? 'already' : 'taken');
  if (await identitiesRepo.findForUser(c.env, user.id, PROVIDER)) return redirectTo(c, SECURITY_PAGE, 'already');

  try {
    await c.env.DB.batch([
      identitiesRepo.insertStatement(c.env, user.id, PROVIDER, profile.id, profile.name),
      auditRepo.insertStatement(c.env, {
        actorId: user.id, action: 'telegram_linked', entity: 'user', entityId: user.id,
        after: { provider: PROVIDER, provider_user_id: profile.id, display_name: profile.name },
        channel: meta.channel, ip: meta.ip, requestId: meta.requestId,
      }),
    ]);
  } catch {
    // Lost a race with another link of the same Telegram account.
    return redirectTo(c, SECURITY_PAGE, 'taken');
  }
  return redirectTo(c, SECURITY_PAGE, 'linked');
});

/**
 * Telegram Mini App: the app opened inside Telegram posts the initData that
 * Telegram signed. It signs in only a Telegram account already linked from
 * Security, the same as the "Sign in with Telegram" button.
 */
telegramRoutes.post('/miniapp', async (c) => {
  const cfg = await activeTelegram(c.env);
  if (!cfg) throw new ApiError(403, 'telegram_off', 'Telegram sign-in is not switched on');
  const body = await parseJsonBody(c, telegramMiniAppLoginSchema);
  let tgUser;
  try {
    tgUser = await verifyInitData(body.init_data, cfg.clientId);
  } catch (err) {
    if (err instanceof InitDataError) throw new ApiError(401, 'telegram_init_data_invalid', `Telegram data rejected: ${err.code}`);
    throw err;
  }
  const link = await identitiesRepo.findByProviderId(c.env, PROVIDER, tgUser.id);
  const user = link ? await usersRepo.findById(c.env, link.user_id) : null;
  if (!link || !user || user.status !== 'active') throw new ApiError(403, 'telegram_not_linked', 'This Telegram account is not linked');

  const meta = clientMeta(c);
  const token = await createSession(user.id, user.email, user.role, c.env.JWT_SECRET);
  c.header('Set-Cookie', setSessionCookie(token, user.role), { append: true });
  await identitiesRepo.touchLogin(c.env, link.id, tgUser.name);
  await auditRepo.write(c.env, {
    actorId: user.id, action: 'login', entity: 'auth', entityId: user.id, after: { method: 'telegram_miniapp' },
    channel: meta.channel, ip: meta.ip, requestId: meta.requestId,
  });
  return c.json({ user: usersRepo.toPublicUser(user) });
});

/** Admin and HR can remove someone's Telegram link (lost phone, person left). */
export const telegramAdminRoutes = new Hono<AppEnv>();

telegramAdminRoutes.post('/users/:id/telegram/unlink', requireAuth, requireRole('admin', 'hr'), requireReauth, async (c) => {
  const userId = Number(c.req.param('id'));
  if (!Number.isInteger(userId) || userId <= 0) throw new ApiError(400, 'validation_error', 'Invalid user id');
  const link = await identitiesRepo.findForUser(c.env, userId, PROVIDER);
  if (!link) throw new ApiError(404, 'not_found', 'No Telegram account is linked');
  const meta = clientMeta(c);
  await c.env.DB.batch([
    identitiesRepo.deleteStatement(c.env, userId, PROVIDER),
    auditRepo.insertStatement(c.env, {
      actorId: c.get('session').sub, action: 'telegram_unlinked_by_admin', entity: 'user', entityId: userId,
      before: { provider: PROVIDER, provider_user_id: link.provider_user_id, display_name: link.display_name },
      channel: meta.channel, ip: meta.ip, requestId: meta.requestId,
    }),
  ]);
  return c.json({ success: true });
});
