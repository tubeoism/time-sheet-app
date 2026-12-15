export type Role = 'admin' | 'manager' | 'employee' | 'hr' | 'director';

export interface User {
  id: number;
  email: string;
  full_name: string;
  role: Role;
  /** Authenticator app set up (admin needs it to change company settings). */
  totp_enabled?: boolean;
}

export interface AuthSuccessResponse {
  user: User;
}

export interface TotpVerifyRequest {
  code: string;
}

export interface TotpEnrollResponse {
  secret: string;
  otpauthUri: string;
}

// /auth/totp/verify returns a full session only when completing the
// mandatory first-time enrollment flow; a voluntary re-enroll from Settings
// (already has a session) just gets a plain success ack.
export type TotpVerifyResponse = AuthSuccessResponse | { success: true };

export interface MeResponse {
  authenticated: boolean;
  user?: User;
}

/** A Zalo account linked to a user (only Zalo's id for this app and the name are kept). */
export interface ZaloLink {
  display_name: string | null;
  linked_at: string;
}

/** GET /auth/providers: which extra sign-in ways are switched on. */
export interface AuthProvidersResponse {
  zalo: boolean;
  telegram: boolean;
}

/** GET /auth/zalo/status */
export interface ZaloStatusResponse {
  enabled: boolean;
  linked: ZaloLink | null;
}

/** A linked Telegram account (only Telegram's id for this bot and the name are kept). */
export type TelegramLink = ZaloLink;

/** GET /auth/telegram/status */
export interface TelegramStatusResponse {
  enabled: boolean;
  linked: TelegramLink | null;
}
