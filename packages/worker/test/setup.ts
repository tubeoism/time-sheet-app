import { env } from 'cloudflare:workers';
import { applyD1Migrations, reset } from 'cloudflare:test';
import { beforeEach } from 'vitest';

// Migrations are read in Node by vitest.config.mts and passed in as a binding.
// Every test starts from an empty, fully migrated database.
beforeEach(async () => {
  await reset();
  await applyD1Migrations(env.DB, (env as unknown as { TEST_MIGRATIONS: never[] }).TEST_MIGRATIONS);
});
