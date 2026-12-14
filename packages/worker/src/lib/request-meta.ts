import type { Context } from 'hono';
import type { AppEnv } from '../types';

export interface ClientMeta {
  ip: string | null;
  deviceInfo: string | null;
  channel: string;
  requestId: string;
}

/** Channel is fixed to "web" (Zalo sign-in happens in the browser too); never trust a client-supplied value. */
export function clientMeta(c: Context<AppEnv>): ClientMeta {
  const ua = c.req.header('User-Agent');
  return {
    ip: c.req.header('CF-Connecting-IP') ?? null,
    deviceInfo: ua ? ua.slice(0, 200) : null,
    channel: 'web',
    requestId: c.get('requestId'),
  };
}
