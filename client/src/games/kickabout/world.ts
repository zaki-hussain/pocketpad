// Kickabout's world: the pitch, the players, the ball, kicks, dashes and goals.
// No platform calls here: the host steers it with stick input and button
// presses on the game clock, and hears what happened through `WorldEvents`.
// That keeps the rules testable on their own.

import { angleDelta, approachAngle, clamp } from '../../sdk/helpers.ts';

// ---------------------------------------------------------------------------
// The pitch. Stage pixels.
// ---------------------------------------------------------------------------

/** The two sides. `left` defends the left goal and attacks the right one. */
export type Side = 'left' | 'right';
export const SIDES: readonly Side[] = ['left', 'right'];
export const otherSide = (side: Side): Side => (side === 'left' ? 'right' : 'left');

/** The field of play inside the boards. The goals sit outside it, left and right. */
export const PITCH = { x: 170, y: 212, w: 1580, h: 792 } as const;
export const CENTRE = { x: PITCH.x + PITCH.w / 2, y: PITCH.y + PITCH.h / 2 } as const;
/** The boards round off the corners, so the ball never sticks there. */
export const CORNER_R = 110;
/** Half the goal mouth's height. */
export const GOAL_HALF = 140;
/** How far the net reaches behind the goal line. */
export const GOAL_DEPTH = 62;
export const POST_R = 9;
export const CENTRE_CIRCLE = 130;

// ---------------------------------------------------------------------------
// Tuning. Stage pixels, seconds and milliseconds.
// ---------------------------------------------------------------------------

export const PLAYER_R = 34;
/** Top running speed, px/s. */
export const PLAYER_SPEED = 400;
/** How quickly a player gets up to speed and stops, px/s². */
export const PLAYER_ACCEL = 2600;
/** Speed while Kick is held down to charge. */
export const CHARGE_SLOW = 0.72;

export const BALL_R = 20;
/** The ball loses this share of its speed each second (exponential). */
export const BALL_DRAG = 0.85;
/** And this much speed each second on top (rolling), px/s². */
export const BALL_ROLL = 45;
export const BALL_MAX_SPEED = 2300;
/** Speed kept off the boards: a bouncy ball. */
export const BOARD_BOUNCE = 0.78;
export const POST_BOUNCE = 0.85;
export const NET_BOUNCE = 0.2;
/** How hard the ball springs off a running player (0 dead, 1 elastic). */
export const BODY_BOUNCE = 0.35;
/** Running or dashing into the ball never sends it faster than this, px/s: under a tap kick. */
export const BODY_HIT_MAX = 760;

/** Hold Kick this long for the hardest kick. */
export const CHARGE_MS = 900;
/** A tap's kick, and a full charge's, px/s. */
export const KICK_MIN = 900;
export const KICK_MAX = 2000;
/** Centre to centre: the ball is this close for a kick to reach it. */
export const KICK_REACH = PLAYER_R + BALL_R + 24;
/** A kick let go just before the ball arrives still lands, within this. */
export const KICK_BUFFER_MS = 160;
/** The quickest one player can kick twice. */
export const KICK_GAP_MS = 220;
/** After a kick the ball passes through the kicker this long, so it leaves cleanly. */
const KICK_CLEAR_MS = 120;
/** A kick goes this share of the way from the foot-to-ball line round to where the stick points... */
export const AIM_LEAN = 0.85;
/** ...but never more than this far off the foot-to-ball line (radians), so a ball behind the foot is not kicked through the kicker. */
export const AIM_MAX_TURN = (80 * Math.PI) / 180;

/** A player charging a kick holds a loose ball at the foot: one within reach and slower than this, px/s... */
export const HOLD_MAX_SPEED = 700;
/** ...this far from their middle... */
export const HOLD_DIST = PLAYER_R + BALL_R + 4;
/** ...turning it round the foot this fast as they aim (rad/s)... */
export const HOLD_TURN = 9;
/** ...for at most this long into the charge, then it slips loose. */
export const HOLD_MAX_MS = 1600;
/** A ball knocked off someone's foot cannot be held again for this long. */
const LOOSE_MS = 300;

export const DASH_SPEED = 1000;
export const DASH_MS = 150;
export const DASH_COOLDOWN_MS = 2500;
/** After a dash the player brakes back to running speed this hard, px/s². */
export const DASH_BRAKE = 7000;
/** A dash into someone shoves them this hard, px/s, and the dash stops there. */
export const DASH_SHOVE = 520;
/** A shoved player has no control this long, sliding to a stop. */
export const SHOVE_MS = 240;
const SHOVE_SLIDE = 7;

/** A touch counts as a save when the shot was this close to the line... */
export const SAVE_RANGE = 640;
/** ...and moving at least this fast... */
export const SAVE_MIN_SPEED = 420;
/** ...and the player meant it: kicked it, held it, dashed or was moving at least this fast. */
export const SAVE_MOVE_SPEED = 120;

// ---------------------------------------------------------------------------
// Things in the world
// ---------------------------------------------------------------------------

export interface Kicker {
  id: string;
  side: Side;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Where the stick asks to go, each -1..1. */
  wantX: number;
  wantY: number;
  /** Which way the player faces: a unit vector, kept while the stick rests. */
  faceX: number;
  faceY: number;
  /** When Kick went down; null while it is up. */
  chargeFrom: number | null;
  /** A kick let go out of reach waits for the ball until then. */
  armedUntil: number;
  /** Its charge, 0..1. */
  armedCharge: number;
  lastKickAt: number;
  dashUntil: number;
  dashReadyAt: number;
  dashX: number;
  dashY: number;
  shovedUntil: number;
  /** Distance run, for the little bob when drawn. */
  ran: number;
}

export interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Distance rolled, for drawing the pattern turning. */
  rolled: number;
  /** Who touched it last, and their side. */
  lastId: string | null;
  lastSide: Side | null;
  /** Kicked by whom, until when it passes through them. */
  clearId: string | null;
  clearUntil: number;
  /** The goal it went into; it stays in the net. */
  inGoal: Side | null;
  /** Held at the foot of this charging player. */
  heldBy: string | null;
}

/** A short-lived effect for the renderer. */
export interface Burst {
  kind: 'kick' | 'post' | 'shove';
  x: number;
  y: number;
  at: number;
  /** 0..1, how strong. */
  power: number;
}

export interface WorldEvents {
  /** `charge` is 0 for a tap, 1 for a full charge. */
  kick(k: Kicker, charge: number): void;
  dash(k: Kicker): void;
  /** A dash knocked someone. */
  shove(k: Kicker, by: Kicker): void;
  /** The ball hit a board or a post, at this speed. */
  bounce(speed: number, post: boolean): void;
  /** A player stopped a shot that was going into their own goal. */
  save(k: Kicker): void;
  /** The whole ball crossed into the `into` goal. `by` touched it last; `own` when that was a defender. */
  goal(into: Side, by: Kicker | null, own: boolean): void;
}

const LEFT = PITCH.x;
const RIGHT = PITCH.x + PITCH.w;
const TOP = PITCH.y;
const BOTTOM = PITCH.y + PITCH.h;

/** The four posts, where the goal mouths meet the boards. */
export const POSTS: readonly { x: number; y: number }[] = [
  { x: LEFT, y: CENTRE.y - GOAL_HALF },
  { x: LEFT, y: CENTRE.y + GOAL_HALF },
  { x: RIGHT, y: CENTRE.y - GOAL_HALF },
  { x: RIGHT, y: CENTRE.y + GOAL_HALF },
];

/** The x of the goal line a side defends. */
export const goalLine = (side: Side): number => (side === 'left' ? LEFT : RIGHT);
/** +1 when a side attacks to the right. */
export const attackDir = (side: Side): number => (side === 'left' ? 1 : -1);

/**
 * Pushes a circle back inside the boards, corners rounded. Returns the inward
 * normal it was pushed along, or null when it was inside already. `openMouths`
 * leaves the goal mouths open (for the ball).
 */
function keepInside(p: { x: number; y: number }, r: number, openMouths: boolean): { nx: number; ny: number } | null {
  // Corners first: the rounded boards.
  const cx = p.x < LEFT + CORNER_R ? LEFT + CORNER_R : p.x > RIGHT - CORNER_R ? RIGHT - CORNER_R : null;
  const cy = p.y < TOP + CORNER_R ? TOP + CORNER_R : p.y > BOTTOM - CORNER_R ? BOTTOM - CORNER_R : null;
  if (cx !== null && cy !== null) {
    const dx = p.x - cx;
    const dy = p.y - cy;
    const d = Math.hypot(dx, dy);
    const max = CORNER_R - r;
    if (d <= max) return null;
    p.x = cx + (dx / d) * max;
    p.y = cy + (dy / d) * max;
    return { nx: -dx / d, ny: -dy / d };
  }
  const inMouth = openMouths && Math.abs(p.y - CENTRE.y) < GOAL_HALF;
  if (p.x < LEFT + r && !inMouth) {
    p.x = LEFT + r;
    return { nx: 1, ny: 0 };
  }
  if (p.x > RIGHT - r && !inMouth) {
    p.x = RIGHT - r;
    return { nx: -1, ny: 0 };
  }
  if (p.y < TOP + r) {
    p.y = TOP + r;
    return { nx: 0, ny: 1 };
  }
  if (p.y > BOTTOM - r) {
    p.y = BOTTOM - r;
    return { nx: 0, ny: -1 };
  }
  return null;
}

export class World {
  readonly kickers = new Map<string, Kicker>();
  readonly ball: Ball;
  bursts: Burst[] = [];
  /** False between a goal and the next kick-off: kicks and dashes do nothing. */
  live = true;
  /** Until then a ball knocked off a foot cannot be held again. */
  private looseUntil = 0;
  private readonly events: WorldEvents;

  constructor(events: WorldEvents) {
    this.events = events;
    this.ball = { x: CENTRE.x, y: CENTRE.y, vx: 0, vy: 0, rolled: 0, lastId: null, lastSide: null, clearId: null, clearUntil: 0, inGoal: null, heldBy: null };
  }

  addKicker(id: string, side: Side, x: number, y: number): Kicker {
    const k: Kicker = {
      id,
      side,
      x,
      y,
      vx: 0,
      vy: 0,
      wantX: 0,
      wantY: 0,
      faceX: attackDir(side),
      faceY: 0,
      chargeFrom: null,
      armedUntil: 0,
      armedCharge: 0,
      lastKickAt: -1e9,
      dashUntil: 0,
      dashReadyAt: 0,
      dashX: 0,
      dashY: 0,
      shovedUntil: 0,
      ran: 0,
    };
    this.kickers.set(id, k);
    return k;
  }

  removeKicker(id: string): void {
    this.kickers.delete(id);
    if (this.ball.lastId === id) this.ball.lastId = null;
    if (this.ball.heldBy === id) this.ball.heldBy = null;
  }

  /** Back to a kick-off: the ball still in the middle, everyone standing. Positions are the caller's. */
  resetBall(): void {
    Object.assign(this.ball, { x: CENTRE.x, y: CENTRE.y, vx: 0, vy: 0, lastId: null, lastSide: null, clearId: null, clearUntil: 0, inGoal: null, heldBy: null });
    for (const k of this.kickers.values()) {
      k.vx = 0;
      k.vy = 0;
      k.wantX = 0;
      k.wantY = 0;
      k.chargeFrom = null;
      k.armedUntil = 0;
      k.dashUntil = 0;
      k.shovedUntil = 0;
      k.faceX = attackDir(k.side);
      k.faceY = 0;
    }
    this.live = true;
  }

  // --- Input --------------------------------------------------------------

  /** The stick, each -1..1. Read every step. */
  steer(k: Kicker, x: number, y: number): void {
    const len = Math.hypot(x, y);
    const scale = len > 1 ? 1 / len : 1;
    k.wantX = x * scale;
    k.wantY = y * scale;
    if (len > 0.2) {
      k.faceX = x / len;
      k.faceY = y / len;
    }
  }

  /** Kick went down: start charging. */
  press(k: Kicker, now: number): void {
    k.chargeFrom = now;
  }

  /** How full the charge is now, 0..1; 0 when Kick is up. */
  charge(k: Kicker, now: number): number {
    return k.chargeFrom === null ? 0 : clamp((now - k.chargeFrom) / CHARGE_MS, 0, 1);
  }

  /**
   * Kick came up: kick now if the ball is in reach, or as soon as it comes into
   * reach in the next moment. The power is the charge this world saw build up
   * (0 for a tap, or when it saw no press), never the phone's hold time: a
   * pause, a goal break or a shove clears a charge. True if the kick has landed.
   */
  release(k: Kicker, now: number): boolean {
    const charge = this.charge(k, now);
    this.letGo(k);
    if (!this.live || now - k.lastKickAt < KICK_GAP_MS) return false;
    k.armedCharge = charge;
    k.armedUntil = now + KICK_BUFFER_MS;
    return this.tryKick(k, now);
  }

  /** A short burst of speed where the stick points (or the player faces). False while it recharges. */
  dash(k: Kicker, now: number): boolean {
    if (!this.live || now < k.dashReadyAt) return false;
    const len = Math.hypot(k.wantX, k.wantY);
    const dx = len > 0.2 ? k.wantX / len : k.faceX;
    const dy = len > 0.2 ? k.wantY / len : k.faceY;
    k.dashX = dx;
    k.dashY = dy;
    k.faceX = dx;
    k.faceY = dy;
    k.dashUntil = now + DASH_MS;
    k.dashReadyAt = now + DASH_COOLDOWN_MS;
    k.vx = dx * DASH_SPEED;
    k.vy = dy * DASH_SPEED;
    this.events.dash(k);
    return true;
  }

  /** Clears a held kick, e.g. when the phone drops while Kick is down. A ball held at the foot rolls loose. */
  letGo(k: Kicker): void {
    k.chargeFrom = null;
    k.armedUntil = 0;
    if (this.ball.heldBy === k.id) this.ball.heldBy = null;
  }

  inReach(k: Kicker): boolean {
    return Math.hypot(this.ball.x - k.x, this.ball.y - k.y) <= KICK_REACH;
  }

  private tryKick(k: Kicker, now: number): boolean {
    const b = this.ball;
    if (now > k.armedUntil || b.inGoal || !this.live) return false;
    const dx = b.x - k.x;
    const dy = b.y - k.y;
    const d = Math.hypot(dx, dy);
    if (d > KICK_REACH) return false;
    const [ax, ay] = this.aim(k);
    const charge = k.armedCharge;
    const power = KICK_MIN + (KICK_MAX - KICK_MIN) * charge;
    this.touch(k, true);
    b.heldBy = null;
    b.vx = ax * power + k.vx * 0.2;
    b.vy = ay * power + k.vy * 0.2;
    this.capBall();
    b.clearId = k.id;
    b.clearUntil = now + KICK_CLEAR_MS;
    k.lastKickAt = now;
    k.armedUntil = 0;
    this.bursts.push({ kind: 'kick', x: b.x, y: b.y, at: now, power: charge });
    this.events.kick(k, charge);
    return true;
  }

  /**
   * Where a kick from `k` would send the ball now, as a unit vector: mostly where
   * the stick points (the way the player faces), turned from the foot-to-ball
   * line by at most AIM_MAX_TURN.
   */
  aim(k: Kicker): [number, number] {
    const b = this.ball;
    const dx = b.x - k.x;
    const dy = b.y - k.y;
    const d = Math.hypot(dx, dy);
    const foot = d > 1e-6 ? Math.atan2(dy, dx) : Math.atan2(k.faceY, k.faceX);
    const turn = clamp(angleDelta(foot, Math.atan2(k.faceY, k.faceX)) * AIM_LEAN, -AIM_MAX_TURN, AIM_MAX_TURN);
    const a = foot + turn;
    return [Math.cos(a), Math.sin(a)];
  }

  // --- Rules --------------------------------------------------------------

  /**
   * Whether the ball, as it moves now, would cross into `side`'s goal: heading
   * for the mouth, near enough and fast enough to get there.
   */
  goingIn(side: Side): boolean {
    const b = this.ball;
    const out = -attackDir(side);
    if (b.vx * out <= 0) return false;
    const speed = Math.hypot(b.vx, b.vy);
    if (speed < SAVE_MIN_SPEED) return false;
    const toLine = (goalLine(side) - b.x) * out;
    if (toLine > SAVE_RANGE || toLine < -BALL_R) return false;
    const t = Math.max(0, toLine) / Math.abs(b.vx);
    const yAt = b.y + b.vy * t;
    if (Math.abs(yAt - CENTRE.y) > GOAL_HALF) return false;
    // How far the ball rolls before it stops, roughly: speed over drag.
    return speed / BALL_DRAG >= Math.max(0, toLine) * (speed / Math.abs(b.vx));
  }

  /**
   * A player touched the ball: a save if it was an opponent's shot going in and
   * the player meant it (`intent`: a kick or a hold), or was on the move. Standing
   * in the way is not a save.
   */
  private touch(k: Kicker, intent: boolean): void {
    const b = this.ball;
    const meant = intent || Math.hypot(k.vx, k.vy) >= SAVE_MOVE_SPEED;
    if (meant && b.lastSide !== null && b.lastSide !== k.side && this.goingIn(k.side)) this.events.save(k);
    b.lastId = k.id;
    b.lastSide = k.side;
  }

  private capBall(): void {
    const b = this.ball;
    const speed = Math.hypot(b.vx, b.vy);
    if (speed > BALL_MAX_SPEED) {
      b.vx *= BALL_MAX_SPEED / speed;
      b.vy *= BALL_MAX_SPEED / speed;
    }
  }

  // --- The step -----------------------------------------------------------

  step(dt: number, now: number): void {
    const list = [...this.kickers.values()];

    // Players run.
    for (const k of list) {
      if (now < k.dashUntil) {
        k.vx = k.dashX * DASH_SPEED;
        k.vy = k.dashY * DASH_SPEED;
      } else if (now >= k.shovedUntil) {
        const top = PLAYER_SPEED * (k.chargeFrom !== null ? CHARGE_SLOW : 1);
        const tx = k.wantX * top;
        const ty = k.wantY * top;
        const dvx = tx - k.vx;
        const dvy = ty - k.vy;
        const dv = Math.hypot(dvx, dvy);
        // Faster than running (just after a dash): brake hard.
        const most = (Math.hypot(k.vx, k.vy) > PLAYER_SPEED + 1 ? DASH_BRAKE : PLAYER_ACCEL) * dt;
        if (dv <= most) {
          k.vx = tx;
          k.vy = ty;
        } else {
          k.vx += (dvx / dv) * most;
          k.vy += (dvy / dv) * most;
        }
      } else {
        // Sliding after a shove.
        const keep = Math.exp(-SHOVE_SLIDE * dt);
        k.vx *= keep;
        k.vy *= keep;
      }
      k.x += k.vx * dt;
      k.y += k.vy * dt;
      k.ran += Math.hypot(k.vx, k.vy) * dt;
      const hit = keepInside(k, PLAYER_R, false);
      if (hit) {
        // Lose the speed into the boards, keep the speed along them.
        const into = k.vx * hit.nx + k.vy * hit.ny;
        if (into < 0) {
          k.vx -= into * hit.nx;
          k.vy -= into * hit.ny;
        }
      }
    }

    // Players bump. A dash barges through and shoves.
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const c = list[j]!;
        const dx = a.x - c.x;
        const dy = a.y - c.y;
        const d = Math.hypot(dx, dy);
        const min = PLAYER_R * 2;
        if (d >= min) continue;
        const nx = d > 1e-6 ? dx / d : 1;
        const ny = d > 1e-6 ? dy / d : 0;
        const aDash = now < a.dashUntil;
        const cDash = now < c.dashUntil;
        const shareA = aDash === cDash ? 0.5 : aDash ? 0.15 : 0.85;
        const depth = min - d;
        a.x += nx * depth * shareA;
        a.y += ny * depth * shareA;
        c.x -= nx * depth * (1 - shareA);
        c.y -= ny * depth * (1 - shareA);
        if (aDash !== cDash) {
          const by = aDash ? a : c;
          const hit = aDash ? c : a;
          const sign = aDash ? -1 : 1;
          if (now >= hit.shovedUntil) {
            hit.vx = nx * sign * DASH_SHOVE;
            hit.vy = ny * sign * DASH_SHOVE;
            hit.shovedUntil = now + SHOVE_MS;
            // The shove knocks a charge out, and a ball held at the foot comes loose.
            this.letGo(hit);
            // The dash spends itself on the hit, so the dasher does not carry them off.
            by.dashUntil = now;
            by.vx *= 0.3;
            by.vy *= 0.3;
            this.bursts.push({ kind: 'shove', x: (a.x + c.x) / 2, y: (a.y + c.y) / 2, at: now, power: 1 });
            this.events.shove(hit, by);
          }
        }
        keepInside(a, PLAYER_R, false);
        keepInside(c, PLAYER_R, false);
      }
    }

    this.stepBall(dt, now, list);

    // Kicks let go a moment early land when the ball arrives.
    for (const k of list) if (k.armedUntil > 0) this.tryKick(k, now);

    this.bursts = this.bursts.filter((b) => now - b.at < 700);
  }

  private stepBall(dt: number, now: number, list: Kicker[]): void {
    const b = this.ball;
    const speed = Math.hypot(b.vx, b.vy);
    if (speed > 0) {
      const after = Math.max(0, speed * Math.exp(-BALL_DRAG * dt) - BALL_ROLL * dt);
      b.vx *= after / speed;
      b.vy *= after / speed;
    }
    if (b.inGoal) {
      // In the net: it soon stops.
      const keep = Math.exp(-5 * dt);
      b.vx *= keep;
      b.vy *= keep;
    }
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.rolled += Math.hypot(b.vx, b.vy) * dt;

    const holder = this.holder(now, list);
    b.heldBy = holder?.id ?? null;
    if (holder) {
      // At the foot, turning round it as the player aims, drawn in close.
      const from = Math.atan2(b.y - holder.y, b.x - holder.x);
      const a = approachAngle(from, Math.atan2(holder.faceY, holder.faceX), HOLD_TURN * dt);
      const d = Math.hypot(b.x - holder.x, b.y - holder.y);
      const r = d + (HOLD_DIST - d) * (1 - Math.exp(-20 * dt));
      b.x = holder.x + Math.cos(a) * r;
      b.y = holder.y + Math.sin(a) * r;
      b.vx = holder.vx;
      b.vy = holder.vy;
      if (b.lastId !== holder.id) this.touch(holder, true);
    }

    // Players push the ball along, and it springs off them.
    for (const k of list) {
      if (b.clearId === k.id && now < b.clearUntil) continue;
      if (b.inGoal || k === holder) continue;
      const dx = b.x - k.x;
      const dy = b.y - k.y;
      const d = Math.hypot(dx, dy);
      const min = PLAYER_R + BALL_R;
      if (d >= min) continue;
      const nx = d > 1e-6 ? dx / d : k.faceX;
      const ny = d > 1e-6 ? dy / d : k.faceY;
      this.touch(k, now < k.dashUntil || k.chargeFrom !== null);
      b.x = k.x + nx * min;
      b.y = k.y + ny * min;
      const rvx = b.vx - k.vx;
      const rvy = b.vy - k.vy;
      const vn = rvx * nx + rvy * ny;
      if (vn < 0) {
        const before = Math.hypot(b.vx, b.vy);
        b.vx -= (1 + BODY_BOUNCE) * vn * nx;
        b.vy -= (1 + BODY_BOUNCE) * vn * ny;
        // A body sends the ball on, but never harder than a tap kick; a fast ball keeps its pace.
        const after = Math.hypot(b.vx, b.vy);
        const most = Math.max(before, BODY_HIT_MAX);
        if (after > most) {
          b.vx *= most / after;
          b.vy *= most / after;
        }
      }
      // Knocked off someone's foot: loose for a moment, so a tackle can win it.
      if (b.heldBy !== null && b.heldBy !== k.id) {
        b.heldBy = null;
        this.looseUntil = now + LOOSE_MS;
      }
    }
    this.capBall();

    this.confineBall(now);

    // Squeezed against the boards: the player gives way, not the ball.
    for (const k of list) {
      if (b.inGoal) break;
      const dx = k.x - b.x;
      const dy = k.y - b.y;
      const d = Math.hypot(dx, dy);
      const min = PLAYER_R + BALL_R;
      if (d >= min || d < 1e-6) continue;
      k.x = b.x + (dx / d) * min;
      k.y = b.y + (dy / d) * min;
      keepInside(k, PLAYER_R, false);
    }

    // A goal: the whole ball over the line, between the posts.
    if (!b.inGoal && Math.abs(b.y - CENTRE.y) < GOAL_HALF) {
      const into: Side | null = b.x + BALL_R < LEFT ? 'left' : b.x - BALL_R > RIGHT ? 'right' : null;
      if (into) {
        b.inGoal = into;
        this.live = false;
        const by = b.lastId ? (this.kickers.get(b.lastId) ?? null) : null;
        this.events.goal(into, by, by !== null && by.side === into);
      }
    }
  }

  /** Who holds the ball at their foot this step: the nearest player charging a kick with a loose, slow ball in reach. */
  private holder(now: number, list: Kicker[]): Kicker | null {
    const b = this.ball;
    if (!this.live || b.inGoal || now < this.looseUntil) return null;
    let best: Kicker | null = null;
    let bestD = Infinity;
    for (const k of list) {
      if (k.chargeFrom === null || now - k.chargeFrom > HOLD_MAX_MS) continue;
      if (now < k.dashUntil || now < k.shovedUntil) continue;
      if (b.clearId === k.id && now < b.clearUntil) continue;
      const d = Math.hypot(b.x - k.x, b.y - k.y);
      if (d > KICK_REACH) continue;
      // Already at this foot, or slow enough to trap.
      const rel = Math.hypot(b.vx - k.vx, b.vy - k.vy);
      if (b.heldBy !== k.id && rel > HOLD_MAX_SPEED) continue;
      if (d < bestD) {
        best = k;
        bestD = d;
      }
    }
    return best;
  }

  private confineBall(now: number): void {
    const b = this.ball;
    const speed = Math.hypot(b.vx, b.vy);
    const behind = b.x < LEFT ? 'left' : b.x > RIGHT ? 'right' : null;
    if (behind || b.inGoal) {
      // In the net: its sides and back.
      const side = b.inGoal ?? behind!;
      const back = side === 'left' ? LEFT - GOAL_DEPTH + BALL_R : RIGHT + GOAL_DEPTH - BALL_R;
      const line = side === 'left' ? LEFT + BALL_R : RIGHT - BALL_R;
      if (side === 'left' ? b.x < back : b.x > back) {
        b.x = back;
        b.vx = -b.vx * NET_BOUNCE;
      }
      // Once in, it stays in.
      if (b.inGoal && (side === 'left' ? b.x > line - BALL_R * 2 : b.x < line + BALL_R * 2)) {
        b.x = side === 'left' ? line - BALL_R * 2 : line + BALL_R * 2;
        b.vx = -b.vx * NET_BOUNCE;
      }
      const lo = CENTRE.y - GOAL_HALF + BALL_R;
      const hi = CENTRE.y + GOAL_HALF - BALL_R;
      if (b.y < lo) {
        b.y = lo;
        b.vy = Math.abs(b.vy) * NET_BOUNCE;
      } else if (b.y > hi) {
        b.y = hi;
        b.vy = -Math.abs(b.vy) * NET_BOUNCE;
      }
      return;
    }

    for (const post of POSTS) {
      const dx = b.x - post.x;
      const dy = b.y - post.y;
      const d = Math.hypot(dx, dy);
      const min = BALL_R + POST_R;
      if (d >= min || d < 1e-6) continue;
      const nx = dx / d;
      const ny = dy / d;
      b.x = post.x + nx * min;
      b.y = post.y + ny * min;
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) {
        b.vx -= (1 + POST_BOUNCE) * vn * nx;
        b.vy -= (1 + POST_BOUNCE) * vn * ny;
        this.bursts.push({ kind: 'post', x: post.x, y: post.y, at: now, power: Math.min(1, speed / 1500) });
        this.events.bounce(-vn, true);
      }
    }

    // Up to two boards at once in a corner.
    for (let pass = 0; pass < 2; pass++) {
      const hit = keepInside(b, BALL_R, true);
      if (!hit) break;
      const vn = b.vx * hit.nx + b.vy * hit.ny;
      if (vn < 0) {
        b.vx -= (1 + BOARD_BOUNCE) * vn * hit.nx;
        b.vy -= (1 + BOARD_BOUNCE) * vn * hit.ny;
        this.events.bounce(-vn, false);
      }
    }
  }
}
