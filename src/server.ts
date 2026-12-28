import express, { type Express } from 'express';
import type { DB } from './db.js';

export function createServer(db: DB): Express {
  const app = express();
  app.disable('x-powered-by');

  // Used by Docker and uptime checks: answers only if the database does too.
  app.get('/health', (_req, res) => {
    const { games } = db.prepare('SELECT count(*) AS games FROM public_games').get() as { games: number };
    res.json({ ok: true, games });
  });

  return app;
}
