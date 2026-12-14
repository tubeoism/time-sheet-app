import { useRef, useState } from 'react';
import { reauthKindOf, type ReauthKind } from '../lib/reauth';

/**
 * Wraps a sensitive call: if the API asks for a fresh code (email or the
 * authenticator app), opens the dialog and retries the same call once confirmed.
 */
export function useReauth() {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ReauthKind>('any');
  const pending = useRef<{ run: () => Promise<unknown>; resolve: (v: unknown) => void; reject: (e: unknown) => void } | null>(null);

  async function withReauth<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      const needed = reauthKindOf(err);
      if (!needed) throw err;
      return new Promise<T>((resolve, reject) => {
        pending.current = { run, resolve: resolve as (v: unknown) => void, reject };
        setKind(needed);
        setOpen(true);
      });
    }
  }

  const dialogProps = {
    open,
    kind,
    onDone: () => {
      setOpen(false);
      const p = pending.current;
      pending.current = null;
      // An email confirmation may not be enough (settings need the app): ask again if so.
      p?.run().then(p.resolve, (err) => {
        const needed = reauthKindOf(err);
        if (needed) {
          pending.current = p;
          setKind(needed);
          setOpen(true);
        } else {
          p.reject(err);
        }
      });
    },
    onCancel: () => {
      setOpen(false);
      pending.current?.reject(new Error('Cancelled'));
      pending.current = null;
    },
  };
  return { withReauth, dialogProps };
}

export const isCancelled = (err: unknown): boolean => err instanceof Error && err.message === 'Cancelled';
