// Rules for the public name of a user: a real name or a nickname.
import { randomInt } from 'node:crypto';
import type { DB } from './db.js';

export const NAME_MIN = 6;
export const NAME_MAX = 24;

const RESERVED = new Set(['administrator', 'indieshelf', 'indie_shelf', 'moderator', 'support', 'webmaster', 'official']);

export interface NameCheck { ok: boolean; message: string; suggestions: string[] }

export const cleanName = (name: string): string => name.normalize('NFC').trim().replace(/\s+/g, ' ');

/** Names that look the same get the same key: "Devrim X", "devrim_x" and "DEVRİM-X" clash. Also used in the address. */
export function nameKey(name: string): string {
  return cleanName(name).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ı/g, 'i').replace(/[ .-]/g, '_');
}

function isFree(db: DB, name: string, exceptUserId?: number): boolean {
  const key = nameKey(name);
  if (RESERVED.has(key)) return false;
  const owner = db.prepare('SELECT id FROM users WHERE name_key = ?').pluck().get(key);
  return owner === undefined || owner === exceptUserId;
}

export function checkName(db: DB, input: string, exceptUserId?: number): NameCheck {
  const name = cleanName(input);
  const length = [...name].length;
  const no = (message: string, suggestions: string[] = []): NameCheck => ({ ok: false, message, suggestions });
  if (!/^[\p{L}\p{M}\p{N}_ .-]*$/u.test(name)) return no('Use letters, numbers, spaces and _ . - only.');
  if (length < NAME_MIN) return no(`Too short: ${length} of ${NAME_MIN} characters.`);
  if (length > NAME_MAX) return no(`Too long: ${length} characters, the limit is ${NAME_MAX}.`);
  if (!/\p{L}/u.test(name)) return no('Use at least one letter.');
  if (!isFree(db, name, exceptUserId)) return no(`"${name}" is already taken.`, suggestNames(db, name));
  return { ok: true, message: `"${name}" is free.`, suggestions: [] };
}

/** Up to four free names close to the one that is taken. */
export function suggestNames(db: DB, input: string): string[] {
  const base = [...cleanName(input)].slice(0, NAME_MAX - 6).join('').trimEnd();
  const found: string[] = [];
  const tryName = (name: string): void => { if (found.length < 4 && isFree(db, name)) found.push(name); };
  for (const ending of ['_x', '_dev', '_games']) tryName(base + ending);
  for (let n = 1; found.length < 4 && n < 1000; n++) tryName(base + n);
  return found;
}

/** A name for people who leave the field empty. */
export function autoName(db: DB): string {
  for (;;) {
    const name = `developer${randomInt(100_000, 1_000_000)}`;
    if (isFree(db, name)) return name;
  }
}
