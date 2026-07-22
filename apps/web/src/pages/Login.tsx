import { useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import { useAuth } from '../hooks/useAuth';
import { useNavigate, useLocation } from 'react-router-dom';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import FormField from '../components/ui/FormField';
import { getErrorMessage } from '../lib/errors';

type Step = 'password' | 'totp_verify' | 'totp_enroll';

export default function Login() {
  const [step, setStep] = useState<Step>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [manualSecret, setManualSecret] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { login, verifyLoginTotp, enrollTotp, confirmTotpEnrollment } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname || '/';

  async function handlePasswordSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      const result = await login(email, password);
      if (result.status === 'totp_required') {
        setStep('totp_verify');
      } else {
        const enrollment = await enrollTotp();
        setManualSecret(enrollment.secret);
        setQrDataUrl(await QRCode.toDataURL(enrollment.otpauthUri));
        setStep('totp_enroll');
      }
    } catch (err) {
      setError(getErrorMessage(err, 'Login failed'));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleTotpVerifySubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      await verifyLoginTotp(code);
      navigate(from, { replace: true });
    } catch (err) {
      setError(getErrorMessage(err, 'Invalid code'));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleTotpEnrollSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      await confirmTotpEnrollment(code);
      navigate(from, { replace: true });
    } catch (err) {
      setError(getErrorMessage(err, 'Invalid code'));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-100">
      <Card className="w-96">
        <h1 className="text-2xl font-bold mb-6 text-center">Time Tracker</h1>
        {error && <div className="bg-red-100 text-red-700 p-3 rounded mb-4 text-sm">{error}</div>}

        {step === 'password' && (
          <form onSubmit={handlePasswordSubmit} className="space-y-4">
            <FormField
              label="Email"
              name="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@company.com"
              required
            />
            <FormField
              label="Password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <Button type="submit" className="w-full" isLoading={isSubmitting}>
              Sign In
            </Button>
          </form>
        )}

        {step === 'totp_verify' && (
          <form onSubmit={handleTotpVerifySubmit} className="space-y-4">
            <p className="text-sm text-gray-600">Enter the 6-digit code from your authenticator app.</p>
            <FormField
              label="Authentication code"
              name="code"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoFocus
              required
            />
            <Button type="submit" className="w-full" isLoading={isSubmitting}>
              Verify
            </Button>
          </form>
        )}

        {step === 'totp_enroll' && (
          <form onSubmit={handleTotpEnrollSubmit} className="space-y-4">
            <p className="text-sm text-gray-600">
              Two-factor authentication is required. Scan this QR code with an authenticator app (Google
              Authenticator, Authy, ...), or enter the secret manually.
            </p>
            {qrDataUrl && <img src={qrDataUrl} alt="TOTP QR code" className="mx-auto" width={200} height={200} />}
            <p className="text-xs text-gray-500 text-center break-all">{manualSecret}</p>
            <FormField
              label="Enter the 6-digit code to confirm"
              name="code"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
            />
            <Button type="submit" className="w-full" isLoading={isSubmitting}>
              Confirm & Sign In
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}
