// The feel of every platform game, as named numbers. World units are stage
// pixels at zoom 1; a tile is TILE units; speeds are units a second,
// accelerations units a second squared, times milliseconds.
//
// Used by: every group P game. A game changes the feel in three places, from
// widest to narrowest:
//
//   createWorld(level, { tuning: { runSpeed: 520, wallJump: true } })   // the whole world
//   world.state.tuning.runSpeed += 40;                                  // at run time (a runner speeding up)
//   body.tune = { jumpSpeed: 760, runSpeed: 300 };                      // one body (a heavy player)
//   body.tune = { gravity: 0, drag: 1.5, maxSpeed: 500 };                // a balloon or a diver
//   body.tune = { gravity: 1000, maxFall: 520, maxRise: 520 };           // sinks, and lifts itself (addForce) no faster
//
// Per-body `tune` is read for every field marked (body) below; the others are
// world-wide only.

import type { ContactMode } from './bodies.ts';

/** Default tile size in world units. A level may set its own (`LevelSource.tile`). */
export const TILE = 64;
/** Default body box, width and height (a square, so it fits any gravity direction). */
export const BODY_SIZE = 48;

/** How high a full jump rises, in world units (a little over three tiles). */
export const JUMP_HEIGHT = 3.2 * TILE;
/** How long a full jump takes to reach its top, in ms. */
export const JUMP_APEX_MS = 380;

/**
 * Gravity and take-off speed for a jump of `height` units that peaks after
 * `apexMs`. The usual way to set both: `{ ...jumpFor(4 * TILE, 420) }`.
 */
export function jumpFor(height: number, apexMs: number): { gravity: number; jumpSpeed: number } {
  const t = apexMs / 1000;
  return { gravity: (2 * height) / (t * t), jumpSpeed: (2 * height) / t };
}

const JUMP = jumpFor(JUMP_HEIGHT, JUMP_APEX_MS);
/** Units/s², pulling each body towards its own gravity direction. */
export const GRAVITY = JUMP.gravity;
/** Units/s, straight away from gravity, at take-off. */
export const JUMP_SPEED = JUMP.jumpSpeed;
/** Gravity is this many times stronger while falling or after jump is let go: tight, not floaty. */
export const FALL_GRAVITY = 1.6;
/** The fastest a body falls, units/s. */
export const MAX_FALL = 1300;
/** Share of the upward speed kept when jump is let go early: short taps make short hops. */
export const JUMP_CUT = 0.45;
/** A jump still works this long after running off an edge. */
export const COYOTE_MS = 90;
/** A jump pressed this long before landing still happens on landing. */
export const JUMP_BUFFER_MS = 120;

export const RUN_SPEED = 440;
/** On the ground: speeding up, and slowing down with the stick let go or reversed. */
export const RUN_ACCEL = 4400;
export const RUN_DECEL = 5200;
/** In the air: a little less control than on the ground. */
export const AIR_ACCEL = 2800;
export const AIR_DECEL = 1200;

/** Fastest slide down a wall while pressing into it (wall jumps on). 0 clings. */
export const WALL_SLIDE = 240;
/** A wall jump's speed away from gravity, and away from the wall. */
export const WALL_JUMP_SPEED = 0.92 * JUMP_SPEED;
export const WALL_JUMP_PUSH = 480;
/** After a wall jump the stick cannot pull back towards the wall for this long. */
export const WALL_JUMP_LOCK_MS = 150;

/** A jump that clips a ceiling's corner by up to this much slides past it instead of stopping. */
export const CORNER_SLIP = 12;

/** Fastest a body pushes a box, units/s. Heavier boxes go slower (by mass). */
export const PUSH_SPEED = 170;
/** How fast two overlapping bodies in `soft` contact drift apart, units/s. */
export const SOFT_PUSH = 360;
/** Hazard tiles hurt only this far inside their cell: near misses stay misses. */
export const HAZARD_INSET = 10;
/** Passes of the rope and rod solver each step; more is stiffer with many bodies pulling. */
export const LINK_ITERATIONS = 8;

/** A crumbling tile shakes this long after it is first stood on, then falls away. */
export const CRUMBLE_MS = 450;
export const PLATFORM_SPEED = 140;
/** A moving platform waits this long at each stop. */
export const PLATFORM_WAIT_MS = 600;

export interface Tuning {
  /** (body) Units/s². 0 floats. */
  gravity: number;
  /** (body) Gravity multiplier while falling or after jump is let go. */
  fallGravity: number;
  /**
   * (body) Fastest fall: speed the way gravity pulls (the other way while a
   * zone turns gravity round). It never caps a rise against gravity: that is
   * maxRise, and maxSpeed caps speed in every direction.
   */
  maxFall: number;
  /**
   * (body) Fastest rise against gravity, units/s, after the step's forces: a
   * diver, balloon or jetpack lifting itself tops out here. A jump's take-off
   * is capped too, so jumpers leave it 0. 0: no cap.
   */
  maxRise: number;
  /** (body) Take-off speed of a jump. */
  jumpSpeed: number;
  /** (body) Share of upward speed kept when jump is let go early, 0..1. 1: every jump is full height. */
  jumpCut: number;
  /** (body) */
  coyoteMs: number;
  /** (body) */
  jumpBufferMs: number;
  /** (body) Top speed from `move` = ±1. An auto-runner sets `move` 1 and raises this. */
  runSpeed: number;
  /** (body) */
  runAccel: number;
  /** (body) */
  runDecel: number;
  /** (body) */
  airAccel: number;
  /** (body) */
  airDecel: number;
  /** (body) Wall slides and wall jumps. Off by default: a puzzle must not be climbable by accident. */
  wallJump: boolean;
  /** (body) Fastest slide down a wall while the stick presses into it; needs `wallJump`. 0 clings. */
  wallSlide: number;
  /** (body) */
  wallJumpSpeed: number;
  /** (body) */
  wallJumpPush: number;
  /** (body) */
  wallJumpLockMs: number;
  /** (body) Share of the landing speed bounced back up, 0..1. A bouncy ball. */
  bounce: number;
  /** (body) Speed lost per second everywhere, as a rate (zones add their own). 0: none. */
  drag: number;
  /** (body) Fastest it may go in any direction (the speed, both axes together), units/s. 0: no cap beyond maxFall and maxRise. */
  maxSpeed: number;
  /**
   * (body) Walking (or falling) into a ledge whose top is at most this far above
   * its feet puts it on top: a one-tile step-up for a game with no jump
   * (TILE), or a little ledge mercy for runners (16). 0: none.
   */
  stepUp: number;
  /** (body) */
  cornerSlip: number;
  /** (body) */
  pushSpeed: number;
  /** How two bodies meet when the `contact` hook says nothing: pass through by default. Boxes are `solid` unless the hook says otherwise. */
  bodyContact: ContactMode;
  softPush: number;
  hazardInset: number;
  linkIterations: number;
}

export const DEFAULT_TUNING: Readonly<Tuning> = {
  gravity: GRAVITY,
  fallGravity: FALL_GRAVITY,
  maxFall: MAX_FALL,
  maxRise: 0,
  jumpSpeed: JUMP_SPEED,
  jumpCut: JUMP_CUT,
  coyoteMs: COYOTE_MS,
  jumpBufferMs: JUMP_BUFFER_MS,
  runSpeed: RUN_SPEED,
  runAccel: RUN_ACCEL,
  runDecel: RUN_DECEL,
  airAccel: AIR_ACCEL,
  airDecel: AIR_DECEL,
  wallJump: false,
  wallSlide: WALL_SLIDE,
  wallJumpSpeed: WALL_JUMP_SPEED,
  wallJumpPush: WALL_JUMP_PUSH,
  wallJumpLockMs: WALL_JUMP_LOCK_MS,
  bounce: 0,
  drag: 0,
  maxSpeed: 0,
  stepUp: 0,
  cornerSlip: CORNER_SLIP,
  pushSpeed: PUSH_SPEED,
  bodyContact: 'none',
  softPush: SOFT_PUSH,
  hazardInset: HAZARD_INSET,
  linkIterations: LINK_ITERATIONS,
};
