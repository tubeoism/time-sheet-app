import { useState, type FormEvent } from 'react';
import axios from 'axios';
import { api } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import Card from './ui/Card';
import Button from './ui/Button';
import FormField from './ui/FormField';

/** True when the API refused an action until the user confirms with a fresh code. */
export function isReauthRequired(err: unknown): boolean {
  return axios.isAxiosError(err) && err.response?.status === 403 && err.response.data?.code === 'reauth_required';
}

interface Props {
  open: boolean;
  onDone: () => void;
  onCancel: () => void;
}

/** Asks for a fresh emailed code (or the authenticator code) before a sensitive action is retried. */
export default function ReauthDialog({ open, onDone, onCancel }: Props) {
  const [method, setMethod] = useState<'email' | 'totp'>('email');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  async function send() {
    setError('');
    setBusy(true);
    try {
      await api.post('/auth/reauth/request');
      setSent(true);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not send the code'));
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await api.post('/auth/reauth/verify', { code, method });
      setCode('');
      setSent(false);
      onDone();
    } catch (err) {
      setError(getErrorMessage(err, 'Invalid code'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
      <Card className="w-full max-w-sm p-6 space-y-4">
        <h2 className="text-lg font-semibold">Confirm it's you</h2>
        <p className="text-sm text-gray-600">This change needs a fresh code. It stays confirmed for 10 minutes.</p>
        {error && <div className="bg-red-50 text-red-700 p-2 rounded text-sm">{error}</div>}
        <div className="flex gap-4 text-sm">
          <label className="flex items-center gap-1">
            <input type="radio" checked={method === 'email'} onChange={() => setMethod('email')} /> Email code
          </label>
          <label className="flex items-center gap-1">
            <input type="radio" checked={method === 'totp'} onChange={() => setMethod('totp')} /> Authenticator app
          </label>
        </div>
        {method === 'email' && !sent ? (
          <Button className="w-full" onClick={send} isLoading={busy}>Email me a code</Button>
        ) : (
          <form onSubmit={verify} className="space-y-3">
            <FormField label="6-digit code" name="reauth-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} autoFocus required />
            <Button type="submit" className="w-full" isLoading={busy}>Confirm</Button>
          </form>
        )}
        <Button variant="ghost" className="w-full" onClick={() => { setSent(false); setCode(''); setError(''); onCancel(); }}>Cancel</Button>
      </Card>
    </div>
  );
}
