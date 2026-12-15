// The controller contract (PLAN 4). A game never draws phone UI: it describes a
// screen as plain JSON using the parts below, the phone renders it from the
// controller kit, and input comes back as axis values and part events.
//
// Three pieces of code meet here:
//   sdk/             builds ControllerScreen objects and receives input
//   phone/           the runtime that lays a screen out and reports input
//   controller-kit/  one component per part type
//
// Everything in a screen must be JSON: no functions, no class instances.
//
// Copy rule (PLAN 1.2): every label, title and prompt is a word or two. There is
// deliberately no field for helper text under a control.

import type { PlayerId } from './protocol.ts';

/** Names a part within one screen. Unique per screen; chosen by the game. */
export type PartId = string;

/** Icons the design system draws. Add here first, then in client/src/design. */
export const ICON_IDS = [
  // actions
  'bolt',
  'fire',
  'kick',
  'dash',
  'push',
  'throw',
  'bomb',
  'go',
  'brake',
  'boost',
  'flap',
  'steer',
  // status
  'heart',
  'star',
  'shield',
  'skull',
  'ghost',
  'crown',
  'trophy',
  'clock',
  'zzz',
  // choices and forms
  'check',
  'cross',
  'pencil',
  'eraser',
  'undo',
  'trash',
  'send',
  'dice',
  // night and day
  'moon',
  'sun',
  'eye',
  'eye-closed',
  // misc
  'tv',
  'phone',
  'rotate',
  'lock',
  'sound',
  'mute',
  'arrow-left',
  'arrow-right',
  // added after the freeze
  'triple',
  'bounce',
  'joystick',
  'centre',
  'pillow',
  'drop',
  'splash',
  'whirlpool',
  'catch',
  'grab',
] as const;
export type IconId = (typeof ICON_IDS)[number];

/** Mood of a passive element. Never a player colour. */
export type Tone = 'neutral' | 'good' | 'bad' | 'warn';

/** A row of filled and empty markers: hearts, ammo, lives. */
export interface Meter {
  filled: number;
  total: number;
}

// ---------------------------------------------------------------------------
// Drawings
// ---------------------------------------------------------------------------

/** Drawing coordinates are integers from 0 to this, across the pad's width. */
export const DRAW_COORD_MAX = 1000;

/**
 * One pen stroke. Coordinates share one scale on both axes: x runs 0..1000
 * across the width, y runs 0..(1000 / aspect) down the height.
 */
export interface Stroke {
  /** Ink colour as a CSS hex string. */
  c: string;
  /** Line width in the same units as the coordinates. */
  w: number;
  /** Flattened points: x0, y0, x1, y1, … */
  p: number[];
}

export interface Drawing {
  /** Format version. */
  v: 1;
  /** Width divided by height of the pad it was drawn on. */
  aspect: number;
  /** Paper colour as a CSS hex string. */
  bg: string;
  strokes: Stroke[];
}

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------

/**
 * Tap zone: the whole screen is one button.
 * Emits: `down`, `up`.
 */
export interface TapZonePart {
  type: 'tap';
  id: PartId;
  label?: string;
  icon?: IconId;
  disabled?: boolean;
  /**
   * Pulses on a beat: one lands at server time `at` and then every `everyMs`.
   * Drawn from the server clock, so every phone and the TV pulse together.
   * Added after the freeze.
   */
  beat?: { at: number; everyMs: number };
  /** Draws the zone in a team's colour (theme tokens `team-1`, `team-2`) instead of the player's. Added after the freeze. */
  team?: 1 | 2;
}

/**
 * Big button: tap or hold.
 * Emits: `down`, then `up` with how long it was held.
 * A game that only cares about taps listens for `down`.
 */
export interface ButtonPart {
  type: 'button';
  id: PartId;
  label: string;
  icon?: IconId;
  /** `primary` (default) is filled with the player's colour; `secondary` is neutral. */
  variant?: 'primary' | 'secondary';
  /** Hold to fill a meter over this many ms. Drawn locally; the game reads `up.ms`. */
  chargeMs?: number;
  /**
   * After each press the button shows a draining ring and ignores presses for
   * this long. Drawn locally for instant feedback; the game still enforces it.
   */
  cooldownMs?: number;
  /** A cooldown the game started itself: the button is locked until this server time. */
  cooldownUntil?: number;
  /** Small markers on the button, e.g. shots left. */
  pips?: Meter;
  disabled?: boolean;
}

/**
 * Joystick: appears under the thumb anywhere in its zone.
 * Continuous: read with `input.axis()`. x is right-positive, y is down-positive,
 * each in -1..1, and the vector length never exceeds 1. Reads (0, 0) at rest.
 */
export interface JoystickPart {
  type: 'joystick';
  id: PartId;
  /**
   * `analog` (default) any direction and strength; `8way` snaps to eight
   * directions at full strength; `horizontal` reports x only.
   */
  mode?: 'analog' | '8way' | 'horizontal';
  /** Fraction of the stick's travel that still reads as zero. Default 0.15. */
  deadZone?: number;
}

/**
 * Tilt: steer by tilting the phone. Owns the permission prompt and calibration,
 * and shows a joystick instead when tilt is unavailable, declined or switched
 * off by the player.
 * Continuous: same axis convention as the joystick.
 */
export interface TiltPart {
  type: 'tilt';
  id: PartId;
  /** `x` (default) is steering only; `xy` also reports forward and back. */
  axes?: 'x' | 'xy';
  /** Tilt, in degrees, that reads as full deflection. Default 30. */
  maxAngle?: number;
  /** Let the player switch between tilt and stick. Default true. */
  allowSwitch?: boolean;
}

export interface ChoiceOption {
  id: string;
  /** Text for the option. Omit when `playerId` is set to show that player's name. */
  label?: string;
  /** Shows this player's avatar and name: the option is a person. */
  playerId?: PlayerId;
  icon?: IconId;
  disabled?: boolean;
}

/**
 * Choice list: pick one or several options. With player options it is the
 * voting part.
 * Emits: `pick` on every change when `live` is set; `choose` when confirmed.
 * With `max` of 1 and no `submitLabel`, a tap confirms straight away.
 */
export interface ChoiceListPart {
  type: 'choice';
  id: PartId;
  options: ChoiceOption[];
  /** Fewest options that can be confirmed. Default 1. */
  min?: number;
  /** Most options that can be selected. Default 1. */
  max?: number;
  /** Shows a confirm button with this label. */
  submitLabel?: string;
  /** Report every change, not just the confirmed choice. */
  live?: boolean;
  /** The selection to show, e.g. after a reconnect. */
  selected?: string[];
  /** Other players' current picks, shown as small avatars on each option. */
  peerPicks?: Record<string, PlayerId[]>;
  layout?: 'list' | 'grid';
  /** Shows the selection but accepts no input: the choice is made. */
  locked?: boolean;
}

/**
 * Text input: short text and a send button.
 * Emits: `text`.
 */
export interface TextInputPart {
  type: 'text';
  id: PartId;
  maxLength: number;
  placeholder?: string;
  /** Default "Send". */
  submitLabel?: string;
  /** Clear and stay open after each send (guessing) instead of locking. */
  repeat?: boolean;
  /** Text to show, e.g. after a reconnect. */
  value?: string;
  locked?: boolean;
  /**
   * Also report what is being typed, as `draft` events (at most a couple a
   * second, the latest always sent; again when the screen comes again), so a
   * game can count words never sent when its time runs out. Added after the freeze.
   */
  draft?: boolean;
}

/**
 * The draw pad's defaults, used when a `DrawPadPart` leaves out `colors`, `sizes`
 * or `bg`. Here, not in the kit, so host code knows a picture's paper and inks
 * before it is finished (a drawing's colours are the player's art, not the
 * theme's). Added after the freeze.
 */
export const DRAW_PAD_INKS: readonly string[] = ['#2b2140', '#f0353d', '#ff8510', '#ffcb3d', '#12a446', '#2456ec', '#8b3ddb', '#8a5522'];
export const DRAW_PAD_SIZES: readonly number[] = [8, 18, 40];
export const DRAW_PAD_PAPER = '#ffffff';
/** A draw pad shows at most this many inks and brushes: the first of `colors` and `sizes`. Added after the freeze. */
export const DRAW_PAD_MAX_INKS = 8;
export const DRAW_PAD_MAX_SIZES = 6;

/**
 * Draw pad: a canvas with a few brushes and colours, undo, clear and done.
 * Emits: `drawing` when done. When `live` is set it also streams
 * `stroke-start`, `stroke-add`, `stroke-end`, `undo` and `clear` as they happen.
 */
export interface DrawPadPart {
  type: 'draw';
  id: PartId;
  /** Ink colours as CSS hex strings, at most DRAW_PAD_MAX_INKS (8). Omit for the kit's default set. */
  colors?: string[];
  /** Brush widths in drawing units (see `Stroke.w`), at most DRAW_PAD_MAX_SIZES (6). Omit for the default set. */
  sizes?: number[];
  /** Paper colour. Omit for the default. */
  bg?: string;
  /** Width divided by height. Default 1. */
  aspect?: number;
  live?: boolean;
  /** Default "Done". */
  submitLabel?: string;
  /**
   * What to show, e.g. after a reconnect. While the same screen is up the pad's
   * own picture wins: a value made only of strokes this pad drew is the host
   * catching up (the pad streams again what the host lacks); a value with a
   * stroke the pad never drew replaces its picture. A blank value does not wipe
   * a pad with strokes: lock and unlock it to start over.
   */
  value?: Drawing;
  locked?: boolean;
}

/**
 * Private card: something only this player should see.
 * Emits nothing.
 */
export interface PrivateCardPart {
  type: 'card';
  id: PartId;
  /** Small heading, e.g. "You are". */
  title?: string;
  /** The big line, e.g. "Mafia" or the secret word. */
  text?: string;
  icon?: IconId;
  tone?: Tone;
  /** Players shown as avatars, e.g. the rest of the Mafia. */
  players?: PlayerId[];
  /** A drawing shown on the card. */
  drawing?: Drawing;
  /** `hold`: hidden until pressed and held, so neighbours cannot peek. Default `always`. */
  reveal?: 'always' | 'hold';
}

/**
 * Status panel: passive state. Full-size in the `message` template, a thin
 * strip in `gamepad` and `tap`.
 * Emits nothing.
 */
export interface StatusPanelPart {
  type: 'status';
  id: PartId;
  icon?: IconId;
  /** Small icons after `icon`, such as the powers a player holds. Added after the freeze. */
  icons?: IconId[];
  /** The big line: "Out", "Waiting". */
  title?: string;
  /** A second short line. */
  text?: string;
  tone?: Tone;
  hearts?: Meter;
  pips?: Meter;
  score?: number;
  /** Finishing position, 1-based: shown as 1st, 2nd, … */
  place?: number;
  /** Shows a gentle "working" animation, for waiting states. */
  busy?: boolean;
}

/**
 * Timer bar: a countdown in step with the host.
 * Emits nothing.
 */
export interface TimerBarPart {
  type: 'timer';
  id: PartId;
  /** Server time (ms) when it reaches zero. */
  endsAt: number;
  /** Full length in ms, so the bar knows how full to start. */
  durationMs: number;
  /** Set while the game is paused: time left, frozen. `endsAt` is ignored. */
  pausedLeftMs?: number;
  /**
   * `bar` (default) is a thin draining bar. `clock` is a ring with the time left
   * in digits; in a `message` screen it is the main thing on the phone.
   */
  look?: 'bar' | 'clock';
}

export type ControllerPart =
  | TapZonePart
  | ButtonPart
  | JoystickPart
  | TiltPart
  | ChoiceListPart
  | TextInputPart
  | DrawPadPart
  | PrivateCardPart
  | StatusPanelPart
  | TimerBarPart;

export type PartType = ControllerPart['type'];
export const PART_TYPES = [
  'tap',
  'button',
  'joystick',
  'tilt',
  'choice',
  'text',
  'draw',
  'card',
  'status',
  'timer',
] as const satisfies readonly PartType[];

/** The part interface for a given `type`. */
export type PartOf<T extends PartType> = Extract<ControllerPart, { type: T }>;

/**
 * New values for some of a part's props. `type` and `id` cannot change.
 * A patch travels as JSON, where a missing key means "unchanged", so an
 * optional prop is removed by sending `null` for it (for example
 * `{ pausedLeftMs: null }` when a timer runs again). Apply with `applyPartPatch`.
 */
export type PartPatch<P extends ControllerPart = ControllerPart> = P extends ControllerPart
  ? { [K in Exclude<keyof P, 'type' | 'id'>]?: P[K] | null }
  : never;

/** Parts whose state is read continuously with `input.axis()`. */
export type AxisPart = JoystickPart | TiltPart;

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

/** A controller never has more action buttons than this (PLAN 1.2). */
export const MAX_ACTION_BUTTONS = 3;

/** What every screen may also say, whatever its template. */
export interface ScreenOptions {
  /**
   * No sound and no vibration from this phone while the screen is up: not from
   * taps, not from the kit's parts, not from `buzz`. For moments when a sound
   * would give a secret away, such as Mafia's night, where neighbours must not
   * hear who is choosing. Give every player the same, so silence says nothing.
   * Added after the freeze.
   */
  quiet?: boolean;
}

/** Landscape: stick or tilt on the left, one to three buttons on the right. */
export interface GamepadScreen extends ScreenOptions {
  template: 'gamepad';
  left: AxisPart;
  /** 1 to MAX_ACTION_BUTTONS buttons, most important first. */
  right: ButtonPart[];
  status?: StatusPanelPart;
}

/** Either orientation: the whole screen is one tap zone. */
export interface TapScreen extends ScreenOptions {
  template: 'tap';
  zone: TapZonePart;
  status?: StatusPanelPart;
}

/** What a form asks. Private to this phone, so it may hold a secret. */
export interface FormPrompt {
  text?: string;
  icon?: IconId;
  /** A drawing to copy or describe. */
  drawing?: Drawing;
}

/** Portrait: a prompt, one content part, and an optional action at the bottom. */
export interface FormScreen extends ScreenOptions {
  template: 'form';
  prompt?: FormPrompt;
  timer?: TimerBarPart;
  content: ChoiceListPart | TextInputPart | DrawPadPart | PrivateCardPart;
  /** A footer button separate from the content's own confirm, e.g. "Done". */
  action?: ButtonPart;
}

/** Either orientation: nothing to do but read. */
export interface MessageScreen extends ScreenOptions {
  template: 'message';
  status: StatusPanelPart;
  timer?: TimerBarPart;
  action?: ButtonPart;
}

export type ControllerScreen = GamepadScreen | TapScreen | FormScreen | MessageScreen;
export type TemplateId = ControllerScreen['template'];
export const TEMPLATE_IDS = ['gamepad', 'tap', 'form', 'message'] as const satisfies readonly TemplateId[];

export type Orientation = 'portrait' | 'landscape' | 'any';

/** How the phone should be held for a template. */
export const TEMPLATE_ORIENTATION: Record<TemplateId, Orientation> = {
  gamepad: 'landscape',
  tap: 'any',
  form: 'portrait',
  message: 'any',
};

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

/**
 * Discrete things a part reports. `n` is the event name.
 *
 *   tap, button   down · up
 *   choice        pick · choose
 *   text          text · draft (with `draft`: the words so far, unsent, maybe empty)
 *   draw          stroke-start · stroke-add · stroke-end · undo · clear · drawing
 */
export type PartEvent =
  /**
   * `again`: the phone is still holding a press it already sent, and says so
   * because its screen came again (the host may have lost track in a drop).
   * The SDK marks it held; games never see it as a new press. Added after the freeze.
   */
  | { n: 'down'; again?: true }
  | { n: 'up'; ms: number }
  | { n: 'pick'; ids: string[] }
  | { n: 'choose'; ids: string[] }
  | { n: 'text'; text: string }
  /** What a text field with `draft` holds so far, not sent. Added after the freeze. */
  | { n: 'draft'; text: string }
  | { n: 'stroke-start'; c: string; w: number; x: number; y: number }
  | { n: 'stroke-add'; p: number[] }
  | { n: 'stroke-end' }
  | { n: 'undo' }
  | { n: 'clear' }
  | { n: 'drawing'; drawing: Drawing };

export type PartEventName = PartEvent['n'];
export type PartEventOf<N extends PartEventName> = Extract<PartEvent, { n: N }>;

/** A joystick or tilt reading. */
export interface Axis {
  x: number;
  y: number;
}

/** Feedback a game can fire on one phone: a vibration where supported, plus a sound. */
export const BUZZ_PATTERNS = ['tap', 'hit', 'win', 'lose', 'turn'] as const;
export type BuzzPattern = (typeof BUZZ_PATTERNS)[number];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Every part on a screen, in layout order. */
export function partsOf(screen: ControllerScreen): ControllerPart[] {
  const parts: Array<ControllerPart | undefined> = [];
  switch (screen.template) {
    case 'gamepad':
      parts.push(screen.status, screen.left, ...screen.right);
      break;
    case 'tap':
      parts.push(screen.status, screen.zone);
      break;
    case 'form':
      parts.push(screen.timer, screen.content, screen.action);
      break;
    case 'message':
      parts.push(screen.timer, screen.status, screen.action);
      break;
  }
  return parts.filter((p): p is ControllerPart => p !== undefined);
}

export function findPart(screen: ControllerScreen, id: PartId): ControllerPart | undefined {
  return partsOf(screen).find((p) => p.id === id);
}

/**
 * Applies a patch to a part in place, the same way on the host (which remembers
 * the screen it sent) and on the phone (which is showing it): a value replaces
 * the prop, `null` removes it, and `type` and `id` are never touched.
 */
export function applyPartPatch<P extends ControllerPart>(part: P, patch: PartPatch): P {
  const target = part as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (key === 'type' || key === 'id' || value === undefined) continue;
    if (value === null) delete target[key];
    else target[key] = value;
  }
  return part;
}

/**
 * Problems that would make a screen unrenderable, as short messages; empty when
 * the screen is fine. The SDK calls this in development before sending a screen.
 */
export function screenProblems(screen: ControllerScreen): string[] {
  const problems: string[] = [];
  const ids = new Set<PartId>();
  for (const part of partsOf(screen)) {
    if (!part.id) problems.push(`a ${part.type} part has no id`);
    if (ids.has(part.id)) problems.push(`part id "${part.id}" is used twice`);
    ids.add(part.id);
  }
  if (screen.template === 'gamepad') {
    const n = screen.right.length;
    if (n < 1 || n > MAX_ACTION_BUTTONS) {
      problems.push(`a gamepad has 1 to ${MAX_ACTION_BUTTONS} buttons, not ${n}`);
    }
  }
  return problems;
}
