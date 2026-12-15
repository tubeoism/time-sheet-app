import type { Context } from 'hono';
import type { AuthProvidersResponse } from '@time-sheet/shared';
import type { AppEnv } from '../types';
import { activeZalo } from './zalo.routes';
import { activeTelegram } from './telegram.routes';

/** Public: lets the sign-in page show each sign-in button only when it works. */
export const providersHandler = async (c: Context<AppEnv>) => {
  const [zalo, telegram] = await Promise.all([activeZalo(c.env), activeTelegram(c.env)]);
  return c.json<AuthProvidersResponse>({ zalo: zalo !== null, telegram: telegram !== null });
};
