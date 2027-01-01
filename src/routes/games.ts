// Browsing, one game's page, and adding and changing games.
import { randomInt } from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { Config } from '../config.js';
import type { DB } from '../db.js';
import { EMPTY_FORM, PLAN_YEARS, readGameForm, type Errors, type GameForm } from '../gameForm.js';
import {
  addPicture, createDraft, createGame, deleteGame, engines, findCreator, findGame, gamesInDevelopment, genres, ownGames, randomGames, frontPageGames, removePicture,
  savedCreators, savedGames, searchGames, setAway, toForm, toggleSavedCreator, toggleSavedGame, updateGame, type Filters, type GamePage,
} from '../games.js';
import { allGroups, frontGroups } from '../groups.js';
import { choice, PLATFORMS, PRICES, SESSIONS, SORTS, STATUSES, STORES } from '../labels.js';
import { BadPicture, MAX_PICTURE_MB, MAX_PICTURES, type Picture, type PictureStore } from '../pictures.js';
import { rateLimiter } from '../rateLimit.js';
import { backTo, requireUser, setDraftCookie } from '../session.js';
import { knownTags, removeTag, tagKey, tagName } from '../tags.js';
import { isTesting, TESTING_DAYS } from '../testing.js';
import { block, line } from '../text.js';
import { readUpload, uploadedFiles as files } from '../upload.js';
import { VISIT_KINDS, visitCounter, visitsOf } from '../visits.js';
import { openPremieres, playedLive } from './premieres.js';

const HOUR = 3_600_000;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function gameRoutes(db: DB, config: Config, store: PictureStore): Router {
  const router = Router();
  const addsPerIp = rateLimiter(20, HOUR);
  const messagesPerIp = rateLimiter(10, HOUR);
  const viewer = (req: Request): number => req.user?.id ?? 0;
  const countVisit = visitCounter(db);
  // A new random order every time a list is opened. An address with ?mix= gives the same one again: page 2 has to go on
  // where page 1 stopped, and going back from a game must not lose the visitor's place (see public/view.js).
  const mixOf = (req: Request): string => (typeof req.query.mix === 'string' && /^[a-z0-9]{1,16}$/.test(req.query.mix) ? req.query.mix : randomInt(2 ** 40).toString(36));

  const readPictures = readUpload('pictures', MAX_PICTURES);
  async function savePictures(req: Request): Promise<Picture[]> {
    const saved: Picture[] = [];
    try {
      for (const file of files(req)) saved.push(await store.save(file.buffer));
      return saved;
    } catch (e) {
      store.remove(saved.map((p) => p.file));
      throw e;
    }
  }

  router.get('/', (req, res) => {
    const mix = mixOf(req);
    res.render('home', {
      title: 'Indie Shelf', genres: genres(db), ...frontPageGames(db, viewer(req), mix), mix, ...frontGroups(db), q: '', genre: '',
      description: 'In social feeds a new game is gone in a day or two. Here the people who made it add it, and you can still find it later.', pageUrl: `${config.appUrl}/`, shareImage: `${config.appUrl}/assets/share.jpg`,
    });
  });

  // Never cached: going back and forth, or pressing the button, always gives a new set.
  router.get('/random', (req, res) => {
    res.set('Cache-Control', 'no-store').render('random', { title: 'Picked at random', games: randomGames(db, viewer(req)), genres: genres(db), q: '', genre: '' });
  });

  router.get('/in-development', (req, res) => {
    const games = gamesInDevelopment(db, viewer(req), 60);
    res.render('in-development', { title: 'In development', games, more: games.length === 60 });
  });

  router.get('/games', (req, res) => {
    const get = (name: string): string => line(req.query[name]).slice(0, 100);
    const since = get('since');
    const filters: Filters = {
      q: get('q'), genre: get('genre'), platform: choice(PLATFORMS, req.query.platform) ?? '', price: choice(PRICES, req.query.price) ?? '', session: choice(SESSIONS, req.query.session) ?? '',
      store: choice(STORES, req.query.store) ?? '', status: choice(STATUSES, req.query.status) ?? '', engine: get('engine'),
      creator: get('creator'), group: get('group'), tag: tagKey(get('tag')), since: /^\d{4}-\d\d-\d\d$/.test(since) ? since : '',
    };
    const sort = choice(SORTS, req.query.sort) ?? 'random';
    const mix = mixOf(req);
    const result = searchGames(db, viewer(req), filters, sort, Number(req.query.page) || 1, mix);
    /** The address of this list with some filters changed. */
    const address = (change: Record<string, string | number>): string => {
      const all = Object.entries({ ...filters, sort: sort === 'random' ? '' : sort, ...change }).filter(([, v]) => v !== '' && v !== undefined).map(([k, v]) => [k, String(v)]);
      return all.length ? `/games?${new URLSearchParams(all)}` : '/games';
    };
    res.render('browse', {
      title: 'All games', ...result, filters, sort, address, mix: sort === 'random' ? mix : '', genres: genres(db), engines: engines(db), q: filters.q, genre: filters.genre,
      creator: filters.creator ? findCreator(db, filters.creator, viewer(req)) : undefined,
      group: filters.group ? allGroups(db).find((g) => g.slug === filters.group) : undefined,
      tag: filters.tag ? tagName(db, filters.tag) ?? filters.tag : '',
      filtered: Object.values(filters).some(Boolean),
    });
  });

  router.get('/shelf', requireUser, (req, res) => {
    const id = viewer(req);
    res.render('shelf', { title: 'My shelf', own: ownGames(db, id), saved: savedGames(db, id), creators: savedCreators(db, id) });
  });

  // ---- one game
  function game(req: Request, _res: Response, next: NextFunction): void {
    const found = findGame(db, String(req.params.slug), req.user);
    if (!found) return next('router');
    req.game = found;
    return next();
  }
  function ownGame(req: Request, res: Response, next: NextFunction): void {
    if (!req.user) return res.redirect(303, '/login');
    return req.game!.isOwner ? next() : next('router');
  }

  const showGame = (req: Request, res: Response, status = 200, extra: Record<string, unknown> = {}): void => {
    const g = req.game!;
    // The page looks to the owner as it does to everyone else. Waiting pictures are on "Change this game".
    const pictures = g.isPublic || g.isOwner || req.user?.role === 'admin' ? g.pictures.filter((p) => p.status === 'approved') : [];
    res.status(status).render('game', {
      premiere: openPremieres(db).find((p) => p.slug === g.slug) ?? null, playedLive: playedLive(db, g.id),
      title: g.title, g, pictures, testing: isTesting(g.testers_wanted_at), waiting: g.pictures.some((p) => p.status === 'pending'), report: '', reportError: '', reportSent: false,
      description: g.summary, pageUrl: `${config.appUrl}/games/${encodeURIComponent(g.slug)}`,
      shareImage: g.isPublic && pictures[0] ? `${config.appUrl}/pictures/${pictures[0].file}-share.jpg` : '', ...extra,
    });
  };
  router.get('/games/:slug', game, (req, res) => showGame(req, res));

  // Sent by the page itself, so most robots never get here.
  router.post('/games/:slug/count/:what', game, (req, res, next) => {
    const what = VISIT_KINDS.find((k) => k === req.params.what);
    if (!what) return next();
    const g = req.game!;
    if (g.isPublic && !g.isOwner && req.user?.role !== 'admin') countVisit(g.id, what, req.ip ?? '', req.get('user-agent') ?? '');
    return res.status(204).end();
  });
  router.get('/games/:slug/visits', game, ownGame, (req, res) => res.render('visits', { title: `Visits: ${req.game!.title}`, g: req.game!, visits: visitsOf(db, req.game!) }));

  router.post('/games/:slug/tags/:key/remove', game, (req, res, next) => {
    if (req.user?.role !== 'admin') return next();
    removeTag(db, req.game!.id, String(req.params.key));
    return res.redirect(303, `/games/${encodeURIComponent(req.game!.slug)}`);
  });

  router.post('/games/:slug/save', game, requireUser, (req, res) => {
    toggleSavedGame(db, viewer(req), req.game!.id);
    res.redirect(303, backTo(req, `/games/${encodeURIComponent(req.game!.slug)}`));
  });
  router.post('/creators/:slug/save', requireUser, (req, res, next) => {
    const creator = findCreator(db, String(req.params.slug), viewer(req));
    if (!creator) return next();
    toggleSavedCreator(db, viewer(req), creator.id);
    return res.redirect(303, backTo(req, '/shelf'));
  });

  router.post('/games/:slug/report', game, (req, res) => {
    const message = block(req.body?.message);
    const email = line(req.body?.email);
    const sent = { reportSent: true };
    if (line(req.body?.website)) return showGame(req, res, 200, sent); // a field people cannot see: only bots fill it in
    const fail = (status: number, reportError: string) => showGame(req, res, status, { report: message, reportError });
    if (!message || message.length > 2000) return fail(400, 'Tell us what is wrong, in 2000 characters at most.');
    if (email && !EMAIL.test(email)) return fail(400, 'Enter a valid email address, or leave it empty.');
    if (!messagesPerIp(req.ip ?? '')) return fail(429, 'Too many messages. Please try again later.');
    db.prepare('INSERT INTO reports (game_id, user_id, message, contact_email, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(req.game!.id, req.user?.id ?? null, message, email || null, new Date().toISOString());
    return showGame(req, res, 200, sent);
  });

  // ---- adding and changing
  const showForm = (res: Response, status: number, data: { form: GameForm; errors?: Errors; game?: GamePage; notice?: string }): void => {
    res.status(status).render('game-form', {
      title: data.game ? 'Change your game' : 'Add your game', errors: {}, game: null, notice: '', ...data,
      genres: genres(db), knownGroups: allGroups(db), knownTags: knownTags(db), engines: engines(db), maxPictures: MAX_PICTURES, maxMb: MAX_PICTURE_MB, testingDays: TESTING_DAYS, planYears: PLAN_YEARS,
    });
  };

  router.get('/add', (req, res) => showForm(res, 200, { form: { ...EMPTY_FORM, status: choice(STATUSES, req.query.status) ?? '' } }));

  router.post('/add', readPictures, async (req, res) => {
    const { form, errors, game: input } = readGameForm(req.body ?? {}, genres(db).map((g) => g.id));
    if (res.locals.uploadError) errors.pictures = res.locals.uploadError;
    else if (!files(req).length) errors.pictures = 'Choose at least one picture of your game.';
    if (req.body?.own !== 'yes') errors.own = 'Tick this box. Only the people who made a game can add it.';
    if (Object.keys(errors).length) return showForm(res, 400, { form, errors });
    if (!addsPerIp(req.ip ?? '')) return showForm(res, 429, { form, errors: { title: 'Too many games in a short time. Please try again in an hour.' } });
    let pictures: Picture[];
    try {
      pictures = await savePictures(req);
    } catch (e) {
      if (e instanceof BadPicture) return showForm(res, 400, { form, errors: { pictures: e.message } });
      throw e;
    }
    if (!req.user) {
      setDraftCookie(res, createDraft(db, input, pictures), config.appUrl.startsWith('https:'));
      return res.redirect(303, '/login');
    }
    return res.redirect(303, `/games/${encodeURIComponent(createGame(db, req.user.id, input, pictures))}`);
  });

  const editAddress = (req: Request): string => `/games/${encodeURIComponent(req.game!.slug)}/edit`;
  router.get('/games/:slug/edit', game, ownGame, (req, res) => showForm(res, 200, { form: toForm(req.game!), game: req.game!, notice: req.query.saved ? 'Saved.' : '' }));

  router.post('/games/:slug/edit', game, ownGame, (req, res) => {
    const { form, errors, game: input } = readGameForm(req.body ?? {}, genres(db).map((g) => g.id));
    if (Object.keys(errors).length) return showForm(res, 400, { form, errors, game: req.game! });
    updateGame(db, req.game!.id, input);
    return res.redirect(303, `${editAddress(req)}?saved=1`);
  });

  router.post('/games/:slug/pictures', game, ownGame, readPictures, async (req, res) => {
    const g = req.game!;
    const fail = (message: string) => showForm(res, 400, { form: toForm(g), game: g, errors: { pictures: message } });
    const replaces = Number(req.body?.replaces) || undefined;
    if (res.locals.uploadError) return fail(res.locals.uploadError);
    if (!files(req).length) return fail('Choose a picture first.');
    const old = replaces ? g.pictures.find((p) => p.id === replaces) : undefined;
    if (replaces && (!old || files(req).length > 1)) return fail('Choose one picture to replace this one.');
    // A picture that was never shown is simply swapped. An approved one stays until the new one is approved.
    const swap = old && old.status !== 'approved';
    if (!swap && g.pictures.length + files(req).length > MAX_PICTURES + (old ? 1 : 0)) return fail(`A game can have ${MAX_PICTURES} pictures at most.`);
    let pictures: Picture[];
    try {
      pictures = await savePictures(req);
    } catch (e) {
      if (e instanceof BadPicture) return fail(e.message);
      throw e;
    }
    db.transaction(() => {
      pictures.forEach((p) => addPicture(db, g.id, p, old && !swap ? old.id : undefined));
      if (swap) store.remove(removePicture(db, old.id));
    })();
    return res.redirect(303, `${editAddress(req)}?saved=1`);
  });

  router.post('/games/:slug/pictures/:id/remove', game, ownGame, (req, res, next) => {
    const g = req.game!;
    const picture = g.pictures.find((p) => p.id === Number(req.params.id));
    if (!picture) return next();
    if (g.pictures.length === 1) return showForm(res, 400, { form: toForm(g), game: g, errors: { pictures: 'A game needs at least one picture. Add another one first.' } });
    store.remove(removePicture(db, picture.id));
    return res.redirect(303, `${editAddress(req)}?saved=1`);
  });

  router.post('/games/:slug/hide', game, ownGame, (req, res) => { setAway(db, req.game!.id, true); res.redirect(303, backTo(req, '/shelf')); });
  router.post('/games/:slug/show', game, ownGame, (req, res) => { setAway(db, req.game!.id, false); res.redirect(303, backTo(req, '/shelf')); });

  router.post('/games/:slug/delete', game, ownGame, (req, res) => {
    if (req.body?.confirm !== 'yes') return showForm(res, 400, { form: toForm(req.game!), game: req.game! });
    store.remove(deleteGame(db, req.game!.id));
    return res.redirect(303, '/shelf');
  });

  // ---- pictures: approved ones for everyone, waiting ones only for whoever sent them and the admin
  router.get('/pictures/:name', (req, res, next) => {
    const wanted = store.parse(String(req.params.name));
    if (!wanted) return next();
    if (db.prepare('SELECT 1 FROM public_screenshots WHERE file = @file UNION ALL SELECT 1 FROM social_groups WHERE emblem = @file AND listed_at IS NOT NULL').get({ file: wanted.file })) res.set('Cache-Control', 'public, max-age=3600');
    else {
      const owner = db.prepare(`SELECT g.user_id FROM screenshots s JOIN games g ON g.id = s.game_id WHERE s.file = @file
        UNION ALL SELECT user_id FROM group_requests WHERE emblem = @file`).pluck().get({ file: wanted.file });
      if (owner === undefined || (req.user?.role !== 'admin' && owner !== req.user?.id)) return next();
    }
    return res.sendFile(wanted.path, { cacheControl: false, dotfiles: 'allow' }, (e) => { if (e && !res.headersSent) next(); });
  });

  return router;
}

declare global {
  namespace Express {
    interface Request { game?: GamePage }
  }
}
