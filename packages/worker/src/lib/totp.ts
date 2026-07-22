// RFC 6238 TOTP via `otpauth` (only runtime dependency: @noble/hashes, pure JS,
// verified Workers-compatible — no Node builtins). Using a maintained library
// instead of hand-rolling HOTP/TOTP math to avoid subtle bugs in this
// security-sensitive path.
import { Secret, TOTP } from 'otpauth';

const ISSUER = 'Time Sheet App';

export function generateTotpSecret(): string {
  return new Secret({ size: 20 }).base32;
}

export function buildOtpAuthUri(base32Secret: string, email: string): string {
  const totp = new TOTP({
    issuer: ISSUER,
    label: email,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: Secret.fromBase32(base32Secret),
  });
  return totp.toString();
}

export function verifyTotpCode(base32Secret: string, code: string, window = 1): boolean {
  const totp = new TOTP({
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: Secret.fromBase32(base32Secret),
  });
  return totp.validate({ token: code, window }) !== null;
}
