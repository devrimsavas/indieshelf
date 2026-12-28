import { resolve } from 'node:path';

export interface Config {
  port: number;
  dataDir: string;
  /** Public address of the site, without a slash at the end. Used in emails. */
  appUrl: string;
  /** The account that signs in with this email is the admin. */
  adminEmail: string;
  /** Number of proxies in front of the app, so req.ip is the visitor and not the proxy. */
  trustProxy: number;
  resendApiKey: string;
  mailFrom: string;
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
    trustProxy,
    resendApiKey: env.RESEND_API_KEY || '',
    mailFrom: env.MAIL_FROM || 'Indie Shelf <onboarding@resend.dev>',
  };
  // Without a key the sign-in links are printed to the log. That must never happen on the live site.
  if (env.NODE_ENV === 'production' && !config.resendApiKey) throw new Error('RESEND_API_KEY is required in production');
  return config;
}
