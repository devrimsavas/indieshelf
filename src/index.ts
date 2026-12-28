import 'dotenv/config';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { createMailer } from './mailer.js';
import { createServer } from './server.js';

const config = loadConfig();
const db = openDb(config.dataDir);
const server = createServer(db, config, createMailer(config)).listen(config.port, (error?: Error) => {
  if (error) throw error;
  console.log(`Indie Shelf is running on http://localhost:${config.port}`);
});

// Finish open requests and close the database cleanly when Docker or Ctrl+C stops the app.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => { db.close(); process.exit(0); });
    server.closeIdleConnections();
  });
}
