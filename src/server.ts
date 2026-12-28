import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { fileURLToPath } from 'node:url';
import type { Config } from './config.js';
import type { DB } from './db.js';
import type { SendMail } from './mailer.js';
import { accountRoutes } from './routes/account.js';
import { loadUser, sameOrigin } from './session.js';

const path = (relative: string): string => fileURLToPath(new URL(`../${relative}`, import.meta.url));

export function createServer(db: DB, config: Config, sendMail: SendMail): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.set('views', path('views'));
  app.set('view engine', 'ejs');

  // Used by Docker and uptime checks: answers only if the database does too.
  app.get('/health', (_req, res) => {
    const games = db.prepare('SELECT count(*) FROM public_games').pluck().get();
    res.json({ ok: true, games });
  });

  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
    });
    next();
  });
  app.use('/assets', express.static(path('public')));
  app.use('/assets/fonts/outfit', express.static(path('node_modules/@fontsource-variable/outfit/files'), { maxAge: '30d' }));
  app.use('/assets/fonts/inter', express.static(path('node_modules/@fontsource-variable/inter/files'), { maxAge: '30d' }));

  app.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use(loadUser(db));
  app.use(sameOrigin);
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));

  app.get('/', (_req, res) => res.render('home', { title: 'Indie Shelf' }));
  app.use(accountRoutes(db, config, sendMail));

  app.use((_req, res) => { res.status(404).render('message', { title: 'Page not found', text: 'There is nothing at this address.', action: { href: '/', label: 'Go to the front page' } }); });
  app.use((error: Error & { status?: number }, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);
    const status = error.status && error.status < 500 ? error.status : 500;
    if (status === 500) console.error(error);
    return res.status(status).render('message', { title: 'Something went wrong', text: 'Please try again in a moment.' });
  });

  return app;
}
