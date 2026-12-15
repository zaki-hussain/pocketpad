// Snowball Fort's world: the snowballers, the snow blocks and the snowballs in
// the air. No platform calls here: the host drives it with stick input and the
// game clock, and hears what happened through `WorldEvents`, so the rules can
// be tested on their own.
//
// Heights are in the same pixels as the ground. A snowball leaves the hand
// above every wall and comes down in an arc, so it is only low as it lands:
// then it hits the first thing it meets, a block of the other fort taller
// than it is at that point, or an enemy. Teammates and your own fort's walls
// never stop it.
//
// Each standing block also casts a shadow away from the thrower, SHADOW px
// per layer deep: a snowball that would come down in it clips the block
// instead, and a player standing in it is never hit by that thrower's
// snowballs. So the landing ring is honest: dashed on a block means nobody is
// hit, and a hugged wall is real cover. Drawing lifts things by height × LIFT.

import { circleRectHit, clamp, lerp, pushOut, separateCircles } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { BLOCK, FIELD, cellRect, halfOf, rival } from './field.ts';
import type { Fort, Side } from './field.ts';

// ---------------------------------------------------------------------------
// Tuning. Stage pixels, seconds and milliseconds.
// ---------------------------------------------------------------------------

export const PLAYER_RADIUS = 28;
/** A snowball lower than this hits a player it passes. */
export const PLAYER_HEIGHT = 60;
export const WALK_SPEED = 270;
/** Holding Throw this long reaches the furthest. */
export const CHARGE_MS = 1300;
export const MIN_REACH = 120;
export const MAX_REACH = 1000;
/** After a throw, the next snowball is ready this much later. */
export const RELOAD_MS = 600;
/** Where a snowball leaves the hand: above the tallest wall. */
export const HAND_HEIGHT = 80;
/** How high the arc rises above the straight line, as a share of the reach. */
export const ARC = 0.3;
export const MIN_ARC = 60;
/** Time in the air for the shortest and the longest throw. */
export const FLIGHT_MS: readonly [number, number] = [400, 850];
export const BALL_RADIUS = 12;
/** On landing, enemies this close to the spot (plus their own radius) are hit. */
export const SPLAT_RADIUS = 30;
export const HEARTS = 3;
export const MAX_HEARTS = 6;
/** After a hit, no more hits for this long. */
export const SAFE_MS = 600;
/** A hit shoves the player on, this fast at first, slowing at SHOVE_DAMP a second (about 36 px in all). */
export const SHOVE = 320;
export const SHOVE_DAMP = 9;
export const LAYERS = 3;
export const LAYER_HEIGHT = 26;
/** On screen, a height is drawn this many pixels up per pixel. */
export const LIFT = 0.7;
/** How far behind a standing block (widened by a snowball) its shadow reaches, per layer left. */
export const SHADOW = 20;
/** A snowball's path is checked every this many pixels along the ground. */
const SWEEP_STEP = 5;

// ---------------------------------------------------------------------------
// Things in the world
// ---------------------------------------------------------------------------

export interface Snowballer {
  id: string;
  side: Side;
  x: number;
  y: number;
  /** Where they face, and so where they aim. Radians, 0 is right, clockwise. */
  facing: number;
  hearts: number;
  maxHearts: number;
  /** Wind-up and reload, quicker for the smaller side. */
  chargeMs: number;
  reloadMs: number;
  /** When the wind-up began, or -1 when not winding up. */
  aimFrom: number;
  /** The next snowball is ready at this time. */
  reloadUntil: number;
  safeUntil: number;
  /** The shove from a hit, dying away. */
  kx: number;
  ky: number;
  out: boolean;
  outAt: number;
  hitAt: number;
  thrownAt: number;
  /** How far they have walked, for the waddle. */
  walked: number;
}

export interface Block {
  side: Side;
  /** Top-left corner of its footprint. */
  x: number;
  y: number;
  /** Snow layers left; 0 is a flat heap that stops nothing. */
  layers: number;
  hitAt: number;
}

/** Where a snowball will end: on the ground, or against a block. */
export interface Landing {
  x: number;
  y: number;
  h: number;
  block: Block | null;
}

export interface Ball {
  owner: Snowballer;
  sx: number;
  sy: number;
  /** Where it comes down if nothing is in the way. */
  tx: number;
  ty: number;
  arc: number;
  flightMs: number;
  born: number;
  /** How far along its flight, 0 to 1. */
  s: number;
  /** Its path is checked at n points (one every SWEEP_STEP px); the first k are done. */
  n: number;
  k: number;
  x: number;
  y: number;
  h: number;
  /** Where it will end, as things stand: shown on the TV until it does. */
  ring: Landing;
}

/** A short-lived effect for the renderer. */
export interface Puff {
  kind: 'block' | 'player' | 'ground' | 'crumble' | 'thaw';
  x: number;
  y: number;
  h: number;
  at: number;
}

/** A splash of snow left on the ground where a snowball landed. */
export interface Splat {
  x: number;
  y: number;
  at: number;
  owner: string;
}

export interface WorldEvents {
  thrown(thrower: Snowballer): void;
  /** `target` has lost a heart already; `target.out` says if that was the last. */
  hit(target: Snowballer, by: Snowballer): void;
  /** A block lost a layer already: to a snowball (`by`), or to the thaw (null). */
  block(block: Block, by: Snowballer | null): void;
}

export interface Edge {
  hearts: number;
  chargeMs: number;
  reloadMs: number;
}

export const NO_EDGE: Edge = { hearts: HEARTS, chargeMs: CHARGE_MS, reloadMs: RELOAD_MS };

/** The height of a snowball `s` of the way along an arc that rises `arc` above the straight line. */
export function heightAt(s: number, arc: number): number {
  return HAND_HEIGHT * (1 - s) + 4 * arc * s * (1 - s);
}

export function blockHeight(block: Block): number {
  return block.layers * LAYER_HEIGHT;
}

export function blockRect(block: Block): Rect {
  return { x: block.x, y: block.y, w: BLOCK, h: BLOCK };
}

/** How many points along a throw of this length its path is checked at. */
function pointsFor(len: number): number {
  return Math.max(1, Math.ceil(len / SWEEP_STEP));
}

/**
 * Where the segment from (sx, sy) along (dx, dy), for s from 0 to 1, is inside
 * the box: the s it goes in and comes out at, or null if it misses.
 */
function crossing(sx: number, sy: number, dx: number, dy: number, x0: number, y0: number, x1: number, y1: number): { in: number; out: number } | null {
  let lo = 0;
  let hi = 1;
  for (const [p, d, a, b] of [
    [sx, dx, x0, x1],
    [sy, dy, y0, y1],
  ] as const) {
    if (Math.abs(d) < 1e-9) {
      if (p < a || p > b) return null;
      continue;
    }
    const t0 = (a - p) / d;
    const t1 = (b - p) / d;
    lo = Math.max(lo, Math.min(t0, t1));
    hi = Math.min(hi, Math.max(t0, t1));
    if (lo > hi) return null;
  }
  return { in: lo, out: hi };
}

const SPLAT_LIFE_MS = 5000;
const MAX_SPLATS = 60;
const PUFF_LIFE_MS = 700;

export class World {
  readonly players = new Map<string, Snowballer>();
  readonly blocks: Block[] = [];
  balls: Ball[] = [];
  puffs: Puff[] = [];
  splats: Splat[] = [];
  private readonly events: WorldEvents;

  constructor(fort: Fort, events: WorldEvents) {
    this.events = events;
    for (const side of [1, 2] as const) {
      for (const [c, r] of fort.cells) {
        const rect = cellRect(side, c, r);
        this.blocks.push({ side, x: rect.x, y: rect.y, layers: LAYERS, hitAt: -Infinity });
      }
    }
  }

  addPlayer(id: string, side: Side, x: number, y: number, edge: Edge = NO_EDGE): Snowballer {
    const p: Snowballer = {
      id,
      side,
      x,
      y,
      facing: side === 1 ? 0 : Math.PI,
      hearts: edge.hearts,
      maxHearts: edge.hearts,
      chargeMs: edge.chargeMs,
      reloadMs: edge.reloadMs,
      aimFrom: -1,
      reloadUntil: 0,
      safeUntil: 0,
      kx: 0,
      ky: 0,
      out: false,
      outAt: -1,
      hitAt: -Infinity,
      thrownAt: -Infinity,
      walked: 0,
    };
    this.players.set(id, p);
    return p;
  }

  /** Gone from the game: the player and their snowballs in the air. */
  removePlayer(id: string): void {
    this.players.delete(id);
    this.balls = this.balls.filter((b) => b.owner.id !== id);
  }

  standing(side: Side): Snowballer[] {
    return [...this.players.values()].filter((p) => p.side === side && !p.out);
  }

  // --- Walking and aiming ---

  /** One step of stick input. While winding up the feet stay planted and the stick only aims. */
  walk(p: Snowballer, sx: number, sy: number, dt: number): void {
    if (p.out) return;
    const mag = Math.hypot(sx, sy);
    if (p.aimFrom >= 0) {
      if (mag > 0.3) p.facing = Math.atan2(sy, sx);
      return;
    }
    if (mag < 0.05) return;
    p.x += sx * WALK_SPEED * dt;
    p.y += sy * WALK_SPEED * dt;
    p.walked += mag * WALK_SPEED * dt;
    if (mag > 0.2) p.facing = Math.atan2(sy, sx);
  }

  /** Can this player start a wind-up now? */
  ready(p: Snowballer, now: number): boolean {
    return !p.out && p.aimFrom < 0 && now >= p.reloadUntil;
  }

  /** Starts a wind-up. False when out, already winding up, or still making the next snowball. */
  press(p: Snowballer, now: number): boolean {
    if (!this.ready(p, now)) return false;
    p.aimFrom = now;
    return true;
  }

  /** Drops a wind-up without throwing. */
  cancel(p: Snowballer): void {
    p.aimFrom = -1;
  }

  /** How far the wind-up has gone, 0 to 1. */
  charge(p: Snowballer, now: number): number {
    if (p.aimFrom < 0) return 0;
    return clamp((now - p.aimFrom) / p.chargeMs, 0, 1);
  }

  /** Where a throw from `p` with this charge comes down on open ground, kept inside the field. */
  target(p: Snowballer, charge: number): { x: number; y: number; reach: number } {
    const dx = Math.cos(p.facing);
    const dy = Math.sin(p.facing);
    let reach = lerp(MIN_REACH, MAX_REACH, charge);
    const m = BALL_RADIUS;
    if (dx > 1e-6) reach = Math.min(reach, (FIELD.x + FIELD.w - m - p.x) / dx);
    if (dx < -1e-6) reach = Math.min(reach, (FIELD.x + m - p.x) / dx);
    if (dy > 1e-6) reach = Math.min(reach, (FIELD.y + FIELD.h - m - p.y) / dy);
    if (dy < -1e-6) reach = Math.min(reach, (FIELD.y + m - p.y) / dy);
    reach = Math.max(0, reach);
    return { x: p.x + dx * reach, y: p.y + dy * reach, reach };
  }

  /** The arc a snowball of this reach flies: how high it rises, and how long it is in the air. */
  static arcFor(reach: number): { arc: number; flightMs: number } {
    return { arc: Math.max(MIN_ARC, ARC * reach), flightMs: lerp(FLIGHT_MS[0], FLIGHT_MS[1], clamp(reach / MAX_REACH, 0, 1)) };
  }

  /** A standing block not of `side`'s fort whose footprint (widened by a snowball) holds this point, and that is taller than `h`. */
  private blockAt(side: Side, x: number, y: number, h: number): Block | null {
    for (const b of this.blocks) {
      if (b.side === side || b.layers <= 0 || h >= blockHeight(b)) continue;
      if (x >= b.x - BALL_RADIUS && x <= b.x + BLOCK + BALL_RADIUS && y >= b.y - BALL_RADIUS && y <= b.y + BLOCK + BALL_RADIUS) return b;
    }
    return null;
  }

  /**
   * The standing block of `side`'s fort that shades the point (x, y) from a
   * snowball thrown at (sx, sy): the line between them crosses the block
   * (widened by a snowball) and comes out of it at most SHADOW px per layer
   * before the point. `s` is where it comes out, as a share of the way.
   * The block nearest the thrower wins.
   */
  shade(side: Side, sx: number, sy: number, x: number, y: number): { block: Block; s: number } | null {
    const dx = x - sx;
    const dy = y - sy;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return null;
    let best: { block: Block; s: number } | null = null;
    const m = BALL_RADIUS;
    for (const b of this.blocks) {
      if (b.side !== side || b.layers <= 0) continue;
      const span = crossing(sx, sy, dx, dy, b.x - m, b.y - m, b.x + BLOCK + m, b.y + BLOCK + m);
      if (!span || span.in <= 0) continue;
      if ((1 - span.out) * len > SHADOW * b.layers) continue;
      if (!best || span.out < best.s) best = { block: b, s: span.out };
    }
    return best;
  }

  /** Is `p` in the shadow of one of their own fort's blocks, from a snowball thrown at (sx, sy)? */
  covered(p: Snowballer, sx: number, sy: number): boolean {
    return this.shade(p.side, sx, sy, p.x, p.y) !== null;
  }

  /**
   * Where a snowball thrown by `side` from (sx, sy) towards (tx, ty) ends, as
   * the walls stand now, checking its path from point `k0` of its n on: the
   * first block lower down than it is, or the block whose shadow it would come
   * down in (it clips the top), or the ground.
   */
  endOf(side: Side, sx: number, sy: number, tx: number, ty: number, arc: number, k0 = 0): Landing {
    const n = pointsFor(Math.hypot(tx - sx, ty - sy));
    const clip = this.clipFor(side, sx, sy, tx, ty, arc);
    for (let k = k0 + 1; k <= n; k++) {
      const end = this.meets(side, sx, sy, tx, ty, arc, k / n, clip);
      if (end) return end;
    }
    return { x: tx, y: ty, h: 0, block: null };
  }

  /** The block a snowball coming down at (tx, ty) clips, because that spot is in its shadow, and where. */
  private clipFor(side: Side, sx: number, sy: number, tx: number, ty: number, arc: number): { s: number; end: Landing } | null {
    const shade = this.shade(rival(side), sx, sy, tx, ty);
    if (!shade) return null;
    const { s, block } = shade;
    return { s, end: { x: sx + (tx - sx) * s, y: sy + (ty - sy) * s, h: Math.min(heightAt(s, arc), blockHeight(block)), block } };
  }

  /** What a snowball meets `s` of the way along its path, if anything stops it there. */
  private meets(side: Side, sx: number, sy: number, tx: number, ty: number, arc: number, s: number, clip: { s: number; end: Landing } | null): Landing | null {
    if (clip && s >= clip.s) return clip.end;
    const x = sx + (tx - sx) * s;
    const y = sy + (ty - sy) * s;
    const h = heightAt(s, arc);
    const block = this.blockAt(side, x, y, h);
    return block ? { x, y, h, block } : null;
  }

  /** Where the throw being wound up would end now, walls included, or null when not winding up. */
  aimPath(p: Snowballer, now: number): { sx: number; sy: number; tx: number; ty: number; arc: number; end: Landing } | null {
    if (p.aimFrom < 0 || p.out) return null;
    const to = this.target(p, this.charge(p, now));
    const { arc } = World.arcFor(to.reach);
    return { sx: p.x, sy: p.y, tx: to.x, ty: to.y, arc, end: this.endOf(p.side, p.x, p.y, to.x, to.y, arc) };
  }

  /** Lets the snowball go. Null when not winding up. */
  release(p: Snowballer, now: number): Ball | null {
    if (p.aimFrom < 0 || p.out) return null;
    const to = this.target(p, this.charge(p, now));
    const { arc, flightMs } = World.arcFor(to.reach);
    p.aimFrom = -1;
    p.reloadUntil = now + p.reloadMs;
    p.thrownAt = now;
    const ball: Ball = {
      owner: p,
      sx: p.x,
      sy: p.y,
      tx: to.x,
      ty: to.y,
      arc,
      flightMs,
      born: now,
      s: 0,
      n: pointsFor(Math.hypot(to.x - p.x, to.y - p.y)),
      k: 0,
      x: p.x,
      y: p.y,
      h: HAND_HEIGHT,
      ring: this.endOf(p.side, p.x, p.y, to.x, to.y, arc),
    };
    this.balls.push(ball);
    this.events.thrown(p);
    return ball;
  }

  // --- The step ---

  /** Moves the shoves, keeps everyone in their half and out of the walls, and flies the snowballs. */
  step(dt: number, now: number): void {
    const decay = Math.exp(-SHOVE_DAMP * dt);
    for (const p of this.players.values()) {
      if (p.out) continue;
      p.x += p.kx * dt;
      p.y += p.ky * dt;
      p.kx *= decay;
      p.ky *= decay;
      if (Math.abs(p.kx) + Math.abs(p.ky) < 1) p.kx = p.ky = 0;
    }
    this.settle();
    for (const ball of [...this.balls]) this.fly(ball, now);
    this.puffs = this.puffs.filter((f) => now - f.at < PUFF_LIFE_MS);
    if (this.splats.length > MAX_SPLATS) this.splats.splice(0, this.splats.length - MAX_SPLATS);
    this.splats = this.splats.filter((s) => now - s.at < SPLAT_LIFE_MS);
  }

  /** Pushes players out of blocks and each other, inside their own half. */
  private settle(): void {
    const list = [...this.players.values()].filter((p) => !p.out);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i]!;
          const b = list[j]!;
          const ca = { x: a.x, y: a.y, r: PLAYER_RADIUS };
          const cb = { x: b.x, y: b.y, r: PLAYER_RADIUS };
          if (separateCircles(ca, cb)) {
            a.x = ca.x;
            a.y = ca.y;
            b.x = cb.x;
            b.y = cb.y;
          }
        }
      }
      for (const p of list) {
        for (const block of this.blocks) {
          if (block.layers <= 0) continue;
          const hit = circleRectHit({ x: p.x, y: p.y, r: PLAYER_RADIUS }, blockRect(block));
          if (hit) pushOut(p, hit);
        }
        const half = halfOf(p.side);
        p.x = clamp(p.x, half.x + PLAYER_RADIUS, half.x + half.w - PLAYER_RADIUS);
        p.y = clamp(p.y, half.y + PLAYER_RADIUS, half.y + half.h - PLAYER_RADIUS);
      }
    }
  }

  /**
   * Moves a snowball on to where the clock says it is, checking its path at
   * the same points the aim did, so it ends where its ring said it would.
   */
  private fly(ball: Ball, now: number): void {
    const side = ball.owner.side;
    const { sx, sy, tx, ty, arc, n } = ball;
    const s1 = clamp((now - ball.born) / ball.flightMs, 0, 1);
    const clip = this.clipFor(side, sx, sy, tx, ty, arc);
    while (ball.k < n && (ball.k + 1) / n <= s1 + 1e-9) {
      ball.k += 1;
      const s = ball.k / n;
      ball.s = s;
      ball.x = sx + (tx - sx) * s;
      ball.y = sy + (ty - sy) * s;
      ball.h = heightAt(s, arc);
      const end = this.meets(side, sx, sy, tx, ty, arc, s, clip);
      if (end?.block) {
        ball.x = end.x;
        ball.y = end.y;
        ball.h = end.h;
        this.end(ball);
        this.chip(end.block, ball.owner, now);
        this.puffs.push({ kind: 'block', x: end.x, y: end.y, h: end.h, at: now });
        return;
      }
      if (ball.k < n && ball.h < PLAYER_HEIGHT) {
        const target = this.enemyNear(ball, ball.x, ball.y, PLAYER_RADIUS + BALL_RADIUS, now);
        if (target) {
          this.end(ball);
          this.puffs.push({ kind: 'player', x: ball.x, y: ball.y, h: ball.h, at: now });
          this.hit(target, ball, now);
          return;
        }
      }
    }
    if (ball.k >= n) {
      ball.h = 0;
      this.land(ball, now);
      return;
    }
    ball.s = s1;
    ball.x = sx + (tx - sx) * s1;
    ball.y = sy + (ty - sy) * s1;
    ball.h = heightAt(s1, arc);
    // The walls may have changed since the throw: the ring shows where it ends now.
    ball.ring = this.endOf(side, sx, sy, tx, ty, arc, ball.k);
  }

  private land(ball: Ball, now: number): void {
    this.end(ball);
    ball.x = ball.tx;
    ball.y = ball.ty;
    this.puffs.push({ kind: 'ground', x: ball.x, y: ball.y, h: 0, at: now });
    this.splats.push({ x: ball.x, y: ball.y, at: now, owner: ball.owner.id });
    for (const p of [...this.players.values()]) {
      if (!this.canHit(ball, p, now)) continue;
      if (Math.hypot(p.x - ball.x, p.y - ball.y) <= SPLAT_RADIUS + PLAYER_RADIUS) this.hit(p, ball, now);
    }
  }

  private end(ball: Ball): void {
    this.balls = this.balls.filter((b) => b !== ball);
  }

  /** An enemy of the thrower, not safe from a recent hit, and not in cover from where it was thrown. */
  private canHit(ball: Ball, p: Snowballer, now: number): boolean {
    return !p.out && p.side !== ball.owner.side && now >= p.safeUntil && !this.covered(p, ball.sx, ball.sy);
  }

  private enemyNear(ball: Ball, x: number, y: number, range: number, now: number): Snowballer | null {
    let best: Snowballer | null = null;
    let bestD = range;
    for (const p of this.players.values()) {
      if (!this.canHit(ball, p, now)) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d <= bestD) {
        best = p;
        bestD = d;
      }
    }
    return best;
  }

  private hit(p: Snowballer, ball: Ball, now: number): void {
    p.hearts = Math.max(0, p.hearts - 1);
    p.safeUntil = now + SAFE_MS;
    p.hitAt = now;
    const dx = ball.tx - ball.sx;
    const dy = ball.ty - ball.sy;
    const d = Math.hypot(dx, dy) || 1;
    p.kx += (dx / d) * SHOVE;
    p.ky += (dy / d) * SHOVE;
    if (p.hearts === 0) {
      p.out = true;
      p.outAt = now;
      p.aimFrom = -1;
      p.kx = p.ky = 0;
    }
    this.events.hit(p, ball.owner);
  }

  /** A block loses a layer. */
  private chip(block: Block, by: Snowballer | null, now: number): void {
    if (block.layers <= 0) return;
    block.layers -= 1;
    block.hitAt = now;
    if (block.layers === 0) this.puffs.push({ kind: 'crumble', x: block.x + BLOCK / 2, y: block.y + BLOCK / 2, h: 0, at: now });
    this.events.block(block, by);
  }

  /** The thaw: every block loses a layer. Returns how many blocks were still standing. */
  thaw(now: number): number {
    let count = 0;
    for (const block of this.blocks) {
      if (block.layers <= 0) continue;
      count += 1;
      this.puffs.push({ kind: 'thaw', x: block.x + BLOCK / 2, y: block.y + BLOCK / 2, h: blockHeight(block), at: now });
      this.chip(block, null, now);
    }
    return count;
  }
}
