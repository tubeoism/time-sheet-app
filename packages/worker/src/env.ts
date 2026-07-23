export interface Env {
  DB: D1Database;
  ALLOWED_ORIGINS: string;
  JWT_SECRET: string;
  TOTP_ENCRYPTION_KEY: string;
}
