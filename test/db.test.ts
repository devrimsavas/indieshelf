import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { migrate, openDb, type DB } from '../src/db.js';
import { migrations } from '../src/migrations.js';
import { createServer } from '../src/server.js';

const NOW = '2026-12-28T20:00:00.000Z';
const dirs: string[] = [];
let dir: string;
let db: DB;

beforeEach(() => {
  if (db?.open) db.close();
  dir = mkdtempSync(join(tmpdir(), 'indieshelf-'));
  dirs.push(dir);
  db = openDb(dir);
});
after(() => {
  if (db.open) db.close();
  dirs.forEach((d) => rmSync(d, { recursive: true, force: true }));
});

const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;

function addUser(name: string): number {
  return Number(db.prepare('INSERT INTO users (email, name, name_key, slug, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(`${name}@example.com`, name, name.toLowerCase(), name.toLowerCase(), NOW).lastInsertRowid);
}
function addGame(userId: number, slug: string): number {
  return Number(db.prepare('INSERT INTO games (user_id, genre_id, slug, title, summary, created_at, updated_at) VALUES (?, 1, ?, ?, ?, ?, ?)')
    .run(userId, slug, slug, 'A small game', NOW, NOW).lastInsertRowid);
}
function addPicture(gameId: number, file: string, status = 'pending'): number {
  return Number(db.prepare('INSERT INTO screenshots (game_id, file, width, height, status, created_at) VALUES (?, ?, 1280, 720, ?, ?)')
    .run(gameId, file, status, NOW).lastInsertRowid);
}

describe('migrations', () => {
  it('keeps the data when the app starts again', () => {
    addUser('mudlark');
    db.close();
    db = openDb(dir);
    assert.equal(count('users'), 1);
    assert.equal(count('genres'), 8);
    assert.equal(db.pragma('user_version', { simple: true }), migrations.length);
  });

  it('undoes a step that fails halfway', () => {
    assert.throws(() => migrate(db, [...migrations, 'CREATE TABLE half (id INTEGER); this is not sql;']));
    assert.equal(db.pragma('user_version', { simple: true }), migrations.length);
    assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'half'").get(), undefined);
  });

  it('refuses a database from a newer version of the app', () => {
    assert.throws(() => migrate(db, []), /only knows 0/);
  });
});

describe('users', () => {
  it('allows each email and each name only once', () => {
    addUser('Devrim');
    assert.throws(() => addUser('devrim'), /UNIQUE/);
    assert.throws(() => db.prepare("INSERT INTO users (email, name, name_key, slug, created_at) VALUES ('DEVRIM@example.com', 'other', 'other', 'other', ?)").run(NOW), /users\.email/);
  });

  it('removes everything a user owns when the account is deleted', () => {
    const user = addUser('mudlark');
    const game = addGame(user, 'tin-harbor');
    addPicture(game, 'a.webp');
    db.prepare("INSERT INTO game_links (game_id, store, url) VALUES (?, 'itch', 'https://mudlark.itch.io/tin-harbor')").run(game);
    db.prepare('INSERT INTO reports (game_id, message, created_at) VALUES (?, ?, ?)').run(game, 'Wrong link', NOW);
    db.prepare('DELETE FROM users WHERE id = ?').run(user);
    for (const table of ['games', 'screenshots', 'game_links', 'reports']) assert.equal(count(table), 0, table);
  });
});

describe('what visitors can see', () => {
  it('shows a new game at once, but its picture only after approval', () => {
    const picture = addPicture(addGame(addUser('mudlark'), 'tin-harbor'), 'a.webp');
    assert.equal(count('public_games'), 1);
    assert.equal(count('public_screenshots'), 0);
    db.prepare("UPDATE screenshots SET status = 'approved' WHERE id = ?").run(picture);
    assert.equal(count('public_screenshots'), 1);
  });

  it('hides a hidden game together with its approved picture', () => {
    const game = addGame(addUser('mudlark'), 'tin-harbor');
    addPicture(game, 'a.webp', 'approved');
    db.prepare('UPDATE games SET hidden_at = ? WHERE id = ?').run(NOW, game);
    assert.equal(count('public_games'), 0);
    assert.equal(count('public_screenshots'), 0);
  });

  it('hides every game of a blocked user, and only theirs', () => {
    const bad = addUser('spammer');
    addGame(bad, 'one');
    addGame(bad, 'two');
    addGame(addUser('mudlark'), 'tin-harbor');
    db.prepare('UPDATE users SET blocked_at = ? WHERE id = ?').run(NOW, bad);
    assert.deepEqual(db.prepare('SELECT slug FROM public_games').pluck().all(), ['tin-harbor']);
  });
});

describe('bad data', () => {
  it('refuses links that are not http or https', () => {
    const game = addGame(addUser('mudlark'), 'tin-harbor');
    assert.throws(() => db.prepare("INSERT INTO game_links (game_id, store, url) VALUES (?, 'website', 'javascript:alert(1)')").run(game), /CHECK/);
  });

  it('refuses to reject a picture without a reason', () => {
    const picture = addPicture(addGame(addUser('mudlark'), 'tin-harbor'), 'a.webp');
    assert.throws(() => db.prepare("UPDATE screenshots SET status = 'rejected' WHERE id = ?").run(picture), /CHECK/);
  });
});

it('GET /health answers with the number of public games', async () => {
  addGame(addUser('mudlark'), 'tin-harbor');
  const server = createServer(db).listen(0);
  try {
    await new Promise((ok) => server.once('listening', ok));
    const res = await fetch(`http://localhost:${(server.address() as AddressInfo).port}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, games: 1 });
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
