import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import Database from 'better-sqlite3';
import { migrate, type DB } from '../src/db.js';
import { createGame, frontPageGames, shuffle } from '../src/games.js';
import { signInMail } from '../src/mails.js';
import { loadConfig } from '../src/config.js';
import { migrations } from '../src/migrations.js';
import { createMailer } from '../src/mailer.js';
import { startSite, type Visitor } from './helpers.js';

const BROWSER = { 'user-agent': 'Mozilla/5.0 Firefox/140.0' };

async function withGames(t: TestContext, env: Record<string, string> = {}) {
  const site = await startSite(t, env);
  const sign = async (email: string, name: string): Promise<[Visitor, number]> => {
    const who = site.visitor();
    await who.signIn(email, name);
    return [who, site.db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(email) as number];
  };
  const [owner, ownerId] = await sign('owner@example.com', 'mudlark');
  const [other, otherId] = await sign('other@example.com', 'somebody');
  const [admin] = await sign('boss@example.com', 'the_admin');
  let files = 0;
  const add = (userId: number, title: string): string => {
    const slug = createGame(site.db, userId, {
      title, summary: 'A game.', about: '', genreId: 1, platforms: [], price: null, status: null, session: null, engine: null, language: null, releaseDate: null, planned: null, rights: 'reserved',
      rightsHolder: null, video: null, links: [{ store: 'itch', url: 'https://x.itch.io/y' }], groups: [], testers: null,
    } as unknown as Parameters<typeof createGame>[2], [{ file: String(++files).padStart(32, 'a'), width: 10, height: 10 }]);
    return `/games/${slug}`;
  };
  site.mails.length = 0;
  return { ...site, site, owner, ownerId, other, otherId, admin, guest: site.visitor(), add };
}

it('counts visits for the creator alone, without counting the creator, the admin, robots or a reload', async (t) => {
  const s = await withGames(t);
  const page = s.add(s.ownerId, 'Tin Harbor');
  const count = (who: Visitor, what: string, headers = BROWSER) => who.post(`${page}/count/${what}`, {}, headers);
  assert.equal((await count(s.guest, 'opened')).status, 204);
  await count(s.guest, 'opened'); // a reload
  await count(s.guest, 'went');
  await count(s.other, 'opened', { 'user-agent': 'Mozilla/5.0 Chrome/150.0' });
  await count(s.owner, 'opened', { 'user-agent': 'Mozilla/5.0 Safari/1' });
  await count(s.admin, 'opened', { 'user-agent': 'Mozilla/5.0 Safari/2' });
  await count(s.guest, 'opened', { 'user-agent': 'Googlebot/2.1' });
  assert.equal((await count(s.guest, 'day')).status, 404);
  assert.deepEqual(s.db.prepare('SELECT opened, went FROM game_visits').all(), [{ opened: 2, went: 1 }]);
  await s.other.post(`${page}/save`);

  const mine = await s.owner.get(`${page}/visits`);
  assert.match(mine.body, /Page opened<\/dt><dd>2<[\s\S]*Went on to the game<\/dt><dd>1<[\s\S]*Saved to a shelf<\/dt><dd>1</);
  assert.doesNotMatch(mine.body, /somebody/); // a number, not who it was
  for (const who of [s.other, s.admin]) assert.equal((await who.get(`${page}/visits`)).status, 404);
  assert.equal((await s.guest.get(`${page}/visits`)).location, '/login');
  assert.match((await s.guest.get(page)).body, /count-visit\.js/);
  assert.doesNotMatch((await s.owner.get(page)).body, /count-visit\.js/);
});

it('lets a creator hide a game and show it again, with everything still there', async (t) => {
  const s = await withGames(t);
  const page = s.add(s.ownerId, 'Tin Harbor');
  s.add(s.otherId, 'Night Bus');
  const kept = () => ['games', 'screenshots', 'game_links'].map((table) => s.db.prepare(`SELECT count(*) FROM ${table}`).pluck().get());
  const before = kept();
  for (const who of [s.other, s.admin]) assert.equal((await who.post(`${page}/hide`)).status, 404); // only your own
  assert.equal((await s.guest.post(`${page}/hide`)).location, '/login');

  assert.equal((await s.owner.post(`${page}/hide`)).location, '/shelf');
  assert.equal((await s.guest.get(page)).status, 404);
  for (const list of ['/', '/games', '/random']) {
    const { body } = await s.guest.get(list);
    assert.doesNotMatch(body, /Tin Harbor/);
    assert.match(body, /Night Bus/);
  }
  assert.match((await s.owner.get('/shelf')).body, /Tin Harbor[\s\S]*Hidden\. Only you can see it/);
  assert.match((await s.owner.get(page)).body, /You have hidden this game/);
  assert.deepEqual(kept(), before);

  await s.owner.post(`${page}/show`);
  assert.equal((await s.guest.get(page)).status, 200);

  // What the admin hid stays hidden, whatever the creator presses.
  await s.admin.post('/admin/games/1/hide');
  await s.owner.post(`${page}/show`);
  assert.equal((await s.guest.get(page)).status, 404);
});

it('draws an order that is fair to everybody and the same one for the same seed', () => {
  const games = [...Array.from({ length: 14 }, (_, i) => ({ id: i + 1, user_id: 1 })), { id: 15, user_id: 2 }, { id: 16, user_id: 3 }, { id: 17, user_id: 3 }];
  const order = shuffle(games, 'monday');
  assert.equal(order.length, games.length);
  assert.equal(new Set(order).size, games.length);
  assert.deepEqual(order.slice(0, 3).map((g) => g.user_id).sort(), [1, 2, 3]); // one of each before anyone gets a second
  assert.deepEqual(order.slice(3, 5).map((g) => g.user_id).sort(), [1, 3]);
  assert.deepEqual(shuffle([...games].reverse(), 'monday'), order);
  const first = new Set(Array.from({ length: 200 }, (_, i) => shuffle(games, `day ${i}`)[0]!.user_id));
  assert.equal(first.size, 3);
});

it('shows every game once over the pages of the random list, and the newest first when asked', async (t) => {
  const s = await withGames(t);
  for (let i = 0; i < 30; i++) s.add(i % 3 ? s.ownerId : s.otherId, `Game ${i}`);
  const titles = async (address: string) => [...(await s.guest.get(address)).body.matchAll(/<h3><a[^>]*>([^<]+)</g)].map((m) => m[1]!);
  const start = (await s.guest.get('/games')).body;
  const next = start.match(/href="(\/games\?page=2&amp;mix=[a-z0-9]+)" rel="nofollow"/)![1]!.replace('&amp;', '&'); // page 2 goes on in the same order
  const [one, two] = [await titles(next.replace('page=2&', '')), await titles(next)];
  assert.equal(new Set([...one, ...two]).size, 30);
  const visits = await Promise.all(Array.from({ length: 8 }, async () => [(await titles('/games')).join(), (await titles('/')).slice(4).join()]));
  assert.equal(new Set(visits.map((v) => v[0])).size, 8); // mixed again every time
  assert.equal(new Set(visits.map((v) => v[1])).size, 8);
  assert.match((await s.guest.get('/games')).body, /In random order, so every game gets the same chance\. <a href="\/games\?sort=added">/);
  assert.equal((await titles('/games?sort=added'))[0], 'Game 29');
  const front = frontPageGames(s.db, 0, 'x');
  assert.equal(front.newest.length, 4);
  assert.notEqual(front.newest[0]!.creator, front.newest[1]!.creator); // one of each first
  assert.equal(new Set([...front.newest, ...front.rest].map((g) => g.id)).size, 30);
});

it('sends a warm sign-in email, and uses a name only if it belongs to the account', async (t) => {
  const s = await withGames(t, { MAIL_REPLY_TO: 'devrim@example.com' });
  await s.guest.post('/login', { email: 'owner@example.com' });
  await s.site.visitor().post('/login', { email: 'stranger@example.com', name: 'buy_pills_now' });
  const [known, stranger] = s.mails;
  assert.match(known!.text, /^Hi mudlark,\n\nGood to see you again/);
  assert.match(known!.html!, /<a href="http[^"]*token/);
  assert.equal(known!.replyTo, 'devrim@example.com');
  assert.match(stranger!.text, /^Hi,\n\nWelcome, and thank you/);
  assert.doesNotMatch(stranger!.text + stranger!.html, /pills/);
  const plain = signInMail(loadConfig({}), 'a@b.co', 'https://x.no/?a=1&b=2', '<b>Al</b>', true);
  assert.match(plain.html!, /&#60;b&#62;Al/);
  assert.match(plain.text, /Your game is waiting[\s\S]*\/feedback/); // nowhere to answer, so a link instead
  assert.equal(plain.replyTo, undefined);
});

it('tells the creator once that the game is on the shelf', async (t) => {
  const s = await withGames(t);
  s.add(s.ownerId, 'Tin Harbor');
  s.site.mailFails = true;
  assert.equal((await s.admin.post('/admin/pictures/1/approve')).status, 303); // the picture is approved, whatever happens to the email
  assert.equal(s.mails.length, 0);
  s.site.mailFails = false;
  for (const action of ['reopen', 'approve', 'reopen', 'approve']) await s.admin.post(`/admin/pictures/1/${action}`);
  assert.equal(s.mails.length, 1);
  assert.equal(s.mails[0]!.to, 'owner@example.com');
  assert.match(s.mails[0]!.text, /Hi mudlark,[\s\S]*© \d{4} mudlark\. All rights reserved\.[\s\S]*\/games\/tin-harbor\/visits/);
});

it('hands the HTML and the reply address to Resend', async (t) => {
  let sent: Record<string, unknown> = {};
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => { sent = JSON.parse(String(init.body)); return new Response('{}'); });
  await createMailer(loadConfig({ RESEND_API_KEY: 'x' }))({ to: 'a@b.co', subject: 's', text: 't', html: '<p>t</p>', replyTo: 'me@b.co' });
  assert.equal(sent.html, '<p>t</p>');
  assert.equal(sent.reply_to, 'me@b.co');
});

it('keeps every game, picture and link when an existing site is updated', () => {
  const db = new Database(':memory:') as DB;
  db.pragma('foreign_keys = ON');
  migrate(db, migrations.slice(0, migrations.findIndex((m) => m.includes('away_at'))));
  db.exec(`INSERT INTO users (id, email, name, name_key, slug, created_at) VALUES (1, 'a@b.co', 'anna_b', 'anna_b', 'anna_b', '2026-12-28'), (2, 'c@d.co', 'carl_d', 'carl_d', 'carl_d', '2026-12-28')`);
  const game = db.prepare("INSERT INTO games (user_id, genre_id, slug, title, summary, created_at, updated_at) VALUES (?, 1, ?, ?, 'S', '2026-12-28', '2026-12-28')");
  const shot = db.prepare("INSERT INTO screenshots (game_id, file, width, height, position, status, created_at) VALUES (?, ?, 1, 1, 0, ?, '2026-12-28')");
  for (let i = 1; i <= 5; i++) { game.run(i % 2 + 1, `g${i}`, `Game ${i}`); shot.run(i, String(i).repeat(32), i === 5 ? 'pending' : 'approved'); }
  const all = () => JSON.stringify([db.prepare('SELECT id, user_id, slug, title, summary FROM games ORDER BY id').all(), db.prepare('SELECT * FROM screenshots ORDER BY id').all(), db.prepare('SELECT id, email, name, name_key, slug, role, created_at, last_login, blocked_at FROM users ORDER BY id').all()]);
  const before = all();
  migrate(db);
  assert.equal(all(), before);
  assert.equal(db.prepare('SELECT count(*) FROM public_games').pluck().get(), 5); // all still visible
  assert.deepEqual(db.prepare('SELECT id FROM games WHERE shelf_mail_at IS NULL').pluck().all(), [5]); // only the one that still waits gets the email
  db.close();
});
