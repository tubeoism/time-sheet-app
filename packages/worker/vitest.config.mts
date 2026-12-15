import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';

export default defineConfig(async () => {
  const migrations = await readD1Migrations(fileURLToPath(new URL('./migrations', import.meta.url)));
  return {
    plugins: [
      cloudflareTest({
        main: './src/index.ts',
        wrangler: { configPath: './wrangler.toml' },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            JWT_SECRET: 'test-only-jwt-secret-0123456789abcdef',
            TOTP_ENCRYPTION_KEY: 'dGVzdC1vbmx5LWtleS0wMTIzNDU2Nzg5YWJjZGVmMDE=',
            ALLOWED_ORIGINS: 'http://localhost:5173',
            BREVO_API_KEY: 'test-only-brevo-key',
            EMAIL_FROM: 'no-reply@example.com',
            APP_URL: 'https://ts.example.com',
            ZALO_APP_ID: 'test-zalo-app',
            ZALO_APP_SECRET: 'test-only-zalo-secret',
            TELEGRAM_CLIENT_ID: '123456789',
            TELEGRAM_CLIENT_SECRET: 'test-only-telegram-secret',
          },
        },
      }),
    ],
    test: {
      setupFiles: ['./test/setup.ts'],
    },
  };
});
