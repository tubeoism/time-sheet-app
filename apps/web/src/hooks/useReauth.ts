import { useRef, useState } from 'react';
import { isReauthRequired } from '../components/ReauthDialog';

/**
 * Wraps a sensitive call: if the API answers reauth_required, opens the dialog
 * and retries the same call once the user has confirmed.
 */
export function useReauth() {
  const [open, setOpen] = useState(false);
  const pending = useRef<{ run: () => Promise<unknown>; resolve: (v: unknown) => void; reject: (e: unknown) => void } | null>(null);

  async function withReauth<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      if (!isReauthRequired(err)) throw err;
      return new Promise<T>((resolve, reject) => {
        pending.current = { run, resolve: resolve as (v: unknown) => void, reject };
        setOpen(true);
      });
    }
  }

  const dialogProps = {
    open,
    onDone: () => {
      setOpen(false);
      const p = pending.current;
      pending.current = null;
      p?.run().then(p.resolve, p.reject);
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
