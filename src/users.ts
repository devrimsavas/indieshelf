// Accounts, sign-in links and sessions.
import { createHash, randomBytes } from 'node:crypto';
import type { DB } from './db.js';
import { autoName, checkName, cleanName, nameKey } from './names.js';

export interface User { id: number; email: string; name: string; slug: string; role: 'user' | 'admin' }

const LINK_MINUTES = 15;
export const SESSION_DAYS = 30;
const COLUMNS = 'id, email, name, slug, role';

const secret = (): string => randomBytes(32).toString('base64url');
// Secrets are long and random, so one fast hash is enough. (Passwords would need a slow one.)
const hash = (value: string): string => createHash('sha256').update(value).digest('hex');
const now = (): string => new Date().toISOString();
const later = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString();

export function isBlocked(db: DB, email: string): boolean {
  return db.prepare('SELECT 1 FROM users WHERE email = ? AND blocked_at IS NOT NULL').get(email) !== undefined;
}

/** Stores a one-time token and returns it. The name is only used if the account does not exist yet. */
export function createLoginToken(db: DB, email: string, name: string): string {
  const token = secret();
  db.prepare('DELETE FROM login_tokens WHERE expires_at <= ?').run(now());
  db.prepare('INSERT INTO login_tokens (token_hash, email, name, expires_at) VALUES (?, ?, ?, ?)')
    .run(hash(token), email, cleanName(name) || null, later(LINK_MINUTES));
  return token;
}

export function isTokenValid(db: DB, token: string): boolean {
  return db.prepare('SELECT 1 FROM login_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?').get(hash(token), now()) !== undefined;
}

/** Uses up the token and opens a session. Creates the account on the first sign-in. */
export function signIn(db: DB, token: string, adminEmail: string): { sessionId: string; isNew: boolean } | null {
  return db.transaction(() => {
    const row = db.prepare('UPDATE login_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING email, name')
      .get(now(), hash(token), now()) as { email: string; name: string | null } | undefined;
    if (!row || isBlocked(db, row.email)) return null;

    let id = db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(row.email) as number | bigint | undefined;
    const isNew = id === undefined;
    if (id === undefined) {
      // Someone else may have taken the name since the link was sent.
      const name = row.name && checkName(db, row.name).ok ? row.name : autoName(db);
      id = db.prepare('INSERT INTO users (email, name, name_key, slug, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(row.email, name, nameKey(name), nameKey(name), now()).lastInsertRowid;
    }
    db.prepare('UPDATE users SET last_login = ?, role = ? WHERE id = ?').run(now(), row.email === adminEmail ? 'admin' : 'user', id);

    const sessionId = secret();
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now());
    db.prepare('INSERT INTO sessions (id_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(hash(sessionId), id, now(), later(SESSION_DAYS * 24 * 60));
    return { sessionId, isNew };
  }).immediate();
}

/** The user behind a session cookie. A blocked user is signed out everywhere. */
export function sessionUser(db: DB, sessionId: string): User | undefined {
  return db.prepare(`SELECT ${COLUMNS} FROM users WHERE blocked_at IS NULL
    AND id = (SELECT user_id FROM sessions WHERE id_hash = ? AND expires_at > ?)`).get(hash(sessionId), now()) as User | undefined;
}

export function endSession(db: DB, sessionId: string): void {
  db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(hash(sessionId));
}

export function renameUser(db: DB, userId: number, input: string) {
  const check = checkName(db, input, userId);
  const name = cleanName(input);
  if (check.ok) db.prepare('UPDATE users SET name = ?, name_key = ?, slug = ? WHERE id = ?').run(name, nameKey(name), nameKey(name), userId);
  return check;
}

export function deleteUser(db: DB, user: User): void {
  db.transaction(() => {
    db.prepare('DELETE FROM login_tokens WHERE email = ?').run(user.email);
    db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
  })();
}
