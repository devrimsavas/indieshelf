// Fills the shelf with the games in seed/. Safe to run again: games that are there already are skipped.
//   npm run seed -- you@example.com
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { parseLink } from './gameForm.js';
import { createGame, genres } from './games.js';
import type { Platform, Status } from './labels.js';
import { autoName, checkName, nameKey } from './names.js';
import { PictureStore } from './pictures.js';

interface SeedGame {
  title: string; genre: string; summary: string; about: string; links: string[]; platforms: Platform[]; status: Status;
  engine: string | null; language: string | null; releaseDate: string | null; pictures: string[];
}

const config = loadConfig();
const email = (process.argv[2] ?? config.adminEmail).trim().toLowerCase();
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('Say whose games these are: npm run seed -- you@example.com');
  process.exit(1);
}
const db = openDb(config.dataDir);
const store = new PictureStore(config.dataDir);
const file = (name: string): URL => new URL(`../seed/${name}`, import.meta.url);

let userId = db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(email) as number | undefined;
if (userId === undefined) {
  const wanted = 'devrimsavasyilmaz';
  const name = checkName(db, wanted).ok ? wanted : autoName(db);
  userId = Number(db.prepare('INSERT INTO users (email, name, name_key, slug, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(email, name, nameKey(name), nameKey(name), new Date().toISOString()).lastInsertRowid);
}

const genreIds = new Map(genres(db).map((g) => [g.slug, g.id]));
let added = 0;
for (const g of JSON.parse(readFileSync(file('games.json'), 'utf8')) as SeedGame[]) {
  if (db.prepare('SELECT 1 FROM games WHERE title = ?').get(g.title)) continue;
  const pictures = [];
  for (const name of g.pictures) pictures.push(await store.save(readFileSync(file(`pictures/${name}`))));
  const slug = createGame(db, userId, {
    title: g.title, summary: g.summary, about: g.about, genreId: genreIds.get(g.genre)!, links: g.links.map((l) => parseLink(l)!), video: null, session: null,
    platforms: g.platforms, price: null, status: g.status, engine: g.engine, language: g.language, releaseDate: g.releaseDate, planned: null, rights: 'reserved', rightsHolder: null, groups: [], tags: [], testers: null,
  }, pictures);
  db.prepare("UPDATE screenshots SET status = 'approved', reviewed_at = ? WHERE game_id = (SELECT id FROM games WHERE slug = ?)").run(new Date().toISOString(), slug);
  added++;
}
db.close();
console.log(added ? `Added ${added} games for ${email}.` : 'All games were there already.');
