// Reads and checks the "Add your game" form.
import { groupAddress } from './groups.js';
import { choice, PLATFORMS, PRICES, RIGHTS, SESSIONS, STATUSES, type Platform, type Price, type Rights, type Session, type Status, type Store } from './labels.js';
import { parseTags, type Tag } from './tags.js';
import { block, fold, line } from './text.js';

export interface GroupInput { name: string; key: string; url: string | null }
export interface GameInput {
  title: string; summary: string; about: string; genreId: number;
  links: { store: Store; url: string }[]; video: string | null;
  platforms: Platform[]; price: Price | null; status: Status | null; session: Session | null;
  engine: string | null; language: string | null; releaseDate: string | null; planned: string | null;
  rights: Rights | null; rightsHolder: string | null;
  groups: GroupInput[]; tags: Tag[];
  testers: { note: string; url: string | null } | null; // null = not looking for testers
}

/** What the form shows: exactly what was typed. */
export interface GameForm {
  title: string; summary: string; about: string; genre: string; tags: string; url: string; url2: string; video: string; platforms: string[];
  price: string; status: string; session: string; engine: string; language: string; release: string; planMonth: string; planYear: string; rights: string; rightsHolder: string; groups: string; testers: string; testNote: string; testUrl: string;
}
export type Errors = Partial<Record<keyof GameForm | 'pictures' | 'own', string>>;

export const EMPTY_FORM: GameForm = { title: '', summary: '', about: '', genre: '', tags: '', url: '', url2: '', video: '', platforms: [], price: '', status: '', session: '', engine: '', language: '', release: '', planMonth: '', planYear: '', rights: 'reserved', rightsHolder: '', groups: '', testers: '', testNote: '', testUrl: '' };
export const MAX_GROUPS = 5;
export const PLAN_YEARS = 6;

export function parseLink(input: string): { store: Store; url: string } | null {
  const url = URL.parse(input);
  if (!url || !/^https?:$/.test(url.protocol) || !url.hostname.includes('.') || url.username || url.password || url.href.length > 500) return null;
  const on = (domain: string): boolean => url.hostname === domain || url.hostname.endsWith(`.${domain}`);
  const store: Store = on('itch.io') ? 'itch' : on('steampowered.com') ? 'steam' : on('play.google.com') ? 'google_play' : on('github.com') ? 'github' : 'website';
  return { store, url: url.href };
}

/** The address of one YouTube video, always written the same way and without tracking codes. Null for anything else. */
export function parseVideo(input: string): string | null {
  const url = URL.parse(input);
  if (!url || !/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  const id = host === 'youtu.be' ? url.pathname.slice(1)
    : host === 'youtube.com' ? url.searchParams.get('v') ?? /^\/(?:shorts|live|embed)\/([^/]+)/.exec(url.pathname)?.[1]
    : null;
  return id && /^[\w-]{11}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : null;
}

/** Group names or Facebook/Instagram addresses, separated by commas. Returns a message if one is wrong. */
export function parseGroups(input: string): GroupInput[] | string {
  const groups = new Map<string, GroupInput>();
  for (const part of input.split(/[,\n]/).map(line).filter(Boolean)) {
    let name = part;
    let url: string | null = null;
    if (/^(https?:\/\/|www\.|(m\.)?(facebook|instagram)\.com\/)/i.test(part)) {
      const address = groupAddress(part);
      if (!address) return 'Only Facebook and Instagram addresses work here. For other places, write the name.';
      ({ name, url } = address);
    }
    if ([...name].length > 80) return 'A group name can be 80 characters at most.';
    if (/[<>]/.test(name) || !/[\p{L}\p{N}]/u.test(name)) return `"${name}" is not a group name.`;
    if (!groups.has(fold(name))) groups.set(fold(name), { name, key: fold(name), url });
  }
  return groups.size > MAX_GROUPS ? `You can add ${MAX_GROUPS} groups at most.` : [...groups.values()];
}

function isDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return /^(19[7-9]\d|20\d\d)-\d\d-\d\d$/.test(value) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export function readGameForm(body: Record<string, unknown>, genreIds: number[]): { form: GameForm; errors: Errors; game: GameInput } {
  const form: GameForm = {
    title: line(body.title), summary: line(body.summary), about: block(body.about), genre: line(body.genre), tags: block(body.tags),
    url: line(body.url), url2: line(body.url2), video: line(body.video),
    platforms: [body.platforms].flat().filter((p): p is string => typeof p === 'string'),
    price: line(body.price), status: line(body.status), session: line(body.session), engine: line(body.engine), language: line(body.language),
    release: line(body.release), planMonth: line(body.planMonth), planYear: line(body.planYear), rights: line(body.rights), rightsHolder: line(body.rightsHolder), groups: block(body.groups),
    testers: line(body.testers), testNote: line(body.testNote), testUrl: line(body.testUrl),
  };
  const errors: Errors = {};
  if (!form.title) errors.title = 'Write the name of your game.';
  else if (form.title.length > 100) errors.title = 'The name can be 100 characters at most.';
  if (!form.summary) errors.summary = 'Write one sentence about your game.';
  else if (form.summary.length > 120) errors.summary = 'Keep it under 120 characters.';
  if (form.about.length > 5000) errors.about = 'This can be 5000 characters at most.';
  if (!genreIds.includes(Number(form.genre))) errors.genre = 'Choose a genre.';
  if (form.engine.length > 60) errors.engine = 'Keep it under 60 characters.';
  if (form.language.length > 60) errors.language = 'Keep it under 60 characters.';
  if (form.rightsHolder.length > 80) errors.rightsHolder = 'Keep it under 80 characters.';
  if (form.release && !isDate(form.release)) errors.release = 'Enter a real date.';

  const platforms = [...new Set(form.platforms.map((p) => choice(PLATFORMS, p)).filter((p) => p !== null))];
  const status = choice(STATUSES, form.status);
  const making = status === 'in_development';
  const thisYear = new Date().getFullYear();
  if (making && form.planYear && !(/^\d{4}$/.test(form.planYear) && Number(form.planYear) >= thisYear && Number(form.planYear) <= thisYear + PLAN_YEARS)) errors.planYear = 'Choose a year from the list.';
  if (making && form.planMonth && !/^(0[1-9]|1[0-2])$/.test(form.planMonth)) errors.planYear = 'Choose a month from the list.';
  if (making && form.planMonth && !form.planYear) errors.planYear = 'Choose the year too.';

  // A game that is still being made may not be anywhere yet.
  const first = form.url ? parseLink(form.url) : null;
  const second = form.url2 ? parseLink(form.url2) : null;
  if (!first && !(making && !form.url)) errors.url = 'Enter the full address, starting with https://';
  if (form.url2 && !second) errors.url2 = 'Enter the full address, starting with https://';
  if (first && second && first.url === second.url) errors.url2 = 'This is the same address as the first one.';
  const video = form.video ? parseVideo(form.video) : null;
  if (form.video && !video) errors.video = 'Enter the address of one video on YouTube, starting with https://';
  const testLink = form.testers && form.testUrl ? parseLink(form.testUrl) : null;
  if (form.testers && form.testUrl && !testLink) errors.testUrl = 'Enter the full address, starting with https://';
  if (form.testers && !form.url && !form.url2 && !form.testUrl) errors.testUrl = 'Testers need a link to get the game.';
  if (form.testers && form.testNote.length > 200) errors.testNote = 'Keep it under 200 characters.';
  const groups = parseGroups(form.groups);
  if (typeof groups === 'string') errors.groups = groups;
  const tags = parseTags(form.tags);
  if (typeof tags === 'string') errors.tags = tags;

  return {
    form, errors,
    game: {
      title: form.title, summary: form.summary, about: form.about, genreId: Number(form.genre),
      links: [first, second].filter((l) => l !== null), video,
      platforms, price: choice(PRICES, form.price), status, session: choice(SESSIONS, form.session),
      engine: form.engine || null, language: form.language || null, releaseDate: (!making && form.release) || null,
      planned: making && form.planYear ? form.planYear + (form.planMonth && `-${form.planMonth}`) : null,
      rights: choice(RIGHTS, form.rights), rightsHolder: form.rightsHolder || null,
      groups: typeof groups === 'string' ? [] : groups, tags: typeof tags === 'string' ? [] : tags,
      testers: form.testers ? { note: form.testNote, url: testLink?.url ?? null } : null,
    },
  };
}
