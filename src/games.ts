// Everything that reads and writes games.
import { randomInt } from 'node:crypto';
import type { DB } from './db.js';
import type { GameForm, GameInput } from './gameForm.js';
import { findOrAddGroup } from './groups.js';
import { ENGINES, plannedFor, type Sort } from './labels.js';
import type { Picture } from './pictures.js';
import { isTesting, setTesting, testingSince } from './testing.js';
import { tagsOf, writeTags } from './tags.js';
import { fold, slugify } from './text.js';
import { hash, secret } from './users.js';

export interface GameCard {
  id: number; slug: string; title: string; summary: string; price_type: string | null; dev_status: string | null; planned_release: string | null; created_at: string;
  genre: string; creator: string; creator_slug: string; platforms: string[]; picture: string | null; waiting: boolean; rejected: boolean; saved: boolean; testing: boolean; test_note: string; away_at: string | null;
}
export interface Shot { id: number; file: string; width: number; height: number; status: 'pending' | 'approved' | 'rejected'; reject_reason: string | null; replaces_id: number | null }
export interface Filters { q?: string; genre?: string; platform?: string; price?: string; store?: string; status?: string; session?: string; engine?: string; creator?: string; group?: string; tag?: string; since?: string }
export interface GameRow {
  id: number; user_id: number; genre_id: number; slug: string; title: string; summary: string; about: string; dev_status: string | null; price_type: string | null;
  engine: string | null; language: string | null; release_date: string | null; planned_release: string | null; video: string | null; session_length: string | null; rights: string | null; rights_holder: string | null; testers_wanted_at: string | null; test_note: string; test_url: string | null; created_at: string; hidden_at: string | null; away_at: string | null; genre: string; genre_slug: string; creator: string; creator_slug: string;
}

export const PER_PAGE = 24;
const now = (): string => new Date().toISOString();

const cardSql = (games: string, pictures: string): string => `
  SELECT g.id, g.slug, g.title, g.summary, g.price_type, g.dev_status, g.planned_release, g.created_at, g.testers_wanted_at, g.test_note, g.away_at, gr.name AS genre, u.name AS creator, u.slug AS creator_slug,
    (SELECT group_concat(platform) FROM game_platforms WHERE game_id = g.id) AS platforms,
    (SELECT file FROM ${pictures} WHERE game_id = g.id ORDER BY position, id LIMIT 1) AS picture,
    EXISTS (SELECT 1 FROM screenshots WHERE game_id = g.id AND status = 'pending') AS waiting,
    EXISTS (SELECT 1 FROM current_screenshots WHERE game_id = g.id AND status = 'rejected') AS rejected,
    EXISTS (SELECT 1 FROM saved_games WHERE game_id = g.id AND user_id = @viewer) AS saved
  FROM ${games} g JOIN users u ON u.id = g.user_id JOIN genres gr ON gr.id = g.genre_id`;
const PUBLIC_CARD = cardSql('public_games', 'public_screenshots');
const OWN_CARD = cardSql('games', 'current_screenshots');

function cards(db: DB, sql: string, params: Record<string, unknown>): GameCard[] {
  return (db.prepare(sql).all(params) as (Omit<GameCard, 'platforms' | 'testing'> & { platforms: string | null; testers_wanted_at: string | null })[])
    .map((c) => ({ ...c, platforms: c.platforms?.split(',') ?? [], waiting: Boolean(c.waiting), rejected: Boolean(c.rejected), saved: Boolean(c.saved), testing: isTesting(c.testers_wanted_at) }));
}

export const genres = (db: DB) => db.prepare("SELECT id, slug, name FROM genres ORDER BY slug = 'other', name").all() as { id: number; slug: string; name: string }[];
/** The well-known engines, and any other one that a game on the shelf uses. "Godot 4.3" counts as Godot. */
export function engines(db: DB): string[] {
  const used = db.prepare("SELECT DISTINCT engine FROM public_games WHERE engine <> ''").pluck().all() as string[];
  const all = new Map(ENGINES.map((e) => [fold(e), e]));
  for (const e of used) if (!ENGINES.some((known) => fold(e) === fold(known) || fold(e).startsWith(`${fold(known)} `)) && !all.has(fold(e))) all.set(fold(e), e);
  return [...all.values()].sort((a, b) => a.localeCompare(b, 'en'));
}

/**
 * Puts games in a random order that is fair to people, not only to games: first one game of every creator, then a second one of
 * everybody who has more, and so on. So nobody fills the top by adding many. The same seed always gives the same order.
 */
export function shuffle<T extends { id: number; user_id: number }>(games: T[], seed: string): T[] {
  const lots = games.map((game) => ({ game, lot: hash(`${seed} ${game.id}`), round: 0 })).sort((a, b) => (a.lot < b.lot ? -1 : 1));
  const rounds = new Map<number, number>();
  for (const l of lots) {
    l.round = rounds.get(l.game.user_id) ?? 0;
    rounds.set(l.game.user_id, l.round + 1);
  }
  return lots.sort((a, b) => a.round - b.round).map((l) => l.game); // sort() keeps the drawn order inside a round
}
/** The cards of these games, in this order. */
function cardsOf(db: DB, viewer: number, ids: number[]): GameCard[] {
  const found = new Map(cards(db, `${PUBLIC_CARD} WHERE g.id IN (SELECT value FROM json_each(@ids))`, { viewer, ids: JSON.stringify(ids) }).map((c) => [c.id, c]));
  return ids.flatMap((id) => found.get(id) ?? []);
}
type Owned = { id: number; user_id: number };

export function randomGames(db: DB, viewer: number, limit = 12): GameCard[] {
  const all = db.prepare('SELECT id, user_id FROM public_games').all() as Owned[];
  return cardsOf(db, viewer, shuffle(all, String(randomInt(2 ** 40))).slice(0, limit).map((g) => g.id));
}
/** The front page: the newest game of the creators who added one last, and then the rest of the shelf in random order. Unfinished games have their own page. */
export function frontPageGames(db: DB, viewer: number, seed: string, newest = 4, rest = 48): { newest: GameCard[]; rest: GameCard[] } {
  const all = db.prepare("SELECT id, user_id FROM public_games WHERE dev_status IS NOT 'in_development' ORDER BY created_at DESC, id DESC").all() as Owned[];
  const seen = new Set<number>();
  const firsts = all.filter((g) => !seen.has(g.user_id) && seen.add(g.user_id));
  const top = [...firsts, ...all.filter((g) => !firsts.includes(g))].slice(0, newest); // with few creators, their next games fill the row
  const others = shuffle(all.filter((g) => !top.includes(g)), seed).slice(0, rest);
  return { newest: cardsOf(db, viewer, top.map((g) => g.id)), rest: cardsOf(db, viewer, others.map((g) => g.id)) };
}
export const gamesInDevelopment = (db: DB, viewer: number, limit: number) => cards(db, `${PUBLIC_CARD} WHERE g.dev_status = 'in_development' ORDER BY g.created_at DESC, g.id DESC LIMIT @limit`, { viewer, limit });
export const gamesWantingTesters = (db: DB, viewer: number) => cards(db, `${PUBLIC_CARD} WHERE g.testers_wanted_at > @since ORDER BY g.testers_wanted_at DESC, g.id DESC LIMIT 200`, { viewer, since: testingSince() });
export const savedGames = (db: DB, viewer: number) => cards(db, `${PUBLIC_CARD} JOIN saved_games sg ON sg.game_id = g.id AND sg.user_id = @viewer ORDER BY sg.saved_at DESC, g.id DESC`, { viewer });
export const ownGames = (db: DB, viewer: number) => cards(db, `${OWN_CARD} WHERE g.user_id = @viewer ORDER BY g.created_at DESC, g.id DESC`, { viewer });

export function searchGames(db: DB, viewer: number, f: Filters, sort: Sort, page: number, seed: string) {
  const where: string[] = [];
  const params: Record<string, unknown> = {};
  const add = (value: string | undefined, name: string, sql: string): void => { if (value) { where.push(sql); params[name] = value; } };
  fold(f.q ?? '').split(/\s+/).filter(Boolean).slice(0, 8).forEach((word, i) => {
    add(`%${word.replace(/[\\%_]/g, '\\$&')}%`, `word${i}`, `fold(g.title || ' ' || g.summary || ' ' || g.about || ' ' || u.name || ' ' || gr.name || ' ' || coalesce((SELECT group_concat(name, ' ') FROM game_tags WHERE game_id = g.id), '')) LIKE @word${i} ESCAPE '\\'`);
  });
  add(f.genre, 'genre', 'gr.slug = @genre');
  add(f.platform, 'platform', 'EXISTS (SELECT 1 FROM game_platforms WHERE game_id = g.id AND platform = @platform)');
  add(f.price, 'price', 'g.price_type = @price');
  add(f.store, 'store', 'EXISTS (SELECT 1 FROM game_links WHERE game_id = g.id AND store = @store)');
  add(f.status, 'status', 'g.dev_status = @status');
  add(f.session, 'session', 'g.session_length = @session');
  add(f.engine && fold(f.engine), 'engine', "(fold(g.engine) = @engine OR substr(fold(g.engine), 1, length(@engine) + 1) = @engine || ' ')");
  add(f.creator, 'creator', 'u.slug = @creator');
  add(f.group, 'group', 'EXISTS (SELECT 1 FROM game_groups gg JOIN social_groups s ON s.id = gg.group_id WHERE gg.game_id = g.id AND s.slug = @group)');
  add(f.tag, 'tag', 'EXISTS (SELECT 1 FROM game_tags WHERE game_id = g.id AND key = @tag)');
  add(f.since, 'since', 'g.created_at >= @since');
  const filter = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const total = db.prepare(`SELECT count(*) FROM public_games g JOIN users u ON u.id = g.user_id JOIN genres gr ON gr.id = g.genre_id${filter}`).pluck().get(params) as number;
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const current = Math.min(Math.max(1, page), pages);
  if (sort === 'random') {
    const all = db.prepare(`SELECT g.id, g.user_id FROM public_games g JOIN users u ON u.id = g.user_id JOIN genres gr ON gr.id = g.genre_id${filter}`).all(params) as Owned[];
    const ids = shuffle(all, seed).slice((current - 1) * PER_PAGE, current * PER_PAGE).map((g) => g.id);
    return { games: cardsOf(db, viewer, ids), total, page: current, pages };
  }
  const order = { added: 'g.created_at DESC', released: 'g.release_date IS NULL, g.release_date DESC', az: 'fold(g.title)' }[sort];
  const games = cards(db, `${PUBLIC_CARD}${filter} ORDER BY ${order}, g.id DESC LIMIT @limit OFFSET @offset`, { ...params, viewer, limit: PER_PAGE, offset: (current - 1) * PER_PAGE });
  return { games, total, page: current, pages };
}

/** One game with everything on its page. The owner and the admin also get a hidden one. */
export function findGame(db: DB, slug: string, viewer?: { id: number; role: string }) {
  const game = db.prepare(`SELECT g.*, gr.name AS genre, gr.slug AS genre_slug, u.name AS creator, u.slug AS creator_slug
    FROM games g JOIN users u ON u.id = g.user_id JOIN genres gr ON gr.id = g.genre_id WHERE g.slug = ?`).get(slug) as GameRow | undefined;
  if (!game) return undefined;
  const isPublic = db.prepare('SELECT 1 FROM public_games WHERE id = ?').get(game.id) !== undefined;
  const isOwner = viewer?.id === game.user_id;
  if (!isPublic && !isOwner && viewer?.role !== 'admin') return undefined;
  return {
    ...game, isPublic, isOwner,
    saved: viewer !== undefined && db.prepare('SELECT 1 FROM saved_games WHERE user_id = ? AND game_id = ?').get(viewer.id, game.id) !== undefined,
    platforms: db.prepare('SELECT platform FROM game_platforms WHERE game_id = ?').pluck().all(game.id) as string[],
    links: db.prepare('SELECT store, url FROM game_links WHERE game_id = ? ORDER BY position').all(game.id) as { store: string; url: string }[],
    groups: db.prepare('SELECT s.name, s.slug, s.url FROM social_groups s JOIN game_groups gg ON gg.group_id = s.id WHERE gg.game_id = ? ORDER BY s.name_key').all(game.id) as { name: string; slug: string; url: string | null }[],
    tags: tagsOf(db, game.id),
    pictures: ownPictures(db, game.id),
  };
}
export type GamePage = NonNullable<ReturnType<typeof findGame>>;

export const ownPictures = (db: DB, gameId: number) =>
  db.prepare('SELECT id, file, width, height, status, reject_reason, replaces_id FROM current_screenshots WHERE game_id = ? ORDER BY position, id').all(gameId) as Shot[];

function writeDetails(db: DB, gameId: number | bigint, game: GameInput): void {
  for (const table of ['game_links', 'game_platforms', 'game_groups']) db.prepare(`DELETE FROM ${table} WHERE game_id = ?`).run(gameId);
  game.links.forEach((l, i) => db.prepare('INSERT INTO game_links (game_id, store, url, position) VALUES (?, ?, ?, ?)').run(gameId, l.store, l.url, i));
  game.platforms.forEach((p) => db.prepare('INSERT INTO game_platforms (game_id, platform) VALUES (?, ?)').run(gameId, p));
  for (const g of game.groups) db.prepare('INSERT OR IGNORE INTO game_groups (game_id, group_id) VALUES (?, ?)').run(gameId, findOrAddGroup(db, g));
  writeTags(db, gameId, game.tags ?? []); // a game filled in before there were tags has none
}

function freeSlug(db: DB, title: string): string {
  const base = slugify(title) || 'game';
  const taken = db.prepare('SELECT 1 FROM games WHERE slug = ?');
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!taken.get(slug)) return slug;
  }
}

/** Adds a game and returns its slug. It is public at once, its pictures are not. */
export function createGame(db: DB, userId: number, game: GameInput, pictures: Picture[]): string {
  return db.transaction(() => {
    const slug = freeSlug(db, game.title);
    const id = db.prepare(`INSERT INTO games (user_id, genre_id, slug, title, summary, about, dev_status, price_type, engine, language, release_date, planned_release, video, session_length, rights, rights_holder, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(userId, game.genreId, slug, game.title, game.summary, game.about, game.status, game.price, game.engine, game.language, game.releaseDate, game.planned ?? null, game.video ?? null, game.session ?? null, game.rights ?? null, game.rightsHolder ?? null, now(), now()).lastInsertRowid;
    writeDetails(db, id, game);
    setTesting(db, id, game.testers);
    pictures.forEach((p) => addPicture(db, Number(id), p));
    return slug;
  })();
}

/** The address of the game stays the same, so links that people shared keep working. */
export function updateGame(db: DB, id: number, game: GameInput): void {
  db.transaction(() => {
    db.prepare(`UPDATE games SET genre_id = ?, title = ?, summary = ?, about = ?, dev_status = ?, price_type = ?, engine = ?, language = ?, release_date = ?, planned_release = ?, video = ?, session_length = ?, rights = ?, rights_holder = ?, updated_at = ? WHERE id = ?`)
      .run(game.genreId, game.title, game.summary, game.about, game.status, game.price, game.engine, game.language, game.releaseDate, game.planned, game.video, game.session, game.rights, game.rightsHolder, now(), id);
    writeDetails(db, id, game);
    setTesting(db, id, game.testers);
  })();
}

/** Takes a game off the site, or puts it back. Nothing is deleted. */
export const setAway = (db: DB, id: number, away: boolean) => db.prepare('UPDATE games SET away_at = ? WHERE id = ?').run(away ? now() : null, id);

/** Deletes a game and returns the picture files that are no longer needed. */
export function deleteGame(db: DB, id: number): string[] {
  const files = db.prepare('SELECT file FROM screenshots WHERE game_id = ?').pluck().all(id) as string[];
  db.prepare('DELETE FROM games WHERE id = ?').run(id);
  return files;
}

/** A new picture always waits for approval. A replacement takes the place of the old one once approved. */
export function addPicture(db: DB, gameId: number, picture: Picture, replaces?: number): void {
  const position = replaces
    ? db.prepare('SELECT position FROM screenshots WHERE id = ?').pluck().get(replaces)
    : db.prepare('SELECT coalesce(max(position), -1) + 1 FROM screenshots WHERE game_id = ?').pluck().get(gameId);
  db.prepare('INSERT INTO screenshots (game_id, replaces_id, file, width, height, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(gameId, replaces ?? null, picture.file, picture.width, picture.height, position, now());
}

/** Removes a picture, and the older ones it replaced, so they do not come back. */
export function removePicture(db: DB, id: number): string[] {
  return db.prepare(`DELETE FROM screenshots WHERE id IN (
    WITH RECURSIVE old(id) AS (SELECT ? UNION SELECT s.replaces_id FROM screenshots s JOIN old ON s.id = old.id WHERE s.replaces_id IS NOT NULL AND s.status = 'approved')
    SELECT id FROM old) RETURNING file`).pluck().all(id) as string[];
}

export function toForm(game: GamePage): GameForm {
  const plan = plannedFor(game.planned_release) ? game.planned_release! : ''; // a plan whose time has passed starts empty
  return {
    title: game.title, summary: game.summary, about: game.about, genre: String(game.genre_id), tags: game.tags.map((t) => t.name).join(', '), url: game.links[0]?.url ?? '', url2: game.links[1]?.url ?? '', video: game.video ?? '',
    platforms: game.platforms, price: game.price_type ?? '', status: game.dev_status ?? '', session: game.session_length ?? '', engine: game.engine ?? '', language: game.language ?? '',
    release: game.release_date ?? '', planYear: plan.slice(0, 4), planMonth: plan.slice(5), rights: game.rights ?? '', rightsHolder: game.rights_holder ?? '', groups: game.groups.map((g) => g.name).join(', '),
    testers: isTesting(game.testers_wanted_at) ? 'yes' : '', testNote: game.test_note, testUrl: game.test_url ?? '',
  };
}

export function toggleSavedGame(db: DB, userId: number, gameId: number): void {
  if (db.prepare('DELETE FROM saved_games WHERE user_id = ? AND game_id = ?').run(userId, gameId).changes) return;
  db.prepare('INSERT INTO saved_games (user_id, game_id, saved_at) VALUES (?, ?, ?)').run(userId, gameId, now());
}
export function toggleSavedCreator(db: DB, userId: number, creatorId: number): void {
  if (userId === creatorId || db.prepare('DELETE FROM saved_creators WHERE user_id = ? AND creator_id = ?').run(userId, creatorId).changes) return;
  db.prepare('INSERT INTO saved_creators (user_id, creator_id, saved_at) VALUES (?, ?, ?)').run(userId, creatorId, now());
}
export const savedCreators = (db: DB, userId: number) => db.prepare(`SELECT u.name, u.slug, (SELECT count(*) FROM public_games WHERE user_id = u.id) AS games
  FROM saved_creators sc JOIN users u ON u.id = sc.creator_id WHERE sc.user_id = ? AND u.blocked_at IS NULL ORDER BY u.name_key`).all(userId) as { name: string; slug: string; games: number }[];
export const findCreator = (db: DB, slug: string, viewer: number) => db.prepare(`SELECT id, name, slug, EXISTS (SELECT 1 FROM saved_creators WHERE user_id = ? AND creator_id = users.id) AS saved
  FROM users WHERE slug = ? AND blocked_at IS NULL`).get(viewer, slug) as { id: number; name: string; slug: string; saved: number } | undefined;

// Games filled in before signing in.
export function createDraft(db: DB, game: GameInput, pictures: Picture[]): string {
  const id = secret();
  db.prepare('INSERT INTO drafts (id_hash, form, pictures, expires_at) VALUES (?, ?, ?, ?)').run(hash(id), JSON.stringify(game), JSON.stringify(pictures), new Date(Date.now() + 86_400_000).toISOString());
  return id;
}
/** The hash of a draft that can still be published, or null. */
export function findDraft(db: DB, id: string): string | null {
  return (id && (db.prepare('SELECT id_hash FROM drafts WHERE id_hash = ? AND expires_at > ?').pluck().get(hash(id), now()) as string | undefined)) || null;
}
export function publishDraft(db: DB, idHash: string, userId: number): string | null {
  return db.transaction(() => {
    const draft = db.prepare('DELETE FROM drafts WHERE id_hash = ? AND expires_at > ? RETURNING form, pictures').get(idHash, now()) as { form: string; pictures: string } | undefined;
    return draft ? createGame(db, userId, JSON.parse(draft.form) as GameInput, JSON.parse(draft.pictures) as Picture[]) : null;
  })();
}
