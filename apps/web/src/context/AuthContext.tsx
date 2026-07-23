import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { AuthContext } from './auth-context';
import type { LoginResponse, MeResponse, TotpEnrollResponse, TotpVerifyResponse, User } from '@time-sheet/shared';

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

  async function login(email: string, password: string): Promise<LoginResponse> {
    const res = await api.post<LoginResponse>('/auth/login', { email, password });
    return res.data;
  }

  async function verifyLoginTotp(code: string): Promise<void> {
    const res = await api.post<TotpVerifyResponse>('/auth/login/totp', { code });
    if ('user' in res.data) setUser(res.data.user);
  }

  async function enrollTotp(): Promise<TotpEnrollResponse> {
    const res = await api.post<TotpEnrollResponse>('/auth/totp/enroll');
    return res.data;
  }

  async function confirmTotpEnrollment(code: string): Promise<void> {
    const res = await api.post<TotpVerifyResponse>('/auth/totp/verify', { code });
    if ('user' in res.data) setUser(res.data.user);
  }

  async function disableTotp(code: string): Promise<void> {
    await api.post('/auth/totp/disable', { code });
  }

  async function logout() {
    await api.post('/auth/logout');
    setUser(null);
  }

  return (
    <AuthContext.Provider
      value={{ user, isLoading, login, verifyLoginTotp, enrollTotp, confirmTotpEnrollment, disableTotp, logout }}
    >
      {children}
    </AuthContext.Provider>
  );
}
