import assert from 'node:assert/strict';
import sharp from 'sharp';
import { it, type TestContext } from 'node:test';
import type { GameInput } from '../src/gameForm.js';
import { parseGroups } from '../src/gameForm.js';
import { createGame } from '../src/games.js';
import { groupAddress } from '../src/groups.js';
import { startSite } from './helpers.js';

const REQUEST = { name: 'Indie Corner', url: 'facebook.com/groups/indiecorner/', about: 'For people who make small games.', post: 'https://www.facebook.com/groups/indiecorner/posts/123' };

async function siteWith(t: TestContext) {
  const site = await startSite(t);
  const [member, admin, guest] = [site.visitor(), site.visitor(), site.visitor()];
  await member.signIn('a@example.com', 'mudlark');
  await admin.signIn('boss@example.com', 'the_boss');
  const addGame = (title: string, groups: string) => createGame(site.db, 1, {
    title, summary: 'x', about: '', genreId: 1, links: [], video: null, platforms: [], price: null, status: null, session: null, engine: null, language: null, releaseDate: null, planned: null, rights: null, rightsHolder: null, groups: parseGroups(groups) as GameInput['groups'], tags: [], testers: null,
  }, []);
  return { ...site, member, admin, guest, addGame };
}

it('lists a group with its address only after the admin approved it', async (t) => {
  const s = await siteWith(t);
  assert.equal((await s.guest.get('/groups/add')).location, '/login');
  assert.equal((await s.member.post('/groups/add', REQUEST)).location, '/groups/add?sent=1');
  assert.ok(!(await s.guest.get('/groups')).body.includes('Indie Corner'));
  const desk = (await s.admin.get('/admin?tab=groups')).body;
  assert.match(desk, /Groups \(1\)/);
  assert.match(desk, /posts\/123/);
  const done = await s.admin.post('/admin/groups/1/approve');
  for (const page of ['/groups', '/']) assert.match((await s.guest.get(page)).body, /href="https:\/\/www\.facebook\.com\/groups\/indiecorner"/);
  assert.match((await s.admin.get(done.location!)).body, /Indie Corner is on the list\.[\s\S]*\/admin\/groups\/1\/reopen/);
  await s.admin.post('/admin/groups/1/reopen');
  assert.ok(!(await s.guest.get('/groups')).body.includes('Indie Corner'));
});

it('tells the sender why a group was not added', async (t) => {
  const s = await siteWith(t);
  await s.member.post('/groups/add', REQUEST);
  await s.admin.post('/admin/groups/1/reject', { reason: 'This is not about games' });
  assert.match((await s.member.get('/groups/add')).body, /Not added: This is not about games/);
  assert.equal((await s.member.post('/groups/add', REQUEST)).status, 303); // they may try again
});

it('joins groups that games already mention, by name or by address', async (t) => {
  const s = await siteWith(t);
  s.addGame('One', 'indie corner');
  s.addGame('Two', 'https://m.facebook.com/groups/IndieCorner');
  s.addGame('Three', 'Indie Corner, facebook.com/groups/indiecorner');
  await s.member.post('/groups/add', REQUEST);
  await s.admin.post('/admin/groups/1/approve');
  s.addGame('Four', 'https://www.facebook.com/groups/indiecorner?ref=share');
  assert.equal(s.db.prepare('SELECT count(*) FROM social_groups').pluck().get(), 1);
  assert.match((await s.guest.get('/groups')).body, /See its 4 games/);
});

it('takes a group off the list and puts it back', async (t) => {
  const s = await siteWith(t);
  await s.member.post('/groups/add', REQUEST);
  await s.admin.post('/admin/groups/1/approve');
  await s.admin.post('/admin/listings/1/remove');
  assert.ok(!(await s.guest.get('/groups')).body.includes('Indie Corner'));
  await s.admin.post('/admin/listings/1/restore');
  assert.ok((await s.guest.get('/groups')).body.includes('Indie Corner'));
});

it('refuses other websites, a missing post and the same group twice', async (t) => {
  const s = await siteWith(t);
  const status = async (change: object) => (await s.member.post('/groups/add', { ...REQUEST, ...change })).status;
  assert.equal(await status({ url: 'https://facebook.com.evil.example/groups/x' }), 400);
  assert.equal(await status({ url: 'javascript:alert(1)' }), 400);
  assert.equal(await status({ post: '' }), 400);
  assert.equal(await status({ post: REQUEST.url }), 400); // the group itself is not a post
  assert.equal(await status({ name: 'One, two' }), 400);
  assert.equal(await status({}), 303);
  assert.equal(await status({}), 400);
});

it('writes every address of a group the same way', () => {
  for (const url of ['facebook.com/groups/x', 'http://m.facebook.com/groups/x/', 'https://www.facebook.com/groups/x?ref=share#top']) assert.equal(groupAddress(url)?.url, 'https://www.facebook.com/groups/x');
  assert.equal(groupAddress('https://www.facebook.com/profile.php?id=123&ref=x')?.url, 'https://www.facebook.com/profile.php?id=123');
  for (const url of ['https://facebook.com', 'https://a:b@facebook.com/x', 'https://example.com/facebook.com/x', '']) assert.equal(groupAddress(url), null, url);
});

it('shows the emblem on the front page only while the group is listed', async (t) => {
  const s = await siteWith(t);
  const send = async (emblem: Buffer | string) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(REQUEST)) form.append(k, v);
    form.append('emblem', new Blob([typeof emblem === 'string' ? emblem : new Uint8Array(emblem)]), 'emblem.png');
    return s.member.post('/groups/add', form);
  };
  const square = (size: number) => sharp({ create: { width: size, height: size, channels: 3, background: '#1a2be0' } }).png().toBuffer();
  assert.match((await send('not a picture')).body, /could not be read/);
  assert.match((await send(await square(20))).body, /too small/);
  assert.equal((await send(await square(300))).status, 303);
  const file = `/pictures/${s.db.prepare('SELECT emblem FROM group_requests').pluck().get()}-emblem.webp`;
  assert.equal((await s.guest.get(file)).status, 404);
  assert.equal((await s.admin.get(file)).status, 200);
  assert.equal((await s.member.get(file)).status, 200);
  await s.admin.post('/admin/groups/1/approve');
  assert.equal((await s.guest.get(file)).status, 200);
  assert.ok((await s.guest.get('/')).body.includes(file));
  s.pictures.cleanUp(s.db, Date.now() + 86_400_000);
  assert.equal((await s.guest.get(file)).status, 200); // still in use
  await s.admin.post('/admin/listings/1/remove');
  assert.equal((await s.guest.get(file)).status, 404);
});

it('invites groups on the front page until the first one is there', async (t) => {
  const s = await siteWith(t);
  const before = (await s.guest.get('/')).body;
  assert.match(before, /<nav[\s\S]*href="\/groups"[\s\S]*Do you run a Facebook or Instagram group/);
  assert.ok(!before.includes('Groups that share'));
  assert.match((await s.guest.get('/groups')).body, /Would you like to see your group[\s\S]*Example/);
  await s.member.post('/groups/add', REQUEST);
  await s.admin.post('/admin/groups/1/approve');
  const after = (await s.guest.get('/')).body;
  assert.ok(!after.includes('Do you run a Facebook'));
  assert.match(after, /href="\/groups"[\s\S]*Groups that share[\s\S]*>IC<[\s\S]*Your group/);
});

it('takes 3 groups a day from one person, and does not count mistakes', async (t) => {
  const s = await siteWith(t);
  const send = async (n: number, change = {}) => s.member.post('/groups/add', { ...REQUEST, name: `Club ${n}`, url: `facebook.com/groups/club${n}`, ...change });
  for (let n = 0; n < 5; n++) assert.equal((await send(n, { about: '' })).status, 400);
  for (let n = 1; n <= 3; n++) assert.equal((await send(n)).status, 303);
  assert.match((await send(4)).body, /3 groups a day/);
  assert.equal(s.db.prepare('SELECT count(*) FROM group_requests').pluck().get(), 3);
});
