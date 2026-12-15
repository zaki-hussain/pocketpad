// Rope Pals' phone screens. A word or two each; the TV and the buttons' own
// feel do the explaining.

import type { ControllerScreen, GamepadScreen, MessageScreen, Meter } from '../../../../shared/controller.ts';
import { RESET_HOLD_MS } from './tuning.ts';

export interface PhoneState {
  /** Level points so far (stars with one crew). */
  points: number;
  /** The level being played, from 1, and how many there are. */
  level: number;
  levels: number;
}

const levelPips = (s: PhoneState): Meter => ({ filled: s.level, total: s.levels });

/** Climbing: the stick, Grab, and Reset (hold to vote). */
export function climbScreen(s: PhoneState, votes: Meter | null = null): GamepadScreen {
  return {
    template: 'gamepad',
    left: { type: 'joystick', id: 'move' },
    right: [
      // `lock` stands in for a hand until the icon set has one.
      { type: 'button', id: 'grab', label: 'Grab', icon: 'lock' },
      { type: 'button', id: 'reset', label: 'Reset', icon: 'undo', variant: 'secondary', chargeMs: RESET_HOLD_MS, ...(votes ? { pips: votes } : {}) },
    ],
    status: { type: 'status', id: 'state', score: s.points, pips: levelPips(s) },
  };
}

/** The crew is up. In a race, its place this level; on its own, its stars. */
export function upScreen(s: PhoneState, place: number | null, stars: number | null): MessageScreen {
  return {
    template: 'message',
    status: {
      type: 'status',
      id: 'state',
      icon: stars !== null ? 'star' : place === 1 ? 'crown' : 'check',
      title: 'Top',
      tone: 'good',
      score: s.points,
      ...(place !== null ? { place } : {}),
      ...(stars !== null ? { pips: { filled: stars, total: 3 } } : {}),
    },
  };
}

/** The level ran out before the crew got up. */
export function timeScreen(s: PhoneState): MessageScreen {
  return { template: 'message', status: { type: 'status', id: 'state', icon: 'clock', title: 'Time', tone: 'warn', score: s.points } };
}

/** Between levels, and before the first. */
export function levelScreen(s: PhoneState): MessageScreen {
  return { template: 'message', status: { type: 'status', id: 'state', title: `Level ${s.level}`, busy: true, score: s.points, pips: levelPips(s) } };
}

/** Left without a crew (a kick took the others): back in at the next level. */
export function waitScreen(s: PhoneState): MessageScreen {
  return { template: 'message', status: { type: 'status', id: 'state', icon: 'zzz', title: 'Wait', busy: true, score: s.points } };
}

/** True for a screen that is climbing (the gamepad). */
export function isClimbing(screen: ControllerScreen | null): boolean {
  return screen?.template === 'gamepad';
}
