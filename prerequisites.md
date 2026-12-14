# Prerequisites

What a machine needs before working on or deploying this repo. Everything except
Node.js is installed per project by `npm ci`, never globally.

| Tool | Version | Where it comes from | Used for |
| --- | --- | --- | --- |
| Node.js | 22 or newer | system install | build, tests, scripts |
| npm | 10 or newer | ships with Node.js | workspaces, scripts |
| Wrangler | 4.x | `packages/worker` devDependency (`npx wrangler`) | local dev, D1, deploy |
| Vitest + `@cloudflare/vitest-plugin` | see `packages/worker/package.json` | devDependency | Worker test suite |
| Vite, TypeScript | see `apps/web/package.json` | devDependency | web build |

Accounts and access (deploy only):

- Cloudflare account that owns the `fc.io.vn` zone, logged in with `npx wrangler login`
  (or `CLOUDFLARE_API_TOKEN` with Workers, D1, Pages and Workers Routes edit rights).
- Two Worker secrets, set per environment, never committed: `JWT_SECRET` and
  `TOTP_ENCRYPTION_KEY` (32 random bytes, base64).

## Check and install

```bash
node -v            # v22.x or newer
npm -v             # 10.x or newer
npm ci             # installs every workspace's dependencies locally
npm run typecheck
npm test -w worker # 217 tests
```

## Local development

```bash
# Create packages/worker/.dev.vars (gitignored) with two lines:
#   JWT_SECRET=<any long random string>
#   TOTP_ENCRYPTION_KEY=<output of: openssl rand -base64 32>
npx wrangler d1 migrations apply time-sheet-prod --local -c packages/worker/wrangler.toml
npm run dev
```

Deployment steps are in [docs/deploy.md](docs/deploy.md).
