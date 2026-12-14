import axios from 'axios';

export type ReauthKind = 'any' | 'totp';

/** Which confirmation the API asked for before it does a sensitive action, if any. */
export function reauthKindOf(err: unknown): ReauthKind | null {
  if (!axios.isAxiosError(err) || err.response?.status !== 403) return null;
  const code = err.response.data?.code;
  if (code === 'reauth_required') return 'any';
  if (code === 'totp_reauth_required') return 'totp';
  return null;
}

export const isReauthRequired = (err: unknown): boolean => reauthKindOf(err) !== null;
