import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import { AWAY_MS, LOST_MS, MOST_PLACES, Show, WAIT_MS } from '../src/live.js';
import { loadConfig } from '../src/config.js';
import { MOST_LIVE, videoPass } from '../src/routes/premieres.js';
import { startSite, type Visitor } from './helpers.js';

const KEY = (n: number): string => String(n).repeat(32);
const MIN = 60_000;

function planned(minutes = 10) {
  const clock = { now: 1_000_000 };
  const show = new Show({ title: 'Tin Harbor', note: '', minutes, startsAt: clock.now + 5 * MIN, places: 6 }, () => clock.now);
  const wait = (ms: number): boolean => { clock.now += ms; return show.tick(); };
  const states = (): string => show.places.map((p) => p.state).join(' ');
  return { clock, show, wait, states };
}

async function evening(t: TestContext) {
  const site = await startSite(t);
  const sign = async (email: string, name: string): Promise<Visitor> => { const who = site.visitor(); await who.signIn(email, name); return who; };
  const [creator, other, admin] = [await sign('c@example.com', 'mudlark'), await sign('o@example.com', 'tom_the_dev'), await sign('boss@example.com', 'the_admin')];
  const idOf = (email: string): number => site.db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(email) as number;
  const add = (email: string, title: string): number => Number(site.db.prepare("INSERT INTO games (user_id, genre_id, slug, title, summary, created_at, updated_at) VALUES (?, 1, ?, ?, 'S', '2026-12-28', '2026-12-28')").run(idOf(email), title.toLowerCase().replace(/ /g, '-'), title).lastInsertRowid);
  const game = add('c@example.com', 'Tin Harbor');
  const say = (path: string, body: object, who?: Visitor) => fetch(site.base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(who ? { cookie: `shelf_session=${who.cookie}` } : {}) }, body: JSON.stringify(body) });
  const host = (what: string, body: object = {}, who = creator) => say(`/premieres/host/do/${what}`, body, who);
  const plan = (more: object = {}) => ({ game, minutes: '5', startsAt: Date.now() + 5 * MIN, endsAt: Date.now() + 37 * MIN, note: 'Hi', ...more });
  const open = async (path: string, who?: Visitor) => {
    const stop = new AbortController();
    t.after(() => stop.abort());
    const line = await fetch(site.base + path, { headers: who ? { cookie: `shelf_session=${who.cookie}` } : {}, signal: stop.signal });
    let seen = '';
    void (async () => { const read = line.body!.getReader(); for (;;) { const { value, done } = await read.read(); if (done) break; seen += new TextDecoder().decode(value); } })().catch(() => {});
    return { status: line.status, close: () => stop.abort(), all: () => seen, until: async (what: string | RegExp) => { for (let i = 0; i < 200 && !seen.match(what); i++) await new Promise((ok) => setTimeout(ok, 10)); assert.match(seen, new RegExp(what)); } };
  };
  const number = (): number => site.db.prepare("SELECT id FROM premieres WHERE phase <> 'cleared' ORDER BY id DESC").pluck().get() as number;
  return { ...site, site, creator, other, admin, guest: site.visitor(), add, game, say, host, plan, open, number };
}

it('lets a member announce a premiere of their own game, and everybody find it', async (t) => {
  const s = await evening(t);
  assert.equal((await s.guest.get('/premieres/host')).location, '/login');
  assert.equal((await s.say('/premieres/host/do/prepare', s.plan())).status, 401);
  assert.match((await s.other.get('/premieres/host')).body, /First put your game on Indie Shelf/);
  assert.equal((await s.host('prepare', s.plan(), s.other)).status, 409); // somebody else's game
  assert.match((await s.guest.get('/')).body, /Play a game live from its creator&#39;s own computer|Play a game live from its creator's own computer/);
  for (const [wrong, why] of [[{ endsAt: Date.now() + 9 * MIN }, /too short/], [{ endsAt: Date.now() + 5 * MIN * (MOST_PLACES + 3) }, /is the most/], [{ endsAt: 'soon' }, /Choose your game/], [{ startsAt: Date.now() - 3600_000 }, /already over/], [{ startsAt: Date.now() + 40 * 86_400_000, endsAt: Date.now() + 40 * 86_400_000 + 30 * MIN }, /too far/]] as const) {
    assert.match(await (await s.host('prepare', s.plan(wrong))).text(), why);
  }
  assert.equal((await s.host('prepare', s.plan())).status, 204);
  assert.match(await (await s.host('prepare', s.plan())).text(), /already have a premiere/);
  assert.equal((await s.host('constructor')).status, 404);
  const page = `/premieres/${s.number()}`;
  for (const path of ['/premieres', '/', page]) assert.match((await s.guest.get(path)).body, /Tin Harbor/);
  assert.match((await s.guest.get('/games/tin-harbor')).body, new RegExp(`${page}"`));
  assert.doesNotMatch((await s.guest.get(page)).body, /end this premiere|your premiere/);
  assert.match((await s.guest.get('/sitemap.xml')).body, /\/premieres</);
  assert.equal((await s.guest.get('/premieres/guide')).status, 200);
  assert.equal((await s.guest.get('/premieres/999')).status, 404);
  assert.equal((await s.guest.get('/xxdd')).status, 404);

  s.db.prepare('UPDATE games SET hidden_at = ? WHERE id = ?').run('2027-01-01', s.game);
  assert.equal((await s.guest.get(page)).status, 404);
  assert.doesNotMatch((await s.guest.get('/premieres')).body, /Tin Harbor/);
  s.db.prepare('UPDATE games SET hidden_at = NULL WHERE id = ?').run(s.game);
  assert.equal((await s.host('clear')).status, 204); // cancelled
  assert.equal((await s.guest.get(page)).status, 404);
});

it('lets guests book and play without an account, and keeps their secrets', async (t) => {
  const s = await evening(t);
  await s.host('prepare', s.plan());
  const page = `/premieres/${s.number()}`;
  const host = await s.open('/premieres/host/events', s.creator);
  const mia = await s.open(`${page}/events?key=${KEY(1)}`);
  await mia.until('hello');
  const act = (what: string, key: string, body: object = {}) => s.say(`${page}/do/${what}`, { key, ...body });
  assert.equal((await act('take', KEY(1), { place: 0, name: '  Mia\u202e ' })).status, 204);
  await host.until('"name":"Mia"');
  assert.ok(!host.all().includes(KEY(1)) && !mia.all().includes(KEY(1)), 'nobody is shown a key');
  for (const n of [2, 3, 4]) assert.equal((await act('take', KEY(n), { place: n, name: `P${n}` })).status, n < 4 ? 204 : 409); // the whole evening from one place
  assert.equal((await act('live', KEY(1))).status, 404); // what only the creator can do
  assert.equal((await s.say(`${page}/end`, {}, s.other)).status, 404);
  await s.host('free', { place: 3 });
  assert.equal((await s.host('live')).status, 204);
  assert.equal((await s.host('clear')).status, 409);
  assert.equal((await act('begin', KEY(1))).status, 204);
  await host.until(/"player":"[0-9a-f-]{36}"/);
  await act('tell', KEY(1), { text: 'The bridge was hard' });
  await host.until('The bridge was hard');
  assert.doesNotMatch(mia.all(), /The bridge/);
  const again = await s.open(`${page}/events?key=${KEY(1)}`); // the same browser opens a second page
  await mia.until('event: moved');
  await again.until('hello');
  await s.host('stop');
  assert.match((await s.guest.get('/games/tin-harbor')).body, /by 1 person/);
  assert.equal((await s.host('clear')).status, 204);
  assert.deepEqual(s.db.prepare('SELECT phase, played, state FROM premieres').all(), [{ phase: 'cleared', played: 1, state: null }]); // no names, no notes
  assert.match((await s.guest.get('/games/tin-harbor')).body, /by 1 person/);
});

it('carries only a few live premieres at once, and lets the admin end one', async (t) => {
  const s = await evening(t);
  const people: Visitor[] = [];
  for (let i = 0; i <= MOST_LIVE; i++) {
    const who = s.site.visitor();
    await who.signIn(`m${i}@example.com`, `member_${i}`);
    people.push(who);
    await s.open('/premieres/host/events', who);
    assert.equal((await s.host('prepare', s.plan({ game: s.add(`m${i}@example.com`, `Game ${i}`) }), who)).status, 204);
    assert.equal((await s.host('live', {}, who)).status, i < MOST_LIVE ? 204 : 409);
  }
  const list = (await s.guest.get('/premieres')).body;
  assert.equal(list.match(/Live now/g)!.length, MOST_LIVE);
  const first = `/premieres/${s.db.prepare('SELECT min(id) FROM premieres').pluck().get()}`;
  assert.match((await s.admin.get(first)).body, /end this premiere/);
  assert.equal((await s.admin.post(`${first}/end`)).location, '/premieres');
  assert.equal((await s.host('live', {}, people[MOST_LIVE])).status, 204);
});

it('goes on after a restart of the site', async () => {
  const { show, clock } = planned(5);
  show.take(0, 'Mia', KEY(1));
  show.take(1, 'Tom', KEY(2));
  show.goLive();
  show.begin(KEY(1));
  clock.now += MIN;
  show.tell(KEY(1), 'Nice');
  const again = Show.load(show.save(), () => clock.now);
  assert.equal(again.picture, false);
  clock.now += 9 * MIN; // the site was away, and the creator takes a while
  assert.equal(again.tick(), false);
  again.back(KEY(1));
  again.goLive();
  assert.equal(again.playerKey, KEY(1));
  clock.now += 4 * MIN - 1;
  assert.equal(again.tick(), false);
  clock.now += 1;
  assert.equal(again.tick(), true);
  assert.equal(again.places.map((p) => p.state).slice(0, 2).join(), 'played,called');
  assert.equal(again.notes[0]!.text, 'Nice');
});

it('does not begin hours too early', () => {
  const clock = { now: 0 };
  const show = new Show({ title: 'Tin Harbor', note: '', minutes: 5, startsAt: 3 * 60 * MIN, places: 2 }, () => clock.now);
  assert.match(show.goLive()!, /one hour/);
  clock.now = 2 * 60 * MIN;
  assert.equal(show.goLive(), null);
});

it('gives each place to one person, and one place to each person', () => {
  const { show } = planned();
  assert.equal(show.take(1, 'Mia', KEY(1)), null);
  assert.match(show.take(1, 'Tom', KEY(2))!, /faster/);
  assert.match(show.take(2, 'Mia', KEY(1))!, /already/);
  assert.match(show.take(2, '', KEY(2))!, /name/);
  assert.ok(show.take(9, 'Tom', KEY(2)));
  show.leave(KEY(1));
  assert.equal(show.take(1, 'Tom', KEY(2)), null);
});

it('calls the players one after another and ends a turn on time', () => {
  const { show, wait, states } = planned(5);
  show.take(0, 'Mia', KEY(1));
  show.take(2, 'Tom', KEY(2));
  assert.equal(show.begin(KEY(1)), false); // not live yet
  show.goLive();
  assert.equal(show.begin(KEY(2)), false); // not his turn
  assert.equal(show.playerKey, null);
  assert.equal(show.begin(KEY(1)), true);
  assert.equal(show.playerKey, KEY(1));
  assert.equal(wait(5 * MIN - 1), false);
  assert.equal(wait(1), true);
  assert.equal(states(), 'played free called free free free');
  assert.equal(show.playerKey, null);
  wait(5 * MIN + WAIT_MS - 1); // Tom is called early, but keeps his place until 2 minutes after his own time
  assert.equal(states(), 'played free called free free free');
  wait(1);
  assert.equal(states(), 'played free missed free free free');
  show.take(4, 'Kenji', KEY(3)); // nobody was waiting, so it is his turn at once
  assert.equal(show.begin(KEY(3)), true);
  show.leave(KEY(3));
  assert.equal(states(), 'played free missed free played free');
});

it('stops the clock while the picture is gone', () => {
  const { show, wait } = planned(5);
  show.take(0, 'Mia', KEY(1));
  show.goLive();
  show.begin(KEY(1));
  wait(MIN);
  show.picture = false;
  for (let i = 0; i < 9; i++) assert.equal(wait(MIN), false);
  show.goLive();
  assert.equal(wait(4 * MIN - 1), false);
  assert.equal(wait(1), true);
  show.stop();
  assert.equal(show.phase, 'over');
  assert.ok(show.take(3, 'Tom', KEY(2)));
});

it('waits for a player whose connection broke, and moves on when they do not come back', () => {
  const { show, wait, states } = planned(5);
  show.take(0, 'Mia', KEY(1));
  show.take(1, 'Tom', KEY(2));
  show.goLive();
  show.begin(KEY(1));
  show.gone(KEY(2)); // somebody else's page
  assert.equal(show.view('').away, null);
  show.gone(KEY(1));
  assert.equal(wait(AWAY_MS - 1), false);
  show.back(KEY(1));
  assert.equal(wait(AWAY_MS), false);
  assert.equal(show.playerKey, KEY(1));
  assert.equal(show.turn, 0);
  show.gone(KEY(1));
  assert.equal(wait(AWAY_MS), true);
  assert.equal(states(), 'left called free free free free');
  assert.equal(show.turn, 1); // the game starts again for the next one
  assert.equal(show.view('').away, null);
});

it('takes notes from players only, also after the premiere, and shows them to nobody else', () => {
  const { show } = planned(5);
  show.take(0, 'Mia', KEY(1));
  show.take(1, 'Tom', KEY(2));
  assert.match(show.tell(KEY(1), 'Hello')!, /Only players/);
  show.goLive();
  show.begin(KEY(1));
  assert.equal(show.tell(KEY(1), 'I love the bird'), null);
  assert.ok(show.tell(KEY(1), ''));
  show.stop();
  assert.equal(show.tell(KEY(1), 'The bridge was hard'), null);
  assert.match(show.tell(KEY(2), 'Me too')!, /Only players/);
  assert.deepEqual(show.notes.map((n) => [n.name, n.text]), [['Mia', 'I love the bird'], ['Mia', 'The bridge was hard']]);
  assert.doesNotMatch(JSON.stringify(show.view(KEY(2))), /bridge/);
  for (let i = 0; i < 20; i++) show.tell(KEY(1), 'again');
  assert.equal(show.notes.length, 10);
});

it('gives a pass for the video server on which only the creator can send a picture', () => {
  const secret = 's'.repeat(32);
  const { video } = loadConfig({ LIVEKIT_URL: 'wss://live.example.com', LIVEKIT_KEY: 'premiere', LIVEKIT_SECRET: secret });
  const read = (pass: string) => JSON.parse(Buffer.from(pass.split('.')[1]!, 'base64url').toString());
  assert.equal(video!.url, 'wss://live.example.com');
  assert.deepEqual([true, false].map((host) => read(videoPass(video!, 'creator-1', 'x', host)).video.canPublish), [true, false]);
  assert.equal(read(videoPass(video!, 'creator-1', 'x', false)).iss, 'premiere');
  assert.throws(() => loadConfig({ LIVEKIT_URL: 'wss://live.example.com', LIVEKIT_KEY: 'premiere', LIVEKIT_SECRET: 'short' }));
  assert.throws(() => loadConfig({ LIVEKIT_URL: 'https://live.example.com', LIVEKIT_KEY: 'premiere', LIVEKIT_SECRET: secret }));
});

it('ends by itself when the creator just closes the page, or when nobody is left to play', () => {
  const closed = planned(5);
  closed.show.take(0, 'Mia', KEY(1));
  closed.show.goLive();
  closed.show.begin(KEY(1));
  closed.show.picture = false;
  closed.show.picture = false; // said twice, counted from the first time
  assert.equal(closed.wait(LOST_MS - 1), false);
  assert.equal(closed.wait(1), true);
  assert.equal(closed.show.phase, 'over');
  assert.equal(closed.show.played, 1);

  const empty = planned(5); // six times, and nobody came
  empty.show.goLive();
  assert.equal(empty.wait(30 * MIN + LOST_MS - 1), false);
  assert.equal(empty.wait(1), true);
  assert.equal(empty.show.phase, 'over');
});

it('does not say "Live now" while the creator is away', async (t) => {
  const s = await evening(t);
  await s.host('prepare', s.plan());
  const line = await s.open('/premieres/host/events', s.creator);
  await s.host('live');
  for (const path of ['/', '/premieres']) assert.match((await s.guest.get(path)).body, /Live now/);
  line.close();
  await new Promise((ok) => setTimeout(ok, 80));
  for (const path of ['/', '/premieres', '/games/tin-harbor']) assert.doesNotMatch((await s.guest.get(path)).body, /Live now/);
  assert.match((await s.guest.get('/premieres')).body, /Paused/);
});

it("lets only the creator's page talk to Premiere Helper on the same computer", async (t) => {
  const s = await evening(t);
  const page = async (path: string) => { const res = await fetch(s.site.base + path, { headers: { cookie: `shelf_session=${s.creator.cookie}` } }); return { policy: res.headers.get('content-security-policy') ?? '', body: await res.text() }; };
  const host = await page('/premieres/host');
  assert.match(host.policy, /connect-src 'self' ws:\/\/127\.0\.0\.1:47811/);
  assert.match(host.body, /Windows games need a small program|Microsoft Store/);
  assert.match(host.body, /Windows game \(\.exe\)/);
  for (const path of ['/', '/premieres', '/premieres/guide']) assert.doesNotMatch((await page(path)).policy, /127\.0\.0\.1:47811/);
  assert.equal((await s.guest.get('/assets/PremiereHelper.exe')).status, 200);
});
