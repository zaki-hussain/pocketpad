// The phone screens (DESIGN.md "Phone"). The flip button is labelled with the
// player's pole now: + filled in their colour, − plain, so a glance at the
// phone says which they are. Reset is a hold that casts a vote.

import type { ButtonPart, ControllerScreen, GamepadScreen, MessageScreen } from '../../../../shared/controller.ts';
import { LEVEL_COUNT } from './levels.ts';
import type { Pole } from './levels.ts';
import { FLIP_COOLDOWN_MS, RESET_HOLD_MS } from './tuning.ts';

/** The minus sign, not a hyphen: it is as wide as the plus. */
export const MINUS_SIGN = '−';

export function poleLabel(pole: Pole): string {
  return pole === 1 ? '+' : MINUS_SIGN;
}

/** What the flip button shows for a pole: a patch for `pole`. */
export function poleButton(pole: Pole): Pick<ButtonPart, 'label' | 'variant'> {
  return { label: poleLabel(pole), variant: pole === 1 ? 'primary' : 'secondary' };
}

export interface PlayView {
  pole: Pole;
  /** Levels the team has cleared. */
  cleared: number;
  /** Reset votes cast and needed; votes 0 shows none. */
  votes: number;
  needed: number;
  /** Standing in the exit. */
  home: boolean;
}

export function votePips(votes: number, needed: number): { filled: number; total: number } | undefined {
  return votes > 0 ? { filled: Math.min(votes, needed), total: needed } : undefined;
}

export function playScreen(v: PlayView): GamepadScreen {
  const pips = votePips(v.votes, v.needed);
  return {
    template: 'gamepad',
    left: { type: 'joystick', id: 'move', mode: 'analog' },
    right: [
      { type: 'button', id: 'pole', ...poleButton(v.pole), cooldownMs: FLIP_COOLDOWN_MS },
      { type: 'button', id: 'reset', label: 'Reset', icon: 'undo', variant: 'secondary', chargeMs: RESET_HOLD_MS, ...(pips ? { pips } : {}) },
    ],
    status: {
      type: 'status',
      id: 'state',
      pips: { filled: v.cleared, total: LEVEL_COUNT },
      ...(v.home ? { title: 'Home', tone: 'good' as const } : {}),
    },
  };
}

export function clearedScreen(cleared: number): MessageScreen {
  return { template: 'message', status: { type: 'status', id: 'state', icon: 'star', title: 'Cleared', tone: 'good', pips: { filled: cleared, total: LEVEL_COUNT } } };
}

export function timeUpScreen(cleared: number): MessageScreen {
  return { template: 'message', status: { type: 'status', id: 'state', icon: 'clock', title: 'Time', tone: 'warn', pips: { filled: cleared, total: LEVEL_COUNT } } };
}

/** Through all six levels; `place` only in a race. */
export function doneScreen(cleared: number, place: number | null): MessageScreen {
  return {
    template: 'message',
    status: {
      type: 'status',
      id: 'state',
      icon: 'trophy',
      title: 'Done',
      tone: 'good',
      pips: { filled: cleared, total: LEVEL_COUNT },
      ...(place !== null ? { place } : {}),
    },
  };
}

/** The level's name card is showing on the TV: the phone waits a moment. */
export function readyScreen(cleared: number): ControllerScreen {
  return { template: 'message', status: { type: 'status', id: 'state', icon: 'go', title: 'Ready', busy: true, pips: { filled: cleared, total: LEVEL_COUNT } } };
}
