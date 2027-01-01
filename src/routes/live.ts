// The live premiere, still a trial: only the admin can open it, and no page links to it.
// Everyone else gets the usual "Page not found", so nothing shows that it exists.
import express, { Router, type Response } from 'express';
import { createHmac, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Config } from '../config.js';
import { MINUTES, MOST_PLACES, Show } from '../live.js';

export const LIVE_PATH = '/xxdd';
const MAX_PEOPLE = 21; // 20 who watch and one who plays. Whoever has booked a time always gets in.

interface Person { id: string; key: string; host: boolean; res: Response }

/** A pass for the video server, valid for one person. Only the creator may send a picture. */
export function videoPass(video: NonNullable<Config['video']>, identity: string, isHost: boolean, now = Date.now()): string {
  const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({
    iss: video.key, sub: identity, nbf: Math.floor(now / 1000) - 10, exp: Math.floor(now / 1000) + 6 * 3600,
    video: { room: 'premiere', roomJoin: true, canPublish: isHost, canPublishData: true, canSubscribe: true },
  })}`;
  return `${body}.${createHmac('sha256', video.secret).update(body).digest('base64url')}`;
}

export function liveRoutes(config: Config): Router {
  const router = Router();
  let show: Show | null = null;
  let people: Person[] = [];

  router.use((req, _res, next) => (req.user?.role === 'admin' ? next() : next('router')));

  // Only these pages talk to the video server, so only they may.
  router.use((_req, res, next) => {
    if (config.video) res.set('Content-Security-Policy', String(res.getHeader('Content-Security-Policy')).replace("connect-src 'self'", `connect-src 'self' ${config.video.url} ${config.video.url.replace(/^ws/, 'http')}`));
    res.locals.extraStyle = 'live.css';
    res.locals.videoServer = Boolean(config.video);
    next();
  });
  if (config.video) router.get('/livekit-client.js', (_req, res) => { res.sendFile(fileURLToPath(new URL('../../node_modules/livekit-client/dist/livekit-client.umd.js', import.meta.url))); });

  // ---- the game stays on its creator's computer. This helper only hands the browser what the browser itself has stored.
  router.get('/game/worker.js', (_req, res) => { res.sendFile(fileURLToPath(new URL('../../public/live-game-worker.js', import.meta.url))); });

  router.get('/', (_req, res) => { res.render('live', { title: 'Premiere' }); });
  router.get('/host', (_req, res) => { res.render('live-host', { title: 'Your premiere', minutes: MINUTES, most: MOST_PLACES }); });
  router.get('/guide', (_req, res) => { res.render('live-guide', { title: 'Game upload guide' }); });

  // ---- one open line per page: the server tells every page what changed
  const send = (to: Person, event: string, data: unknown): void => { to.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  const host = (): Person | undefined => people.find((p) => p.host);
  const tellAll = (): void => {
    const watching = people.filter((p) => !p.host).length;
    const player = people.find((p) => !p.host && p.key === show?.playerKey)?.id ?? null;
    for (const to of people) send(to, 'show', show && { ...show.view(to.key), watching, ...(to.host ? { player, notes: show.notes.map(({ key: _key, ...note }) => note) } : {}) });
  };

  const clean = (value: unknown, most: number): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, most) : '');
  const keyOf = (value: unknown): string => (typeof value === 'string' && /^[0-9a-f]{32}$/.test(value) ? value : '');

  router.get('/events', (req, res) => {
    const key = keyOf(req.query.key);
    const isHost = req.query.host === '1';
    if (!key) return void res.sendStatus(400);
    if (!isHost && people.filter((p) => !p.host).length >= MAX_PEOPLE && !show?.expects(key)) return void res.sendStatus(503);
    // The same page opened again, or a second creator's page: the newest one counts.
    for (const old of people.filter((p) => (isHost ? p.host : p.key === key && !p.host))) old.res.end();
    const me: Person = { id: randomUUID(), key, host: isHost, res };
    res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    people = people.filter((p) => (isHost ? !p.host : p.key !== key || p.host));
    people.push(me);
    send(me, 'hello', { id: me.id });
    if (!isHost) show?.back(key);
    const alive = setInterval(() => res.write(':\n\n'), 20_000);
    if (isHost) for (const p of people.filter((x) => !x.host)) send(me, 'came', { id: p.id });
    else { const h = host(); if (h) send(h, 'came', { id: me.id }); }
    tellAll();
    req.on('close', () => {
      clearInterval(alive);
      if (!people.includes(me)) return; // a newer page took over
      people = people.filter((p) => p !== me);
      if (isHost && show) show.picture = false;
      if (!isHost) show?.gone(key);
      const h = host();
      if (h && !isHost) send(h, 'went', { id: me.id });
      tellAll();
    });
  });

  router.use(express.json({ limit: '64kb' }));

  router.post('/pass', (req, res) => {
    const me = people.find((p) => p.id === req.body?.from && p.key === keyOf(req.body?.key));
    if (!me || !config.video) return void res.sendStatus(404);
    res.json({ url: config.video.url, pass: videoPass(config.video, me.host ? 'host' : me.id, me.host) });
  });

  // Passes on what two browsers need to find each other. Only the creator's page and one visitor ever talk to each other.
  router.post('/signal', (req, res) => {
    const me = people.find((p) => p.id === req.body?.from && p.key === keyOf(req.body?.key));
    const to = me?.host ? people.find((p) => !p.host && p.id === req.body?.to) : host();
    if (!me || !to) return void res.sendStatus(404);
    send(to, 'signal', { from: me.id, data: req.body.data });
    res.sendStatus(204);
  });

  router.post('/do/:what', (req, res) => {
    const key = keyOf(req.body?.key);
    const isHost = Boolean(key) && host()?.key === key;
    let error: string | null = null;
    const forHost: Record<string, () => void> = {
      prepare: () => {
        if (show?.phase === 'live') { error = 'Stop the running premiere first.'; return; }
        const title = clean(req.body.title, 80);
        const minutes = MINUTES.find((m) => m === Number(req.body.minutes));
        const startsAt = Number(req.body.startsAt);
        const places = minutes ? Math.floor((Number(req.body.endsAt) - startsAt) / (minutes * 60_000)) : 0;
        if (!title || !minutes || !Number.isFinite(places)) { error = 'Fill in the name, the day and the times.'; return; }
        if (places < 1) { error = 'That is too short for one player. Choose a later end or fewer minutes.'; return; }
        if (places > MOST_PLACES) { error = `That is room for ${places} players, and ${MOST_PLACES} is the most. Choose an earlier end or more minutes.`; return; }
        show = new Show({ title, note: clean(req.body.note, 300), minutes, startsAt, places });
      },
      live: () => show?.goLive(),
      paused: () => { if (show) show.picture = false; },
      next: () => show?.next(),
      stop: () => show?.stop(),
      // Takes an announced premiere back, or clears away one that is over. The notes go with it.
      clear: () => { if (show?.phase === 'live') error = 'End the premiere first.'; else show = null; },
    };
    const forAll: Record<string, () => void> = {
      take: () => { error = show ? show.take(Number(req.body.place), clean(req.body.name, 24), key) : 'There is no premiere.'; },
      leave: () => show?.leave(key),
      tell: () => { error = show ? show.tell(key, typeof req.body.text === 'string' ? req.body.text.trim().slice(0, 1000) : '') : 'There is no premiere.'; },
      begin: () => { if (!show?.begin(key)) error = 'It is not your turn right now.'; },
    };
    const what = req.params.what;
    const run = Object.hasOwn(forAll, what) ? forAll[what] : isHost && Object.hasOwn(forHost, what) ? forHost[what] : undefined;
    if (!run || !key) return void res.sendStatus(404);
    run();
    if (error) return void res.status(409).json({ error });
    tellAll();
    res.sendStatus(204);
  });

  setInterval(() => { if (show?.tick()) tellAll(); }, 1000).unref();
  return router;
}
