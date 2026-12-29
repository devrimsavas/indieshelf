// Takes games off the shelf for good, together with their pictures, marks one as unfinished, or takes away the links to the source code.
//   npm run tidy -- remove <creator> <game> <game> ...
//   npm run tidy -- unfinished <creator> <game> "New short description"
//   npm run tidy -- no-code <creator>
// A creator and a game are written as in their address: /games/lunar-lander is lunar-lander.
import 'dotenv/config';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { deleteGame } from './games.js';
import { PictureStore } from './pictures.js';

const [action, creator, ...rest] = process.argv.slice(2);
if (!creator || !['remove', 'unfinished', 'no-code'].includes(action!) || (action !== 'no-code' && !rest.length)) {
  console.error('How to use this is at the top of src/tidy.ts.');
  process.exit(1);
}
const config = loadConfig();
const db = openDb(config.dataDir);
const store = new PictureStore(config.dataDir);
const find = (slug: string) => db.prepare('SELECT g.id, g.title FROM games g JOIN users u ON u.id = g.user_id WHERE g.slug = ? AND u.slug = ?').get(slug, creator) as { id: number; title: string } | undefined;

if (action === 'no-code') {
  // A game keeps its last link: a page without one leads nowhere.
  const found = db.prepare(`SELECT l.id, l.url, EXISTS (SELECT 1 FROM game_links o WHERE o.game_id = l.game_id AND o.store <> 'github') AS other
    FROM game_links l JOIN games g ON g.id = l.game_id JOIN users u ON u.id = g.user_id WHERE l.store = 'github' AND u.slug = ?`).all(creator) as { id: number; url: string; other: number }[];
  for (const link of found) {
    if (link.other) db.prepare('DELETE FROM game_links WHERE id = ?').run(link.id);
    console.log(`${link.other ? 'Removed' : 'Kept, it is the only link'}: ${link.url}`);
  }
  if (!found.length) console.log('No links to source code.');
}
for (const slug of action === 'no-code' ? [] : action === 'remove' ? rest : rest.slice(0, 1)) {
  const game = find(slug);
  if (!game) { console.log(`Not found: ${slug}`); continue; }
  if (action === 'remove') store.remove(deleteGame(db, game.id));
  else db.prepare("UPDATE games SET dev_status = 'in_development', summary = coalesce(?, summary), updated_at = ? WHERE id = ?").run(rest[1] ?? null, new Date().toISOString(), game.id);
  console.log(`${action === 'remove' ? 'Removed' : 'Marked as unfinished'}: ${game.title}`);
}
db.close();
