// The live premiere, still a trial: only the admin can open it, and no page links to it.
// Everyone else gets the usual "Page not found", so nothing shows that it exists.
import express, { Router, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import type { Config } from '../config.js';
import { MINUTES, Show } from '../live.js';

export const LIVE_PATH = '/xxdd';
const MAX_PEOPLE = 21; // 20 who watch and one who plays

interface Person { id: string; key: string; host: boolean; res: Response }

export function liveRoutes(config: Config): Router {
  const router = Router();
  let show: Show | null = null;
  let people: Person[] = [];

  router.use((req, _res, next) => (req.user?.role === 'admin' ? next() : next('router')));

  // ---- the game itself, served from a folder on this computer. It may only be shown inside the creator's page.
  if (config.liveGameDir) {
    router.use('/game', (_req, res, next) => { res.set('Content-Security-Policy', "frame-ancestors 'self'"); next(); }, express.static(config.liveGameDir));
  }

  router.get('/', (_req, res) => { res.render('live', { title: 'Premiere', extraStyle: 'live.css' }); });
  router.get('/host', (_req, res) => { res.render('live-host', { title: 'Your premiere', extraStyle: 'live.css', minutes: MINUTES, hasGame: Boolean(config.liveGameDir) }); });

  // ---- one open line per page: the server tells every page what changed
  const send = (to: Person, event: string, data: unknown): void => { to.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  const host = (): Person | undefined => people.find((p) => p.host);
  const tellAll = (): void => {
    const watching = people.filter((p) => !p.host).length;
    const player = people.find((p) => !p.host && p.key === show?.playerKey)?.id ?? null;
    for (const to of people) send(to, 'show', show && { ...show.view(to.key), watching, ...(to.host ? { player } : {}) });
  };

  const clean = (value: unknown, most: number): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, most) : '');
  const keyOf = (value: unknown): string => (typeof value === 'string' && /^[0-9a-f]{32}$/.test(value) ? value : '');

  router.get('/events', (req, res) => {
    const key = keyOf(req.query.key);
    const isHost = req.query.host === '1';
    if (!key) return void res.sendStatus(400);
    if (!isHost && people.filter((p) => !p.host).length >= MAX_PEOPLE) return void res.sendStatus(503);
    // The same page opened again, or a second creator's page: the newest one counts.
    for (const old of people.filter((p) => (isHost ? p.host : p.key === key && !p.host))) old.res.end();
    const me: Person = { id: randomUUID(), key, host: isHost, res };
    res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    people = people.filter((p) => (isHost ? !p.host : p.key !== key || p.host));
    people.push(me);
    send(me, 'hello', { id: me.id });
    const alive = setInterval(() => res.write(':\n\n'), 20_000);
    if (isHost) for (const p of people.filter((x) => !x.host)) send(me, 'came', { id: p.id });
    else { const h = host(); if (h) send(h, 'came', { id: me.id }); }
    tellAll();
    req.on('close', () => {
      clearInterval(alive);
      if (!people.includes(me)) return; // a newer page took over
      people = people.filter((p) => p !== me);
      if (isHost && show) show.picture = false;
      const h = host();
      if (h && !isHost) send(h, 'went', { id: me.id });
      tellAll();
    });
  });

  router.use(express.json({ limit: '64kb' }));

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
        if (!title || !minutes || !Number.isFinite(startsAt)) { error = 'Fill in the name, the time and the minutes.'; return; }
        show = new Show({ title, note: clean(req.body.note, 300), minutes, startsAt });
      },
      live: () => show?.goLive(),
      paused: () => { if (show) show.picture = false; },
      next: () => show?.next(),
      stop: () => show?.stop(),
    };
    const forAll: Record<string, () => void> = {
      take: () => { error = show ? show.take(Number(req.body.place), clean(req.body.name, 24), key) : 'There is no premiere.'; },
      leave: () => show?.leave(key),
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
