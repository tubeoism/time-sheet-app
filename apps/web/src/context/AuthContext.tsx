import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { AuthContext } from './auth-context';
import type { MeResponse, OtpVerifyResponse, TotpEnrollResponse, TotpVerifyResponse, User } from '@time-sheet/shared';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    checkAuth();
  }, []);

  async function checkAuth() {
    try {
      const res = await api.get<MeResponse>('/auth/me');
      setUser(res.data.authenticated ? res.data.user ?? null : null);
    } catch {
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  }

  async function requestEmailCode(email: string): Promise<void> {
    await api.post('/auth/otp/request', { email });
  }

  async function verifyEmailCode(email: string, code: string): Promise<void> {
    const res = await api.post<OtpVerifyResponse>('/auth/otp/verify', { email, code });
    setUser(res.data.user);
  }

  async function enrollTotp(): Promise<TotpEnrollResponse> {
    const res = await api.post<TotpEnrollResponse>('/auth/totp/enroll');
    return res.data;
  }

  async function confirmTotpEnrollment(code: string): Promise<void> {
    await api.post<TotpVerifyResponse>('/auth/totp/verify', { code });
    await checkAuth();
  }

  async function disableTotp(code: string): Promise<void> {
    await api.post('/auth/totp/disable', { code });
    await checkAuth();
  }

  async function logout() {
    await api.post('/auth/logout');
    setUser(null);
  }

  return (
    <AuthContext.Provider
      value={{ user, isLoading, requestEmailCode, verifyEmailCode, enrollTotp, confirmTotpEnrollment, disableTotp, logout }}
    >
      {children}
    </AuthContext.Provider>
  );
}
