import { useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import { useAuth } from '../hooks/useAuth';
import { useNavigate, useLocation } from 'react-router-dom';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import FormField from '../components/ui/FormField';
import { getErrorMessage } from '../lib/errors';

type Step = 'email' | 'email_code' | 'password' | 'totp_verify' | 'totp_enroll';

export default function Login() {
  const [step, setStep] = useState<Step>('email');
  const [info, setInfo] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [manualSecret, setManualSecret] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { login, requestEmailCode, verifyEmailCode, verifyLoginTotp, enrollTotp, confirmTotpEnrollment } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname || '/';

  async function handleEmailSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      await requestEmailCode(email);
      setCode('');
      setInfo(`If ${email.trim()} has an account, a 6-digit code is on its way. It expires in 5 minutes.`);
      setStep('email_code');
    } catch (err) {
      setError(getErrorMessage(err, 'Could not send the code'));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleEmailCodeSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      const result = await verifyEmailCode(email, code);
      if ('status' in result && result.status === 'totp_required') {
        setCode('');
        setInfo('');
        setStep('totp_verify');
      } else if ('status' in result) {
        // Admin, HR and Directors must use an authenticator app.
        setCode('');
        setInfo('Your role needs an authenticator app. Scan the code below to set it up.');
        const enrollment = await enrollTotp();
        setManualSecret(enrollment.secret);
        setQrDataUrl(await QRCode.toDataURL(enrollment.otpauthUri));
        setStep('totp_enroll');
      } else {
        navigate(from, { replace: true });
      }
    } catch (err) {
      setError(getErrorMessage(err, 'Invalid code'));
    } finally {
      setIsSubmitting(false);
    }
  }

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
        {info && !error && <div className="bg-blue-50 text-blue-800 p-3 rounded mb-4 text-sm">{info}</div>}

        {step === 'email' && (
          <form onSubmit={handleEmailSubmit} className="space-y-4">
            <FormField
              label="Work email"
              name="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              required
            />
            <Button type="submit" className="w-full" isLoading={isSubmitting}>
              Email me a sign-in code
            </Button>
            <button type="button" className="w-full text-xs text-gray-500 hover:text-gray-700" onClick={() => { setError(''); setInfo(''); setStep('password'); }}>
              Sign in with a password instead
            </button>
          </form>
        )}

        {step === 'email_code' && (
          <form onSubmit={handleEmailCodeSubmit} className="space-y-4">
            <FormField
              label="6-digit code from your email"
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
            <Button type="submit" className="w-full" isLoading={isSubmitting}>
              Sign In
            </Button>
            <button type="button" className="w-full text-xs text-gray-500 hover:text-gray-700" onClick={() => { setError(''); setInfo(''); setStep('email'); }}>
              Use another email or send a new code
            </button>
          </form>
        )}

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
            <button type="button" className="w-full text-xs text-gray-500 hover:text-gray-700" onClick={() => { setError(''); setStep('email'); }}>
              Sign in with an email code instead
            </button>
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
