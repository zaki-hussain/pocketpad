// Paint Grab's rules: the floor, the painters on it, dashes and stuns, and splats.
// No platform calls here: the host feeds in stick input and the game clock, and
// hears back through `RuleEvents`. That keeps the rules testable on their own.
//
// Units: the floor is a grid of square cells, and every distance is in cells
// (x right, y down, the floor's top-left corner at 0, 0). Times are game-clock ms;
// `step` takes its `dt` in seconds like the SDK.

import { clamp } from '../../sdk/helpers.ts';
import type { Random, Vec2 } from '../../sdk/helpers.ts';

// ---------------------------------------------------------------------------
// Tuning. Cells, cells a second, and ms.
// ---------------------------------------------------------------------------

export const MAX_SEATS = 12;
/** A painter's body, for bumping and pickups. Drawn a little bigger. */
export const BODY = 1.25;
/** The brush: every cell whose centre is this close to a painter takes their colour. */
export const BRUSH = 1.5;
export const SPEED = 9;
export const DASH_SPEED = 28;
export const DASH_MS = 240;
/** What the phone's Dash button shows after a press. */
export const DASH_COOLDOWN_MS = 3000;
/** The host takes a dash this much before the phone's ring runs out, so lag never eats one. */
export const DASH_GRACE_MS = 250;
/** A dash that touches someone this close (gap between bodies) stuns them. */
export const DASH_REACH = 0.4;
export const STUN_MS = 1300;
/**
 * After waking from a stun, safe from another for this long. Longer than the
 * dash cooldown, so the one who stunned you cannot do it again straight away.
 */
export const GUARD_MS = 3200;
/** How far a stun knocks the victim, and over how long. */
export const KNOCK = 3.5;
export const KNOCK_MS = 220;
/**
 * A splat paints a circle as big as this share of one player's fair share of the
 * floor (the floor over the player count), but never more than `SPLAT_MAX` of the
 * whole floor. About 6 cells across the radius at every count.
 */
export const SPLAT_FAIR = 0.4;
export const SPLAT_MAX = 0.1;
export const SPLAT_GROW_MS = 320;
export const PICKUP_RADIUS = 1.2;
export const PICKUP_FIRST_MS = 8000;
export const PICKUP_GAP_MS: readonly [number, number] = [9000, 13_000];
export const PICKUP_LIFE_MS = 12_000;
/** A pickup never lands this close to a painter. */
export const PICKUP_CLEARANCE = 6;
/** A painter who leaves: their paint fades away over this long. */
export const FADE_MS = 1200;
/** Points for the 1st, 2nd and 3rd places of a round. Kept to one digit a game, so the score strip fits twelve. */
export const ROUND_POINTS: readonly number[] = [3, 2, 1];

/**
 * The floor grows with the player count: columns and rows by players, from about
 * 1100 cells for two to 2900 for twelve. Each is about as wide as the space
 * under the HUD (2.1 to 1; from eleven, 2.35 to 1, as the score strip takes two
 * rows there), and picked so the start spots divide it evenly.
 */
export const ARENAS: Readonly<Record<number, readonly [number, number]>> = {
  2: [48, 23],
  3: [51, 24],
  4: [56, 26],
  5: [60, 29],
  6: [63, 30],
  7: [66, 32],
  8: [68, 32],
  9: [72, 33],
  10: [75, 36],
  11: [80, 34],
  12: [80, 36],
};

export function arenaSize(players: number): { cols: number; rows: number } {
  const [cols, rows] = ARENAS[clamp(Math.round(players), 2, MAX_SEATS)]!;
  return { cols, rows };
}

/** The share of the floor a splat covers, for this many players. */
export function splatShare(players: number): number {
  return Math.min(SPLAT_MAX, SPLAT_FAIR / Math.max(1, players));
}

/** A splat's radius on a floor of this size, for this many players. */
export function splatRadius(cols: number, rows: number, players: number): number {
  return Math.sqrt((splatShare(players) * cols * rows) / Math.PI);
}

/**
 * Where the rows go don't divide the floor quite evenly for some counts, so
 * those rows get a height weight and a horizontal spread found by search (1 and 1
 * for the rest). With these, no start has more than 1.2% more floor nearest to
 * it than another.
 */
const SPAWN_ROWS: Readonly<Record<number, { weight: readonly number[]; spread: readonly number[] }>> = {
  5: { weight: [1, 0.96], spread: [0.87, 1.02] },
  7: { weight: [1, 0.86], spread: [0.99, 1.04] },
  11: { weight: [1, 1.39, 1], spread: [1.07, 0.86, 1.07] },
};

/**
 * Where painters start, one spot per player. Players go in rows (one row up to
 * three, two up to ten, three for nine, eleven and twelve), spread evenly along each row, and a row
 * with fewer players gets less height, so every spot has about the same floor
 * nearest to it. The whole layout is symmetric left to right.
 */
export function spawnSpots(cols: number, rows: number, n: number): Vec2[] {
  if (n <= 0) return [];
  // Players per row. With three rows the top and bottom match, so it is symmetric up and down too.
  const outer = Math.round(n / 3);
  const per = n <= 3 ? [n] : n <= 8 || n === 10 ? [Math.ceil(n / 2), Math.floor(n / 2)] : [outer, n - outer * 2, outer];
  const tune = SPAWN_ROWS[n];
  const weight = (row: number): number => tune?.weight[row] ?? 1;
  const spread = (row: number): number => tune?.spread[row] ?? 1;
  const total = per.reduce((sum, count, row) => sum + count * weight(row), 0);
  const spots: Vec2[] = [];
  let top = 0;
  per.forEach((count, row) => {
    const height = (rows * count * weight(row)) / total;
    const y = top + height / 2;
    for (let i = 0; i < count; i++) spots.push({ x: cols / 2 + ((cols * (i + 0.5)) / count - cols / 2) * spread(row), y });
    top += height;
  });
  return spots;
}

/** Cells nearest to each spot, as a count: how much floor each start has to itself. */
export function nearestShares(cols: number, rows: number, spots: readonly Vec2[]): number[] {
  const out = spots.map(() => 0);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let best = 0;
      let bestD = Infinity;
      spots.forEach((s, i) => {
        const d = (s.x - c - 0.5) ** 2 + (s.y - r - 0.5) ** 2;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      out[best]! += 1;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The floor
// ---------------------------------------------------------------------------

/** Chunks of this many cells square are what the renderer redraws when something changes. */
export const CHUNK = 4;

export class Floor {
  readonly cols: number;
  readonly rows: number;
  /** Who painted each cell, row by row: 0 for nobody, else a seat from 1 to 12. */
  readonly owner: Uint8Array;
  /** Cells held by each seat; `counts[0]` is the unpainted floor. */
  readonly counts: Int32Array;
  readonly chunkCols: number;
  readonly chunkRows: number;
  /** Chunks changed since the renderer last looked. */
  readonly dirty: Uint8Array;
  /** For each cell, a bit per seat that has stolen it this round: each cell counts once towards "stolen". */
  readonly stolenBy: Uint16Array;
  /** Set when everything changed at once (a new round). */
  allDirty = true;

  constructor(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
    this.owner = new Uint8Array(cols * rows);
    this.counts = new Int32Array(MAX_SEATS + 1);
    this.counts[0] = cols * rows;
    this.chunkCols = Math.ceil(cols / CHUNK);
    this.chunkRows = Math.ceil(rows / CHUNK);
    this.dirty = new Uint8Array(this.chunkCols * this.chunkRows);
    this.stolenBy = new Uint16Array(cols * rows);
  }

  get size(): number {
    return this.cols * this.rows;
  }

  at(c: number, r: number): number {
    return c < 0 || r < 0 || c >= this.cols || r >= this.rows ? 0 : this.owner[r * this.cols + c]!;
  }

  /** Share of the whole floor a seat holds, 0 to 1. */
  share(seat: number): number {
    return this.counts[seat]! / this.size;
  }

  /** Gives a cell to `seat` and returns who had it. */
  set(c: number, r: number, seat: number): number {
    const i = r * this.cols + c;
    const was = this.owner[i]!;
    if (was === seat) return was;
    this.owner[i] = seat;
    this.counts[was]! -= 1;
    this.counts[seat]! += 1;
    // A cell's paint spills a little into its neighbours, so they redraw too.
    const c0 = Math.max(0, Math.floor((c - 1) / CHUNK));
    const c1 = Math.min(this.chunkCols - 1, Math.floor((c + 1) / CHUNK));
    const r0 = Math.max(0, Math.floor((r - 1) / CHUNK));
    const r1 = Math.min(this.chunkRows - 1, Math.floor((r + 1) / CHUNK));
    for (let y = r0; y <= r1; y++) for (let x = c0; x <= c1; x++) this.dirty[y * this.chunkCols + x] = 1;
    return was;
  }

  clear(): void {
    this.owner.fill(0);
    this.stolenBy.fill(0);
    this.counts.fill(0);
    this.counts[0] = this.size;
    this.allDirty = true;
  }

  /** Calls `fn` for every cell whose centre is within `radius` of (x, y). */
  disc(x: number, y: number, radius: number, fn: (c: number, r: number) => void): void {
    const r2 = radius * radius;
    const r0 = Math.max(0, Math.floor(y - radius));
    const r1 = Math.min(this.rows - 1, Math.floor(y + radius));
    const c0 = Math.max(0, Math.floor(x - radius));
    const c1 = Math.min(this.cols - 1, Math.floor(x + radius));
    for (let r = r0; r <= r1; r++) {
      const dy = r + 0.5 - y;
      for (let c = c0; c <= c1; c++) {
        const dx = c + 0.5 - x;
        if (dx * dx + dy * dy <= r2) fn(c, r);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Painters
// ---------------------------------------------------------------------------

export interface Painter {
  id: string;
  /** Their colour on the floor: seat 1 to 12 (the player's index + 1). */
  seat: number;
  x: number;
  y: number;
  /** The stick, as last given. */
  stickX: number;
  stickY: number;
  /** Which way they face: the last way the stick pointed. A dash with the stick at rest goes this way. */
  dirX: number;
  dirY: number;
  /** 0 to 1: how fast they are going, for drawing. */
  pace: number;
  dashUntil: number;
  dashX: number;
  dashY: number;
  /** When Dash can be used again. */
  readyAt: number;
  stunUntil: number;
  guardUntil: number;
  knockX: number;
  knockY: number;
  knockUntil: number;
  /** Cells taken from other players this round, each cell counted once: at most the whole floor. */
  stolen: number;
}

export interface Pickup {
  x: number;
  y: number;
  born: number;
}

/** A splat growing out from where it was taken. */
export interface Splat {
  painter: Painter;
  x: number;
  y: number;
  radius: number;
  from: number;
  /** Cells it has turned to its painter's colour so far. */
  cells: number;
  /** Cells it has already reached: each is settled once, so a rival standing inside cannot make it flicker. */
  reached: Uint8Array;
}

export interface RuleEvents {
  dash(p: Painter): void;
  stun(victim: Painter, by: Painter): void;
  /** A stun has worn off. */
  recover(p: Painter): void;
  pickupShown(pickup: Pickup): void;
  pickupTaken(p: Painter, pickup: Pickup): void;
  /** A splat has finished growing: `cells` is how much floor it turned to their colour. */
  splat(p: Painter, cells: number): void;
}

const NO_EVENTS: RuleEvents = { dash() {}, stun() {}, recover() {}, pickupShown() {}, pickupTaken() {}, splat() {} };

export class World {
  readonly floor: Floor;
  readonly painters: Painter[] = [];
  pickup: Pickup | null = null;
  splats: Splat[] = [];
  /** Nothing moves or paints: the round is over. */
  frozen = false;
  nextPickupAt: number;
  readonly splatRadius: number;
  private readonly random: Random;
  private readonly events: RuleEvents;
  /** Seats whose players are still here: paint taken from anyone else is not "stolen". */
  private readonly live = new Uint8Array(MAX_SEATS + 1);
  /** Cells fading away after their painter left, with the seat they belonged to. */
  private fading: { seat: number; cells: number[]; perStep: number }[] = [];

  /** `players` is how many the floor was sized for: it sets the splat size. */
  constructor(cols: number, rows: number, random: Random, events: RuleEvents = NO_EVENTS, now = 0, players = 2) {
    this.floor = new Floor(cols, rows);
    this.random = random;
    this.events = events;
    this.splatRadius = splatRadius(cols, rows, players);
    this.nextPickupAt = now + PICKUP_FIRST_MS;
  }

  add(id: string, seat: number, x: number, y: number): Painter {
    const p: Painter = {
      id,
      seat,
      x,
      y,
      stickX: 0,
      stickY: 0,
      // Face the middle to start with.
      dirX: x < this.floor.cols / 2 ? 1 : -1,
      dirY: 0,
      pace: 0,
      dashUntil: 0,
      dashX: 0,
      dashY: 0,
      readyAt: 0,
      stunUntil: 0,
      guardUntil: 0,
      knockX: 0,
      knockY: 0,
      knockUntil: 0,
      stolen: 0,
    };
    this.painters.push(p);
    this.live[seat] = 1;
    return p;
  }

  get(id: string): Painter | undefined {
    return this.painters.find((p) => p.id === id);
  }

  /** A painter leaves for good: gone at once, and their paint fades away. */
  remove(id: string): void {
    const i = this.painters.findIndex((p) => p.id === id);
    if (i < 0) return;
    const [p] = this.painters.splice(i, 1);
    this.live[p!.seat] = 0;
    this.splats = this.splats.filter((s) => s.painter !== p);
    const cells: number[] = [];
    const { owner } = this.floor;
    for (let k = 0; k < owner.length; k++) if (owner[k] === p!.seat) cells.push(k);
    const steps = Math.max(1, Math.round(FADE_MS / (1000 / 60)));
    if (cells.length > 0) this.fading.push({ seat: p!.seat, cells: this.random.shuffle(cells), perStep: Math.ceil(cells.length / steps) });
  }

  isLive(seat: number): boolean {
    return this.live[seat] === 1;
  }

  stunned(p: Painter, now: number): boolean {
    return now < p.stunUntil;
  }

  dashing(p: Painter, now: number): boolean {
    return now < p.dashUntil;
  }

  steer(p: Painter, x: number, y: number): void {
    const len = Math.hypot(x, y);
    const k = len > 1 ? 1 / len : 1;
    p.stickX = x * k;
    p.stickY = y * k;
  }

  /** Starts a dash if it is ready. False when stunned, still cooling, or the round is over. */
  dash(p: Painter, now: number): boolean {
    if (this.frozen || this.stunned(p, now) || now < p.readyAt) return false;
    const len = Math.hypot(p.stickX, p.stickY);
    if (len > 0.25) {
      p.dirX = p.stickX / len;
      p.dirY = p.stickY / len;
    }
    p.dashX = p.dirX;
    p.dashY = p.dirY;
    p.dashUntil = now + DASH_MS;
    p.readyAt = now + DASH_COOLDOWN_MS - DASH_GRACE_MS;
    this.events.dash(p);
    return true;
  }

  /** One fixed step. `now` is the game clock after it. */
  step(dt: number, now: number): void {
    this.fade();
    if (this.frozen) {
      for (const p of this.painters) p.pace = 0;
      return;
    }
    const { cols, rows } = this.floor;

    for (const p of this.painters) {
      let vx = 0;
      let vy = 0;
      if (this.stunned(p, now)) {
        if (now < p.knockUntil) {
          vx = p.knockX;
          vy = p.knockY;
        }
        p.pace = 0;
      } else {
        if (p.stunUntil > 0) {
          p.stunUntil = 0;
          this.events.recover(p);
        }
        const len = Math.hypot(p.stickX, p.stickY);
        if (len > 0.2) {
          p.dirX = p.stickX / len;
          p.dirY = p.stickY / len;
        }
        if (this.dashing(p, now)) {
          vx = p.dashX * DASH_SPEED;
          vy = p.dashY * DASH_SPEED;
          p.pace = 1;
        } else {
          vx = p.stickX * SPEED;
          vy = p.stickY * SPEED;
          p.pace = Math.min(1, len);
        }
      }
      p.x = clamp(p.x + vx * dt, BODY, cols - BODY);
      p.y = clamp(p.y + vy * dt, BODY, rows - BODY);
    }

    this.bump(now);
    this.paint(now);
    this.grow(now);
    this.pickups(now);
  }

  /** Painters push each other apart; a dash into someone stuns them. */
  private bump(now: number): void {
    const list = this.painters;
    const { cols, rows } = this.floor;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const b = list[j]!;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        const aDash = this.dashing(a, now);
        const bDash = this.dashing(b, now);
        if ((aDash || bDash) && d < BODY * 2 + DASH_REACH) {
          // Head on, both go down; otherwise only the one who was hit.
          const hitB = aDash && this.canStun(b, now);
          const hitA = bDash && this.canStun(a, now);
          if (hitB) this.stun(b, a, now);
          if (hitA) this.stun(a, b, now);
          if (hitA || hitB) {
            a.dashUntil = Math.min(a.dashUntil, now);
            b.dashUntil = Math.min(b.dashUntil, now);
          }
        }
        if (d >= BODY * 2) continue;
        if (d < 1e-6) {
          // Exactly on top of each other: part them sideways.
          dx = 1;
          dy = 0;
          d = 1;
          a.x -= 0.01;
        }
        const push = (BODY * 2 - d) / 2;
        a.x = clamp(a.x - (dx / d) * push, BODY, cols - BODY);
        a.y = clamp(a.y - (dy / d) * push, BODY, rows - BODY);
        b.x = clamp(b.x + (dx / d) * push, BODY, cols - BODY);
        b.y = clamp(b.y + (dy / d) * push, BODY, rows - BODY);
      }
    }
  }

  private canStun(p: Painter, now: number): boolean {
    return !this.stunned(p, now) && now >= p.guardUntil;
  }

  private stun(victim: Painter, by: Painter, now: number): void {
    let dx = victim.x - by.x;
    let dy = victim.y - by.y;
    const d = Math.hypot(dx, dy);
    if (d < 1e-6) {
      dx = by.dashX;
      dy = by.dashY;
    } else {
      dx /= d;
      dy /= d;
    }
    const speed = KNOCK / (KNOCK_MS / 1000);
    victim.stunUntil = now + STUN_MS;
    victim.guardUntil = now + STUN_MS + GUARD_MS;
    victim.dashUntil = 0;
    victim.knockX = dx * speed;
    victim.knockY = dy * speed;
    victim.knockUntil = now + KNOCK_MS;
    this.events.stun(victim, by);
  }

  /**
   * Every painter not stunned paints under their brush. A cell under two brushes
   * goes to the nearer painter (a dead heat leaves it as it is), so the order
   * painters are listed in never decides anything.
   */
  private paint(now: number): void {
    const active = this.painters.filter((p) => !this.stunned(p, now));
    const reach = BRUSH * BRUSH;
    for (const p of active) {
      this.floor.disc(p.x, p.y, BRUSH, (c, r) => {
        const cx = c + 0.5;
        const cy = r + 0.5;
        const mine = (cx - p.x) ** 2 + (cy - p.y) ** 2;
        for (const q of active) {
          if (q === p) continue;
          const theirs = (cx - q.x) ** 2 + (cy - q.y) ** 2;
          if (theirs <= reach && theirs <= mine) return;
        }
        this.take(p, c, r);
      });
    }
  }

  /** Gives a cell to a painter; returns true if it changed hands. */
  private take(p: Painter, c: number, r: number): boolean {
    const was = this.floor.set(c, r, p.seat);
    if (was === p.seat) return false;
    if (was !== 0 && this.live[was] === 1) {
      const i = r * this.floor.cols + c;
      const bit = 1 << p.seat;
      if ((this.floor.stolenBy[i]! & bit) === 0) {
        this.floor.stolenBy[i] = this.floor.stolenBy[i]! | bit;
        p.stolen += 1;
      }
    }
    return true;
  }

  private grow(now: number): void {
    for (const s of this.splats) {
      const k = Math.min(1, (now - s.from) / SPLAT_GROW_MS);
      // Out fast, then settling: an ease-out.
      const radius = s.radius * (1 - (1 - k) * (1 - k));
      this.floor.disc(s.x, s.y, radius, (c, r) => {
        const i = r * this.floor.cols + c;
        if (s.reached[i] === 1) return;
        s.reached[i] = 1;
        if (this.take(s.painter, c, r)) s.cells += 1;
      });
    }
    const done = this.splats.filter((s) => now - s.from >= SPLAT_GROW_MS);
    if (done.length === 0) return;
    this.splats = this.splats.filter((s) => now - s.from < SPLAT_GROW_MS);
    for (const s of done) this.events.splat(s.painter, s.cells);
  }

  private pickups(now: number): void {
    const pickup = this.pickup;
    if (pickup) {
      // Whoever is nearest takes it, if two arrive in the same step.
      let taker: Painter | null = null;
      let best = (BODY + PICKUP_RADIUS) ** 2;
      for (const p of this.painters) {
        if (this.stunned(p, now)) continue;
        const d = (p.x - pickup.x) ** 2 + (p.y - pickup.y) ** 2;
        if (d < best) {
          best = d;
          taker = p;
        }
      }
      if (taker) {
        this.pickup = null;
        this.nextPickupAt = now + this.random.int(PICKUP_GAP_MS[0], PICKUP_GAP_MS[1]);
        this.splats.push({ painter: taker, x: pickup.x, y: pickup.y, radius: this.splatRadius, from: now, cells: 0, reached: new Uint8Array(this.floor.size) });
        this.events.pickupTaken(taker, pickup);
      } else if (now - pickup.born >= PICKUP_LIFE_MS) {
        this.pickup = null;
        this.nextPickupAt = now + this.random.int(PICKUP_GAP_MS[0], PICKUP_GAP_MS[1]);
      }
      return;
    }
    if (now < this.nextPickupAt) return;
    const spot = this.pickupSpot();
    this.pickup = { x: spot.x, y: spot.y, born: now };
    this.events.pickupShown(this.pickup);
  }

  /** A spot well clear of every painter and the walls; the clearest of a few tries. */
  pickupSpot(): Vec2 {
    const { cols, rows } = this.floor;
    const margin = 3;
    let best: Vec2 = { x: cols / 2, y: rows / 2 };
    let bestGap = -1;
    for (let i = 0; i < 40; i++) {
      const spot = { x: this.random.float(margin, cols - margin), y: this.random.float(margin, rows - margin) };
      let gap = Infinity;
      for (const p of this.painters) gap = Math.min(gap, Math.hypot(p.x - spot.x, p.y - spot.y));
      if (gap >= PICKUP_CLEARANCE) return spot;
      if (gap > bestGap) {
        bestGap = gap;
        best = spot;
      }
    }
    return best;
  }

  /** A leaver's paint, a little more of it gone each step. */
  private fade(): void {
    if (this.fading.length === 0) return;
    const { cols } = this.floor;
    for (const f of this.fading) {
      for (const k of f.cells.splice(0, f.perStep)) {
        if (this.floor.owner[k] === f.seat) this.floor.set(k % cols, Math.floor(k / cols), 0);
      }
    }
    this.fading = this.fading.filter((f) => f.cells.length > 0);
  }
}

// ---------------------------------------------------------------------------
// Places and points
// ---------------------------------------------------------------------------

export interface RoundResult {
  id: string;
  cells: number;
  /** 1-based. Equal floor shares a place; the next group takes the next place. */
  place: number;
  points: number;
}

/**
 * A round's places by floor held, best first. Equal floor shares the place and
 * its points, and the next group takes the next place (as the platform scores
 * a game). Only floor counts: a player with none scores nothing.
 */
export function rankRound(entries: readonly { id: string; cells: number }[]): RoundResult[] {
  const sorted = entries.slice().sort((a, b) => b.cells - a.cells);
  const out: RoundResult[] = [];
  let place = 0;
  let last = Number.NaN;
  for (const e of sorted) {
    if (e.cells !== last) place += 1;
    last = e.cells;
    out.push({ id: e.id, cells: e.cells, place, points: e.cells > 0 ? (ROUND_POINTS[place - 1] ?? 0) : 0 });
  }
  return out;
}

/**
 * The game's placements: most points first. Equal points are split by all the
 * floor held at the ends of rounds; equal on both, they share the place.
 */
export function rankGame(entries: readonly { id: string; points: number; floor: number }[]): string[][] {
  const sorted = entries.slice().sort((a, b) => b.points - a.points || b.floor - a.floor);
  const groups: string[][] = [];
  let last: { points: number; floor: number } | null = null;
  for (const e of sorted) {
    if (last && last.points === e.points && last.floor === e.floor) groups[groups.length - 1]!.push(e.id);
    else groups.push([e.id]);
    last = e;
  }
  return groups;
}
