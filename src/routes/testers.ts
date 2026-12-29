// The "Testers wanted" page, testing one game, and the creator's own page with the answers.
import { Router, type Request, type Response } from 'express';
import type { DB } from '../db.js';
import { findGame, gamesWantingTesters, type GamePage } from '../games.js';
import { rateLimiter } from '../rateLimit.js';
import { requireUser } from '../session.js';
import { addTestAnswer, deleteAnswer, isTesting, markAnswersRead, MAX_ANSWER, MAX_COMMENT, renewTesting, reportAnswer, setTesting, TEST_QUESTIONS, testedGames, TESTING_DAYS } from '../testing.js';
import { block, line } from '../text.js';

export function testerRoutes(db: DB): Router {
  const router = Router();
  const answersPerIp = rateLimiter(10, 3_600_000);

  router.get('/testers', (req, res) => {
    res.render('testers', { title: 'Testers wanted', games: gamesWantingTesters(db, req.user?.id ?? 0), questions: TEST_QUESTIONS, days: TESTING_DAYS });
  });

  // ---- testing one game
  const showTest = (req: Request, res: Response, g: GamePage, status = 200, extra: Record<string, unknown> = {}): void => {
    res.status(status).render('test', {
      title: `Test ${g.title}`, g, questions: TEST_QUESTIONS, maxAnswer: MAX_ANSWER, maxComment: MAX_COMMENT,
      given: {}, comment: '', name: req.user?.name ?? '', error: '', sent: false, ...extra,
    });
  };
  const closed = (res: Response, g: GamePage) => res.status(410).render('message', { title: `${g.title} is not looking for testers right now`, text: 'Other games are.', action: { href: '/testers', label: 'See who is looking' } });

  router.get('/games/:slug/test', (req, res, next) => {
    const g = findGame(db, String(req.params.slug), req.user);
    if (!g) return next();
    return isTesting(g.testers_wanted_at) ? showTest(req, res, g) : closed(res, g);
  });

  router.post('/games/:slug/test', (req, res, next) => {
    const g = findGame(db, String(req.params.slug), req.user);
    if (!g) return next();
    if (!isTesting(g.testers_wanted_at)) return closed(res, g);
    if (line(req.body?.website)) return showTest(req, res, g, 200, { sent: true }); // a field people cannot see: only bots fill it in
    const given = Object.fromEntries(TEST_QUESTIONS.map((q) => [q.id, block(req.body?.[q.id])]));
    const comment = block(req.body?.comment);
    const name = line(req.body?.name);
    const fail = (status: number, error: string) => showTest(req, res, g, status, { given, comment, name, error });
    if (g.isOwner) return fail(403, 'This is your own game. Only other people can test it.');
    const answers = TEST_QUESTIONS.filter((q) => (q.choices ? q.choices.includes(given[q.id]!) : given[q.id])).map((q): [string, string] => [q.text, given[q.id]!]);
    if (!answers.length && !comment) return fail(400, 'Answer at least one question.');
    if (answers.some(([, a]) => a.length > MAX_ANSWER)) return fail(400, `Keep each answer under ${MAX_ANSWER} characters. There is more room in the comment.`);
    if (comment.length > MAX_COMMENT) return fail(400, `Keep the comment under ${MAX_COMMENT} characters.`);
    if (name.length > 40) return fail(400, 'Keep the name under 40 characters.');
    if (!answersPerIp(req.ip ?? '')) return fail(429, 'Too many answers in a short time. Please try again in an hour.');
    addTestAnswer(db, g.id, req.user?.id ?? null, { name, answers, comment });
    return showTest(req, res, g, 200, { sent: true });
  });

  // ---- only for the creator
  router.get('/tested', requireUser, (req, res) => {
    const games = testedGames(db, req.user!.id);
    markAnswersRead(db, req.user!.id);
    res.locals.newAnswers = 0; // they are on the screen now
    const notices: Record<string, string> = { deleted: 'Answer deleted.', reported: 'Sent to the admin. You will not see that answer again.', on: `Looking for testers for ${TESTING_DAYS} days from today.`, off: 'No longer looking for testers. The answers stay here.' };
    res.render('tested', { title: 'My tested games', games, notice: notices[String(req.query.did)] ?? '' });
  });

  router.post('/tested/answers/:id/:action', requireUser, (req, res, next) => {
    const id = Number(req.params.id);
    if (req.params.action === 'delete' && deleteAnswer(db, id, req.user!.id)) return res.redirect(303, '/tested?did=deleted');
    if (req.params.action === 'report' && reportAnswer(db, id, req.user!.id)) return res.redirect(303, '/tested?did=reported');
    return next();
  });
  router.post('/tested/games/:slug/:action', requireUser, (req, res, next) => {
    const g = findGame(db, String(req.params.slug), req.user);
    const { action } = req.params;
    if (!g?.isOwner || (action !== 'on' && action !== 'off')) return next();
    if (action === 'on') renewTesting(db, g.id);
    else setTesting(db, g.id, null);
    return res.redirect(303, `/tested?did=${action}`);
  });

  return router;
}
