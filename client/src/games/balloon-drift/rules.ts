// Balloon Drift's rules that need no world: the tuning, how a balloon floats,
// steers and puffs, the pace of a round, and the scoring. Plain functions, so
// the tests can check them exactly. Stage pixels and seconds unless named ms.

import type { PlayerId } from '../../../../shared/protocol.ts';
import { TAU, clamp } from '../../sdk/helpers.ts';

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------

export const ROUNDS = 3;
/** Sections between the pad and the sky, by round. */
export const SECTIONS_PER_ROUND = [7, 8, 9] as const;
/** How fast the view climbs, by round, units/s. */
export const PACE = [150, 175, 200] as const;
/** The pace eases in over this long after a round starts. */
export const PACE_EASE_MS = 1500;
/** With two or more starting and one balloon left, the view climbs this much faster. */
export const LAST_ONE_PACE = 1.15;

/** Where a balloon's centre settles, in stage y. */
export const CRUISE_Y = 640;
/** Below cruising height it rises back at up to this much faster than the view, units/s. */
export const RECOVER_UP = 110;
/** Above it (after a Puff) it sinks back at up to this much slower than the view. */
export const RECOVER_DOWN = 70;
/** Units/s of recovery per unit away from cruising height. */
export const RECOVER_RATE = 1.2;
/** How quickly the vertical speed follows its target, per second. */
export const VERTICAL_RATE = 3;
/** The bob: this far up and down, once every BOB_MS. */
export const BOB_PX = 10;
export const BOB_MS = 2200;

/** Puff: upward speed added, and speed along the stick. */
export const PUFF_UP = 520;
export const PUFF_ALONG = 300;
/** The phone's cooldown ring. */
export const PUFF_COOLDOWN_MS = 2000;
/** The game's own check is a little kinder, so a press the phone allowed is never lost to lag. */
export const PUFF_ACCEPT_MS = 1850;

/** Top steering speed, and how quickly the sideways speed follows the stick, per second. */
export const STEER_SPEED = 440;
export const STEER_RATE = 3.2;

/**
 * Balloons are held at least this far below the top of the view, and under
 * the score strip when it wraps to more rows (the kit's playArea, drift.ts).
 */
export const CEILING = 200;
/** The thorns reach this far up from the bottom of the view. */
export const THORN_REACH = 80;

/** The balloon's box: envelope, ropes, basket and rider. */
export const BODY_W = 82;
export const BODY_H = 172;

/** Bumps: share of the closing speed each balloon is pushed apart by, and the least push. */
export const BUMP_SHARE = 0.6;
export const BUMP_MIN = 140;
/** A bump this hard or harder makes a sound. */
export const BUMP_LOUD = 260;

/** Bird speeds by tier (1 Breeze, 2 Gusty, 3 Storm), units/s. */
export const BIRD_SPEED = [180, 230, 280] as const;
/** A swooping bird rises and falls this far, once every SWOOP_MS. */
export const SWOOP_PX = 64;
export const SWOOP_MS = 1800;

export const POINTS = { section: 1, star: 1, sky: 3 } as const;

/** After a round ends, before the next round's card. */
export const BREAK_MS = 2600;
/** The view stops when the finish line is this far down the screen; everyone still up has made it. */
export const FINISH_STOP_Y = 700;
/** Balloons that made it rise away at this speed. */
export const SKY_RISE = 520;

// ---------------------------------------------------------------------------
// Pace
// ---------------------------------------------------------------------------

/**
 * How fast the view climbs `ms` into round `round` (1-based). `lastOne`: two
 * or more started and one balloon is left.
 */
export function paceAt(round: number, ms: number, lastOne: boolean): number {
  const base = PACE[clamp(round, 1, ROUNDS) - 1]!;
  const ease = clamp(ms / PACE_EASE_MS, 0, 1);
  const eased = ease * ease * (3 - 2 * ease);
  return base * eased * (lastOne ? LAST_ONE_PACE : 1);
}

// ---------------------------------------------------------------------------
// Floating and steering
// ---------------------------------------------------------------------------

export interface Velocity {
  vx: number;
  vy: number;
}

/**
 * The velocity a balloon should have after a step of `dt` seconds.
 *   stick    the stick's x, -1..1
 *   screenY  the balloon's centre in stage y (its world y less the view's top)
 *   pace     how fast the view is climbing now, units/s
 *   ms       the game clock, for the bob; `phase` spreads the bobs apart
 * World y points down, so floating up is a negative vy.
 */
export function floatVelocity(v: Velocity, stick: number, screenY: number, pace: number, ms: number, phase: number, dt: number): Velocity {
  const steer = 1 - Math.exp(-STEER_RATE * dt);
  const vx = v.vx + (clamp(stick, -1, 1) * STEER_SPEED - v.vx) * steer;

  // Below cruising height: rise back faster than the view. Above it: sink back.
  const rise = clamp((screenY - CRUISE_Y) * RECOVER_RATE, -RECOVER_DOWN, RECOVER_UP);
  const w = TAU / (BOB_MS / 1000);
  const bob = BOB_PX * w * Math.cos(w * (ms / 1000) + phase);
  const target = -pace - rise + bob;
  const vy = v.vy + (target - v.vy) * (1 - Math.exp(-VERTICAL_RATE * dt));
  return { vx, vy };
}

/** A Puff: a burst up, and along the stick. */
export function puffVelocity(v: Velocity, stick: number): Velocity {
  return { vx: v.vx + clamp(stick, -1, 1) * PUFF_ALONG, vy: v.vy - PUFF_UP };
}

/** May a Puff go now? `last` is the game time of the last one (or -Infinity). */
export function canPuff(now: number, last: number): boolean {
  return now - last >= PUFF_ACCEPT_MS;
}

/**
 * Two balloons start touching: the push each gets along the line between
 * them, `a` away from `b`. `nx, ny` is the unit vector from a to b.
 */
export function bumpPush(a: Velocity, b: Velocity, nx: number, ny: number): { push: number; closing: number } {
  const closing = Math.max(0, (a.vx - b.vx) * nx + (a.vy - b.vy) * ny);
  return { push: Math.max(BUMP_MIN, BUMP_SHARE * closing), closing };
}

// ---------------------------------------------------------------------------
// Birds
// ---------------------------------------------------------------------------

/**
 * Where a bird is `ms` after it set off: back and forth between `min` and `max`
 * (its centre), starting at `x0` heading `dir`. A swooper also rises and falls.
 */
export function birdAt(
  bird: { x0: number; y0: number; min: number; max: number; dir: 1 | -1; speed: number; swoop: boolean },
  ms: number,
): { x: number; y: number; dir: 1 | -1 } {
  const span = bird.max - bird.min;
  const y = bird.swoop ? bird.y0 + SWOOP_PX * Math.sin((TAU * ms) / SWOOP_MS) : bird.y0;
  if (span <= 0) return { x: bird.min, y, dir: bird.dir };
  // Distance travelled along an unfolded line: 0..span going right, span..2span coming back.
  const start = bird.dir === 1 ? bird.x0 - bird.min : 2 * span - (bird.x0 - bird.min);
  const d = (((start + (bird.speed * ms) / 1000) % (2 * span)) + 2 * span) % (2 * span);
  return d <= span ? { x: bird.min + d, y, dir: 1 } : { x: bird.min + 2 * span - d, y, dir: -1 };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/** Groups of player ids, best first; equal points share a place. */
export function placementsByPoints(entries: readonly { id: PlayerId; points: number; seat: number }[]): PlayerId[][] {
  const ranked = entries.slice().sort((a, b) => b.points - a.points || a.seat - b.seat);
  const out: PlayerId[][] = [];
  let last = Number.NaN;
  for (const e of ranked) {
    if (e.points === last) out[out.length - 1]!.push(e.id);
    else out.push([e.id]);
    last = e.points;
  }
  return out;
}

export interface AwardEntry {
  id: PlayerId;
  seat: number;
  stars: number;
  summits: number;
}

/** "Most stars" and "Most summits", each to the leader (first seat on a tie), only when above zero. */
export function awardsFor(entries: readonly AwardEntry[]): { playerId: PlayerId; title: string; value: string }[] {
  const awards: { playerId: PlayerId; title: string; value: string }[] = [];
  const best = (key: 'stars' | 'summits'): AwardEntry | undefined =>
    entries.slice().sort((a, b) => b[key] - a[key] || a.seat - b.seat)[0];
  const stars = best('stars');
  if (stars && stars.stars > 0) awards.push({ playerId: stars.id, title: 'Most stars', value: String(stars.stars) });
  const summits = best('summits');
  if (summits && summits.summits > 0) awards.push({ playerId: summits.id, title: 'Most summits', value: String(summits.summits) });
  return awards;
}
