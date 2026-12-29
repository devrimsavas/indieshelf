// "Testers wanted": games that look for testers, and the answers that only their creator can read.
import type { DB } from './db.js';

/** What every tester is asked. Add, change or remove freely: an answer is kept together with the question it was given to. */
export const TEST_QUESTIONS: { id: string; text: string; hint?: string; choices?: string[] }[] = [
  { id: 'stopped', text: 'Where did you stop playing?', hint: 'For example: level 3, the first boss, or right after the menu' },
  { id: 'unclear', text: 'What was unclear?' },
  { id: 'nothing', text: 'Did you tap or click on something that did nothing? What was it?' },
  { id: 'broken', text: 'Did anything break or behave strangely?', hint: 'What happened, and what did you play on?' },
  { id: 'again', text: 'Would you play it again?', choices: ['Yes', 'Maybe', 'No'] },
];
export const MAX_ANSWER = 1000;
export const MAX_COMMENT = 3000;
export const TESTING_DAYS = 30;

const now = (): string => new Date().toISOString();
/** A game looks for testers for 30 days from when its creator said so. Older ones have run out. */
export const testingSince = (): string => new Date(Date.now() - TESTING_DAYS * 86_400_000).toISOString();
export const isTesting = (since: string | null): boolean => since !== null && since > testingSince();

/** Starts, changes or stops the search. One that is still running keeps its end date. */
export function setTesting(db: DB, gameId: number | bigint, wanted: { note: string; url: string | null } | null): void {
  if (!wanted) db.prepare('UPDATE games SET testers_wanted_at = NULL WHERE id = ?').run(gameId);
  else db.prepare('UPDATE games SET testers_wanted_at = CASE WHEN testers_wanted_at > ? THEN testers_wanted_at ELSE ? END, test_note = ?, test_url = ? WHERE id = ?').run(testingSince(), now(), wanted.note, wanted.url, gameId);
}
export function renewTesting(db: DB, gameId: number): void {
  db.prepare('UPDATE games SET testers_wanted_at = ? WHERE id = ?').run(now(), gameId);
}

export interface TestAnswer { id: number; name: string; answers: [question: string, answer: string][]; comment: string; created_at: string; read_at: string | null }

export function addTestAnswer(db: DB, gameId: number, userId: number | null, answer: Pick<TestAnswer, 'name' | 'answers' | 'comment'>): void {
  db.prepare('INSERT INTO test_answers (game_id, user_id, name, answers, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(gameId, userId, answer.name, JSON.stringify(answer.answers), answer.comment, now());
}

const MINE = 'a.game_id = g.id AND a.reported_at IS NULL';
export const newAnswers = (db: DB, userId: number): number =>
  db.prepare(`SELECT count(*) FROM games g JOIN test_answers a ON ${MINE} WHERE g.user_id = ? AND a.read_at IS NULL`).pluck().get(userId) as number;

/** The games of one creator that look for testers or have answers, those with new answers first. */
export function testedGames(db: DB, userId: number) {
  const games = db.prepare(`SELECT g.id, g.slug, g.title, g.testers_wanted_at, (SELECT count(*) FROM test_answers a WHERE ${MINE} AND a.read_at IS NULL) AS fresh
    FROM games g WHERE g.user_id = ? AND (g.testers_wanted_at IS NOT NULL OR EXISTS (SELECT 1 FROM test_answers a WHERE ${MINE}))
    ORDER BY fresh > 0 DESC, g.testers_wanted_at DESC, g.id DESC`).all(userId) as { id: number; slug: string; title: string; testers_wanted_at: string | null; fresh: number }[];
  const answers = db.prepare('SELECT id, name, answers, comment, created_at, read_at FROM test_answers WHERE game_id = ? AND reported_at IS NULL ORDER BY id DESC');
  return games.map((g) => ({
    ...g, testing: isTesting(g.testers_wanted_at),
    until: g.testers_wanted_at && new Date(Date.parse(g.testers_wanted_at) + TESTING_DAYS * 86_400_000).toISOString(),
    answers: (answers.all(g.id) as (Omit<TestAnswer, 'answers'> & { answers: string })[]).map((a): TestAnswer => ({ ...a, answers: JSON.parse(a.answers) as TestAnswer['answers'] })),
  }));
}
export function markAnswersRead(db: DB, userId: number): void {
  db.prepare('UPDATE test_answers SET read_at = ? WHERE read_at IS NULL AND game_id IN (SELECT id FROM games WHERE user_id = ?)').run(now(), userId);
}

/** Only the creator of the game can do this. A reported answer leaves their page and goes to the admin. */
export function deleteAnswer(db: DB, id: number, userId: number): boolean {
  return db.prepare('DELETE FROM test_answers WHERE id = ? AND reported_at IS NULL AND game_id IN (SELECT id FROM games WHERE user_id = ?)').run(id, userId).changes > 0;
}
export function reportAnswer(db: DB, id: number, userId: number): boolean {
  return db.prepare('UPDATE test_answers SET reported_at = ? WHERE id = ? AND reported_at IS NULL AND game_id IN (SELECT id FROM games WHERE user_id = ?)').run(now(), id, userId).changes > 0;
}
