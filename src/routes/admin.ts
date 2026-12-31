// The admin's desk: pictures to approve, reports, blocking and feedback.
import { Router, type Request, type Response } from 'express';
import type { Config } from '../config.js';
import type { DB } from '../db.js';
import { approveRequest, GROUP_REASONS, reopenRequest } from '../groups.js';
import { REJECT_REASONS } from '../labels.js';
import { newsKey, newsReaders, readers, sendLetter, sentLetters, type Letter } from '../letters.js';
import type { SendMail } from '../mailer.js';
import { letterMail, onTheShelfMail, type ShelvedGame } from '../mails.js';
import { rateLimiter } from '../rateLimit.js';
import { readSessionId, setSessionCookie } from '../session.js';
import { endSession, signInAdmin } from '../users.js';

const TABS = ['pictures', 'reports', 'groups', 'members', 'letters', 'blocked', 'feedback'] as const;
type Tab = (typeof TABS)[number];

// What each action says afterwards, and the action that takes it back.
const DONE: Record<string, { text: (name: string) => string; undo: string }> = {
  'pictures/approve': { text: (n) => `Picture for ${n} approved.`, undo: 'reopen' },
  'pictures/reject': { text: (n) => `Picture for ${n} rejected.`, undo: 'reopen' },
  'games/hide': { text: (n) => `${n} is hidden.`, undo: 'show' },
  'games/show': { text: (n) => `${n} is visible again.`, undo: 'hide' },
  'users/block': { text: (n) => `${n} is blocked and all their games are hidden.`, undo: 'unblock' },
  'users/unblock': { text: (n) => `${n} is no longer blocked.`, undo: 'block' },
  'reports/close': { text: (n) => `Report about ${n} closed.`, undo: 'reopen' },
  'answers/close': { text: (n) => `Reported test answer for ${n} closed.`, undo: 'reopen' },
  'groups/approve': { text: (n) => `${n} is on the list.`, undo: 'reopen' },
  'groups/reject': { text: (n) => `${n} is not on the list.`, undo: 'reopen' },
  'listings/remove': { text: (n) => `${n} is taken off the list.`, undo: 'restore' },
  'listings/restore': { text: (n) => `${n} is back on the list.`, undo: 'remove' },
  'feedback/close': { text: () => 'Feedback marked as done.', undo: 'reopen' },
};
const NAMES: Record<string, string> = {
  pictures: 'SELECT g.title FROM screenshots s JOIN games g ON g.id = s.game_id WHERE s.id = ?',
  games: 'SELECT title FROM games WHERE id = ?',
  users: 'SELECT name FROM users WHERE id = ?',
  reports: 'SELECT g.title FROM reports r JOIN games g ON g.id = r.game_id WHERE r.id = ?',
  answers: 'SELECT g.title FROM test_answers a JOIN games g ON g.id = a.game_id WHERE a.id = ?',
  groups: 'SELECT name FROM group_requests WHERE id = ?',
  listings: 'SELECT name FROM social_groups WHERE id = ?',
  feedback: "SELECT 'feedback' FROM feedback WHERE id = ?",
};

const PENDING = "FROM screenshots s JOIN public_games g ON g.id = s.game_id JOIN users u ON u.id = g.user_id WHERE s.status = 'pending'";
const REPORTS = 'FROM reports r JOIN public_games g ON g.id = r.game_id JOIN users u ON u.id = g.user_id WHERE r.closed_at IS NULL';
// Test answers are private. The admin gets one only when the creator of the game reports it.
const ANSWERS = 'FROM test_answers a JOIN games g ON g.id = a.game_id LEFT JOIN users u ON u.id = a.user_id WHERE a.reported_at IS NOT NULL AND a.closed_at IS NULL';

const REQUESTS = "FROM group_requests r JOIN users u ON u.id = r.user_id WHERE r.status = 'pending' AND u.blocked_at IS NULL";

export function adminTodo(db: DB): Record<Tab, number> {
  const count = (sql: string): number => db.prepare(`SELECT count(*) ${sql}`).pluck().get() as number;
  return {
    pictures: count(PENDING),
    reports: count(REPORTS) + count(ANSWERS),
    groups: count(REQUESTS),
    members: count('FROM users'),
    letters: newsReaders(db),
    blocked: count('FROM users WHERE blocked_at IS NOT NULL') + count('FROM games WHERE hidden_at IS NOT NULL'),
    feedback: count('FROM feedback WHERE closed_at IS NULL'),
  };
}

export function adminRoutes(db: DB, config: Config, sendMail: SendMail, post: () => Promise<void>): Router {
  const router = Router();
  const triesPerIp = rateLimiter(10, 15 * 60_000);

  // ---- the door: everyone else gets the sign-in form, whatever admin address they ask for
  const text = (value: unknown): string => (typeof value === 'string' ? value : '');
  const showDoor = (res: Response, status: number, email = '', error = '') => res.status(status).render('admin-login', { title: 'Admin', email, error, ready: Boolean(config.adminEmail && config.adminPassword) });
  router.post('/login', (req, res) => {
    const email = text(req.body?.email).trim().toLowerCase();
    if (!triesPerIp(req.ip ?? '')) return showDoor(res, 429, email, 'Too many tries. Wait 15 minutes.');
    const sessionId = signInAdmin(db, email, text(req.body?.password), { email: config.adminEmail, password: config.adminPassword });
    if (!sessionId) return showDoor(res, 401, email, 'Wrong email or password.');
    endSession(db, readSessionId(req)); // they may have been here as somebody else
    setSessionCookie(res, sessionId, config.appUrl.startsWith('https:'));
    return res.redirect(303, '/admin');
  });
  router.use((req, res, next) => {
    if (req.user?.role === 'admin') return next();
    return req.method === 'GET' ? showDoor(res, 401) : next('router');
  });

  const showDesk = (req: Request, res: Response, status = 200, draft: { subject?: string; body?: string; to?: number | null; check?: { text: string; to: string; count: number }; error?: string; said?: string } = {}): void => {
    const tab = req.method === 'POST' ? 'letters' : TABS.find((t) => t === req.query.tab) ?? 'pictures';
    const all = (on: Tab, sql: string): unknown[] => (tab === on ? db.prepare(sql).all() : []);
    const [kind = '', id = ''] = String(req.query.of ?? '').split('.');
    const done = Object.hasOwn(DONE, `${kind}/${String(req.query.did)}`) ? DONE[`${kind}/${String(req.query.did)}`] : undefined;
    const name = done && (db.prepare(NAMES[kind]!).pluck().get(Number(id)) as string | undefined);
    res.status(status).render('admin', {
      title: 'Admin', tab, counts: adminTodo(db), reasons: REJECT_REASONS, groupReasons: GROUP_REASONS,
      notice: done && name ? { text: done.text(name), undo: `/admin/${kind}/${Number(id)}/${done.undo}` } : null,
      pictures: all('pictures', `SELECT s.id, s.file, s.width, s.height, s.replaces_id, g.title, g.slug, g.summary, u.id AS user_id, u.name AS creator, u.role ${PENDING} ORDER BY s.created_at, s.id LIMIT 20`),
      reports: all('reports', `SELECT r.id, r.message, r.contact_email, r.created_at, g.id AS game_id, g.title, g.slug, u.id AS user_id, u.name AS creator, u.role ${REPORTS} ORDER BY r.created_at LIMIT 50`),
      answers: all('reports', `SELECT a.id, a.name, a.answers, a.comment, a.created_at, g.title, g.slug, u.id AS user_id, u.name AS sender, u.role ${ANSWERS} ORDER BY a.reported_at LIMIT 50`),
      requests: all('groups', `SELECT r.*, u.name AS sender, u.email AS sender_email, u.role ${REQUESTS} ORDER BY r.created_at LIMIT 50`),
      listings: all('groups', 'SELECT id, name, url, about, emblem FROM social_groups WHERE listed_at IS NOT NULL ORDER BY name_key'),
      draft: { to: Number(req.query.to) || null, said: req.query.sent ? 'It is on its way. How far it got is in the list below.' : '', ...draft },
      everybody: newsReaders(db), readers: tab === 'letters' ? readers(db) : [], letters: tab === 'letters' ? sentLetters(db) : [],
      members: all('members', `SELECT u.id AS user_id, u.name, u.slug, u.email, u.role, u.created_at, u.last_login, u.blocked_at, u.news_off_at, (SELECT count(*) FROM games WHERE user_id = u.id) AS games
        FROM users u ORDER BY u.created_at DESC, u.id DESC LIMIT 500`),
      logins: all('members', 'SELECT r.email, r.asked_at, r.times, r.sent, u.name FROM login_requests r LEFT JOIN users u ON u.email = r.email ORDER BY r.asked_at DESC LIMIT 200'),
      users: all('blocked', 'SELECT id, name, blocked_at FROM users WHERE blocked_at IS NOT NULL ORDER BY blocked_at DESC'),
      games: all('blocked', 'SELECT g.id, g.title, g.slug, g.hidden_at, u.name AS creator FROM games g JOIN users u ON u.id = g.user_id WHERE g.hidden_at IS NOT NULL ORDER BY g.hidden_at DESC'),
      feedback: all('feedback', 'SELECT f.*, u.name FROM feedback f LEFT JOIN users u ON u.id = f.user_id WHERE f.closed_at IS NULL ORDER BY f.created_at DESC LIMIT 100'),
    });
  };
  router.get('/', (req, res) => showDesk(req, res));

  // ---- letters: first look at it, then send it
  const readLetter = (req: Request): Letter & { error: string } => {
    const subject = text(req.body?.subject).replace(/\s+/g, ' ').trim();
    const body = text(req.body?.body).replace(/\r\n?/g, '\n').trim();
    const to = Number(req.body?.to) || null;
    const error = !subject || !body ? 'Write a subject and a message.' : subject.length > 120 ? 'The subject is too long: 120 characters at most.' : body.length > 10_000 ? 'The message is too long: 10,000 characters at most.'
      : to !== null && !readers(db).some((r) => r.id === to) ? 'This member is not here any more.' : to === null && !newsReaders(db) ? 'There is nobody to send it to.' : '';
    return { subject, body, to, error };
  };
  const look = (letter: Letter): { text: string; to: string; count: number } => {
    const one = letter.to === null ? null : readers(db).find((r) => r.id === letter.to)!;
    return { text: letterMail(config, { email: '', name: one?.name ?? 'name' }, letter, one ? null : 'their-own-key').text, to: one?.name ?? 'all members', count: one ? 1 : newsReaders(db) };
  };
  router.post('/letters/check', (req, res) => {
    const letter = readLetter(req);
    showDesk(req, res, letter.error ? 400 : 200, letter.error ? letter : { ...letter, check: look(letter) });
  });
  router.post('/letters/test', async (req, res) => {
    const letter = readLetter(req);
    if (letter.error) return showDesk(req, res, 400, letter);
    let said = `A test is on its way to ${req.user!.email}. Nobody else got it.`;
    try { await sendMail(letterMail(config, req.user!, letter, letter.to === null ? newsKey(db, req.user!.id) : null)); } catch (e) { console.error('[mail]', e); said = 'The test could not be sent. The reason is in the log of the server.'; }
    return showDesk(req, res, 200, { ...letter, check: look(letter), said });
  });
  router.post('/letters/send', (req, res) => {
    const letter = readLetter(req);
    if (letter.error) return showDesk(req, res, 400, letter);
    if (sendLetter(db, letter) === null) return showDesk(req, res, 409, { ...letter, error: 'You sent exactly this a few minutes ago. It was not sent again.' });
    void post();
    return res.redirect(303, '/admin?tab=letters&sent=1');
  });

  const now = (): string => new Date().toISOString();
  const run = (sql: string, ...values: unknown[]): boolean => db.prepare(sql).run(...values).changes > 0;
  const actions: Record<string, { tab: Tab; run: (id: number, req: Request) => boolean }> = {
    'pictures/approve': { tab: 'pictures', run: (id) => run("UPDATE screenshots SET status = 'approved', reject_reason = NULL, reviewed_at = ? WHERE id = ?", now(), id) },
    'pictures/reject': { tab: 'pictures', run: (id, req) => run("UPDATE screenshots SET status = 'rejected', reject_reason = ?, reviewed_at = ? WHERE id = ?", REJECT_REASONS.find((r) => r === req.body?.reason) ?? REJECT_REASONS[0], now(), id) },
    'pictures/reopen': { tab: 'pictures', run: (id) => run("UPDATE screenshots SET status = 'pending', reject_reason = NULL, reviewed_at = NULL WHERE id = ?", id) },
    'games/hide': { tab: 'reports', run: (id) => run('UPDATE games SET hidden_at = ? WHERE id = ?', now(), id) },
    'games/show': { tab: 'blocked', run: (id) => run('UPDATE games SET hidden_at = NULL WHERE id = ?', id) },
    'users/block': { tab: 'blocked', run: (id) => run("UPDATE users SET blocked_at = ? WHERE id = ? AND role <> 'admin'", now(), id) },
    'users/unblock': { tab: 'blocked', run: (id) => run('UPDATE users SET blocked_at = NULL WHERE id = ?', id) },
    'reports/close': { tab: 'reports', run: (id) => run('UPDATE reports SET closed_at = ? WHERE id = ?', now(), id) },
    'reports/reopen': { tab: 'reports', run: (id) => run('UPDATE reports SET closed_at = NULL WHERE id = ?', id) },
    'answers/close': { tab: 'reports', run: (id) => run('UPDATE test_answers SET closed_at = ? WHERE id = ? AND reported_at IS NOT NULL', now(), id) },
    'answers/reopen': { tab: 'reports', run: (id) => run('UPDATE test_answers SET closed_at = NULL WHERE id = ? AND reported_at IS NOT NULL', id) },
    'groups/approve': { tab: 'groups', run: (id) => approveRequest(db, id) },
    'groups/reject': { tab: 'groups', run: (id, req) => run("UPDATE group_requests SET status = 'rejected', reject_reason = ?, reviewed_at = ? WHERE id = ? AND status = 'pending'", GROUP_REASONS.find((r) => r === req.body?.reason) ?? GROUP_REASONS[0], now(), id) },
    'groups/reopen': { tab: 'groups', run: (id) => reopenRequest(db, id) },
    'listings/remove': { tab: 'groups', run: (id) => run('UPDATE social_groups SET listed_at = NULL WHERE id = ?', id) },
    'listings/restore': { tab: 'groups', run: (id) => run('UPDATE social_groups SET listed_at = ? WHERE id = ?', now(), id) },
    'feedback/close': { tab: 'feedback', run: (id) => run('UPDATE feedback SET closed_at = ? WHERE id = ?', now(), id) },
    'feedback/reopen': { tab: 'feedback', run: (id) => run('UPDATE feedback SET closed_at = NULL WHERE id = ?', id) },
  };
  /** Tells the creator that the game is on the shelf, once. If the email fails, the next approved picture tries again. */
  async function tellCreator(pictureId: number): Promise<void> {
    const game = db.prepare(`UPDATE games SET shelf_mail_at = ? WHERE shelf_mail_at IS NULL AND id = (SELECT game_id FROM screenshots WHERE id = ?)
      RETURNING id, user_id, title, slug, release_date, created_at, rights, rights_holder`).get(now(), pictureId) as (Omit<ShelvedGame, 'email' | 'creator'> & { id: number; user_id: number }) | undefined;
    if (!game) return;
    const { email, name } = db.prepare('SELECT email, name FROM users WHERE id = ?').get(game.user_id) as { email: string; name: string };
    try {
      await sendMail(onTheShelfMail(config, { ...game, email, creator: name }));
    } catch (e) {
      console.error('[mail]', e);
      run('UPDATE games SET shelf_mail_at = NULL WHERE id = ?', game.id);
    }
  }

  router.post('/:kind/:id/:action', async (req, res, next) => {
    const { kind, id, action } = req.params;
    const key = `${kind}/${action}`;
    const found = Object.hasOwn(actions, key) ? actions[key] : undefined;
    if (!found || !found.run(Number(id), req)) return next();
    if (key === 'pictures/approve') await tellCreator(Number(id));
    // Stay on the tab the button was on.
    const from = TABS.find((t) => t === req.body?.tab) ?? found.tab;
    return res.redirect(303, `/admin?tab=${from}&did=${action}&of=${kind}.${Number(id)}`);
  });

  return router;
}
