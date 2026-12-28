// The list of groups that share Indie Shelf, and the form to get on it.
import { Router } from 'express';
import type { Config } from '../config.js';
import type { DB } from '../db.js';
import { addRequest, allGroups, groupAddress, ownRequests, socialLink } from '../groups.js';
import { rateLimiter } from '../rateLimit.js';
import { requireUser } from '../session.js';
import { line } from '../text.js';

const EMPTY = { name: '', url: '', about: '', post: '' };

export function groupRoutes(db: DB, config: Config): Router {
  const router = Router();
  const requestsPerUser = rateLimiter(10, 24 * 3_600_000);

  router.get('/groups', (_req, res) => res.render('groups', { title: 'Groups', groups: allGroups(db) }));

  router.get('/groups/add', requireUser, (req, res) => {
    res.render('group-form', { title: 'Add your group', form: EMPTY, errors: {}, sent: req.query.sent === '1', requests: ownRequests(db, req.user!.id), appUrl: config.appUrl });
  });

  router.post('/groups/add', requireUser, (req, res) => {
    const form = { name: line(req.body?.name), url: line(req.body?.url), about: line(req.body?.about), post: line(req.body?.post) };
    const errors: Partial<Record<keyof typeof form, string>> = {};
    const address = groupAddress(form.url);
    const post = socialLink(form.post);
    const requests = ownRequests(db, req.user!.id);
    if (!form.name || [...form.name].length > 80 || !/[\p{L}\p{N}]/u.test(form.name)) errors.name = 'Write the name of the group, in 80 characters at most.';
    else if (/[,<>]/.test(form.name)) errors.name = 'Leave out commas and < >.';
    if (!address) errors.url = 'Enter the address of a Facebook or Instagram group or page.';
    else if (requests.some((r) => r.status === 'pending' && r.url.toLowerCase() === address.url.toLowerCase())) errors.url = 'You already sent this one. It is waiting for the admin.';
    if (!form.about || form.about.length > 160) errors.about = 'Write one sentence, in 160 characters at most.';
    if (!post) errors.post = 'Enter the address of your post on Facebook or Instagram.';
    else if (address && groupAddress(form.post)?.url.toLowerCase() === address.url.toLowerCase()) errors.post = 'This is the address of the group. Open the post itself and copy its address.';
    if (!Object.keys(errors).length && !requestsPerUser(String(req.user!.id))) errors.name = 'Too many groups in one day. Please try again tomorrow.';
    if (Object.keys(errors).length) {
      res.status(400).render('group-form', { title: 'Add your group', form, errors, sent: false, requests, appUrl: config.appUrl });
      return;
    }
    addRequest(db, req.user!.id, { name: form.name, url: address!.url, about: form.about, postUrl: post!.href });
    res.redirect(303, '/groups/add?sent=1');
  });

  return router;
}
