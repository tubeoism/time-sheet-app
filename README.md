# Time Sheet

A small attendance and leave app for companies of up to a few hundred staff.
People check in and out from the browser, request leave or approval for late
arrival and early departure, and managers, HR and Directors review those
requests. It runs entirely on Cloudflare: a Worker for the API, D1 for data and
Pages for the web app.

## Features

- **Check-in and check-out** with an automatic day close every night at 00:30
  (Asia/Ho_Chi_Minh) that marks each day as on time, late, absent, on leave,
  holiday or missing.
- **Requests:** leave, late arrival, early departure and make-up time, each
  with a reason. Managers acknowledge or disagree with a reason; a Director gives
  final approval, and a Director's own request goes to another Director.
- **Leave balances** per person and year, with policies and opening balances
  entered by HR.
- **Staff administration:** departments, managers, roles (employee, manager, HR,
  Director, admin), public holidays, clients and projects.
- **CSV import** for departments, clients, projects and staff, with a
  downloadable template and a preview before anything is written.
- **Sign-in by one-time code** sent by email, or with a linked Zalo or
  Telegram account (optional, each with its own on/off switch). Inside
  Telegram, the bot's Mini App signs a linked account in directly. Sensitive
  actions ask for a fresh confirmation; changing company settings needs the
  admin's authenticator app (TOTP).
- **Email reminders** for pending approvals, sent through Brevo.
- **Audit trail** of approvals and administrative changes.

## Tech stack

| Part | Path | Built with |
| --- | --- | --- |
| Web app | `apps/web` | React 19, Vite, Tailwind CSS 4, TanStack Query |
| API | `packages/worker` | Cloudflare Workers, Hono, Zod, D1 (SQLite) |
| Shared types | `packages/shared` | TypeScript, Zod |

The web app and the API are served from one hostname (`/api/*` goes to the
Worker), so the session cookie stays first-party.

## Getting started

Requirements and the full local setup are in
[prerequisites.md](prerequisites.md). In short:

```bash
npm ci
npm run typecheck
npm test -w worker
npm run dev
```

Local development needs `packages/worker/.dev.vars` (gitignored) with
`JWT_SECRET` and `TOTP_ENCRYPTION_KEY`. Never commit real secrets.

## Deployment

Step-by-step instructions for the database, Worker, Pages project, secrets and
the first admin account are in [docs/deploy.md](docs/deploy.md). Database
changes live in `packages/worker/migrations` and are applied separately from
code deploys.

## Project layout

```
apps/web/            React single-page app
packages/worker/     API, scheduled jobs, migrations and tests
packages/shared/     Types and validation shared by both
docs/                Deployment guide
```

## License

Released under the [MIT License](LICENSE).
