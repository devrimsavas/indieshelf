import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import type { GameInput } from '../src/gameForm.js';
import { createGame } from '../src/games.js';
import { startSite } from './helpers.js';

const CHANGE = { title: 'Tin Harbor', url: 'https://mudlark.itch.io/tin-harbor', genre: '1', summary: 'Run a tiny port.' };
async function siteWith(t: TestContext) {
  const site = await startSite(t);
  const [owner, other, admin, guest] = [site.visitor(), site.visitor(), site.visitor(), site.visitor()];
  await owner.signIn('a@example.com', 'mudlark');
  await other.signIn('b@example.com', 'fenwick');
  await admin.signIn('boss@example.com', 'the_boss');
  createGame(site.db, 1, {
    title: 'Tin Harbor', summary: 'Run a tiny port.', about: '', genreId: 1, links: [{ store: 'itch', url: CHANGE.url }], video: null, platforms: [], price: null, status: null, session: null,
    engine: null, language: null, releaseDate: null, planned: null, rights: null, rightsHolder: null, groups: [], tags: [], testers: null,
  } satisfies GameInput, []);
  const want = (extra: Record<string, string> = {}) => owner.post('/games/tin-harbor/edit', { ...CHANGE, testers: 'yes', ...extra });
  const answerId = () => site.db.prepare('SELECT max(id) FROM test_answers').pluck().get() as number;
  return { ...site, owner, other, admin, guest, want, answerId };
}

it('lists a game only while its creator looks for testers', async (t) => {
  const s = await siteWith(t);
  assert.ok(!(await s.guest.get('/testers')).body.includes('Tin Harbor'));
  assert.equal((await s.guest.get('/games/tin-harbor/test')).status, 410);
  assert.equal((await s.want({ testNote: 'Is level 3 too hard?', testUrl: 'nonsense' })).status, 400);
  assert.equal((await s.want({ testNote: 'Is level 3 too hard?', testUrl: 'https://testflight.apple.com/join/abc' })).status, 303);
  assert.match((await s.guest.get('/testers')).body, /Tin Harbor[\s\S]*Is level 3 too hard\?/);
  assert.match((await s.guest.get('/games/tin-harbor')).body, /href="\/games\/tin-harbor\/test"/);
  assert.match((await s.guest.get('/games/tin-harbor/test')).body, /href="https:\/\/testflight\.apple\.com\/join\/abc"/);

  // It runs out by itself, saving the form does not make it run longer, and the creator can start it again.
  const date = () => s.db.prepare('SELECT testers_wanted_at FROM games').pluck().get() as string;
  const start = date();
  await s.want();
  assert.equal(date(), start);
  s.db.prepare('UPDATE games SET testers_wanted_at = ?').run(new Date(Date.now() - 31 * 86_400_000).toISOString());
  assert.ok(!(await s.guest.get('/testers')).body.includes('Tin Harbor'));
  assert.equal((await s.other.post('/tested/games/tin-harbor/on')).status, 404);
  await s.owner.post('/tested/games/tin-harbor/on');
  assert.ok((await s.guest.get('/testers')).body.includes('Tin Harbor'));
  await s.owner.post('/games/tin-harbor/edit', CHANGE);
  assert.ok(!(await s.guest.get('/testers')).body.includes('Tin Harbor'));
});

it('gives the answers to the creator and to nobody else', async (t) => {
  const s = await siteWith(t);
  await s.want();
  const test = '/games/tin-harbor/test';
  assert.equal((await s.guest.post(test, {})).status, 400);
  assert.equal((await s.guest.post(test, { again: 'Perhaps' })).status, 400); // not one of the choices
  assert.equal((await s.owner.post(test, { unclear: 'x' })).status, 403);
  await s.guest.post(test, { unclear: 'x', website: 'bot' });
  assert.equal(s.db.prepare('SELECT count(*) FROM test_answers').pluck().get(), 0);

  assert.match((await s.guest.post(test, { stopped: 'At the <b>crane</b>', again: 'Yes', comment: 'Nice sea.', name: 'Mehmet' })).body, /Thank you for testing/);
  assert.match((await s.owner.get('/')).body, /1 new answer</);
  for (const who of [s.guest, s.other, s.admin]) {
    for (const page of ['/games/tin-harbor', test, '/testers', '/tested', '/admin?tab=reports']) assert.ok(!(await who.get(page)).body.includes('crane'), page);
  }
  assert.match((await s.owner.get('/tested')).body, /New<[\s\S]*Mehmet[\s\S]*Where did you stop playing\?[\s\S]*At the &lt;b&gt;crane[\s\S]*Nice sea\./);
  assert.ok(!(await s.owner.get('/')).body.includes('new answer'));

  for (const action of ['delete', 'report']) assert.equal((await s.other.post(`/tested/answers/${s.answerId()}/${action}`)).status, 404);
  assert.equal((await s.owner.post(`/tested/answers/${s.answerId()}/delete`)).status, 303);
  assert.equal(s.db.prepare('SELECT count(*) FROM test_answers').pluck().get(), 0);
});

it('shows the admin an answer only after the creator reports it', async (t) => {
  const s = await siteWith(t);
  await s.want();
  await s.other.post('/games/tin-harbor/test', { comment: 'You are an idiot.' });
  assert.ok(!(await s.admin.get('/admin?tab=reports')).body.includes('idiot'));
  await s.owner.post(`/tested/answers/${s.answerId()}/report`);
  assert.ok(!(await s.owner.get('/tested')).body.includes('idiot'));
  assert.match((await s.admin.get('/admin?tab=reports')).body, /fenwick[\s\S]*idiot[\s\S]*Block the sender/);
  await s.admin.post(`/admin/answers/${s.answerId()}/close`);
  assert.ok(!(await s.admin.get('/admin?tab=reports')).body.includes('idiot'));
});
