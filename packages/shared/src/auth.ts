export type Role = 'admin' | 'manager' | 'employee' | 'hr' | 'director';

export interface User {
  id: number;
  email: string;
  full_name: string;
  role: Role;
}

export interface LoginRequest {
  email: string;
  password: string;
}

// A successful password login never returns a full session directly: TOTP is
// mandatory for every account, so the next step is always either verifying an
// existing code or completing first-time enrollment.
export type LoginResponse = { status: 'totp_required' } | { status: 'totp_enrollment_required' };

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
