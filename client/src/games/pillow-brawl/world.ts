// Pillow Brawl's world: brawlers on a raft with pillows, and the water round it.
// A tap of Swing bops whoever is just in front; a held Swing winds up a wallop
// that swings wider and harder. Every hit adds dizzy stars, and each star makes
// the next hit throw further. The raft tips towards its load, swells roll
// across it, and whoever leaves the edge splashes in, swims back and climbs on.
//
// No platform calls here: the host steers it with stick input and the game
// clock, and hears what happened through `WorldEvents`. That keeps the rules
// testable on their own.

import type { SfxName } from '../../audio/index.ts';
import { angleDelta, approachAngle, circleCircleHit, clamp, lerp, wrapAngle } from '../../sdk/helpers.ts';
import type { Random, Rect } from '../../sdk/helpers.ts';
import { CENTRE, WATER, nearestEdge, outside, reach } from './rafts.ts';
import type { Raft } from './rafts.ts';

// ---------------------------------------------------------------------------
// Tuning. Stage pixels, seconds and milliseconds.
// ---------------------------------------------------------------------------

export const BODY_RADIUS = 28;
/** Walking speed with the stick all the way over. */
export const WALK_SPEED = 300;
/** How quickly walking takes up the speed the stick asks for, per second. */
export const GRIP = 12;
/** Radians a second a brawler turns to face the stick. */
export const TURN_RATE = 18;
/** How quickly a knock, a slide or a shove dies away, per second. */
export const GLIDE = 3.5;
/** Walking speed while winding up a wallop. */
export const WIND_SLOW = 0.55;

/** A Swing let go sooner than this is a bop; held longer, a wallop. */
export const BOP_MAX_MS = 180;
/** A wallop is fully wound after this long held. */
export const FULL_MS = 900;
/** A wallop counts as full (two stars) from this much of its charge. */
export const FULL_CHARGE = 0.95;
export const BOP = { reach: 115, arc: (65 * Math.PI) / 180, knock: 440, stunMs: 250 };
export const WALLOP = { reach: 140, arc: (80 * Math.PI) / 180, knockFrom: 520, knockTo: 1000, stunMs: 400 };
/** A wallop steps the swinger forward. */
export const LUNGE = 180;
/** Each dizzy star makes a hit throw this much further. */
export const STAR_BOOST = 0.3;
export const MAX_STARS = 5;
/** One star fades after this long without a hit. */
export const CALM_MS = 4000;
/** The quickest a brawler can start a second swing after one. A little under the phone's rest, for lag. */
export const SWING_GAP_MS = 300;
/** How long a swing is drawn sweeping round. */
export const SWING_SHOW_MS = 200;

export const DASH_SPEED = 900;
export const DASH_MS = 160;
/** A little under the phone's 1400 ms rest, for lag. */
export const DASH_GAP_MS = 1250;
/** Dashing into someone sends them off this fast, with no star. */
export const BUMP_KNOCK = 340;
export const BUMP_STUN_MS = 200;
/** A body thrown into another this fast passes some of it on. */
export const CHAIN_SPEED = 260;
export const CHAIN_BOUNCE = 0.4;

/** The raft at full tip pushes everyone aboard downhill this hard (px/s²). */
export const TILT_ACCEL = 140;
/** How quickly the raft settles to its new tip, per second. */
export const TILT_RATE = 2.5;
/** The raft's load is shared among at least this many, so a duel rocks it less. */
export const TILT_SHARE = 4;
/** A swell's crest crosses the water for this long before it reaches the raft... */
export const SWELL_WARN_MS = 1500;
/** ...then shoves everyone aboard its way this hard (px/s², at its peak) for this long. */
export const SWELL_PUSH_MS = 1100;
export const SWELL_ACCEL = 420;

/** A brawler falls in once its middle is this far past the edge. */
export const FOOT = 8;
export const SPLASH_MS = 450;
export const SWIM_SPEED = 170;
export const SWIM_GRIP = 6;
/** Paddling (Dash in the water) adds this much speed. */
export const PADDLE = 400;
/** In the water, extra speed dies away this quickly, per second. */
export const WATER_DRAG = 4;
/** A swimmer touching the raft climbs on from this long after the splash. */
export const CLIMB_AFTER_MS = 1200;
export const CLIMB_MS = 400;
/** Back aboard: cannot be hit for this long, or until its own swing. */
export const SAFE_MS = 1500;
/** In the water this long, a wave lifts the swimmer aboard anyway. */
export const LIFT_AFTER_MS = 6000;
/** A fall this soon after a hit counts for the hitter. */
export const CREDIT_MS = 3000;
/** How long effects are kept for drawing. */
export const EFFECT_MS = 1400;

/**
 * Where a brawler is: on the raft, going under, swimming, climbing back on, or
 * asleep in a rubber ring while its phone is away.
 */
export type BrawlerState = 'aboard' | 'splash' | 'swim' | 'climb' | 'asleep';

export type SwingKind = 'bop' | 'wallop';

export interface Brawler {
  id: string;
  x: number;
  y: number;
  /** Walking: follows the stick with grip. */
  wx: number;
  wy: number;
  /** Everything else (knocks, slides, swells, paddles): dies away by itself. */
  kx: number;
  ky: number;
  /** Where it faces, and swings. Radians, 0 is right, clockwise. */
  facing: number;
  /** The stick, as last set by `steer`. */
  sx: number;
  sy: number;
  state: BrawlerState;
  /** When the state began. */
  stateAt: number;
  /** When the wind-up began; null when not winding. */
  windAt: number | null;
  /** The last swing, for its rest and for drawing. */
  swing: { kind: SwingKind; at: number; facing: number; arc: number; reach: number; hits: number } | null;
  dashAt: number;
  dashUntil: number;
  dashX: number;
  dashY: number;
  stunUntil: number;
  safeUntil: number;
  stars: number;
  /** When the last star was added or faded. */
  calmAt: number;
  /** Who hit it last, and when: a fall soon after counts for them. */
  hitBy: string | null;
  hitAt: number;
  /** When it last landed a hit, for a happy face. */
  landedAt: number;
  /** Climbing: from where to where. */
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

export interface Swell {
  /** When its crest appears at the far side of the water. */
  at: number;
  /** Which way it travels. */
  angle: number;
  /** 1 for a swell, more in a storm. */
  power: number;
}

/** A short-lived effect for the renderer. */
export type Effect =
  | { kind: 'feathers'; x: number; y: number; at: number; owner: string; angle: number; big: boolean; seed: number }
  | { kind: 'splash'; x: number; y: number; at: number }
  | { kind: 'pop'; x: number; y: number; at: number; owner: string }
  | { kind: 'ripple'; x: number; y: number; at: number }
  | { kind: 'puff'; x: number; y: number; at: number };

export type HitKind = SwingKind | 'bump';

export interface WorldEvents {
  /** `by` hit `target`. `full` for a fully wound wallop. */
  hit(by: Brawler, target: Brawler, kind: HitKind, full: boolean): void;
  /** Went in. `by` is whoever scores it, or null. */
  splash(brawler: Brawler, by: Brawler | null): void;
  /** Back on the raft, safe for a moment. */
  aboard(brawler: Brawler): void;
  sound(name: SfxName, brawler?: Brawler, gain?: number): void;
}

export class World {
  readonly raft: Raft;
  readonly brawlers = new Map<string, Brawler>();
  effects: Effect[] = [];
  /** The raft's tip: which way is downhill, and how steeply (length 0 to 1). */
  readonly tilt = { x: 0, y: 0 };
  swell: Swell | null = null;
  private readonly events: WorldEvents;
  /** Where swimmers may go. */
  private readonly water: Rect;
  private readonly random: Random;

  constructor(raft: Raft, events: WorldEvents, random: Random, water: Rect = WATER) {
    this.raft = raft;
    this.water = water;
    this.events = events;
    this.random = random;
  }

  add(id: string, x: number, y: number, facing: number): Brawler {
    const b: Brawler = {
      id,
      x,
      y,
      wx: 0,
      wy: 0,
      kx: 0,
      ky: 0,
      facing,
      sx: 0,
      sy: 0,
      state: 'aboard',
      stateAt: 0,
      windAt: null,
      swing: null,
      dashAt: -1e9,
      dashUntil: 0,
      dashX: 0,
      dashY: 0,
      stunUntil: 0,
      safeUntil: 0,
      stars: 0,
      calmAt: 0,
      hitBy: null,
      hitAt: -1e9,
      landedAt: -1e9,
      fromX: x,
      fromY: y,
      toX: x,
      toY: y,
    };
    this.brawlers.set(id, b);
    return b;
  }

  /** Gone from the game: nobody scores for it, and nobody scores by it any more. */
  remove(id: string, now: number): void {
    const b = this.brawlers.get(id);
    if (!b) return;
    this.brawlers.delete(id);
    this.effects.push({ kind: 'ripple', x: b.x, y: b.y, at: now });
    for (const other of this.brawlers.values()) if (other.hitBy === id) other.hitBy = null;
  }

  steer(b: Brawler, sx: number, sy: number): void {
    const len = Math.hypot(sx, sy);
    b.sx = len > 1 ? sx / len : sx;
    b.sy = len > 1 ? sy / len : sy;
  }

  isSafe(b: Brawler, now: number): boolean {
    return b.state === 'aboard' && now < b.safeUntil;
  }

  // --- Swinging ------------------------------------------------------------

  /** Swing went down: starts winding. False if it cannot swing now. */
  windUp(b: Brawler, now: number): boolean {
    if (b.state !== 'aboard' || now < b.stunUntil || b.windAt !== null) return false;
    if (b.swing && now - b.swing.at < SWING_GAP_MS) return false;
    b.windAt = now;
    return true;
  }

  /** How far a wallop is wound, 0 to 1; 0 while it would still be a bop. */
  charge(b: Brawler, now: number): number {
    if (b.windAt === null) return 0;
    return clamp((now - b.windAt - BOP_MAX_MS) / (FULL_MS - BOP_MAX_MS), 0, 1);
  }

  /**
   * Swing came up after `heldMs` (the phone's own measure; the game's if
   * missing): a bop or a wallop. Returns how many it hit, or -1 if it was not
   * winding (knocked out of it, or in the water).
   */
  release(b: Brawler, heldMs: number | undefined, now: number): number {
    if (b.windAt === null || b.state !== 'aboard') return -1;
    const held = typeof heldMs === 'number' && heldMs >= 0 ? heldMs : now - b.windAt;
    b.windAt = null;
    const kind: SwingKind = held < BOP_MAX_MS ? 'bop' : 'wallop';
    const charge = kind === 'bop' ? 0 : clamp((held - BOP_MAX_MS) / (FULL_MS - BOP_MAX_MS), 0, 1);
    const full = kind === 'wallop' && charge >= FULL_CHARGE;
    const spec = kind === 'bop' ? BOP : WALLOP;
    const knock = kind === 'bop' ? BOP.knock : lerp(WALLOP.knockFrom, WALLOP.knockTo, charge);
    const stars = full ? 2 : 1;
    // Its own swing ends its safety.
    b.safeUntil = 0;

    const hits: Brawler[] = [];
    for (const t of this.brawlers.values()) {
      if (t === b || t.state !== 'aboard') continue;
      const dx = t.x - b.x;
      const dy = t.y - b.y;
      const d = Math.hypot(dx, dy);
      if (d > spec.reach) continue;
      // Pressed right up against it, a swing finds it whichever way it faces.
      if (d > BODY_RADIUS * 2 && Math.abs(angleDelta(b.facing, Math.atan2(dy, dx))) > spec.arc) continue;
      if (this.isSafe(t, now)) {
        this.effects.push({ kind: 'puff', x: t.x, y: t.y, at: now });
        continue;
      }
      const dir = d > 1e-6 ? { x: dx / d, y: dy / d } : { x: Math.cos(b.facing), y: Math.sin(b.facing) };
      const speed = knock * (1 + STAR_BOOST * t.stars);
      t.kx = dir.x * speed;
      t.ky = dir.y * speed;
      t.wx = 0;
      t.wy = 0;
      t.stunUntil = now + spec.stunMs;
      t.windAt = null;
      t.dashUntil = 0;
      t.stars = Math.min(MAX_STARS, t.stars + stars);
      t.calmAt = now;
      t.hitBy = b.id;
      t.hitAt = now;
      hits.push(t);
      this.effects.push({ kind: 'feathers', x: t.x, y: t.y, at: now, owner: b.id, angle: Math.atan2(dir.y, dir.x), big: kind === 'wallop', seed: this.random.int(1, 1e9) });
    }
    if (kind === 'wallop') {
      b.kx += Math.cos(b.facing) * LUNGE;
      b.ky += Math.sin(b.facing) * LUNGE;
    }
    b.swing = { kind, at: now, facing: b.facing, arc: spec.arc, reach: spec.reach, hits: hits.length };
    if (hits.length > 0) b.landedAt = now;
    if (hits.length === 0) this.events.sound('whoosh', b, 0.45);
    else this.events.sound(kind === 'bop' ? 'push' : 'hit', b, kind === 'wallop' && full ? 1 : 0.8);
    for (const t of hits) this.events.hit(b, t, kind, full);
    return hits.length;
  }

  // --- Dashing -------------------------------------------------------------

  /** A burst towards the stick, or the way it faces; in the water, a paddle. */
  dash(b: Brawler, now: number): boolean {
    if (now - b.dashAt < DASH_GAP_MS) return false;
    const len = Math.hypot(b.sx, b.sy);
    const dir = len > 0.25 ? { x: b.sx / len, y: b.sy / len } : { x: Math.cos(b.facing), y: Math.sin(b.facing) };
    if (b.state === 'swim') {
      b.dashAt = now;
      b.kx += dir.x * PADDLE;
      b.ky += dir.y * PADDLE;
      this.events.sound('bounce', b, 0.5);
      return true;
    }
    if (b.state !== 'aboard' || now < b.stunUntil) return false;
    b.dashAt = now;
    b.dashUntil = now + DASH_MS;
    b.dashX = dir.x;
    b.dashY = dir.y;
    b.facing = Math.atan2(dir.y, dir.x);
    this.events.sound('whoosh', b, 0.7);
    return true;
  }

  // --- Phones that go away ---------------------------------------------------

  /** Its phone went away: it floats off in a rubber ring, out of play. */
  sleep(b: Brawler, now: number): void {
    if (b.state === 'asleep') return;
    if (b.state === 'aboard' || b.state === 'climb') {
      const at = b.state === 'climb' ? { x: b.fromX, y: b.fromY } : b;
      const edge = nearestEdge(this.raft, at.x, at.y);
      const spot = this.inWater(edge.x + edge.nx * 70, edge.y + edge.ny * 70);
      b.x = spot.x;
      b.y = spot.y;
    }
    b.state = 'asleep';
    b.stateAt = now;
    b.windAt = null;
    b.dashUntil = 0;
    b.wx = b.wy = b.kx = b.ky = 0;
    b.hitBy = null;
  }

  /** Its phone is back: it climbs on at the nearest edge. */
  wake(b: Brawler, now: number): void {
    if (b.state !== 'asleep') return;
    this.climb(b, now);
  }

  // --- Swells --------------------------------------------------------------

  startSwell(angle: number, now: number, power = 1): void {
    this.swell = { at: now, angle, power };
    this.events.sound('whoosh', undefined, 0.8);
  }

  /** The swell's shove right now (px/s²): nothing outside its push. */
  swellPush(now: number): { x: number; y: number } {
    const s = this.swell;
    if (!s) return { x: 0, y: 0 };
    const u = (now - s.at - SWELL_WARN_MS) / SWELL_PUSH_MS;
    if (u <= 0 || u >= 1) return { x: 0, y: 0 };
    const a = SWELL_ACCEL * s.power * Math.sin(Math.PI * u);
    return { x: Math.cos(s.angle) * a, y: Math.sin(s.angle) * a };
  }

  /**
   * Where the swell's crest is, along its way from the raft's middle: it
   * reaches the near edge as its push starts and leaves the far edge as it ends.
   */
  crest(now: number): number | null {
    const s = this.swell;
    if (!s) return null;
    const e = reach(this.raft, Math.cos(s.angle), Math.sin(s.angle));
    const speed = (2 * e) / SWELL_PUSH_MS;
    return -e + (now - s.at - SWELL_WARN_MS) * speed;
  }

  // --- The step ------------------------------------------------------------

  step(dt: number, now: number): void {
    const all = [...this.brawlers.values()];

    // The raft tips towards its load, and settles there gently.
    let tx = 0;
    let ty = 0;
    for (const b of all) {
      if (b.state !== 'aboard') continue;
      tx += (b.x - CENTRE.x) / this.raft.hw;
      ty += (b.y - CENTRE.y) / this.raft.hh;
    }
    const share = Math.max(all.length, TILT_SHARE);
    tx /= share;
    ty /= share;
    const steep = Math.hypot(tx, ty);
    if (steep > 1) {
      tx /= steep;
      ty /= steep;
    }
    const settle = 1 - Math.exp(-TILT_RATE * dt);
    this.tilt.x += (tx - this.tilt.x) * settle;
    this.tilt.y += (ty - this.tilt.y) * settle;

    const push = this.swellPush(now);
    for (const b of all) {
      if (b.state === 'aboard') this.moveAboard(b, dt, now, push);
      else if (b.state === 'splash') this.moveSplash(b, dt, now);
      else if (b.state === 'swim') this.moveSwim(b, dt, now, push);
      else if (b.state === 'climb') this.moveClimb(b, now);
    }

    this.collide(now);

    // Over the edge, all checked after everything has moved.
    for (const b of all) {
      if (b.state === 'aboard' && outside(this.raft, b.x, b.y) > FOOT) this.fall(b, now);
    }

    this.effects = this.effects.filter((e) => now - e.at < EFFECT_MS);
    if (this.swell && now - this.swell.at > SWELL_WARN_MS + SWELL_PUSH_MS + 2500) this.swell = null;
  }

  private moveAboard(b: Brawler, dt: number, now: number, push: { x: number; y: number }): void {
    const stunned = now < b.stunUntil;
    const stick = Math.hypot(b.sx, b.sy);
    if (!stunned && stick > 0.2 && now >= b.dashUntil) {
      b.facing = wrapAngle(approachAngle(b.facing, Math.atan2(b.sy, b.sx), TURN_RATE * dt));
    }
    if (now < b.dashUntil) {
      b.wx = b.dashX * DASH_SPEED;
      b.wy = b.dashY * DASH_SPEED;
    } else {
      const top = stunned ? 0 : WALK_SPEED * (b.windAt !== null ? WIND_SLOW : 1);
      const grip = 1 - Math.exp(-GRIP * dt);
      b.wx += (b.sx * top - b.wx) * grip;
      b.wy += (b.sy * top - b.wy) * grip;
    }
    b.kx += (this.tilt.x * TILT_ACCEL + push.x) * dt;
    b.ky += (this.tilt.y * TILT_ACCEL + push.y) * dt;
    const glide = Math.exp(-GLIDE * dt);
    b.kx *= glide;
    b.ky *= glide;
    b.x += (b.wx + b.kx) * dt;
    b.y += (b.wy + b.ky) * dt;

    // Mast and barrels: bump off, losing most of a knock's speed into them.
    for (const post of this.raft.posts) {
      const hit = circleCircleHit({ x: b.x, y: b.y, r: BODY_RADIUS }, post);
      if (!hit) continue;
      b.x += hit.nx * hit.depth;
      b.y += hit.ny * hit.depth;
      const into = b.kx * hit.nx + b.ky * hit.ny;
      if (into < 0) {
        b.kx -= into * hit.nx * 1.4;
        b.ky -= into * hit.ny * 1.4;
      }
    }

    // Stars fade one at a time while it goes unhit.
    if (b.stars > 0 && now - b.calmAt >= CALM_MS) {
      b.stars -= 1;
      b.calmAt = now;
    }
  }

  private moveSplash(b: Brawler, dt: number, now: number): void {
    // Carried on a little by the knock as it goes under.
    const drag = Math.exp(-8 * dt);
    b.kx *= drag;
    b.ky *= drag;
    const spot = this.inWater(b.x + b.kx * dt, b.y + b.ky * dt);
    b.x = spot.x;
    b.y = spot.y;
    if (now - b.stateAt >= SPLASH_MS) {
      b.state = 'swim';
      b.kx = b.ky = 0;
    }
  }

  private moveSwim(b: Brawler, dt: number, now: number, push: { x: number; y: number }): void {
    // `stateAt` is still the splash: swimming carries straight on from it.
    if (now - b.stateAt >= LIFT_AFTER_MS) {
      this.climb(b, now);
      return;
    }
    const grip = 1 - Math.exp(-SWIM_GRIP * dt);
    b.wx += (b.sx * SWIM_SPEED - b.wx) * grip;
    b.wy += (b.sy * SWIM_SPEED - b.wy) * grip;
    b.kx += push.x * 0.5 * dt;
    b.ky += push.y * 0.5 * dt;
    const drag = Math.exp(-WATER_DRAG * dt);
    b.kx *= drag;
    b.ky *= drag;
    if (Math.hypot(b.sx, b.sy) > 0.2) b.facing = wrapAngle(approachAngle(b.facing, Math.atan2(b.sy, b.sx), TURN_RATE * dt));
    const spot = this.inWater(b.x + (b.wx + b.kx) * dt, b.y + (b.wy + b.ky) * dt);
    b.x = spot.x;
    b.y = spot.y;
    // Touching the raft: climb on once it may, otherwise stay in the water.
    const out = outside(this.raft, b.x, b.y);
    if (out <= BODY_RADIUS + 4 && now - b.stateAt >= CLIMB_AFTER_MS) {
      this.climb(b, now);
    } else if (out < BODY_RADIUS) {
      const edge = nearestEdge(this.raft, b.x, b.y);
      b.x = edge.x + edge.nx * BODY_RADIUS;
      b.y = edge.y + edge.ny * BODY_RADIUS;
    }
  }

  private moveClimb(b: Brawler, now: number): void {
    const u = Math.min(1, (now - b.stateAt) / CLIMB_MS);
    b.x = lerp(b.fromX, b.toX, u);
    b.y = lerp(b.fromY, b.toY, u);
    if (u < 1) return;
    b.state = 'aboard';
    b.stateAt = now;
    b.safeUntil = now + SAFE_MS;
    b.wx = b.wy = b.kx = b.ky = 0;
    b.stunUntil = 0;
    this.events.sound('jump', b, 0.6);
    this.events.aboard(b);
  }

  /** Starts climbing on at the edge nearest to it. */
  private climb(b: Brawler, now: number): void {
    const edge = nearestEdge(this.raft, b.x, b.y);
    b.fromX = b.x;
    b.fromY = b.y;
    b.toX = edge.x - edge.nx * (BODY_RADIUS + 14);
    b.toY = edge.y - edge.ny * (BODY_RADIUS + 14);
    b.facing = Math.atan2(-edge.ny, -edge.nx);
    b.state = 'climb';
    b.stateAt = now;
    b.wx = b.wy = b.kx = b.ky = 0;
  }

  private fall(b: Brawler, now: number): void {
    const credited = b.hitBy !== null && b.hitBy !== b.id && now - b.hitAt <= CREDIT_MS ? (this.brawlers.get(b.hitBy) ?? null) : null;
    b.state = 'splash';
    b.stateAt = now;
    b.windAt = null;
    b.dashUntil = 0;
    b.stars = 0;
    b.hitBy = null;
    // Keep what the knock had left, to carry it under; walking stops at once.
    b.kx += b.wx * 0.5;
    b.ky += b.wy * 0.5;
    b.wx = b.wy = 0;
    const spot = this.inWater(b.x, b.y);
    b.x = spot.x;
    b.y = spot.y;
    this.effects.push({ kind: 'splash', x: b.x, y: b.y, at: now });
    if (credited) this.effects.push({ kind: 'pop', x: credited.x, y: credited.y, at: now, owner: credited.id });
    this.events.sound('fall', b);
    this.events.splash(b, credited);
  }

  /** Bodies on the raft push apart; one thrown hard into another passes some of it on. Swimmers drift apart. */
  private collide(now: number): void {
    const list = [...this.brawlers.values()];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const b = list[j]!;
        const both = a.state === b.state && (a.state === 'aboard' || a.state === 'swim');
        if (!both) continue;
        const hit = circleCircleHit({ x: a.x, y: a.y, r: BODY_RADIUS }, { x: b.x, y: b.y, r: BODY_RADIUS });
        if (!hit) continue;
        // hit.n points from b to a.
        a.x += hit.nx * hit.depth * 0.5;
        a.y += hit.ny * hit.depth * 0.5;
        b.x -= hit.nx * hit.depth * 0.5;
        b.y -= hit.ny * hit.depth * 0.5;
        if (a.state !== 'aboard') continue;
        if (now < a.dashUntil) this.bump(a, b, -hit.nx, -hit.ny, now);
        if (now < b.dashUntil) this.bump(b, a, hit.nx, hit.ny, now);
        this.chain(a, b, -hit.nx, -hit.ny, now);
      }
    }
  }

  /** A dash into someone: they are sent off a little, with no star. (nx, ny) points from `by` to `target`. */
  private bump(by: Brawler, target: Brawler, nx: number, ny: number, now: number): void {
    by.dashUntil = 0;
    by.wx *= 0.2;
    by.wy *= 0.2;
    if (this.isSafe(target, now)) {
      this.effects.push({ kind: 'puff', x: target.x, y: target.y, at: now });
      return;
    }
    target.kx = nx * BUMP_KNOCK;
    target.ky = ny * BUMP_KNOCK;
    target.wx = target.wy = 0;
    target.stunUntil = Math.max(target.stunUntil, now + BUMP_STUN_MS);
    target.hitBy = by.id;
    target.hitAt = now;
    this.events.sound('bounce', by);
    this.events.hit(by, target, 'bump', false);
  }

  /** One thrown into another passes some of its speed on, and a fall from that counts for whoever threw it. (nx, ny) points from a to b. */
  private chain(a: Brawler, b: Brawler, nx: number, ny: number, now: number): void {
    const closing = (a.kx - b.kx) * nx + (a.ky - b.ky) * ny;
    if (closing < CHAIN_SPEED) return;
    // Whoever was moving faster was the one thrown; the one it hits owes its fall to the thrower.
    const [thrown, struck] = Math.hypot(a.kx, a.ky) >= Math.hypot(b.kx, b.ky) ? [a, b] : [b, a];
    const j = (closing * (1 + CHAIN_BOUNCE)) / 2;
    a.kx -= j * nx;
    a.ky -= j * ny;
    b.kx += j * nx;
    b.ky += j * ny;
    if (this.isSafe(struck, now)) return;
    struck.stunUntil = Math.max(struck.stunUntil, now + BUMP_STUN_MS);
    if (thrown.hitBy && thrown.hitBy !== struck.id && now - thrown.hitAt <= CREDIT_MS) {
      struck.hitBy = thrown.hitBy;
      struck.hitAt = now;
    }
  }

  /** A point kept inside the water's bounds. */
  private inWater(x: number, y: number): { x: number; y: number } {
    return {
      x: clamp(x, this.water.x + BODY_RADIUS, this.water.x + this.water.w - BODY_RADIUS),
      y: clamp(y, this.water.y + BODY_RADIUS, this.water.y + this.water.h - BODY_RADIUS),
    };
  }
}
