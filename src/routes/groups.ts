// The list of groups that share Indie Shelf, and the form to get on it.
import { Router } from 'express';
import type { Config } from '../config.js';
import type { DB } from '../db.js';
import { addRequest, allGroups, groupAddress, ownRequests, socialLink } from '../groups.js';
import { BadPicture, type PictureStore } from '../pictures.js';
import { rateLimiter } from '../rateLimit.js';
import { requireUser } from '../session.js';
import { line } from '../text.js';
import { readUpload, uploadedFiles } from '../upload.js';

const EMPTY = { name: '', url: '', about: '', post: '' };

export function groupRoutes(db: DB, config: Config, store: PictureStore): Router {
  const router = Router();
  const triesPerUser = rateLimiter(20, 3_600_000);
  const requestsPerUser = rateLimiter(3, 24 * 3_600_000); // only what was really sent counts, not a form with a mistake in it

  router.get('/groups', (_req, res) => res.render('groups', { title: 'Groups', groups: allGroups(db) }));

  router.get('/groups/add', requireUser, (req, res) => {
    res.render('group-form', { title: 'Add your group', form: EMPTY, errors: {}, sent: req.query.sent === '1', requests: ownRequests(db, req.user!.id), appUrl: config.appUrl });
  });

  router.post('/groups/add', requireUser, readUpload('emblem', 1), async (req, res) => {
    const form = { name: line(req.body?.name), url: line(req.body?.url), about: line(req.body?.about), post: line(req.body?.post) };
    const errors: Partial<Record<keyof typeof form | 'emblem', string>> = {};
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
    if (res.locals.uploadError) errors.emblem = res.locals.uploadError;
    if (!Object.keys(errors).length && !triesPerUser(String(req.user!.id))) errors.name = 'Too many tries. Please try again in an hour.';
    let emblem: string | null = null;
    const file = uploadedFiles(req)[0];
    if (file && !Object.keys(errors).length) {
      try {
        emblem = await store.saveEmblem(file.buffer);
      } catch (e) {
        if (!(e instanceof BadPicture)) throw e;
        errors.emblem = e.message;
      }
    }
    if (!Object.keys(errors).length && !requestsPerUser(String(req.user!.id))) {
      errors.name = 'You can send 3 groups a day. Please try again tomorrow.';
      if (emblem) store.remove([emblem]);
    }
    if (Object.keys(errors).length) {
      if (file && !errors.emblem) errors.emblem = 'Please choose the emblem again.'; // a browser never fills in a file for us
      res.status(400).render('group-form', { title: 'Add your group', form, errors, sent: false, requests, appUrl: config.appUrl });
      return;
    }
    addRequest(db, req.user!.id, { name: form.name, url: address!.url, about: form.about, postUrl: post!.href, emblem });
    res.redirect(303, '/groups/add?sent=1');
  });

  return router;
}
