import type { Env } from '../env';

export interface EmailMessage {
  to: string;
  toName?: string;
  subject: string;
  text: string;
}

export type EmailResult = { ok: true } | { ok: false; reason: 'not_configured' | 'provider_error'; status?: number };

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';

/**
 * Sends one transactional email through Brevo. Never throws: callers decide
 * what a failure means. Never logs the message body (it may hold a code).
 */
export async function sendEmail(env: Env, msg: EmailMessage): Promise<EmailResult> {
  if (!env.BREVO_API_KEY || !env.EMAIL_FROM) {
    console.warn(JSON.stringify({ level: 'warn', event: 'email_not_configured', subject: msg.subject }));
    return { ok: false, reason: 'not_configured' };
  }
  try {
    const res = await fetch(BREVO_URL, {
      method: 'POST',
      headers: { 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { email: env.EMAIL_FROM, name: env.EMAIL_FROM_NAME ?? 'Time Sheet' },
        to: [{ email: msg.to, ...(msg.toName ? { name: msg.toName } : {}) }],
        subject: msg.subject,
        textContent: msg.text,
      }),
    });
    if (!res.ok) {
      console.error(JSON.stringify({ level: 'error', event: 'email_failed', status: res.status, subject: msg.subject }));
      return { ok: false, reason: 'provider_error', status: res.status };
    }
    return { ok: true };
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', event: 'email_failed', message: err instanceof Error ? err.message : String(err) }));
    return { ok: false, reason: 'provider_error' };
  }
}
