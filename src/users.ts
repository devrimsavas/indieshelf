// Accounts, sign-in links and sessions.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DB } from './db.js';
import { autoName, checkName, cleanName, nameKey } from './names.js';

export interface User { id: number; email: string; name: string; slug: string; role: 'user' | 'admin' }

const LINK_MINUTES = 15;
export const SESSION_DAYS = 30;
const COLUMNS = 'id, email, name, slug, role';

export const secret = (): string => randomBytes(32).toString('base64url');
// Secrets are long and random, so one fast hash is enough. (Passwords would need a slow one.)
export const hash = (value: string): string => createHash('sha256').update(value).digest('hex');
const now = (): string => new Date().toISOString();
const later = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString();

export function isBlocked(db: DB, email: string): boolean {
  return db.prepare('SELECT 1 FROM users WHERE email = ? AND blocked_at IS NOT NULL').get(email) !== undefined;
}

/** Stores a one-time token and returns it. The name is only used if the account does not exist yet. */
export function createLoginToken(db: DB, email: string, name: string, draftHash: string | null = null): string {
  const token = secret();
  db.prepare('DELETE FROM login_tokens WHERE expires_at <= ?').run(now());
  db.prepare('INSERT INTO login_tokens (token_hash, email, name, expires_at, draft_hash) VALUES (?, ?, ?, ?, ?)')
    .run(hash(token), email, cleanName(name) || null, later(LINK_MINUTES), draftHash);
  return token;
}

/** Notes that someone asked for a link. Forgotten after 30 days. */
export function noteLoginRequest(db: DB, email: string, sent: boolean): void {
  db.prepare('DELETE FROM login_requests WHERE asked_at <= ?').run(later(-30 * 24 * 60));
  db.prepare(`INSERT INTO login_requests (email, asked_at, sent) VALUES (?, ?, ?)
    ON CONFLICT (email) DO UPDATE SET asked_at = excluded.asked_at, sent = excluded.sent, times = times + 1`).run(email, now(), sent ? 1 : 0);
}

export function isTokenValid(db: DB, token: string): boolean {
  return db.prepare('SELECT 1 FROM login_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?').get(hash(token), now()) !== undefined;
}

/** Uses up the token and opens a session. Creates the account on the first sign-in. */
export function signIn(db: DB, token: string, adminEmail: string): { sessionId: string; isNew: boolean; userId: number; draftHash: string | null } | null {
  return db.transaction(() => {
    const row = db.prepare('UPDATE login_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING email, name, draft_hash')
      .get(now(), hash(token), now()) as { email: string; name: string | null; draft_hash: string | null } | undefined;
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

    return { sessionId: openSession(db, Number(id)), isNew, userId: Number(id), draftHash: row.draft_hash };
  }).immediate();
}

function openSession(db: DB, userId: number): string {
  const sessionId = secret();
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now());
  db.prepare('INSERT INTO sessions (id_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(hash(sessionId), userId, now(), later(SESSION_DAYS * 24 * 60));
  return sessionId;
}

/** Signs the admin in with a password, so the site can still be managed when no email gets through. */
export function signInAdmin(db: DB, email: string, password: string, admin: { email: string; password: string }): string | null {
  const same = (a: string, b: string): boolean => timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));
  const right = [same(email, admin.email), same(password, admin.password)];
  if (!admin.email || !admin.password || right.includes(false)) return null;
  return db.transaction(() => {
    let id = db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(admin.email) as number | bigint | undefined;
    if (id === undefined) {
      const name = autoName(db);
      id = db.prepare('INSERT INTO users (email, name, name_key, slug, created_at) VALUES (?, ?, ?, ?, ?)').run(admin.email, name, nameKey(name), nameKey(name), now()).lastInsertRowid;
    }
    db.prepare("UPDATE users SET last_login = ?, role = 'admin' WHERE id = ?").run(now(), id);
    return openSession(db, Number(id));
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

/** Deletes the account with everything in it. Returns the picture files that are no longer needed. */
export function deleteUser(db: DB, user: User): string[] {
  return db.transaction(() => {
    const files = db.prepare('SELECT s.file FROM screenshots s JOIN games g ON g.id = s.game_id WHERE g.user_id = ?').pluck().all(user.id) as string[];
    db.prepare('DELETE FROM login_tokens WHERE email = ?').run(user.email);
    db.prepare('DELETE FROM login_requests WHERE email = ?').run(user.email);
    db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    return files;
  })();
}
