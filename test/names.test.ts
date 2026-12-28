import assert from 'node:assert/strict';
import { it } from 'node:test';
import { openDb } from '../src/db.js';
import { autoName, checkName, nameKey } from '../src/names.js';
import { testDir } from './helpers.js';

function dbWith(t: Parameters<typeof testDir>[0], ...names: string[]) {
  const db = openDb(testDir(t));
  t.after(() => db.close());
  for (const n of names) db.prepare("INSERT INTO users (email, name, name_key, slug, created_at) VALUES (?, ?, ?, ?, '')").run(`${nameKey(n)}@example.com`, n, nameKey(n), nameKey(n));
  return db;
}

it('gives names that look the same the same key', () => {
  for (const name of ['Devrim X', 'devrim_x', 'DEVRİM-X', '  devrım.x ']) assert.equal(nameKey(name), 'devrim_x');
});

it('accepts real names and nicknames', (t) => {
  const db = dbWith(t);
  for (const name of ['devrim', 'Şule Gökçe', 'pixel_smith.99', 'Åse-Marie']) assert.equal(checkName(db, name).ok, true, name);
});

it('refuses short, long, strange and reserved names', (t) => {
  const db = dbWith(t);
  for (const name of ['', 'ali', 'x'.repeat(25), '<script>', '123456', '______', 'IndieShelf', 'moderator']) assert.equal(checkName(db, name).ok, false, name);
});

it('offers free names when one is taken', (t) => {
  const db = dbWith(t, 'devrim', 'devrim_x');
  const check = checkName(db, 'Devrim');
  assert.equal(check.ok, false);
  assert.deepEqual(check.suggestions, ['Devrim_dev', 'Devrim_games', 'Devrim1', 'Devrim2']);
  for (const name of check.suggestions) assert.equal(checkName(db, name).ok, true, name);
});

it('offers names within the limit for a long name', (t) => {
  const name = 'x'.repeat(24);
  const { suggestions } = checkName(dbWith(t, name), name);
  assert.equal(suggestions.length, 4);
  for (const s of suggestions) assert.ok(s.length <= 24, s);
});

it('makes up a name for people who give none', (t) => {
  assert.match(autoName(dbWith(t)), /^developer\d{6}$/);
});
