// A live premiere: a game runs on its creator's own computer and visitors play it from the browser, one after another.
// Nothing that is played is recorded. This file only knows the rules: who plays, who is next, how long.

export const MOST_PLACES = 24;
export const MINUTES = [2, 5, 10, 15, 20] as const;
/** How long a player who is called may take to show up. */
export const WAIT_MS = 2 * 60_000;
/** How long a player whose page is gone may take to come back. A lost connection should not cost a turn. */
export const AWAY_MS = 30_000;
export const MOST_NOTES = 10;
/** A creator may begin this much before the announced time. People who booked would miss anything earlier. */
export const EARLY_MS = 60 * 60_000;
/** An announced premiere that did not begin this long after its last turn is not going to happen. */
export const LATE_MS = 60 * 60_000;
/** A live premiere ends by itself when the picture is away for this long, or this long after its last time when nobody plays. */
export const LOST_MS = 10 * 60_000;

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
  private shown = false;
  private lostAt: number | null = null;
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

  get picture(): boolean { return this.shown; }
  set picture(on: boolean) {
    if (on) this.lostAt = null;
    else if (this.shown || this.lostAt === null) this.lostAt = this.now();
    this.shown = on;
  }

  /** Everything needed to go on after a restart of the site. */
  save(): string {
    const { plan, phase, picture, until, turn, places, notes } = this;
    return JSON.stringify({ plan, picture, phase, until, turn, places, notes });
  }
  static load(saved: string, now: () => number = Date.now): Show {
    const { plan, places, notes, picture: _gone, ...rest } = JSON.parse(saved) as Pick<Show, 'plan' | 'phase' | 'picture' | 'until' | 'turn' | 'places' | 'notes'>;
    const show = new Show(plan, now);
    Object.assign(show, rest, { lastTick: now(), lostAt: now() });
    places.forEach((p, i) => Object.assign(show.places[i]!, p));
    show.notes.push(...notes);
    if (show.playerKey) show.away = now() + AWAY_MS; // nobody is connected yet, and the clock stands still until the picture is back
    return show;
  }
  get endsAt(): number { return this.at(this.places.length); }
  /** How many people played. */
  get played(): number { return this.places.filter((p) => p.state === 'played' || p.state === 'left' || p.state === 'playing').length; }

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

  /** Says why not, if it is too early. */
  goLive(): string | null {
    if (this.phase === 'over') return 'This premiere is over.';
    if (this.phase === 'before' && this.now() < this.plan.startsAt - EARLY_MS) return 'You can go live at most one hour before the announced time, or the people who booked will miss it.';
    this.picture = true;
    if (this.phase === 'live') return null;
    this.phase = 'live';
    this.plan.startsAt = this.now(); // early or late: the times of all places move along
    this.lastTick = this.now();
    this.callNext();
    return null;
  }

  /** The creator gives a booked time back to everybody, for example when the name is an insult. */
  free(index: number): void {
    const place = this.places[index];
    if (place && (place.state === 'booked' || place.state === 'called')) this.leave(place.key);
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
    this.picture = false;
    Object.assign(this, { phase: 'over', until: null });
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
    if (this.phase !== 'live') return false;
    // The creator closed the page without ending it, or everything is played and nobody is left.
    const lost = !this.picture && this.lostAt !== null && now >= this.lostAt + LOST_MS;
    if (lost || (this.current < 0 && now >= this.endsAt + LOST_MS)) { this.stop(); return true; }
    if (this.until === null) return false;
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
