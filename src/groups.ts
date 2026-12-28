// Facebook and Instagram groups and pages: where games are shared, and which ones share Indie Shelf.
import type { DB } from './db.js';
import { fold, slugify } from './text.js';

export interface SocialGroup { id: number; name: string; slug: string; url: string | null; about: string; emblem: string | null; listed: boolean; games: number }
export interface GroupRequest {
  id: number; name: string; url: string; about: string; emblem: string | null; post_url: string; status: 'pending' | 'approved' | 'rejected'; reject_reason: string | null; created_at: string;
}
export interface GroupRequestInput { name: string; url: string; about: string; postUrl: string; emblem: string | null }

export const GROUP_REASONS = ['The post could not be found', 'This is not about games', 'The address does not work', 'The emblem cannot be shown here'] as const;
const now = (): string => new Date().toISOString();

/** An address on Facebook or Instagram, or null. Works with or without https:// in front. */
export function socialLink(input: string): URL | null {
  const url = URL.parse(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password || url.port || url.href.length > 500) return null;
  const host = url.hostname.replace(/^(www|m|web|mbasic)\./, '');
  if ((host !== 'facebook.com' && host !== 'instagram.com') || url.pathname === '/') return null;
  url.protocol = 'https:';
  url.hostname = `www.${host}`;
  return url;
}

/** The one way we write the address of a group, so the same group is always recognised. */
export function groupAddress(input: string): { name: string; url: string } | null {
  const link = socialLink(input);
  if (!link) return null;
  const id = link.pathname === '/profile.php' ? link.searchParams.get('id') : null;
  const name = link.hostname.slice(4) + link.pathname.replace(/\/+$/, '') + (id && /^\d+$/.test(id) ? `?id=${id}` : '');
  return { name, url: `https://www.${name}` };
}

export const platformOf = (url: string): string => (url.includes('instagram.com/') ? 'Instagram' : 'Facebook');

/** Groups on the list, and groups that at least one visible game is shared in. In alphabetical order. */
export function allGroups(db: DB): SocialGroup[] {
  const rows = db.prepare(`SELECT s.id, s.name, s.slug, s.url, s.about, s.emblem, s.listed_at IS NOT NULL AS listed,
      (SELECT count(*) FROM game_groups gg JOIN public_games g ON g.id = gg.game_id WHERE gg.group_id = s.id) AS games
    FROM social_groups s ORDER BY s.name_key`).all() as (Omit<SocialGroup, 'listed'> & { listed: number })[];
  return rows.map((g) => ({ ...g, listed: Boolean(g.listed) })).filter((g) => g.listed || g.games > 0);
}

/** Some groups for the front page. In a new order every time, so no group is above the others. */
export function frontGroups(db: DB, limit = 8): { groups: SocialGroup[]; moreGroups: boolean } {
  const groups = db.prepare('SELECT id, name, url, emblem FROM social_groups WHERE listed_at IS NOT NULL ORDER BY random() LIMIT ?').all(limit + 1) as SocialGroup[];
  return { groups: groups.slice(0, limit), moreGroups: groups.length > limit };
}
export const hasGroups = (db: DB): boolean => db.prepare('SELECT 1 FROM social_groups WHERE listed_at IS NOT NULL LIMIT 1').get() !== undefined;

/** Two letters for a group without an emblem. */
export const initials = (name: string): string => (name.match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 2).map((w) => [...w][0]!.toUpperCase()).join('');

export function freeGroupSlug(db: DB, name: string): string {
  const base = slugify(name) || 'group';
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!db.prepare('SELECT 1 FROM social_groups WHERE slug = ?').get(slug)) return slug;
  }
}

/** The id of a group that a game is shared in. It is added when nobody mentioned it before. */
export function findOrAddGroup(db: DB, group: { name: string; key: string; url: string | null }): number {
  const known = db.prepare('SELECT id FROM social_groups WHERE name_key = ? OR url = ? COLLATE NOCASE ORDER BY listed_at IS NULL').pluck().get(group.key, group.url) as number | undefined;
  return known ?? Number(db.prepare('INSERT INTO social_groups (name, name_key, slug, url) VALUES (?, ?, ?, ?)')
    .run(group.name, group.key, freeGroupSlug(db, group.name), group.url).lastInsertRowid);
}

export const ownRequests = (db: DB, userId: number) =>
  db.prepare('SELECT id, name, url, about, emblem, post_url, status, reject_reason, created_at FROM group_requests WHERE user_id = ? ORDER BY id DESC').all(userId) as GroupRequest[];

export function addRequest(db: DB, userId: number, r: GroupRequestInput): void {
  db.prepare('INSERT INTO group_requests (user_id, name, url, about, post_url, emblem, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(userId, r.name, r.url, r.about, r.postUrl, r.emblem, now());
}

/** Puts the group on the list. If games already mention it, by name or by address, they are joined to this one. */
export function approveRequest(db: DB, id: number): boolean {
  return db.transaction(() => {
    const r = db.prepare("SELECT * FROM group_requests WHERE id = ? AND status = 'pending'").get(id) as GroupRequest | undefined;
    if (!r) return false;
    const key = fold(r.name);
    const groupId = findOrAddGroup(db, { name: r.name, key, url: r.url });
    const same = db.prepare('SELECT id FROM social_groups WHERE (name_key = ? OR url = ? COLLATE NOCASE) AND id <> ?').pluck().all(key, r.url, groupId) as number[];
    for (const other of same) {
      db.prepare('UPDATE OR IGNORE game_groups SET group_id = ? WHERE group_id = ?').run(groupId, other);
      db.prepare('UPDATE group_requests SET group_id = ? WHERE group_id = ?').run(groupId, other);
      db.prepare('DELETE FROM social_groups WHERE id = ?').run(other);
    }
    db.prepare('UPDATE social_groups SET name = ?, name_key = ?, url = ?, about = ?, emblem = coalesce(?, emblem), listed_at = coalesce(listed_at, ?) WHERE id = ?').run(r.name, key, r.url, r.about, r.emblem, now(), groupId);
    db.prepare("UPDATE group_requests SET status = 'approved', reject_reason = NULL, reviewed_at = ?, group_id = ? WHERE id = ?").run(now(), groupId, id);
    return true;
  })();
}

/** Takes a decision back: the request waits again, and its group leaves the list. */
export function reopenRequest(db: DB, id: number): boolean {
  return db.transaction(() => {
    db.prepare("UPDATE social_groups SET listed_at = NULL, emblem = NULL WHERE id = (SELECT group_id FROM group_requests WHERE id = ? AND status = 'approved')").run(id);
    return db.prepare("UPDATE group_requests SET status = 'pending', reject_reason = NULL, reviewed_at = NULL WHERE id = ?").run(id).changes > 0;
  })();
}
