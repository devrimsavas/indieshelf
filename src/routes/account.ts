// Signing in with an emailed link, and the user's own account page.
import { Router, type Request, type Response } from 'express';
import type { Config } from '../config.js';
import type { DB } from '../db.js';
import { findDraft, publishDraft } from '../games.js';
import { newsKey, setNews } from '../letters.js';
import type { SendMail } from '../mailer.js';
import { signInMail } from '../mails.js';
import { checkName, cleanName, NAME_MAX, NAME_MIN } from '../names.js';
import type { PictureStore } from '../pictures.js';
import { rateLimiter } from '../rateLimit.js';
import { clearDraftCookie, clearSessionCookie, readDraftId, readSessionId, requireUser, setSessionCookie } from '../session.js';
import { createLoginToken, deleteUser, endSession, isBlocked, isTokenValid, noteLoginRequest, renameUser, signIn } from '../users.js';

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const MINUTE = 60_000;
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function accountRoutes(db: DB, config: Config, sendMail: SendMail, pictures: PictureStore): Router {
  const router = Router();
  const secure = config.appUrl.startsWith('https:');
  const requestsPerIp = rateLimiter(20, 60 * MINUTE);
  const mailsPerAddress = rateLimiter(3, 15 * MINUTE);
  const checksPerIp = rateLimiter(120, MINUTE);

  const showLogin = (req: Request, res: Response, status = 200, form: Record<string, unknown> = {}) =>
    res.status(status).render('login', { title: 'Sign in or join', draft: findDraft(db, readDraftId(req)) !== null, email: '', name: '', emailError: '', nameCheck: null, error: '', min: NAME_MIN, max: NAME_MAX, ...form });
  const badLink = (res: Response) =>
    res.status(400).render('message', { title: 'This link no longer works', text: 'It was already used or is older than 15 minutes.', action: { href: '/login', label: 'Get a new link' } });

  router.get('/login', (req, res) => { if (req.user) res.redirect(303, '/account'); else showLogin(req, res); });

  router.post('/login', async (req: Request, res: Response) => {
    const email = text(req.body?.email).trim().toLowerCase();
    const name = cleanName(text(req.body?.name));
    if (email.length > 254 || !EMAIL.test(email)) return showLogin(req, res, 400, { email, name, emailError: 'Enter a valid email address.' });
    // Checked the same way for every email, so the answer never tells who has an account.
    const nameCheck = name ? checkName(db, name) : null;
    if (nameCheck && !nameCheck.ok) return showLogin(req, res, 400, { email, name, nameCheck });
    if (!requestsPerIp(req.ip ?? '') || !mailsPerAddress(email)) {
      return showLogin(req, res, 429, { email, name, error: 'Too many tries. Wait 15 minutes and check your email for the last link.' });
    }
    if (!isBlocked(db, email)) {
      const draft = findDraft(db, readDraftId(req));
      const link = `${config.appUrl}/login/verify?token=${createLoginToken(db, email, name, draft)}`;
      const known = db.prepare('SELECT name FROM users WHERE email = ?').pluck().get(email) as string | undefined;
      try {
        await sendMail(signInMail(config, email, link, known ?? null, draft !== null));
        noteLoginRequest(db, email, true);
      } catch (e) {
        console.error('[mail]', e);
        noteLoginRequest(db, email, false);
        return showLogin(req, res, 502, { email, name, error: 'We could not send the email. Please try again in a moment.' });
      }
    }
    return res.render('message', { title: 'Check your email', text: `We sent a link to ${email}. It works once, for 15 minutes.` });
  });

  // Opening the link does not use it up: some mail programs open every link to scan it.
  // Only the button on this page signs in.
  router.get('/login/verify', (req, res) => {
    const token = text(req.query.token);
    if (!isTokenValid(db, token)) return badLink(res);
    return res.render('verify', { title: 'Sign in', token });
  });

  router.post('/login/verify', (req: Request, res: Response) => {
    const result = signIn(db, text(req.body?.token), config.adminEmail);
    if (!result) return badLink(res);
    setSessionCookie(res, result.sessionId, secure);
    if (result.draftHash) {
      const slug = publishDraft(db, result.draftHash, result.userId);
      clearDraftCookie(res, secure);
      if (slug) return res.redirect(303, `/games/${encodeURIComponent(slug)}`);
    }
    return res.redirect(303, result.isNew ? '/account' : '/');
  });

  router.post('/logout', (req, res) => {
    endSession(db, readSessionId(req));
    clearSessionCookie(res, secure);
    res.redirect(303, '/');
  });

  // Live check while someone types a name.
  router.get('/names/check', (req, res) => {
    if (!checksPerIp(req.ip ?? '')) return res.status(429).json({ error: 'Too many requests' });
    return res.json(checkName(db, text(req.query.name).slice(0, 200), req.user?.id));
  });

  const showAccount = (res: Response, status: number, form: Record<string, unknown>) =>
    res.status(status).render('account', { title: 'Your account', news: !db.prepare('SELECT news_off_at FROM users WHERE id = ?').pluck().get((res.locals.user as { id: number }).id), nameCheck: null, saved: false, deleteError: '', min: NAME_MIN, max: NAME_MAX, ...form });

  router.get('/account', requireUser, (req, res) => showAccount(res, 200, { name: req.user!.name }));

  router.post('/account/news', requireUser, (req: Request, res: Response) => {
    setNews(db, newsKey(db, req.user!.id), req.body?.news === 'on');
    res.redirect(303, '/account');
  });

  // The link under every news email. Opening it changes nothing, because mail programs open links to check them.
  router.get('/news/stop', (req, res) => { res.render('news-stop', { title: 'News by email', key: text(req.query.key), done: null }); });
  router.post('/news/stop', (req, res) => {
    const key = text(req.query.key), on = req.body?.news === 'on';
    if (!setNews(db, key, on)) return res.status(404).render('message', { title: 'This link does not work', text: 'Sign in and stop the news on your account page, or write to us.', action: { href: '/account', label: 'Your account' } });
    return res.render('news-stop', { title: 'News by email', key, done: on ? 'on' : 'off' });
  });

  router.post('/account/name', requireUser, (req: Request, res: Response) => {
    const name = cleanName(text(req.body?.name));
    const nameCheck = renameUser(db, req.user!.id, name);
    if (!nameCheck.ok) return showAccount(res, 400, { name, nameCheck });
    res.locals.user = { ...req.user!, name };
    return showAccount(res, 200, { name, saved: true });
  });

  router.post('/account/delete', requireUser, (req: Request, res: Response) => {
    if (req.body?.confirm !== 'yes') return showAccount(res, 400, { name: req.user!.name, deleteError: 'Tick the box first.' });
    pictures.remove(deleteUser(db, req.user!));
    clearSessionCookie(res, secure);
    return res.render('message', { title: 'Your account is deleted', text: 'Everything you added is gone from the site.' });
  });

  return router;
}
