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
  /** Zalo for Developers app. Zalo sign-in is on only when both are set (and APP_URL). */
  ZALO_APP_ID?: string;
  /** Zalo app secret key (secret). */
  ZALO_APP_SECRET?: string;
  /** Telegram bot's Client ID from BotFather (Login Widget). Telegram sign-in needs both and APP_URL. */
  TELEGRAM_CLIENT_ID?: string;
  /** Telegram Client Secret from BotFather (secret). */
  TELEGRAM_CLIENT_SECRET?: string;
}
