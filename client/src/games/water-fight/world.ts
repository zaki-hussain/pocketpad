// Water Fight's world: players with squirters, drops in the air, fountains,
// towels and the rain. No platform calls here: the host drives it with stick
// and button input and the game clock, and hears what happened through
// `WorldEvents`. That keeps the rules testable on their own.
//
// Garden units throughout (see garden.ts): a tile is TILE across.

import type { SfxName } from '../../audio/index.ts';
import { angleDelta, approachAngle, circleRectHit, pushOut, separateCircles, wrapAngle } from '../../sdk/helpers.ts';
import type { Random } from '../../sdk/helpers.ts';
import { BASIN_R, OPEN, PAVING_R, TILE, cellAt, tileOf } from './garden.ts';
import type { Garden } from './garden.ts';

// ---------------------------------------------------------------------------
// Tuning. Garden units, seconds and milliseconds.
// ---------------------------------------------------------------------------

export const PLAYER_R = 24;
export const WALK_SPEED = 300;
/** Radians a second a player turns towards the stick. */
export const TURN_RATE = 12;
/** Walking while squirting. */
export const SQUIRT_SLOW = 0.7;
/** How much soak slows a walk at its worst, just before soaked through. */
export const SOAK_SLOW = 0.5;
/** Drops a full tank holds. */
export const TANK = 32;
/** Drops to a pip on the phone's Squirt button and the dots on the TV. */
export const DROPS_PER_PIP = 4;
export const PIPS = TANK / DROPS_PER_PIP;
/** Soak that is soaked through: out for the round. */
export const SOAK_OUT = 28;
/** Dry hearts on the phone and the TV, each this much soak. */
export const HEARTS = 4;
export const SOAK_PER_HEART = SOAK_OUT / HEARTS;
export const DROP_RATE = 16;
export const DROP_SPEED = 800;
export const DROP_LIFE_MS = 500;
export const RANGE = (DROP_SPEED * DROP_LIFE_MS) / 1000;
export const DROP_R = 7;
/** Each drop wanders off the aim by up to this, either way. */
export const SPREAD = (3 * Math.PI) / 180;
/** A drop bends to meet a rival this close to where the squirter points. */
export const ASSIST = (15 * Math.PI) / 180;
/** Nobody squirts for this long at the start of a round, so everyone can find themselves and move. */
export const START_CALM_MS = 1500;
/** A tap squirts at least this long, so a quick press is never nothing. */
export const MIN_BURST_MS = 180;
/** Drops a second back into the tank, standing on a fountain's paving. */
export const REFILL_RATE = 24;
export const TOWEL_R = 26;
export const TOWEL_LIFE_MS = 10_000;
/** How far ahead of a player's middle the nozzle is. */
export const NOZZLE = PLAYER_R + 14;

/** How a player was soaked through: by a rival's drop, or by the rain. */
export type SoakedBy = 'drop' | 'rain';

export interface Soaker {
  id: string;
  x: number;
  y: number;
  /** Where the squirter points. Radians, 0 is right, clockwise. */
  facing: number;
  out: boolean;
  outAt: number;
  /** 0 (dry) to SOAK_OUT (soaked through). */
  soak: number;
  /** Drops in the tank, 0 to TANK; a fraction while refilling. */
  water: number;
  /** Squirt is held down. */
  held: boolean;
  /** A tap keeps squirting until this time. */
  burstUntil: number;
  /** The next drop leaves no sooner than this. */
  nextDropAt: number;
  /** Squirting right now, with water coming out. */
  squirting: boolean;
  /** Squirting on empty: the sputter plays once per press. */
  sputtered: boolean;
  /** Drops in the stream so far, for the patter of its sound. */
  stream: number;
  refilling: boolean;
  lastHitAt: number;
  /** How far the player has walked, for the bob of their step. */
  walked: number;
  /** How fast they walked in the last step, for leading a drop to meet them. */
  vx: number;
  vy: number;
  /** Where they stood after the last step. */
  wasX: number;
  wasY: number;
}

export interface Drop {
  owner: Soaker;
  x: number;
  y: number;
  vx: number;
  vy: number;
  born: number;
}

export interface Towel {
  x: number;
  y: number;
  born: number;
}

/** A short-lived effect for the renderer. */
export interface Splash {
  /** `drop`: where a drop landed (in its owner's colour); `basin`: into a fountain; `towel`: a towel taken; `soaked`: a big splash. */
  kind: 'drop' | 'basin' | 'towel' | 'soaked';
  x: number;
  y: number;
  at: number;
  /** Whose drop it was. */
  owner?: string;
}

export interface WorldEvents {
  /** A drop landed on someone. */
  hit(target: Soaker, by: Soaker): void;
  soaked(target: Soaker, by: Soaker | null, how: SoakedBy): void;
  /** The tank changed by a pip, or went empty, or came back full. */
  tank(soaker: Soaker): void;
  /** Soak went down (a towel). */
  dried(soaker: Soaker): void;
  sound(name: SfxName, soaker?: Soaker): void;
}

/** Pips to show for a tank: a part-full pip counts as one. */
export function pipsOf(soaker: Soaker): number {
  return Math.ceil(Math.floor(soaker.water) / DROPS_PER_PIP);
}

/** Dry hearts left: a heart goes once all its soak is taken. */
export function heartsOf(soaker: Soaker): number {
  return Math.max(0, Math.min(HEARTS, Math.ceil((SOAK_OUT - soaker.soak) / SOAK_PER_HEART - 1e-9)));
}

/** Walking speed with soak, and squirting, taken into account. */
export function speedOf(soaker: Soaker): number {
  const wet = 1 - SOAK_SLOW * Math.min(1, soaker.soak / SOAK_OUT);
  return WALK_SPEED * wet * (soaker.squirting ? SQUIRT_SLOW : 1);
}

/**
 * Where a drop leaving (ox, oy) now meets `target` if they keep walking as they
 * are: the point P + V t with |P + V t - O| = DROP_SPEED t. A walker is always
 * slower than a drop, so there is always one such meeting.
 */
export function interceptOf(ox: number, oy: number, target: Pick<Soaker, 'x' | 'y' | 'vx' | 'vy'>): { x: number; y: number } {
  const dx = target.x - ox;
  const dy = target.y - oy;
  const a = target.vx * target.vx + target.vy * target.vy - DROP_SPEED * DROP_SPEED;
  const b = 2 * (dx * target.vx + dy * target.vy);
  const c = dx * dx + dy * dy;
  const t = a < 0 ? (-b - Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a) : 0;
  return { x: target.x + target.vx * t, y: target.y + target.vy * t };
}

export class World {
  readonly garden: Garden;
  readonly soakers = new Map<string, Soaker>();
  drops: Drop[] = [];
  towels: Towel[] = [];
  splashes: Splash[] = [];
  /** Soak a second from the rain, for everyone still in. */
  rain = 0;
  /** Nobody squirts before this time: the calm at the start of a round. */
  calmUntil = 0;
  private readonly events: WorldEvents;
  private readonly random: Random;

  constructor(garden: Garden, events: WorldEvents, random: Random) {
    this.garden = garden;
    this.events = events;
    this.random = random;
  }

  addSoaker(id: string, x: number, y: number, facing: number): Soaker {
    const soaker: Soaker = {
      id,
      x,
      y,
      facing,
      out: false,
      outAt: 0,
      soak: 0,
      water: TANK,
      held: false,
      burstUntil: -1,
      nextDropAt: 0,
      squirting: false,
      sputtered: false,
      stream: 0,
      refilling: false,
      lastHitAt: -1e9,
      walked: 0,
      vx: 0,
      vy: 0,
      wasX: x,
      wasY: y,
    };
    this.soakers.set(id, soaker);
    return soaker;
  }

  /** A player gone from the game: they and their drops in the air vanish. */
  removeSoaker(id: string): void {
    const soaker = this.soakers.get(id);
    if (!soaker) return;
    this.soakers.delete(id);
    this.drops = this.drops.filter((d) => d.owner !== soaker);
  }

  isSolid(c: number, r: number): boolean {
    return cellAt(this.garden, c, r) !== OPEN;
  }

  /** True when a circle at (x, y) overlaps a hedge, the garden's edge or a basin. */
  blockedAt(x: number, y: number, radius: number): boolean {
    if (this.hedgesUnder(x, y, radius).length > 0) return true;
    return this.garden.fountains.some((f) => Math.hypot(f.x - x, f.y - y) < BASIN_R + radius);
  }

  private hedgesUnder(x: number, y: number, radius: number): { c: number; r: number }[] {
    const from = tileOf(x - radius, y - radius);
    const to = tileOf(x + radius, y + radius);
    const out: { c: number; r: number }[] = [];
    for (let r = from.r; r <= to.r; r++) {
      for (let c = from.c; c <= to.c; c++) {
        if (this.isSolid(c, r) && circleRectHit({ x, y, r: radius }, { x: c * TILE, y: r * TILE, w: TILE, h: TILE })) out.push({ c, r });
      }
    }
    return out;
  }

  /** Nothing solid between two points: no hedge and no basin. */
  clearLine(ax: number, ay: number, bx: number, by: number): boolean {
    const d = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(1, Math.ceil(d / 12));
    for (let i = 1; i < steps; i++) {
      const k = i / steps;
      if (this.blockedAt(ax + (bx - ax) * k, ay + (by - ay) * k, 1)) return false;
    }
    return true;
  }

  // --- Players -------------------------------------------------------------

  /** Turns towards the stick and walks that way. A stick at rest stops the player, still facing the same way. */
  walk(soaker: Soaker, stickX: number, stickY: number, dt: number): void {
    if (soaker.out) return;
    const strength = Math.min(1, Math.hypot(stickX, stickY));
    if (strength < 0.1) return;
    const target = Math.atan2(stickY, stickX);
    soaker.facing = wrapAngle(approachAngle(soaker.facing, target, TURN_RATE * dt));
    // Facing away from where the stick points: turn on the spot first.
    const ahead = Math.max(0, Math.cos(angleDelta(soaker.facing, target)));
    const speed = speedOf(soaker) * strength * ahead;
    soaker.x += Math.cos(soaker.facing) * speed * dt;
    soaker.y += Math.sin(soaker.facing) * speed * dt;
    soaker.walked += speed * dt;
    this.keepOut(soaker);
  }

  /** Pushes a player out of hedges, the garden's edge and the basins. */
  private keepOut(soaker: Soaker): void {
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      for (const { c, r } of this.hedgesUnder(soaker.x, soaker.y, PLAYER_R)) {
        const hit = circleRectHit({ x: soaker.x, y: soaker.y, r: PLAYER_R }, { x: c * TILE, y: r * TILE, w: TILE, h: TILE });
        if (!hit) continue;
        pushOut(soaker, hit);
        moved = true;
      }
      for (const f of this.garden.fountains) {
        const body = { x: soaker.x, y: soaker.y, r: PLAYER_R };
        if (separateCircles(body, { x: f.x, y: f.y, r: BASIN_R }, 1)) {
          soaker.x = body.x;
          soaker.y = body.y;
          moved = true;
        }
      }
      if (!moved) break;
    }
  }

  /** Squirt went down: squirt at once, and for at least a short burst. */
  press(soaker: Soaker, now: number): void {
    if (soaker.out || now < this.calmUntil) return;
    soaker.held = true;
    soaker.burstUntil = now + MIN_BURST_MS;
    soaker.sputtered = false;
    if (!soaker.squirting) soaker.nextDropAt = Math.max(soaker.nextDropAt, now);
  }

  /** Whether Squirt is held, read every step. */
  hold(soaker: Soaker, held: boolean): void {
    soaker.held = held;
  }

  /** On the wet paving round a fountain. */
  onPaving(soaker: Soaker): boolean {
    return this.garden.fountains.some((f) => Math.hypot(f.x - soaker.x, f.y - soaker.y) <= PAVING_R);
  }

  /**
   * Which way a drop leaving now goes: where the squirter points, or bent to
   * meet the rival closest to that line (within ASSIST of it, in range, no hedge
   * in the way): aimed where they will be when it gets there, going the way
   * they are going, so a rival running across the stream is met, not trailed.
   * Worked from the player's middle, not the nozzle, so a rival pinned right at
   * the nozzle is still squirted, not sprayed past.
   */
  aimOf(soaker: Soaker): number {
    const ox = soaker.x;
    const oy = soaker.y;
    let best: { delta: number; d: number; angle: number } | null = null;
    for (const other of this.soakers.values()) {
      if (other === soaker || other.out) continue;
      const d = Math.hypot(other.x - soaker.x, other.y - soaker.y);
      if (d > RANGE + PLAYER_R) continue;
      const delta = Math.abs(angleDelta(soaker.facing, Math.atan2(other.y - soaker.y, other.x - soaker.x)));
      if (delta > ASSIST) continue;
      const meet = interceptOf(ox, oy, other);
      if (!this.clearLine(ox, oy, meet.x, meet.y)) continue;
      if (!best || delta < best.delta - 1e-6 || (Math.abs(delta - best.delta) <= 1e-6 && d < best.d)) best = { delta, d, angle: Math.atan2(meet.y - oy, meet.x - ox) };
    }
    return best ? best.angle : soaker.facing;
  }

  /** Wants water out: Squirt held, or a tap's short burst, and the start's calm over. */
  private wants(soaker: Soaker, now: number): boolean {
    return !soaker.out && now >= this.calmUntil && (soaker.held || now < soaker.burstUntil);
  }

  private squirt(soaker: Soaker, now: number): void {
    const wants = this.wants(soaker, now);
    if (!wants || soaker.water < 1) {
      soaker.squirting = false;
      soaker.stream = 0;
      // No backlog: the next drop leaves the moment water and the button allow.
      soaker.nextDropAt = Math.max(soaker.nextDropAt, now);
    }
    if (!wants) return;
    if (soaker.water < 1) {
      if (!soaker.sputtered) {
        soaker.sputtered = true;
        this.events.sound('error', soaker);
      }
      return;
    }
    soaker.squirting = true;
    const before = pipsOf(soaker);
    // Never a backlog of drops all at once, whatever the steps did meanwhile.
    soaker.nextDropAt = Math.max(soaker.nextDropAt, now - 1000 / DROP_RATE);
    while (now >= soaker.nextDropAt && soaker.water >= 1) {
      const aim = this.aimOf(soaker) + this.random.float(-SPREAD, SPREAD);
      this.drops.push({
        owner: soaker,
        x: soaker.x + Math.cos(soaker.facing) * NOZZLE,
        y: soaker.y + Math.sin(soaker.facing) * NOZZLE,
        vx: Math.cos(aim) * DROP_SPEED,
        vy: Math.sin(aim) * DROP_SPEED,
        born: now,
      });
      soaker.water -= 1;
      soaker.nextDropAt += 1000 / DROP_RATE;
      // A pattering sound, not one per drop.
      if (soaker.stream % 5 === 0) this.events.sound('throw', soaker);
      soaker.stream += 1;
    }
    if (pipsOf(soaker) !== before || soaker.water < 1) this.events.tank(soaker);
  }

  /** Tops the tank up on a fountain's paving, but never while Squirt is held: let go to refill. */
  private refill(soaker: Soaker, dt: number, now: number): void {
    soaker.refilling = !soaker.out && soaker.water < TANK && !this.wants(soaker, now) && this.onPaving(soaker);
    if (!soaker.refilling) return;
    const before = pipsOf(soaker);
    const wasEmpty = soaker.water < 1;
    soaker.water = Math.min(TANK, soaker.water + REFILL_RATE * dt);
    // The chime when the pips are back to full, as the phone buzzes: not for a drop or two topped up.
    if (before < PIPS && pipsOf(soaker) === PIPS) this.events.sound('pickup', soaker);
    if (soaker.water >= TANK) {
      soaker.refilling = false;
      this.events.tank(soaker);
    } else if (pipsOf(soaker) !== before || (wasEmpty && soaker.water >= 1)) {
      this.events.tank(soaker);
    }
  }

  private wet(soaker: Soaker, amount: number, by: Soaker | null, now: number): void {
    if (soaker.out) return;
    soaker.soak = Math.min(SOAK_OUT, soaker.soak + amount);
    // Out before the hit is reported, so the last drop is counted but nothing more is shown for a dry player.
    const through = soaker.soak >= SOAK_OUT - 1e-9;
    if (through) {
      soaker.out = true;
      soaker.outAt = now;
      soaker.squirting = false;
      soaker.refilling = false;
    }
    if (by) {
      soaker.lastHitAt = now;
      this.events.hit(soaker, by);
    }
    if (through) {
      this.splashes.push({ kind: 'soaked', x: soaker.x, y: soaker.y, at: now });
      this.events.sound('eliminated', soaker);
      this.events.soaked(soaker, by, by ? 'drop' : 'rain');
    }
  }

  // --- Towels --------------------------------------------------------------

  /** A random open spot on the lawn for a towel, clear of players, fountains and hedges, or null. */
  towelSpot(random: Random): { x: number; y: number } | null {
    const { cols, rows } = this.garden;
    for (let tries = 0; tries < 40; tries++) {
      const c = random.int(1, cols - 2);
      const r = random.int(1, rows - 2);
      const x = (c + 0.5) * TILE;
      const y = (r + 0.5) * TILE;
      // Room all round it, so it never sits in a notch.
      if (this.blockedAt(x, y, TILE * 0.9)) continue;
      if (this.garden.fountains.some((f) => Math.hypot(f.x - x, f.y - y) < PAVING_R + TILE)) continue;
      const near = [...this.soakers.values()].some((s) => !s.out && Math.hypot(s.x - x, s.y - y) < 220);
      if (!near) return { x, y };
    }
    return null;
  }

  addTowel(x: number, y: number, now: number): Towel {
    const towel = { x, y, born: now };
    this.towels.push(towel);
    return towel;
  }

  // --- The step ------------------------------------------------------------

  /**
   * Squirts, refills, moves drops and settles everything after the players have
   * walked. With `live` false (between rounds) drops still fly but wet nobody.
   */
  step(dt: number, now: number, live = true): void {
    const players = [...this.soakers.values()].filter((s) => !s.out);

    // How fast each walked since the last step: shoves and spawns are not walking.
    for (const soaker of players) {
      soaker.vx = (soaker.x - soaker.wasX) / dt;
      soaker.vy = (soaker.y - soaker.wasY) / dt;
    }

    for (const soaker of players) {
      if (live) this.squirt(soaker, now);
      else soaker.squirting = false;
      this.refill(soaker, dt, now);
    }

    // Players shove each other apart, then out of hedges again.
    for (let i = 0; i < players.length; i++) {
      for (let j = i + 1; j < players.length; j++) {
        const a = { x: players[i]!.x, y: players[i]!.y, r: PLAYER_R };
        const b = { x: players[j]!.x, y: players[j]!.y, r: PLAYER_R };
        if (!separateCircles(a, b)) continue;
        Object.assign(players[i]!, { x: a.x, y: a.y });
        Object.assign(players[j]!, { x: b.x, y: b.y });
        this.keepOut(players[i]!);
        this.keepOut(players[j]!);
      }
    }

    for (const drop of [...this.drops]) {
      drop.x += drop.vx * dt;
      drop.y += drop.vy * dt;
      if (now - drop.born >= DROP_LIFE_MS) {
        this.land(drop, 'drop', now);
        continue;
      }
      if (this.hedgesUnder(drop.x, drop.y, DROP_R).length > 0) {
        this.land(drop, 'drop', now);
        continue;
      }
      if (this.garden.fountains.some((f) => Math.hypot(f.x - drop.x, f.y - drop.y) < BASIN_R)) {
        this.land(drop, 'basin', now);
        continue;
      }
      for (const target of players) {
        if (target === drop.owner || target.out) continue;
        if (Math.hypot(target.x - drop.x, target.y - drop.y) > PLAYER_R + DROP_R) continue;
        this.land(drop, 'drop', now);
        if (live) {
          if (now - target.lastHitAt > 120) this.events.sound('hit', target);
          this.wet(target, 1, drop.owner, now);
        }
        break;
      }
    }

    if (live && this.rain > 0) {
      for (const soaker of players) this.wet(soaker, this.rain * dt, null, now);
    }

    for (const soaker of players) {
      if (soaker.out) continue;
      for (const towel of [...this.towels]) {
        if (Math.hypot(soaker.x - towel.x, soaker.y - towel.y) > PLAYER_R + TOWEL_R) continue;
        this.towels.splice(this.towels.indexOf(towel), 1);
        this.splashes.push({ kind: 'towel', x: towel.x, y: towel.y, at: now });
        this.events.sound('pickup', soaker);
        if (soaker.soak > 0) {
          soaker.soak = 0;
          this.events.dried(soaker);
        }
      }
    }
    this.towels = this.towels.filter((t) => now - t.born < TOWEL_LIFE_MS);
    this.splashes = this.splashes.filter((s) => now - s.at < 1500);
    for (const soaker of this.soakers.values()) {
      soaker.wasX = soaker.x;
      soaker.wasY = soaker.y;
    }
  }

  private land(drop: Drop, kind: 'drop' | 'basin', now: number): void {
    const i = this.drops.indexOf(drop);
    if (i < 0) return;
    this.drops.splice(i, 1);
    this.splashes.push({ kind, x: drop.x, y: drop.y, at: now, owner: drop.owner.id });
  }
}
