// Swing Rush's numbers and its pure rules: which ring a hold grabs, whether a
// let-go is great, when a round is over, placements and awards. No ctx and no
// kit world here, so all of it is tested directly.
//
// Units are world units, which are stage pixels: the course is 18 tiles of 60
// high, so the scroll camera shows it at zoom 1 on the 1080-high stage.

import type { PlayerId } from '../../../../shared/protocol.ts';

// ---------------------------------------------------------------------------
// The course's shape
// ---------------------------------------------------------------------------

export const TILE_SIZE = 60;
export const COURSE_ROWS = 18;
/**
 * The tent roof fills rows 0–3, under the score strip; the play space starts
 * here, clear of the strip's second row (y 226 at most).
 */
export const ROOF_BOTTOM = 4 * TILE_SIZE;
/**
 * A score strip cell (points and three hearts), measured on the wall under
 * the four themes, widest: full size, and the small cells from 9 players.
 * For the kit's playArea, which works out how many rows the strip wraps to
 * and where it ends.
 */
export const STRIP_CELL = 272;
export const STRIP_CELL_SMALL = 244;

/** The strip's cell width with this many players: the platform shrinks cells from 9. */
export function stripCell(players: number): number {
  return players > 8 ? STRIP_CELL_SMALL : STRIP_CELL;
}
/** The safety net's line, across the top of row 17, inside the TV-safe area. */
export const NET_Y = 17 * TILE_SIZE;
/** A metre, for the longest-flight award: one tile. */
export const METRE = TILE_SIZE;

// ---------------------------------------------------------------------------
// Tuning (see DESIGN.md). Units/s, units/s², ms.
// ---------------------------------------------------------------------------

export const BODY_SIZE = 52;
/** Avatars as drawn; a size smaller from SMALL_FROM players, so a full pack stays readable. */
export const AVATAR_SIZE = 76;
export const AVATAR_SMALL = 64;
export const SMALL_FROM = 9;

export const GRAVITY = 2400;
export const MAX_FALL = 1400;
export const TOP_SPEED = 1300;
/** On a pedestal you run forward by yourself, easing to this speed. */
export const RUN_SPEED = 320;
export const RUN_EASE = 900;

/** Rings further than this, or not above you, can't be grabbed. */
export const REACH = 400;
/** A ring must be at least this far above your middle. */
export const ABOVE_MIN = 20;
/** A ring this far behind still counts as ahead (you are just past it). */
export const AHEAD_SLACK = 30;
/** Shortest rope; grabbing a ring closer than this leaves the rope slack until it is taut. */
export const ROPE_MIN = 110;
/** Longest rope to swing on: a longer grab reels in to it at REEL_SPEED, so swings pass over the pedestals. */
export const ROPE_MAX = 300;
export const REEL_SPEED = 900;
/** Pressed against a wall on the rope, you climb it this fast, up and over. */
export const CLIMB_SPEED = 360;
/**
 * Grabbing from a pedestal you kick off: the rope is shortened so its arc
 * clears the pedestal by this much, and you set off along the swing at this speed.
 */
export const PEDESTAL_CLEAR = 30;
export const KICK_OFF_SPEED = 850;
/** Each grab of a new ring adds this share of speed. */
/** A grab swings you back only when this much of your speed (0..1) already went back along the swing. */
export const BACK_SWING = 0.3;
export const GRAB_KICK = 1.03;
/** A great release adds this share. */
export const GREAT_BOOST = 1.1;
/** The ring just let go of can't be grabbed again this soon. */
export const REGRAB_MS = 250;

/** A great release: moving forward, this far above level, this fast, after holding this long. */
export const GREAT_MIN_DEG = 20;
export const GREAT_MAX_DEG = 65;
export const GREAT_MIN_SPEED = 500;
export const GREAT_MIN_HOLD_MS = 150;

/** The camera stands still, then scrolls on its own and speeds up. */
export const CAMERA_WAIT_MS = 1500;
export const CAMERA_START = 170;
export const CAMERA_ACCEL = 5;
export const CAMERA_MAX = 560;
/** How far across the view the leader may get before the camera moves on for them. */
export const CAMERA_LEAD = 0.7;

/**
 * The curtain's band at the left of the view, reaching well inside a TV's
 * cropped edge; touching it costs a heart and flicks you forward.
 */
export const CURTAIN_WIDTH = 150;
/** The flick: out past the cloth at once by this much, and forward this much faster than the curtain really moves (up, or down past a low beam). */
export const CURTAIN_CLEAR = 30;
export const CURTAIN_FLICK = 500;
export const CURTAIN_LIFT = 700;
/** Touches closer together than this are one catch: one heart (or bounce), one lift. */
export const CATCH_MS = 300;
/** The curtain stays where it is while the camera waits, then sweeps after the view this much faster than the camera, until it reaches it. */
export const CURTAIN_CHASE = 400;
/** Stuck against something above this height, the curtain pushes you down past it instead of up. */
export const CURTAIN_DOWN_ABOVE = (ROOF_BOTTOM + NET_Y) / 2;
/** The net bounces you up at this speed, and at least this much faster than the camera. */
export const NET_BOUNCE = 1350;
export const NET_PUSH = 150;
/** After a lost heart: you blink, and the net and the curtain cost nothing. */
export const SAFE_MS = 1600;

export const HEARTS = 3;
export const ROUNDS = 3;
export const ROUND_LIMIT_MS = 90_000;
export const STAR_POINTS = 1;
export const WIN_BONUS = 3;
/** A star's catch box, square. */
export const STAR_SIZE = 64;

// ---------------------------------------------------------------------------
// Grabbing and letting go
// ---------------------------------------------------------------------------

export interface RingPoint {
  id: string;
  x: number;
  y: number;
}

export interface Point {
  x: number;
  y: number;
}

/**
 * The ring a hold grabs from `at`: the nearest ring ahead within reach and
 * above, else the nearest within reach and above, else none. `skip` is a ring
 * that can't be grabbed just now (the one just let go of).
 */
export function chooseRing<R extends RingPoint>(at: Point, rings: readonly R[], skip: string | null = null): R | null {
  let ahead: R | null = null;
  let aheadD = Infinity;
  let any: R | null = null;
  let anyD = Infinity;
  for (const r of rings) {
    if (r.id === skip) continue;
    if (r.y > at.y - ABOVE_MIN) continue;
    const dx = r.x - at.x;
    if (Math.abs(dx) > REACH) continue;
    const d = Math.hypot(dx, r.y - at.y);
    if (d > REACH) continue;
    if (d < anyD) {
      any = r;
      anyD = d;
    }
    if (dx >= -AHEAD_SLACK && d < aheadD) {
      ahead = r;
      aheadD = d;
    }
  }
  return ahead ?? any;
}

/** The angle a velocity leaves at, in degrees above level (screen y points down). */
export function launchAngle(vx: number, vy: number): number {
  return (Math.atan2(-vy, vx) * 180) / Math.PI;
}

/** A let-go on the forward upswing: forward, 20°–65° above level, fast enough, held long enough. */
export function isGreatRelease(vx: number, vy: number, heldMs: number): boolean {
  if (vx <= 0 || heldMs < GREAT_MIN_HOLD_MS) return false;
  if (Math.hypot(vx, vy) < GREAT_MIN_SPEED) return false;
  const angle = launchAngle(vx, vy);
  return angle >= GREAT_MIN_DEG && angle <= GREAT_MAX_DEG;
}

/** The way along a rope from `ring` to `body` that goes forward: a unit vector, square to the rope. */
export function forwardAlong(body: Point, ring: Point): { tx: number; ty: number } {
  const dx = body.x - ring.x;
  const dy = body.y - ring.y;
  const d = Math.hypot(dx, dy) || 1;
  // The two ways along the swing are (-dy, dx) and (dy, -dx): take the one that goes forward.
  let tx = -dy / d;
  let ty = dx / d;
  if (tx < 0 || (tx === 0 && ty > 0)) {
    tx = -tx;
    ty = -ty;
  }
  return { tx, ty };
}

/**
 * A grab from a pedestal: the rope's length, short enough that its arc clears
 * the feet, and the velocity of the kick-off, forward along the swing.
 */
export function kickOff(body: Point, ring: Point): { length: number; vx: number; vy: number } {
  const d = Math.hypot(body.x - ring.x, body.y - ring.y);
  const length = Math.max(ROPE_MIN, Math.min(d, body.y - ring.y - PEDESTAL_CLEAR));
  const { tx, ty } = forwardAlong(body, ring);
  return { length, vx: tx * KICK_OFF_SPEED, vy: ty * KICK_OFF_SPEED };
}

/**
 * A grab in the air: all of your speed (times `k`, within TOP_SPEED) turned
 * along the swing, so a grab never stalls you. It goes the way you were
 * already going along the swing, or forward when that is unclear (a drop
 * straight down onto the rope).
 */
export function swingFrom(body: Point, ring: Point, vx: number, vy: number, k: number): { vx: number; vy: number } {
  const v = speedUp(vx, vy, k);
  const speed = Math.hypot(v.vx, v.vy);
  const { tx, ty } = forwardAlong(body, ring);
  const way = v.vx * tx + v.vy * ty < -BACK_SWING * speed ? -1 : 1;
  return { vx: way * tx * speed, vy: way * ty * speed };
}

/** A velocity scaled by `k`, never faster than TOP_SPEED (but never slowed by the cap either). */
export function speedUp(vx: number, vy: number, k: number): { vx: number; vy: number } {
  const speed = Math.hypot(vx, vy);
  if (speed === 0) return { vx, vy };
  const target = Math.max(speed, Math.min(speed * k, TOP_SPEED));
  return { vx: (vx * target) / speed, vy: (vy * target) / speed };
}

/** World units to whole metres, for the award. */
export function metres(units: number): number {
  return Math.round(units / METRE);
}

// ---------------------------------------------------------------------------
// Rounds and the end
// ---------------------------------------------------------------------------

export interface Standing {
  id: PlayerId;
  out: boolean;
  /** Game time it went out; ignored while in. */
  outAt: number;
}

/**
 * Whether the round is over, and who takes the win: null while it goes on.
 * With two or more at the start, it ends when one is left (they win) or none
 * (the last ones out together share it). Alone, it ends when you are out, with
 * nobody to outlast: no winner.
 */
export function roundResult(standing: readonly Standing[], startedWith: number): PlayerId[] | null {
  const left = standing.filter((s) => !s.out);
  if (startedWith <= 1) return left.length === 0 ? [] : null;
  if (left.length === 1) return [left[0]!.id];
  if (left.length > 1) return null;
  if (standing.length === 0) return [];
  const last = Math.max(...standing.map((s) => s.outAt));
  return standing.filter((s) => s.outAt === last).map((s) => s.id);
}

/** Groups by points, best first; equal points share a place. Input order breaks nothing: it only orders a shared place. */
export function placementsByPoints(entries: readonly { id: PlayerId; points: number }[]): PlayerId[][] {
  const ranked = entries.slice().sort((a, b) => b.points - a.points);
  const placements: PlayerId[][] = [];
  let last = Number.NaN;
  for (const e of ranked) {
    if (e.points === last) placements[placements.length - 1]!.push(e.id);
    else placements.push([e.id]);
    last = e.points;
  }
  return placements;
}

/** The entry with the most `value`, earliest first on a tie; none unless above zero. */
export function bestOf<T extends { value: number }>(entries: readonly T[]): T | null {
  let best: T | null = null;
  for (const e of entries) if (e.value > 0 && (!best || e.value > best.value)) best = e;
  return best;
}
