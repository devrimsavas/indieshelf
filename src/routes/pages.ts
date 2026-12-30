// "Why this site", the guide to rights, privacy and feedback.
import { Router } from 'express';
import type { DB } from '../db.js';
import { choice, FEEDBACK_KINDS } from '../labels.js';
import { rateLimiter } from '../rateLimit.js';
import { block, line } from '../text.js';

export function pageRoutes(db: DB): Router {
  const router = Router();
  const messagesPerIp = rateLimiter(10, 3_600_000);

  router.get('/why', (_req, res) => res.render('why', { title: 'Why I made this site' }));

  router.get('/protect-your-game', (_req, res) => res.render('protect', { title: 'How to protect the rights to your game' }));

  router.get('/privacy', (_req, res) => res.render('privacy', { title: 'Privacy' }));

  const page = { title: 'Feedback', sent: false, error: '', kind: 'idea', message: '', email: '' };
  router.get('/feedback', (_req, res) => res.render('feedback', page));
  router.post('/feedback', (req, res) => {
    const kind = choice(FEEDBACK_KINDS, req.body?.kind) ?? 'other';
    const message = block(req.body?.message);
    const email = line(req.body?.email);
    if (line(req.body?.website)) return res.render('feedback', { ...page, sent: true }); // a field people cannot see: only bots fill it in
    const fail = (status: number, error: string) => res.status(status).render('feedback', { ...page, kind, message, email, error });
    if (!message || message.length > 2000) return fail(400, 'Write your message, in 2000 characters at most.');
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(400, 'Enter a valid email address, or leave it empty.');
    if (!messagesPerIp(req.ip ?? '')) return fail(429, 'Too many messages. Please try again later.');
    db.prepare('INSERT INTO feedback (user_id, kind, message, contact_email, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(req.user?.id ?? null, kind, message, email || null, new Date().toISOString());
    return res.render('feedback', { ...page, sent: true });
  });

  return router;
}
