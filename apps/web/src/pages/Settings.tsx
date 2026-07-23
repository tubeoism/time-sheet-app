import { useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import FormField from '../components/ui/FormField';
import { getErrorMessage } from '../lib/errors';

export default function Settings() {
  const { enrollTotp, confirmTotpEnrollment, disableTotp } = useAuth();
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [manualSecret, setManualSecret] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleStartEnroll() {
    setError('');
    setMessage('');
    try {
      const enrollment = await enrollTotp();
      setManualSecret(enrollment.secret);
      setQrDataUrl(await QRCode.toDataURL(enrollment.otpauthUri));
    } catch (err) {
      setError(getErrorMessage(err, 'Could not start enrollment'));
    }
  }

  async function handleConfirm(e: FormEvent) {
    e.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      await confirmTotpEnrollment(code);
      setMessage('Two-factor authentication re-enrolled successfully.');
      setQrDataUrl(null);
      setManualSecret('');
      setCode('');
    } catch (err) {
      setError(getErrorMessage(err, 'Invalid code'));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDisable(e: FormEvent) {
    e.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      await disableTotp(code);
      setMessage('Two-factor authentication disabled. You will be asked to set it up again on your next login.');
      setCode('');
    } catch (err) {
      setError(getErrorMessage(err, 'Invalid code'));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 py-10 px-4">
      <div className="max-w-lg mx-auto space-y-4">
        <Link to="/" className="text-sm text-blue-600 hover:underline">
          &larr; Back to dashboard
        </Link>

        <Card>
          <h1 className="text-lg font-medium text-gray-900 mb-1">Two-factor authentication</h1>
          <p className="text-sm text-gray-500 mb-4">
            2FA is required for every account. Use this if you switched devices and need to re-enroll, or to
            deliberately reset it (you'll be forced to set it up again on your next login).
          </p>

          {message && <div className="mb-4 bg-green-50 text-green-700 p-3 rounded text-sm">{message}</div>}
          {error && <div className="mb-4 bg-red-50 text-red-700 p-3 rounded text-sm">{error}</div>}

          {!qrDataUrl ? (
            <Button variant="secondary" onClick={handleStartEnroll}>
              Re-enroll 2FA (new device)
            </Button>
          ) : (
            <form onSubmit={handleConfirm} className="space-y-4">
              <img src={qrDataUrl} alt="TOTP QR code" className="mx-auto" width={200} height={200} />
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
              <Button type="submit" isLoading={isSubmitting}>
                Confirm
              </Button>
            </form>
          )}
        </Card>

        <Card>
          <h2 className="text-lg font-medium text-gray-900 mb-1">Disable 2FA</h2>
          <p className="text-sm text-gray-500 mb-4">
            Requires your current authenticator code. You'll be forced to set up 2FA again the next time you log in.
          </p>
          <form onSubmit={handleDisable} className="space-y-4">
            <FormField
              label="Current 6-digit code"
              name="code"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
            />
            <Button type="submit" variant="danger" isLoading={isSubmitting}>
              Disable 2FA
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
