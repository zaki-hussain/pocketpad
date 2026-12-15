// Crown Grab's world: runners, the crown and the courtyard. No platform calls
// here: the host steers it with stick input and the game clock, and hears what
// happened through `WorldEvents`. That keeps the rules testable on their own.
//
// The crown scores for whoever holds it. A shove that lands on the holder takes
// it, unless the holder is still in their grace. The holder runs slower the
// longer they keep it, and the overall leader carries it at its heaviest. In
// the final stretch a holder far behind gets a longer grace.

import type { SfxName } from '../../audio/index.ts';
import { TAU, circleCircleHit, circleRectHit, clamp } from '../../sdk/helpers.ts';
import type { Hit, Vec2 } from '../../sdk/helpers.ts';
import { CENTRE, FLOOR, startSpots } from './courts.ts';
import type { Court } from './courts.ts';

// ---------------------------------------------------------------------------
// Tuning. Stage pixels, seconds and milliseconds.
// ---------------------------------------------------------------------------

export const RUNNER_RADIUS = 28;
export const RUN_SPEED = 320;
/** How quickly a runner reaches the speed the stick asks for, px/s². */
export const ACCEL = 2600;
/** Stick travel below this keeps the way a runner faces. */
const FACE_DEAD = 0.25;

/** A shove is a short lunge the way the runner faces. */
export const LUNGE_MS = 150;
export const LUNGE_SPEED = 1000;
/** The phone shows this cooldown; the host allows a little less, for lag. */
export const SHOVE_COOLDOWN_MS = 1200;
const SHOVE_SLACK_MS = 120;
/** A lunge lands on a body this much beyond touching. */
export const SHOVE_REACH = 10;

/** Shoved: knocked back this far, over this long, then dazed. */
export const KNOCK_PX = 90;
export const KNOCK_MS = 250;
export const DAZE_MS = 500;
/** Robbed of the crown: knocked further and dazed longer. */
export const ROBBED_KNOCK_PX = 140;
export const ROBBED_KNOCK_MS = 300;
export const ROBBED_DAZE_MS = 800;
/** Two lunges meeting, or a shove on a holder in grace: both bounce, nobody is dazed. */
export const BOUNCE_PX = 60;
export const BOUNCE_MS = 200;

/** A new holder cannot be robbed for this long: more with more chasers. */
export const GRACE_BASE_MS = 1000;
export const GRACE_PER_PLAYER_MS = 100;
/** The holder's speed is multiplied by this while their grace lasts. */
export const GRACE_BOOST = 1.3;

/** The holder's speed, as a share of normal: it falls the longer they hold, to the floor. */
export const HOLD_PACE = 0.95;
export const HEAVY_PER_S = 0.015;
export const HEAVY_PACE = 0.8;

/** The leader: most crown time overall, at least this far ahead of everyone else. */
export const LEADER_MARGIN_MS = 3000;
/** The leader carries the crown at its heaviest, with less grace. */
export const LEADER_PACE = 0.8;
export const LEADER_GRACE = 0.5;
/** In the final stretch the leader's crown is heavier still. */
export const FINAL_PACE = 0.7;
export const FINAL_GRACE = 0.25;
/** In the final stretch, a holder behind the top score gets more grace: up to this many times as much... */
export const TRAIL_GRACE_MAX = 2.5;
/** ...when this far behind, and in proportion below that. */
export const TRAIL_GRACE_FULL_MS = 5000;

/** A loose crown is taken by touching it. */
export const CROWN_RADIUS = 22;
/** A sleeper's crown drops this far away, so a sleeper never scores. */
export const DROP_PX = 70;
/**
 * The crown sits on its holder's head: its centre this far above the holder's
 * centre, so its band rests on top of the head and leaves the face clear.
 */
export const CROWN_LIFT = 50;
/**
 * The crown is solid: nobody stands in this circle round it, so it never sits
 * over another face, and a shove that reaches it reaches the holder.
 */
export const CROWN_ZONE_R = 30;
/** How long a burst is drawn for. */
export const BURST_MS = 700;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

export interface Runner {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Where the runner faces, and lunges. Radians, 0 is right, clockwise. */
  facing: number;
  stickX: number;
  stickY: number;
  /** A lunge runs until then; -1 when not lunging. */
  lungeUntil: number;
  lungeX: number;
  lungeY: number;
  /** Shoves are ignored until then. */
  readyAt: number;
  /** A knock-back: its starting velocity, fading to nothing over `knockMs`. */
  knockX: number;
  knockY: number;
  knockAt: number;
  knockMs: number;
  dazedUntil: number;
  /** When it was last shoved or robbed, for drawing. */
  hitAt: number;
  /** The phone has gone: it stands still and cannot hold the crown. */
  asleep: boolean;
  /** How far it has walked, for the waddle. */
  walked: number;
  /** Crown time, in ms. */
  points: number;
  /** Crowns taken from another runner. */
  steals: number;
  /** The longest single hold, in ms. */
  longest: number;
}

export interface Crown {
  holder: Runner | null;
  /** Where it lies while loose. */
  x: number;
  y: number;
  /** When the holder took it. */
  since: number;
  /** The holder cannot be robbed until then. */
  graceUntil: number;
  /** The grace it was given, for the draining ring. */
  graceMs: number;
  /** How many times the usual grace that was, for a holder far behind (1 for none). */
  boost: number;
  /** Where it last flew from, and when, for drawing the arc. */
  from: { x: number; y: number; at: number } | null;
}

export type BurstKind = 'stars' | 'puff' | 'spark';

export interface Burst {
  kind: BurstKind;
  x: number;
  y: number;
  at: number;
}

export interface WorldEvents {
  /** `runner` took the crown: from another runner, or off the floor (`from` null). */
  took(runner: Runner, from: Runner | null): void;
  /** `runner` was shoved by `by` and knocked back, without a crown changing hands. */
  shoved(runner: Runner, by: Runner): void;
  sound(name: SfxName, runner?: Runner): void;
}

export interface Totals {
  points?: number;
  steals?: number;
  longest?: number;
}

// ---------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------

export class World {
  readonly runners: Runner[] = [];
  readonly crown: Crown = { holder: null, x: CENTRE.x, y: CENTRE.y, since: 0, graceUntil: 0, graceMs: 1, boost: 1, from: null };
  readonly bursts: Burst[] = [];
  court: Court;
  /** The last stretch of the last round: the leader's crown is heavier still. */
  finalStretch = false;
  private readonly events: WorldEvents;

  constructor(court: Court, events: WorldEvents) {
    this.court = court;
    this.events = events;
  }

  add(id: string, totals: Totals = {}): Runner {
    const runner: Runner = {
      id,
      x: CENTRE.x,
      y: CENTRE.y,
      vx: 0,
      vy: 0,
      facing: 0,
      stickX: 0,
      stickY: 0,
      lungeUntil: -1,
      lungeX: 1,
      lungeY: 0,
      readyAt: 0,
      knockX: 0,
      knockY: 0,
      knockAt: -1,
      knockMs: 1,
      dazedUntil: -1,
      hitAt: -1e9,
      asleep: false,
      walked: 0,
      points: totals.points ?? 0,
      steals: totals.steals ?? 0,
      longest: totals.longest ?? 0,
    };
    this.runners.push(runner);
    return runner;
  }

  get(id: string): Runner | undefined {
    return this.runners.find((r) => r.id === id);
  }

  /** Takes a runner out for good. A crown it held drops where it stood. */
  remove(id: string, now: number): void {
    const i = this.runners.findIndex((r) => r.id === id);
    if (i < 0) return;
    const runner = this.runners[i]!;
    if (this.crown.holder === runner) this.drop(runner, 0, now);
    this.runners.splice(i, 1);
  }

  /** A fresh round: runners round the start circle in this order, the crown on its cushion. */
  startRound(court: Court, order: readonly Runner[], now: number): void {
    this.court = court;
    this.finalStretch = false;
    this.bursts.length = 0;
    const spots = startSpots(order.length);
    order.forEach((r, i) => {
      const spot = spots[i]!;
      r.x = spot.x;
      r.y = spot.y;
      r.vx = 0;
      r.vy = 0;
      r.facing = Math.atan2(CENTRE.y - spot.y, CENTRE.x - spot.x);
      r.stickX = 0;
      r.stickY = 0;
      r.lungeUntil = -1;
      r.readyAt = now;
      r.knockAt = -1;
      r.dazedUntil = -1;
      r.hitAt = -1e9;
    });
    const crown = this.crown;
    crown.holder = null;
    crown.x = CENTRE.x;
    crown.y = CENTRE.y;
    crown.from = null;
  }

  steer(runner: Runner, x: number, y: number): void {
    runner.stickX = x;
    runner.stickY = y;
  }

  /** Starts a shove, unless the runner is dazed, asleep or still cooling down. */
  shove(runner: Runner, now: number): boolean {
    if (runner.asleep || now < runner.dazedUntil || now < runner.readyAt) return false;
    runner.readyAt = now + SHOVE_COOLDOWN_MS - SHOVE_SLACK_MS;
    runner.lungeUntil = now + LUNGE_MS;
    runner.lungeX = Math.cos(runner.facing);
    runner.lungeY = Math.sin(runner.facing);
    this.events.sound('whoosh', runner);
    return true;
  }

  /** The phone went or came back. A sleeper's crown drops beside them. */
  sleep(runner: Runner, asleep: boolean, now: number): void {
    runner.asleep = asleep;
    if (!asleep) return;
    runner.stickX = 0;
    runner.stickY = 0;
    runner.lungeUntil = -1;
    if (this.crown.holder === runner) this.drop(runner, DROP_PX, now);
  }

  // --- The crown's weight ---

  /** Whoever has the most crown time, at least LEADER_MARGIN_MS ahead of everyone else. */
  leader(): Runner | null {
    if (this.runners.length < 2) return null;
    const ranked = this.runners.slice().sort((a, b) => b.points - a.points);
    return ranked[0]!.points - ranked[1]!.points >= LEADER_MARGIN_MS ? ranked[0]! : null;
  }

  /** The grace a runner gets on taking the crown now. */
  graceFor(runner: Runner): number {
    const base = GRACE_BASE_MS + GRACE_PER_PLAYER_MS * Math.max(0, this.runners.length - 2);
    if (this.leader() === runner) return base * (this.finalStretch ? FINAL_GRACE : LEADER_GRACE);
    return base * this.trailBoost(runner);
  }

  /** In the final stretch: how many times the usual grace a runner gets, by how far it trails the top score. */
  trailBoost(runner: Runner): number {
    if (!this.finalStretch) return 1;
    let top = 0;
    for (const r of this.runners) top = Math.max(top, r.points);
    return 1 + (TRAIL_GRACE_MAX - 1) * clamp((top - runner.points) / TRAIL_GRACE_FULL_MS, 0, 1);
  }

  /** The holder's speed as a share of normal, before the grace burst. 1 with no holder. */
  holderPace(now: number): number {
    const holder = this.crown.holder;
    if (!holder) return 1;
    let pace = Math.max(HEAVY_PACE, HOLD_PACE - (HEAVY_PER_S * (now - this.crown.since)) / 1000);
    if (this.leader() === holder) pace = Math.min(pace, this.finalStretch ? FINAL_PACE : LEADER_PACE);
    return pace;
  }

  /** 0 for a fresh crown, 1 for the heaviest there is. The crown is drawn bigger as it grows. */
  weight(now: number): number {
    return clamp((HOLD_PACE - this.holderPace(now)) / (HOLD_PACE - FINAL_PACE), 0, 1);
  }

  /** A runner's speed as a share of normal. */
  paceOf(runner: Runner, now: number): number {
    if (runner !== this.crown.holder) return 1;
    return this.holderPace(now) * (now < this.crown.graceUntil ? GRACE_BOOST : 1);
  }

  inGrace(now: number): boolean {
    return this.crown.holder !== null && now < this.crown.graceUntil;
  }

  dazed(runner: Runner, now: number): boolean {
    return now < runner.dazedUntil;
  }

  lunging(runner: Runner, now: number): boolean {
    return now < runner.lungeUntil;
  }

  // --- The step ---

  /** One step. Crown time only counts while `live` (not between rounds). */
  step(dt: number, now: number, live = true): void {
    for (const r of this.runners) this.move(r, dt, now);
    // Lunges land before bodies are pushed apart, so the push never decides which lands first.
    this.contacts(now);
    this.separate();
    if (!this.crown.holder) this.pickUp(now);
    const holder = this.crown.holder;
    if (live && holder) {
      holder.points += dt * 1000;
      holder.longest = Math.max(holder.longest, now - this.crown.since);
    }
    while (this.bursts.length > 0 && now - this.bursts[0]!.at > BURST_MS) this.bursts.shift();
  }

  private move(r: Runner, dt: number, now: number): void {
    const pace = this.paceOf(r, now);
    const still = r.asleep || this.dazed(r, now);
    if (r.lungeUntil >= 0 && now >= r.lungeUntil) {
      // The lunge is over: back to running speed at once, no long glide.
      r.lungeUntil = -1;
      const speed = Math.hypot(r.vx, r.vy);
      const top = RUN_SPEED * pace;
      if (speed > top) {
        r.vx *= top / speed;
        r.vy *= top / speed;
      }
    }
    if (this.lunging(r, now)) {
      r.vx = r.lungeX * LUNGE_SPEED * pace;
      r.vy = r.lungeY * LUNGE_SPEED * pace;
    } else {
      const tx = still ? 0 : r.stickX * RUN_SPEED * pace;
      const ty = still ? 0 : r.stickY * RUN_SPEED * pace;
      const dx = tx - r.vx;
      const dy = ty - r.vy;
      const gap = Math.hypot(dx, dy);
      const step = ACCEL * dt;
      if (gap <= step) {
        r.vx = tx;
        r.vy = ty;
      } else {
        r.vx += (dx / gap) * step;
        r.vy += (dy / gap) * step;
      }
      if (!still && Math.hypot(r.stickX, r.stickY) > FACE_DEAD) r.facing = Math.atan2(r.stickY, r.stickX);
    }
    let kx = 0;
    let ky = 0;
    if (r.knockAt >= 0) {
      const left = 1 - (now - r.knockAt) / r.knockMs;
      if (left <= 0) r.knockAt = -1;
      else {
        kx = r.knockX * left;
        ky = r.knockY * left;
      }
    }
    r.x += (r.vx + kx) * dt;
    r.y += (r.vy + ky) * dt;
    r.walked += Math.hypot(r.vx, r.vy) * dt;
    this.collide(r);
  }

  /** Keeps a runner on the floor and out of the obstacles. */
  private collide(r: Runner): void {
    const R = RUNNER_RADIUS;
    if (r.x < FLOOR.x + R) this.block(r, { nx: 1, ny: 0, depth: FLOOR.x + R - r.x });
    if (r.x > FLOOR.x + FLOOR.w - R) this.block(r, { nx: -1, ny: 0, depth: r.x - (FLOOR.x + FLOOR.w - R) });
    if (r.y < FLOOR.y + R) this.block(r, { nx: 0, ny: 1, depth: FLOOR.y + R - r.y });
    if (r.y > FLOOR.y + FLOOR.h - R) this.block(r, { nx: 0, ny: -1, depth: r.y - (FLOOR.y + FLOOR.h - R) });
    for (const o of this.court.obstacles) {
      const body = { x: r.x, y: r.y, r: R };
      const hit = o.shape === 'circle' ? circleCircleHit(body, o) : circleRectHit(body, o);
      if (hit) this.block(r, hit);
    }
  }

  /** Pushes a runner out along the hit's normal, and stops it moving into the wall. */
  private block(r: Runner, hit: Hit): void {
    r.x += hit.nx * hit.depth;
    r.y += hit.ny * hit.depth;
    const into = r.vx * hit.nx + r.vy * hit.ny;
    if (into < 0) {
      r.vx -= into * hit.nx;
      r.vy -= into * hit.ny;
    }
    const knock = r.knockX * hit.nx + r.knockY * hit.ny;
    if (knock < 0) {
      r.knockX -= knock * hit.nx;
      r.knockY -= knock * hit.ny;
    }
  }

  /** Bodies push each other apart softly. */
  private separate(): void {
    const list = this.runners;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const b = list[j]!;
        const hit = circleCircleHit({ x: a.x, y: a.y, r: RUNNER_RADIUS }, { x: b.x, y: b.y, r: RUNNER_RADIUS });
        if (!hit) continue;
        a.x += (hit.nx * hit.depth) / 2;
        a.y += (hit.ny * hit.depth) / 2;
        b.x -= (hit.nx * hit.depth) / 2;
        b.y -= (hit.ny * hit.depth) / 2;
      }
    }
    // Nobody stands under the crown: the holder and the other push apart there too.
    const holder = this.crown.holder;
    if (holder) {
      for (const r of list) {
        if (r === holder) continue;
        const hit = circleCircleHit(this.crownZone(holder), { x: r.x, y: r.y, r: RUNNER_RADIUS });
        if (!hit) continue;
        holder.x += (hit.nx * hit.depth) / 2;
        holder.y += (hit.ny * hit.depth) / 2;
        r.x -= (hit.nx * hit.depth) / 2;
        r.y -= (hit.ny * hit.depth) / 2;
      }
    }
    for (const r of list) this.collide(r);
  }

  /** The solid circle round the holder's crown. */
  crownZone(holder: Runner): { x: number; y: number; r: number } {
    return { x: holder.x, y: holder.y - CROWN_LIFT, r: CROWN_ZONE_R };
  }

  /**
   * Lunges that reach a body (or the holder's crown) this step. Each lunge
   * lands on the nearest one in front of it. The closest contacts land first,
   * so of two shoves on the holder in one step the closer one takes the crown,
   * and the other meets the grace.
   */
  private contacts(now: number): void {
    const found: { a: Runner; b: Runner; d: number }[] = [];
    // The gap left between a lunging body and a circle in front of it, or Infinity.
    const gapTo = (a: Runner, c: { x: number; y: number; r: number }): number => {
      const dx = c.x - a.x;
      const dy = c.y - a.y;
      if (dx * a.lungeX + dy * a.lungeY <= 0) return Infinity; // behind it
      return Math.hypot(dx, dy) - RUNNER_RADIUS - c.r;
    };
    const holder = this.crown.holder;
    for (const a of this.runners) {
      if (!this.lunging(a, now)) continue;
      let best: Runner | null = null;
      let bestD = Infinity;
      for (const b of this.runners) {
        if (b === a) continue;
        let d = gapTo(a, { x: b.x, y: b.y, r: RUNNER_RADIUS });
        if (b === holder) d = Math.min(d, gapTo(a, this.crownZone(b)));
        if (d >= SHOVE_REACH || d >= bestD) continue;
        best = b;
        bestD = d;
      }
      if (best) found.push({ a, b: best, d: bestD });
    }
    found.sort((p, q) => p.d - q.d);
    for (const { a, b } of found) if (this.lunging(a, now)) this.land(a, b, now);
  }

  /** `a`'s lunge reaches `b`. */
  private land(a: Runner, b: Runner, now: number): void {
    const crown = this.crown;
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = (b.x - a.x) / d;
    const ny = (b.y - a.y) / d;
    a.lungeUntil = -1;
    a.vx *= 0.2;
    a.vy *= 0.2;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };

    // Two lunges into each other: a clash. Both bounce; nothing else happens.
    if (this.lunging(b, now) && b.lungeX * -nx + b.lungeY * -ny > 0) {
      b.lungeUntil = -1;
      this.knock(a, -nx, -ny, BOUNCE_PX, BOUNCE_MS, now);
      this.knock(b, nx, ny, BOUNCE_PX, BOUNCE_MS, now);
      this.burst('spark', mid.x, mid.y, now);
      this.events.sound('bounce', a);
      return;
    }

    if (crown.holder === b) {
      if (now < crown.graceUntil) {
        // The grace holds: the shover bounces off.
        this.knock(a, -nx, -ny, BOUNCE_PX, BOUNCE_MS, now);
        this.burst('spark', mid.x, mid.y, now);
        this.events.sound('bounce', b);
        return;
      }
      // A steal.
      this.knock(b, nx, ny, ROBBED_KNOCK_PX, ROBBED_KNOCK_MS, now);
      b.dazedUntil = now + ROBBED_DAZE_MS;
      b.hitAt = now;
      this.burst('stars', b.x, b.y - CROWN_LIFT / 2, now);
      this.events.sound('hit', b);
      this.take(a, b, now);
      return;
    }

    this.knock(b, nx, ny, KNOCK_PX, KNOCK_MS, now);
    b.dazedUntil = Math.max(b.dazedUntil, now + DAZE_MS);
    b.hitAt = now;
    this.burst('puff', mid.x, mid.y, now);
    this.events.sound('push', a);
    this.events.shoved(b, a);
  }

  /** Knocks a runner back `px` along (nx, ny), fading out over `ms`. Ends its lunge. */
  private knock(r: Runner, nx: number, ny: number, px: number, ms: number, now: number): void {
    const v0 = (2 * px) / (ms / 1000);
    r.knockX = nx * v0;
    r.knockY = ny * v0;
    r.knockAt = now;
    r.knockMs = ms;
    r.lungeUntil = -1;
    r.vx = 0;
    r.vy = 0;
  }

  /** The nearest runner touching a loose crown takes it. Sleepers and the dazed cannot. */
  private pickUp(now: number): void {
    const crown = this.crown;
    let best: Runner | null = null;
    let bestD = Infinity;
    for (const r of this.runners) {
      if (r.asleep || this.dazed(r, now)) continue;
      const d = Math.hypot(r.x - crown.x, r.y - crown.y);
      if (d < RUNNER_RADIUS + CROWN_RADIUS && d < bestD) {
        best = r;
        bestD = d;
      }
    }
    if (best) this.take(best, null, now);
  }

  private take(runner: Runner, from: Runner | null, now: number): void {
    const crown = this.crown;
    crown.from = from ? { x: from.x, y: from.y - CROWN_LIFT, at: now } : { x: crown.x, y: crown.y, at: now };
    crown.graceMs = this.graceFor(runner);
    crown.boost = this.leader() === runner ? 1 : this.trailBoost(runner);
    crown.holder = runner;
    crown.since = now;
    crown.graceUntil = now + crown.graceMs;
    if (from) runner.steals += 1;
    this.events.sound('pickup', runner);
    this.events.took(runner, from);
  }

  /** The crown falls off a runner, `px` away (towards the middle if it can). */
  private drop(runner: Runner, px: number, now: number): void {
    const crown = this.crown;
    const spot = this.freeSpot(runner, px);
    crown.from = { x: runner.x, y: runner.y - CROWN_LIFT, at: now };
    crown.holder = null;
    crown.x = spot.x;
    crown.y = spot.y;
    this.events.sound('fall', runner);
  }

  /** A spot about `px` from `p` where the crown lies clear of walls, towards the middle first. */
  freeSpot(p: Vec2, px: number): Vec2 {
    const toward = Math.atan2(CENTRE.y - p.y, CENTRE.x - p.x);
    for (let extra = 0; extra <= 200; extra += 40) {
      const d = px + extra;
      for (let k = 0; k < 16; k++) {
        const a = toward + (k % 2 === 1 ? 1 : -1) * Math.ceil(k / 2) * (TAU / 16);
        const spot = { x: p.x + Math.cos(a) * d, y: p.y + Math.sin(a) * d };
        if (this.open(spot, CROWN_RADIUS + 6)) return spot;
        if (d === 0) break;
      }
    }
    return { x: CENTRE.x, y: CENTRE.y };
  }

  /** A circle of radius `r` at `p` is on the floor and clear of every obstacle. */
  open(p: Vec2, r: number): boolean {
    if (p.x < FLOOR.x + r || p.x > FLOOR.x + FLOOR.w - r || p.y < FLOOR.y + r || p.y > FLOOR.y + FLOOR.h - r) return false;
    const c = { x: p.x, y: p.y, r };
    return this.court.obstacles.every((o) => !(o.shape === 'circle' ? circleCircleHit(c, o) : circleRectHit(c, o)));
  }

  private burst(kind: BurstKind, x: number, y: number, now: number): void {
    this.bursts.push({ kind, x, y, at: now });
  }
}
