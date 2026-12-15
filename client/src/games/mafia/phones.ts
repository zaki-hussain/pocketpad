// Mafia's phone screens (PLAN 6.6), as plain builders so the tests can check
// exactly what each phone is told. The game decides who gets which.
//
// Secrets live only on the private card (`reveal: 'hold'`, so a neighbour
// cannot glance at it) and, for the Mafia, in the teammates' picks on their
// own list. At night every living phone is sent a screen of the same shape at
// the same moment: everyone gets the list during each step, and the same card
// in between. A villager's pick does nothing.

import type {
  ButtonPart,
  ChoiceListPart,
  ChoiceOption,
  FormPrompt,
  FormScreen,
  IconId,
  MessageScreen,
  PrivateCardPart,
  TimerBarPart,
} from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import { NOBODY } from './rules.ts';
import type { Role, Side } from './rules.ts';

export type NightStep = 'mafia' | 'doctor' | 'detective';

export const ROLE_ICON: Record<Role, IconId> = { mafia: 'skull', doctor: 'shield', detective: 'eye', villager: 'heart' };
export const ROLE_NAME: Record<Role, string> = { mafia: 'Mafia', doctor: 'Doctor', detective: 'Detective', villager: 'Villager' };
export const SIDE_ICON: Record<Side, IconId> = { mafia: 'skull', town: 'heart' };
export const SIDE_NAME: Record<Side, string> = { mafia: 'Mafia', town: 'Town' };

/** What every phone shows at the top during each night step: the same for everyone, whatever their role. */
export const STEP_PROMPT: Record<NightStep, FormPrompt> = {
  mafia: { icon: 'skull', text: 'Target' },
  doctor: { icon: 'shield', text: 'Save' },
  detective: { icon: 'eye', text: 'Check' },
};

const PROMPT = {
  roles: { icon: 'lock', text: 'Your role' },
  night: { icon: 'eye-closed', text: 'Night' },
  day: { icon: 'sun', text: 'Day' },
  talk: { icon: 'sun', text: 'Talk' },
  vote: { icon: 'sun', text: 'Vote' },
  out: { icon: 'ghost', text: 'Out' },
} as const satisfies Record<string, FormPrompt>;

/** The card that says who you are. Mafia players also see the rest of the Mafia on it. */
export function roleCard(role: Role, mates: readonly PlayerId[] = []): PrivateCardPart {
  const card: PrivateCardPart = { type: 'card', id: 'role', title: 'You are', text: ROLE_NAME[role], icon: ROLE_ICON[role], tone: role === 'mafia' ? 'bad' : 'good', reveal: 'hold' };
  if (role === 'mafia' && mates.length > 0) card.players = [...mates];
  return card;
}

/** The Detective's answer: whose side someone is on. It stays on their card until the next check. */
export function resultCard(checked: PlayerId, side: Side): PrivateCardPart {
  // Their face and name on the card, under the side they are on.
  return { type: 'card', id: 'role', text: SIDE_NAME[side], icon: SIDE_ICON[side], tone: side === 'mafia' ? 'bad' : 'good', players: [checked], reveal: 'hold' };
}

function action(id: string, label: string, icon: IconId, pressed: boolean, variant: ButtonPart['variant'] = 'primary'): ButtonPart {
  const button: ButtonPart = { type: 'button', id, label, icon: pressed ? 'check' : icon, variant };
  if (pressed) button.disabled = true;
  return button;
}

/** Before GO, and after a host refresh until the game picks up again. */
export function waitScreen(): MessageScreen {
  return { template: 'message', status: { type: 'status', id: 'state', icon: 'moon', busy: true } };
}

/** Before the first night: read your card, then Ready. */
export function rolesScreen(card: PrivateCardPart, timer: TimerBarPart | undefined, ready: boolean): FormScreen {
  return withTimer({ template: 'form', prompt: PROMPT.roles, content: card, action: action('ready', 'Ready', 'check', ready) }, timer);
}

/** Between the night's steps: eyes closed, the card face down. */
export function sleepScreen(card: PrivateCardPart): FormScreen {
  return { template: 'form', prompt: PROMPT.night, content: card };
}

/** The players a list offers, in seat order; `off` are shown but cannot be picked (a Mafia player's teammates). */
export function playerOptions(ids: readonly PlayerId[], off: ReadonlySet<PlayerId> = new Set()): ChoiceOption[] {
  return ids.map((id) => (off.has(id) ? { id, playerId: id, disabled: true } : { id, playerId: id }));
}

export interface PickState {
  selected?: string | undefined;
  locked?: boolean;
  /** Other players' picks, by option: only ever the Mafia's teammates, on a Mafia phone. */
  peerPicks?: Record<string, PlayerId[]> | undefined;
}

function choice(id: string, options: ChoiceOption[], submitLabel: string, live: boolean, state: PickState): ChoiceListPart {
  // Always a selection, empty for a new question: the list would otherwise keep the last one.
  const part: ChoiceListPart = { type: 'choice', id, options, submitLabel, layout: 'list', selected: state.selected ? [state.selected] : [] };
  if (live) part.live = true;
  if (state.locked) part.locked = true;
  if (state.peerPicks && Object.keys(state.peerPicks).length > 0) part.peerPicks = state.peerPicks;
  return part;
}

/** A night step: every living phone gets this list, whatever its role. */
export function pickScreen(step: NightStep, options: ChoiceOption[], timer: TimerBarPart | undefined, state: PickState = {}): FormScreen {
  return withTimer({ template: 'form', prompt: STEP_PROMPT[step], content: choice('pick', options, step === 'detective' ? 'Check' : 'Done', true, state) }, timer);
}

/** The Detective's step after a check: the card (the answer, for the Detective) and Done. */
export function checkedScreen(card: PrivateCardPart, timer: TimerBarPart | undefined, done: boolean): FormScreen {
  return withTimer({ template: 'form', prompt: STEP_PROMPT.detective, content: card, action: action('done', 'Done', 'check', done) }, timer);
}

/** Morning news and the vote reveal: nothing to do. */
export function dayScreen(card: PrivateCardPart): FormScreen {
  return { template: 'form', prompt: PROMPT.day, content: card };
}

/** Discussion: the card to look at, and a vote to cut the talk short. */
export function discussScreen(card: PrivateCardPart, timer: TimerBarPart | undefined, skipped: boolean): FormScreen {
  return withTimer({ template: 'form', prompt: PROMPT.talk, content: card, action: action('skip', 'Skip', 'arrow-right', skipped, 'secondary') }, timer);
}

/** The vote option that keeps everyone in: two short words, so a narrow cell can wrap them rather than shrink them. */
export const NOBODY_LABEL = 'No one';

/** The day's vote: everyone else alive, or nobody. */
export function voteScreen(others: readonly PlayerId[], timer: TimerBarPart | undefined, state: PickState = {}): FormScreen {
  const options = [...playerOptions(others), { id: NOBODY, label: NOBODY_LABEL, icon: 'cross' as const }];
  return withTimer({ template: 'form', prompt: PROMPT.vote, content: choice('vote', options, 'Vote', false, state) }, timer);
}

/**
 * An eliminated player's view: every role. The living are lit (shown as the
 * list's selection, in the ghost's own colour) and come first; the dead follow,
 * greyed out. They keep their eyes open, so the picks being made show on it as
 * they happen.
 */
export function ghostScreen(everyone: readonly { id: PlayerId; name: string; role: Role; out: boolean }[], peerPicks?: Record<string, PlayerId[]>): FormScreen {
  const order: Role[] = ['mafia', 'doctor', 'detective', 'villager'];
  const rank = (p: { role: Role; out: boolean }): number => (p.out ? order.length : 0) + order.indexOf(p.role);
  const sorted = [...everyone].sort((a, b) => rank(a) - rank(b));
  // The role's icon where a face would go (a player option shows only their face), and their name.
  const options: ChoiceOption[] = sorted.map((p) => {
    const option: ChoiceOption = { id: p.id, label: p.name, icon: ROLE_ICON[p.role] };
    if (p.out) option.disabled = true;
    return option;
  });
  const living = sorted.filter((p) => !p.out).map((p) => p.id);
  const part: ChoiceListPart = { type: 'choice', id: 'ghost', options, locked: true, layout: 'list', selected: living, max: Math.max(1, living.length) };
  if (peerPicks && Object.keys(peerPicks).length > 0) part.peerPicks = peerPicks;
  return { template: 'form', prompt: PROMPT.out, content: part };
}

/** The end: which side won, and what you were. */
export function endScreen(role: Role, won: boolean, title: string): MessageScreen {
  return { template: 'message', status: { type: 'status', id: 'state', icon: ROLE_ICON[role], title, text: ROLE_NAME[role], tone: won ? 'good' : 'bad' } };
}

function withTimer(screen: FormScreen, timer: TimerBarPart | undefined): FormScreen {
  if (timer) screen.timer = timer;
  return screen;
}
