import { useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { TelegramStatusResponse, ZaloStatusResponse } from '@time-sheet/shared';

type SignInAppStatus = ZaloStatusResponse | TelegramStatusResponse;
import { api } from '../lib/api';
import { fmtDate } from '../lib/i18n';
import { useAuth } from '../hooks/useAuth';
import { isCancelled, useReauth } from '../hooks/useReauth';
import ReauthDialog from '../components/ReauthDialog';
import Layout from '../components/Layout';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import FormField from '../components/ui/FormField';
import { getErrorMessage } from '../lib/errors';
import { useLang } from '../lib/i18n';

// Sign-in is by emailed code for everyone. The authenticator app is only for
// admin, who needs it to change company settings.
export default function Settings() {
  const { tr } = useLang();
  const { user, enrollTotp, confirmTotpEnrollment, disableTotp } = useAuth();
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [manualSecret, setManualSecret] = useState('');
  const [code, setCode] = useState('');
  const [offCode, setOffCode] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { withReauth, dialogProps } = useReauth();
  const isAdmin = user?.role === 'admin';
  const enabled = Boolean(user?.totp_enabled);

  async function start() {
    setError('');
    setMessage('');
    try {
      // Replacing a working app is itself a settings change: it asks for the current code first.
      const enrollment = await withReauth(() => enrollTotp());
      setManualSecret(enrollment.secret);
      setQrDataUrl(await QRCode.toDataURL(enrollment.otpauthUri));
    } catch (err) {
      if (!isCancelled(err)) setError(getErrorMessage(err, tr('Không bắt đầu được.', 'Could not start.')));
    }
  }

  async function confirm(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await confirmTotpEnrollment(code);
      setMessage(tr('Đã cài app xác thực.', 'Authenticator app set up.'));
      setQrDataUrl(null);
      setManualSecret('');
      setCode('');
    } catch (err) {
      setError(getErrorMessage(err, tr('Mã không đúng.', 'Invalid code.')));
    } finally {
      setBusy(false);
    }
  }

  async function turnOff(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await disableTotp(offCode);
      setMessage(tr('Đã tắt app xác thực.', 'Authenticator app turned off.'));
      setOffCode('');
    } catch (err) {
      setError(getErrorMessage(err, tr('Mã không đúng.', 'Invalid code.')));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Layout>
      <div className="max-w-lg mx-auto space-y-4">
        <Card>
          <h1 className="text-lg font-medium text-gray-900 mb-1">{tr('Đăng nhập', 'Sign-in')}</h1>
          <p className="text-sm text-gray-600">
            {tr(
              'Anh/chị đăng nhập bằng mã 6 số gửi tới email công ty, hoặc bằng Zalo hay Telegram đã liên kết. Không cần mật khẩu.',
              'You sign in with a 6-digit code sent to your work email, or with a linked Zalo or Telegram account. No password is needed.'
            )}
          </p>
        </Card>

        <SignInAppCard provider="zalo" name="Zalo" />
        <SignInAppCard provider="telegram" name="Telegram" />

        {isAdmin && (
          <Card>
            <h2 className="text-lg font-medium text-gray-900 mb-1">{tr('App xác thực', 'Authenticator app')}</h2>
            <p className="text-sm text-gray-500 mb-4">
              {tr(
                'Quản trị cần app xác thực (Google Authenticator, Microsoft Authenticator…) để thay đổi cài đặt công ty.',
                'Admin needs an authenticator app (Google Authenticator, Microsoft Authenticator…) to change company settings.'
              )}
            </p>
            <p className="text-sm mb-4">
              {tr('Trạng thái: ', 'Status: ')}
              <span className={enabled ? 'text-green-700 font-medium' : 'text-amber-700 font-medium'}>
                {enabled ? tr('đã cài', 'set up') : tr('chưa cài', 'not set up')}
              </span>
            </p>

            {message && <div className="mb-4 bg-green-50 text-green-700 p-3 rounded text-sm">{message}</div>}
            {error && <div className="mb-4 bg-red-50 text-red-700 p-3 rounded text-sm">{error}</div>}

            {!qrDataUrl ? (
              <Button variant="secondary" onClick={start}>
                {enabled ? tr('Cài lại trên máy mới', 'Set up on a new phone') : tr('Cài app xác thực', 'Set up the app')}
              </Button>
            ) : (
              <form onSubmit={confirm} className="space-y-4">
                <p className="text-sm text-gray-600">{tr('Quét mã QR bằng app, rồi nhập mã 6 số app hiện ra.', 'Scan the QR code with the app, then enter the 6-digit code it shows.')}</p>
                <img src={qrDataUrl} alt="QR" className="mx-auto" width={200} height={200} />
                <p className="text-xs text-gray-500 text-center break-all">{manualSecret}</p>
                <FormField
                  label={tr('Mã 6 số', '6-digit code')}
                  name="code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  required
                />
                <Button type="submit" isLoading={busy}>{tr('Xác nhận', 'Confirm')}</Button>
              </form>
            )}

            {enabled && !qrDataUrl && (
              <form onSubmit={turnOff} className="space-y-3 mt-6 border-t pt-4">
                <p className="text-sm text-gray-500">{tr('Tắt app xác thực: nhập mã hiện tại trong app.', 'Turn the app off: enter its current code.')}</p>
                <FormField
                  label={tr('Mã 6 số hiện tại', 'Current 6-digit code')}
                  name="off-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={offCode}
                  onChange={(e) => setOffCode(e.target.value)}
                  required
                />
                <Button type="submit" variant="danger" isLoading={busy}>{tr('Tắt app xác thực', 'Turn off')}</Button>
              </form>
            )}
          </Card>
        )}
      </div>
      <ReauthDialog {...dialogProps} />
    </Layout>
  );
}

// Zalo and Telegram are extra ways to sign in. Linking needs a fresh email code
// (or the authenticator app) and then a trip to the app, which sends the browser
// back here with ?<provider>=<result>.
function SignInAppCard({ provider, name }: { provider: 'zalo' | 'telegram'; name: string }) {
  const { tr } = useLang();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { withReauth, dialogProps } = useReauth();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { data } = useQuery({
    queryKey: ['auth', `${provider}-status`],
    queryFn: async () => (await api.get<SignInAppStatus>(`/auth/${provider}/status`)).data,
  });

  const result = params.get(provider);
  // Which step failed, with the app's own error code; shown so it can be reported.
  const reason = result === 'error' ? params.get('reason') : null;
  const notice: { ok: boolean; text: string } | null =
    result === 'linked'
      ? { ok: true, text: tr(`Đã liên kết ${name}. Lần sau anh/chị có thể đăng nhập bằng ${name}.`, `${name} is linked. Next time you can sign in with ${name}.`) }
      : result === 'already'
        ? { ok: false, text: tr(`Tài khoản đã có một ${name} liên kết. Gỡ liên kết cũ trước nếu muốn đổi.`, `A ${name} account is already linked. Unlink it first to change it.`) }
        : result === 'taken'
          ? { ok: false, text: tr(`Tài khoản ${name} này đã liên kết với người khác trong công ty.`, `This ${name} account is already linked to someone else here.`) }
          : result === 'cancelled'
            ? { ok: false, text: tr(`Đã huỷ liên kết ${name}.`, `${name} linking was cancelled.`) }
            : result
              ? { ok: false, text: tr(`Không liên kết được ${name}. Anh/chị thử lại.`, `Could not link ${name}. Please try again.`) }
              : null;

  function clearNotice() {
    if (params.has(provider)) {
      const next = new URLSearchParams(params);
      next.delete(provider);
      next.delete('reason');
      setParams(next, { replace: true });
    }
  }

  async function link() {
    setError('');
    clearNotice();
    setBusy(true);
    try {
      const { url } = await withReauth(async () => (await api.post<{ url: string }>(`/auth/${provider}/link/start`)).data);
      window.location.assign(url);
    } catch (err) {
      if (!isCancelled(err)) setError(getErrorMessage(err, tr('Không bắt đầu liên kết được.', 'Could not start linking.')));
      setBusy(false);
    }
  }

  async function unlink() {
    if (!window.confirm(tr(`Gỡ liên kết ${name}? Anh/chị vẫn đăng nhập được bằng mã email.`, `Unlink ${name}? You can still sign in with an email code.`))) return;
    setError('');
    clearNotice();
    setBusy(true);
    try {
      await api.delete(`/auth/${provider}/link`);
      await qc.invalidateQueries({ queryKey: ['auth', `${provider}-status`] });
    } catch (err) {
      setError(getErrorMessage(err, tr('Không gỡ được liên kết.', 'Could not unlink.')));
    } finally {
      setBusy(false);
    }
  }

  if (!data || (!data.enabled && !data.linked)) return null;
  return (
    <Card>
      <h2 className="text-lg font-medium text-gray-900 mb-1">{name}</h2>
      <p className="text-sm text-gray-500 mb-4">
        {tr(
          `Liên kết ${name} để đăng nhập nhanh, bên cạnh mã email. Các thao tác quan trọng vẫn hỏi mã email hoặc app xác thực.`,
          `Link ${name} for a quicker sign-in, next to the email code. Important actions still ask for an email code or the authenticator app.`
        )}
      </p>
      {notice && <div className={`mb-4 p-3 rounded text-sm ${notice.ok ? 'bg-green-50 text-green-700' : 'bg-amber-50 text-amber-800'}`}>
          {notice.text}
          {reason && <div className="mt-1 text-xs font-mono break-all">{tr('Lý do', 'Reason')}: {reason}</div>}
        </div>}
      {error && <div className="mb-4 bg-red-50 text-red-700 p-3 rounded text-sm">{error}</div>}
      {data.linked ? (
        <div className="space-y-3">
          <p className="text-sm">
            {tr('Đã liên kết', 'Linked')}
            {data.linked.display_name && <> {tr('với', 'to')} <span className="font-medium">{data.linked.display_name}</span></>}
            {' '}{tr('từ', 'since')} {fmtDate(data.linked.linked_at.slice(0, 10))}.
          </p>
          {!data.enabled && (
            <p className="text-sm text-amber-800">{tr(`Công ty đang tắt đăng nhập bằng ${name}.`, `${name} sign-in is turned off for the company.`)}</p>
          )}
          <Button variant="secondary" onClick={unlink} isLoading={busy}>{tr(`Gỡ liên kết ${name}`, `Unlink ${name}`)}</Button>
        </div>
      ) : data.enabled ? (
        <Button variant="secondary" onClick={link} isLoading={busy}>{tr(`Liên kết ${name}`, `Link ${name}`)}</Button>
      ) : null}
      <ReauthDialog {...dialogProps} />
    </Card>
  );
}
