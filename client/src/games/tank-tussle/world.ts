// Tank Tussle's world: tanks, shots, crates, pickups and the shrinking arena.
// No platform calls here: the host drives it with stick input and the game
// clock, and hears what happened through `WorldEvents`. That keeps the rules
// testable on their own.

import type { SfxName } from '../../audio/index.ts';
import { angleDelta, approachAngle, circleRectHit, pushOut, separateCircles, wrapAngle } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { ARENA, COLS, CRATE, OPEN, ROWS, TILE, VOID, cellAt, index, ringOf, tileOf } from './arena.ts';
import type { Layout } from './arena.ts';

// ---------------------------------------------------------------------------
// Tuning. Stage pixels, seconds and milliseconds.
// ---------------------------------------------------------------------------

export const TANK_RADIUS = 26;
export const TANK_SPEED = 290;
/** Radians a second the hull turns towards the stick. */
export const TURN_RATE = 10;
export const SHOT_RADIUS = 9;
export const SHOT_SPEED = 700;
/** Shots a tank holds when full. */
export const AMMO = 3;
/**
 * Nothing comes back until the tank has held fire this long; then the shots
 * come back quickly, one every REFILL_MS. Firing again starts the wait over, so
 * a tank that keeps firing runs dry rather than living on one shot at a time.
 */
export const RELOAD_DELAY_MS = 3000;
export const REFILL_MS = 500;
/** The quickest a tank can fire twice. */
export const FIRE_GAP_MS = 200;
/** Walls a shot bounces off; the next wall ends it. */
export const MAX_BOUNCES = 3;
/** A backstop only: long enough for three bounces across the whole arena. */
export const SHOT_LIFE_MS = 10_000;
export const PICKUP_RADIUS = 24;
export const PICKUP_LIFE_MS = 14_000;
export const SPEED_MS = 7000;
export const SPEED_BOOST = 1.45;
export const TRIPLE_MS = 8000;
export const TRIPLE_SPREAD = 0.2;
/** How far ahead of the hull's centre the muzzle is. */
export const MUZZLE = TANK_RADIUS + 16;

export type PickupKind = 'shield' | 'triple' | 'speed';
export const PICKUP_KINDS: readonly PickupKind[] = ['shield', 'triple', 'speed'];

/**
 * How a tank went out: a straight shot, one that bounced first, its own shot, or
 * the closing arena. A tank's own shot always counts, point blank into a wall too.
 */
export type KnockOut = 'shot' | 'bounce' | 'own' | 'ring';

export interface Tank {
  id: string;
  x: number;
  y: number;
  /** Where the hull and barrel point. Radians, 0 is right, clockwise. */
  heading: number;
  out: boolean;
  outAt: number;
  shield: boolean;
  speedUntil: number;
  tripleUntil: number;
  /** Shots it can fire now. */
  ammo: number;
  /** When the next shot comes back, while it is not full. */
  reloadAt: number;
  /** When it picked up its shield, to tell which power is newest. */
  shieldAt: number;
  lastShotAt: number;
  /** How far the treads have rolled, for drawing them. */
  rolled: number;
}

/** The shots fired together, which never knock each other out of the air. */
interface Volley {
  owner: Tank;
}

export interface Shot {
  owner: Tank;
  x: number;
  y: number;
  vx: number;
  vy: number;
  bounces: number;
  /** Walls it bounces off before the next one ends it. */
  maxBounces: number;
  born: number;
  volley: Volley;
}

export interface Pickup {
  kind: PickupKind;
  x: number;
  y: number;
  born: number;
}

/** A short-lived effect for the renderer. */
export interface Burst {
  kind: 'boom' | 'crate' | 'puff' | 'shield' | 'pickup';
  x: number;
  y: number;
  at: number;
  color?: string;
}

export interface WorldEvents {
  knockOut(tank: Tank, by: Tank | null, how: KnockOut): void;
  /** Shots ready changed: one fired, or one came back. */
  ammo(tank: Tank): void;
  /** A power started or ran out. */
  power(tank: Tank): void;
  sound(name: SfxName, tank?: Tank): void;
}

const rectOf = (c: number, r: number): Rect => ({ x: ARENA.x + c * TILE, y: ARENA.y + r * TILE, w: TILE, h: TILE });

export class World {
  readonly cells: Uint8Array;
  readonly tanks = new Map<string, Tank>();
  shots: Shot[] = [];
  pickups: Pickup[] = [];
  bursts: Burst[] = [];
  /** Rings closed so far, from the outside in. */
  closed = 0;
  /** The ring about to close, drawn as a warning; -1 for none. */
  warning = -1;
  private readonly events: WorldEvents;

  constructor(layout: Layout, events: WorldEvents) {
    this.cells = layout.cells.slice();
    this.events = events;
  }

  addTank(id: string, x: number, y: number, heading: number): Tank {
    const tank: Tank = { id, x, y, heading, out: false, outAt: 0, shield: false, speedUntil: 0, tripleUntil: 0, ammo: AMMO, reloadAt: 0, shieldAt: 0, lastShotAt: -1e9, rolled: 0 };
    this.tanks.set(id, tank);
    return tank;
  }

  removeTank(id: string): void {
    this.tanks.delete(id);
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

  /** Shots the tank could fire now. */
  ready(tank: Tank): number {
    return tank.ammo;
  }

  /** How far the next shot is from coming back, 0 to 1: 0 while the tank is still holding fire, and when full. */
  charge(tank: Tank, now: number): number {
    if (tank.ammo >= AMMO) return 0;
    return Math.min(1, Math.max(0, 1 - (tank.reloadAt - now) / REFILL_MS));
  }

  // --- Tanks ---------------------------------------------------------------

  /** Turns towards the stick and drives that way. A stick at rest stops the tank where it points. */
  drive(tank: Tank, stickX: number, stickY: number, dt: number, now: number): void {
    if (tank.out) return;
    const strength = Math.min(1, Math.hypot(stickX, stickY));
    if (strength < 0.1) return;
    const target = Math.atan2(stickY, stickX);
    tank.heading = wrapAngle(approachAngle(tank.heading, target, TURN_RATE * dt));
    // Facing away from where the stick points: turn on the spot first.
    const facing = Math.max(0, Math.cos(angleDelta(tank.heading, target)));
    const speed = TANK_SPEED * (now < tank.speedUntil ? SPEED_BOOST : 1) * strength * facing;
    tank.x += Math.cos(tank.heading) * speed * dt;
    tank.y += Math.sin(tank.heading) * speed * dt;
    tank.rolled += speed * dt + TURN_RATE * dt * 4;
    this.keepOut(tank);
  }

  /** Pushes a tank out of walls. */
  private keepOut(tank: Tank): void {
    for (let pass = 0; pass < 3; pass++) {
      const body = { x: tank.x, y: tank.y, r: TANK_RADIUS };
      let moved = false;
      for (const { c, r } of this.solidUnder(tank.x, tank.y, TANK_RADIUS)) {
        const hit = circleRectHit(body, rectOf(c, r));
        if (!hit) continue;
        pushOut(tank, hit);
        body.x = tank.x;
        body.y = tank.y;
        moved = true;
      }
      if (!moved) break;
    }
  }

  /** Fires a volley along the barrel: one shot, or three with the triple-shot power. */
  fire(tank: Tank, now: number): boolean {
    if (tank.out || tank.ammo < 1 || now - tank.lastShotAt < FIRE_GAP_MS) return false;
    // The shot leaves from the muzzle, or from as far along the barrel as is clear of walls.
    const dx = Math.cos(tank.heading);
    const dy = Math.sin(tank.heading);
    let reach = MUZZLE;
    while (reach > 0 && this.solidUnder(tank.x + dx * reach, tank.y + dy * reach, SHOT_RADIUS).length > 0) reach -= 4;
    const x = tank.x + dx * Math.max(0, reach);
    const y = tank.y + dy * Math.max(0, reach);
    const angles = now < tank.tripleUntil ? [-TRIPLE_SPREAD, 0, TRIPLE_SPREAD] : [0];
    const volley: Volley = { owner: tank };
    for (const a of angles) {
      const h = tank.heading + a;
      // The outer shots of a triple stop at the first wall: bouncing back, they would mostly find their own tank.
      const maxBounces = a === 0 ? MAX_BOUNCES : 0;
      this.shots.push({ owner: tank, x, y, vx: Math.cos(h) * SHOT_SPEED, vy: Math.sin(h) * SHOT_SPEED, bounces: 0, maxBounces, born: now, volley });
    }
    tank.ammo -= 1;
    tank.reloadAt = now + RELOAD_DELAY_MS;
    tank.lastShotAt = now;
    this.events.sound('shoot', tank);
    this.events.ammo(tank);
    return true;
  }

  private knockOut(tank: Tank, by: Tank | null, how: KnockOut, now: number): void {
    if (tank.out) return;
    tank.out = true;
    tank.outAt = now;
    tank.shield = false;
    this.bursts.push({ kind: 'boom', x: tank.x, y: tank.y, at: now });
    this.events.sound('explode', tank);
    this.events.knockOut(tank, by, how);
  }

  // --- Shots ---------------------------------------------------------------

  private pop(shot: Shot, now: number, puff = true): void {
    const i = this.shots.indexOf(shot);
    if (i < 0) return;
    this.shots.splice(i, 1);
    if (puff) this.bursts.push({ kind: 'puff', x: shot.x, y: shot.y, at: now });
  }

  /**
   * Moves a shot one step, an axis at a time so it knows which way to bounce.
   * A crate breaks and takes the shot with it; a wall bounces it, up to its
   * `maxBounces`, and the wall after that ends it.
   */
  private moveShot(shot: Shot, dt: number, now: number): void {
    let hitX = false;
    let hitY = false;
    const nx = shot.x + shot.vx * dt;
    const blockedX = this.solidUnder(nx, shot.y, SHOT_RADIUS);
    if (blockedX.length > 0) hitX = true;
    else shot.x = nx;
    const ny = shot.y + shot.vy * dt;
    const blockedY = this.solidUnder(shot.x, ny, SHOT_RADIUS);
    if (blockedY.length > 0) hitY = true;
    else shot.y = ny;
    if (!hitX && !hitY) return;

    const crate = [...blockedX, ...blockedY].find(({ c, r }) => this.cell(c, r) === CRATE);
    if (crate) {
      this.cells[index(crate.c, crate.r)] = OPEN;
      const at = rectOf(crate.c, crate.r);
      this.bursts.push({ kind: 'crate', x: at.x + TILE / 2, y: at.y + TILE / 2, at: now });
      this.events.sound('crumble');
      this.pop(shot, now, false);
      return;
    }
    if (shot.bounces >= shot.maxBounces) {
      this.pop(shot, now);
      return;
    }
    if (hitX) shot.vx = -shot.vx;
    if (hitY) shot.vy = -shot.vy;
    shot.bounces += 1;
    this.events.sound('bounce', shot.owner);
  }

  // --- Pickups -------------------------------------------------------------

  /** A random open spot for a pickup, clear of tanks and the next ring to close, or null. */
  pickupSpot(random: { int(min: number, max: number): number }): { x: number; y: number } | null {
    for (let tries = 0; tries < 40; tries++) {
      const c = random.int(1, COLS - 2);
      const r = random.int(1, ROWS - 2);
      if (ringOf(c, r) <= this.closed || this.isSolid(c, r)) continue;
      // Room round it, so it never sits in a notch a tank cannot reach.
      if (this.isSolid(c + 1, r) && this.isSolid(c - 1, r)) continue;
      if (this.isSolid(c, r + 1) && this.isSolid(c, r - 1)) continue;
      const x = ARENA.x + (c + 0.5) * TILE;
      const y = ARENA.y + (r + 0.5) * TILE;
      const near = [...this.tanks.values()].some((t) => !t.out && Math.hypot(t.x - x, t.y - y) < 260);
      const crowded = this.pickups.some((p) => Math.hypot(p.x - x, p.y - y) < 200);
      if (!near && !crowded) return { x, y };
    }
    return null;
  }

  addPickup(kind: PickupKind, x: number, y: number, now: number): Pickup {
    const pickup = { kind, x, y, born: now };
    this.pickups.push(pickup);
    return pickup;
  }

  private collect(tank: Tank, pickup: Pickup, now: number): void {
    this.pickups.splice(this.pickups.indexOf(pickup), 1);
    if (pickup.kind === 'shield') {
      tank.shield = true;
      tank.shieldAt = now;
    }
    if (pickup.kind === 'speed') tank.speedUntil = now + SPEED_MS;
    if (pickup.kind === 'triple') tank.tripleUntil = now + TRIPLE_MS;
    this.bursts.push({ kind: 'pickup', x: pickup.x, y: pickup.y, at: now });
    this.events.sound(pickup.kind === 'speed' ? 'boost' : 'pickup', tank);
    this.events.power(tank);
  }

  // --- The shrinking arena -------------------------------------------------

  /** Closes the next ring: its tiles become solid, and a tank caught on one is out. */
  closeRing(now: number): void {
    const ring = this.closed;
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (ringOf(c, r) === ring) this.cells[index(c, r)] = VOID;
    this.closed += 1;
    this.warning = -1;
    // Caught: the centre is past the new edge. Measured against the open
    // rectangle rather than by tile, so a tank exactly on a tile corner is
    // treated the same in every corner of the arena.
    const edge = this.closed * TILE;
    const caught = (x: number, y: number): boolean =>
      x < ARENA.x + edge || x > ARENA.x + ARENA.w - edge || y < ARENA.y + edge || y > ARENA.y + ARENA.h - edge;
    for (const tank of this.tanks.values()) {
      if (tank.out) continue;
      if (caught(tank.x, tank.y)) this.knockOut(tank, null, 'ring', now);
      else this.keepOut(tank);
    }
    for (const shot of [...this.shots]) {
      const { c, r } = tileOf(shot.x, shot.y);
      if (this.cell(c, r) === VOID) this.pop(shot, now, false);
    }
    this.pickups = this.pickups.filter((p) => {
      const { c, r } = tileOf(p.x, p.y);
      return this.cell(c, r) !== VOID;
    });
  }

  // --- The step ------------------------------------------------------------

  /**
   * Moves shots and settles everything after the tanks have driven. With
   * `live` false (between rounds) shots still fly but hit nobody.
   */
  step(dt: number, now: number, live = true): void {
    const tanks = [...this.tanks.values()].filter((t) => !t.out);

    // Shots come back quickly once a tank has held fire for a moment.
    for (const tank of tanks) {
      let back = false;
      while (tank.ammo < AMMO && now >= tank.reloadAt) {
        tank.ammo += 1;
        tank.reloadAt += REFILL_MS;
        back = true;
      }
      if (back) this.events.ammo(tank);
    }

    // Tanks shove each other apart, then out of the walls again.
    for (let i = 0; i < tanks.length; i++) {
      for (let j = i + 1; j < tanks.length; j++) {
        const a = { x: tanks[i]!.x, y: tanks[i]!.y, r: TANK_RADIUS };
        const b = { x: tanks[j]!.x, y: tanks[j]!.y, r: TANK_RADIUS };
        if (!separateCircles(a, b)) continue;
        Object.assign(tanks[i]!, { x: a.x, y: a.y });
        Object.assign(tanks[j]!, { x: b.x, y: b.y });
        this.keepOut(tanks[i]!);
        this.keepOut(tanks[j]!);
      }
    }

    for (const shot of [...this.shots]) {
      if (now - shot.born > SHOT_LIFE_MS) {
        this.pop(shot, now);
        continue;
      }
      this.moveShot(shot, dt, now);
    }

    // Two shots that meet knock each other out of the air.
    for (let i = 0; i < this.shots.length; i++) {
      for (let j = i + 1; j < this.shots.length; j++) {
        const a = this.shots[i]!;
        const b = this.shots[j]!;
        if (a.volley === b.volley || Math.hypot(a.x - b.x, a.y - b.y) > SHOT_RADIUS * 2) continue;
        this.pop(b, now);
        this.pop(a, now);
        i -= 1;
        break;
      }
    }

    for (const shot of [...this.shots]) {
      for (const tank of tanks) {
        if (tank.out || Math.hypot(tank.x - shot.x, tank.y - shot.y) > TANK_RADIUS + SHOT_RADIUS) continue;
        this.pop(shot, now, false);
        if (!live) break;
        if (tank.shield) {
          tank.shield = false;
          this.bursts.push({ kind: 'shield', x: tank.x, y: tank.y, at: now });
          this.events.sound('hit', tank);
          this.events.power(tank);
        } else {
          const own = tank === shot.owner;
          this.knockOut(tank, own ? null : shot.owner, own ? 'own' : shot.bounces > 0 ? 'bounce' : 'shot', now);
        }
        break;
      }
    }

    for (const tank of tanks) {
      if (tank.out) continue;
      for (const pickup of [...this.pickups]) {
        if (Math.hypot(tank.x - pickup.x, tank.y - pickup.y) <= TANK_RADIUS + PICKUP_RADIUS) this.collect(tank, pickup, now);
      }
      // Timed powers run out.
      if ((tank.speedUntil > 0 && now >= tank.speedUntil) || (tank.tripleUntil > 0 && now >= tank.tripleUntil)) {
        if (now >= tank.speedUntil) tank.speedUntil = 0;
        if (now >= tank.tripleUntil) tank.tripleUntil = 0;
        this.events.power(tank);
      }
    }
    this.pickups = this.pickups.filter((p) => now - p.born < PICKUP_LIFE_MS);
    this.bursts = this.bursts.filter((b) => now - b.at < 1200);
  }
}
