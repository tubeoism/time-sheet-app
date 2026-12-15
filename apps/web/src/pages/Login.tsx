import { useState, type FormEvent } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { AuthProvidersResponse } from '@time-sheet/shared';
import { api } from '../lib/api';
import { useAuth } from '../hooks/useAuth';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import FormField from '../components/ui/FormField';
import LangToggle from '../components/LangToggle';
import { getErrorMessage } from '../lib/errors';
import { useLang } from '../lib/i18n';
import { telegramMiniAppError } from '../lib/telegramMiniApp';

// Everyone signs in with a 6-digit code sent to their work email, or with a
// Zalo or Telegram account they linked from Security (when switched on).
export default function Login() {
  const { tr } = useLang();
  const [params] = useSearchParams();
  const { data: providers } = useQuery({
    queryKey: ['auth', 'providers'],
    queryFn: async () => (await api.get<AuthProvidersResponse>('/auth/providers')).data,
    staleTime: 5 * 60 * 1000,
  });
  // Zalo or Telegram send the browser back with ?zalo=<result> or ?telegram=<result>.
  // Inside the Telegram Mini App, a refused automatic sign-in lands here too.
  const miniAppCode = telegramMiniAppError();
  const miniAppResult =
    miniAppCode === 'telegram_not_linked' ? 'not_linked' : miniAppCode === 'telegram_off' ? 'off' : miniAppCode ? 'error' : null;
  const appName = params.has('telegram') || miniAppResult ? 'Telegram' : 'Zalo';
  const appResult = params.get('telegram') ?? params.get('zalo') ?? miniAppResult;
  const appReason = appResult === 'error' ? params.get('reason') : null;
  const appMessage =
    appResult === 'not_linked'
      ? tr(
          `Tài khoản ${appName} này chưa liên kết với ai trong công ty. Anh/chị đăng nhập bằng mã email, rồi liên kết ${appName} trong Bảo mật.`,
          `This ${appName} account is not linked to anyone here. Sign in with an email code, then link ${appName} in Security.`
        )
      : appResult === 'cancelled'
        ? tr(`Đã huỷ đăng nhập bằng ${appName}.`, `${appName} sign-in was cancelled.`)
        : appResult === 'off'
          ? tr(`Đăng nhập bằng ${appName} chưa được bật.`, `${appName} sign-in is not switched on.`)
          : appResult
            ? tr(`Không đăng nhập được bằng ${appName}. Anh/chị thử lại, hoặc dùng mã email.`, `${appName} sign-in did not work. Try again, or use an email code.`)
            : '';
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
        {!error && appMessage && (
          <div className="bg-amber-50 text-amber-800 p-3 rounded text-sm">
            {appMessage}
            {appReason && <div className="mt-1 text-xs font-mono break-all">{tr('Lý do', 'Reason')}: {appReason}</div>}
          </div>
        )}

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
            {(providers?.zalo || providers?.telegram) && (
              <>
                <div className="flex items-center gap-3 text-xs text-gray-400">
                  <span className="h-px flex-1 bg-gray-200" />{tr('hoặc', 'or')}<span className="h-px flex-1 bg-gray-200" />
                </div>
                {providers.zalo && (
                  <a
                    href={`${api.defaults.baseURL}/auth/zalo/login`}
                    className="flex w-full items-center justify-center rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                  >
                    {tr('Đăng nhập bằng Zalo', 'Sign in with Zalo')}
                  </a>
                )}
                {providers.telegram && (
                  <a
                    href={`${api.defaults.baseURL}/auth/telegram/login`}
                    className="flex w-full items-center justify-center rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                  >
                    {tr('Đăng nhập bằng Telegram', 'Sign in with Telegram')}
                  </a>
                )}
              </>
            )}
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
