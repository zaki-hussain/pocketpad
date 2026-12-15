// A runner on the kit's world: how Flip Run sets up the world's feel, adds a
// runner, flips it, paces it and knocks it back. Shared by the game and the
// tests (the section solver runs the same moves the game does), with no ctx.

import { addBody, flipGravity, gravityVector, launch } from '../_platform-kit/index.ts';
import type { Body, Tuning, World } from '../_platform-kit/index.ts';
import { CEILING_Y, FLIP_KICK, FLOOR_Y, GRAVITY, KNOCK_HOP, MAX_FALL, RUNNER_SIZE, START_SPEED } from './rules.ts';

/** The world's feel: no jumps, no floaty falls, quick to reach any pace, a little ledge mercy, runners pass through each other. */
export const WORLD_TUNING: Partial<Tuning> = {
  gravity: GRAVITY,
  fallGravity: 1,
  maxFall: MAX_FALL,
  jumpSpeed: 0,
  coyoteMs: 0,
  jumpBufferMs: 0,
  runSpeed: START_SPEED,
  runAccel: 6000,
  runDecel: 6000,
  airAccel: 6000,
  airDecel: 6000,
  stepUp: 16,
  bodyContact: 'none',
};

export type Surface = 'floor' | 'ceiling';

/** A runner standing on the floor or the ceiling at world x, running right. */
export function addRunner(world: World, id: string, x: number, surface: Surface = 'floor'): Body {
  const half = RUNNER_SIZE / 2;
  const body = addBody(world, {
    id,
    x,
    y: surface === 'floor' ? FLOOR_Y - half : CEILING_Y + half,
    w: RUNNER_SIZE,
    h: RUNNER_SIZE,
    gravity: surface === 'floor' ? 'down' : 'up',
    facing: 1,
  });
  body.move = 1;
  body.tune = { runSpeed: START_SPEED };
  return body;
}

/** A tap: gravity turns round, and the runner heads for the other surface at once, whatever it was doing. */
export function flipRunner(body: Body): void {
  flipGravity(body);
  body.vy = gravityVector(body.gravity).y * FLIP_KICK;
}

/** Runs at `speed` units a second along the corridor this step (backwards if negative). */
export function paceRunner(body: Body, speed: number): void {
  body.move = speed >= 0 ? 1 : -1;
  body.tune = { ...(body.tune ?? {}), runSpeed: Math.abs(speed) };
}

/** A spike: a little hop off it, moving at `speed` (the knock-back pace). */
export function knockRunner(body: Body, speed: number): void {
  launch(body, KNOCK_HOP, speed);
  paceRunner(body, speed);
}

/** Which surface it is heading for, or standing on. */
export function surfaceOf(body: Body): Surface {
  return body.gravity === 'up' ? 'ceiling' : 'floor';
}
