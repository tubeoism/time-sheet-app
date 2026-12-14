import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import { useLang } from '../lib/i18n';
import { useAuth } from '../hooks/useAuth';
import Card from './ui/Card';
import Button from './ui/Button';
import FormField from './ui/FormField';
import type { ReauthKind } from '../lib/reauth';

interface Props {
  open: boolean;
  /** 'totp': company settings, only the authenticator app code is accepted. */
  kind?: ReauthKind;
  onDone: () => void;
  onCancel: () => void;
}

/** Asks for a fresh emailed code (or the authenticator code) before a sensitive action is retried. */
export default function ReauthDialog({ open, kind = 'any', onDone, onCancel }: Props) {
  const { tr } = useLang();
  const { user } = useAuth();
  const [choice, setChoice] = useState<'email' | 'totp'>('email');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!open) return null;
  const method = kind === 'totp' ? 'totp' : choice;
  const hasTotp = Boolean(user?.totp_enabled);

  async function send() {
    setError('');
    setBusy(true);
    try {
      await api.post('/auth/reauth/request');
      setSent(true);
    } catch (err) {
      setError(getErrorMessage(err, tr('Không gửi được mã.', 'Could not send the code.')));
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
      setError(getErrorMessage(err, tr('Mã không đúng.', 'Invalid code.')));
    } finally {
      setBusy(false);
    }
  }

  function cancel() {
    setSent(false);
    setCode('');
    setError('');
    onCancel();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
      <Card className="w-full max-w-sm p-6 space-y-4">
        <h2 className="text-lg font-semibold">{tr('Xác nhận để tiếp tục', 'Confirm to continue')}</h2>
        {kind === 'totp' ? (
          <p className="text-sm text-gray-600">
            {tr('Thay đổi cài đặt cần mã từ app xác thực. Xác nhận có hiệu lực 10 phút.', 'Changing settings needs a code from your authenticator app. It stays confirmed for 10 minutes.')}
          </p>
        ) : (
          <p className="text-sm text-gray-600">{tr('Thao tác này cần mã mới. Xác nhận có hiệu lực 10 phút.', 'This change needs a fresh code. It stays confirmed for 10 minutes.')}</p>
        )}
        {error && <div className="bg-red-50 text-red-700 p-2 rounded text-sm">{error}</div>}

        {kind === 'totp' && !hasTotp ? (
          <p className="text-sm text-amber-800 bg-amber-50 p-3 rounded">
            {tr('Anh/chị chưa cài app xác thực. ', 'You have not set up an authenticator app yet. ')}
            <Link to="/settings/security" className="font-medium underline" onClick={cancel}>
              {tr('Cài ngay', 'Set it up')}
            </Link>
          </p>
        ) : (
          <>
            {kind === 'any' && hasTotp && (
              <div className="flex gap-4 text-sm">
                <label className="flex items-center gap-1">
                  <input type="radio" checked={choice === 'email'} onChange={() => setChoice('email')} /> {tr('Mã qua email', 'Email code')}
                </label>
                <label className="flex items-center gap-1">
                  <input type="radio" checked={choice === 'totp'} onChange={() => setChoice('totp')} /> {tr('App xác thực', 'Authenticator app')}
                </label>
              </div>
            )}
            {method === 'email' && !sent ? (
              <Button className="w-full" onClick={send} isLoading={busy}>{tr('Gửi mã qua email', 'Email me a code')}</Button>
            ) : (
              <form onSubmit={verify} className="space-y-3">
                <FormField
                  label={method === 'totp' ? tr('Mã 6 số trong app xác thực', '6-digit code from the app') : tr('Mã 6 số trong email', '6-digit code from the email')}
                  name="reauth-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  autoFocus
                  required
                />
                <Button type="submit" className="w-full" isLoading={busy}>{tr('Xác nhận', 'Confirm')}</Button>
              </form>
            )}
          </>
        )}
        <Button variant="ghost" className="w-full" onClick={cancel}>{tr('Huỷ', 'Cancel')}</Button>
      </Card>
    </div>
  );
}
