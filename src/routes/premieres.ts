// Premieres: a member shows a game live from their own computer, and anybody can watch and play it from the browser.
// Every creator has a "hall" with at most one premiere in it. The rules are in live.ts, and what happened is in the database.
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { createHmac, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Config } from '../config.js';
import type { DB } from '../db.js';
import { LATE_MS, MINUTES, MOST_PLACES, Show } from '../live.js';
import { rateLimiter } from '../rateLimit.js';
import { requireUser } from '../session.js';

/** All premieres share one server, so only a few can be live at the same moment. */
export const MOST_LIVE = 3;
const MOST_WATCHING = 21; // 20 who watch and one who plays. Whoever has booked a time always gets in.
const BOOKINGS_PER_ADDRESS = 3; // a family may play, but nobody books the whole evening
const LINES_PER_ADDRESS = 12;
const DAYS_AHEAD = 30;
const NOTE_DAYS = 30;

interface Person { id: string; key: string; host: boolean; ip: string; res: Response }
interface Hall { userId: number; id: number | null; show: Show | null; people: Person[]; bookedFrom: Map<string, string> }
export interface Card { id: number; phase: string; starts_at: string; title: string; slug: string; summary: string; creator: string; creator_slug: string; user_id: number; picture: string | null; free: number; times: number; minutes: number; picture_on: boolean }

// The page of Premiere Helper in the Microsoft Store. Empty until Microsoft has approved it: then it is
// https://apps.microsoft.com/detail/9PG3691BMZ5L, and the pages offer it by themselves.
const HELPER_STORE = '';

/** A pass for the video server, valid for one person and one creator's room. Only the creator may send a picture. */
export function videoPass(video: NonNullable<Config['video']>, room: string, identity: string, isHost: boolean, now = Date.now()): string {
  const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({
    iss: video.key, sub: identity, nbf: Math.floor(now / 1000) - 10, exp: Math.floor(now / 1000) + 6 * 3600,
    video: { room, roomJoin: true, canPublish: isHost, canPublishData: true, canSubscribe: true },
  })}`;
  return `${body}.${createHmac('sha256', video.secret).update(body).digest('base64url')}`;
}

/** How many people played a game live, in all premieres that are over. */
export const playedLive = (db: DB, gameId: number): number => db.prepare("SELECT coalesce(sum(played), 0) FROM premieres WHERE game_id = ? AND phase IN ('over', 'cleared')").pluck().get(gameId) as number;

/** Live first, then the announced ones, the next one on top. */
export function openPremieres(db: DB, id?: number): Card[] {
  const rows = db.prepare(`SELECT p.id, p.phase, p.starts_at, p.state, p.user_id, g.title, g.slug, g.summary, u.name AS creator, u.slug AS creator_slug,
      (SELECT file FROM public_screenshots s WHERE s.game_id = g.id ORDER BY s.position, s.id LIMIT 1) AS picture
    FROM premieres p JOIN public_games g ON g.id = p.game_id JOIN users u ON u.id = p.user_id
    WHERE p.phase IN ('before', 'live'${id === undefined ? '' : ", 'over'"}) AND (@id IS NULL OR p.id = @id) ORDER BY p.phase = 'live' DESC, p.starts_at, p.id LIMIT 100`).all({ id: id ?? null }) as (Card & { state: string })[];
  return rows.map(({ state, ...card }) => { const { plan, places, picture } = JSON.parse(state) as Show; return { ...card, picture_on: Boolean(picture), minutes: plan.minutes, times: places.length, free: places.filter((p) => p.state === 'free').length }; });
}

export function premiereRoutes(db: DB, config: Config): Router {
  const outer = Router(), router = Router();
  const halls = new Map<number, Hall>(); // by creator
  const now = (): string => new Date().toISOString();

  // ---- what survives a restart
  for (const row of db.prepare("SELECT id, user_id, state FROM premieres WHERE phase <> 'cleared'").all() as { id: number; user_id: number; state: string }[]) {
    halls.set(row.user_id, { userId: row.user_id, id: row.id, show: Show.load(row.state), people: [], bookedFrom: new Map() });
  }
  // The stored picture is from before the restart: nobody is connected yet.
  for (const hall of halls.values()) if (hall.show) db.prepare('UPDATE premieres SET state = ? WHERE id = ?').run(hall.show.save(), hall.id);
  const hallOf = (userId: number): Hall => {
    let hall = halls.get(userId);
    if (!hall) halls.set(userId, hall = { userId, id: null, show: null, people: [], bookedFrom: new Map() });
    return hall;
  };
  const keep = (hall: Hall): void => {
    if (!hall.show || hall.id === null || !db.open) return; // closed: the site is stopping
    db.prepare("UPDATE premieres SET state = ?, phase = ?, starts_at = ?, played = ?, ended_at = CASE WHEN ? = 'over' THEN coalesce(ended_at, ?) END WHERE id = ?")
      .run(hall.show.save(), hall.show.phase, new Date(hall.show.plan.startsAt).toISOString(), hall.show.played, hall.show.phase, now(), hall.id);
  };
  /** Takes a premiere off the site. Names and notes go, and the number of players stays if anybody played. */
  const clear = (hall: Hall): void => {
    if (hall.id === null) return;
    if (hall.show?.played && hall.show.phase === 'over') db.prepare("UPDATE premieres SET phase = 'cleared', state = NULL WHERE id = ?").run(hall.id);
    else db.prepare('DELETE FROM premieres WHERE id = ?').run(hall.id);
    Object.assign(hall, { id: null, show: null });
    hall.bookedFrom.clear();
  };

  // ---- one open line per page: the site tells every page what changed
  const send = (to: Person, event: string, data: unknown): void => { to.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  const hostOf = (hall: Hall): Person | undefined => hall.people.find((p) => p.host);
  const tell = (hall: Hall): void => {
    const { show, people } = hall;
    const watching = people.filter((p) => !p.host).length;
    const player = people.find((p) => !p.host && p.key === show?.playerKey)?.id ?? null;
    for (const to of people) send(to, 'show', show && { ...show.view(to.host ? '' : to.key), watching, ...(to.host ? { id: hall.id, player, notes: show.notes.map(({ key: _key, ...note }) => note) } : {}) });
  };
  const changed = (hall: Hall): void => { keep(hall); tell(hall); };

  const text = (value: unknown): string => (typeof value === 'string' ? value : '');
  const clean = (value: unknown, most: number): string => text(value).replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, most);
  const keyOf = (value: unknown): string => (/^[0-9a-f]{32}$/.test(text(value)) ? text(value) : '');

  function openLine(req: Request, res: Response, hall: Hall, key: string, isHost: boolean): void {
    const ip = req.ip ?? '';
    if (!isHost) {
      const visitors = hall.people.filter((p) => !p.host && p.key !== key);
      const fromHere = [...halls.values()].flatMap((h) => h.people).filter((p) => p.ip === ip).length;
      if (fromHere >= LINES_PER_ADDRESS || (visitors.length >= MOST_WATCHING && !hall.show?.expects(key))) return void res.sendStatus(503);
    }
    // The same page opened a second time: the newest one counts, and the old one is told, so it does not come back by itself.
    const same = (p: Person): boolean => (isHost ? p.host : !p.host && p.key === key);
    for (const old of hall.people.filter(same)) { send(old, 'moved', {}); old.res.end(); }
    hall.people = hall.people.filter((p) => !same(p));
    const me: Person = { id: randomUUID(), key, host: isHost, ip, res };
    res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    hall.people.push(me);
    send(me, 'hello', { id: me.id });
    if (isHost) for (const p of hall.people.filter((x) => !x.host)) send(me, 'came', { id: p.id });
    else {
      hall.show?.back(key);
      const host = hostOf(hall);
      if (host) send(host, 'came', { id: me.id });
    }
    tell(hall);
    const alive = setInterval(() => res.write(':\n\n'), 20_000);
    req.on('close', () => {
      clearInterval(alive);
      if (!hall.people.includes(me)) return; // a newer page took over
      hall.people = hall.people.filter((p) => p !== me);
      if (isHost) { if (hall.show) { hall.show.picture = false; keep(hall); } } else {
        hall.show?.gone(key);
        const host = hostOf(hall);
        if (host) send(host, 'went', { id: me.id });
      }
      tell(hall);
    });
  }
  const givePass = (hall: Hall, me: Person | undefined, res: Response): void => {
    if (!me || !config.video) return void res.sendStatus(404);
    res.json({ url: config.video.url, pass: videoPass(config.video, `creator-${hall.userId}`, me.host ? 'host' : me.id, me.host) });
  };
  const passOn = (from: Person | undefined, to: Person | undefined, data: unknown, res: Response): void => {
    if (!from || !to) return void res.sendStatus(404);
    send(to, 'signal', { from: from.id, data });
    res.sendStatus(204);
  };
  const json = express.json({ limit: '64kb' });

  // Only these pages talk to the video server, so only they may.
  router.use((_req, res, next) => {
    if (config.video) res.set('Content-Security-Policy', String(res.getHeader('Content-Security-Policy')).replace("connect-src 'self'", `connect-src 'self' ${config.video.url} ${config.video.url.replace(/^ws/, 'http')}`));
    Object.assign(res.locals, { extraStyle: 'live.css', videoServer: Boolean(config.video) });
    next();
  });
  const file = (path: string) => (_req: Request, res: Response): void => { res.sendFile(fileURLToPath(new URL(`../../${path}`, import.meta.url))); };
  if (config.video) router.get('/livekit-client.js', file('node_modules/livekit-client/dist/livekit-client.umd.js'));
  // The game stays on its creator's computer. This helper only hands the browser what the browser itself has stored.
  router.get('/game/worker.js', file('public/live-game-worker.js'));

  router.get('/', (_req, res) => { res.render('premieres', { title: 'Premieres', list: openPremieres(db), store: HELPER_STORE }); });
  router.get('/guide', (_req, res) => { res.render('live-guide', { title: 'Game upload guide', store: HELPER_STORE }); });

  // ---- the creator's side
  const myGames = (userId: number) => db.prepare('SELECT id, title FROM public_games WHERE user_id = ? ORDER BY title').all(userId) as { id: number; title: string }[];
  router.get('/host', requireUser, (req, res) => {
    // Premiere Helper, on the creator's own computer: see public/live-windows.js.
    res.set('Content-Security-Policy', String(res.getHeader('Content-Security-Policy')).replace("connect-src 'self'", "connect-src 'self' ws://127.0.0.1:47811"));
    res.render('live-host', { title: 'Your premiere', store: HELPER_STORE, minutes: MINUTES, most: MOST_PLACES, games: myGames(req.user!.id), chosen: Number(req.query.game) || null, siteUrl: config.appUrl });
  });
  const member = (req: Request, res: Response, next: NextFunction): void => { if (req.user) next(); else res.sendStatus(401); };
  router.get('/host/events', member, (req, res) => openLine(req, res, hallOf(req.user!.id), '', true));
  router.post('/host/pass', member, (req, res) => { const hall = hallOf(req.user!.id); givePass(hall, hostOf(hall), res); });
  router.post('/host/signal', member, json, (req, res) => { const hall = hallOf(req.user!.id); passOn(hostOf(hall), hall.people.find((p) => !p.host && p.id === req.body?.to), req.body?.data, res); });
  router.post('/host/do/:what', member, json, (req, res) => {
    const hall = hallOf(req.user!.id);
    const { show } = hall;
    let error: string | null = null;
    const actions: Record<string, () => void> = {
      prepare: () => {
        if (show && show.phase !== 'over') { error = 'You already have a premiere. End it or cancel it first.'; return; }
        const game = myGames(req.user!.id).find((g) => g.id === Number(req.body?.game));
        const minutes = MINUTES.find((m) => m === Number(req.body?.minutes));
        const startsAt = Number(req.body?.startsAt);
        const places = minutes ? Math.floor((Number(req.body?.endsAt) - startsAt) / (minutes * 60_000)) : 0;
        if (!game || !minutes || !Number.isFinite(places)) { error = 'Choose your game, the day and the times.'; return; }
        if (places < 1) { error = 'That is too short for one player. Choose a later end or fewer minutes.'; return; }
        if (places > MOST_PLACES) { error = `That is room for ${places} players, and ${MOST_PLACES} is the most. Choose an earlier end or more minutes.`; return; }
        if (startsAt < Date.now() - 30 * 60_000) { error = 'That time is already over. Choose a later one.'; return; }
        if (startsAt > Date.now() + DAYS_AHEAD * 86_400_000) { error = `That is too far away. Announce it at most ${DAYS_AHEAD} days ahead.`; return; }
        clear(hall);
        hall.show = new Show({ title: game.title, note: clean(req.body?.note, 300), minutes, startsAt, places });
        hall.id = Number(db.prepare('INSERT INTO premieres (user_id, game_id, starts_at, phase, state, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(req.user!.id, game.id, new Date(startsAt).toISOString(), 'before', hall.show.save(), now()).lastInsertRowid);
      },
      live: () => {
        if (!show) { error = 'Announce your premiere first.'; return; }
        const others = [...halls.values()].filter((h) => h !== hall && h.show?.phase === 'live' && h.show.picture).length;
        if (others >= MOST_LIVE) { error = `${MOST_LIVE} premieres are live right now, and our small server cannot carry more. Try again in a little while.`; return; }
        error = show.goLive();
      },
      paused: () => { if (show) show.picture = false; },
      next: () => show?.next(),
      free: () => show?.free(Number(req.body?.place)),
      stop: () => { if (show?.phase === 'live') show.stop(); },
      // Takes an announced premiere back, or clears away one that is over.
      clear: () => { if (show?.phase === 'live') error = 'End the premiere first.'; else clear(hall); },
    };
    const what = String(req.params.what);
    if (!Object.hasOwn(actions, what)) return void res.sendStatus(404);
    actions[what]!();
    if (error) return void res.status(409).json({ error });
    changed(hall);
    res.sendStatus(204);
  });

  // ---- the visitor's side. No account needed.
  const hallHere = (req: Request): Hall | undefined => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || !openPremieres(db, id).length) return undefined; // also gone when the game is hidden or its creator blocked
    return [...halls.values()].find((h) => h.id === id);
  };
  const triesPerAddress = rateLimiter(60, 60_000);
  router.get('/:id', (req, res, next) => {
    const hall = hallHere(req);
    const card = hall && openPremieres(db, hall.id!)[0];
    if (!card) {
      if (/^\d+$/.test(req.params.id)) return void res.status(404).render('message', { title: 'This premiere is gone', text: 'It was cancelled, or it is over.', action: { href: '/premieres', label: 'See all premieres' } });
      return next();
    }
    res.render('live', {
      title: `${card.title}, live`, card, isHost: req.user?.id === card.user_id,
      description: `Play ${card.title} by ${card.creator} live from its creator's own computer. Book a time and play in the browser.`, pageUrl: `${config.appUrl}/premieres/${card.id}`,
      shareImage: card.picture ? `${config.appUrl}/pictures/${card.picture}.webp` : `${config.appUrl}/assets/share.jpg`,
    });
  });
  router.get('/:id/events', (req, res) => {
    const hall = hallHere(req), key = keyOf(req.query.key);
    if (!hall || !key) return void res.sendStatus(404);
    openLine(req, res, hall, key, false);
  });
  const visitor = (req: Request, hall: Hall | undefined): Person | undefined => hall?.people.find((p) => !p.host && p.key === keyOf(req.body?.key));
  router.post('/:id/pass', json, (req, res) => { const hall = hallHere(req); givePass(hall!, visitor(req, hall), res); });
  router.post('/:id/signal', json, (req, res) => { const hall = hallHere(req); passOn(visitor(req, hall), hall && hostOf(hall), req.body?.data, res); });
  router.post('/:id/do/:what', json, (req, res) => {
    const hall = hallHere(req), key = keyOf(req.body?.key), ip = req.ip ?? '';
    const show = hall?.show;
    if (!hall || !show || !key) return void res.sendStatus(404);
    if (!triesPerAddress(ip)) return void res.status(429).json({ error: 'That was a lot at once. Wait a minute.' });
    let error: string | null = null;
    const actions: Record<string, () => void> = {
      take: () => {
        const mine = [...hall.bookedFrom].filter(([k, from]) => from === ip && k !== key && show.expects(k)).length;
        error = mine >= BOOKINGS_PER_ADDRESS ? 'Enough times are booked from your network. Leave some for the others.' : show.take(Number(req.body.place), clean(req.body.name, 24), key);
        if (!error) hall.bookedFrom.set(key, ip);
      },
      leave: () => show.leave(key),
      begin: () => { if (!show.begin(key)) error = 'It is not your turn right now.'; },
      tell: () => { error = show.tell(key, text(req.body.text).trim().slice(0, 1000)); },
    };
    const what = String(req.params.what);
    if (!Object.hasOwn(actions, what)) return void res.sendStatus(404);
    actions[what]!();
    if (error) return void res.status(409).json({ error });
    changed(hall);
    res.sendStatus(204);
  });
  // The admin can end any premiere at once.
  router.post('/:id/end', (req, res, next) => {
    const hall = hallHere(req);
    if (req.user?.role !== 'admin' || !hall?.show) return next();
    if (hall.show.phase === 'live') hall.show.stop(); else clear(hall);
    changed(hall);
    res.redirect(303, '/premieres');
  });

  setInterval(() => { for (const hall of halls.values()) if (hall.show?.tick()) changed(hall); }, 1000).unref();
  // Premieres that never began, notes nobody fetched, and creators who are gone.
  setInterval(() => {
    for (const [userId, hall] of halls) {
      const row = hall.id === null ? null : db.prepare('SELECT p.ended_at FROM premieres p JOIN public_games g ON g.id = p.game_id WHERE p.id = ?').get(hall.id) as { ended_at: string | null } | undefined;
      const late = hall.show?.phase === 'before' && Date.now() > hall.show.endsAt + LATE_MS;
      const old = row?.ended_at && Date.now() > Date.parse(row.ended_at) + NOTE_DAYS * 86_400_000;
      if (row === undefined || late || old) { clear(hall); tell(hall); }
      if (!hall.show && !hall.people.length) halls.delete(userId);
    }
  }, 60_000).unref();

  outer.use('/premieres', router);
  // One line for the top of the front page.
  outer.get('/', (_req, res, next) => {
    const [next24] = openPremieres(db).filter((p) => (p.phase === 'live' && p.picture_on) || (p.phase === 'before' && Date.parse(p.starts_at) < Date.now() + 86_400_000));
    res.locals.premiere = next24 ?? null;
    next();
  });
  return outer;
}
