// A runner on the platform kit: its body's feel, and the hop that turns into a
// leap. The kit jumps the body; this only decides when a press is still held
// long enough to become a leap, and how hard to push it then. No ctx, so the
// chunk tests drive runners with exactly these rules.
//
// Hop and leap are fixed sizes. A press asks the kit for a jump (with its
// coyote time and jump buffer), and the jump is always a hop: the kit's jump
// cut is off (jumpCut 1, and jumpHeld stays true so it never sees a release).
// If the press is still held HOLD_MS later, while the hop is young and still
// rising, the body is pushed up again so that its jump peaks LEAP_HEIGHT above
// where it took off, whenever the upgrade lands. A nervous tap is a hop.

import type { Body, Tuning } from '../_platform-kit/index.ts';
import { jumpFor, launch, requestJump } from '../_platform-kit/index.ts';
import { TILE } from './skyline.ts';

/** The body's box, stage pixels. The avatar is drawn a little bigger. */
export const BODY_W = 44;
export const BODY_H = 56;
/** A hop peaks this high above take-off, this long after it. */
export const HOP_HEIGHT = 1.7 * TILE;
export const HOP_APEX_MS = 260;
/** A leap peaks this high above take-off. */
export const LEAP_HEIGHT = 3.5 * TILE;
/** A press still held this long becomes a leap. */
export const HOLD_MS = 120;
/** ...if its hop took off no longer ago than this. */
export const LEAP_WINDOW_MS = 220;
/** Gravity is this much stronger on the way down: landings feel firm. */
export const FALL_GRAVITY = 1.2;

const HOP = jumpFor(HOP_HEIGHT, HOP_APEX_MS);

/** The world's tuning for a skyline of runners. `runSpeed` is set per body every step. */
export const RUNNER_TUNING: Partial<Tuning> = {
  gravity: HOP.gravity,
  jumpSpeed: HOP.jumpSpeed,
  fallGravity: FALL_GRAVITY,
  jumpCut: 1,
  maxFall: 1500,
  coyoteMs: 90,
  jumpBufferMs: 120,
  // Speed changes (the camera's steps, catching up) take hold at once, on the ground and in the air.
  runAccel: 4000,
  runDecel: 4000,
  airAccel: 4000,
  airDecel: 4000,
  // Landing on a roof's corner by a hair still counts.
  stepUp: 16,
  wallJump: false,
  bodyContact: 'none',
};

/** One runner's jump, between presses. Times are game-clock ms. */
export interface Jump {
  /** The last press. */
  pressAt: number;
  /** The last take-off (the kit's `jump` event). */
  jumpAt: number;
  /** body.y the last time it stood on something, and at the last take-off. */
  groundY: number;
  takeoffY: number;
  /** The current jump has become a leap. */
  leapt: boolean;
}

export function newJump(groundY = 0): Jump {
  return { pressAt: -Infinity, jumpAt: -Infinity, groundY, takeoffY: groundY, leapt: false };
}

/** A press: jump now if the kit can, or as soon as it can within its buffer. */
export function press(jump: Jump, body: Body, now: number): void {
  jump.pressAt = now;
  requestJump(body);
}

/** After a world step: remember where it last stood. */
export function noteGround(jump: Jump, body: Body): void {
  if (body.ground) jump.groundY = body.y;
}

/** The kit reported a take-off for this body. */
export function tookOff(jump: Jump, now: number): void {
  jump.jumpAt = now;
  jump.takeoffY = jump.groundY;
  jump.leapt = false;
}

/** The upward speed that makes a jump, `rise` above its take-off now, peak at LEAP_HEIGHT. */
export function leapSpeed(rise: number): number {
  return Math.sqrt(2 * HOP.gravity * Math.max(0, LEAP_HEIGHT - rise));
}

/**
 * Before a world step: turns the current hop into a leap if its press is still
 * held HOLD_MS on. True on the step it happens.
 */
export function maybeLeap(jump: Jump, body: Body, held: boolean, now: number): boolean {
  if (jump.leapt || !held) return false;
  // The hop must come from this press (not an earlier one), be young, and still be rising.
  if (jump.jumpAt < jump.pressAt || now - jump.pressAt < HOLD_MS || now - jump.jumpAt > LEAP_WINDOW_MS) return false;
  if (body.vy >= 0 || body.ground) return false;
  jump.leapt = true;
  const up = leapSpeed(jump.takeoffY - body.y);
  if (up > -body.vy) launch(body, up, body.vx);
  return true;
}
