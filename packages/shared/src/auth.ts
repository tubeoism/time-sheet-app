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
