import { createContext } from 'react';
import type { LoginResponse, TotpEnrollResponse, User } from '@time-sheet/shared';

export interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<LoginResponse>;
  verifyLoginTotp: (code: string) => Promise<void>;
  enrollTotp: () => Promise<TotpEnrollResponse>;
  confirmTotpEnrollment: (code: string) => Promise<void>;
  disableTotp: (code: string) => Promise<void>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);
