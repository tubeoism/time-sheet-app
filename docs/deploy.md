# Deploying to ts.fc.io.vn

The web app and the API share one hostname so the `SameSite=Lax` session cookie
is first-party:

| Path | Served by |
| --- | --- |
| `https://ts.fc.io.vn/api/*` | Worker `time-sheet-worker-production` (route in `wrangler.toml`, `[env.production]`) |
| `https://ts.fc.io.vn/*` (everything else) | Cloudflare Pages project `time-sheet-web` (custom domain) |

Production builds of the web app call `/api` on the same origin
(`apps/web/src/lib/api.ts`); no `VITE_API_URL` is needed.

All commands run from the repo root after `npm ci` (see [prerequisites.md](../prerequisites.md)).
`W="-c packages/worker/wrangler.toml --env production"` shortens them below.

## 1. Database

```bash
npx wrangler d1 create time-sheet-prod --location apac
```

Put the returned `database_id` into **both** `[[d1_databases]]` blocks of
`packages/worker/wrangler.toml`, commit, then apply the schema:

```bash
npx wrangler d1 migrations apply time-sheet-prod --remote $W
```

Do **not** run `packages/worker/src/seed.sql` against production: its accounts
share a published placeholder password.

## 2. Secrets

Run these yourself. Each pipes a fresh random value straight into Cloudflare, so nobody sees it and nothing needs to be stored elsewhere.

```bash
openssl rand -base64 48 | npx wrangler secret put JWT_SECRET $W
openssl rand -base64 32 | npx wrangler secret put TOTP_ENCRYPTION_KEY $W
```

Changing `TOTP_ENCRYPTION_KEY` later makes every enrolled TOTP unreadable; changing
`JWT_SECRET` logs everyone out.

## 3. Worker

```bash
npx wrangler deploy $W
```

This also registers the route `ts.fc.io.vn/api/*` and the 17:30 UTC
(00:30 Vietnam) day-close cron. Check: `curl https://ts.fc.io.vn/api/health`
only answers after step 4 creates the DNS record.

## 4. Web app

```bash
npx wrangler pages project create time-sheet-web --production-branch main
npm run build -w web
npx wrangler pages deploy apps/web/dist --project-name time-sheet-web --branch main
```

Then in the Cloudflare dashboard: Workers & Pages → `time-sheet-web` → Custom
domains → add `ts.fc.io.vn`. Cloudflare creates the proxied DNS record.

## 5. First admin and shift

```bash
npm run bootstrap -w worker            # prompts for email, name, password (hidden)
npm run bootstrap -w worker -- --apply # same, and runs the SQL on the remote D1
```

It inserts the standard shift (08:30–17:30, lunch 12:00 for 60 minutes, 15 minutes
grace, Monday–Friday) if none exists, and one admin. Delete
`packages/worker/bootstrap-out/` afterwards. The script still asks for a password
because the column exists, but nobody signs in with it: everyone signs in with a
one-time code sent to their email (needs the Brevo key). To change company
settings (cut-off day, work week, work hours, privileged roles) the admin first
sets up an authenticator app under **Bảo mật** (Security).

Further staff are added on the **Nhân sự** (Staff) screen, one by one or from a CSV file.

## 6. Smoke test

1. `curl -s https://ts.fc.io.vn/api/health` returns JSON.
2. Sign in at `https://ts.fc.io.vn` with the code from your email, log out and in again.
3. Check in and check out; the dashboard shows today's local date and the minutes.
4. Next morning, `/api/health` reports the previous day as closed.

## 7. Zalo sign-in (optional)

Staff can link a Zalo account under **Bảo mật** (Security) and then sign in
with it, next to the email code. Sensitive actions still ask for an email code
or the authenticator app. Only Zalo's id for this app and the display name are
stored (table `user_identities`, migration 0007); Zalo's tokens are not.

1. Apply migration 0007 before deploying this code (the Staff list reads the new table).
2. On Zalo for Developers (developers.zalo.me), create an app, add the
   **Đăng nhập với Zalo** (Login with Zalo) product and set its callback URL to
   `https://ts.fc.io.vn/api/auth/zalo/callback`. Activate the app so that
   staff, not only its admins, can use it.
3. In the Cloudflare dashboard, Workers & Pages → `time-sheet-worker-production`
   → Settings → Variables and Secrets, add `ZALO_APP_ID` and `ZALO_APP_SECRET`
   (Zalo's App ID and Secret key), both of type **Secret** so that the next
   build's deploy does not remove them. Or from a terminal:
   `npx wrangler secret put ZALO_APP_ID $W` and the same for `ZALO_APP_SECRET`.

4. As admin, open **Cài đặt công ty** (Company settings) → **Đăng nhập bằng Zalo**
   and turn it on (it needs the authenticator code). It is off for a company
   until admin turns it on.

Until the two secrets are set and admin turns it on, the Zalo button stays
hidden and everything works by email code. To switch Zalo off again, turn it
off on the same screen; existing links stay in the table.

Zalo limits users' personal data to calls from IP addresses in Vietnam
(error -501, "Personal information is limited due to IP address not inside
Vietnam"). The Worker calls Zalo from Cloudflare's IPs, so on a stock Cloudflare
deployment the profile step can fail; profile calls carry `appsecret_proof` and
retry with the id alone, but a relay with a Vietnamese IP may still be needed.

## 8. Telegram sign-in (optional)

Works the same way as Zalo: staff link a Telegram account under **Bảo mật**
(Security), then sign in with it next to the email code. It uses Telegram's
"Log In With Telegram" (OpenID Connect code flow with PKCE); the Worker checks
the ID token's signature against Telegram's published keys. Only Telegram's
user id and display name are stored, in the same `user_identities` table, so
no migration is needed. The phone number is not requested.

1. In Telegram, open **@BotFather** and create a bot for the company (or pick
   an existing one). The login settings are in BotFather's own mini app (the
   **Open** button), not in the chat commands: **My bots** → your bot →
   **Login widget** → **Switch to OpenID Connect Login**. Add
   `https://ts.fc.io.vn/api/auth/telegram/callback` under **Redirect URIs** and
   `https://ts.fc.io.vn` under **Trusted Origins**. BotFather then shows a
   **Client ID** (the bot's numeric id) and a **Client Secret** (not the bot
   token). The site address must be listed exactly, with no trailing slash: the
   sign-in request sends it as `origin`, and Telegram refuses an origin it does
   not know.
2. In the Cloudflare dashboard, Workers & Pages → `time-sheet-worker-production`
   → Settings → Variables and Secrets, add `TELEGRAM_CLIENT_ID` and
   `TELEGRAM_CLIENT_SECRET`, both of type **Secret**. Or from a terminal:
   `npx wrangler secret put TELEGRAM_CLIENT_ID $W` and the same for
   `TELEGRAM_CLIENT_SECRET`.
3. As admin, open **Cài đặt công ty** (Company settings) → **Đăng nhập bằng
   Telegram** and turn it on (it needs the authenticator code).

Until both secrets are set and admin turns it on, the Telegram button stays
hidden. Turning it off hides the button and stops new links; existing links
stay in the table. Telegram does not limit calls by country, so this works from
Cloudflare's IPs.

Telegram accounts are stored under Telegram's numeric user id (the one a Mini
App also sees). Links made before this change were stored under the ID
token's other identifier; each one moves to the numeric id by itself the next
time its owner signs in with the Telegram button.

## 9. Telegram Mini App (optional)

Staff can also open the site inside Telegram, from the bot's menu button,
and are signed in straight away. It needs section 8 to be set up and switched
on, and no new secret: when Telegram opens the site it passes signed launch
data, and the Worker checks Telegram's Ed25519 signature with Telegram's
published public key, so the bot token never leaves BotFather. The data is
accepted for one hour after Telegram opens the app.

1. In BotFather's mini app: **My bots** → your bot → **Mini App** (or **Menu
   Button**), and set the URL to `https://ts.fc.io.vn`. Optionally give the
   button a name such as "Chấm công".
2. Each person links Telegram once under **Bảo mật** (Security), as in section
   8. Someone who linked before the Telegram ids changed should sign in once
   with the Telegram button (or unlink and link again) before using the Mini
   App.
3. Open the bot in Telegram and press the menu button. A linked, active
   account goes straight in; anyone else sees the login page with the reason.

Signing out inside the Mini App stops the automatic sign-in until Telegram
opens the app again. The phone and desktop Telegram apps keep the session
cookie. Telegram Web (web.telegram.org) shows the app inside a frame from
another site, and the browser may refuse the session cookie there; staff can
use the phone app, or open https://ts.fc.io.vn directly.

## Rollback

The database starts empty, so nothing is lost by undoing a deploy:

- Remove the route: delete `[[env.production.routes]]`, `npx wrangler deploy $W`,
  or delete the Worker in the dashboard.
- Remove the custom domain from the Pages project.
- `npx wrangler rollback $W` returns the Worker to its previous version once there is one.
