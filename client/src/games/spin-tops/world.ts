// Spin Tops' world: tops in a round bowl. No platform calls here: the host feeds
// it sticks, boosts and the game clock, and hears about clashes and rim scrapes
// through `WorldEvents`. `step` returns the tops that went out, so tops going out
// in the same step can share a place.
//
// The bowl slopes down to a safe middle; the rim is the danger. Spin (0 to 100)
// is a top's health: it drains all the time, clashes take it, Boost gives some
// back. Fuller spin is heavier and steers better. Steering alone can never carry
// a top over the rim: only a hit, or its own dash.

import { TAU, clamp } from '../../sdk/helpers.ts';

// ---------------------------------------------------------------------------
// Tuning. Stage pixels, seconds and milliseconds.
// ---------------------------------------------------------------------------

/** The bowl's middle on the stage by default: centred, under a one-row score strip. The host moves it down under a taller strip. */
export const CX = 960;
export const CY = 594;
export const TOP_RADIUS = 46;
export const SPIN_MAX = 100;
/** Steering pushes this hard at full spin; grip falls to GRIP_LOW of it at no spin. */
export const STEER_ACCEL = 700;
export const GRIP_LOW = 0.6;
/** Steering never takes a top faster than this. Only hits and dashes do. */
export const STEER_MAX = 420;
/** Velocity falls by this fraction a second (exponentially). */
export const DRAG = 1.2;
/**
 * The slope's pull at the rim. It grows with the square of the distance out, so
 * the middle is nearly flat and the last stretch before the rim is steep: steering
 * outward stalls short of the rim.
 */
export const SLOPE = 1300;
/** Meeting the rim moving outward faster than this: over the rim and out. */
export const LIP_SPEED = 650;
/** Slower than LIP_SPEED, the rim bounces a top back with this much of its speed. */
export const RIM_BOUNCE = 0.5;
/** Spin a rim scrape costs, when the top meets the rim faster than SCRAPE_MIN. */
export const RIM_COST = 5;
export const SCRAPE_MIN = 60;
/** Tops bounce off each other with this much of their closing speed. */
export const RESTITUTION = 1.2;
/** The sideways kick a clash gives (scaled by the other top's spin): tops spin the same way, so they glance off. */
export const SPIN_OFF = 120;
/** Closing slower than this is a nudge: tops part, nobody loses spin. */
export const CLASH_MIN = 80;
/** A clash costs HIT_BASE plus HIT_K for each px/s the other top came at you. */
export const HIT_BASE = 1;
export const HIT_K = 0.007;
/** Boost: spin back, and a dash along the stick. */
export const BOOST_SPIN = 15;
export const DASH_SPEED = 750;
export const DASH_MS = 300;
/** A dashing top is this much heavier. */
export const DASH_MASS = 2.2;
export const BOOST_COOLDOWN_MS = 4500;
/** A press this early still counts: the phone's ring and the host's clock can differ a little. */
export const BOOST_SLACK_MS = 150;
/** Under this much spin a top wobbles. */
export const WOBBLE_BELOW = 30;
/** Spin lost a second, and after wind down. */
export const DRAIN = 1.5;
export const WIND_DRAIN = 5;
/** The last top to hit you this recently gets the knock-out. */
export const CREDIT_MS = 3000;
/**
 * Unless your own dash took you over the rim and the hit was longer ago than
 * this: then it was your own doing, and nobody gets the knock-out.
 */
export const OWN_MS = 1000;
/** How long a top that went out is still drawn: sailing off, or toppling. */
export const OUT_SHOW_MS = 1000;
/** The fastest a top sails on past the rim once it has gone over. */
export const OUT_SAIL = 420;

/** Bowl radius for a player count: 320 for two, 8 more per player, 400 at twelve. */
export function bowlRadius(players: number): number {
  return clamp(320 + 8 * (players - 2), 320, 400);
}

/** Where a top is placed at the start of a round: evenly round a ring, the ring turned by `turn`. */
export function spawnSpots(count: number, radius: number, turn: number, cx = CX, cy = CY): { x: number; y: number }[] {
  return Array.from({ length: count }, (_, i) => {
    const a = turn + (i / count) * TAU;
    return { x: cx + Math.cos(a) * radius * 0.62, y: cy + Math.sin(a) * radius * 0.62 };
  });
}

export type OutHow = 'stopped' | 'rim';

const speed = (top: { vx: number; vy: number }): number => Math.hypot(top.vx, top.vy);

export interface Top {
  id: string;
  /** Seat order, for a steady wobble phase. */
  seat: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number;
  /** How far the stripes have turned, radians. Drawing only, but it follows the spin. */
  turn: number;
  stickX: number;
  stickY: number;
  /** Game ms. */
  boostAt: number;
  dashUntil: number;
  /** Last top that came at this one, and when. */
  hitBy: string | null;
  hitAt: number;
  /** Last clash of any kind, for the face. */
  bumpAt: number;
  out: { how: OutHow; at: number; by: string | null } | null;
}

export interface WorldEvents {
  /** Two tops clashed. `lossA` is the spin `a` lost; `speed` is how fast they closed. */
  clash?(a: Top, b: Top, lossA: number, lossB: number, x: number, y: number, speed: number): void;
  /** A top met the rim and bounced back, at this angle round the bowl. */
  scrape?(top: Top, angle: number): void;
}

/** 0 at full grip, 1 at no spin: how much a top wobbles. */
export function wobbleOf(spin: number): number {
  return spin >= WOBBLE_BELOW ? 0 : (WOBBLE_BELOW - spin) / WOBBLE_BELOW;
}

export class World {
  readonly radius: number;
  /** The bowl's middle on the stage. */
  readonly cx: number;
  readonly cy: number;
  readonly tops: Top[] = [];
  /** From wind down, spin drains fast. */
  windDown = false;
  /**
   * Between rounds: tops keep moving and bouncing for the picture, but nothing
   * costs spin and nobody goes out.
   */
  calm = false;
  private readonly events: WorldEvents;

  constructor(radius: number, events: WorldEvents = {}, cx = CX, cy = CY) {
    this.radius = radius;
    this.events = events;
    this.cx = cx;
    this.cy = cy;
  }

  addTop(id: string, x: number, y: number, seat = this.tops.length): Top {
    const top: Top = {
      id,
      seat,
      x,
      y,
      vx: 0,
      vy: 0,
      spin: SPIN_MAX,
      turn: seat * 0.7,
      stickX: 0,
      stickY: 0,
      boostAt: -Infinity,
      dashUntil: -Infinity,
      hitBy: null,
      hitAt: -Infinity,
      bumpAt: -Infinity,
      out: null,
    };
    this.tops.push(top);
    return top;
  }

  removeTop(id: string): Top | undefined {
    const i = this.tops.findIndex((t) => t.id === id);
    if (i < 0) return undefined;
    const [top] = this.tops.splice(i, 1);
    for (const other of this.tops) if (other.hitBy === id) other.hitBy = null;
    return top;
  }

  get(id: string): Top | undefined {
    return this.tops.find((t) => t.id === id);
  }

  live(): Top[] {
    return this.tops.filter((t) => !t.out);
  }

  /** The stick, read each step. */
  steer(top: Top, x: number, y: number): void {
    top.stickX = x;
    top.stickY = y;
  }

  /** The distance from the middle at which a top's edge meets the rim. */
  get reach(): number {
    return this.radius - TOP_RADIUS;
  }

  mass(top: Top, now: number): number {
    return (0.5 + (0.5 * top.spin) / SPIN_MAX) * (now < top.dashUntil ? DASH_MASS : 1);
  }

  boostReady(top: Top, now: number): boolean {
    return !top.out && now - top.boostAt >= BOOST_COOLDOWN_MS - BOOST_SLACK_MS;
  }

  /** Boost: spin back, and a dash along the stick (none with the stick at rest). False while cooling down. */
  boost(top: Top, now: number): boolean {
    if (!this.boostReady(top, now)) return false;
    top.boostAt = now;
    top.spin = Math.min(SPIN_MAX, top.spin + BOOST_SPIN);
    const len = Math.hypot(top.stickX, top.stickY);
    if (len >= 0.3) {
      // The dash replaces the speed along it, and keeps half the speed across it.
      const dx = top.stickX / len;
      const dy = top.stickY / len;
      const across = -top.vx * dy + top.vy * dx;
      top.vx = dx * DASH_SPEED - dy * across * 0.5;
      top.vy = dy * DASH_SPEED + dx * across * 0.5;
      top.dashUntil = now + DASH_MS;
    }
    return true;
  }

  /** Before the fight: every top spins where it landed, going nowhere. */
  idle(dt: number): void {
    for (const top of this.live()) top.turn += (3 + (17 * top.spin) / SPIN_MAX) * dt;
  }

  /** One step. Returns the tops that went out in it. */
  step(dt: number, now: number): Top[] {
    const drag = Math.exp(-DRAG * dt);
    const live = this.live();

    for (const top of live) {
      if (!this.calm) top.spin = Math.max(0, top.spin - (this.windDown ? WIND_DRAIN : DRAIN) * dt);
      this.push(top, dt, now);
      // The slope: nothing in the middle, SLOPE at the rim, steepening outward.
      const dx = top.x - this.cx;
      const dy = top.y - this.cy;
      const k = (SLOPE * Math.hypot(dx, dy)) / (this.radius * this.radius);
      top.vx -= k * dx * dt;
      top.vy -= k * dy * dt;
      top.vx *= drag;
      top.vy *= drag;
      top.x += top.vx * dt;
      top.y += top.vy * dt;
      top.turn += (3 + (17 * top.spin) / SPIN_MAX) * dt;
    }

    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) this.clash(live[i]!, live[j]!, now);

    const gone: Top[] = [];
    for (const top of live) {
      if (this.rim(top)) {
        top.out = { how: 'rim', at: now, by: this.credit(top, now, 'rim') };
        // It sails a short way past the rim as it falls, not across the screen.
        const v = speed(top);
        if (v > OUT_SAIL) {
          top.vx *= OUT_SAIL / v;
          top.vy *= OUT_SAIL / v;
        }
        gone.push(top);
      } else if (top.spin <= 0 && !this.calm) {
        top.spin = 0;
        top.out = { how: 'stopped', at: now, by: this.credit(top, now, 'stopped') };
        gone.push(top);
      }
    }

    // Tops already out finish their exit: sailing on past the rim, or sliding to a stop.
    for (const top of this.tops) {
      if (!top.out || gone.includes(top)) continue;
      const k = Math.exp(-(top.out.how === 'rim' ? 1.5 : 4) * dt);
      top.vx *= k;
      top.vy *= k;
      top.x += top.vx * dt;
      top.y += top.vy * dt;
    }
    return gone;
  }

  /** Steering, with the wobble of a slow top. Steering never raises a top's speed past STEER_MAX. */
  private push(top: Top, dt: number, now: number): void {
    const wobble = wobbleOf(top.spin);
    const grip = GRIP_LOW + ((1 - GRIP_LOW) * top.spin) / SPIN_MAX;
    let ax = top.stickX * STEER_ACCEL * grip;
    let ay = top.stickY * STEER_ACCEL * grip;
    if (wobble > 0) {
      // A slow top's steering swings to and fro, and it drifts on its own.
      const swing = Math.sin(now / 180 + top.seat * 1.3) * 0.6 * wobble;
      const c = Math.cos(swing);
      const s = Math.sin(swing);
      [ax, ay] = [ax * c - ay * s, ax * s + ay * c];
      // Its wander turns with time, starting from where it is in the bowl (so the
      // bowl stays fair: tops opposite each other wander opposite ways).
      const drift = now / 260 + Math.atan2(top.y - this.cy, top.x - this.cx);
      ax += Math.cos(drift) * 140 * wobble;
      ay += Math.sin(drift) * 140 * wobble;
    }
    if (ax === 0 && ay === 0) return;
    const before = Math.hypot(top.vx, top.vy);
    top.vx += ax * dt;
    top.vy += ay * dt;
    const after = Math.hypot(top.vx, top.vy);
    const cap = Math.max(STEER_MAX, before);
    if (after > cap) {
      top.vx *= cap / after;
      top.vy *= cap / after;
    }
  }

  private clash(a: Top, b: Top, now: number): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.hypot(dx, dy);
    if (d >= TOP_RADIUS * 2) return;
    const nx = d > 0 ? dx / d : 1;
    const ny = d > 0 ? dy / d : 0;
    const ma = this.mass(a, now);
    const mb = this.mass(b, now);
    // Part them, the lighter one moving more.
    const overlap = TOP_RADIUS * 2 - d;
    const shareA = mb / (ma + mb);
    a.x -= nx * overlap * shareA;
    a.y -= ny * overlap * shareA;
    b.x += nx * overlap * (1 - shareA);
    b.y += ny * overlap * (1 - shareA);

    // How fast each came at the other, before the bounce: the one rammed loses the most.
    const aCame = Math.max(0, a.vx * nx + a.vy * ny);
    const bCame = Math.max(0, -(b.vx * nx + b.vy * ny));
    const closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
    if (closing <= 0) return;
    const real = closing >= CLASH_MIN;
    const e = real ? RESTITUTION : 0.3;
    const j = ((1 + e) * closing) / (1 / ma + 1 / mb);
    a.vx -= (j / ma) * nx;
    a.vy -= (j / ma) * ny;
    b.vx += (j / mb) * nx;
    b.vy += (j / mb) * ny;
    if (!real || this.calm) return;

    // They glance off sideways: both spin the same way.
    a.vx += -ny * SPIN_OFF * (b.spin / SPIN_MAX);
    a.vy += nx * SPIN_OFF * (b.spin / SPIN_MAX);
    b.vx += ny * SPIN_OFF * (a.spin / SPIN_MAX);
    b.vy += -nx * SPIN_OFF * (a.spin / SPIN_MAX);

    const lossA = Math.min(a.spin, HIT_BASE + HIT_K * bCame);
    const lossB = Math.min(b.spin, HIT_BASE + HIT_K * aCame);
    a.spin -= lossA;
    b.spin -= lossB;
    if (bCame >= CLASH_MIN) {
      a.hitBy = b.id;
      a.hitAt = now;
    }
    if (aCame >= CLASH_MIN) {
      b.hitBy = a.id;
      b.hitAt = now;
    }
    a.bumpAt = now;
    b.bumpAt = now;
    this.events.clash?.(a, b, lossA, lossB, a.x + nx * TOP_RADIUS, a.y + ny * TOP_RADIUS, closing);
  }

  /** True when the top goes over. Otherwise the rim bounces it back. */
  private rim(top: Top): boolean {
    const dx = top.x - this.cx;
    const dy = top.y - this.cy;
    const r = Math.hypot(dx, dy);
    if (r <= this.reach) return false;
    const nx = dx / r;
    const ny = dy / r;
    const out = top.vx * nx + top.vy * ny;
    if (out > LIP_SPEED && !this.calm) return true;
    top.x = this.cx + nx * this.reach;
    top.y = this.cy + ny * this.reach;
    if (out <= 0) return false;
    top.vx -= (1 + RIM_BOUNCE) * out * nx;
    top.vy -= (1 + RIM_BOUNCE) * out * ny;
    if (out >= SCRAPE_MIN && !this.calm) {
      top.spin = Math.max(0, top.spin - RIM_COST);
      this.events.scrape?.(top, Math.atan2(dy, dx));
    }
    return false;
  }

  /**
   * Who knocked this top out: the last top to hit it in the last CREDIT_MS. Not
   * when its own dash, since that hit and more than OWN_MS after it, took it over the rim.
   */
  private credit(top: Top, now: number, how: OutHow): string | null {
    if (!top.hitBy || now - top.hitAt > CREDIT_MS || !this.get(top.hitBy)) return null;
    const dashedSince = top.dashUntil - DASH_MS > top.hitAt;
    if (how === 'rim' && dashedSince && now - top.hitAt > OWN_MS) return null;
    return top.hitBy;
  }
}
