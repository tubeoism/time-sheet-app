import { useState, type FormEvent } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import FormField from '../components/ui/FormField';
import LangToggle from '../components/LangToggle';
import { getErrorMessage } from '../lib/errors';
import { useLang } from '../lib/i18n';

// Everyone signs in with a 6-digit code sent to their work email.
export default function Login() {
  const { tr } = useLang();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const { requestEmailCode, verifyEmailCode } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname || '/';

  async function sendCode(e?: FormEvent) {
    e?.preventDefault();
    setError('');
    setBusy(true);
    try {
      await requestEmailCode(email);
      setCode('');
      setStep('code');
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
      await verifyEmailCode(email, code);
      navigate(from, { replace: true });
    } catch (err) {
      setError(getErrorMessage(err, tr('Mã không đúng.', 'Invalid code.')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
      <Card className="w-full max-w-sm p-8 space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{tr('Đăng nhập', 'Sign in')}</h1>
            <p className="mt-1 text-sm text-gray-600">Time Sheet</p>
          </div>
          <LangToggle />
        </div>

        {error && <div className="bg-red-50 text-red-700 p-3 rounded text-sm">{error}</div>}

        {step === 'email' ? (
          <form onSubmit={sendCode} className="space-y-4">
            <FormField
              label={tr('Email công ty', 'Work email')}
              name="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoFocus
              required
            />
            <Button type="submit" className="w-full" isLoading={busy}>{tr('Gửi mã', 'Send code')}</Button>
          </form>
        ) : (
          <form onSubmit={verify} className="space-y-4">
            <p className="text-sm text-gray-600">
              {tr(
                `Nếu ${email.trim()} có tài khoản, mã 6 số đã được gửi tới email này. Mã dùng được trong 5 phút.`,
                `If ${email.trim()} has an account, a 6-digit code is on its way. It expires in 5 minutes.`
              )}
            </p>
            <FormField
              label={tr('Mã 6 số', '6-digit code')}
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoFocus
              required
            />
            <Button type="submit" className="w-full" isLoading={busy}>{tr('Đăng nhập', 'Sign in')}</Button>
            <div className="flex justify-between text-sm">
              <button type="button" className="text-blue-600 hover:underline" onClick={() => { setStep('email'); setError(''); }}>
                {tr('Đổi email', 'Change email')}
              </button>
              <button type="button" className="text-blue-600 hover:underline disabled:opacity-50" disabled={busy} onClick={() => sendCode()}>
                {tr('Gửi lại mã', 'Send again')}
              </button>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
}
