import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { fileURLToPath } from 'node:url';
import type { Config } from './config.js';
import type { DB } from './db.js';
import { letterPost } from './letters.js';
import type { SendMail } from './mailer.js';
import { initials, platformOf } from './groups.js';
import { copyrightLine, FEEDBACK_KINDS, MONTHS, plannedFor, PLATFORMS, PRICES, RIGHTS, SESSIONS, SORTS, STATUSES, STORES } from './labels.js';
import type { PictureStore } from './pictures.js';
import { accountRoutes } from './routes/account.js';
import { adminRoutes, adminTodo } from './routes/admin.js';
import { gameRoutes } from './routes/games.js';
import { groupRoutes } from './routes/groups.js';
import { premiereRoutes } from './routes/premieres.js';
import { pageRoutes } from './routes/pages.js';
import { loadUser, sameOrigin } from './session.js';
import { searchEngineRoutes } from './routes/search-engines.js';
import { testerRoutes } from './routes/testers.js';
import { newAnswers } from './testing.js';
import { niceDate } from './text.js';

const path = (relative: string): string => fileURLToPath(new URL(`../${relative}`, import.meta.url));

// Not counted: the admin's own pages, and the sign-in link, account, test answer and visits pages, which are nobody else's business.
const PRIVATE_PAGE = /^\/(admin|account|tested|login\/verify|news\/stop|premieres\/host)(\/|$)|^\/games\/[^/]+\/visits\/?$/i;

export function createServer(db: DB, config: Config, sendMail: SendMail, pictures: PictureStore, post: () => Promise<void> = letterPost(db, config, sendMail, 0)): Express {
  const app = express();
  const counterOrigin = config.visitCounter ? ` ${new URL(config.visitCounter).origin}` : '';
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.set('views', path('views'));
  app.set('view engine', 'ejs');
  // A picture from public/icons.svg. It only decorates: the words next to it say the same.
  const icon = (name: string): string => `<svg class="icon" aria-hidden="true"><use href="/assets/icons.svg#${encodeURIComponent(name)}"/></svg>`;
  Object.assign(app.locals, { icon, niceDate, copyrightLine, plannedFor, MONTHS, platformOf, initials, PLATFORMS, PRICES, RIGHTS, SESSIONS, SORTS, STATUSES, STORES, FEEDBACK_KINDS });

  // Used by Docker and uptime checks: answers only if the database does too.
  app.get('/health', (_req, res) => {
    const games = db.prepare('SELECT count(*) FROM public_games').pluck().get();
    res.json({ ok: true, games });
  });

  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy': `default-src 'self'; connect-src 'self'${counterOrigin}; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Content-Type-Options': 'nosniff',
    });
    next();
  });
  app.use('/assets', express.static(path('public')));
  app.use('/assets/fonts', express.static(path('node_modules/@fontsource-variable/geist/files'), { maxAge: '30d' }));

  app.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use(loadUser(db));
  app.use((req, res, next) => {
    res.locals.savedCount = req.user ? db.prepare('SELECT count(*) FROM saved_games sg JOIN public_games g ON g.id = sg.game_id WHERE sg.user_id = ?').pluck().get(req.user.id) : 0;
    res.locals.newAnswers = req.user ? newAnswers(db, req.user.id) : 0;
    res.locals.visitCounter = req.user?.role === 'admin' || PRIVATE_PAGE.test(req.path) ? '' : config.visitCounter;
    if (req.user?.role === 'admin') {
      const todo = adminTodo(db);
      res.locals.todo = todo.pictures + todo.reports + todo.groups + todo.feedback;
    }
    next();
  });
  app.use(sameOrigin);
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));

  app.use(searchEngineRoutes(db, config));
  app.use(premiereRoutes(db, config));
  app.use(gameRoutes(db, config, pictures));
  app.use(testerRoutes(db));
  app.use(accountRoutes(db, config, sendMail, pictures));
  app.use(groupRoutes(db, config, pictures));
  app.use(pageRoutes(db));
  app.use('/admin', adminRoutes(db, config, sendMail, post));

  app.use((_req, res) => { res.status(404).render('message', { title: 'Page not found', text: 'There is nothing at this address.', action: { href: '/', label: 'Go to the front page' } }); });
  app.use((error: Error & { status?: number }, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);
    const status = error.status && error.status < 500 ? error.status : 500;
    if (status === 500) console.error(error);
    return res.status(status).render('message', { title: 'Something went wrong', text: 'Please try again in a moment.' });
  });

  return app;
}
