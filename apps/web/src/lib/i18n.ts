import { useSyncExternalStore } from 'react';

// Two languages, Vietnamese by default. Strings live next to the code that
// shows them as tr('Tiếng Việt', 'English'), so a screen reads in one place.
export type Lang = 'vi' | 'en';

const KEY = 'ts.lang';
const listeners = new Set<() => void>();

function readStored(): Lang {
  try {
    return localStorage.getItem(KEY) === 'en' ? 'en' : 'vi';
  } catch {
    return 'vi';
  }
}

let current: Lang = readStored();
if (typeof document !== 'undefined') document.documentElement.lang = current;

export const getLang = (): Lang => current;

export function setLang(lang: Lang): void {
  current = lang;
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    // private mode: the choice lasts until reload
  }
  document.documentElement.lang = lang;
  listeners.forEach((l) => l());
}

/** Picks the string for the current language. Safe outside components. */
export const tr = (vi: string, en: string): string => (current === 'en' ? en : vi);

/** Re-renders the component when the language changes. */
export function useLang(): { lang: Lang; tr: typeof tr; setLang: typeof setLang } {
  const lang = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getLang,
    getLang
  );
  return { lang, tr, setLang };
}

/** dd/mm/yyyy in Vietnamese, the ISO date in English. */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return current === 'en' ? iso.slice(0, 10) : `${d}/${m}/${y}`;
}

/** Local time of an ISO instant, 24-hour, in the viewer's language. */
export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString(current === 'en' ? 'en-GB' : 'vi-VN', {
    hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh',
  });
}

export const fmtNumber = (n: number): string => n.toLocaleString(current === 'en' ? 'en-US' : 'vi-VN', { maximumFractionDigits: 2 });

export const ROLE_LABELS: Record<string, [string, string]> = {
  employee: ['Nhân viên', 'Employee'],
  manager: ['Quản lý', 'Manager'],
  hr: ['Nhân sự', 'HR'],
  director: ['Giám đốc', 'Director'],
  admin: ['Quản trị', 'Admin'],
};

export const roleLabel = (role: string): string => {
  const l = ROLE_LABELS[role];
  return l ? tr(l[0], l[1]) : role;
};
