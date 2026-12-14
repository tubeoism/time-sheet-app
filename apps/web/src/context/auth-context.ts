import { createContext } from 'react';
import type { TotpEnrollResponse, User } from '@time-sheet/shared';

export interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  requestEmailCode: (email: string) => Promise<void>;
  /** Signs in with the emailed code. */
  verifyEmailCode: (email: string, code: string) => Promise<void>;
  /** Authenticator app: admin only, for changing company settings. */
  enrollTotp: () => Promise<TotpEnrollResponse>;
  confirmTotpEnrollment: (code: string) => Promise<void>;
  disableTotp: (code: string) => Promise<void>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);
