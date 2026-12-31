// Sends email through Resend's HTTP API. Many VPS hosts block the SMTP ports,
// but HTTPS always works.
import type { Config } from './config.js';

export interface Mail { to: string; subject: string; text: string; html?: string; replyTo?: string; headers?: Record<string, string> }
export type SendMail = (mail: Mail) => Promise<void>;

export function createMailer(config: Config): SendMail {
  if (!config.resendApiKey) {
    return async (mail) => console.log(`\n[mail] No RESEND_API_KEY, so this email is only shown here.\nTo: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}\n`);
  }
  return async (mail) => {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.resendApiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: config.mailFrom, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html, reply_to: mail.replyTo, headers: mail.headers }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Resend answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  };
}
