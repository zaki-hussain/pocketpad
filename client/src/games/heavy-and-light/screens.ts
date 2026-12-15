// The phone screens. A word or two each: the role is the title, and its icon
// (a solid block for Heavy, a wing for Light) stands in for a weight and a
// feather until the icon set has those.

import type { GamepadScreen, IconId, Meter, MessageScreen } from '../../../../shared/controller.ts';
import { RESET_HOLD_MS } from './crews.ts';
import type { Role } from './crews.ts';

export const ROLE_ICON: Readonly<Record<Role, IconId>> = { heavy: 'brake', light: 'flap' };
export const ROLE_NAME: Readonly<Record<Role, string>> = { heavy: 'Heavy', light: 'Light' };

/** Part ids. */
export const MOVE = 'move';
export const JUMP = 'jump';
export const RESET = 'reset';
export const STATE = 'state';

/** Playing: the stick, Jump, Reset (hold), and the role with the crew's points. */
export function playScreen(role: Role, points: number, votes: Meter | null = null): GamepadScreen {
  return {
    template: 'gamepad',
    left: { type: 'joystick', id: MOVE, mode: 'horizontal' },
    right: [
      { type: 'button', id: JUMP, label: 'Jump', icon: 'go' },
      { type: 'button', id: RESET, label: 'Reset', icon: 'undo', variant: 'secondary', chargeMs: RESET_HOLD_MS, ...(votes ? { pips: votes } : {}) },
    ],
    status: { type: 'status', id: STATE, icon: ROLE_ICON[role], title: ROLE_NAME[role], score: points },
  };
}

/** Before a room: the role, big. */
export function roleScreen(role: Role, room: number): MessageScreen {
  return { template: 'message', status: { type: 'status', id: STATE, icon: ROLE_ICON[role], title: ROLE_NAME[role], text: `Room ${room}` } };
}

/** The crew is through the door. `place` only when crews race. */
export function doneScreen(place: number | null, points: number): MessageScreen {
  return { template: 'message', status: { type: 'status', id: STATE, icon: 'star', title: 'Done', tone: 'good', score: points, ...(place ? { place } : {}) } };
}

/** The room ran out of time before the crew got through. */
export function timeScreen(points: number): MessageScreen {
  return { template: 'message', status: { type: 'status', id: STATE, icon: 'clock', title: 'Time', tone: 'warn', score: points } };
}

/** Left without a crew until the next room. */
export function waitingScreen(): MessageScreen {
  return { template: 'message', status: { type: 'status', id: STATE, icon: 'zzz', title: 'Waiting', busy: true } };
}
