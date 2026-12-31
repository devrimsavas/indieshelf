// News for the members, written by the admin: to everybody or to one person.
// The mails go out one after another, and never so many on one day that no sign-in link could be sent any more.
import { randomBytes } from 'node:crypto';
import type { Config } from './config.js';
import type { DB } from './db.js';
import type { SendMail } from './mailer.js';
import { letterMail } from './mails.js';

/** Resend's free plan sends 100 mails a day. The rest is kept for sign-in links. */
export const LETTERS_PER_DAY = 70;
const TRIES = 3;

export interface Letter { subject: string; body: string; to: number | null }
export interface Reader { id: number; name: string }

const now = (): string => new Date().toISOString();
const NEWS = "FROM users WHERE role <> 'admin' AND blocked_at IS NULL AND news_off_at IS NULL";

/** Who gets news for everybody: all members, except those who said no and those who are blocked. */
export const newsReaders = (db: DB): number => db.prepare(`SELECT count(*) ${NEWS}`).pluck().get() as number;
/** Whom the admin can write to. A single letter also reaches somebody who does not want news. */
export const readers = (db: DB): Reader[] => db.prepare("SELECT id, name FROM users WHERE role <> 'admin' AND blocked_at IS NULL ORDER BY name_key").all() as Reader[];

/** Puts the mails in line. Null when the same letter was sent a moment ago, for example by pressing twice. */
export function sendLetter(db: DB, letter: Letter): number | null {
  return db.transaction(() => {
    const again = db.prepare('SELECT 1 FROM letters WHERE subject = ? AND body = ? AND to_user IS ? AND created_at > ?').get(letter.subject, letter.body, letter.to, new Date(Date.now() - 10 * 60_000).toISOString());
    if (again) return null;
    const id = db.prepare('INSERT INTO letters (subject, body, to_user, created_at) VALUES (?, ?, ?, ?)').run(letter.subject, letter.body, letter.to, now()).lastInsertRowid;
    return letter.to === null
      ? db.prepare(`INSERT INTO letter_mails (letter_id, user_id) SELECT ?, id ${NEWS}`).run(id).changes
      : db.prepare("INSERT INTO letter_mails (letter_id, user_id) SELECT ?, id FROM users WHERE id = ? AND role <> 'admin' AND blocked_at IS NULL").run(id, letter.to).changes;
  })();
}

/** The secret in the link that stops the news. Made the first time somebody gets a mail with it. */
export function newsKey(db: DB, userId: number): string {
  return db.prepare('UPDATE users SET news_key = coalesce(news_key, ?) WHERE id = ? RETURNING news_key').pluck().get(randomBytes(16).toString('hex'), userId) as string;
}
export const setNews = (db: DB, key: string, on: boolean): boolean => db.prepare('UPDATE users SET news_off_at = ? WHERE news_key = ?').run(on ? null : now(), key).changes > 0;

/** Sends what is waiting. Whoever stopped the news or was blocked in the meantime gets nothing. */
export function letterPost(db: DB, config: Config, sendMail: SendMail, pause = 700): () => Promise<void> {
  let busy = false;
  return async () => {
    if (busy) return;
    busy = true;
    try {
      const tried = new Set<string>(); // each mail once per round, so a broken address does not hold up the others
      for (;;) {
        const today = db.prepare('SELECT count(*) FROM letter_mails WHERE sent_at > ?').pluck().get(new Date(Date.now() - 86_400_000).toISOString()) as number;
        if (today >= LETTERS_PER_DAY) return;
        const next = (db.prepare(`SELECT m.letter_id, m.user_id, l.subject, l.body, l.to_user, u.email, u.name FROM letter_mails m JOIN letters l ON l.id = m.letter_id JOIN users u ON u.id = m.user_id
          WHERE m.sent_at IS NULL AND m.tries < ? AND u.blocked_at IS NULL AND (l.to_user IS NOT NULL OR u.news_off_at IS NULL) ORDER BY m.letter_id, m.user_id`).all(TRIES) as { letter_id: number; user_id: number; subject: string; body: string; to_user: number | null; email: string; name: string }[])
          .find((m) => !tried.has(`${m.letter_id}.${m.user_id}`));
        if (!next) return;
        tried.add(`${next.letter_id}.${next.user_id}`);
        const mark = db.prepare('UPDATE letter_mails SET sent_at = ?, tries = tries + 1 WHERE letter_id = ? AND user_id = ?');
        mark.run(now(), next.letter_id, next.user_id); // first, so a restart in between can never send it twice
        try {
          await sendMail(letterMail(config, next, next, next.to_user === null ? newsKey(db, next.user_id) : null));
        } catch (e) {
          console.error('[mail]', e);
          db.prepare('UPDATE letter_mails SET sent_at = NULL WHERE letter_id = ? AND user_id = ?').run(next.letter_id, next.user_id);
        }
        await new Promise((ok) => setTimeout(ok, pause));
      }
    } finally { busy = false; }
  };
}

export const sentLetters = (db: DB): unknown[] => db.prepare(`SELECT l.id, l.subject, l.body, l.created_at, l.to_user, u.name AS reader,
    count(m.sent_at) AS sent, count(CASE WHEN m.sent_at IS NULL AND m.tries >= ${TRIES} THEN 1 END) AS failed,
    count(CASE WHEN m.user_id IS NOT NULL AND m.sent_at IS NULL AND m.tries < ${TRIES} AND x.blocked_at IS NULL AND (l.to_user IS NOT NULL OR x.news_off_at IS NULL) THEN 1 END) AS waiting
  FROM letters l LEFT JOIN users u ON u.id = l.to_user LEFT JOIN letter_mails m ON m.letter_id = l.id LEFT JOIN users x ON x.id = m.user_id
  GROUP BY l.id ORDER BY l.id DESC LIMIT 30`).all();
