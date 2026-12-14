// Boom Toss's world: bombers, lobbed bombs, blasts, crates, power-ups and the
// shrinking arena. No platform calls here: the host drives it with stick input,
// button presses and the game clock, and hears what happened through
// `WorldEvents`. That keeps the rules testable on their own.

import type { SfxName } from '../../audio/index.ts';
import { STEP_SECONDS, TAU, circleRectHit, clamp, pushOut, separateCircles } from '../../sdk/helpers.ts';
import type { Random, Rect, Vec2 } from '../../sdk/helpers.ts';
import { ARENA, COLS, CRATE, OPEN, ROWS, TILE, VOID, cellAt, index, inside, tileOf } from './arena.ts';
import type { Layout } from './arena.ts';

// ---------------------------------------------------------------------------
// Tuning. Stage pixels, seconds and milliseconds.
// ---------------------------------------------------------------------------

export const BODY_RADIUS = 22;
/** Walking speed at full stick, pixels a second. */
export const SPEED = 270;
/** Walking slows to this share while Throw is held, so aiming is easier. */
export const AIM_SLOW = 0.55;
export const HEARTS = 3;
/** After losing a heart, no more for this long. */
export const SAFE_MS = 1300;

/** Holding Throw this long gives the longest throw. */
export const CHARGE_MS = 900;
/** A tap lands just outside your own blast; a full charge lands this far off. */
export const MIN_THROW = 160;
export const MAX_THROW = 560;
/** The quickest a bomber can throw twice. */
export const THROW_GAP_MS = 250;
/** Bombs fly at this speed across the ground, and never land sooner than MIN_FLIGHT_MS. */
export const FLIGHT_SPEED = 950;
export const MIN_FLIGHT_MS = 300;
export const BOMB_RADIUS = 14;
/** From landing to the bang. */
export const FUSE_MS = 1000;
/** A bomb caught in another's blast goes off this soon after. */
export const CHAIN_MS = 90;
export const BLAST_RADIUS = 130;
/** With the bigger-blast power. */
export const BIG_BLAST_RADIUS = 195;
/** How long a blast is drawn. Only its first step hurts. */
export const BLAST_SHOW_MS = 450;
/** A landed bomb skids on a little, at this share of its flight speed, slowing at SKID_FRICTION a second. */
export const SKID = 0.2;
export const SKID_FRICTION = 7;
/**
 * A bouncy bomb rolls on, rebounding off walls and crates, at this share of its
 * flight speed, slowing at BOUNCY_FRICTION a second. It bursts wherever it has
 * got to when the fuse runs out: a full throw rolls about 4 tiles on. The aim
 * guide shows where.
 */
export const BOUNCY_ROLL = 0.5;
export const BOUNCY_FRICTION = 1.6;

/** Chance that a broken crate leaves a power-up. */
export const CRATE_DROP = 0.35;
export const PICKUP_RADIUS = 22;
export const PICKUP_LIFE_MS = 14_000;
export const SPEED_BOOST = 1.4;

export type PowerKind = 'blast' | 'double' | 'speed' | 'shield' | 'bouncy';
export const POWER_KINDS: readonly PowerKind[] = ['blast', 'double', 'speed', 'shield', 'bouncy'];
/** Powers that run out. The shield lasts until it stops a blast. */
export type TimedPower = Exclude<PowerKind, 'shield'>;
export const TIMED_POWERS: readonly TimedPower[] = ['blast', 'double', 'speed', 'bouncy'];
export const POWER_MS: Record<TimedPower, number> = {
  blast: 12_000,
  double: 12_000,
  speed: 8000,
  bouncy: 12_000,
};

/** Rays a blast is traced along, to stop it at walls. */
export const RAYS = 72;
const RAY_STEP = 5;

/** How a heart was lost: someone's bomb, your own, or the closing arena. */
export type HitHow = 'bomb' | 'own' | 'ring';

export interface Bomber {
  id: string;
  x: number;
  y: number;
  /** Where a throw goes. Radians, 0 is right, clockwise. Kept while the stick rests. */
  facing: number;
  hearts: number;
  out: boolean;
  outAt: number;
  /** No heart can be lost before this. */
  safeUntil: number;
  lastHitAt: number;
  shield: boolean;
  /** When each timed power runs out; 0 for not held. */
  until: Record<TimedPower, number>;
  /** Bombs in the air or on the ground. */
  bombsOut: number;
  lastThrowAt: number;
  /** When Throw went down, or -1 while it is up. */
  aimFrom: number;
  /** 0 to 1: how hard the stick is pushed, for the walk. */
  moving: number;
  /** Distance walked, for the bob. */
  walked: number;
}

export interface Bomb {
  owner: Bomber;
  /** On the ground: where it is. In the air: the point under it. */
  x: number;
  y: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  thrownAt: number;
  flightMs: number;
  /** How high the arc goes, for drawing. */
  peak: number;
  flying: boolean;
  landedAt: number;
  burstAt: number;
  vx: number;
  vy: number;
  /** Its blast, set when thrown. */
  radius: number;
  bouncy: boolean;
}

export interface Blast {
  x: number;
  y: number;
  r: number;
  at: number;
  /** How far the blast reaches along each of RAYS directions before a wall stops it. */
  rays: number[];
  ownerId: string;
}

export interface Pickup {
  kind: PowerKind;
  x: number;
  y: number;
  born: number;
}

/** A short-lived effect for the renderer. */
export interface Burst {
  kind: 'crate' | 'pickup' | 'shield' | 'heart' | 'land' | 'scorch';
  x: number;
  y: number;
  at: number;
}

export interface WorldEvents {
  /** A heart lost. `bomber.out` is set when it was the last. `by` is null for your own bomb and the arena. */
  hit(bomber: Bomber, by: Bomber | null, how: HitHow): void;
  /** Bombs ready changed: one thrown, one burst, or the carry-two power came or went. */
  bombs(bomber: Bomber): void;
  /** A power started, ran out, or a shield was used. */
  power(bomber: Bomber): void;
  /** A crate broke in someone's blast. */
  crate(by: Bomber | null): void;
  /** A shield stopped a blast: no heart lost, and the shield is gone. */
  shielded(bomber: Bomber): void;
  sound(name: SfxName, bomber?: Bomber, gain?: number): void;
}

const rectOf = (c: number, r: number): Rect => ({ x: ARENA.x + c * TILE, y: ARENA.y + r * TILE, w: TILE, h: TILE });

/** Where a throw will go: worked out the same way for the aim guide and the throw itself. */
export interface ThrowPlan {
  /** Where it comes down. */
  to: Vec2;
  flightMs: number;
  /** Where it will be when the fuse runs out, and the way it rolls there: the landing spot, each rebound, the end. */
  rest: Vec2;
  roll: Vec2[];
}

/** Something rolling along the floor. */
interface Roller {
  x: number;
  y: number;
  vx: number;
  vy: number;
  bouncy: boolean;
}

/** How far a throw goes for a charge from 0 to 1. */
export function throwDistance(charge: number): number {
  return MIN_THROW + (MAX_THROW - MIN_THROW) * clamp(charge, 0, 1);
}

export class World {
  readonly cells: Uint8Array;
  readonly bombers = new Map<string, Bomber>();
  bombs: Bomb[] = [];
  blasts: Blast[] = [];
  pickups: Pickup[] = [];
  bursts: Burst[] = [];
  /** Rings closed so far, from the outside in. */
  closed = 0;
  /** The ring about to close, drawn as a warning; -1 for none. */
  warning = -1;
  private readonly events: WorldEvents;
  private readonly random: Random;

  constructor(layout: Layout, events: WorldEvents, random: Random) {
    this.cells = layout.cells.slice();
    this.events = events;
    this.random = random;
  }

  addBomber(id: string, x: number, y: number, facing: number): Bomber {
    const bomber: Bomber = {
      id,
      x,
      y,
      facing,
      hearts: HEARTS,
      out: false,
      outAt: 0,
      safeUntil: 0,
      lastHitAt: -1e9,
      shield: false,
      until: { blast: 0, double: 0, speed: 0, bouncy: 0 },
      bombsOut: 0,
      lastThrowAt: -1e9,
      aimFrom: -1,
      moving: 0,
      walked: 0,
    };
    this.bombers.set(id, bomber);
    return bomber;
  }

  /** Takes a bomber out of the world at once, bombs and all. */
  removeBomber(id: string): void {
    this.bombers.delete(id);
    this.bombs = this.bombs.filter((b) => b.owner.id !== id);
  }

  cell(c: number, r: number): number {
    return cellAt(this.cells, c, r);
  }

  isSolid(c: number, r: number): boolean {
    return this.cell(c, r) !== OPEN;
  }

  /** Every solid tile a circle overlaps. */
  private solidUnder(x: number, y: number, radius: number): { c: number; r: number }[] {
    const from = tileOf(x - radius, y - radius);
    const to = tileOf(x + radius, y + radius);
    const out: { c: number; r: number }[] = [];
    for (let r = from.r; r <= to.r; r++) {
      for (let c = from.c; c <= to.c; c++) {
        if (this.isSolid(c, r) && circleRectHit({ x, y, r: radius }, rectOf(c, r))) out.push({ c, r });
      }
    }
    return out;
  }

  private isFree(x: number, y: number, radius: number): boolean {
    return this.solidUnder(x, y, radius).length === 0;
  }

  // --- Powers --------------------------------------------------------------

  has(bomber: Bomber, power: TimedPower, now: number): boolean {
    return now < bomber.until[power];
  }

  /** Bombs a bomber may have out at once. */
  capacity(bomber: Bomber, now: number): number {
    return this.has(bomber, 'double', now) ? 2 : 1;
  }

  /** Bombs a bomber could throw now. */
  ready(bomber: Bomber, now: number): number {
    return Math.max(0, this.capacity(bomber, now) - bomber.bombsOut);
  }

  blastRadius(bomber: Bomber, now: number): number {
    return this.has(bomber, 'blast', now) ? BIG_BLAST_RADIUS : BLAST_RADIUS;
  }

  // --- Bombers -------------------------------------------------------------

  /** Walks the way the stick points, and faces that way. A stick at rest keeps the facing. */
  move(bomber: Bomber, stickX: number, stickY: number, dt: number, now: number): void {
    if (bomber.out) return;
    const strength = Math.min(1, Math.hypot(stickX, stickY));
    if (strength < 0.12) {
      bomber.moving = 0;
      return;
    }
    bomber.facing = Math.atan2(stickY, stickX);
    const speed = SPEED * (this.has(bomber, 'speed', now) ? SPEED_BOOST : 1) * (this.winding(bomber, now) ? AIM_SLOW : 1) * strength;
    const x0 = bomber.x;
    const y0 = bomber.y;
    bomber.x += Math.cos(bomber.facing) * speed * dt;
    bomber.y += Math.sin(bomber.facing) * speed * dt;
    this.keepOut(bomber);
    bomber.moving = strength;
    bomber.walked += Math.hypot(bomber.x - x0, bomber.y - y0);
  }

  /** Pushes a bomber out of walls and crates. */
  private keepOut(bomber: Bomber): void {
    for (let pass = 0; pass < 3; pass++) {
      const body = { x: bomber.x, y: bomber.y, r: BODY_RADIUS };
      let moved = false;
      for (const { c, r } of this.solidUnder(bomber.x, bomber.y, BODY_RADIUS)) {
        const hit = circleRectHit(body, rectOf(c, r));
        if (!hit) continue;
        pushOut(bomber, hit);
        body.x = bomber.x;
        body.y = bomber.y;
        moved = true;
      }
      if (!moved) break;
    }
  }

  /** Throw went down: start winding up. */
  aim(bomber: Bomber, now: number): void {
    if (bomber.out) return;
    bomber.aimFrom = now;
  }

  cancelAim(bomber: Bomber): void {
    bomber.aimFrom = -1;
  }

  /** Throw is held with a bomb ready: the guide shows, and the bomber walks slower. */
  winding(bomber: Bomber, now: number): boolean {
    return bomber.aimFrom >= 0 && !bomber.out && this.ready(bomber, now) >= 1;
  }

  /** 0 to 1: how far the wind-up has got, by the game clock. 0 when not aiming. */
  aimCharge(bomber: Bomber, now: number): number {
    return bomber.aimFrom < 0 ? 0 : clamp((now - bomber.aimFrom) / CHARGE_MS, 0, 1);
  }

  /**
   * Where a throw held for `heldMs` would go now, the way the bomber faces:
   * further the longer it was held. Null when there is nowhere for it to come
   * down (point blank at a wall or the edge).
   */
  plan(bomber: Bomber, heldMs: number, now: number): ThrowPlan | null {
    const distance = throwDistance(heldMs / CHARGE_MS);
    const to = this.landingSpot(bomber.x + Math.cos(bomber.facing) * distance, bomber.y + Math.sin(bomber.facing) * distance, bomber.x, bomber.y);
    if (!to) return null;
    const path = Math.hypot(to.x - bomber.x, to.y - bomber.y);
    const flightMs = Math.max(MIN_FLIGHT_MS, (path / FLIGHT_SPEED) * 1000);
    const bouncy = this.has(bomber, 'bouncy', now);
    const body: Roller = { x: to.x, y: to.y, ...this.launch(bomber.x, bomber.y, to.x, to.y, flightMs, bouncy), bouncy };
    const roll: Vec2[] = [{ x: to.x, y: to.y }];
    // The world rolls a landed bomb once a frame until the fuse runs out.
    for (let i = 0; i < Math.round(FUSE_MS / (STEP_SECONDS * 1000)); i++) {
      const moved = this.rollStep(body, STEP_SECONDS);
      if (moved === 'rebound') roll.push({ x: body.x, y: body.y });
      if (moved === 'stopped') break;
    }
    roll.push({ x: body.x, y: body.y });
    return { to, flightMs, rest: { x: body.x, y: body.y }, roll };
  }

  /**
   * Throw came up after `heldMs`: lob a bomb where `plan` says. It flies over
   * walls and crates. Null when no bomb is ready or there is nowhere to land.
   */
  throw(bomber: Bomber, heldMs: number, now: number): Bomb | null {
    bomber.aimFrom = -1;
    if (bomber.out || this.ready(bomber, now) < 1 || now - bomber.lastThrowAt < THROW_GAP_MS) return null;
    const plan = this.plan(bomber, heldMs, now);
    if (!plan) return null;
    const path = Math.hypot(plan.to.x - bomber.x, plan.to.y - bomber.y);
    const bomb: Bomb = {
      owner: bomber,
      x: bomber.x,
      y: bomber.y,
      fromX: bomber.x,
      fromY: bomber.y,
      toX: plan.to.x,
      toY: plan.to.y,
      thrownAt: now,
      flightMs: plan.flightMs,
      peak: 40 + path * 0.22,
      flying: true,
      landedAt: 0,
      burstAt: 0,
      vx: 0,
      vy: 0,
      radius: this.blastRadius(bomber, now),
      bouncy: this.has(bomber, 'bouncy', now),
    };
    this.bombs.push(bomb);
    bomber.bombsOut += 1;
    bomber.lastThrowAt = now;
    this.events.sound('throw', bomber);
    this.events.bombs(bomber);
    return bomb;
  }

  /** Puts a bomb straight down at (x, y), its fuse lit: for tests and set pieces. Counts against the owner's bombs. */
  plant(owner: Bomber, x: number, y: number, now: number, fuseMs = FUSE_MS): Bomb {
    const bomb: Bomb = {
      owner,
      x,
      y,
      fromX: x,
      fromY: y,
      toX: x,
      toY: y,
      thrownAt: now,
      flightMs: 0,
      peak: 0,
      flying: false,
      landedAt: now,
      burstAt: now + fuseMs,
      vx: 0,
      vy: 0,
      radius: this.blastRadius(owner, now),
      bouncy: this.has(owner, 'bouncy', now),
    };
    this.bombs.push(bomb);
    owner.bombsOut += 1;
    return bomb;
  }

  /** How high a bomb is off the ground now, for drawing. 0 once landed. */
  heightOf(bomb: Bomb, now: number): number {
    if (!bomb.flying) return 0;
    const t = clamp((now - bomb.thrownAt) / bomb.flightMs, 0, 1);
    return 4 * bomb.peak * t * (1 - t);
  }

  /**
   * Where a bomb thrown from (fromX, fromY) and aimed at (x, y) comes down.
   * Open floor: right there. On a wall or crate, or past the edge: on over it to
   * the first open floor beyond, if that is within the longest throw; if not,
   * back off the near side. Never in the thrower's own tile: null if that is all
   * there is.
   */
  landingSpot(x: number, y: number, fromX: number, fromY: number): Vec2 | null {
    if (this.isFree(x, y, BOMB_RADIUS)) return { x, y };
    const d = Math.hypot(x - fromX, y - fromY);
    if (d < 1) return null;
    const ux = (x - fromX) / d;
    const uy = (y - fromY) / d;
    const along = (s: number): Vec2 => ({ x: fromX + ux * s, y: fromY + uy * s });
    for (let s = d + 4; s <= MAX_THROW; s += 4) {
      const p = along(s);
      const { c, r } = tileOf(p.x, p.y);
      if (!inside(c, r)) break;
      if (this.isFree(p.x, p.y, BOMB_RADIUS)) return p;
    }
    const own = tileOf(fromX, fromY);
    for (let s = d - 4; s > 0; s -= 4) {
      const p = along(s);
      const { c, r } = tileOf(p.x, p.y);
      if (c === own.c && r === own.r) break;
      if (this.isFree(p.x, p.y, BOMB_RADIUS)) return p;
    }
    return null;
  }

  /** How fast a bomb sets off rolling as it lands, from its flight. */
  private launch(fromX: number, fromY: number, toX: number, toY: number, flightMs: number, bouncy: boolean): { vx: number; vy: number } {
    const d = Math.hypot(toX - fromX, toY - fromY) || 1;
    const speed = (d / flightMs) * 1000 * (bouncy ? BOUNCY_ROLL : SKID);
    return { vx: ((toX - fromX) / d) * speed, vy: ((toY - fromY) / d) * speed };
  }

  private land(bomb: Bomb, now: number): void {
    // Ground may have closed under it in flight: then it comes down where it can, or at the thrower's spot.
    const spot = this.landingSpot(bomb.toX, bomb.toY, bomb.fromX, bomb.fromY) ?? { x: bomb.toX, y: bomb.toY };
    bomb.x = spot.x;
    bomb.y = spot.y;
    bomb.flying = false;
    bomb.landedAt = now;
    bomb.burstAt = now + FUSE_MS;
    Object.assign(bomb, this.launch(bomb.fromX, bomb.fromY, bomb.toX, bomb.toY, bomb.flightMs, bomb.bouncy));
    this.bursts.push({ kind: 'land', x: bomb.x, y: bomb.y, at: now });
    this.events.sound('bounce', bomb.owner, 0.5);
  }

  /** One frame of rolling: a plain bomb skids to a stop, a bouncy one rolls on and rebounds off walls. */
  private rollStep(body: Roller, dt: number): 'rolled' | 'rebound' | 'stopped' {
    const friction = body.bouncy ? BOUNCY_FRICTION : SKID_FRICTION;
    const k = Math.exp(-friction * dt);
    body.vx *= k;
    body.vy *= k;
    if (Math.abs(body.vx) < 2 && Math.abs(body.vy) < 2) return 'stopped';
    let rebounded = false;
    const nx = body.x + body.vx * dt;
    if (this.isFree(nx, body.y, BOMB_RADIUS)) body.x = nx;
    else if (body.bouncy) {
      body.vx = -body.vx;
      rebounded = true;
    } else body.vx = 0;
    const ny = body.y + body.vy * dt;
    if (this.isFree(body.x, ny, BOMB_RADIUS)) body.y = ny;
    else if (body.bouncy) {
      body.vy = -body.vy;
      rebounded = true;
    } else body.vy = 0;
    return rebounded ? 'rebound' : 'rolled';
  }

  private roll(bomb: Bomb, dt: number): void {
    if (this.rollStep(bomb, dt) === 'rebound') this.events.sound('bounce', bomb.owner, 0.4);
  }

  // --- Blasts --------------------------------------------------------------

  /** Whether a blast reaches a circle: within range, and not hidden behind a wall. */
  reaches(blast: Pick<Blast, 'x' | 'y' | 'r' | 'rays'>, x: number, y: number, radius: number): boolean {
    const dx = x - blast.x;
    const dy = y - blast.y;
    const d = Math.hypot(dx, dy);
    if (d > blast.r + radius * 0.4) return false;
    if (d <= radius) return true;
    const a = Math.atan2(dy, dx);
    const span = Math.asin(Math.min(1, radius / d));
    const from = Math.ceil(((a - span) / TAU) * RAYS);
    const to = Math.floor(((a + span) / TAU) * RAYS);
    const near = Math.round((a / TAU) * RAYS);
    for (const k of [near, ...Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)]) {
      const i = ((k % RAYS) + RAYS) % RAYS;
      if (blast.rays[i]! >= d - radius) return true;
    }
    return false;
  }

  /** Traces a blast out from (x, y): each ray stops at the first wall or crate. Returns the rays and the crates it found. */
  trace(x: number, y: number, r: number): { rays: number[]; crates: number[] } {
    const rays: number[] = [];
    const crates = new Set<number>();
    for (let i = 0; i < RAYS; i++) {
      const a = (i / RAYS) * TAU;
      const cx = Math.cos(a);
      const cy = Math.sin(a);
      let reach = r;
      for (let s = RAY_STEP; s <= r; s += RAY_STEP) {
        const { c, r: row } = tileOf(x + cx * s, y + cy * s);
        const cell = this.cell(c, row);
        if (cell === OPEN) continue;
        if (cell === CRATE) crates.add(index(c, row));
        reach = s;
        break;
      }
      rays.push(reach);
    }
    return { rays, crates: [...crates] };
  }

  private burst(bomb: Bomb, now: number, live: boolean): void {
    const i = this.bombs.indexOf(bomb);
    if (i < 0) return;
    this.bombs.splice(i, 1);
    const owner = bomb.owner;
    owner.bombsOut = Math.max(0, owner.bombsOut - 1);
    if (this.bombers.get(owner.id) === owner) this.events.bombs(owner);
    const { rays, crates } = this.trace(bomb.x, bomb.y, bomb.radius);
    const blast: Blast = { x: bomb.x, y: bomb.y, r: bomb.radius, at: now, rays, ownerId: owner.id };
    this.blasts.push(blast);
    this.bursts.push({ kind: 'scorch', x: bomb.x, y: bomb.y, at: now });
    this.events.sound('explode', owner);

    for (const k of crates) {
      this.cells[k] = OPEN;
      const c = k % COLS;
      const r = (k - c) / COLS;
      const x = ARENA.x + (c + 0.5) * TILE;
      const y = ARENA.y + (r + 0.5) * TILE;
      this.bursts.push({ kind: 'crate', x, y, at: now });
      this.events.crate(this.bombers.get(owner.id) === owner ? owner : null);
      if (this.random.chance(CRATE_DROP)) this.pickups.push({ kind: this.random.pick(POWER_KINDS), x, y, born: now });
    }
    if (crates.length > 0) this.events.sound('crumble');

    // Bombs on the ground in the blast go off straight after.
    for (const other of this.bombs) {
      if (other.flying || !this.reaches(blast, other.x, other.y, BOMB_RADIUS)) continue;
      other.burstAt = Math.min(other.burstAt, now + CHAIN_MS);
    }

    if (!live) return;
    for (const bomber of this.bombers.values()) {
      if (bomber.out || now < bomber.safeUntil || !this.reaches(blast, bomber.x, bomber.y, BODY_RADIUS)) continue;
      if (bomber.shield) {
        bomber.shield = false;
        bomber.safeUntil = now + SAFE_MS;
        this.bursts.push({ kind: 'shield', x: bomber.x, y: bomber.y, at: now });
        this.events.sound('chime', bomber);
        this.events.shielded(bomber);
        this.events.power(bomber);
        continue;
      }
      const own = bomber === owner;
      this.hurt(bomber, own ? null : owner, own ? 'own' : 'bomb', now, 1);
    }
  }

  private hurt(bomber: Bomber, by: Bomber | null, how: HitHow, now: number, hearts: number): void {
    bomber.hearts = Math.max(0, bomber.hearts - hearts);
    bomber.safeUntil = now + SAFE_MS;
    bomber.lastHitAt = now;
    bomber.aimFrom = -1;
    this.bursts.push({ kind: 'heart', x: bomber.x, y: bomber.y, at: now });
    if (bomber.hearts <= 0) {
      bomber.out = true;
      bomber.outAt = now;
      bomber.shield = false;
      bomber.moving = 0;
      for (const p of TIMED_POWERS) bomber.until[p] = 0;
      this.events.sound('eliminated', bomber);
    } else {
      this.events.sound('hit', bomber);
    }
    this.events.hit(bomber, by, how);
  }

  // --- Pickups -------------------------------------------------------------

  addPickup(kind: PowerKind, x: number, y: number, now: number): Pickup {
    const pickup = { kind, x, y, born: now };
    this.pickups.push(pickup);
    return pickup;
  }

  private collect(bomber: Bomber, pickup: Pickup, now: number): void {
    this.pickups.splice(this.pickups.indexOf(pickup), 1);
    if (pickup.kind === 'shield') bomber.shield = true;
    else bomber.until[pickup.kind] = now + POWER_MS[pickup.kind];
    this.bursts.push({ kind: 'pickup', x: pickup.x, y: pickup.y, at: now });
    this.events.sound(pickup.kind === 'speed' ? 'boost' : 'pickup', bomber);
    this.events.power(bomber);
    if (pickup.kind === 'double') this.events.bombs(bomber);
  }

  // --- The shrinking arena -------------------------------------------------

  /** Closes the next ring: its tiles become solid, and a bomber caught on one is out. */
  closeRing(now: number): void {
    const ring = this.closed;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) if (Math.min(c, r, COLS - 1 - c, ROWS - 1 - r) === ring) this.cells[index(c, r)] = VOID;
    }
    this.closed += 1;
    this.warning = -1;
    // Caught: the centre is past the new edge. Measured against the open
    // rectangle rather than by tile, so every corner is treated the same.
    const edge = this.closed * TILE;
    const caught = (x: number, y: number): boolean =>
      x < ARENA.x + edge || x > ARENA.x + ARENA.w - edge || y < ARENA.y + edge || y > ARENA.y + ARENA.h - edge;
    for (const bomber of this.bombers.values()) {
      if (bomber.out) continue;
      if (caught(bomber.x, bomber.y)) this.hurt(bomber, null, 'ring', now, bomber.hearts);
      else this.keepOut(bomber);
    }
    for (const bomb of [...this.bombs]) {
      if (bomb.flying || !caught(bomb.x, bomb.y)) continue;
      this.bombs.splice(this.bombs.indexOf(bomb), 1);
      bomb.owner.bombsOut = Math.max(0, bomb.owner.bombsOut - 1);
      if (this.bombers.get(bomb.owner.id) === bomb.owner) this.events.bombs(bomb.owner);
    }
    this.pickups = this.pickups.filter((p) => !caught(p.x, p.y));
  }

  // --- The step ------------------------------------------------------------

  /**
   * Moves bombs, sets off blasts and settles everything after the bombers have
   * walked. With `live` false (between rounds) blasts still go off but hurt nobody.
   */
  step(dt: number, now: number, live = true): void {
    const alive = [...this.bombers.values()].filter((b) => !b.out);

    // Powers run out.
    for (const bomber of alive) {
      let changed = false;
      for (const p of TIMED_POWERS) {
        if (bomber.until[p] > 0 && now >= bomber.until[p]) {
          bomber.until[p] = 0;
          changed = true;
          if (p === 'double') this.events.bombs(bomber);
        }
      }
      if (changed) this.events.power(bomber);
    }

    // Bombers shove each other apart, then out of the walls again.
    for (let i = 0; i < alive.length; i++) {
      for (let j = i + 1; j < alive.length; j++) {
        const a = { x: alive[i]!.x, y: alive[i]!.y, r: BODY_RADIUS };
        const b = { x: alive[j]!.x, y: alive[j]!.y, r: BODY_RADIUS };
        if (!separateCircles(a, b)) continue;
        Object.assign(alive[i]!, { x: a.x, y: a.y });
        Object.assign(alive[j]!, { x: b.x, y: b.y });
        this.keepOut(alive[i]!);
        this.keepOut(alive[j]!);
      }
    }

    // Bombs fly, land, roll, and go off. A blast can set off others in the same pass.
    for (const bomb of [...this.bombs]) {
      if (!this.bombs.includes(bomb)) continue;
      if (bomb.flying) {
        const t = clamp((now - bomb.thrownAt) / bomb.flightMs, 0, 1);
        bomb.x = bomb.fromX + (bomb.toX - bomb.fromX) * t;
        bomb.y = bomb.fromY + (bomb.toY - bomb.fromY) * t;
        if (t >= 1) this.land(bomb, now);
        continue;
      }
      this.roll(bomb, dt);
    }
    for (let guard = 0; guard < 64; guard++) {
      const due = this.bombs.find((b) => !b.flying && now >= b.burstAt);
      if (!due) break;
      this.burst(due, now, live);
    }

    for (const bomber of alive) {
      if (bomber.out) continue;
      for (const pickup of [...this.pickups]) {
        if (Math.hypot(bomber.x - pickup.x, bomber.y - pickup.y) <= BODY_RADIUS + PICKUP_RADIUS) this.collect(bomber, pickup, now);
      }
    }
    this.pickups = this.pickups.filter((p) => now - p.born < PICKUP_LIFE_MS);
    this.blasts = this.blasts.filter((b) => now - b.at < BLAST_SHOW_MS);
    this.bursts = this.bursts.filter((b) => now - b.at < (b.kind === 'scorch' ? 4000 : 1200));
  }
}
