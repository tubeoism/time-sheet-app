
import { parse, serialize } from 'cookie';

const SECRET_KEY = 'YOUR_SUPER_SECRET_KEY'; // In prod, use env.SECRET
const COOKIE_NAME = 'auth_token';

// Simple JWT-like implementation using native crypto
async function sign(payload: any, secret: string) {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
        'raw',
        encoder.encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
    );

    const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const body = btoa(JSON.stringify(payload));
    const data = encoder.encode(`${header}.${body}`);

    const signature = await crypto.subtle.sign('HMAC', key, data);
    const signatureBase64 = btoa(String.fromCharCode(...new Uint8Array(signature)))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');

    return `${header}.${body}.${signatureBase64}`;
}

async function verify(token: string, secret: string) {
    const [headerB64, bodyB64, signatureB64] = token.split('.');
    if (!headerB64 || !bodyB64 || !signatureB64) return null;

    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
        'raw',
        encoder.encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['verify']
    );

    const data = encoder.encode(`${headerB64}.${bodyB64}`);
    const signature = Uint8Array.from(atob(signatureB64.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

    const isValid = await crypto.subtle.verify('HMAC', key, signature, data);
    if (!isValid) return null;

    return JSON.parse(atob(bodyB64));
}

export async function createSession(user_id: number, email: string, role: string) {
    const payload = {
        sub: user_id,
        email,
        role,
        exp: Math.floor(Date.now() / 1000) + (60 * 60 * 24 * 7) // 7 days
    };
    return await sign(payload, SECRET_KEY);
}

export async function getSession(request: Request) {
    const cookieHeader = request.headers.get('Cookie');
    if (!cookieHeader) return null;
    const cookies = parse(cookieHeader);
    const token = cookies[COOKIE_NAME];
    if (!token) return null;
    return await verify(token, SECRET_KEY);
}

export function setCookie(token: string) {
    return serialize(COOKIE_NAME, token, {
        httpOnly: true,
        secure: true, // Should be true in prod, mostly fine locally if https or ignored
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 24 * 7
    });
}

export function clearCookie() {
    return serialize(COOKIE_NAME, '', {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 0
    });
}
