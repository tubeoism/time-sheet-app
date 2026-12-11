export interface Env {
  DB: D1Database;
  ALLOWED_ORIGINS: string;
  JWT_SECRET: string;
  TOTP_ENCRYPTION_KEY: string;
  /** Brevo transactional email key (secret). Without it no email is sent. */
  BREVO_API_KEY?: string;
  /** Sender address, e.g. no-reply@fc.io.vn. */
  EMAIL_FROM?: string;
  EMAIL_FROM_NAME?: string;
  /** Public site URL used in email links, e.g. https://ts.fc.io.vn */
  APP_URL?: string;
}
