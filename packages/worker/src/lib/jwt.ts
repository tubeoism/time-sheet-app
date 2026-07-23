async function importHmacKey(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage]
  );
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export async function signJwt(payload: Record<string, unknown>, secret: string): Promise<string> {
  const key = await importHmacKey(secret, 'sign');
  const encoder = new TextEncoder();
  const header = base64UrlEncode(encoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const data = encoder.encode(`${header}.${body}`);

  const signature = await crypto.subtle.sign('HMAC', key, data);
  const signatureB64 = base64UrlEncode(new Uint8Array(signature));

  return `${header}.${body}.${signatureB64}`;
}

/**
 * Verifies signature AND expiry (payload.exp, epoch seconds) if present.
 * The original hand-rolled implementation this replaced only checked the
 * signature, so a captured token never actually expired server-side.
 */
export async function verifyJwt<T extends Record<string, unknown>>(token: string, secret: string): Promise<T | null> {
  const [headerB64, bodyB64, signatureB64] = token.split('.');
  if (!headerB64 || !bodyB64 || !signatureB64) return null;

  const key = await importHmacKey(secret, 'verify');
  const data = new TextEncoder().encode(`${headerB64}.${bodyB64}`);
  const signature = base64UrlDecode(signatureB64);

  const isValid = await crypto.subtle.verify('HMAC', key, signature, data);
  if (!isValid) return null;

  const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(bodyB64))) as T & { exp?: number };
  if (typeof payload.exp === 'number' && Math.floor(Date.now() / 1000) > payload.exp) {
    return null;
  }

  return payload;
}
