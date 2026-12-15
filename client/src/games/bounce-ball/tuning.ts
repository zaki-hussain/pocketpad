// Bounce Ball's feel, as named numbers, and the leap a charge gives. World
// units are stage pixels at zoom 1 (a tile is TILE, 64); speeds are units a
// second, times milliseconds. No ctx here: the rules and the tests share it.

import { TILE } from '../_platform-kit/index.ts';

export const ROUNDS = 3;
export const HEARTS = 3;
/** Points for the last ball bouncing (shared when several go together, or at the cap). */
export const WIN_BONUS = 3;
/** No round runs longer: everyone still in shares the round bonus. */
export const ROUND_CAP_MS = 75_000;
/** The shared timer shows on the TV for the round's last stretch. */
export const TIMER_SHOW_MS = 15_000;
/** Pause between a round's end and the next round's card. */
export const BREAK_MS = 2600;
/**
 * A score strip cell (points and three hearts), widest theme, with two-digit
 * points: full size, and the small cells from 9 players; and how much wider
 * each further digit makes it. For the kit's playArea, which works out how many
 * rows the strip wraps to.
 */
export const STRIP_CELL = { full: 272, small: 244, digitFull: 27, digitSmall: 22 } as const;
/** More points than one round can give a ball (a slab a leap, and the bonus): when to make room for three digits. */
export const ROUND_POINTS_MOST = 45;

// --- The ball ---------------------------------------------------------------

/** The ball's box: a square inside a tile, so it drops through one-tile gaps. */
export const BALL_SIZE = 52;
/** The avatar drawn on it. */
export const AVATAR_SIZE = 84;
/** Units/s². The same going up and coming down, so a leap is a plain arc. */
export const GRAVITY = 2600;
export const MAX_FALL = 1500;

/** Holding this long is a full charge; longer stays full. */
export const FULL_CHARGE_MS = 800;
/** A release this soon after the ground went (a slab dropped mid-charge) still leaps. */
export const LATE_RELEASE_MS = 150;
/** Leap length on level ground, from a tap to a full charge. */
export const LEAP_MIN = 1 * TILE;
export const LEAP_MAX = 8 * TILE;
/** Height of the arc's top above the take-off, from a tap to a full charge. */
export const PEAK_MIN = 1 * TILE;
export const PEAK_MAX = 3.5 * TILE;

/** Landing on a head bounces you only from a real fall, faster than this. */
export const BOING_MIN = 400;
/** Share of the fall speed a boing sends you back up with. */
export const BOING_KEEP = 0.75;
/** A boing never sends you up slower than this. */
export const BOING_LEAST = 520;
/** Share of the speed kept bouncing off the right edge's bumper, and off a slab's side. */
export const BUMPER_KEEP = 0.6;
export const SIDE_KEEP = 0.5;

// --- Falling and coming back ---------------------------------------------------

/** After falling out of sight, this long before dropping back in. */
export const RESPAWN_DELAY_MS = 700;
/** The bubble pad you drop back in on lasts this long. */
export const PAD_MS = 2500;
/** After dropping back in: see-through, and nobody lands on your head. */
export const SAFE_MS = 1500;
/**
 * Bubble pads go in the left third of the view: the first free spot, lowest row
 * first, from this share across back towards the edge, PAD_SPOTS side by side
 * PAD_GAP pad widths apart. With every spot taken, a ball waits its turn.
 */
export const PAD_ACROSS = 0.33;
export const PAD_ROWS: readonly number[] = [9, 7, 5];
export const PAD_SPOTS = 3;
export const PAD_GAP = 1.3;
export const PAD_TILES = 2;

// --- The course ----------------------------------------------------------------

/** The view's speed at GO, gained per second, and the most. */
export const SCROLL_START = 80;
export const SCROLL_ACCEL = 2;
export const SCROLL_MAX = 200;
/**
 * The view also keeps up with the front ball once it is this far across, so a
 * quick player sets the pace instead of waiting at the bumper on a crumbling slab.
 */
export const SCROLL_LEAD = 0.62;
/**
 * The view never moves on faster than this (units/s), so it glides after a
 * ball out in front instead of jumping. Above the fastest leap's speed.
 */
export const CATCH_UP_MAX = 720;
/** The view's trailing edge pushes balls this far inside it, so a pushed ball is drawn whole. */
export const EDGE_BACK = TILE / 2;
/** Slabs shake this long once landed on, by tier (easy, medium, hard), then drop. */
export const CRUMBLE_MS = { a: 1400, b: 1150, c: 900 } as const;
/** Shelves (the upper tier) shake this long. */
export const SHELF_CRUMBLE_MS = 1150;
/** A dropped slab grows back this long after. */
export const REGROW_MS = 3000;
/** The start ledges hold this long after GO, then shake and drop. */
export const START_HOLD_MS = 3000;
export const START_CRUMBLE_MS = 1400;
/** From this many players, every course piece adds its upper tier. */
export const UPPER_TIER_FROM = 5;

// --- Leaps ---------------------------------------------------------------------

export interface Leap {
  /** Take-off speed: forwards, and upwards (positive). */
  vx: number;
  vy: number;
  /** Length on level ground and height of the top, world units. */
  range: number;
  peak: number;
  /** Time in the air on level ground, ms. */
  airMs: number;
}

/** 0..1 from how long the ball was held squashed. */
export function chargeOf(heldMs: number): number {
  if (!(heldMs > 0)) return 0;
  return Math.min(1, heldMs / FULL_CHARGE_MS);
}

/** The leap a charge gives. Length and height both grow evenly with the charge. */
export function leapFor(charge: number): Leap {
  const c = Math.min(1, Math.max(0, charge));
  const range = LEAP_MIN + (LEAP_MAX - LEAP_MIN) * c;
  const peak = PEAK_MIN + (PEAK_MAX - PEAK_MIN) * c;
  const vy = Math.sqrt(2 * GRAVITY * peak);
  const air = (2 * vy) / GRAVITY;
  return { vx: range / air, vy, range, peak, airMs: air * 1000 };
}

/** Where a leap is `ms` after take-off, from the take-off point; y down. */
export function arcAt(leap: Leap, ms: number): { x: number; y: number } {
  const t = ms / 1000;
  return { x: leap.vx * t, y: -leap.vy * t + 0.5 * GRAVITY * t * t };
}

/** The view's speed `ms` after GO. */
export function scrollSpeedAt(ms: number): number {
  return Math.min(SCROLL_MAX, SCROLL_START + (SCROLL_ACCEL * ms) / 1000);
}

/**
 * The fastest a ball can get along, units/s: full leaps one after another, with
 * some spare for boings. The view follows the leader, so a course must be at
 * least this long for a whole round.
 */
export function fastestPace(): number {
  const full = leapFor(1);
  return (1.2 * full.range) / ((FULL_CHARGE_MS + full.airMs) / 1000);
}

/** How far the view has moved `ms` after GO. */
export function scrollDistanceAt(ms: number): number {
  const t = ms / 1000;
  const rampS = (SCROLL_MAX - SCROLL_START) / SCROLL_ACCEL;
  if (t <= rampS) return SCROLL_START * t + 0.5 * SCROLL_ACCEL * t * t;
  return SCROLL_START * rampS + 0.5 * SCROLL_ACCEL * rampS * rampS + SCROLL_MAX * (t - rampS);
}
