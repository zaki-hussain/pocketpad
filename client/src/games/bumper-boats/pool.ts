// Bumper Boats' pool: the boats, the whirlpool's pull and current, the tyres
// round the rim, and the eye that swallows boats. No platform calls here: the
// host feeds it sticks, boosts and the game clock, and hears what happened
// through `PoolEvents`. That keeps the rules testable on their own.

import { TAU, approachAngle, clamp } from '../../sdk/helpers.ts';

// ---------------------------------------------------------------------------
// Tuning. Stage pixels, seconds and milliseconds.
// ---------------------------------------------------------------------------

export const BOAT_RADIUS = 34;
/** Acceleration at full stick, px/s². Top speed is ENGINE / DRAG relative to the water. */
export const ENGINE = 1100;
/** Water drag, per second, on the speed relative to the water. */
export const DRAG = 3;
/** A boost lifts the speed along its direction to this. */
export const BOOST_SPEED = 640;
/** Nothing moves faster than this, after a bump either, so piled-up boats can never pump each other up. */
export const SPEED_CAP = BOOST_SPEED;
/** A boosting boat is heavy for a moment: its ram hits hard and it barely recoils. */
export const HEAVY_MS = 400;
export const HEAVY_MASS = 3;
export const BOOST_COOLDOWN_MS = 2500;
/** A boosting boat's ram throws the other boat off a little faster than it came in. */
export const BOAT_BOUNCE = 1.15;
/** Two motors meeting fast bounce apart, losing a little, so a pile can never pump itself up. */
export const RAM_BOUNCE = 0.8;
/** Slow contacts barely bounce: the boats just stop against each other. */
export const SOFT_BOUNCE = 0.15;
/** Contacts closing faster than this, px/s, are real bumps; slower ones are a shove. */
export const RAM_SPEED = 200;
/** Contacts slower than this make no bump at all, so a pile settles quietly. */
export const REST_SPEED = 60;
/**
 * A boosting boat that rams another at RAM_SPEED or more knocks its motor out
 * for a beat: its stick and Boost do nothing. A plain ram never does.
 */
export const KNOCK_MS = 500;
/** After a knock, a boat can't be knocked again for this long, so nobody is held helpless. */
export const KNOCK_GUARD_MS = 600;
/** A knocked boat skids: the water drags it this much less. */
export const SKID = 0.5;
/** How much speed the tyres give back. */
export const TYRE_BOUNCE = 0.85;
/**
 * The tyres hand a ram back inwards: a knocked boat that hits them sinks into
 * them for TYRE_HOLD_MS, then they fling it straight back towards the middle
 * in a hop, over whoever rammed it, its motor out for another KNOCK_MS. The
 * throw is TYRE_KICK × its distance to the foam ring, px/s: a boat rammed at the
 * tyres ends up at the foam ring and has to boost out.
 */
export const TYRE_HOLD_MS = 150;
export const TYRE_KICK = 2.3;
/** The hop lasts this long, longer (up to twice) while it would land on a boat. Airborne, it touches nobody. */
export const HOP_MS = 360;
/** Boats overlapping this deep can only have landed on each other; they slide apart this far a pass. */
const LANDED_OVERLAP = BOAT_RADIUS;
const SLIDE_APART = 6;
/** Where the pull equals a full engine, at the start of a round. */
export const FOAM_START = 105;
/** The foam ring grows to this fraction of the pool's radius: right out to the tyres, so in the end nowhere is safe. */
export const FOAM_END = 1;
/** The eye's radius at the start, and how much it widens for each pixel the foam ring grows. */
export const EYE_START = 52;
export const EYE_GROWTH = 0.25;
/** The water's speed round the pool at the foam ring, px/s; it falls off as 1 / distance. */
export const CURRENT = 150;
export const CURRENT_MAX = 220;
/** At GO the drain opens: the pull and current build over this long. */
export const SPIN_UP_MS = 2000;
/** When the round ends the drain closes over this long. */
export const SPIN_DOWN_MS = 1000;
export const GROW_FROM_S = 30;
export const GROW_TO_S = 75;
/** A boat that goes in within this long of being rammed was dunked by the rammer. */
export const DUNK_MS = 2000;
/** Driving into another boat at this speed through the water, px/s, motor or Boost on, counts as ramming it. */
export const CREDIT_SPEED = 60;
/** A bump this hard is a hit: a bigger sound and a buzz. */
export const HARD_HIT = 250;
/** A close call: this long inside the foam ring, then this far clear of it. */
export const CLOSE_CALL_MS = 300;
export const CLEAR = 20;
/**
 * A boat that has dropped anchor drags this many times harder, and the water
 * leaves it alone until the foam ring reaches it: a sleeper is safe from drifting,
 * but can't outlast the others by sleeping.
 */
export const ANCHOR_DRAG = 4;
/** Radians a second the motor swings round to the stick. */
export const TURN_RATE = 9;
/** How far out the boats start, as a fraction of the pool's radius. */
export const SPAWN_FRACTION = 0.72;
/** Pool radius for 2 players and for 9 or more; it grows evenly in between. */
export const POOL_MIN = 320;
export const POOL_MAX = 400;
/** How long a boat takes to spin down the drain, for drawing. */
export const SINK_MS = 900;
/** The tyres' middle sits this far outside the water's edge. */
export const TYRE_OFFSET = 14;
const TYRE_SPACING = 58;
const RELAX_PASSES = 3;

/** The pool's water radius for this many players. */
export function poolRadius(players: number): number {
  return Math.round(clamp(POOL_MIN + ((players - 2) / 7) * (POOL_MAX - POOL_MIN), POOL_MIN, POOL_MAX));
}

/** The foam ring's radius this many seconds into a round. */
export function foamAt(seconds: number, radius: number): number {
  const k = clamp((seconds - GROW_FROM_S) / (GROW_TO_S - GROW_FROM_S), 0, 1);
  const eased = k * k * (3 - 2 * k);
  return FOAM_START + (radius * FOAM_END - FOAM_START) * eased;
}

export interface Boat {
  readonly id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Where the motor pushes, radians, 0 is right, clockwise on screen. */
  heading: number;
  /** The ring's own turn, for drawing: bumps set it spinning. */
  spin: number;
  spinRate: number;
  stickX: number;
  stickY: number;
  /** Its phone has gone: the water leaves it alone and it drags hard. */
  anchored: boolean;
  out: boolean;
  outAt: number;
  /** Where it went in, for the spin down the drain. */
  sinkX: number;
  sinkY: number;
  heavyUntil: number;
  boostAt: number;
  boostReadyAt: number;
  /** Its motor is knocked out until then. */
  knockedUntil: number;
  /** Boost was pressed while knocked out: it fires as soon as the motor is back. */
  boostQueued: boolean;
  /** The tyres have caught it for this knock already. */
  sprung: boolean;
  /** When the tyres caught it, to throw it back in; -1e9 when they haven't. */
  heldAt: number;
  /** Flung by the tyres: in the air since then, over the other boats; -1e9 when not. */
  hopAt: number;
  /** The water's own speed where it floats, px/s. */
  flowX: number;
  flowY: number;
  /** Who rammed it last, and when. */
  hitBy: string | null;
  hitAt: number;
  /** The last real bump, for the wobble. */
  bumpAt: number;
  /** When it went inside the foam ring; -1 while clear of it. */
  foamSince: number;
}

export interface Sinking {
  boat: Boat;
  /** The rival who last rammed it, within DUNK_MS, unless they went in on the same step; null if it went in by itself. */
  by: Boat | null;
}

export interface PoolEvents {
  /** Every boat that reached the eye in one step, together. */
  sunk(list: readonly Sinking[]): void;
  /** Two boats bumped at this closing speed. `rammer` drove into the other, if either did. */
  bump(a: Boat, b: Boat, speed: number, rammer: Boat | null): void;
  /** A hard ram knocked this boat's motor out. */
  knock(boat: Boat, by: Boat): void;
  /** A Boost pressed while knocked out fired now, as the motor came back. */
  boost(boat: Boat): void;
  /** A boat hit the tyres at this speed. */
  tyre(boat: Boat, speed: number): void;
  /** A boat went inside the foam ring, or got clear of it. */
  foam(boat: Boat, inside: boolean): void;
  /** A boat got back out of the foam ring. */
  closeCall(boat: Boat): void;
}

export interface Ripple {
  x: number;
  y: number;
  at: number;
  size: number;
}

export class Pool {
  readonly boats: Boat[] = [];
  readonly ripples: Ripple[] = [];
  /** Tyre count round the rim, and when each was last hit. */
  readonly tyreCount: number;
  readonly tyreHits: number[];
  /** Rings of the swirl drawn on the water: each one's radius and how far it has turned. */
  readonly swirl: { r: number; turned: number }[] = [];
  /** How far the eye's own spiral has turned. */
  eyeTurn = 0;
  foam = FOAM_START;
  /** 0 to 1: how hard the drain pulls just now. */
  strength = 0;
  /** The drain swallows boats; false once the round is over. */
  open = true;
  readonly cx: number;
  readonly cy: number;
  /** The water's radius, inside the tyres. */
  readonly radius: number;
  private readonly events: PoolEvents;
  private startedAt = 0;
  private now = 0;

  constructor(cx: number, cy: number, radius: number, events: PoolEvents) {
    this.cx = cx;
    this.cy = cy;
    this.radius = radius;
    this.events = events;
    this.tyreCount = Math.max(12, Math.round((TAU * (radius + TYRE_OFFSET)) / TYRE_SPACING));
    this.tyreHits = new Array<number>(this.tyreCount).fill(-1e9);
    for (let r = 40; r < radius - 8; r += 24) this.swirl.push({ r, turned: (r * 0.045) % TAU });
  }

  get eye(): number {
    return EYE_START + (this.foam - FOAM_START) * EYE_GROWTH;
  }

  /** GO for this round: the drain starts to open now. */
  begin(now: number): void {
    this.startedAt = now;
    this.now = now;
    this.open = true;
    this.strength = 0;
    this.foam = FOAM_START;
  }

  /** The round is over: the drain closes and swallows nobody else. */
  close(): void {
    this.open = false;
  }

  addBoat(id: string, x: number, y: number, heading: number): Boat {
    const boat: Boat = {
      id,
      x,
      y,
      vx: 0,
      vy: 0,
      heading,
      spin: 0,
      spinRate: 0,
      stickX: 0,
      stickY: 0,
      anchored: false,
      out: false,
      outAt: 0,
      sinkX: x,
      sinkY: y,
      heavyUntil: -1e9,
      boostAt: -1e9,
      boostReadyAt: -1e9,
      knockedUntil: -1e9,
      boostQueued: false,
      sprung: true,
      heldAt: -1e9,
      hopAt: -1e9,
      flowX: 0,
      flowY: 0,
      hitBy: null,
      hitAt: -1e9,
      bumpAt: -1e9,
      foamSince: -1,
    };
    this.boats.push(boat);
    return boat;
  }

  /** Gone from the game: the boat vanishes in a ripple. */
  removeBoat(id: string): void {
    const i = this.boats.findIndex((b) => b.id === id);
    if (i < 0) return;
    const boat = this.boats[i]!;
    this.boats.splice(i, 1);
    if (!boat.out) this.ripples.push({ x: boat.x, y: boat.y, at: this.now, size: 1 });
    for (const other of this.boats) if (other.hitBy === id) other.hitBy = null;
  }

  afloat(): Boat[] {
    return this.boats.filter((b) => !b.out);
  }

  steer(boat: Boat, x: number, y: number): void {
    const len = Math.hypot(x, y);
    const k = len > 1 ? 1 / len : 1;
    boat.stickX = x * k;
    boat.stickY = y * k;
  }

  /**
   * A burst towards the stick, or straight ahead with the stick at rest. False
   * while it is cooling down. Pressed while its motor is knocked out, it fires
   * the moment the motor is back (and the pool reports it then).
   */
  boost(boat: Boat, now: number): boolean {
    if (boat.out || boat.anchored || now < boat.boostReadyAt) return false;
    if (now < boat.knockedUntil || boat.heldAt > -1e9) {
      boat.boostQueued = true;
      return false;
    }
    this.fire(boat, now);
    return true;
  }

  private fire(boat: Boat, now: number): void {
    boat.boostQueued = false;
    const len = Math.hypot(boat.stickX, boat.stickY);
    const dir = len > 0.25 ? { x: boat.stickX / len, y: boat.stickY / len } : { x: Math.cos(boat.heading), y: Math.sin(boat.heading) };
    const along = boat.vx * dir.x + boat.vy * dir.y;
    if (along < BOOST_SPEED) {
      boat.vx += dir.x * (BOOST_SPEED - along);
      boat.vy += dir.y * (BOOST_SPEED - along);
    }
    capSpeed(boat);
    boat.heading = Math.atan2(dir.y, dir.x);
    boat.heavyUntil = now + HEAVY_MS;
    boat.boostAt = now;
    boat.boostReadyAt = now + BOOST_COOLDOWN_MS;
  }

  /** Inward pull at this distance from the middle, px/s², at full strength. Equal to the engine at the foam ring. */
  pullAt(d: number): number {
    const k = this.foam / Math.max(d, 1);
    return ENGINE * k * k;
  }

  /** The water's speed round the pool at this distance, px/s, at full strength. */
  currentAt(d: number): number {
    return Math.min(CURRENT_MAX, (CURRENT * this.foam) / Math.max(d, 1));
  }

  step(dt: number, now: number): void {
    this.now = now;
    const t = now - this.startedAt;
    if (this.open) {
      this.strength = clamp(t / SPIN_UP_MS, 0, 1);
      this.foam = foamAt(t / 1000, this.radius);
    } else {
      // The drain is shut: the swirl winds down on screen, but it pulls nobody now.
      this.strength = Math.max(0, this.strength - (dt * 1000) / SPIN_DOWN_MS);
    }
    const force = this.open ? this.strength : 0;

    for (const ring of this.swirl) ring.turned = (ring.turned - (this.strength * this.currentAt(ring.r) * dt) / ring.r) % TAU;
    this.eyeTurn = (this.eyeTurn - this.strength * 3.2 * dt) % TAU;

    const live = this.afloat();
    for (const boat of live) {
      if (boat.heldAt > -1e9 && now - boat.heldAt >= TYRE_HOLD_MS) this.fling(boat, now);
      if (boat.hopAt > -1e9) this.land(boat, now, live);
      if (boat.heldAt > -1e9) {
        boat.vx = 0;
        boat.vy = 0;
        continue;
      }
      if (boat.boostQueued && now >= boat.knockedUntil) {
        if (boat.anchored) boat.boostQueued = false;
        else {
          this.fire(boat, now);
          this.events.boost(boat);
        }
      }
      this.drive(boat, dt, now, force);
    }
    for (const boat of live) {
      boat.x += boat.vx * dt;
      boat.y += boat.vy * dt;
    }
    for (let pass = 0; pass < RELAX_PASSES; pass++) {
      for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) this.collide(live[i]!, live[j]!, now);
      for (const boat of live) this.rim(boat, now);
    }
    for (const boat of live) capSpeed(boat);

    if (this.open) {
      for (const boat of live) this.trackFoam(boat, now);
      const going = live.filter((boat) => boat.hopAt <= -1e9 && Math.hypot(boat.x - this.cx, boat.y - this.cy) < this.eye);
      for (const boat of going) {
        boat.out = true;
        boat.outAt = now;
        boat.sinkX = boat.x;
        boat.sinkY = boat.y;
        // A splash in the drain as it goes down.
        this.ripples.push({ x: this.cx, y: this.cy, at: now + SINK_MS * 0.8, size: 1.3 });
      }
      // Marked out first, so boats going down in the same moment never get credit for each other.
      if (going.length > 0) this.events.sunk(going.map((boat) => ({ boat, by: this.rammerOf(boat, now) })));
    }

    const keep = this.ripples.filter((r) => now - r.at < 1200);
    this.ripples.splice(0, this.ripples.length, ...keep);
  }

  /**
   * Who dunked this boat: the last rival to ram it, within DUNK_MS. It counts
   * if that rival has gone in since, but not if they went in together.
   */
  private rammerOf(boat: Boat, now: number): Boat | null {
    if (!boat.hitBy || now - boat.hitAt > DUNK_MS) return null;
    const by = this.boats.find((b) => b.id === boat.hitBy);
    return by && !(by.out && by.outAt === now) ? by : null;
  }

  /** The engine, the pull and the current, then drag towards the water's own speed. `force` is the drain's strength. */
  private drive(boat: Boat, dt: number, now: number, force: number): void {
    const dx = boat.x - this.cx;
    const dy = boat.y - this.cy;
    const d = Math.max(Math.hypot(dx, dy), 1);
    const nx = dx / d;
    const ny = dy / d;
    const knocked = now < boat.knockedUntil;
    let ax = 0;
    let ay = 0;
    let wx = 0;
    let wy = 0;
    let drag = DRAG;
    if (boat.anchored) {
      drag = DRAG * ANCHOR_DRAG;
      if (d < this.foam) {
        const pull = force * this.pullAt(d);
        ax -= nx * pull;
        ay -= ny * pull;
      }
    } else {
      if (!knocked) {
        ax = ENGINE * boat.stickX;
        ay = ENGINE * boat.stickY;
      } else drag *= SKID;
      const pull = force * this.pullAt(d);
      ax -= nx * pull;
      ay -= ny * pull;
      // Round the pool anticlockwise on screen (y is down).
      const water = force * this.currentAt(d);
      wx = ny * water;
      wy = -nx * water;
    }
    boat.vx += ax * dt;
    boat.vy += ay * dt;
    const keep = Math.exp(-drag * dt);
    boat.vx = wx + (boat.vx - wx) * keep;
    boat.vy = wy + (boat.vy - wy) * keep;
    boat.flowX = wx;
    boat.flowY = wy;

    if (!knocked && Math.hypot(boat.stickX, boat.stickY) > 0.2) boat.heading = approachAngle(boat.heading, Math.atan2(boat.stickY, boat.stickX), TURN_RATE * dt);
    boat.spin += boat.spinRate * dt;
    boat.spinRate *= Math.exp(-2.2 * dt);
  }

  /** Is this boat's own motor or Boost driving it along (nx, ny)? */
  private drives(boat: Boat, nx: number, ny: number, now: number): boolean {
    if (boat.anchored || now < boat.knockedUntil) return false;
    if (now < boat.heavyUntil) return true;
    return boat.stickX * nx + boat.stickY * ny >= 0.5;
  }

  private collide(a: Boat, b: Boat, now: number): void {
    if (a.hopAt > -1e9 || b.hopAt > -1e9) return;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy);
    const overlap = BOAT_RADIUS * 2 - dist;
    if (overlap <= 0) return;
    const nx = dist > 1e-6 ? dx / dist : 1;
    const ny = dist > 1e-6 ? dy / dist : 0;
    // A boat sunk into the tyres is as solid as they are.
    const ia = a.heldAt > -1e9 ? 0 : 1 / (now < a.heavyUntil ? HEAVY_MASS : 1);
    const ib = b.heldAt > -1e9 ? 0 : 1 / (now < b.heavyUntil ? HEAVY_MASS : 1);
    if (ia + ib === 0) return;
    const share = ia / (ia + ib);
    if (overlap > LANDED_OVERLAP) {
      // One came down from a hop on top of the other: they slide apart over a few frames, no bump.
      const step = Math.min(overlap, SLIDE_APART);
      a.x -= nx * step * share;
      a.y -= ny * step * share;
      b.x += nx * step * (1 - share);
      b.y += ny * step * (1 - share);
      return;
    }
    a.x -= nx * overlap * share;
    a.y -= ny * overlap * share;
    b.x += nx * overlap * (1 - share);
    b.y += ny * overlap * (1 - share);

    // A ram is a boat driving into the other under its own power, fast enough
    // through the water: drifting with the current or the pull doesn't count.
    // Only one of the two can be the rammer.
    const pushA = (a.vx - a.flowX) * nx + (a.vy - a.flowY) * ny;
    const pushB = -((b.vx - b.flowX) * nx + (b.vy - b.flowY) * ny);
    const ramA = pushA >= CREDIT_SPEED && this.drives(a, nx, ny, now);
    const ramB = pushB >= CREDIT_SPEED && this.drives(b, -nx, -ny, now);
    const rammer = ramA && (!ramB || pushA >= pushB) ? a : ramB ? b : null;
    const victim = rammer === a ? b : rammer === b ? a : null;
    if (rammer && victim) credit(victim, rammer, now);

    const approach = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
    if (approach <= 0) return;
    // A shove barely bounces, so a pile settles; two motors meeting fast bounce
    // apart losing a little; a boost throws the other boat harder than it came.
    const heavy = now < a.heavyUntil || now < b.heavyUntil;
    const bounce = approach <= RAM_SPEED ? SOFT_BOUNCE : heavy ? BOAT_BOUNCE : RAM_BOUNCE;
    const j = (approach * (1 + bounce)) / (ia + ib);
    a.vx -= nx * j * ia;
    a.vy -= ny * j * ia;
    b.vx += nx * j * ib;
    b.vy += ny * j * ib;
    if (approach <= REST_SPEED) return;

    a.bumpAt = now;
    b.bumpAt = now;
    // A glancing blow sets the rings turning.
    const slide = clamp(((a.vx - b.vx) * -ny + (a.vy - b.vy) * nx) / 60, -8, 8);
    a.spinRate -= slide;
    b.spinRate -= slide;
    if (rammer && victim && now >= victim.knockedUntil + KNOCK_GUARD_MS) {
      if (now < rammer.heavyUntil && approach >= RAM_SPEED) {
        victim.knockedUntil = now + KNOCK_MS;
        victim.sprung = false;
        victim.spinRate += victim.spinRate >= 0 ? 10 : -10;
        this.events.knock(victim, rammer);
      }
    }
    this.events.bump(a, b, approach, rammer);
  }

  /** The tyres: a boat can't leave the pool, and a fast one is sprung back in. */
  private rim(boat: Boat, now: number): void {
    const dx = boat.x - this.cx;
    const dy = boat.y - this.cy;
    const d = Math.hypot(dx, dy);
    const edge = this.radius - BOAT_RADIUS;
    if (d <= edge) return;
    const nx = dx / d;
    const ny = dy / d;
    boat.x = this.cx + nx * edge;
    boat.y = this.cy + ny * edge;
    const out = boat.vx * nx + boat.vy * ny;
    if (out <= 0) return;
    if (boat.heldAt > -1e9) {
      boat.vx -= nx * out;
      boat.vy -= ny * out;
      return;
    }
    const caught = now < boat.knockedUntil && !boat.sprung;
    if (caught) {
      // A knocked boat can't hold itself off the tyres: they take it in, then throw it back towards the middle.
      boat.sprung = true;
      boat.heldAt = now;
      boat.vx = 0;
      boat.vy = 0;
    } else {
      const back = out > REST_SPEED ? out * (1 + TYRE_BOUNCE) : out;
      boat.vx -= nx * back;
      boat.vy -= ny * back;
    }
    if (out <= REST_SPEED && !caught) return;
    this.tyreHits[this.tyreAt(dx, dy)] = now;
    boat.bumpAt = now;
    this.events.tyre(boat, out);
  }

  /** The tyre round the rim in this direction from the middle. */
  private tyreAt(dx: number, dy: number): number {
    const n = this.tyreCount;
    return ((Math.round((Math.atan2(dy, dx) / TAU) * n) % n) + n) % n;
  }

  /** The tyres have had a caught boat a moment: they fling it back towards the middle, its motor out a while longer. */
  private fling(boat: Boat, now: number): void {
    boat.heldAt = -1e9;
    const dx = boat.x - this.cx;
    const dy = boat.y - this.cy;
    const d = Math.max(Math.hypot(dx, dy), 1);
    // Once the round is over the tyres just let go.
    const kick = this.open ? TYRE_KICK * Math.max(d - this.foam, 0) : 0;
    boat.vx = (-dx / d) * kick;
    boat.vy = (-dy / d) * kick;
    boat.hopAt = kick > 0 ? now : -1e9;
    boat.knockedUntil = now + KNOCK_MS;
    boat.bumpAt = now;
    this.tyreHits[this.tyreAt(dx, dy)] = now;
    this.events.tyre(boat, kick);
    // The throw is the ram handed back: it is still the rammer's.
    if (boat.hitBy) boat.hitAt = now;
  }

  /** A hopping boat comes down once its hop is over, unless it would land on another boat (then a little later). */
  private land(boat: Boat, now: number, live: readonly Boat[]): void {
    const up = now - boat.hopAt;
    if (up < HOP_MS) return;
    const onTop = live.some((o) => o !== boat && o.hopAt <= -1e9 && Math.hypot(o.x - boat.x, o.y - boat.y) < BOAT_RADIUS * 2);
    if (onTop && up < HOP_MS * 2) return;
    boat.hopAt = -1e9;
    boat.bumpAt = now;
  }

  /** How high a hopping boat is, 0 to 1, for drawing. */
  hopHeight(boat: Boat, now: number): number {
    if (boat.hopAt <= -1e9) return 0;
    return Math.sin(Math.PI * clamp((now - boat.hopAt) / HOP_MS, 0, 1));
  }

  private trackFoam(boat: Boat, now: number): void {
    const d = Math.hypot(boat.x - this.cx, boat.y - this.cy);
    if (boat.foamSince < 0) {
      if (d < this.foam) {
        boat.foamSince = now;
        this.events.foam(boat, true);
      }
      return;
    }
    if (d > this.foam + CLEAR) {
      const long = now - boat.foamSince >= CLOSE_CALL_MS;
      boat.foamSince = -1;
      this.events.foam(boat, false);
      if (long) this.events.closeCall(boat);
    }
  }
}

function credit(victim: Boat, rammer: Boat, now: number): void {
  victim.hitBy = rammer.id;
  victim.hitAt = now;
}

function capSpeed(boat: Boat): void {
  const speed = Math.hypot(boat.vx, boat.vy);
  if (speed <= SPEED_CAP) return;
  boat.vx *= SPEED_CAP / speed;
  boat.vy *= SPEED_CAP / speed;
}

/** Where each boat starts: evenly round a circle, the seats turned one place each round, motors along the current. */
export function spawnSpots(pool: Pool, count: number, round: number): { x: number; y: number; heading: number }[] {
  const spots = [];
  const r = pool.radius * SPAWN_FRACTION;
  for (let k = 0; k < count; k++) {
    const slot = (k + round - 1) % count;
    const a = -Math.PI / 2 + (TAU * slot) / Math.max(count, 1);
    const nx = Math.cos(a);
    const ny = Math.sin(a);
    spots.push({ x: pool.cx + nx * r, y: pool.cy + ny * r, heading: Math.atan2(-nx, ny) });
  }
  return spots;
}
