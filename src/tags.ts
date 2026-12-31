// Tags: a few words the creator picks to describe a game, next to its one genre.
import type { DB } from './db.js';
import { fold, line } from './text.js';

export interface Tag { name: string; key: string }
export const MAX_TAGS = 5;
const MAX_LENGTH = 30;

/** Offered while typing, so people write the same tag in the same way. Any other one is fine too. */
const COMMON = ['2D', '3D', 'arcade', 'atmospheric', "beat 'em up", 'board game', 'bubble shooter', 'building', 'bullet hell', 'casual', 'co-op', 'cozy', 'deckbuilder', 'detective', 'difficult', 'dungeon crawler', 'exploration', 'family', 'fantasy', 'first person',
  'funny', 'game jam', 'hand-drawn', 'historical', 'local multiplayer', 'match three', 'medieval', 'merge', 'metroidvania', 'multiplayer', 'music', 'mystery', 'open world', 'parody', 'physics', 'pinball', 'pixel art', 'point and click', 'relaxing', 'remake', 'roguelike', 'sandbox', 'sci-fi',
  'short', 'single player', 'space', 'stealth', 'story', 'text-based', 'tower defense', 'turn-based', 'typing', 'VR', 'word game', 'zombies'];

/** What makes two tags the same: "Rogue-like", "rogue like" and "roguelike" are one tag. */
export const tagKey = (name: string): string => fold(name).replace(/[^\p{L}\p{N}]+/gu, '');

/** Tags separated by commas. Returns a message if one is wrong. */
export function parseTags(input: string): Tag[] | string {
  const tags = new Map<string, Tag>();
  for (const name of input.split(/[,\n]/).map((t) => line(t).replace(/^#+\s*/, '')).filter(Boolean)) {
    const key = tagKey(name);
    if (!key || /[<>]/.test(name)) return `"${name}" is not a tag.`;
    if ([...name].length > MAX_LENGTH) return `A tag can be ${MAX_LENGTH} characters at most.`;
    if (!tags.has(key)) tags.set(key, { name, key });
  }
  return tags.size > MAX_TAGS ? `You can add ${MAX_TAGS} tags at most.` : [...tags.values()];
}

/** The spelling that everybody sees: ours for a common tag, otherwise the one of the first game that had it. */
const spelling = (db: DB, tag: Tag): string =>
  COMMON.find((name) => tagKey(name) === tag.key) ?? (db.prepare('SELECT name FROM game_tags WHERE key = ? ORDER BY game_id LIMIT 1').pluck().get(tag.key) as string | undefined) ?? tag.name;

export function writeTags(db: DB, gameId: number | bigint, tags: Tag[]): void {
  const names = tags.map((tag) => spelling(db, tag)); // before the old ones are gone
  db.prepare('DELETE FROM game_tags WHERE game_id = ?').run(gameId);
  tags.forEach((tag, i) => db.prepare('INSERT INTO game_tags (game_id, key, name, position) VALUES (?, ?, ?, ?)').run(gameId, tag.key, names[i], i));
}

export const tagsOf = (db: DB, gameId: number) => db.prepare('SELECT key, name FROM game_tags WHERE game_id = ? ORDER BY position').all(gameId) as Tag[];
export const removeTag = (db: DB, gameId: number, key: string) => db.prepare('DELETE FROM game_tags WHERE game_id = ? AND key = ?').run(gameId, key);

/** The common tags and the ones on games that everyone can see. */
export function knownTags(db: DB): string[] {
  const used = db.prepare('SELECT DISTINCT t.name FROM game_tags t JOIN public_games g ON g.id = t.game_id').pluck().all() as string[];
  return [...new Set([...COMMON, ...used])].sort((a, b) => a.localeCompare(b, 'en'));
}
export const tagName = (db: DB, key: string): string | undefined =>
  db.prepare('SELECT t.name FROM game_tags t JOIN public_games g ON g.id = t.game_id WHERE t.key = ? LIMIT 1').pluck().get(key) as string | undefined;
