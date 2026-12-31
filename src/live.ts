// A live premiere: a game runs on its creator's own computer and visitors play it from the browser, one after another.
// Everything is kept in memory and nothing is recorded. This file only knows the rules: who plays, who is next, how long.

export const PLACES = 6;
export const MINUTES = [2, 5, 10] as const;
/** How long a player who is called may take to show up. */
export const WAIT_MS = 2 * 60_000;

type PlaceState = 'free' | 'booked' | 'called' | 'playing' | 'played' | 'missed';
interface Place { state: PlaceState; name: string; key: string }
export interface Plan { title: string; note: string; minutes: number; startsAt: number }

/** What everybody may see. A key never leaves the server: whoever has it could play in that person's place. */
export interface PublicShow {
  title: string; note: string; minutes: number; startsAt: number;
  phase: 'before' | 'live' | 'over';
  /** False while the creator's picture is gone, for example after a reload of their page. */
  picture: boolean;
  places: { state: PlaceState; name: string; at: number; yours: boolean }[];
  /** When the current player has to stop, or when a called player loses the place. */
  until: number | null;
  now: number;
}

export class Show {
  phase: 'before' | 'live' | 'over' = 'before';
  picture = false;
  until: number | null = null;
  private lastTick = 0;
  readonly places: Place[] = Array.from({ length: PLACES }, () => ({ state: 'free', name: '', key: '' }));

  constructor(readonly plan: Plan, private now: () => number = Date.now) {}

  private at(index: number): number { return this.plan.startsAt + index * this.plan.minutes * 60_000; }
  /** The place that is being played or called right now. */
  get current(): number { return this.places.findIndex((p) => p.state === 'playing' || p.state === 'called'); }
  /** The key of the person whose mouse and keys go to the game. */
  get playerKey(): string | null { return this.places.find((p) => p.state === 'playing')?.key ?? null; }

  take(index: number, name: string, key: string): string | null {
    const place = this.places[index];
    if (this.phase === 'over' || !place) return 'This premiere is over.';
    if (!name) return 'Write a name first. A nickname is enough.';
    if (this.places.some((p) => p.key === key && (p.state === 'booked' || p.state === 'called' || p.state === 'playing'))) return 'You already have a place.';
    if (place.state !== 'free') return 'Somebody was faster. Pick another place.';
    Object.assign(place, { state: 'booked', name, key });
    if (this.phase === 'live' && this.current < 0) this.callNext();
    return null;
  }

  /** Gives the place back. While playing it ends the turn. */
  leave(key: string): void {
    const place = this.places.find((p) => p.key === key && (p.state === 'booked' || p.state === 'called' || p.state === 'playing'));
    if (!place) return;
    const wasBooked = place.state === 'booked';
    if (place.state === 'playing') place.state = 'played';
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
    place.state = place.state === 'playing' ? 'played' : 'missed';
    this.callNext();
  }

  stop(): void {
    const place = this.places[this.current];
    if (place) place.state = place.state === 'playing' ? 'played' : 'booked';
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
    if (!this.picture) { this.until += passed; return false; } // no picture, so the clock stands still
    if (now < this.until) return false;
    this.next();
    return true;
  }

  view(key: string): PublicShow {
    return {
      ...this.plan, phase: this.phase, picture: this.picture, until: this.until, now: this.now(),
      places: this.places.map((p, i) => ({ state: p.state, name: p.name, at: this.at(i), yours: p.key !== '' && p.key === key })),
    };
  }
}
