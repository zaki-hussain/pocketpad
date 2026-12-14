// Kart Dash's race (PLAN 6.5), worked out on a flat plane: karts, the track,
// bumps, boosts, gates, laps and the finishing order. No platform calls and no
// drawing here. The host feeds each kart's controls and the race clock, and
// hears back through `RaceEvents`; the drawing reads the same state. A later 3D
// view would draw this same race.
//
// Units: world units (a kart is about 60 long), seconds for `dt`, and the race
// clock in milliseconds.

import { approach, circleCircleHit, clamp, wrapAngle } from '../../sdk/helpers.ts';
import { GRID_DEPTH, deltaS, gridSpot, nearest, nearestNear, pointAt } from './tracks.ts';
import type { Gate, ParkingSpot, Track } from './tracks.ts';

// ---------------------------------------------------------------------------
// Tuning. World units, seconds and milliseconds.
// ---------------------------------------------------------------------------

/** Top speed on the road, units a second. */
export const MAX_SPEED = 470;
/** Speeding up while Go is held, units a second per second. */
export const ACCEL = 520;
/** Slowing down with nothing held. */
export const COAST = 220;
/** Slowing down on Brake. */
export const BRAKE = 1000;
/** Brake held at a standstill backs up, at most this fast. */
export const REVERSE_SPEED = 150;
/** Radians a second at full steer and speed. */
export const TURN_RATE = 2.6;
/** Turning still works this much at a standstill, so a kart stuck against a wall can point away. */
export const PIVOT = 0.35;
/** Steering is gentler round the middle: the stick or tilt is raised to this power. */
export const STEER_CURVE = 1.35;
/** How fast sideways sliding dies away (per second): higher grips harder, lower drifts. */
export const GRIP = 16;
export const GRIP_OFF_ROAD = 6;
/** Off the road the top speed drops to this share, */
export const OFF_ROAD_SPEED = 0.45;
/** and speed above it bleeds away this fast. */
export const OFF_ROAD_DRAG = 900;
/** Boosting raises the top speed by this much and speeds up harder. */
export const BOOST_SPEED = 1.5;
export const BOOST_ACCEL = 1700;
/** A boost pad lasts this long; a boost from the button, this. */
export const PAD_BOOST_MS = 900;
export const ITEM_BOOST_MS = 1600;
/** Boosts a kart can carry from the boxes. */
export const MAX_BOOSTS = 2;
/** A boost box comes back this long after it was taken. */
export const BOX_RESPAWN_MS = 4000;
export const KART_RADIUS = 24;
export const BOX_RADIUS = 20;
/** Bumps: how bouncy karts are against each other, plus a little extra shove. */
export const BUMP_BOUNCE = 0.75;
export const BUMP_SHOVE = 110;
/** Against tyres and the fence. */
export const WALL_BOUNCE = 0.45;
/** Driving the wrong way, or past a gate it missed, this long shows a warning. */
export const WRONG_WAY_MS = 1200;
/** How far past its next gate, round the lap, a kart has to be before the gate counts as missed. */
export const MISS_MARGIN = 90;
/** Parking after the finish: easing per unit of distance left, braking, cruising speed, turning, and how far ahead it looks. */
const PARK_EASE = 1.8;
const PARK_BRAKE = 300;
const PARK_CRUISE = 260;
const PARK_TURN = 4;
const PARK_LOOK = 140;

/** What a driver is doing: steer -1 (left) to 1 (right), and the Go and Brake buttons. */
export interface Controls {
  steer: number;
  go: boolean;
  brake: boolean;
}

export interface Kart {
  readonly id: string;
  x: number;
  y: number;
  /** Where the nose points. Radians, 0 is +x, clockwise on screen. */
  heading: number;
  vx: number;
  vy: number;
  controls: Controls;
  onRoad: boolean;
  /** Race time until which the kart is boosting. */
  boostUntil: number;
  /** Boosts carried, from the boxes. */
  boosts: number;
  /** Over a boost pad right now. */
  onPad: boolean;
  /** Gates passed since the grid, the start line included. */
  gates: number;
  /** The most gates it has ever had passed: a lap counts only the first time it is reached. */
  topGates: number;
  /** It went on past its next gate without passing through it (a shortcut): it has to go back. Stays set until it does. */
  missed: boolean;
  /** How far round the lap the kart is (the nearest point of the centre line, followed from step to step). */
  s: number;
  /** Signed distance across the road: positive to the right. */
  side: number;
  lapStartAt: number;
  bestLapMs: number;
  finished: boolean;
  finishAt: number;
  /** Finishing place, from 1; 0 until finished. */
  place: number;
  /** How long it has been going the wrong way, or past a gate it missed. */
  wrongMs: number;
  /** Bumps it started, and boosts it used: for the awards. */
  bumps: number;
  boostsUsed: number;
  /** A wobble after a hit, for drawing: radians, dying away. */
  wobble: number;
  /** Distance driven, for wheels that roll. */
  rolled: number;
}

export interface Box {
  x: number;
  y: number;
  /** Race time it comes back; 0 while it is there. */
  backAt: number;
}

export interface RaceEvents {
  /** A kart finished lap `lap` (1-based) in `ms`. Not called for the last lap: `finish` is. */
  lap?(kart: Kart, lap: number, ms: number): void;
  /** A kart crossed the line on its last lap. Karts finishing in the same step share a place. */
  finish?(kart: Kart, place: number): void;
  /** A kart started boosting, from a pad or from the button. */
  boost?(kart: Kart, from: 'pad' | 'item'): void;
  /** A kart took a boost box. */
  pickup?(kart: Kart): void;
  /** Two karts bumped; `force` is their closing speed. `by` is the one that drove in harder. */
  bump?(a: Kart, b: Kart, force: number, by: Kart): void;
  /** A kart hit a tyre stack or the fence. */
  crash?(kart: Kart, force: number): void;
}

/** Closing speeds under these make no sound and count for nothing. */
const BUMP_MIN = 70;
const CRASH_MIN = 120;
/** How far either side of its last place a kart's progress is looked for. */
const FOLLOW_SPAN = 260;

export class Race {
  readonly track: Track;
  readonly laps: number;
  readonly karts = new Map<string, Kart>();
  readonly boxes: Box[];
  /** Ids in finishing order. */
  readonly finishers: string[] = [];
  private readonly events: RaceEvents;
  /** The step number, so karts finishing together share a place. */
  private stepCount = 0;
  private lastFinishStep = -1;
  private lastFinishPlace = 0;

  constructor(track: Track, laps: number, events: RaceEvents = {}) {
    this.track = track;
    this.laps = Math.max(1, Math.round(laps));
    this.events = events;
    this.boxes = track.boxes.map((b) => ({ x: b.x, y: b.y, backAt: 0 }));
  }

  /** Gates passed when a kart has finished. */
  get finishGates(): number {
    return this.laps * this.track.gates.length + 1;
  }

  /**
   * Puts a kart in the race. With no gates passed it goes on the starting grid,
   * in `slot` (0 is pole). Picking up after a refresh, it starts behind the last
   * gate it passed; one that had finished is parked just past the line.
   */
  addKart(id: string, slot: number, gates = 0): Kart {
    const G = this.track.gates.length;
    const finished = gates >= this.finishGates;
    // A grid just past the last gate passed (the start line, for a finished kart), clear of the next one.
    const at = gates <= 0 ? gridSpot(this.track, 0, slot) : gridSpot(this.track, this.track.gates[finished ? 0 : (gates - 1) % G]!.s + GRID_DEPTH, slot);
    const kart: Kart = {
      id,
      x: at.x,
      y: at.y,
      heading: at.heading,
      vx: 0,
      vy: 0,
      controls: { steer: 0, go: false, brake: false },
      onRoad: true,
      boostUntil: 0,
      boosts: 0,
      onPad: false,
      gates: Math.max(0, Math.min(gates, this.finishGates)),
      topGates: Math.max(0, Math.min(gates, this.finishGates)),
      missed: false,
      s: 0,
      side: 0,
      lapStartAt: gates > 0 ? -1 : 0,
      bestLapMs: 0,
      finished,
      finishAt: 0,
      place: 0,
      wrongMs: 0,
      bumps: 0,
      boostsUsed: 0,
      wobble: 0,
      rolled: 0,
    };
    const near = nearest(this.track, kart.x, kart.y);
    kart.s = near.s;
    kart.side = near.side;
    this.karts.set(id, kart);
    return kart;
  }

  /** Marks a kart as having finished earlier (after a refresh), in this place. */
  restoreFinish(kart: Kart, place: number): void {
    kart.finished = true;
    kart.place = place;
    kart.gates = this.finishGates;
    kart.topGates = this.finishGates;
    if (!this.finishers.includes(kart.id)) this.finishers.push(kart.id);
    this.lastFinishPlace = Math.max(this.lastFinishPlace, place);
    // Straight into its bay.
    const bay = this.parkingFor(kart);
    kart.x = bay.x;
    kart.y = bay.y;
    kart.heading = bay.heading;
    kart.vx = 0;
    kart.vy = 0;
  }

  /** The bay a finished kart parks in: by finishing order. */
  parkingFor(kart: Kart): ParkingSpot {
    const spots = this.track.parking;
    const index = Math.max(0, this.finishers.indexOf(kart.id));
    return spots[index % spots.length]!;
  }

  removeKart(id: string): void {
    this.karts.delete(id);
  }

  /** The lap a kart is on, from 1 to `laps`; `laps` once finished. */
  lapOf(kart: Kart): number {
    if (kart.gates <= 1) return 1;
    return Math.min(this.laps, Math.floor((kart.gates - 1) / this.track.gates.length) + 1);
  }

  /** Laps fully driven. */
  lapsDone(kart: Kart): number {
    return kart.gates <= 0 ? 0 : Math.min(this.laps, Math.floor((kart.gates - 1) / this.track.gates.length));
  }

  /** The next gate the kart must pass. */
  nextGate(kart: Kart): Gate {
    const G = this.track.gates.length;
    return this.track.gates[kart.gates % G]!;
  }

  /**
   * How far through the race a kart is, in gates: whole gates passed plus the
   * share of the way to the next one. Higher is further ahead.
   */
  progress(kart: Kart): number {
    if (kart.finished) return this.finishGates + 1000 - kart.place;
    const G = this.track.gates.length;
    const spacing = this.track.length / G;
    const next = this.nextGate(kart);
    // How far short of the next gate the kart is, along the road: 0..spacing.
    const short = clamp(deltaS(this.track, kart.s, next.s), 0, spacing);
    return kart.gates + (1 - short / spacing) - 1;
  }

  /** Karts best first: finishers by place, then the rest by progress. */
  standings(): Kart[] {
    return [...this.karts.values()].sort((a, b) => this.progress(b) - this.progress(a) || a.id.localeCompare(b.id));
  }

  /** Current places, 1-based, with karts level on progress sharing one. */
  places(): Map<string, number> {
    const out = new Map<string, number>();
    let last = Number.NaN;
    let place = 0;
    this.standings().forEach((kart, i) => {
      const p = this.progress(kart);
      if (p !== last) place = i + 1;
      last = p;
      out.set(kart.id, place);
    });
    return out;
  }

  boosting(kart: Kart, now: number): boolean {
    return now < kart.boostUntil;
  }

  /** Signed speed along the nose: negative when backing up. */
  forwardSpeed(kart: Kart): number {
    return kart.vx * Math.cos(kart.heading) + kart.vy * Math.sin(kart.heading);
  }

  /** Uses a carried boost. False when there is none. */
  useBoost(kart: Kart, now: number): boolean {
    if (kart.boosts <= 0 || kart.finished) return false;
    kart.boosts -= 1;
    kart.boostsUsed += 1;
    this.startBoost(kart, now, ITEM_BOOST_MS, 'item');
    return true;
  }

  private startBoost(kart: Kart, now: number, ms: number, from: 'pad' | 'item'): void {
    kart.boostUntil = Math.max(kart.boostUntil, now) + (now < kart.boostUntil ? ms * 0.5 : ms);
    // A kick straight away, so it is felt at once.
    const f = this.forwardSpeed(kart);
    const kick = Math.max(f, MAX_SPEED * 1.05) - f;
    kart.vx += Math.cos(kart.heading) * kick;
    kart.vy += Math.sin(kart.heading) * kick;
    this.events.boost?.(kart, from);
  }

  // -------------------------------------------------------------------------
  // One step
  // -------------------------------------------------------------------------

  /** Moves the race on by `dt` seconds; `now` is the race clock in ms after the step. */
  step(dt: number, now: number): void {
    this.stepCount += 1;
    const before = new Map<string, { x: number; y: number }>();
    for (const kart of this.karts.values()) {
      before.set(kart.id, { x: kart.x, y: kart.y });
      this.drive(kart, dt, now);
    }
    this.collide();
    for (const kart of this.karts.values()) {
      const was = before.get(kart.id)!;
      kart.rolled += Math.hypot(kart.x - was.x, kart.y - was.y);
      this.follow(kart);
      this.pads(kart, now);
      this.pickBoxes(kart, now);
      this.crossGates(kart, was.x, was.y, now);
      this.watchDirection(kart, dt);
      kart.wobble *= Math.exp(-6 * dt);
    }
    for (const box of this.boxes) if (box.backAt > 0 && now >= box.backAt) box.backAt = 0;
  }

  /** Engine, brakes, steering and grip for one kart, then it moves. */
  private drive(kart: Kart, dt: number, now: number): void {
    if (kart.finished) {
      this.park(kart, dt);
      return;
    }
    const near = nearest(this.track, kart.x, kart.y);
    kart.onRoad = near.d <= this.track.halfWidth;
    const boosting = now < kart.boostUntil;
    const c = kart.controls;

    // Steering: gentler round the middle; less at a standstill; the other way when backing up.
    const pace = kart.vx * Math.cos(kart.heading) + kart.vy * Math.sin(kart.heading);
    const steer = Math.sign(c.steer) * Math.pow(Math.min(1, Math.abs(c.steer)), STEER_CURVE);
    const turnShare = Math.abs(pace) < 20 ? PIVOT : Math.min(1, PIVOT + Math.abs(pace) / 260);
    const direction = pace < -20 ? -1 : 1;
    kart.heading = wrapAngle(kart.heading + steer * TURN_RATE * turnShare * direction * dt);

    // The velocity split along the nose (after turning) and across it: a quick turn slides a little.
    const nx = Math.cos(kart.heading);
    const ny = Math.sin(kart.heading);
    let forward = kart.vx * nx + kart.vy * ny;
    let sideways = -kart.vx * ny + kart.vy * nx;

    // Engine and brakes, along the nose.
    const top = MAX_SPEED * (boosting ? BOOST_SPEED : 1) * (kart.onRoad ? 1 : OFF_ROAD_SPEED);
    if (c.brake) {
      forward = forward > 5 ? approach(forward, 0, BRAKE * dt) : approach(forward, -REVERSE_SPEED, ACCEL * 0.6 * dt);
    } else if (c.go || boosting) {
      if (forward < top) forward = approach(forward, top, (boosting ? BOOST_ACCEL : ACCEL) * dt);
    } else {
      forward = approach(forward, 0, COAST * dt);
    }
    if (forward > top) forward = approach(forward, top, (kart.onRoad ? COAST * 2 : OFF_ROAD_DRAG) * dt);
    if (forward < -REVERSE_SPEED) forward = approach(forward, -REVERSE_SPEED, COAST * 2 * dt);

    // Grip: sliding sideways dies away.
    sideways *= Math.exp(-(kart.onRoad ? GRIP : GRIP_OFF_ROAD) * dt);
    kart.vx = nx * forward - ny * sideways;
    kart.vy = ny * forward + nx * sideways;

    kart.x += kart.vx * dt;
    kart.y += kart.vy * dt;
    this.keepIn(kart);
  }

  /**
   * A finished kart drives itself on round the road and into its bay past the
   * line, slowing as it gets there. It is out of the race: nothing hits it and
   * it hits nothing.
   */
  private park(kart: Kart, dt: number): void {
    const bay = this.parkingFor(kart);
    const track = this.track;
    kart.onRoad = nearest(track, kart.x, kart.y).d <= track.halfWidth;
    const turnTo = (target: number): void => {
      const by = wrapAngle(target - kart.heading);
      kart.heading = wrapAngle(kart.heading + Math.max(-PARK_TURN * dt, Math.min(PARK_TURN * dt, by)));
    };
    const dx = bay.x - kart.x;
    const dy = bay.y - kart.y;
    const d = Math.hypot(dx, dy);
    if (d < 1) {
      kart.x = bay.x;
      kart.y = bay.y;
      kart.vx = 0;
      kart.vy = 0;
      turnTo(bay.heading);
      return;
    }
    // Along the road, on the bay's side, until the bay is close; then into it.
    const ahead = deltaS(track, kart.s, bay.s);
    let aim = { x: bay.x, y: bay.y };
    if (ahead > PARK_LOOK) {
      const at = pointAt(track, kart.s + PARK_LOOK);
      const across = bay.side * track.halfWidth * 0.5;
      aim = { x: at.x - at.ty * across, y: at.y + at.tx * across };
    }
    // Never faster than it came in, easing off near the bay.
    const left = Math.max(d, ahead);
    const cap = 30 + left * PARK_EASE;
    const speed = Math.min(cap, Math.max(Math.hypot(kart.vx, kart.vy) - PARK_BRAKE * dt, PARK_CRUISE));
    if (d > 30) {
      turnTo(Math.atan2(aim.y - kart.y, aim.x - kart.x));
      kart.vx = Math.cos(kart.heading) * speed;
      kart.vy = Math.sin(kart.heading) * speed;
    } else {
      turnTo(bay.heading);
      kart.vx = (dx / d) * speed;
      kart.vy = (dy / d) * speed;
    }
    if (Math.hypot(kart.vx, kart.vy) * dt >= d) {
      kart.x = bay.x;
      kart.y = bay.y;
    } else {
      kart.x += kart.vx * dt;
      kart.y += kart.vy * dt;
    }
  }

  /** Tyre stacks and the fence: push out and bounce off. */
  private keepIn(kart: Kart): void {
    for (const tyre of this.track.tyres) {
      const hit = circleCircleHit({ x: kart.x, y: kart.y, r: KART_RADIUS }, tyre);
      if (!hit) continue;
      kart.x += hit.nx * hit.depth;
      kart.y += hit.ny * hit.depth;
      this.bounceOff(kart, hit.nx, hit.ny);
    }
    const b = this.track.bounds;
    const r = KART_RADIUS;
    if (kart.x < b.x + r) {
      kart.x = b.x + r;
      this.bounceOff(kart, 1, 0);
    } else if (kart.x > b.x + b.w - r) {
      kart.x = b.x + b.w - r;
      this.bounceOff(kart, -1, 0);
    }
    if (kart.y < b.y + r) {
      kart.y = b.y + r;
      this.bounceOff(kart, 0, 1);
    } else if (kart.y > b.y + b.h - r) {
      kart.y = b.y + b.h - r;
      this.bounceOff(kart, 0, -1);
    }
  }

  private bounceOff(kart: Kart, nx: number, ny: number): void {
    const into = kart.vx * nx + kart.vy * ny;
    if (into >= 0) return;
    kart.vx -= (1 + WALL_BOUNCE) * into * nx;
    kart.vy -= (1 + WALL_BOUNCE) * into * ny;
    // Scrubs some speed along the wall too.
    kart.vx *= 0.85;
    kart.vy *= 0.85;
    if (-into > CRASH_MIN) {
      // A glancing blow turns the kart the way it was sliding along the wall.
      const along = kart.vx * -ny + kart.vy * nx;
      kart.wobble = Math.min(0.5, -into / 900) * (along < 0 ? -1 : 1);
      this.events.crash?.(kart, -into);
    }
  }

  /** Karts bump each other. Finished karts are out of the way: they pass through. */
  private collide(): void {
    const list = [...this.karts.values()].filter((k) => !k.finished);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const b = list[j]!;
        const hit = circleCircleHit({ x: a.x, y: a.y, r: KART_RADIUS }, { x: b.x, y: b.y, r: KART_RADIUS });
        if (!hit) continue;
        a.x += hit.nx * hit.depth * 0.5;
        a.y += hit.ny * hit.depth * 0.5;
        b.x -= hit.nx * hit.depth * 0.5;
        b.y -= hit.ny * hit.depth * 0.5;
        // Closing speed along the line between them (the normal points from b to a).
        const closing = (b.vx - a.vx) * hit.nx + (b.vy - a.vy) * hit.ny;
        if (closing <= 0) continue;
        // Whoever was driving into the other harder started it.
        const aInto = -(a.vx * hit.nx + a.vy * hit.ny);
        const bInto = b.vx * hit.nx + b.vy * hit.ny;
        const push = (closing * (1 + BUMP_BOUNCE)) / 2 + (closing > BUMP_MIN ? BUMP_SHOVE * 0.5 : 0);
        a.vx += hit.nx * push;
        a.vy += hit.ny * push;
        b.vx -= hit.nx * push;
        b.vy -= hit.ny * push;
        if (closing > BUMP_MIN) {
          const by = aInto >= bInto ? a : b;
          by.bumps += 1;
          const k = Math.min(0.4, closing / 1200);
          a.wobble = k;
          b.wobble = -k;
          this.events.bump?.(a, b, closing, by);
        }
      }
    }
    for (const kart of list) this.keepIn(kart);
  }

  /** Keeps track of how far round the lap each kart is. */
  private follow(kart: Kart): void {
    const near = nearestNear(this.track, kart.x, kart.y, kart.s, FOLLOW_SPAN);
    kart.s = near.s;
    kart.side = near.side;
  }

  private pads(kart: Kart, now: number): void {
    let on = false;
    for (const pad of this.track.pads) {
      const dx = kart.x - pad.x;
      const dy = kart.y - pad.y;
      const c = Math.cos(pad.angle);
      const s = Math.sin(pad.angle);
      const along = dx * c + dy * s;
      const across = -dx * s + dy * c;
      if (Math.abs(along) <= PAD_REACH.l && Math.abs(across) <= PAD_REACH.w) on = true;
    }
    if (on && !kart.onPad && !kart.finished) this.startBoost(kart, now, PAD_BOOST_MS, 'pad');
    kart.onPad = on;
  }

  private pickBoxes(kart: Kart, now: number): void {
    if (kart.finished || kart.boosts >= MAX_BOOSTS) return;
    for (const box of this.boxes) {
      if (box.backAt > 0) continue;
      const r = KART_RADIUS + BOX_RADIUS;
      if ((kart.x - box.x) ** 2 + (kart.y - box.y) ** 2 > r * r) continue;
      box.backAt = now + BOX_RESPAWN_MS;
      kart.boosts += 1;
      this.events.pickup?.(kart);
      if (kart.boosts >= MAX_BOOSTS) return;
    }
  }

  /**
   * Gates count only in order: the next one, crossed going forwards, moves the
   * kart on; the last one passed, crossed going backwards, takes it back. A
   * shortcut that misses a gate does not count until the kart goes back for it.
   */
  private crossGates(kart: Kart, fromX: number, fromY: number, now: number): void {
    if (kart.finished) return;
    const G = this.track.gates.length;
    const next = this.track.gates[kart.gates % G]!;
    if (crosses(fromX, fromY, kart.x, kart.y, next)) {
      const forwards = (kart.x - fromX) * next.tx + (kart.y - fromY) * next.ty > 0;
      if (forwards) {
        kart.gates += 1;
        // A lap (or the start) counts only the first time: not after backing over the line and driving over it again.
        if (kart.gates > kart.topGates) {
          kart.topGates = kart.gates;
          if (kart.gates % G === 1) this.passLine(kart, now);
        }
        return;
      }
    }
    if (kart.gates > 0) {
      const last = this.track.gates[(kart.gates - 1) % G]!;
      if (crosses(fromX, fromY, kart.x, kart.y, last) && (kart.x - fromX) * last.tx + (kart.y - fromY) * last.ty < 0) kart.gates -= 1;
    }
  }

  private passLine(kart: Kart, now: number): void {
    const done = this.lapsDone(kart);
    if (done === 0) {
      kart.lapStartAt = now;
      return;
    }
    const ms = now - kart.lapStartAt;
    // After a refresh the lap's start is not known (-1): that lap is not timed.
    if (kart.lapStartAt >= 0) kart.bestLapMs = kart.bestLapMs > 0 ? Math.min(kart.bestLapMs, ms) : ms;
    kart.lapStartAt = now;
    if (kart.gates >= this.finishGates) {
      kart.finished = true;
      kart.finishAt = now;
      // Karts over the line in the same step share the place.
      kart.place = this.lastFinishStep === this.stepCount ? this.lastFinishPlace : this.finishers.length + 1;
      this.lastFinishStep = this.stepCount;
      this.lastFinishPlace = kart.place;
      this.finishers.push(kart.id);
      kart.boostUntil = 0;
      this.events.finish?.(kart, kart.place);
      return;
    }
    this.events.lap?.(kart, done, ms);
  }

  /**
   * A missed gate: once a kart is clearly past its next gate without having
   * gone through it, it is marked until it goes back behind that gate (or
   * through it). Otherwise, going the wrong way for a moment.
   */
  private watchDirection(kart: Kart, dt: number): void {
    if (kart.finished) {
      kart.wrongMs = 0;
      kart.missed = false;
      return;
    }
    const spacing = this.track.length / this.track.gates.length;
    // How far past its next gate the kart is, round the lap: negative while it is still short of it.
    const past = deltaS(this.track, this.nextGate(kart).s, kart.s);
    // Set once it is clearly past (up to half a lap: the furthest round the loop can tell);
    // cleared only when it is back behind the gate, close to it. In between, it stays as it was.
    if (kart.gates > 0 && past > MISS_MARGIN) kart.missed = true;
    else if (past < 0 && past > -spacing * 1.5) kart.missed = false;
    const at = pointAt(this.track, kart.s);
    const along = kart.vx * at.tx + kart.vy * at.ty;
    // Heading back to a missed gate is the right way.
    const backwards = along < -60 && !kart.missed;
    kart.wrongMs = backwards ? kart.wrongMs + dt * 1000 : Math.max(0, kart.wrongMs - dt * 3000);
  }

  /** True once it has been going the wrong way for a moment. */
  wrongWay(kart: Kart): boolean {
    return kart.wrongMs >= WRONG_WAY_MS;
  }
}

/** How close a kart's centre must come to a pad's middle to set it off: half its length and width, plus a little. */
const PAD_REACH = { l: 64, w: 46 };

/** Whether the move from (x0, y0) to (x1, y1) crosses a gate. */
function crosses(x0: number, y0: number, x1: number, y1: number, gate: Gate): boolean {
  const side = (px: number, py: number): number => (gate.bx - gate.ax) * (py - gate.ay) - (gate.by - gate.ay) * (px - gate.ax);
  const s0 = side(x0, y0);
  const s1 = side(x1, y1);
  if ((s0 > 0 && s1 > 0) || (s0 < 0 && s1 < 0) || (s0 === 0 && s1 === 0)) return false;
  const t0 = (x1 - x0) * (gate.ay - y0) - (y1 - y0) * (gate.ax - x0);
  const t1 = (x1 - x0) * (gate.by - y0) - (y1 - y0) * (gate.bx - x0);
  return !((t0 > 0 && t1 > 0) || (t0 < 0 && t1 < 0));
}
