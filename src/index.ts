import 'dotenv/config';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { letterPost } from './letters.js';
import { createMailer } from './mailer.js';
import { PictureStore } from './pictures.js';
import { createServer } from './server.js';

const config = loadConfig();
const db = openDb(config.dataDir);
const pictures = new PictureStore(config.dataDir);
pictures.cleanUp(db);
setInterval(() => pictures.cleanUp(db), 6 * 3_600_000).unref();

const sendMail = createMailer(config);
// Letters that were waiting for a new day, or for a restart.
const post = letterPost(db, config, sendMail);
void post();
setInterval(() => void post(), 15 * 60_000).unref();

const server = createServer(db, config, sendMail, pictures, post).listen(config.port, (error?: Error) => {
  if (error) throw error;
  console.log(`Indie Shelf is running on http://localhost:${config.port}`);
});

// Finish open requests and close the database cleanly when Docker or Ctrl+C stops the app.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => { db.close(); process.exit(0); });
    server.closeIdleConnections();
    setTimeout(() => server.closeAllConnections(), 1000); // open premiere pages never end by themselves, and connect again by themselves
  });
}
