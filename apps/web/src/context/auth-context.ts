import { createContext } from 'react';
import type { LoginResponse, OtpVerifyResponse, TotpEnrollResponse, User } from '@time-sheet/shared';

export interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<LoginResponse>;
  requestEmailCode: (email: string) => Promise<void>;
  /** Signs in, or returns totp_required when the account also has an authenticator. */
  verifyEmailCode: (email: string, code: string) => Promise<OtpVerifyResponse>;
  verifyLoginTotp: (code: string) => Promise<void>;
  enrollTotp: () => Promise<TotpEnrollResponse>;
  confirmTotpEnrollment: (code: string) => Promise<void>;
  disableTotp: (code: string) => Promise<void>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);
