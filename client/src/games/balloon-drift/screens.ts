// Balloon Drift's phone screens: kit parts only, a word or two each.

import type { ControllerScreen } from '../../../../shared/controller.ts';
import { PUFF_COOLDOWN_MS } from './rules.ts';

/** Part ids. */
export const STEER = 'steer';
export const PUFF = 'puff';
export const STATE = 'state';

/** What popped a balloon, as the phone says it. */
export type PopCause = 'spikes' | 'bird' | 'thorns';
export const CAUSE_WORD: Readonly<Record<PopCause, string>> = { spikes: 'Spikes', bird: 'Bird', thorns: 'Thorns' };

/** Floating: the stick steers, Puff bursts up. */
export function flyScreen(score: number): ControllerScreen {
  return {
    template: 'gamepad',
    left: { type: 'joystick', id: STEER, mode: 'horizontal' },
    right: [{ type: 'button', id: PUFF, label: 'Puff', icon: 'fire', cooldownMs: PUFF_COOLDOWN_MS }],
    status: { type: 'status', id: STATE, score },
  };
}

/** Popped: out until the next round. */
export function poppedScreen(place: number, cause: PopCause, score: number): ControllerScreen {
  return {
    template: 'message',
    status: { type: 'status', id: STATE, title: 'Popped', place, text: CAUSE_WORD[cause], score, tone: 'bad' },
  };
}

/** Reached the sky. */
export function madeItScreen(score: number): ControllerScreen {
  return {
    template: 'message',
    status: { type: 'status', id: STATE, icon: 'sun', title: 'Made it', score, tone: 'good' },
  };
}
