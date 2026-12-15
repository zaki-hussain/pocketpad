// Plank Panic's world: walkers on planks over a drop. They slide a little,
// push whoever is right in front of them, fall when their feet leave the
// planks, and come back with a moment of safety while they have lives left.
// A walker's (x, y) is where its feet are: the host draws it standing there.
// Sections of walkway flash and crumble in waves from the outside in.
//
// No platform calls here: the host steers it with stick input and the game
// clock, and hears what happened through `WorldEvents`. That keeps the rules
// testable on their own.

import { angleDelta } from '../../sdk/helpers.ts';
import type { Vec2 } from '../../sdk/helpers.ts';
import { CENTRE } from './maps.ts';
import type { Layout, Section } from './maps.ts';

// ---------------------------------------------------------------------------
// Tuning. Stage pixels, seconds and milliseconds.
// ---------------------------------------------------------------------------

/** A walker's body, for bumping into others, round its feet. */
export const BODY_RADIUS = 26;
/** Walking speed with the stick all the way over. */
export const SPEED = 280;
/** How quickly a walker takes up the speed the stick asks for, per second. Lower slides more. */
export const GRIP = 10;
/** How quickly a walker stops once the stick is let go, per second: the slide. */
export const FRICTION = 6;
/** The speed a push gives the walker pushed, away from the pusher. */
export const PUSH_SPEED = 480;
/** Push reaches walkers whose feet are this close... */
export const PUSH_REACH = 100;
/** ...and no more than this far (radians) either side of where the pusher faces. */
export const PUSH_ARC = 0.9;
/** The phone's Push button rests this long after each press. */
export const PUSH_COOLDOWN_MS = 850;
/** The game takes a push this soon after the last one: a little less than the button's rest, for lag. */
export const PUSH_GAP_MS = 700;
/** A push steps the pusher forward a little: a miss near an edge is a risk. */
export const LUNGE_SPEED = 150;
/** A walker pushed cannot steer for this long, and slides with little grip. */
export const STUN_MS = 280;
export const STUN_GRIP = 2.5;
/** Bumped hard enough (relative speed), a walker is knocked too, and briefly loses its grip. */
export const KNOCK_SPEED = 260;
export const KNOCK_MS = 150;
/** How much two walkers bounce off each other: 0 not at all, 1 fully. */
export const BUMP_BOUNCE = 0.3;
/** A walker still stands with its feet this far past an edge. */
export const FOOT = 10;
export const LIVES = 3;
/** The fall itself, as drawn. */
export const FALL_MS = 700;
/** From falling off to standing on the planks again. */
export const RESPAWN_MS = 1500;
/** Back on the planks: cannot be pushed or walk off an edge. Ends early at its own first push. */
export const SAFE_MS = 2000;
/** A fall this soon after being pushed (or knocked) counts for the pusher: about as long as a push's slide lasts. */
export const CREDIT_MS = 1000;
/** The first wave of sections crumbles this long into the round, then one wave every CRUMBLE_EVERY_MS. */
export const CRUMBLE_START_MS = 20_000;
export const CRUMBLE_EVERY_MS = 7000;
/** A section flashes this long before it crumbles. */
export const WARN_MS = 2500;

export type WalkerState = 'standing' | 'falling' | 'out';

/** Why a walker fell: pushed (counts for the pusher), walked off, or the floor crumbled under it. */
export type FallCause = 'pushed' | 'slipped' | 'crumbled';

export interface Walker {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Where it faces, and pushes. Radians, 0 is right, clockwise. */
  facing: number;
  /** The stick, as last set by `steer`. */
  stickX: number;
  stickY: number;
  lives: number;
  state: WalkerState;
  /** When it last fell, when it comes back, and when it last came back. */
  fellAt: number;
  respawnAt: number;
  backAt: number;
  /** Safe until then: after a respawn. 0 when not safe. */
  safeUntil: number;
  /** Pushed or knocked: no grip until then. */
  stunUntil: number;
  /** Its last push, for the rest between pushes and for drawing. */
  pushAt: number;
  /** Who pushed or knocked it last, and when: a fall soon after counts for them. */
  pushedBy: string | null;
  pushedAt: number;
}

export type PlankState = 'solid' | 'warning' | 'gone';

export interface Plank extends Section {
  state: PlankState;
  warnAt: number;
  goneAt: number;
}

/** A short-lived effect for the renderer. */
export interface Effect {
  kind: 'push' | 'block' | 'drop';
  x: number;
  y: number;
  at: number;
  /** Which way, for a push. */
  angle: number;
  /** Whose, for a push. */
  id: string;
}

export interface WorldEvents {
  /** A walker went over the edge. Its lives are already one fewer; with none left it is out. */
  fell(walker: Walker, cause: FallCause, by: Walker | null): void;
  /** Back on the planks, safe for a moment. */
  respawned(walker: Walker): void;
  /** Its safety ran out, or it pushed. */
  safeEnded(walker: Walker): void;
  /** A push: `hit` is everyone it shoved (empty for a miss), `blocked` those it could not (safe). */
  pushed(by: Walker, hit: Walker[], blocked: Walker[]): void;
  /** A wave of sections started to flash. */
  warning(wave: number): void;
  /** A wave of sections crumbled. */
  crumbled(wave: number): void;
}

/** When wave `k` starts to flash and when it crumbles, in ms after the round's start. */
export function waveTimes(k: number): { warnAt: number; goneAt: number } {
  const goneAt = CRUMBLE_START_MS + k * CRUMBLE_EVERY_MS;
  return { warnAt: goneAt - WARN_MS, goneAt };
}

export class World {
  readonly planks: Plank[];
  readonly walkers = new Map<string, Walker>();
  readonly waves: number;
  /** The game clock when the round started: crumbling counts from here. */
  start: number;
  effects: Effect[] = [];
  /** Waves that have started to flash, and that have crumbled. */
  warned = 0;
  crumbled = 0;
  private readonly events: WorldEvents;

  constructor(layout: Layout, start: number, events: WorldEvents) {
    this.planks = layout.sections.map((s) => ({ ...s, state: 'solid' as PlankState, warnAt: 0, goneAt: 0 }));
    this.waves = layout.waves;
    this.start = start;
    this.events = events;
  }

  addWalker(id: string, x: number, y: number, lives = LIVES): Walker {
    const walker: Walker = {
      id,
      x,
      y,
      vx: 0,
      vy: 0,
      facing: Math.atan2(CENTRE.y - y, CENTRE.x - x),
      stickX: 0,
      stickY: 0,
      lives,
      state: 'standing',
      fellAt: -1e9,
      respawnAt: 0,
      backAt: -1e9,
      safeUntil: 0,
      stunUntil: 0,
      pushAt: -1e9,
      pushedBy: null,
      pushedAt: -1e9,
    };
    this.walkers.set(id, walker);
    return walker;
  }

  removeWalker(id: string): void {
    this.walkers.delete(id);
  }

  /** True when a point is over a section that is still there (flashing counts). Edges count too, so mirror images agree. */
  standing(x: number, y: number): boolean {
    for (const p of this.planks) {
      if (p.state === 'gone') continue;
      if (x >= p.x - FOOT && x <= p.x + p.w + FOOT && y >= p.y - FOOT && y <= p.y + p.h + FOOT) return true;
    }
    return false;
  }

  /** Sets where a walker's stick points, x right and y down, each -1..1. */
  steer(walker: Walker, x: number, y: number): void {
    walker.stickX = x;
    walker.stickY = y;
  }

  isSafe(walker: Walker, now: number): boolean {
    return walker.state === 'standing' && now < walker.safeUntil;
  }

  // --- Pushing ---------------------------------------------------------------

  /**
   * A push: everyone standing right in front of the walker is shoved away from
   * it. Returns those shoved, or null when the walker cannot push now (not
   * standing, or too soon after its last push).
   */
  push(walker: Walker, now: number): Walker[] | null {
    if (walker.state !== 'standing' || now - walker.pushAt < PUSH_GAP_MS) return null;
    walker.pushAt = now;
    if (walker.safeUntil > 0) {
      walker.safeUntil = 0;
      this.events.safeEnded(walker);
    }
    const hit: Walker[] = [];
    const blocked: Walker[] = [];
    for (const other of this.walkers.values()) {
      if (other === walker || other.state !== 'standing') continue;
      const dx = other.x - walker.x;
      const dy = other.y - walker.y;
      const d = Math.hypot(dx, dy);
      if (d > PUSH_REACH) continue;
      // Right on top of each other counts as in front.
      if (d > 1e-6 && Math.abs(angleDelta(walker.facing, Math.atan2(dy, dx))) > PUSH_ARC) continue;
      if (this.isSafe(other, now)) {
        blocked.push(other);
        continue;
      }
      const nx = d > 1e-6 ? dx / d : Math.cos(walker.facing);
      const ny = d > 1e-6 ? dy / d : Math.sin(walker.facing);
      const along = other.vx * nx + other.vy * ny;
      const add = Math.max(0, PUSH_SPEED - along);
      other.vx += nx * add;
      other.vy += ny * add;
      other.stunUntil = now + STUN_MS;
      other.pushedBy = walker.id;
      other.pushedAt = now;
      hit.push(other);
    }
    // A step forward into the push, or a little recoil off whoever it hit.
    const lunge = hit.length > 0 ? -LUNGE_SPEED * 0.4 : LUNGE_SPEED;
    walker.vx += Math.cos(walker.facing) * lunge;
    walker.vy += Math.sin(walker.facing) * lunge;
    this.effects.push({ kind: 'push', x: walker.x, y: walker.y, at: now, angle: walker.facing, id: walker.id });
    for (const other of blocked) this.effects.push({ kind: 'block', x: other.x, y: other.y, at: now, angle: 0, id: other.id });
    this.events.pushed(walker, hit, blocked);
    return hit;
  }

  // --- Falling and coming back -------------------------------------------------

  private fall(walker: Walker, cause: FallCause, by: Walker | null, now: number): void {
    if (walker.state !== 'standing') return;
    walker.lives = Math.max(0, walker.lives - 1);
    walker.state = walker.lives > 0 ? 'falling' : 'out';
    walker.fellAt = now;
    walker.respawnAt = now + RESPAWN_MS;
    walker.safeUntil = 0;
    walker.stunUntil = 0;
    walker.pushedBy = null;
    this.effects.push({ kind: 'drop', x: walker.x, y: walker.y, at: now, angle: 0, id: walker.id });
    this.events.fell(walker, cause, by);
  }

  /** Why a walker that just left the planks fell, and who gets the credit. */
  private causeOf(walker: Walker, now: number): { cause: FallCause; by: Walker | null } {
    if (walker.pushedBy !== null && now - walker.pushedAt <= CREDIT_MS) {
      const by = this.walkers.get(walker.pushedBy) ?? null;
      if (by && by !== walker) return { cause: 'pushed', by };
    }
    return { cause: 'slipped', by: null };
  }

  /**
   * Where a walker comes back: on a section that is not about to crumble, as
   * far from everyone else as it can be, and well in from the edges.
   */
  respawnSpot(walker: Walker, now: number): Vec2 {
    const others = [...this.walkers.values()].filter((w) => w !== walker && w.state === 'standing');
    const soon = now + SAFE_MS + 1500;
    const lasting = this.planks.filter((p) => p.state === 'solid' && (p.wave < 0 || this.start + waveTimes(p.wave).warnAt > soon));
    const pool = lasting.length > 0 ? lasting : this.planks.filter((p) => p.state !== 'gone');
    let best: Vec2 | null = null;
    let bestScore = -Infinity;
    for (const p of pool) {
      for (const spot of samples(p)) {
        let near = 400;
        for (const o of others) near = Math.min(near, Math.hypot(o.x - spot.x, o.y - spot.y));
        if (near < BODY_RADIUS * 2 + 8) continue;
        const score = near + this.margin(spot.x, spot.y) * 2;
        if (score > bestScore) {
          bestScore = score;
          best = spot;
        }
      }
    }
    if (best) return best;
    if (pool.length === 0) return { ...CENTRE };
    // Crowded everywhere: the middle of the most lasting section.
    const last = pool.reduce((a, b) => ((b.wave < 0 ? Infinity : b.wave) > (a.wave < 0 ? Infinity : a.wave) ? b : a));
    return { x: last.x + last.w / 2, y: last.y + last.h / 2 };
  }

  /** How far a point is from the nearest edge, roughly (in steps of 10 px, up to 120). */
  margin(x: number, y: number): number {
    let least = 120;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      for (let r = 10; r <= least; r += 10) {
        if (!this.standing(x + dx * r, y + dy * r)) {
          least = r - 10;
          break;
        }
      }
    }
    return least;
  }

  private respawn(walker: Walker, now: number): void {
    const spot = this.respawnSpot(walker, now);
    walker.x = spot.x;
    walker.y = spot.y;
    walker.vx = 0;
    walker.vy = 0;
    walker.facing = Math.atan2(CENTRE.y - spot.y, CENTRE.x - spot.x);
    walker.state = 'standing';
    walker.backAt = now;
    walker.safeUntil = now + SAFE_MS;
    walker.stunUntil = 0;
    walker.pushedBy = null;
    this.events.respawned(walker);
  }

  // --- Crumbling -------------------------------------------------------------

  private warnWave(wave: number, now: number): void {
    for (const p of this.planks) {
      if (p.wave !== wave || p.state !== 'solid') continue;
      p.state = 'warning';
      p.warnAt = now;
    }
    this.events.warning(wave);
  }

  /** A wave crumbles: its sections go, and anyone left with nothing under them falls, safe or not. */
  crumbleWave(wave: number, now: number): void {
    const onFloor = [...this.walkers.values()].filter((w) => w.state === 'standing');
    for (const p of this.planks) {
      if (p.wave !== wave || p.state === 'gone') continue;
      if (p.state === 'solid') p.warnAt = now;
      p.state = 'gone';
      p.goneAt = now;
    }
    this.events.crumbled(wave);
    for (const w of onFloor) if (!this.standing(w.x, w.y)) this.fall(w, 'crumbled', null, now);
  }

  // --- The step --------------------------------------------------------------

  /** Moves everyone one step, then settles bumps, falls, respawns and crumbling. */
  step(dt: number, now: number): void {
    const t = now - this.start;
    while (this.warned < this.waves && t >= waveTimes(this.warned).warnAt) this.warnWave(this.warned++, now);
    while (this.crumbled < this.waves && t >= waveTimes(this.crumbled).goneAt) this.crumbleWave(this.crumbled++, now);

    const standing = [...this.walkers.values()].filter((w) => w.state === 'standing');

    for (const w of standing) {
      const stunned = now < w.stunUntil;
      const strength = Math.min(1, Math.hypot(w.stickX, w.stickY));
      if (!stunned && strength > 0.3) w.facing = Math.atan2(w.stickY, w.stickX);
      const tx = stunned ? 0 : w.stickX * SPEED;
      const ty = stunned ? 0 : w.stickY * SPEED;
      const rate = stunned ? STUN_GRIP : strength > 0.05 ? GRIP : FRICTION;
      const k = 1 - Math.exp(-rate * dt);
      w.vx += (tx - w.vx) * k;
      w.vy += (ty - w.vy) * k;
      const px = w.x;
      const py = w.y;
      w.x += w.vx * dt;
      w.y += w.vy * dt;
      // Safe: the edges hold, one axis at a time so it slides along them.
      if (this.isSafe(w, now)) {
        if (!this.standing(w.x, py)) {
          w.x = px;
          w.vx = 0;
        }
        if (!this.standing(w.x, w.y)) {
          w.y = py;
          w.vy = 0;
        }
      }
    }

    // Walkers bump each other apart and pass on some of their speed. A safe one is a ghost.
    for (let i = 0; i < standing.length; i++) {
      for (let j = i + 1; j < standing.length; j++) {
        const a = standing[i]!;
        const b = standing[j]!;
        if (this.isSafe(a, now) || this.isSafe(b, now)) continue;
        this.bump(a, b, now);
      }
    }

    for (const w of standing) {
      if (this.isSafe(w, now) || this.standing(w.x, w.y)) continue;
      const { cause, by } = this.causeOf(w, now);
      this.fall(w, cause, by, now);
    }

    for (const w of this.walkers.values()) {
      if (w.state === 'standing') {
        if (w.safeUntil > 0 && now >= w.safeUntil) {
          w.safeUntil = 0;
          this.events.safeEnded(w);
        }
        continue;
      }
      // Falling: it drifts on a little as it drops.
      const k = Math.exp(-3 * dt);
      w.vx *= k;
      w.vy *= k;
      w.x += w.vx * dt;
      w.y += w.vy * dt;
      if (w.state === 'falling' && now >= w.respawnAt) this.respawn(w, now);
    }

    this.effects = this.effects.filter((e) => now - e.at < 1200);
  }

  private bump(a: Walker, b: Walker, now: number): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.hypot(dx, dy);
    const reach = BODY_RADIUS * 2;
    if (d >= reach) return;
    // Exactly on top of each other: split along the first one's facing.
    const nx = d > 1e-6 ? dx / d : Math.cos(a.facing);
    const ny = d > 1e-6 ? dy / d : Math.sin(a.facing);
    const overlap = (reach - d) / 2;
    a.x -= nx * overlap;
    a.y -= ny * overlap;
    b.x += nx * overlap;
    b.y += ny * overlap;
    // How fast each moves towards the other.
    const aIn = a.vx * nx + a.vy * ny;
    const bIn = -(b.vx * nx + b.vy * ny);
    const closing = aIn + bIn;
    if (closing <= 0) return;
    const j = (closing * (1 + BUMP_BOUNCE)) / 2;
    a.vx -= nx * j;
    a.vy -= ny * j;
    b.vx += nx * j;
    b.vy += ny * j;
    if (closing < KNOCK_SPEED) return;
    // A hard knock: the one struck loses its grip for a moment. A fall soon
    // after counts for the striker, or for whoever pushed the striker into it.
    const striker = aIn >= bIn ? a : b;
    const struck = striker === a ? b : a;
    struck.stunUntil = Math.max(struck.stunUntil, now + KNOCK_MS);
    const passed = striker.pushedBy !== null && now - striker.pushedAt <= STUN_MS * 2 ? striker.pushedBy : striker.id;
    if (passed !== struck.id) {
      struck.pushedBy = passed;
      struck.pushedAt = now;
    }
  }
}

/** Points inside a section where a walker could stand, well in from its edges. */
function samples(p: Section): Vec2[] {
  const inset = BODY_RADIUS + 4;
  const out: Vec2[] = [];
  const cols = Math.max(1, Math.floor((p.w - inset * 2) / 40) + 1);
  const rows = Math.max(1, Math.floor((p.h - inset * 2) / 40) + 1);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = cols === 1 ? p.x + p.w / 2 : p.x + inset + ((p.w - inset * 2) * c) / (cols - 1);
      const y = rows === 1 ? p.y + p.h / 2 : p.y + inset + ((p.h - inset * 2) * r) / (rows - 1);
      out.push({ x, y });
    }
  }
  return out;
}
