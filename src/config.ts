import { resolve } from 'node:path';

export interface Config {
  port: number;
  dataDir: string;
  /** Public address of the site, without a slash at the end. Used in emails. */
  appUrl: string;
  /** The account that signs in with this email is the admin. */
  adminEmail: string;
  /** Lets the admin sign in at /admin without an email. Empty = only the emailed link works. */
  adminPassword: string;
  /** Number of proxies in front of the app, so req.ip is the visitor and not the proxy. */
  trustProxy: number;
  resendApiKey: string;
  mailFrom: string;
  /** Where answers to the site's emails go. Empty = the emails link to the feedback page instead. */
  mailReplyTo: string;
  /** Where visits are counted, e.g. https://name.goatcounter.com/count. Empty = nothing is counted. */
  visitCounter: string;
  /** The LiveKit server that carries the picture of a premiere. Null = straight from browser to browser, enough to try it on one computer. */
  video: { url: string; key: string; secret: string } | null;
}

/** Reads settings from the environment, so nothing else touches process.env. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT || 3100);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Invalid PORT: ${env.PORT}`);
  const trustProxy = Number(env.TRUST_PROXY || 0);
  if (!Number.isInteger(trustProxy) || trustProxy < 0) throw new Error(`Invalid TRUST_PROXY: ${env.TRUST_PROXY}`);

  const config: Config = {
    port,
    dataDir: resolve(env.DATA_DIR || './data'),
    appUrl: new URL(env.APP_URL || `http://localhost:${port}`).href.replace(/\/+$/, ''),
    adminEmail: (env.ADMIN_EMAIL || '').trim().toLowerCase(),
    adminPassword: env.ADMIN_PASSWORD || '',
    trustProxy,
    resendApiKey: env.RESEND_API_KEY || '',
    mailFrom: env.MAIL_FROM || 'Indie Shelf <onboarding@resend.dev>',
    mailReplyTo: (env.MAIL_REPLY_TO || '').trim(),
    visitCounter: env.GOATCOUNTER_URL ? new URL(env.GOATCOUNTER_URL).href : '',
    video: env.LIVEKIT_URL ? { url: new URL(env.LIVEKIT_URL).href.replace(/\/+$/, ''), key: env.LIVEKIT_KEY || '', secret: env.LIVEKIT_SECRET || '' } : null,
  };
  // Without a key the sign-in links are printed to the log. That must never happen on the live site.
  if (env.NODE_ENV === 'production' && !config.resendApiKey) throw new Error('RESEND_API_KEY is required in production');
  if (config.video && (!/^wss?:/.test(config.video.url) || !config.video.key || config.video.secret.length < 32)) throw new Error('LIVEKIT_URL must start with wss:// or ws://, and needs LIVEKIT_KEY and a LIVEKIT_SECRET of at least 32 characters');
  if (config.adminPassword && config.adminPassword.length < 12) throw new Error('ADMIN_PASSWORD is too short: use at least 12 characters');
  return config;
}
