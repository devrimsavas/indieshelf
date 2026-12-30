import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { it, type TestContext } from 'node:test';
import sharp from 'sharp';
import { parseGroups, parseLink, parseVideo } from '../src/gameForm.js';
import { startSite, type Visitor } from './helpers.js';

const picture = (color = '#1a2be0', width = 640) => sharp({ create: { width, height: 480, channels: 3, background: color } }).png().toBuffer();
async function form(change: Record<string, string | null> = {}, files?: (Buffer | string)[]): Promise<FormData> {
  const data = new FormData();
  const fields = { title: 'Tin Harbor', url: 'https://mudlark.itch.io/tin-harbor', genre: '1', summary: 'Run a tiny port.', own: 'yes', ...change };
  for (const [k, v] of Object.entries(fields)) if (v !== null) data.append(k, v);
  for (const f of files ?? [await picture()]) data.append('pictures', new Blob([typeof f === 'string' ? f : new Uint8Array(f)]), 'shot.png');
  return data;
}
async function siteWith(t: TestContext) {
  const site = await startSite(t);
  const [owner, admin, guest] = [site.visitor(), site.visitor(), site.visitor()];
  await owner.signIn('a@example.com', 'mudlark');
  await admin.signIn('boss@example.com', 'the_boss');
  const add = async (change: Record<string, string | null> = {}, who: Visitor = owner) => {
    const res = await who.post('/add', await form(change));
    assert.equal(res.status, 303, res.body.match(/data-state="bad"[^>]*>([^<]+)/)?.[1]);
    return res.location!;
  };
  const files = () => site.db.prepare('SELECT file FROM screenshots ORDER BY id').pluck().all() as string[];
  const lastPicture = () => site.db.prepare('SELECT max(id) FROM screenshots').pluck().get() as number;
  return { ...site, owner, admin, guest, add, files, lastPicture };
}

it('shows a new game at once, and its picture only after approval', async (t) => {
  const s = await siteWith(t);
  const page = await s.add();
  assert.equal(page, '/games/tin-harbor');
  const small = `/pictures/${s.files()[0]}-small.webp`;
  assert.match((await s.guest.get('/')).body, /Tin Harbor[\s\S]*Run a tiny port/);
  assert.match((await s.guest.get('/random')).body, /role="search"[\s\S]*Tin Harbor/);
  assert.match((await s.guest.get(page)).body, /Picture waiting for review/);
  assert.ok(!(await s.guest.get(page)).body.includes(s.files()[0]!));
  assert.equal((await s.guest.get(small)).status, 404);
  assert.equal((await s.owner.get(small)).status, 200);
  assert.equal((await s.admin.get(small)).status, 200);

  assert.equal((await s.admin.post(`/admin/pictures/${s.lastPicture()}/approve`)).status, 303);
  assert.equal((await s.guest.get(small)).status, 200);
  assert.match((await s.guest.get(page)).body, new RegExp(`og:image" content="http://localhost:3100/pictures/${s.files()[0]}-share.jpg`));
});

it('keeps the old picture on the site until its replacement is approved', async (t) => {
  const s = await siteWith(t);
  const page = await s.add();
  const first = s.lastPicture();
  await s.admin.post(`/admin/pictures/${first}/approve`);
  const change = new FormData();
  change.append('replaces', String(first));
  change.append('pictures', new Blob([new Uint8Array(await picture('#ff0000'))]), 'new.png');
  assert.equal((await s.owner.post(`${page}/pictures`, change)).status, 303);
  const [old, fresh] = s.files();
  assert.ok((await s.guest.get(page)).body.includes(old!));
  assert.equal((await s.guest.get(`/pictures/${fresh}.webp`)).status, 404);
  await s.admin.post(`/admin/pictures/${s.lastPicture()}/approve`);
  const body = (await s.guest.get(page)).body;
  assert.ok(body.includes(fresh!) && !body.includes(old!));
  assert.equal((await s.guest.get(`/pictures/${old}.webp`)).status, 404);
});

it('tells the creator why a picture was rejected, and lets them send another', async (t) => {
  const s = await siteWith(t);
  const page = await s.add();
  await s.admin.post(`/admin/pictures/${s.lastPicture()}/reject`, { reason: 'Not a picture of the game' });
  assert.match((await s.owner.get(`${page}/edit`)).body, /Not approved: Not a picture of the game/);
  const change = new FormData();
  change.append('replaces', String(s.lastPicture()));
  change.append('pictures', new Blob([new Uint8Array(await picture())]), 'new.png');
  await s.owner.post(`${page}/pictures`, change);
  assert.deepEqual(s.db.prepare('SELECT status FROM screenshots').pluck().all(), ['pending']);
  assert.equal(readdirSync(s.pictures.dir).length, 3); // the rejected files are gone
});

it('lets people fill in a game first and sign in last, even on another device', async (t) => {
  const s = await siteWith(t);
  assert.equal((await s.guest.post('/add', await form({ title: 'Night Bus' }))).location, '/login');
  assert.match((await s.guest.get('/login')).body, /Last step/);
  await s.guest.post('/login', { email: 'new@example.com', name: 'lastplatform' });
  const phone = s.visitor();
  assert.equal((await phone.post('/login/verify', { token: s.guest.lastToken() })).location, '/games/night-bus');
  assert.match((await s.guest.get('/games/night-bus')).body, /lastplatform/);
  assert.equal(s.db.prepare('SELECT count(*) FROM drafts').pluck().get(), 0);
});

it('says what is missing and keeps what was typed', async (t) => {
  const s = await siteWith(t);
  const res = await s.owner.post('/add', await form({ title: 'Half a game', url: 'javascript:alert(1)', summary: '', genre: '99', own: null }, []));
  assert.equal(res.status, 400);
  for (const text of ['value="Half a game"', 'starting with https', 'one sentence', 'Choose a genre', 'at least one picture', 'Tick this box']) assert.ok(res.body.includes(text), text);
  assert.equal(s.db.prepare('SELECT count(*) FROM games').pluck().get(), 0);
});

it('refuses files that are not pictures, too small or too big', async (t) => {
  const s = await siteWith(t);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><script>alert(1)</script></svg>';
  for (const file of ['<html>hi</html>', svg, await picture('#fff', 100), Buffer.alloc(9 * 1024 * 1024)]) {
    assert.equal((await s.owner.post('/add', await form({}, [file]))).status, 400);
  }
  assert.equal(readdirSync(s.pictures.dir).length, 0);
});

it('finds games by words, without accents, and by every filter', async (t) => {
  const s = await siteWith(t);
  await s.add({ title: 'Gökçe Tales', genre: '2', price: 'paid', status: 'demo', session: 'short', engine: 'Godot', platforms: 'web', groups: 'Godot Friends', release: '2026-05-01' });
  await s.add({ title: '100% Rook', url: 'https://store.steampowered.com/app/1' });
  const titles = async (query: string) => [...(await s.guest.get(`/games?${query}`)).body.matchAll(/<h3><a[^>]*>([^<]+)/g)].map((m) => m[1]);
  assert.deepEqual(await titles('q=gokce+MUDLARK'), ['Gökçe Tales']);
  assert.deepEqual(await titles('q=100%25'), ['100% Rook']);
  assert.deepEqual(await titles('q=nothing'), []);
  for (const query of ['genre=adventure', 'price=paid', 'status=demo', 'session=short', 'engine=godot', 'platform=web', 'store=itch', 'group=godot-friends']) assert.deepEqual(await titles(query), ['Gökçe Tales'], query);
  assert.deepEqual(await titles('store=steam'), ['100% Rook']);
  assert.deepEqual(await titles('sort=az'), ['100% Rook', 'Gökçe Tales']);
  assert.deepEqual(await titles('sort=released'), ['Gökçe Tales', '100% Rook']);
  assert.deepEqual(await titles('creator=mudlark&since=2999-01-01'), []);
  assert.equal((await titles("q='; DROP TABLE games;--&page=-5&platform=__proto__")).length, 0);
});

it('splits long lists into pages', async (t) => {
  const s = await siteWith(t);
  for (let i = 0; i < 30; i++) s.db.prepare("INSERT INTO games (user_id, genre_id, slug, title, summary, created_at, updated_at) VALUES (1, 1, ?, ?, 'x', ?, '')").run(`g${i}`, `Game ${i}`, `2026-12-01T00:00:${10 + i}Z`);
  const count = async (page: number) => ((await s.guest.get(`/games?page=${page}`)).body.match(/<article>/g) ?? []).length;
  assert.deepEqual([await count(1), await count(2), await count(99)], [24, 6, 6]);
});

it('lets only the creator change or delete a game', async (t) => {
  const s = await siteWith(t);
  const page = await s.add();
  for (const who of [s.guest, s.admin]) {
    assert.notEqual((await who.post(`${page}/edit`, { title: 'Stolen' })).status, 200);
    await who.post(`${page}/delete`, { confirm: 'yes' });
  }
  assert.equal(s.db.prepare('SELECT title FROM games').pluck().get(), 'Tin Harbor');
  const edit = { title: 'Tin Harbour', url: 'https://example.com/x', genre: '2', summary: 'Changed.', groups: 'One, two, ONE' };
  assert.equal((await s.owner.post(`${page}/edit`, edit)).location, `${page}/edit?saved=1`);
  assert.match((await s.guest.get(page)).body, /Tin Harbour[\s\S]*Changed\./);
  assert.equal(s.db.prepare('SELECT count(*) FROM game_groups').pluck().get(), 2);
  assert.equal((await s.owner.post(`${page}/delete`, { confirm: 'yes' })).location, '/shelf');
  assert.equal((await s.guest.get(page)).status, 404);
  assert.equal(readdirSync(s.pictures.dir).length, 0);
});

it('gives games with the same name their own address', async (t) => {
  const s = await siteWith(t);
  assert.deepEqual([await s.add(), await s.add(), await s.add({ title: '!!!' })], ['/games/tin-harbor', '/games/tin-harbor-2', '/games/game']);
});

it('saves games and creators on a private shelf', async (t) => {
  const s = await siteWith(t);
  const page = await s.add();
  assert.equal((await s.guest.post(`${page}/save`)).location, '/login');
  await s.admin.post(`${page}/save`);
  await s.admin.post('/creators/mudlark/save');
  const shelf = (await s.admin.get('/shelf')).body;
  assert.match(shelf, /My shelf \(1\)/);
  assert.match(shelf, /mudlark \(1\)/);
  await s.admin.post(`${page}/save`);
  assert.doesNotMatch((await s.admin.get('/shelf')).body, /My shelf \(/);
});

it('admin can hide, block and undo; nobody else sees the admin page', async (t) => {
  const s = await siteWith(t);
  const page = await s.add();
  for (const who of [s.guest, s.owner]) {
    assert.equal((await who.get('/admin')).status, 401);
    assert.equal((await who.post('/admin/games/1/hide')).status, 404);
  }
  assert.equal((await s.guest.post(`${page}/report`, { message: 'Wrong link' })).status, 200);
  assert.match((await s.admin.get('/admin?tab=reports')).body, /Wrong link/);
  const hidden = await s.admin.post('/admin/games/1/hide', { tab: 'reports' });
  assert.match((await s.admin.get(hidden.location!)).body, /Tin Harbor is hidden\.[\s\S]*\/admin\/games\/1\/show/);
  assert.equal((await s.guest.get(page)).status, 404);
  assert.equal((await s.owner.get(page)).status, 200);
  await s.admin.post('/admin/games/1/show');
  await s.admin.post('/admin/users/1/block');
  assert.equal((await s.guest.get(page)).status, 404);
  assert.equal((await s.owner.get('/shelf')).location, '/login');
  await s.admin.post('/admin/users/1/unblock');
  assert.equal((await s.guest.get(page)).status, 200);
  assert.equal((await s.admin.post('/admin/users/2/block')).status, 404); // the admin cannot block the admin
});

it('collects feedback for the admin and ignores bots', async (t) => {
  const s = await siteWith(t);
  assert.equal((await s.guest.post('/feedback', { kind: 'idea', message: 'Add <b>controllers</b>' })).status, 200);
  await s.guest.post('/feedback', { message: 'Buy now', website: 'spam.example' });
  assert.equal((await s.guest.post('/feedback', { message: ' ' })).status, 400);
  const page = (await s.admin.get('/admin?tab=feedback')).body;
  assert.ok(page.includes('Add &lt;b&gt;controllers') && !page.includes('Buy now'));
});

it('deletes the pictures together with the account', async (t) => {
  const s = await siteWith(t);
  await s.add();
  await s.owner.post('/account/delete', { confirm: 'yes' });
  assert.equal(readdirSync(s.pictures.dir).length, 0);
});

it('cleans up forgotten drafts and stray files, and nothing else', async (t) => {
  const s = await siteWith(t);
  await s.add();
  await s.guest.post('/add', await form({ title: 'Forgotten' }));
  assert.equal(readdirSync(s.pictures.dir).length, 6);
  s.pictures.cleanUp(s.db, Date.now() + 2 * 3_600_000);
  assert.equal(readdirSync(s.pictures.dir).length, 6); // the draft is still valid
  s.pictures.cleanUp(s.db, Date.now() + 25 * 3_600_000);
  assert.equal(readdirSync(s.pictures.dir).length, 3);
});

it('knows the stores and refuses strange addresses', () => {
  assert.equal(parseLink('https://me.itch.io/x')?.store, 'itch');
  assert.equal(parseLink('https://itch.io.evil.example/x')?.store, 'website');
  for (const url of ['javascript:alert(1)', 'http://localhost/x', 'https://a:b@example.com', 'itch.io/x', '']) assert.equal(parseLink(url), null, url);
});

it('reads groups as names or addresses', () => {
  assert.deepEqual(parseGroups('Godot Friends, godot friends, https://www.facebook.com/groups/indie/'), [
    { name: 'Godot Friends', key: 'godot friends', url: null },
    { name: 'facebook.com/groups/indie', key: 'facebook.com/groups/indie', url: 'https://www.facebook.com/groups/indie' },
  ]);
  assert.equal(typeof parseGroups('https://evil.example/x'), 'string');
  assert.equal(typeof parseGroups('a1,b2,c3,d4,e5,f6'), 'string');
});

it('gives the front page a picture for shared links', async (t) => {
  const s = await siteWith(t);
  assert.match((await s.guest.get('/')).body, /og:image" content="http:\/\/localhost:3100\/assets\/share\.jpg"/);
  assert.equal((await s.guest.get('/assets/share.jpg')).status, 200);
});

it('takes one YouTube video, and nothing else, as the video', async (t) => {
  const video = 'https://www.youtube.com/watch?v=abc_DEF-123';
  for (const same of [video, 'https://youtu.be/abc_DEF-123?si=track', 'https://m.youtube.com/watch?v=abc_DEF-123&t=5s', 'https://www.youtube.com/shorts/abc_DEF-123']) assert.equal(parseVideo(same), video);
  for (const bad of ['https://www.youtube.com/@someone', 'https://youtube.com.evil.example/watch?v=abc_DEF-123', 'https://vimeo.com/12345678901', 'javascript:alert(1)']) assert.equal(parseVideo(bad), null);

  const s = await siteWith(t);
  const page = await s.add({ video: 'https://youtu.be/abc_DEF-123?si=track' });
  assert.ok((await s.guest.get(page)).body.includes(`href="${video}"`));
  assert.ok((await s.owner.get(`${page}/edit`)).body.includes(`value="${video}"`));
  const change = { title: 'Tin Harbor', url: 'https://mudlark.itch.io/tin-harbor', genre: '1', summary: 'Run a tiny port.' };
  assert.match((await s.owner.post(`${page}/edit`, { ...change, video: 'https://vimeo.com/1' })).body, /one video on YouTube/);
  assert.equal((await s.owner.post(`${page}/edit`, { ...change, video: '' })).status, 303);
  assert.ok(!(await s.guest.get(page)).body.includes('Watch the video'));
});

it('offers the well-known engines, and finds a game whatever version of the engine it names', async (t) => {
  const s = await siteWith(t);
  await s.add({ title: 'Lantern Row', engine: 'godot 4.3' });
  await s.add({ title: 'Owl Post', engine: 'Homemade Thing' });
  const page = (await s.guest.get('/games?engine=Godot')).body;
  assert.ok(page.includes('Lantern Row') && !page.includes('Owl Post'));
  for (const engine of ['Unity', 'Godot', 'Homemade Thing']) assert.ok(page.includes(`>${engine}</option>`) || page.includes(`>${engine.replace(/ /g, '&#32;')}</option>`), engine);
  assert.ok(!page.includes('godot 4.3</option>'));
});

it('has a genre and an icon for every kind of game, with Other at the end', async (t) => {
  const s = await siteWith(t);
  const page = (await s.guest.get('/')).body;
  const icons = (await s.guest.get('/assets/icons.svg')).body;
  const slugs = s.db.prepare('SELECT slug FROM genres').pluck().all() as string[];
  assert.equal(slugs.length, 20);
  for (const slug of slugs) assert.ok(page.includes(`genre=${slug}"`) && icons.includes(`id="${slug}"`), slug);
  assert.ok(page.lastIndexOf('?genre=') === page.indexOf('?genre=other'));
});

it('tells other sites that a visitor came from here, but not from which page', async (t) => {
  const s = await siteWith(t);
  assert.equal((await s.guest.get('/games?q=secret')).headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
});

it('tells search engines which pages there are, and leaves out hidden games', async (t) => {
  const s = await siteWith(t);
  const page = await s.add();
  await s.add({ title: 'Secret Game' });
  s.db.prepare("UPDATE games SET hidden_at = '2026-01-01' WHERE title = 'Secret Game'").run();
  const map = (await s.guest.get('/sitemap.xml')).body;
  assert.ok(map.includes(`<loc>http://localhost:3100${page}</loc>`) && map.includes('<loc>http://localhost:3100/testers</loc>'));
  assert.ok(!map.includes('secret-game'));
  assert.match((await s.guest.get('/robots.txt')).body, /Disallow: \/admin[\s\S]*Sitemap: http:\/\/localhost:3100\/sitemap\.xml/);
  assert.match((await s.guest.get('/testers')).body, /og:image" content="[^"]*share\.jpg"/);
  assert.match((await s.guest.get('/games?q=x')).body, /rel="canonical" href="http:\/\/localhost:3100\/games"/);
});

it('lists a game that is still being made, with its plan and without a link', async (t) => {
  const s = await siteWith(t);
  const year = String(new Date().getFullYear() + 1);
  const making = { title: 'Fog Lamp', url: '', status: 'in_development', planYear: year, planMonth: '03', release: '2020-01-01' };
  const page = await s.add(making);
  assert.match((await s.guest.get(page)).body, new RegExp(`In development</b>Planned for March ${year}`));
  assert.doesNotMatch((await s.guest.get('/')).body, /Fog Lamp/); // not on the front page
  for (const list of ['/in-development', '/games?status=in_development']) assert.match((await s.guest.get(list)).body, new RegExp(`Fog Lamp[\\s\\S]*Planned for March ${year}`), list);
  assert.equal(s.db.prepare('SELECT release_date FROM games').pluck().get(), null);
  await s.add({ ...making, title: 'Slow Boat', planYear: '', planMonth: '' });
  assert.match((await s.guest.get('/in-development')).body, /Slow Boat[\s\S]*>In development<[\s\S]*Fog Lamp/);

  // Once it is out it needs a link, and the plan is gone.
  const out = { title: 'Fog Lamp', genre: '1', summary: 'Light.', platforms: 'web', status: 'released', planYear: year };
  assert.match((await s.owner.post(`${page}/edit`, out)).body, /starting with https/);
  assert.equal((await s.owner.post(`${page}/edit`, { ...out, url: 'https://mudlark.itch.io/fog-lamp' })).status, 303);
  assert.doesNotMatch((await s.guest.get('/in-development')).body, /Fog Lamp/);
  assert.equal(s.db.prepare("SELECT planned_release FROM games WHERE title = 'Fog Lamp'").pluck().get(), null);
});

it('checks the plan of a game in development', async (t) => {
  const s = await siteWith(t);
  const refused = async (change: Record<string, string | null>) => { const res = await s.owner.post('/add', await form(change)); assert.equal(res.status, 400); return res.body; };
  assert.match(await refused({ status: 'in_development', planYear: '1999' }), /Choose a year/);
  assert.match(await refused({ status: 'in_development', planMonth: '04' }), /Choose the year too/);
  assert.match(await refused({ status: 'in_development', url: '', testers: 'yes' }), /Testers need a link/);
  assert.match(await refused({ url: '' }), /starting with https/);
});

it('shows whose game it is and what others may do with it', async (t) => {
  const s = await siteWith(t);
  const page = await s.add({ rights: 'reserved', release: '2024-05-01' });
  assert.match((await s.guest.get(page)).body, /© 2024 mudlark\. All rights reserved\./);
  const change = { title: 'Tin Harbor', url: 'https://mudlark.itch.io/tin-harbor', genre: '1', summary: 'Run a tiny port.', platforms: 'web', status: 'released', release: '2024-05-01' };
  await s.owner.post(`${page}/edit`, { ...change, rights: 'open_source', rightsHolder: 'Mud & Lark <Studio>' });
  assert.match((await s.guest.get(page)).body, /© 2024 Mud &amp; Lark &lt;Studio&gt;\. Open source, see its license\./);
  assert.match((await s.owner.get(`${page}/edit`)).body, /name="rights" value="open_source" checked/);
  assert.match((await s.owner.post(`${page}/edit`, { ...change, rightsHolder: 'x'.repeat(81) })).body, /under 80 characters/);
  await s.owner.post(`${page}/edit`, { ...change, rights: 'anything' });
  assert.match((await s.guest.get(page)).body, /© 2024 mudlark\.<|© 2024 mudlark\.\s*</);
  assert.match((await s.guest.get('/protect-your-game')).body, /How to protect the rights to your game[\s\S]*steamcommunity\.com\/dmca/);
});
