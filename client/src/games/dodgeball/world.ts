// Dodgeball's rules: the court, the players on it, the balls, the benches and
// the catch. No platform calls here: the host feeds it sticks, presses and the
// game clock, and hears back through `WorldEvents`, so the rules can be tested
// on their own (tests/games/dodgeball-world.test.ts).
//
// The catch (DESIGN.md, "Catch timing"). Phone presses reach the TV 50–150 ms
// late and carry no phone time, so a press is judged on when it arrives, with a
// window on both sides of the moment a live ball first touches a player:
//   early side  a press up to `earlyMs` before the touch catches the ball as it lands;
//   late side   a ball that lands uncaught sticks to the player for `lateMs`, and a
//               press arriving in that time still catches it; then they are out.
// A full-charge throw has a narrower window than a tap (and a shorter cue ring).
// The late side is always longer than the worst lag, so a press made on the phone
// at the moment of impact counts at any lag; the early side is short, and a press
// locks Catch for two seconds, so catching is timing, not mashing. The numbers
// are set by simulated players (tests/games/dodgeball-catch.test.ts).

import type { SfxName } from '../../audio/index.ts';
import { STEP_MS, angleDelta, clamp, lerp, separateCircles } from '../../sdk/helpers.ts';

// ---------------------------------------------------------------------------
// Tuning. Stage pixels, seconds and milliseconds.
// ---------------------------------------------------------------------------

/** The playing floor, both halves. The benches sit outside it, left and right. */
export const COURT = { x: 330, y: 205, w: 1260, h: 770 } as const;
export const MID_X = COURT.x + COURT.w / 2;
export const PLAYER_RADIUS = 32;
export const BALL_RADIUS = 16;
export const RUN_SPEED = 380;
/** Speed kept while the mitts are up. */
export const STANCE_SLOW = 0.45;
export const THROW_SPEED_TAP = 950;
export const THROW_SPEED_FULL = 1500;
/** Holding Throw this long is a full charge. Shorter than TAP_MS is a plain tap. */
export const CHARGE_MS = 600;
export const TAP_MS = 150;
/** A throw bends onto the nearest opponent within this angle of where you face. */
export const AIM_ASSIST = (18 * Math.PI) / 180;
/** A ball held this long throws itself. It blinks for the last HOLD_WARN_MS. */
export const HOLD_LIMIT_MS = 6000;
export const HOLD_WARN_MS = 2000;
/** How fast a loose ball slows, px/s². */
export const FRICTION = 1400;
/** Speed a live ball keeps when it hits a wall and goes dead. */
export const DEAD_BOUNCE = 0.35;
/** Speed a loose ball keeps off a wall. */
export const WALL_BOUNCE = 0.5;
/** Speed of a ball bouncing off the player it knocked out. */
export const REBOUND_SPEED = 260;
/** A dropped ball lands this far from the player's centre, out of their reach. */
export const DROP_PX = PLAYER_RADIUS + BALL_RADIUS + 14;

/** Catch window, early side: a tap, and a full charge. */
export const EARLY_TAP_MS = 60;
export const EARLY_FULL_MS = 40;
/**
 * Catch window, late side (how long an uncaught ball sticks before it counts).
 * Over the worst lag (150 ms), so a press on the phone at impact always counts.
 */
export const LATE_TAP_MS = 180;
export const LATE_FULL_MS = 160;
/**
 * The cue ring round a player starts this long before impact. Short: a player
 * pressing as it appears lands about on impact for a tap, and about half the
 * time in the window for a full charge.
 */
export const CUE_TAP_MS = 240;
export const CUE_FULL_MS = 210;
/** How long the mitts are up after a press, and how long a press waits for a ball. */
export const STANCE_MS = EARLY_TAP_MS;
/**
 * Presses are stamped with the game clock at the step before they arrive, up
 * to one step early, so the early side gets one step back. Never less generous.
 */
export const JUDGE_SLACK_MS = STEP_MS;
/** Rounding room for the clock's sums, always in the player's favour. */
const EPS = 1e-6;
/**
 * The phone locks Catch for CATCH_LOCK_MS after a press, the cost of a miss; the
 * host only refuses presses closer than CATCH_GAP_MS, so lag jitter never eats a fair press.
 */
export const CATCH_LOCK_MS = 2000;
export const CATCH_GAP_MS = 1850;

/** From a catch (or the spare) to being back on court. */
export const RETURN_MS = 1200;
/** Balls pass through a player this long after they come back. */
export const SAFE_MS = 1500;
/** Each closing step moves both back walls in by this much. */
export const CLOSE_STEP_PX = 70;
export const CLOSE_STEPS = 4;

/** Balls on court: 3 for 2–4 players, rising to 6 for 10–12. */
export function ballCount(players: number): number {
  return clamp(Math.ceil(players / 2) + 1, 3, 6);
}
/** How charged a throw is, 0 to 1, from how long Throw was held. */
export function chargeOf(heldMs: number): number {
  return clamp((heldMs - TAP_MS) / (CHARGE_MS - TAP_MS), 0, 1);
}
export function throwSpeed(charge: number): number {
  return lerp(THROW_SPEED_TAP, THROW_SPEED_FULL, charge);
}
export function earlyMs(charge: number): number {
  return lerp(EARLY_TAP_MS, EARLY_FULL_MS, charge);
}
export function lateMs(charge: number): number {
  return lerp(LATE_TAP_MS, LATE_FULL_MS, charge);
}
export function cueMs(charge: number): number {
  return lerp(CUE_TAP_MS, CUE_FULL_MS, charge);
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** 0 plays on the left (theme `team-1`), 1 on the right (`team-2`). */
export type Team = 0 | 1;

/** `in` on court; `out` on the bench; `due` on the bench and coming back. */
export type DodgerStatus = 'in' | 'out' | 'due';

export interface Dodger {
  id: string;
  team: Team;
  x: number;
  y: number;
  /** Radians, 0 is right, clockwise. Where a throw goes. */
  facing: number;
  status: DodgerStatus;
  ball: Ball | null;
  /** When the last Catch press the world took arrived. */
  pressAt: number;
  /** That press is still waiting for a ball. */
  pressOpen: boolean;
  safeUntil: number;
  outAt: number;
  /** When a `due` player comes back. */
  backAt: number;
  caughtAt: number;
  thrownAt: number;
  /** Moved this step, for drawing a little bob. */
  moving: boolean;
  /** Their phone has gone (the host says): they stand still and never pick up a ball. */
  asleep: boolean;
}

/** `loose` on the floor (harmless); `held`; `live` in flight; `stuck` on a player, waiting to be caught or count. */
export type BallState = 'loose' | 'held' | 'live' | 'stuck';

export interface Ball {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  state: BallState;
  holder: Dodger | null;
  heldAt: number;
  /** Who threw it, while live or stuck. */
  thrower: Dodger | null;
  /** The thrower's team, while live or stuck. */
  team: Team | null;
  /** How charged the throw was, 0 to 1. */
  charge: number;
  thrownAt: number;
  stuckOn: Dodger | null;
  stuckAt: number;
  /** Where it sits on the player it stuck to, from their centre. */
  ox: number;
  oy: number;
}

export type OutHow = 'hit' | 'caught';

/** A short-lived effect for the renderer. */
export interface Burst {
  kind: 'catch' | 'hit' | 'back' | 'miss';
  x: number;
  y: number;
  at: number;
  team: Team;
}

/** A ball on its way to a player, or stuck on one: the ring drawn round them. */
export interface Cue {
  dodger: Dodger;
  ball: Ball;
  /** Until impact, or until a stuck ball counts. */
  leftMs: number;
  totalMs: number;
  stuck: boolean;
}

export interface WorldEvents {
  /** A player was knocked out: hit by `by`'s throw, or `by` caught their throw. */
  out(dodger: Dodger, by: Dodger | null, how: OutHow): void;
  /** `catcher` caught a ball thrown by `thrower` (null if they have left). */
  caught(catcher: Dodger, thrower: Dodger | null): void;
  /** A player came back from the bench. */
  back(dodger: Dodger): void;
  /** A player started or stopped holding a ball. */
  holding(dodger: Dodger): void;
  /** A Catch press caught nothing. */
  miss(dodger: Dodger): void;
  sound(name: SfxName, dodger?: Dodger | null): void;
}

const BURST_MS = 900;

// ---------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------

export class World {
  readonly dodgers = new Map<string, Dodger>();
  readonly balls: Ball[] = [];
  /** Knocked-out players, in the order they come back. */
  readonly bench: [Dodger[], Dodger[]] = [[], []];
  /** Free returns left this round (the smaller team's spare). */
  spare: [number, number] = [0, 0];
  /** Closing steps taken. */
  closed = 0;
  /** True while the back walls flash before the next step. */
  warning = false;
  readonly bursts: Burst[] = [];
  private nextBall = 1;
  private readonly events: WorldEvents;

  constructor(events: WorldEvents) {
    this.events = events;
  }

  // --- Layout ---

  /** The x of a team's back wall, after closing. */
  backX(team: Team): number {
    return team === 0 ? COURT.x + this.closed * CLOSE_STEP_PX : COURT.x + COURT.w - this.closed * CLOSE_STEP_PX;
  }

  /** Where the `k`th of `count` players of a team lines up at the start. */
  lineUp(team: Team, k: number, count: number): { x: number; y: number } {
    const inward = team === 0 ? 1 : -1;
    return { x: this.backX(team) + inward * 90, y: COURT.y + (COURT.h * (k + 0.5)) / count };
  }

  addDodger(id: string, team: Team, x: number, y: number): Dodger {
    const d: Dodger = {
      id,
      team,
      x,
      y,
      facing: team === 0 ? 0 : Math.PI,
      status: 'in',
      ball: null,
      pressAt: -Infinity,
      pressOpen: false,
      safeUntil: -Infinity,
      outAt: -Infinity,
      backAt: Infinity,
      caughtAt: -Infinity,
      thrownAt: -Infinity,
      moving: false,
      asleep: false,
    };
    this.dodgers.set(id, d);
    return d;
  }

  /** Puts `count` balls on the centre line, spread evenly. */
  addCentreBalls(count: number): void {
    for (let k = 0; k < count; k++) this.addBall(MID_X, COURT.y + (COURT.h * (k + 0.5)) / count);
  }

  addBall(x: number, y: number): Ball {
    const ball: Ball = {
      id: this.nextBall++,
      x,
      y,
      vx: 0,
      vy: 0,
      state: 'loose',
      holder: null,
      heldAt: 0,
      thrower: null,
      team: null,
      charge: 0,
      thrownAt: -Infinity,
      stuckOn: null,
      stuckAt: 0,
      ox: 0,
      oy: 0,
    };
    this.balls.push(ball);
    return ball;
  }

  /** Gives a player a ball outright (tests, and nothing else). */
  give(d: Dodger, ball: Ball, now: number): void {
    this.hold(d, ball, now);
  }

  /** A kicked player: gone from court and bench; anything of theirs drops. */
  removeDodger(id: string): void {
    const d = this.dodgers.get(id);
    if (!d) return;
    this.dropBall(d);
    for (const ball of this.balls) {
      if (ball.stuckOn === d) this.goDead(ball, 0, 0);
      if (ball.thrower === d) ball.thrower = null;
    }
    const bench = this.bench[d.team];
    const at = bench.indexOf(d);
    if (at >= 0) bench.splice(at, 1);
    this.dodgers.delete(id);
  }

  /** Players on court or due back, for a team. Zero loses the round. */
  standing(team: Team): number {
    let n = 0;
    for (const d of this.dodgers.values()) if (d.team === team && d.status !== 'out') n += 1;
    return n;
  }

  // --- Input ---

  /** Steers a player with their stick. */
  move(d: Dodger, sx: number, sy: number, dt: number, now: number): void {
    d.moving = false;
    if (d.status !== 'in') return;
    const mag = Math.hypot(sx, sy);
    if (mag > 0.1) {
      d.facing = Math.atan2(sy, sx);
      d.moving = true;
    }
    const speed = RUN_SPEED * (this.inStance(d, now) ? STANCE_SLOW : 1);
    d.x += sx * speed * dt;
    d.y += sy * speed * dt;
    this.keepInHalf(d);
  }

  /** The mitts are up. */
  inStance(d: Dodger, now: number): boolean {
    return now - d.pressAt < STANCE_MS;
  }

  /**
   * A Catch press arriving at `now`. Catches a ball stuck on the player, or
   * waits up to STANCE_MS for one. False when refused: not on court, or too
   * soon after the last press.
   */
  press(d: Dodger, now: number): boolean {
    if (d.status !== 'in') return false;
    if (now - d.pressAt < CATCH_GAP_MS) return false;
    d.pressAt = now;
    let first: Ball | null = null;
    for (const ball of this.balls) {
      if (ball.state === 'stuck' && ball.stuckOn === d && (!first || ball.stuckAt < first.stuckAt)) first = ball;
    }
    if (first) {
      d.pressOpen = false;
      this.catchBall(first, d, now);
    } else {
      d.pressOpen = true;
    }
    return true;
  }

  /** Throws the ball a player holds; `heldMs` is how long Throw was held. False with empty hands. */
  throwBall(d: Dodger, heldMs: number, now: number): boolean {
    const ball = d.ball;
    if (d.status !== 'in' || !ball) return false;
    const charge = chargeOf(heldMs);
    const angle = this.aim(d);
    const speed = throwSpeed(charge);
    const reach = PLAYER_RADIUS + BALL_RADIUS + 4;
    d.ball = null;
    d.thrownAt = now;
    Object.assign(ball, {
      state: 'live',
      holder: null,
      thrower: d,
      team: d.team,
      charge,
      thrownAt: now,
      x: d.x + Math.cos(angle) * reach,
      y: d.y + Math.sin(angle) * reach,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
    } satisfies Partial<Ball>);
    this.events.holding(d);
    this.events.sound('throw', d);
    return true;
  }

  /** Where a throw from this player would go: their facing, bent onto the nearest opponent within AIM_ASSIST. */
  aim(d: Dodger): number {
    let best: Dodger | null = null;
    let bestDist = Infinity;
    for (const o of this.dodgers.values()) {
      if (o.team === d.team || o.status !== 'in') continue;
      const bearing = Math.atan2(o.y - d.y, o.x - d.x);
      if (Math.abs(angleDelta(d.facing, bearing)) > AIM_ASSIST) continue;
      const dist = Math.hypot(o.x - d.x, o.y - d.y);
      if (dist < bestDist) {
        best = o;
        bestDist = dist;
      }
    }
    return best ? Math.atan2(best.y - d.y, best.x - d.x) : d.facing;
  }

  /**
   * Drops a held ball just out of the player's reach: behind them, or, if a wall
   * or the centre line is in the way, toward the middle of their half.
   */
  dropBall(d: Dodger): void {
    const ball = d.ball;
    if (!ball) return;
    d.ball = null;
    ball.state = 'loose';
    ball.holder = null;
    let angle = d.facing + Math.PI;
    const spot = (a: number) => ({ x: d.x + Math.cos(a) * DROP_PX, y: d.y + Math.sin(a) * DROP_PX });
    const behind = spot(angle);
    const inside = (p: { x: number; y: number }): boolean =>
      p.x >= this.backX(0) + BALL_RADIUS &&
      p.x <= this.backX(1) - BALL_RADIUS &&
      p.y >= COURT.y + BALL_RADIUS &&
      p.y <= COURT.y + COURT.h - BALL_RADIUS &&
      (d.team === 0 ? p.x <= MID_X - BALL_RADIUS : p.x >= MID_X + BALL_RADIUS);
    if (!inside(behind)) {
      const cx = (this.backX(d.team) + MID_X) / 2;
      const cy = COURT.y + COURT.h / 2;
      if (Math.hypot(cx - d.x, cy - d.y) > 1) angle = Math.atan2(cy - d.y, cx - d.x);
    }
    const at = spot(angle);
    ball.x = at.x;
    ball.y = at.y;
    ball.vx = Math.cos(angle) * 120;
    ball.vy = Math.sin(angle) * 120;
    this.keepBallIn(ball);
    if (d.status === 'in') this.events.holding(d);
  }

  // --- The clock ---

  step(dt: number, now: number): void {
    // Back from the bench.
    for (const d of this.dodgers.values()) {
      if (d.status === 'due' && now >= d.backAt) this.comeBack(d, now);
    }

    // Teammates don't stand on each other. The centre line keeps the teams apart.
    const list = [...this.dodgers.values()].filter((d) => d.status === 'in');
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const b = list[j]!;
        if (a.team !== b.team) continue;
        const ca = { x: a.x, y: a.y, r: PLAYER_RADIUS };
        const cb = { x: b.x, y: b.y, r: PLAYER_RADIUS };
        if (!separateCircles(ca, cb)) continue;
        a.x = ca.x;
        a.y = ca.y;
        b.x = cb.x;
        b.y = cb.y;
        this.keepInHalf(a);
        this.keepInHalf(b);
      }
    }

    // Held balls ride along; one held too long throws itself.
    for (const d of list) {
      const ball = d.ball;
      if (!ball) continue;
      if (now - ball.heldAt >= HOLD_LIMIT_MS) this.throwBall(d, 0, now);
      else this.placeHeld(d, ball);
    }

    // Balls in flight and on the floor, in small steps so a fast one never skips a player.
    const subs = 3;
    for (let s = 0; s < subs; s++) {
      for (const ball of this.balls) {
        if (ball.state === 'live') this.flyLive(ball, dt / subs, now);
        else if (ball.state === 'loose') this.roll(ball, dt / subs);
      }
    }

    // Stuck balls follow their player, and count once their time is up.
    for (const ball of this.balls) {
      if (ball.state !== 'stuck' || !ball.stuckOn) continue;
      const d = ball.stuckOn;
      ball.x = d.x + ball.ox;
      ball.y = d.y + ball.oy;
      if (now - ball.stuckAt > lateMs(ball.charge) + EPS) this.landHit(ball, d, now);
    }

    // Walk over a loose ball on your side to pick it up. Not in your sleep.
    for (const d of this.dodgers.values()) {
      if (d.status !== 'in' || d.ball || d.asleep) continue;
      for (const ball of this.balls) {
        if (ball.state !== 'loose') continue;
        if (d.team === 0 ? ball.x > MID_X + BALL_RADIUS : ball.x < MID_X - BALL_RADIUS) continue;
        const reach = PLAYER_RADIUS + BALL_RADIUS;
        if ((ball.x - d.x) ** 2 + (ball.y - d.y) ** 2 >= reach * reach) continue;
        this.hold(d, ball, now);
        this.events.sound('pickup', d);
        break;
      }
    }

    // A press that waited its whole stance for a ball is a miss.
    for (const d of this.dodgers.values()) {
      if (!d.pressOpen || now - d.pressAt <= STANCE_MS + JUDGE_SLACK_MS + EPS) continue;
      d.pressOpen = false;
      if (d.status !== 'in') continue;
      this.bursts.push({ kind: 'miss', x: d.x, y: d.y, at: now, team: d.team });
      this.events.miss(d);
    }

    for (let i = this.bursts.length - 1; i >= 0; i--) if (now - this.bursts[i]!.at > BURST_MS) this.bursts.splice(i, 1);
  }

  /** Moves both back walls in one step. Players and balls behind them are pushed in. */
  closeStep(): void {
    if (this.closed >= CLOSE_STEPS) return;
    this.closed += 1;
    this.warning = false;
    for (const d of this.dodgers.values()) if (d.status === 'in') this.keepInHalf(d);
    for (const ball of this.balls) {
      if (ball.state === 'held' && ball.holder) this.placeHeld(ball.holder, ball);
      else this.keepBallIn(ball);
    }
  }

  /** Rings to draw: balls on their way to a player within their cue time, and balls stuck on one. */
  cues(now: number): Cue[] {
    const out: Cue[] = [];
    for (const ball of this.balls) {
      if (ball.state === 'stuck' && ball.stuckOn) {
        const total = lateMs(ball.charge);
        out.push({ dodger: ball.stuckOn, ball, leftMs: Math.max(0, total - (now - ball.stuckAt)), totalMs: total, stuck: true });
        continue;
      }
      if (ball.state !== 'live') continue;
      const total = cueMs(ball.charge);
      const wall = this.timeToWall(ball);
      for (const d of this.dodgers.values()) {
        if (d.status !== 'in' || d.team === ball.team || now < d.safeUntil) continue;
        const t = timeToTouch(ball, d);
        if (t === null || t > wall) continue;
        const left = t * 1000;
        if (left <= total) out.push({ dodger: d, ball, leftMs: left, totalMs: total, stuck: false });
      }
    }
    return out;
  }

  // --- Inside ---

  private hold(d: Dodger, ball: Ball, now: number): void {
    ball.state = 'held';
    ball.holder = d;
    ball.heldAt = now;
    ball.thrower = null;
    ball.team = null;
    ball.stuckOn = null;
    ball.vx = 0;
    ball.vy = 0;
    d.ball = ball;
    this.placeHeld(d, ball);
    this.events.holding(d);
  }

  private placeHeld(d: Dodger, ball: Ball): void {
    const side = d.facing + (d.team === 0 ? 0.9 : -0.9);
    ball.x = d.x + Math.cos(side) * (PLAYER_RADIUS + 4);
    ball.y = d.y + Math.sin(side) * (PLAYER_RADIUS + 4);
  }

  private flyLive(ball: Ball, dt: number, now: number): void {
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    // A wall ends it: it goes dead and rolls.
    const left = this.backX(0) + BALL_RADIUS;
    const right = this.backX(1) - BALL_RADIUS;
    const top = COURT.y + BALL_RADIUS;
    const bottom = COURT.y + COURT.h - BALL_RADIUS;
    let nx = 0;
    let ny = 0;
    if (ball.x < left) nx = 1;
    else if (ball.x > right) nx = -1;
    if (ball.y < top) ny = 1;
    else if (ball.y > bottom) ny = -1;
    if (nx !== 0 || ny !== 0) {
      ball.x = clamp(ball.x, left, right);
      ball.y = clamp(ball.y, top, bottom);
      const vx = nx !== 0 ? -ball.vx : ball.vx;
      const vy = ny !== 0 ? -ball.vy : ball.vy;
      this.goDead(ball, vx * DEAD_BOUNCE, vy * DEAD_BOUNCE);
      this.events.sound('bounce');
      return;
    }
    // Reaching an opponent: caught, or it sticks and waits for a late press.
    for (const d of this.dodgers.values()) {
      if (d.status !== 'in' || d.team === ball.team || now < d.safeUntil) continue;
      const reach = PLAYER_RADIUS + BALL_RADIUS;
      if ((ball.x - d.x) ** 2 + (ball.y - d.y) ** 2 >= reach * reach) continue;
      this.touch(ball, d, now);
      return;
    }
  }

  private touch(ball: Ball, d: Dodger, now: number): void {
    if (d.pressOpen && now - d.pressAt <= earlyMs(ball.charge) + JUDGE_SLACK_MS + EPS) {
      d.pressOpen = false;
      this.catchBall(ball, d, now);
      return;
    }
    const speed = Math.hypot(ball.vx, ball.vy) || 1;
    const sit = PLAYER_RADIUS + BALL_RADIUS * 0.35;
    ball.state = 'stuck';
    ball.stuckOn = d;
    ball.stuckAt = now;
    ball.ox = (-ball.vx / speed) * sit;
    ball.oy = (-ball.vy / speed) * sit;
    ball.x = d.x + ball.ox;
    ball.y = d.y + ball.oy;
  }

  private catchBall(ball: Ball, d: Dodger, now: number): void {
    const thrower = ball.thrower && this.dodgers.has(ball.thrower.id) ? ball.thrower : null;
    // Hands full: the ball you held drops, and you keep the one you caught.
    if (d.ball) this.dropBall(d);
    d.caughtAt = now;
    this.hold(d, ball, now);
    this.bursts.push({ kind: 'catch', x: d.x, y: d.y, at: now, team: d.team });
    this.events.sound('score', d);
    this.events.caught(d, thrower);
    if (thrower && thrower.status === 'in') this.knockOut(thrower, d, 'caught', now);
    // The catcher's first benched teammate comes back.
    const next = this.bench[d.team].find((b) => b.status === 'out');
    if (next) {
      next.status = 'due';
      next.backAt = now + RETURN_MS;
    }
  }

  private landHit(ball: Ball, d: Dodger, now: number): void {
    const thrower = ball.thrower && this.dodgers.has(ball.thrower.id) ? ball.thrower : null;
    const len = Math.hypot(ball.ox, ball.oy) || 1;
    this.goDead(ball, (ball.ox / len) * REBOUND_SPEED, (ball.oy / len) * REBOUND_SPEED);
    this.events.sound('hit', d);
    this.knockOut(d, thrower, 'hit', now);
  }

  private knockOut(d: Dodger, by: Dodger | null, how: OutHow, now: number): void {
    if (d.status !== 'in') return;
    this.dropBall(d);
    d.status = 'out';
    d.outAt = now;
    d.pressOpen = false;
    d.moving = false;
    for (const ball of this.balls) if (ball.state === 'stuck' && ball.stuckOn === d) this.goDead(ball, ball.ox * 4, ball.oy * 4);
    this.bench[d.team].push(d);
    this.bursts.push({ kind: 'hit', x: d.x, y: d.y, at: now, team: d.team });
    // The smaller team's spare: its first player out comes straight back.
    if (this.spare[d.team] > 0) {
      this.spare[d.team] -= 1;
      d.status = 'due';
      d.backAt = now + RETURN_MS;
    }
    this.events.out(d, by, how);
  }

  private comeBack(d: Dodger, now: number): void {
    const bench = this.bench[d.team];
    const at = bench.indexOf(d);
    if (at >= 0) bench.splice(at, 1);
    d.status = 'in';
    d.backAt = Infinity;
    d.safeUntil = now + SAFE_MS;
    d.pressAt = -Infinity;
    d.pressOpen = false;
    d.facing = d.team === 0 ? 0 : Math.PI;
    d.x = this.backX(d.team) + (d.team === 0 ? 1 : -1) * (PLAYER_RADIUS + 24);
    d.y = COURT.y + COURT.h / 2;
    this.keepInHalf(d);
    this.bursts.push({ kind: 'back', x: d.x, y: d.y, at: now, team: d.team });
    this.events.back(d);
  }

  private goDead(ball: Ball, vx: number, vy: number): void {
    ball.state = 'loose';
    ball.holder = null;
    ball.stuckOn = null;
    ball.thrower = null;
    ball.team = null;
    ball.vx = vx;
    ball.vy = vy;
    this.keepBallIn(ball);
  }

  private roll(ball: Ball, dt: number): void {
    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed < 1) {
      ball.vx = 0;
      ball.vy = 0;
      return;
    }
    const slower = Math.max(0, speed - FRICTION * dt) / speed;
    ball.vx *= slower;
    ball.vy *= slower;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    const left = this.backX(0) + BALL_RADIUS;
    const right = this.backX(1) - BALL_RADIUS;
    const top = COURT.y + BALL_RADIUS;
    const bottom = COURT.y + COURT.h - BALL_RADIUS;
    if (ball.x < left || ball.x > right) {
      ball.x = clamp(ball.x, left, right);
      ball.vx = -ball.vx * WALL_BOUNCE;
    }
    if (ball.y < top || ball.y > bottom) {
      ball.y = clamp(ball.y, top, bottom);
      ball.vy = -ball.vy * WALL_BOUNCE;
    }
  }

  private keepBallIn(ball: Ball): void {
    ball.x = clamp(ball.x, this.backX(0) + BALL_RADIUS, this.backX(1) - BALL_RADIUS);
    ball.y = clamp(ball.y, COURT.y + BALL_RADIUS, COURT.y + COURT.h - BALL_RADIUS);
  }

  private keepInHalf(d: Dodger): void {
    const lo = d.team === 0 ? this.backX(0) + PLAYER_RADIUS : MID_X + PLAYER_RADIUS;
    const hi = d.team === 0 ? MID_X - PLAYER_RADIUS : this.backX(1) - PLAYER_RADIUS;
    d.x = clamp(d.x, lo, hi);
    d.y = clamp(d.y, COURT.y + PLAYER_RADIUS, COURT.y + COURT.h - PLAYER_RADIUS);
  }

  /** Seconds until a live ball reaches a wall. */
  private timeToWall(ball: Ball): number {
    const left = this.backX(0) + BALL_RADIUS;
    const right = this.backX(1) - BALL_RADIUS;
    const top = COURT.y + BALL_RADIUS;
    const bottom = COURT.y + COURT.h - BALL_RADIUS;
    const tx = ball.vx > 0 ? (right - ball.x) / ball.vx : ball.vx < 0 ? (left - ball.x) / ball.vx : Infinity;
    const ty = ball.vy > 0 ? (bottom - ball.y) / ball.vy : ball.vy < 0 ? (top - ball.y) / ball.vy : Infinity;
    return Math.min(tx, ty);
  }
}

/** Seconds until a ball, flying straight, first touches a standing player; null if it never does. */
export function timeToTouch(ball: { x: number; y: number; vx: number; vy: number }, d: { x: number; y: number }): number | null {
  const px = d.x - ball.x;
  const py = d.y - ball.y;
  const r = PLAYER_RADIUS + BALL_RADIUS;
  const vv = ball.vx * ball.vx + ball.vy * ball.vy;
  if (vv < 1e-9) return null;
  const pv = px * ball.vx + py * ball.vy;
  const pp = px * px + py * py - r * r;
  if (pp <= 0) return 0;
  const disc = pv * pv - vv * pp;
  if (disc < 0 || pv <= 0) return null;
  return (pv - Math.sqrt(disc)) / vv;
}
