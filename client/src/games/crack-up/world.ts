// Crack Up's rules: walkers on a floor of tiles. Stepping onto a whole tile
// cracks it. Stepping onto a cracked one starts it giving way: a beat later it
// breaks if anyone is still on it, dropping them, and settles back, cracked, if
// not. So a runner who keeps moving gets across and leaves the crack for the
// next one; holes open only under falls and in quakes. Walking into someone
// shakes both their tiles: both start to give. Shove pushes whoever is in
// front; a walker shoved onto a crack cannot steer off it in time. From 40 s,
// quakes break the cracked tiles nobody stands on, later the ones under
// players too, and crack a growing share of what is left, until nothing is.
//
// No platform calls here: the host sets each walker's stick, steps the world
// with the game clock, and hears back through `WorldEvents`. Tile units and
// milliseconds throughout (speeds in tiles a second).

import { angleDelta, separateCircles } from '../../sdk/helpers.ts';
import { CRACKED, HOLE, WHOLE } from './floor.ts';
import type { Floor } from './floor.ts';

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------

/** Body radius. Players are solid and bump each other. */
export const BODY = 0.3;
/** Feet must be this far past a tile's border before the next tile counts, so a nudge on a border never flickers. */
export const STEP_IN = 0.1;
export const WALK = 2.6;
/** How quickly a walker reaches the stick's speed, per second: crisp, with a touch of slide. */
export const GRIP = 14;
/** Shove reaches walkers whose middle is this close... */
export const SHOVE_REACH = 1.35;
/** ...and no more than this far (radians) either side of where the shover faces. */
export const SHOVE_ARC = (55 * Math.PI) / 180;
/** A shoved walker starts sliding this fast, away from the shover... */
export const SHOVE_SPEED = 7;
/** ...slowing this much a second, and cannot steer until STUN_MS has passed (the whole slide): about a tile and a half. */
export const SLIDE_DECEL = 15;
export const STUN_MS = 450;
/**
 * A cracked tile gives way this long after the last step onto it (or a walk
 * into someone on it): it breaks under whoever is on it then, and holds if
 * nobody is. Crossing a tile at a walk takes about 0.35 s straight and 0.5 s
 * corner to corner, so anyone who keeps moving gets over; a stop on it does not.
 */
export const GIVE_MS = 600;
/** The phone's Shove button rests this long after each press. */
export const SHOVE_COOLDOWN_MS = 900;
/** The game takes a shove this soon after the last: a little less than the button's rest, for lag. */
export const SHOVE_GAP_MS = 750;
/** A fall this soon after being shoved is the shover's knock-out. */
export const CREDIT_MS = 2500;
/** The first quake, from the start of the round. */
export const QUAKE_FIRST_MS = 40_000;
export const QUAKE_EVERY_MS = 7000;
/** The floor shudders this long before each quake. */
export const SHUDDER_MS = 1500;
/** From this quake on, a cracked tile under a player breaks too, unless they stepped onto it during the shudder. */
export const QUAKE_UNDER_FROM = 3;
/** The share of the whole tiles left that each quake cracks; the last value repeats. */
export const SCATTER: readonly number[] = [0.1, 0.2, 0.35, 0.5, 0.7, 1];
/** The quake that breaks what is left: after the one that cracks every whole tile, none can be stepped on fresh. */
export const LAST_QUAKE = SCATTER.indexOf(1) + 2;

/** Why a walker fell. A fall with a `by` is told as "by Sam" instead. */
export type FallCause = 'crack' | 'hole' | 'quake';

export interface Walker {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** The stick, set by the host each step: each -1..1. */
  sx: number;
  sy: number;
  /** Where it faces, and shoves. Radians, 0 is right, clockwise. */
  face: number;
  /** The tile it stands on, and since when. */
  on: number;
  onAt: number;
  out: boolean;
  outAt: number;
  cause: FallCause | null;
  /** Who gets the knock-out for its fall. */
  by: string | null;
  /** Shoved: sliding, and cannot steer, until then. */
  stunUntil: number;
  /** A giving tile it was shoved onto: it cannot steer while it is still on it. -1 for none. */
  held: number;
  /** Its last shove. */
  shoveAt: number;
  shovedBy: string | null;
  shovedAt: number;
  /** Tiles cracked under its feet this round. */
  cracks: number;
}

export interface WorldEvents {
  /** A step cracked a whole tile. */
  crack(walker: Walker, tile: number): void;
  /** A cracked tile was stepped onto (again), or shaken by a bump: it gives way in GIVE_MS, if anyone is still on it. */
  give(tile: number): void;
  /** A tile broke: it gave way, or a quake. */
  broke(tile: number): void;
  fall(walker: Walker, by: Walker | null, cause: FallCause): void;
  /** A shove, and the walkers it pushed (maybe none). */
  shove(walker: Walker, hit: readonly Walker[]): void;
  /** The floor starts shuddering before quake `n` (from 1). */
  shudder(n: number): void;
  quake(n: number): void;
}

export class World {
  readonly cols: number;
  readonly rows: number;
  readonly cells: Uint8Array;
  /** When each tile cracked, on the game clock. */
  readonly crackedAt: Float64Array;
  /** When each tile broke, for drawing it falling away. */
  readonly brokeAt: Float64Array;
  /** When each cracked tile gives way, while someone has just stepped onto it; Infinity otherwise. */
  readonly giveAt: Float64Array;
  /** The tiles giving way: since when, and who gets the knock-out for anyone already on it then. */
  private readonly giving = new Map<number, { by: string | null; start: number }>();
  readonly walkers = new Map<string, Walker>();
  readonly groups: readonly number[][];
  /** The round's start, on the game clock: quakes count from here. */
  readonly start: number;
  /** Quakes so far. */
  quakes = 0;
  /** The coming quake's number while the floor shudders, else 0. */
  shuddering = 0;
  shudderAt = 0;
  /** When the last quake struck. */
  quakeAt = Number.NEGATIVE_INFINITY;
  /** Whole tiles the coming quake will crack. */
  readonly planned = new Set<number>();
  private readonly events: Partial<WorldEvents>;

  constructor(floor: Floor, events: Partial<WorldEvents>, now: number) {
    this.cols = floor.cols;
    this.rows = floor.rows;
    this.cells = floor.cells.slice();
    this.crackedAt = new Float64Array(this.cells.length).fill(Number.NEGATIVE_INFINITY);
    this.brokeAt = new Float64Array(this.cells.length).fill(Number.NEGATIVE_INFINITY);
    this.giveAt = new Float64Array(this.cells.length).fill(Number.POSITIVE_INFINITY);
    this.groups = floor.groups;
    this.events = events;
    this.start = now;
  }

  /** When quake `n` (from 1) strikes. */
  quakeTime(n: number): number {
    return this.start + QUAKE_FIRST_MS + (n - 1) * QUAKE_EVERY_MS;
  }

  /** The tile under a point, or -1 off the floor. */
  tileAt(x: number, y: number): number {
    const c = Math.floor(x);
    const r = Math.floor(y);
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return -1;
    return r * this.cols + c;
  }

  standing(): Walker[] {
    return [...this.walkers.values()].filter((w) => !w.out);
  }

  /** Puts a walker in the middle of a tile, which cracks under it. */
  addWalker(id: string, c: number, r: number, now: number): Walker {
    const on = r * this.cols + c;
    const w: Walker = {
      id,
      x: c + 0.5,
      y: r + 0.5,
      vx: 0,
      vy: 0,
      sx: 0,
      sy: 0,
      face: c + 0.5 < this.cols / 2 ? 0 : Math.PI,
      on,
      onAt: now,
      out: false,
      outAt: 0,
      cause: null,
      by: null,
      stunUntil: 0,
      held: -1,
      shoveAt: Number.NEGATIVE_INFINITY,
      shovedBy: null,
      shovedAt: Number.NEGATIVE_INFINITY,
      cracks: 0,
    };
    this.cells[on] = CRACKED;
    this.crackedAt[on] = now;
    this.walkers.set(id, w);
    return w;
  }

  removeWalker(id: string): void {
    this.walkers.delete(id);
  }

  // --- Shove ----------------------------------------------------------------

  /** Pushes every walker in reach in front. Null when it is too soon after the last shove. */
  shove(w: Walker, now: number): Walker[] | null {
    if (w.out || now - w.shoveAt < SHOVE_GAP_MS) return null;
    w.shoveAt = now;
    const hit: Walker[] = [];
    for (const v of this.walkers.values()) {
      if (v === w || v.out) continue;
      const dx = v.x - w.x;
      const dy = v.y - w.y;
      const d = Math.hypot(dx, dy);
      if (d > SHOVE_REACH) continue;
      if (d > 1e-6 && Math.abs(angleDelta(w.face, Math.atan2(dy, dx))) > SHOVE_ARC) continue;
      const nx = d > 1e-6 ? dx / d : Math.cos(w.face);
      const ny = d > 1e-6 ? dy / d : Math.sin(w.face);
      v.vx = nx * SHOVE_SPEED;
      v.vy = ny * SHOVE_SPEED;
      v.stunUntil = now + STUN_MS;
      v.shovedBy = w.id;
      v.shovedAt = now;
      hit.push(v);
    }
    this.events.shove?.(w, hit);
    return hit;
  }

  // --- The step ---------------------------------------------------------------

  step(dt: number, now: number): void {
    if (!this.shuddering && now >= this.quakeTime(this.quakes + 1) - SHUDDER_MS) this.beginShudder(this.quakes + 1, now);

    const standing = this.standing();
    for (const w of standing) this.move(w, dt, now);
    for (let i = 0; i < standing.length; i++) {
      for (let j = i + 1; j < standing.length; j++) {
        const a = standing[i]!;
        const b = standing[j]!;
        const ca = { x: a.x, y: a.y, r: BODY };
        const cb = { x: b.x, y: b.y, r: BODY };
        if (!separateCircles(ca, cb)) continue;
        a.x = ca.x;
        a.y = ca.y;
        b.x = cb.x;
        b.y = cb.y;
        this.bump(a, b, now);
      }
    }
    for (const w of standing) if (!w.out) this.settle(w, now);
    for (const tile of [...this.giving.keys()]) if (now >= this.giveAt[tile]!) this.giveWay(tile, now);

    if (this.shuddering && now >= this.quakeTime(this.shuddering)) this.quake(now);
  }

  private move(w: Walker, dt: number, now: number): void {
    if (now < w.stunUntil || w.held === w.on) {
      const speed = Math.hypot(w.vx, w.vy);
      const k = speed > 0 ? Math.max(0, speed - SLIDE_DECEL * dt) / speed : 0;
      w.vx *= k;
      w.vy *= k;
    } else {
      let sx = w.sx;
      let sy = w.sy;
      const len = Math.hypot(sx, sy);
      if (len > 1) {
        sx /= len;
        sy /= len;
      }
      if (len > 0.2) w.face = Math.atan2(sy, sx);
      const k = Math.min(1, GRIP * dt);
      w.vx += (sx * WALK - w.vx) * k;
      w.vy += (sy * WALK - w.vy) * k;
    }
    w.x += w.vx * dt;
    w.y += w.vy * dt;
  }

  /** Has the walker stepped off its tile? Then it is on the tile under its feet. */
  private settle(w: Walker, now: number): void {
    const c = w.on % this.cols;
    const r = Math.floor(w.on / this.cols);
    if (w.x >= c - STEP_IN && w.x < c + 1 + STEP_IN && w.y >= r - STEP_IN && w.y < r + 1 + STEP_IN) return;
    this.stepOnto(w, this.tileAt(w.x, w.y), now);
  }

  /** Who gets the knock-out if this walker falls now. */
  private shover(w: Walker, now: number): Walker | null {
    if (!w.shovedBy || now - w.shovedAt > CREDIT_MS) return null;
    return this.walkers.get(w.shovedBy) ?? null;
  }

  private stepOnto(w: Walker, tile: number, now: number): void {
    const culprit = this.shover(w, now);
    if (tile < 0 || this.cells[tile] === HOLE) {
      this.fall(w, culprit, 'hole', now);
      return;
    }
    const stuck = now < w.stunUntil || w.held === w.on;
    w.on = tile;
    w.onAt = now;
    if (this.cells[tile] === WHOLE) {
      this.cells[tile] = CRACKED;
      this.crackedAt[tile] = now;
      w.cracks += 1;
      this.events.crack?.(w, tile);
      return;
    }
    // A cracked tile: it gives way a beat from this step, even if it was
    // already giving. A shoved walker cannot steer off it; one still sliding
    // may slide over.
    this.startGiving(tile, culprit ?? w, now, true);
    if (stuck) w.held = tile;
  }

  /**
   * Starts a cracked tile's beat, unless it is running already and this is
   * not a fresh step (`again`). `by` gets the knock-out for anyone already on it.
   */
  private startGiving(tile: number, by: Walker | null, now: number, again = false): void {
    if (this.cells[tile] !== CRACKED || (this.giving.has(tile) && !again)) return;
    this.giveAt[tile] = now + GIVE_MS;
    this.giving.set(tile, { by: by?.id ?? null, start: now });
    this.events.give?.(tile);
  }

  /**
   * Two walkers touched: it shakes both their tiles, which start to give. The
   * one who walked into the other is to blame for the other's fall (or whoever
   * shoved them); nobody for their own. A shoved walker is held on its tile.
   */
  private bump(a: Walker, b: Walker, now: number): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.hypot(dx, dy) || 1;
    const aIn = (a.vx * dx + a.vy * dy) / d;
    const bIn = -(b.vx * dx + b.vy * dy) / d;
    const blame = (w: Walker): Walker => this.shover(w, now) ?? w;
    this.startGiving(b.on, aIn >= bIn ? blame(a) : this.shover(b, now), now);
    this.startGiving(a.on, bIn > aIn ? blame(b) : this.shover(a, now), now);
    for (const w of [a, b]) if (now < w.stunUntil && this.giving.has(w.on)) w.held = w.on;
  }

  /**
   * A cracked tile's beat is up: it breaks, and drops whoever stands on it.
   * Someone already on it when the beat started was knocked in by the one who
   * stepped on (or by whoever shoved that one there). Feet just over a border
   * are on the next tile.
   */
  private giveWay(tile: number, now: number): void {
    const beat = this.giving.get(tile)!;
    const c = tile % this.cols;
    const r = Math.floor(tile / this.cols);
    const inside = (v: Walker): boolean => v.x >= c && v.x < c + 1 && v.y >= r && v.y < r + 1;
    const riders = this.standing().filter((v) => v.on === tile);
    // Feet just over a border are on the next tile.
    for (const v of riders) if (!inside(v)) this.stepOnto(v, this.tileAt(v.x, v.y), now);
    const left = riders.filter((v) => !v.out && v.on === tile);
    if (left.length === 0) {
      // Nobody on it: it settles back, cracked.
      this.giveAt[tile] = Number.POSITIVE_INFINITY;
      this.giving.delete(tile);
      return;
    }
    this.breakTile(tile, now);
    for (const v of left) {
      let by = this.shover(v, now);
      if (!by && v.onAt < beat.start && beat.by !== v.id) by = (beat.by && this.walkers.get(beat.by)) || null;
      this.fall(v, by, 'crack', now);
    }
  }

  private breakTile(tile: number, now: number): void {
    this.cells[tile] = HOLE;
    this.brokeAt[tile] = now;
    this.giveAt[tile] = Number.POSITIVE_INFINITY;
    this.giving.delete(tile);
    this.events.broke?.(tile);
  }

  private fall(w: Walker, by: Walker | null, cause: FallCause, now: number): void {
    if (w.out) return;
    w.out = true;
    w.outAt = now;
    w.cause = cause;
    w.by = by?.id ?? null;
    w.vx = 0;
    w.vy = 0;
    this.events.fall?.(w, by, cause);
  }

  // --- Quakes -----------------------------------------------------------------

  private occupied(tile: number): boolean {
    for (const w of this.walkers.values()) if (!w.out && w.on === tile) return true;
    return false;
  }

  /** Whether the coming quake would break this cracked tile, if it struck now. */
  private doomed(tile: number, n: number): boolean {
    if (!this.occupied(tile)) return true;
    return n >= QUAKE_UNDER_FROM && this.crackedAt[tile]! < this.shudderAt;
  }

  /** For drawing: the coming quake would break this tile. Changes as players move. */
  willBreak(tile: number): boolean {
    return this.shuddering > 0 && this.cells[tile] === CRACKED && this.doomed(tile, this.shuddering);
  }

  /** The share of the whole tiles quake `n` cracks. */
  static scatter(n: number): number {
    return SCATTER[Math.min(n, SCATTER.length) - 1]!;
  }

  private beginShudder(n: number, now: number): void {
    this.shuddering = n;
    this.shudderAt = now;
    // Which whole tiles it will crack is settled now, so the hairlines on the TV tell the truth.
    this.planned.clear();
    let whole = 0;
    for (const v of this.cells) if (v === WHOLE) whole += 1;
    const share = World.scatter(n);
    const target = share >= 1 ? whole : Math.ceil(whole * share);
    for (const group of this.groups) {
      if (this.planned.size >= target) break;
      for (const i of group) if (this.cells[i] === WHOLE) this.planned.add(i);
    }
    this.events.shudder?.(n);
  }

  private quake(now: number): void {
    const n = this.shuddering;
    const doomed: number[] = [];
    for (let i = 0; i < this.cells.length; i++) if (this.cells[i] === CRACKED && this.doomed(i, n)) doomed.push(i);
    for (const tile of doomed) {
      const riders = this.standing().filter((w) => w.on === tile);
      this.breakTile(tile, now);
      for (const w of riders) this.fall(w, null, 'quake', now);
    }
    for (const i of this.planned) {
      if (this.cells[i] !== WHOLE) continue;
      this.cells[i] = CRACKED;
      this.crackedAt[i] = now;
    }
    this.planned.clear();
    this.quakes = n;
    this.shuddering = 0;
    this.quakeAt = now;
    this.events.quake?.(n);
  }
}
