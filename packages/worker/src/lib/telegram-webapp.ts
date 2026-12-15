/**
 * Telegram Mini App sign-in: checks the `initData` string Telegram hands the
 * Mini App when it opens. Uses Telegram's Ed25519 signature ("Validating data
 * for Third-Party Use"), so the bot token is never needed on this server.
 * https://core.telegram.org/bots/webapps#validating-data-for-third-party-use
 */

/** Telegram's production public key for Mini App init data (hex). */
export const TELEGRAM_INIT_DATA_PUBLIC_KEY = 'e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d';

/** How long after Telegram opened the Mini App its init data is accepted. */
export const INIT_DATA_MAX_AGE_SECONDS = 60 * 60;
const CLOCK_SKEW_SECONDS = 60;

let publicKeyHex = TELEGRAM_INIT_DATA_PUBLIC_KEY;
let publicKey: CryptoKey | null = null;

/** Test hook: sign with a test key pair. Never called by the app. */
export function setInitDataPublicKeyForTests(hex: string | null): void {
  publicKeyHex = hex ?? TELEGRAM_INIT_DATA_PUBLIC_KEY;
  publicKey = null;
}

export class InitDataError extends Error {
  constructor(readonly code: string) {
    super(`telegram init data rejected (${code})`);
  }
}

export interface MiniAppUser {
  /** Numeric Telegram user id, as a string. */
  id: string;
  name: string | null;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function b64urlToBytes(value: string): Uint8Array | null {
  try {
    const b64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  } catch {
    return null;
  }
}

async function key(): Promise<CryptoKey> {
  publicKey ??= await crypto.subtle.importKey('raw', hexToBytes(publicKeyHex), { name: 'Ed25519' }, false, ['verify']);
  return publicKey;
}

/** The string Telegram signs: "<bot_id>:WebAppData", then every field but hash and signature, sorted, as key=value lines. */
export function dataCheckString(params: URLSearchParams, botId: string): string {
  const lines = [...params.entries()]
    .filter(([k]) => k !== 'hash' && k !== 'signature')
    .map(([k, v]) => `${k}=${v}`)
    .sort();
  return [`${botId}:WebAppData`, ...lines].join('\n');
}

/** Returns the Telegram user the init data was signed for, or throws InitDataError. */
export async function verifyInitData(initData: string, botId: string, nowSeconds = Math.floor(Date.now() / 1000)): Promise<MiniAppUser> {
  const params = new URLSearchParams(initData);
  const signature = params.get('signature');
  if (!signature) throw new InitDataError('no_signature');
  const sig = b64urlToBytes(signature);
  if (!sig || sig.length !== 64) throw new InitDataError('malformed');

  const ok = await crypto.subtle.verify('Ed25519', await key(), sig, new TextEncoder().encode(dataCheckString(params, botId)));
  if (!ok) throw new InitDataError('bad_signature');

  const authDate = Number(params.get('auth_date'));
  if (!Number.isInteger(authDate) || authDate <= 0) throw new InitDataError('no_auth_date');
  if (authDate - CLOCK_SKEW_SECONDS > nowSeconds) throw new InitDataError('not_yet_valid');
  if (authDate + INIT_DATA_MAX_AGE_SECONDS < nowSeconds) throw new InitDataError('expired');

  let user: { id?: unknown; first_name?: unknown; last_name?: unknown; username?: unknown } | null = null;
  try {
    user = JSON.parse(params.get('user') ?? 'null');
  } catch {
    throw new InitDataError('malformed');
  }
  if (!user || (typeof user.id !== 'number' && typeof user.id !== 'string') || String(user.id) === '') throw new InitDataError('no_user');
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const name = ([str(user.first_name), str(user.last_name)].filter(Boolean).join(' ') || str(user.username)).slice(0, 100);
  return { id: String(user.id), name: name || null };
}
