// A live premiere: a game runs on its creator's own computer and visitors play it from the browser, one after another.
// Everything is kept in memory and nothing is recorded. This file only knows the rules: who plays, who is next, how long.

export const MOST_PLACES = 24;
export const MINUTES = [2, 5, 10, 15, 20] as const;
/** How long a player who is called may take to show up. */
export const WAIT_MS = 2 * 60_000;
/** How long a player whose page is gone may take to come back. A lost connection should not cost a turn. */
export const AWAY_MS = 30_000;
export const MOST_NOTES = 10;

type PlaceState = 'free' | 'booked' | 'called' | 'playing' | 'played' | 'left' | 'missed';
interface Place { state: PlaceState; name: string; key: string }
export interface Plan { title: string; note: string; minutes: number; startsAt: number; places: number }
export interface Note { name: string; text: string; at: number }

/** What everybody may see. A key never leaves the server: whoever has it could play in that person's place. */
export interface PublicShow {
  title: string; note: string; minutes: number; startsAt: number;
  phase: 'before' | 'live' | 'over';
  /** False while the creator's picture is gone, for example after a reload of their page. */
  picture: boolean;
  places: { state: PlaceState; name: string; at: number; yours: boolean }[];
  /** When the current player has to stop, or when a called player loses the place. */
  until: number | null;
  /** The player's page is gone. They have until then to come back. */
  away: number | null;
  /** Goes up when a turn ends, so the game can start from the beginning for the next player. */
  turn: number;
  now: number;
}

export class Show {
  phase: 'before' | 'live' | 'over' = 'before';
  picture = false;
  until: number | null = null;
  away: number | null = null;
  turn = 0;
  /** What players told the creator. Only the creator gets these. */
  readonly notes: (Note & { key: string })[] = [];
  private lastTick = 0;
  readonly places: Place[];

  constructor(readonly plan: Plan, private now: () => number = Date.now) {
    this.places = Array.from({ length: plan.places }, () => ({ state: 'free', name: '', key: '' }));
  }

  private at(index: number): number { return this.plan.startsAt + index * this.plan.minutes * 60_000; }
  /** The place that is being played or called right now. */
  get current(): number { return this.places.findIndex((p) => p.state === 'playing' || p.state === 'called'); }
  /** The key of the person whose mouse and keys go to the game. */
  get playerKey(): string | null { return this.places.find((p) => p.state === 'playing')?.key ?? null; }

  take(index: number, name: string, key: string): string | null {
    const place = this.places[index];
    if (this.phase === 'over' || !place) return 'This premiere is over.';
    if (!name) return 'Write a name first. A nickname is enough.';
    if (this.expects(key)) return 'You already have a time.';
    if (place.state !== 'free') return 'Somebody was faster. Pick another time.';
    Object.assign(place, { state: 'booked', name, key });
    if (this.phase === 'live' && this.current < 0) this.callNext();
    return null;
  }

  /** Has a time that is still to come, or is playing. */
  expects(key: string): boolean { return this.places.some((p) => p.key === key && (p.state === 'booked' || p.state === 'called' || p.state === 'playing')); }

  /** Gives the place back. While playing it ends the turn. */
  leave(key: string): void {
    const place = this.places.find((p) => p.key === key && (p.state === 'booked' || p.state === 'called' || p.state === 'playing'));
    if (!place) return;
    const wasBooked = place.state === 'booked';
    if (place.state === 'playing') this.end(place, 'played');
    else Object.assign(place, { state: 'free', name: '', key: '' });
    if (!wasBooked) this.callNext();
  }

  /** The called player is here and begins. */
  begin(key: string): boolean {
    const place = this.places[this.current];
    if (this.phase !== 'live' || !this.picture || !place || place.key !== key || place.state !== 'called') return false;
    place.state = 'playing';
    this.until = this.now() + this.plan.minutes * 60_000;
    return true;
  }

  goLive(): void {
    if (this.phase === 'over') return;
    this.picture = true;
    if (this.phase === 'live') return;
    this.phase = 'live';
    this.plan.startsAt = this.now(); // early or late: the times of all places move along
    this.lastTick = this.now();
    this.callNext();
  }

  /** The creator ends this turn. */
  next(): void {
    const place = this.places[this.current];
    if (this.phase !== 'live' || !place) return;
    this.end(place, place.state === 'playing' ? 'played' : 'missed');
    this.callNext();
  }

  private end(place: Place, how: 'played' | 'left' | 'missed'): void {
    if (place.state === 'playing') this.turn++;
    place.state = how;
    this.away = null;
  }

  /** The page of this person was closed, or their connection broke. */
  gone(key: string): void {
    if (this.playerKey === key) this.away = this.now() + AWAY_MS;
  }
  back(key: string): void {
    if (this.playerKey === key) this.away = null;
  }

  /** A note to the creator, from somebody who played. Also after the premiere. */
  tell(key: string, text: string): string | null {
    const place = [...this.places].reverse().find((p) => p.key === key && (p.state === 'playing' || p.state === 'played' || p.state === 'left'));
    if (!place) return 'Only players can write to the creator.';
    if (!text) return 'Write something first.';
    if (this.notes.filter((n) => n.key === key).length >= MOST_NOTES) return 'That was a lot of notes. Thank you, the creator has them all.';
    this.notes.push({ key, name: place.name, text, at: this.now() });
    return null;
  }

  stop(): void {
    const place = this.places[this.current];
    if (place?.state === 'playing') this.end(place, 'played');
    else if (place) place.state = 'booked';
    Object.assign(this, { phase: 'over', picture: false, until: null });
  }

  private callNext(): void {
    this.until = null;
    if (this.phase !== 'live') return;
    const index = this.places.findIndex((p) => p.state === 'booked');
    if (index < 0) return;
    this.places[index]!.state = 'called';
    // The one before may have stopped early. Nobody loses a place before its own time has come.
    this.until = Math.max(this.now(), this.at(index)) + WAIT_MS;
  }

  /** Call this every second. Says whether anything changed. */
  tick(): boolean {
    const now = this.now();
    const passed = now - this.lastTick;
    this.lastTick = now;
    if (this.phase !== 'live' || this.until === null) return false;
    if (!this.picture) { this.until += passed; if (this.away !== null) this.away += passed; return false; } // no picture, so the clock stands still
    if (this.away !== null && now >= this.away) {
      this.end(this.places[this.current]!, 'left');
      this.callNext();
      return true;
    }
    if (now < this.until) return false;
    this.next();
    return true;
  }

  view(key: string): PublicShow {
    return {
      title: this.plan.title, note: this.plan.note, minutes: this.plan.minutes, startsAt: this.plan.startsAt, phase: this.phase, picture: this.picture, until: this.until, away: this.away, turn: this.turn, now: this.now(),
      places: this.places.map((p, i) => ({ state: p.state, name: p.name, at: this.at(i), yours: p.key !== '' && p.key === key })),
    };
  }
}
