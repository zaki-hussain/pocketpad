// A phone's controls onto a body: the stick to run, the jump button (or tap
// zone) to jump. The SDK already reads the phone; this only saves every game
// the same few lines, and gets the edge cases the same everywhere: a tap that
// goes down and up between two updates still jumps (a short hop), a press
// waits in the jump buffer, and holding the stick down drops through one-way
// floors.
//
// Used by: the games that run and jump (colour-gates, heavy-and-light,
// magnet-mates, rope-pals, light-and-shadow, gravity-grab's stick). Games with
// one button that is not a jump (flip, grab, charge) read ctx.input themselves.
//
//   // create: a gamepad with a joystick 'move' (mode 'horizontal' is enough) and a button 'jump'
//   // update, before stepWorld:
//   for (const p of ctx.players) readPad(ctx.input, p, getBody(world, p.id)!);
//   readPad(ctx.input, p, body, { move: null, jump: 'tap' });   // a tap zone that only jumps

import type { GameInput, PlayerRef } from '../../sdk/types.ts';
import { requestJump } from './bodies.ts';
import type { Body } from './bodies.ts';

export interface PadIds {
  /** Joystick part id; null: the game sets `move` itself. Default 'move'. */
  move?: string | null;
  /** Button or tap part id; null: no jump. Default 'jump'. */
  jump?: string | null;
}

/** How far the stick must point down (along the body's gravity) to drop through one-way floors. */
export const DROP_STICK = 0.6;

/**
 * Sets the body's `move`, `jumpHeld` and `drop` from the phone, and calls
 * requestJump on a press. The stick's x drives bodies with up or down gravity,
 * its y those with left or right gravity. Call once per update, before stepWorld.
 */
export function readPad(input: GameInput, player: PlayerRef, body: Body, ids: PadIds = {}): void {
  const moveId = ids.move === undefined ? 'move' : ids.move;
  const jumpId = ids.jump === undefined ? 'jump' : ids.jump;
  const vertical = body.gravity === 'down' || body.gravity === 'up';
  if (moveId !== null) {
    const a = input.axis(player, moveId);
    body.move = vertical ? a.x : a.y;
    const sign = body.gravity === 'down' || body.gravity === 'right' ? 1 : -1;
    body.drop = (vertical ? a.y : a.x) * sign > DROP_STICK;
  }
  if (jumpId !== null) {
    if (input.pressed(player, jumpId)) requestJump(body);
    body.jumpHeld = input.held(player, jumpId);
  }
}
