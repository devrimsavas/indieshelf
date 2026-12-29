// Takes games off the shelf for good, together with their pictures, or marks them as unfinished.
//   npm run tidy -- remove <creator> <game> <game> ...
//   npm run tidy -- unfinished <creator> <game> "New short description"
// A creator and a game are written as in their address: /games/lunar-lander is lunar-lander.
import 'dotenv/config';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { deleteGame } from './games.js';
import { PictureStore } from './pictures.js';

const [action, creator, ...rest] = process.argv.slice(2);
if (!creator || !rest.length || (action !== 'remove' && action !== 'unfinished')) {
  console.error('Use: npm run tidy -- remove <creator> <game> ...   or   npm run tidy -- unfinished <creator> <game> "New short description"');
  process.exit(1);
}
const config = loadConfig();
const db = openDb(config.dataDir);
const store = new PictureStore(config.dataDir);
const find = (slug: string) => db.prepare('SELECT g.id, g.title FROM games g JOIN users u ON u.id = g.user_id WHERE g.slug = ? AND u.slug = ?').get(slug, creator) as { id: number; title: string } | undefined;

for (const slug of action === 'remove' ? rest : rest.slice(0, 1)) {
  const game = find(slug);
  if (!game) { console.log(`Not found: ${slug}`); continue; }
  if (action === 'remove') store.remove(deleteGame(db, game.id));
  else db.prepare("UPDATE games SET dev_status = 'in_development', summary = coalesce(?, summary), updated_at = ? WHERE id = ?").run(rest[1] ?? null, new Date().toISOString(), game.id);
  console.log(`${action === 'remove' ? 'Removed' : 'Marked as unfinished'}: ${game.title}`);
}
db.close();
