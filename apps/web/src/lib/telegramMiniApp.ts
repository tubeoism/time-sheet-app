// Telegram Mini App: when Telegram opens this site inside the app, it passes
// signed "init data" in the URL hash (#tgWebAppData=...). The server checks
// Telegram's signature and signs in the person whose Telegram account is
// linked in Security. Outside Telegram none of this runs.

const INIT_KEY = 'tg_init_data';
const SKIP_KEY = 'tg_miniapp_skip';
const SCRIPT_URL = 'https://telegram.org/js/telegram-web-app.js';

interface TelegramWebApp {
  initData?: string;
  ready?: () => void;
  expand?: () => void;
}
declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

function readSession(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeSession(key: string, value: string | null): void {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // Storage blocked: the Mini App sign-in simply runs once per page load.
  }
}

let memoryInitData: string | null = null;

/** Call once before the router starts: keeps the init data before the hash is changed. */
export function captureTelegramLaunch(): void {
  const hash = window.location.hash.replace(/^#/, '');
  if (!hash.includes('tgWebAppData=')) {
    memoryInitData = readSession(INIT_KEY);
    return;
  }
  const data = new URLSearchParams(hash).get('tgWebAppData');
  if (!data) return;
  memoryInitData = data;
  writeSession(INIT_KEY, data);
  // A fresh launch: try signing in again even after an earlier sign-out.
  writeSession(SKIP_KEY, null);
  // Drop the hash so the signed data is not left in the address bar or history.
  history.replaceState(history.state, '', window.location.pathname + window.location.search);
  // Telegram's own helper: tells Telegram the app is ready and opens it full height.
  const script = document.createElement('script');
  script.src = SCRIPT_URL;
  script.async = true;
  script.onload = () => {
    window.Telegram?.WebApp?.ready?.();
    window.Telegram?.WebApp?.expand?.();
  };
  document.head.appendChild(script);
}

/** The init data to sign in with, unless the person signed out in this Mini App session. */
export function telegramInitData(): string | null {
  if (readSession(SKIP_KEY)) return null;
  return memoryInitData;
}

/** After sign-out (or a refused try), stop signing in automatically until Telegram opens the app again. */
export function skipTelegramSignIn(): void {
  writeSession(SKIP_KEY, '1');
}

let lastError: string | null = null;
export const setTelegramMiniAppError = (code: string | null): void => {
  lastError = code;
};
/** Why the Mini App sign-in was refused, for the login page. */
export const telegramMiniAppError = (): string | null => lastError;
