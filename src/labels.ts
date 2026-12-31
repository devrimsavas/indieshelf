// The fixed choices for a game: what the database stores and what people read.
export const PLATFORMS = { web: 'Web', windows: 'Windows', mac: 'Mac', linux: 'Linux', android: 'Android', ios: 'iOS' } as const;
export const PRICES = { free: 'Free', paid: 'Paid', name_your_price: 'Name your price' } as const;
export const STATUSES = { released: 'Released', demo: 'Demo', in_development: 'In development' } as const;
export const SESSIONS = { short: 'Under 5 minutes', medium: '5 to 30 minutes', long: 'Over 30 minutes' } as const;
export const RIGHTS = { reserved: 'All rights reserved', open_source: 'Open source', creative_commons: 'Creative Commons' } as const;
export const STORES = { itch: 'itch.io', steam: 'Steam', google_play: 'Google Play', github: 'GitHub', website: 'Own website' } as const;
/** Suggested in the form and always in the filter. People can type any other engine too. */
export const ENGINES = ['Bevy', 'Construct', 'Custom engine', 'Defold', 'GameMaker', 'GDevelop', 'Godot', 'LÖVE', 'MonoGame', 'No engine', 'Phaser', 'PICO-8', 'Pygame', 'Raylib', "Ren'Py", 'RPG Maker', 'Scratch', 'Three.js', 'Unity', 'Unreal Engine'];
export const SORTS = { random: 'Random order', added: 'Recently added', released: 'Release date', az: 'Name, A to Z' } as const;
export const REJECT_REASONS = ['Not suitable for this site', 'Not a picture of the game', 'Picture belongs to someone else', 'Too small or unreadable'] as const;
export const FEEDBACK_KINDS = { idea: 'An idea', problem: 'Something is broken', other: 'Something else' } as const;

export type Platform = keyof typeof PLATFORMS;
export type Price = keyof typeof PRICES;
export type Status = keyof typeof STATUSES;
export type Rights = keyof typeof RIGHTS;
export type Session = keyof typeof SESSIONS;
export type Store = keyof typeof STORES;
export type Sort = keyof typeof SORTS;

/** The line a creator can put in the game: "© 2026 Name. All rights reserved." The licence itself says the rest for the other two. */
export function copyrightLine(year: string, holder: string, rights: string | null): string {
  const said = { reserved: ' All rights reserved.', open_source: ' Open source, see its license.', creative_commons: ' Creative Commons, see its license.' }[rights ?? ''] ?? '';
  return `© ${year} ${holder}.${said}`;
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;

/** "Planned for March 2027", or null when there is no plan or its time has passed. */
export function plannedFor(plan: string | null, today = new Date()): string | null {
  if (!plan || plan < today.toISOString().slice(0, plan.length)) return null;
  const [year, month] = plan.split('-');
  return `Planned for ${month ? `${MONTHS[Number(month) - 1]} ` : ''}${year}`;
}

/** The value if it is one of the choices, otherwise null. */
export function choice<T extends object>(choices: T, value: unknown): keyof T | null {
  return typeof value === 'string' && Object.hasOwn(choices, value) ? (value as keyof T) : null;
}
