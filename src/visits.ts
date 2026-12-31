// Counts how often a game's page is opened and how often someone goes on to the game itself.
// Only numbers per day are stored, never who it was, and only the creator of the game can see them.
import type { DB } from './db.js';

export const VISIT_KINDS = ['opened', 'went'] as const;
export type VisitKind = (typeof VISIT_KINDS)[number];
export const VISIT_DAYS = 30;

const BOT = /bot|crawl|spider|slurp|preview|externalhit|lighthouse|headless|curl|wget|python/i;
const dayOf = (time: number): string => new Date(time).toISOString().slice(0, 10);

/** Someone who opens the same page again within half an hour counts once. Who that was is only kept in memory, for that long at most. */
export function visitCounter(db: DB) {
  const seen = new Set<string>();
  setInterval(() => seen.clear(), 30 * 60_000).unref();
  return (gameId: number, kind: VisitKind, ip: string, browser: string): void => {
    const key = `${gameId} ${kind} ${ip} ${browser}`;
    if (!browser || BOT.test(browser) || seen.has(key)) return;
    seen.add(key);
    db.prepare(`INSERT INTO game_visits (game_id, day, ${kind}) VALUES (?, ?, 1) ON CONFLICT (game_id, day) DO UPDATE SET ${kind} = ${kind} + 1`).run(gameId, dayOf(Date.now()));
  };
}

export function visitsOf(db: DB, game: { id: number; user_id: number; created_at: string }) {
  const first = dayOf(Date.now() - (VISIT_DAYS - 1) * 86_400_000);
  const rows = new Map((db.prepare('SELECT day, opened, went FROM game_visits WHERE game_id = ? AND day >= ?').all(game.id, first) as { day: string; opened: number; went: number }[]).map((r) => [r.day, r]));
  const days = Array.from({ length: VISIT_DAYS }, (_, i) => {
    const day = dayOf(Date.parse(first) + i * 86_400_000);
    return rows.get(day) ?? { day, opened: 0, went: 0 };
  });
  const saved = (since: string) => db.prepare('SELECT count(*) FROM saved_games WHERE game_id = ? AND user_id <> ? AND saved_at >= ?').pluck().get(game.id, game.user_id, since) as number;
  const ever = db.prepare('SELECT coalesce(sum(opened), 0) AS opened, coalesce(sum(went), 0) AS went FROM game_visits WHERE game_id = ?').get(game.id) as { opened: number; went: number };
  const started = db.prepare('SELECT since FROM visits_started').pluck().get() as string;
  return {
    days, most: Math.max(1, ...days.map((d) => d.opened)),
    month: { opened: days.reduce((n, d) => n + d.opened, 0), went: days.reduce((n, d) => n + d.went, 0), saved: saved(first) },
    ever: { ...ever, saved: saved('') },
    since: started > game.created_at.slice(0, 10) ? started : game.created_at.slice(0, 10),
  };
}
