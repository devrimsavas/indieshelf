// The session cookie, and the checks that run before a route.
import type { NextFunction, Request, Response } from 'express';
import type { DB } from './db.js';
import { SESSION_DAYS, sessionUser, type User } from './users.js';

declare global {
  namespace Express {
    interface Request { user?: User }
  }
}

const COOKIE = 'shelf_session';
const DRAFT_COOKIE = 'shelf_draft';

function readCookie(req: Request, wanted: string): string {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === wanted) return value ?? '';
  }
  return '';
}
export const readSessionId = (req: Request): string => readCookie(req, COOKIE);
export const readDraftId = (req: Request): string => readCookie(req, DRAFT_COOKIE);

const cookieOptions = (secure: boolean) => ({ httpOnly: true, sameSite: 'lax' as const, secure, path: '/' });

export function setSessionCookie(res: Response, sessionId: string, secure: boolean): void {
  res.cookie(COOKIE, sessionId, { ...cookieOptions(secure), maxAge: SESSION_DAYS * 86_400_000 });
}
export function clearSessionCookie(res: Response, secure: boolean): void {
  res.clearCookie(COOKIE, cookieOptions(secure));
}

export function setDraftCookie(res: Response, draftId: string, secure: boolean): void {
  res.cookie(DRAFT_COOKIE, draftId, { ...cookieOptions(secure), maxAge: 86_400_000 });
}
export function clearDraftCookie(res: Response, secure: boolean): void {
  res.clearCookie(DRAFT_COOKIE, cookieOptions(secure));
}

/** Puts the signed-in user on the request and makes it available to every page. */
export function loadUser(db: DB) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const sessionId = readSessionId(req);
    req.user = sessionId ? sessionUser(db, sessionId) : undefined;
    res.locals.user = req.user;
    next();
  };
}

export function requireUser(req: Request, res: Response, next: NextFunction): void {
  if (req.user) next();
  else res.redirect(303, '/login');
}

/** The admin pages do not exist for anyone else. */
export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (req.user?.role === 'admin') next();
  else next('router');
}

/** The page a form was sent from, if it was one of ours. */
export function backTo(req: Request, fallback = '/'): string {
  const from = URL.parse(req.get('referer') ?? '');
  return from && from.host === req.headers.host ? from.pathname + from.search : fallback;
}

/** Refuses forms that another website sends in the visitor's name. */
export function sameOrigin(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const { origin, host } = req.headers;
  if (origin && URL.parse(origin)?.host !== host) {
    res.status(403).render('message', { title: 'Not allowed', text: 'This request came from another website.' });
    return;
  }
  next();
}
