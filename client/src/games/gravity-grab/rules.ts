// Gravity Grab's rules, apart from the platform kit and the SDK: who may flip,
// who a flip takes along, hearts, drop credit, saves, points, the crumbling
// ends, spawn picks, placements and awards. Plain data and pure functions; the
// host feeds in what the world reports (who touches whom, landings, drops) on
// the game clock, and applies what comes back to the kit's bodies.
//
// Tested directly in tests/games/gravity-grab-rules.test.ts.

import type { Award } from '../../../../shared/scoring.ts';

/** A body's gravity. Gravity Grab only uses these two of the kit's four. */
export type Way = 'down' | 'up';

export const opposite = (way: Way): Way => (way === 'down' ? 'up' : 'down');

// ---------------------------------------------------------------------------
// Tuning. Times in ms of game clock.
// ---------------------------------------------------------------------------

export const HEARTS = 3;
export const ROUNDS = 3;
/** Flip rests this long after each use. */
export const FLIP_REST_MS = 1000;
/** A grabbed player cannot flip for this long. */
export const DIZZY_MS = 400;
/** A dropped player comes back after this long, if they have hearts left. */
export const BACK_MS = 1500;
/** And cannot be grabbed for this long after coming back. */
export const SAFE_MS = 1500;
export const DROP_POINTS = 1;
export const WIN_POINTS = 3;
/** A round still going after this ends, and everyone standing shares the win. */
export const ROUND_MS = 100_000;
/** The floor and ceiling start crumbling from the ends this far in. */
export const CRUMBLE_FROM_MS = 40_000;
/** One column at each end every this often; faster in the big arena so both end alike. */
export const CRUMBLE_EVERY_MS = { small: 6000, large: 4500 } as const;
/** Crumbling stops with this many columns of floor and ceiling left in the middle. */
export const CRUMBLE_KEEP = 4;

// ---------------------------------------------------------------------------
// Fighters
// ---------------------------------------------------------------------------

/** Who grabbed a player, and with which flip, until they next land. */
export interface Tag {
  by: string;
  flip: number;
}

export interface Fighter {
  readonly id: string;
  // The whole game (saved in checkpoints).
  points: number;
  wins: number;
  drops: number;
  saves: number;
  /** Most rivals dropped by one flip. */
  bestGrab: number;
  // This round.
  hearts: number;
  out: boolean;
  /** Place this round, given when out (1 for a winner). */
  place: number;
  restUntil: number;
  dizzyUntil: number;
  safeUntil: number;
  /** Dropped and waiting to come back at this time; null while in play. */
  backAt: number | null;
  tag: Tag | null;
  /** Grabbed, then flipped themselves: landing now counts as a save. */
  saving: boolean;
}

/** What one flip did: the flipper's new gravity, and the rivals it took along. */
export interface FlipResult {
  by: string;
  to: Way;
  grabbed: string[];
}

export interface DropResult {
  /** Who gets the point; null for a fall of one's own. */
  by: string | null;
  out: boolean;
  /** When out: the place, and anyone else out in the same moment, who now share it. */
  place: number;
  shared: string[];
}

/** Game totals per player id, for checkpoints. */
export interface Totals {
  points: Record<string, number>;
  wins: Record<string, number>;
  drops: Record<string, number>;
  saves: Record<string, number>;
  bestGrab: Record<string, number>;
}

export class Match {
  readonly fighters = new Map<string, Fighter>();
  private flips_ = 0;
  /** Drops credited to each flip this round, for the biggest grab. */
  private readonly byFlip = new Map<number, number>();
  private lastOut: { at: number; ids: string[] } = { at: -1, ids: [] };

  constructor(ids: readonly string[], saved?: Partial<Totals>) {
    for (const id of ids) {
      this.fighters.set(id, {
        id,
        points: saved?.points?.[id] ?? 0,
        wins: saved?.wins?.[id] ?? 0,
        drops: saved?.drops?.[id] ?? 0,
        saves: saved?.saves?.[id] ?? 0,
        bestGrab: saved?.bestGrab?.[id] ?? 0,
        hearts: HEARTS,
        out: false,
        place: 0,
        restUntil: 0,
        dizzyUntil: 0,
        safeUntil: 0,
        backAt: null,
        tag: null,
        saving: false,
      });
    }
  }

  get(id: string): Fighter | undefined {
    return this.fighters.get(id);
  }

  /** Everyone back to full hearts, nothing pending. Game totals stay. */
  startRound(): void {
    for (const f of this.fighters.values()) {
      f.hearts = HEARTS;
      f.out = false;
      f.place = 0;
      f.restUntil = 0;
      f.dizzyUntil = 0;
      f.safeUntil = 0;
      f.backAt = null;
      f.tag = null;
      f.saving = false;
    }
    this.byFlip.clear();
    this.lastOut = { at: -1, ids: [] };
  }

  /** In play: not out, not waiting to come back. */
  inPlay(id: string): boolean {
    const f = this.fighters.get(id);
    return !!f && !f.out && f.backAt === null;
  }

  canFlip(id: string, now: number): boolean {
    const f = this.fighters.get(id);
    return !!f && this.inPlay(id) && now >= f.restUntil && now >= f.dizzyUntil;
  }

  /** Until when Flip does nothing for this player: the later of their own rest and their dizziness (0: never). */
  lockedUntil(id: string): number {
    const f = this.fighters.get(id);
    return f ? Math.max(f.restUntil, f.dizzyUntil) : 0;
  }

  /** Can be taken along by someone else's flip. */
  grabbable(id: string, now: number): boolean {
    const f = this.fighters.get(id);
    return !!f && this.inPlay(id) && now >= f.safeUntil;
  }

  /**
   * This step's Flip presses, in the order they came. `wayOf` is a body's
   * gravity now; `near` lists the bodies touching it. Everyone touching a
   * flipper takes its new gravity and turns dizzy; two touching flippers each
   * flip only themselves. A rival touching two flippers goes with the first
   * (both send it the same way: away from where it was falling). Updates
   * rests, tags and dizziness; the host turns the bodies.
   */
  flip(requests: readonly string[], now: number, wayOf: (id: string) => Way, near: (id: string) => readonly string[]): FlipResult[] {
    const flippers: string[] = [];
    for (const id of requests) if (!flippers.includes(id) && this.canFlip(id, now)) flippers.push(id);
    const flipping = new Set(flippers);
    const taken = new Set<string>();
    const results: FlipResult[] = [];
    for (const by of flippers) {
      const to = opposite(wayOf(by));
      const grabbed: string[] = [];
      for (const other of near(by)) {
        if (flipping.has(other) || taken.has(other) || !this.grabbable(other, now) || wayOf(other) === to) continue;
        taken.add(other);
        grabbed.push(other);
      }
      results.push({ by, to, grabbed });
    }
    for (const r of results) {
      const f = this.fighters.get(r.by)!;
      f.restUntil = now + FLIP_REST_MS;
      if (f.tag) f.saving = true;
      const flipId = ++this.flips_;
      for (const id of r.grabbed) {
        const g = this.fighters.get(id)!;
        g.tag = { by: r.by, flip: flipId };
        g.saving = false;
        g.dizzyUntil = now + DIZZY_MS;
      }
    }
    return results;
  }

  /** Landed on something solid. Returns 'save' if a grabbed player flipped themselves back to safety. */
  landed(id: string): 'save' | null {
    const f = this.fighters.get(id);
    if (!f || !f.tag) return null;
    const saved = f.saving;
    f.tag = null;
    f.saving = false;
    if (saved) f.saves += 1;
    return saved ? 'save' : null;
  }

  /**
   * Fell out of the arena or onto spikes. A heart goes; the point goes to
   * whoever last grabbed them, if they have not landed since. Null if they
   * were not in play (dropped twice in one step).
   */
  drop(id: string, now: number): DropResult | null {
    const f = this.fighters.get(id);
    if (!f || !this.inPlay(id)) return null;
    f.hearts = Math.max(0, f.hearts - 1);
    const tag = f.tag;
    const by = tag && tag.by !== id && this.fighters.has(tag.by) ? tag.by : null;
    if (by && tag) {
      const d = this.fighters.get(by)!;
      d.points += DROP_POINTS;
      d.drops += 1;
      const count = (this.byFlip.get(tag.flip) ?? 0) + 1;
      this.byFlip.set(tag.flip, count);
      d.bestGrab = Math.max(d.bestGrab, count);
    }
    f.tag = null;
    f.saving = false;
    f.dizzyUntil = 0;
    let shared: string[] = [];
    if (f.hearts > 0) {
      f.backAt = now + BACK_MS;
      return { by, out: false, place: 0, shared };
    }
    f.out = true;
    f.place = this.standing().length + 1;
    if (this.lastOut.at !== now) this.lastOut = { at: now, ids: [] };
    shared = this.lastOut.ids.filter((other) => this.fighters.has(other));
    for (const other of shared) this.fighters.get(other)!.place = f.place;
    this.lastOut.ids.push(id);
    return { by, out: true, place: f.place, shared };
  }

  /** Those waiting to come back whose time has come, in seat order. */
  dueBack(now: number): string[] {
    return [...this.fighters.values()].filter((f) => !f.out && f.backAt !== null && now >= f.backAt).map((f) => f.id);
  }

  /** Came back into the arena: safe from grabs for a moment. */
  back(id: string, now: number): void {
    const f = this.fighters.get(id);
    if (!f) return;
    f.backAt = null;
    f.safeUntil = now + SAFE_MS;
    f.restUntil = 0;
  }

  /** A kicked player: gone, and any grab of theirs no longer earns them anything. */
  remove(id: string): void {
    this.fighters.delete(id);
    for (const f of this.fighters.values()) {
      if (f.tag?.by === id) {
        f.tag = null;
        f.saving = false;
      }
    }
  }

  /** Not out this round (waiting to come back counts as standing). */
  standing(): Fighter[] {
    return [...this.fighters.values()].filter((f) => !f.out);
  }

  /**
   * Whether the round is over, `elapsed` ms in: the winners (several when the
   * clock runs out, none for a draw when the last ones go out together), or
   * null while it goes on.
   */
  roundResult(elapsed: number): { winners: string[] } | null {
    const standing = this.standing();
    if (standing.length === 0) return { winners: [] };
    if (standing.length === 1 && this.fighters.size >= 2) return { winners: [standing[0]!.id] };
    if (elapsed >= ROUND_MS) return { winners: standing.map((f) => f.id) };
    return null;
  }

  winRound(ids: readonly string[]): void {
    for (const id of ids) {
      const f = this.fighters.get(id);
      if (!f) continue;
      f.points += WIN_POINTS;
      f.wins += 1;
      f.place = 1;
    }
  }

  /** Best first: points, then round wins, then drops; a full tie shares the place. */
  placements(): string[][] {
    const ranked = this.ranked();
    const groups: string[][] = [];
    let last: Fighter | null = null;
    for (const f of ranked) {
      if (last && last.points === f.points && last.wins === f.wins && last.drops === f.drops) groups[groups.length - 1]!.push(f.id);
      else groups.push([f.id]);
      last = f;
    }
    return groups;
  }

  /** Most drops, biggest grab (two or more in one flip), most saves: only those earned. */
  awards(): Award[] {
    const ranked = this.ranked();
    const best = (key: 'drops' | 'bestGrab' | 'saves'): Fighter | undefined => ranked.slice().sort((a, b) => b[key] - a[key])[0];
    const awards: Award[] = [];
    const drops = best('drops');
    if (drops && drops.drops > 0) awards.push({ playerId: drops.id, title: 'Most drops', value: String(drops.drops) });
    const grab = best('bestGrab');
    if (grab && grab.bestGrab >= 2) awards.push({ playerId: grab.id, title: 'Biggest grab', value: String(grab.bestGrab) });
    const saves = best('saves');
    if (saves && saves.saves > 0) awards.push({ playerId: saves.id, title: 'Most saves', value: String(saves.saves) });
    return awards;
  }

  totals(): Totals {
    const of = (key: keyof Totals): Record<string, number> => Object.fromEntries([...this.fighters.values()].map((f) => [f.id, f[key]]));
    return { points: of('points'), wins: of('wins'), drops: of('drops'), saves: of('saves'), bestGrab: of('bestGrab') };
  }

  private ranked(): Fighter[] {
    return [...this.fighters.values()].sort((a, b) => b.points - a.points || b.wins - a.wins || b.drops - a.drops);
  }
}

// ---------------------------------------------------------------------------
// The crumbling ends
// ---------------------------------------------------------------------------

/** How many crumble steps there are in an arena `cols` wide (walls included). */
export function crumbleSteps(cols: number): number {
  return Math.max(0, Math.floor((cols - 2 - CRUMBLE_KEEP) / 2));
}

/** The two columns that crumble at step `n` (from 0): one at each end, moving in. Empty past the last step. */
export function crumbleColumns(n: number, cols: number): number[] {
  if (n < 0 || n >= crumbleSteps(cols)) return [];
  return [1 + n, cols - 2 - n];
}

/**
 * The steps an arena takes, each the two columns it crumbles: every step of
 * crumbleColumns, less those where neither column has anything to crumble
 * (`holds(col)`: floor or ceiling ground there), such as ends that start as
 * gaps. So the first step always shows, with its banner and sound.
 */
export function crumblePlan(cols: number, holds: (col: number) => boolean): number[][] {
  const plan: number[][] = [];
  for (let n = 0; n < crumbleSteps(cols); n++) {
    const step = crumbleColumns(n, cols);
    if (step.some(holds)) plan.push(step);
  }
  return plan;
}

/** How many of a plan's `steps` are due `elapsed` ms into a round. */
export function crumbleDue(elapsed: number, everyMs: number, steps: number): number {
  if (elapsed < CRUMBLE_FROM_MS) return 0;
  return Math.min(steps, Math.floor((elapsed - CRUMBLE_FROM_MS) / everyMs) + 1);
}

// ---------------------------------------------------------------------------
// Spawns
// ---------------------------------------------------------------------------

export interface Spot {
  x: number;
  y: number;
  way: Way;
}

/**
 * Which spawn pairs `players` use out of `pairs`, spread evenly: one pair per
 * two players, as indices. Pair i is the i-th floor spawn from the left and
 * the i-th ceiling spawn from the right, partners under the arena's symmetry.
 */
export function spreadPairs(players: number, pairs: number): number[] {
  const used = Math.min(pairs, Math.ceil(players / 2));
  return Array.from({ length: used }, (_, k) => Math.floor(((k + 0.5) * pairs) / used));
}

/**
 * Where players start: floor and ceiling spawns (any order) dealt out in
 * partner pairs, floor first. Players past the spawns' count share spots.
 */
export function startSpots(players: number, floor: readonly Spot[], ceiling: readonly Spot[]): Spot[] {
  const f = floor.slice().sort((a, b) => a.x - b.x);
  const c = ceiling.slice().sort((a, b) => b.x - a.x);
  const pairs = Math.min(f.length, c.length);
  if (pairs === 0) return [];
  const spots: Spot[] = [];
  for (const i of spreadPairs(players, pairs)) spots.push(f[i]!, c[i]!);
  while (spots.length < players) spots.push(spots[spots.length % (pairs * 2)]!);
  return spots.slice(0, players);
}

/**
 * Safe places to come back: a cell on the row next to the floor (or the
 * ceiling) whose own cell and both neighbours stand on plain `ground` with
 * open air over them. `nameAt` gives a cell's tile name now; `tile` its size.
 */
export function surfaceSpots(cols: number, rows: number, tile: number, nameAt: (col: number, row: number) => string): Spot[] {
  const spots: Spot[] = [];
  const sides: { surface: number; air: number; way: Way }[] = [
    { surface: rows - 1, air: rows - 2, way: 'down' },
    { surface: 0, air: 1, way: 'up' },
  ];
  for (const side of sides) {
    for (let col = 2; col <= cols - 3; col++) {
      let ok = true;
      for (let c = col - 1; c <= col + 1 && ok; c++) ok = nameAt(c, side.surface) === 'ground' && nameAt(c, side.air) === 'empty';
      if (ok) spots.push({ x: (col + 0.5) * tile, y: (side.air + 0.5) * tile, way: side.way });
    }
  }
  return spots;
}

/** The spot farthest from every rival (by its nearest rival); the first on a tie, -1 for none. */
export function farthestSpot(spots: readonly Spot[], rivals: readonly { x: number; y: number }[]): number {
  let best = -1;
  let bestGap = -1;
  spots.forEach((s, i) => {
    let gap = Number.POSITIVE_INFINITY;
    for (const r of rivals) gap = Math.min(gap, Math.hypot(s.x - r.x, s.y - r.y));
    if (gap > bestGap) {
      best = i;
      bestGap = gap;
    }
  });
  return best;
}
