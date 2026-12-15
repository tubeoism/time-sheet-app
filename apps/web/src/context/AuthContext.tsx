import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { errorCode } from '../lib/errors';
import { setTelegramMiniAppError, skipTelegramSignIn, telegramInitData } from '../lib/telegramMiniApp';
import { AuthContext } from './auth-context';

// One Mini App sign-in at a time (React may run the first check twice).
let miniAppAttempt: Promise<User | null> | null = null;

/** Inside Telegram, signs in the person whose Telegram account is linked. */
function signInFromTelegram(): Promise<User | null> {
  const initData = telegramInitData();
  if (!initData) return Promise.resolve(null);
  miniAppAttempt ??= api
    .post<OtpVerifyResponse>('/auth/telegram/miniapp', { init_data: initData })
    .then((res) => {
      setTelegramMiniAppError(null);
      return res.data.user;
    })
    .catch((err: unknown) => {
      setTelegramMiniAppError(errorCode(err) ?? 'failed');
      // Don't retry on every page; the login page explains what to do.
      skipTelegramSignIn();
      return null;
    })
    .finally(() => {
      miniAppAttempt = null;
    });
  return miniAppAttempt;
}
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
      if (res.data.authenticated && res.data.user) setUser(res.data.user);
      else setUser(await signInFromTelegram());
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
    skipTelegramSignIn();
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
