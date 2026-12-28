// Opens the SQLite database (one file on disk) and brings its schema up to date.
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { migrations } from './migrations.js';
import { fold } from './text.js';

export type DB = Database.Database;

export function openDb(dataDir: string): DB {
  mkdirSync(dataDir, { recursive: true });
  const db = new Database(join(dataDir, 'indieshelf.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.function('fold', { deterministic: true }, (value) => fold(String(value ?? '')));
  try {
    migrate(db);
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}

/** Runs the steps this database has not seen yet. A step that fails leaves no trace. */
export function migrate(db: DB, steps: string[] = migrations): void {
  const done = db.pragma('user_version', { simple: true }) as number;
  if (done > steps.length) throw new Error(`Database is at version ${done}, but this app only knows ${steps.length}`);
  steps.slice(done).forEach((sql, i) => {
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${done + i + 1}`);
    })();
  });
}
