import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createGame } from '../src/games.js';
import { parseTags } from '../src/tags.js';
import { startSite } from './helpers.js';

const names = (input: string) => { const tags = parseTags(input); return typeof tags === 'string' ? tags : tags.map((t) => t.name); };

it('reads tags, and sees different spellings as one', () => {
  assert.deepEqual(names(" #Pinball,  beat 'em up ,rogue-like, Roguelike,, oyun çok güzel"), ['Pinball', "beat 'em up", 'rogue-like', 'oyun çok güzel']);
  assert.deepEqual(names(''), []);
  assert.match(names('a,b,c,d,e,f') as string, /5 tags at most/);
  assert.match(names('x'.repeat(31)) as string, /30 characters/);
  for (const bad of ['<b>', '!!!']) assert.match(names(bad) as string, /is not a tag/);
});

it('shows tags on the game, finds games by them, and lets the admin take one off', async (t) => {
  const site = await startSite(t);
  const [owner, other, admin, guest] = [site.visitor(), site.visitor(), site.visitor(), site.visitor()];
  await owner.signIn('a@example.com', 'mudlark');
  await other.signIn('c@example.com', 'somebody');
  await admin.signIn('boss@example.com', 'the_boss');
  const add = (title: string) => createGame(site.db, 1, { title, summary: 'A game.', about: '', genreId: 1, links: [{ store: 'itch', url: 'https://x.itch.io/y' }], platforms: [], groups: [], testers: null } as unknown as Parameters<typeof createGame>[2], []); // without tags, as from an old draft
  const [one, two] = [add('Tin Harbor'), add('Night Bus')];
  const edit = (slug: string, title: string, tags: string) => owner.post(`/games/${slug}/edit`, { title, url: 'https://x.itch.io/y', genre: '1', summary: 'A game.', tags });
  await edit(one, 'Tin Harbor', 'Rogue-like, Ducks & Co');
  await edit(two, 'Night Bus', 'ROGUELIKE, ducks & co, late night');

  const page = (await guest.get(`/games/${two}`)).body;
  assert.match(page, /href="\/games\?tag=roguelike">roguelike<[\s\S]*href="\/games\?tag=ducksco">Ducks &amp; Co<[\s\S]*>late night</); // everybody sees one spelling
  const both = (await guest.get('/games?tag=roguelike')).body;
  assert.match(both, /2 games tagged roguelike/);
  assert.match((await guest.get('/games?tag=latenight')).body, /1 game tagged late night/);
  assert.match((await guest.get('/games?q=ducks')).body, /2 games/);
  assert.match((await guest.get('/games?tag=%3Cb%3Enothing')).body, /0 games tagged bnothing/);
  const form = (await owner.get(`/games/${two}/edit`)).body;
  assert.match(form, /name="tags"[^>]*value="roguelike, Ducks &amp; Co, late night"/);
  assert.match(form, /<option value="late night">/);
  const refused = await edit(two, 'Night Bus', 'a,b,c,d,e,f');
  assert.equal(refused.status, 400);
  assert.match(refused.body, /5 tags at most/);

  for (const who of [guest, other, owner]) assert.equal((await who.post(`/games/${two}/tags/latenight/remove`)).status, 404);
  assert.equal((await admin.post(`/games/${two}/tags/latenight/remove`)).status, 303);
  assert.doesNotMatch((await guest.get(`/games/${two}`)).body, /late night/);
  await edit(two, 'Night Bus', '');
  assert.equal(site.db.prepare('SELECT count(*) FROM game_tags').pluck().get(), 2);
});
