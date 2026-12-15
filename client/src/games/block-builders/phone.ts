// Block Builders: the phone. A gamepad held sideways: the stick walks, the kind
// button places (pips for blocks left), Reset is a hold that votes. A second
// kind button appears only when a crewmate's blocks were passed on.

import type { ButtonPart, ControllerScreen, StatusPanelPart, Tone } from '../../../../shared/controller.ts';
import { KINDS } from './blocks.ts';
import type { KindId } from './blocks.ts';
import type { Hand } from './crew.ts';

/** Part ids. Phones send these back as input. */
export const MOVE = 'move';
export const PLACE_IDS = ['place', 'place2'] as const;
export const RESET = 'reset';
export const STATUS = 'state';

/** Ms between two blocks from one player. The phone shows the ring; the game enforces it. */
export const PLACE_COOLDOWN_MS = 350;
/** How long Reset is held for a vote. */
export const RESET_HOLD_MS = 1000;

export interface StatusLine {
  title: string;
  text?: string;
  tone?: Tone;
}

/** The status strip during a try: the level, and the crew when there are several. */
export function levelStatus(level: number, crewNo: number | null): StatusLine {
  return crewNo === null ? { title: `Level ${level + 1}` } : { title: `Level ${level + 1}`, text: `Crew ${crewNo}` };
}

export function statusPart(line: StatusLine): StatusPanelPart {
  const part: StatusPanelPart = { type: 'status', id: STATUS, title: line.title, tone: line.tone ?? 'neutral' };
  if (line.text) part.text = line.text;
  return part;
}

/** One kind button. With no hand (blocks passed on, or asleep at the deal) it shows `kind`, empty. */
export function kindButton(id: string, kind: KindId, hand: Hand | undefined, enabled: boolean): ButtonPart {
  const left = hand?.left ?? 0;
  const total = Math.max(hand?.total ?? 0, left);
  return {
    type: 'button',
    id,
    label: KINDS[kind].label,
    cooldownMs: PLACE_COOLDOWN_MS,
    pips: { filled: left, total },
    disabled: !enabled || left <= 0,
  };
}

/**
 * The play screen. `kind` labels the first button when the member holds
 * nothing (their dealt kind); `enabled` is false in the pause after a try.
 */
export function playScreen(hands: readonly Hand[], kind: KindId, status: StatusLine, enabled: boolean): ControllerScreen {
  const right: ButtonPart[] = [kindButton(PLACE_IDS[0], hands[0]?.kind ?? kind, hands[0], enabled)];
  if (hands[1]) right.push(kindButton(PLACE_IDS[1], hands[1].kind, hands[1], enabled));
  right.push({ type: 'button', id: RESET, label: 'Reset', icon: 'undo', variant: 'secondary', chargeMs: RESET_HOLD_MS, disabled: !enabled });
  return { template: 'gamepad', left: { type: 'joystick', id: MOVE, mode: 'horizontal' }, right, status: statusPart(status) };
}

/** The last screen: the crew's place and how many levels it cleared. */
export function endScreen(place: number, cleared: number, won: boolean): ControllerScreen {
  return {
    template: 'message',
    status: {
      type: 'status',
      id: STATUS,
      icon: won ? 'trophy' : 'star',
      title: cleared === 1 ? '1 level' : `${cleared} levels`,
      place,
      tone: won ? 'good' : 'neutral',
    },
  };
}
