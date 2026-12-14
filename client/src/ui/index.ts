// Shared UI parts (PLAN 5.1), as plain DOM. Simple parts return an element;
// parts with state return a handle `{ el, ... }`.
//
// Copy rule: labels are a word or two, and no part has a slot for helper text.

import './ui.css';
import type { IconId } from '../../../shared/controller.ts';
import type { AvatarSpec } from '../../../shared/avatar.ts';
import { avatarSvg, updateAvatar } from '../avatar/index.ts';
import { icon, setPlayerColor } from '../design/index.ts';

export { confetti, modal, toast } from './overlays.ts';
export type { ConfettiOptions, ModalHandle, ModalOptions, ToastHandle, ToastOptions } from './overlays.ts';

export type Child = Node | string | null | undefined | false;

/** Creates an element. `props.class` sets the class; other props are set as attributes. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, string | number | boolean | undefined> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key === 'class') el.className = String(value);
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  append(el, children);
  return el;
}

function append(el: Element, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child);
  }
}

// ---------------------------------------------------------------------------
// Sound hook. The audio module is wired in by the app, not imported here.
// ---------------------------------------------------------------------------

export type UiSound = 'tap' | 'toggle' | 'pop';
let playSound: (sound: UiSound) => void = () => {};

/** Lets the app connect UI parts to the sound engine. */
export function setUiSound(play: (sound: UiSound) => void): void {
  playSound = play;
}

export function uiSound(sound: UiSound): void {
  playSound(sound);
}

// ---------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------

export interface ButtonOptions {
  label?: string;
  icon?: IconId;
  /** Icon after the label. */
  iconEnd?: IconId;
  /**
   * primary  the neutral call to action (adapts to backdrop or surface)
   * soft     a quieter neutral
   * player   the player's own colour: the main action on a phone
   * danger   destructive
   * ghost    no body, just the label or icon
   */
  variant?: 'primary' | 'soft' | 'player' | 'danger' | 'ghost';
  size?: 's' | 'm' | 'l';
  /** Fill the width of the container. */
  block?: boolean;
  disabled?: boolean;
  /** Required for an icon-only button. */
  ariaLabel?: string;
  onPress?: (event: MouseEvent) => void;
}

export function button(options: ButtonOptions = {}): HTMLButtonElement {
  const { variant = 'primary', size = 'm' } = options;
  const iconOnly = !options.label && (options.icon ?? options.iconEnd) !== undefined;
  const el = h('button', {
    type: 'button',
    class: [
      'pp-btn',
      `pp-btn--${variant}`,
      size !== 'm' && `pp-btn--${size}`,
      options.block && 'pp-btn--block',
      iconOnly && 'pp-btn--icon',
    ]
      .filter(Boolean)
      .join(' '),
    'aria-label': options.ariaLabel,
  });
  if (options.icon) el.append(icon(options.icon));
  if (options.label) el.append(h('span', {}, options.label));
  if (options.iconEnd) el.append(icon(options.iconEnd));
  el.disabled = options.disabled ?? false;

  // :active is unreliable on touch screens, so the sink is driven by pointer events.
  const release = (): void => el.classList.remove('is-pressed');
  el.addEventListener('pointerdown', () => el.classList.add('is-pressed'));
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('pointerleave', release);
  el.addEventListener('click', (event) => {
    uiSound('tap');
    options.onPress?.(event);
  });
  return el;
}

// ---------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------

export interface CardOptions {
  title?: string;
  pad?: 's' | 'm' | 'l';
  /** No raised edge or shadow, for a card inside a card. */
  flat?: boolean;
}

export function card(options: CardOptions = {}, ...children: Child[]): HTMLDivElement {
  const el = h('div', {
    class: ['pp-card', options.pad && options.pad !== 'm' && `pp-card--${options.pad}`, options.flat && 'pp-card--flat']
      .filter(Boolean)
      .join(' '),
  });
  if (options.title) el.append(h('div', { class: 'pp-card__title' }, options.title));
  append(el, children);
  return el;
}

// ---------------------------------------------------------------------------
// Player chip
// ---------------------------------------------------------------------------

export type PlayerChipState = 'idle' | 'ready' | 'asleep' | 'out';

export interface PlayerChipOptions {
  name: string;
  avatar: AvatarSpec;
  state?: PlayerChipState;
  /** Shown after the name. */
  score?: number;
  /** `row` is a pill; `stack` is a big avatar standing on its name plate. */
  layout?: 'row' | 'stack';
  size?: 's' | 'm' | 'l';
}

export interface PlayerChipHandle {
  el: HTMLDivElement;
  update(patch: Partial<PlayerChipOptions>): void;
}

const STATE_ICON: Partial<Record<PlayerChipState, IconId>> = { ready: 'check', asleep: 'zzz', out: 'skull' };

export function playerChip(options: PlayerChipOptions): PlayerChipHandle {
  const current: PlayerChipOptions = { ...options };
  const stack = options.layout === 'stack';
  const size = options.size ?? 'm';
  const el = h('div', {
    class: ['pp-chip', stack && 'pp-chip--stack', size !== 'm' && `pp-chip--${size}`].filter(Boolean).join(' '),
  });
  const face = h('span', { class: 'pp-chip__face' });
  const svg = avatarSvg(current.avatar, { ring: stack });
  face.append(svg);
  const name = h('span', { class: 'pp-chip__name' });
  const tail = h('span', { class: 'pp-chip__tail' });
  if (stack) el.append(face, h('span', { class: 'pp-chip__plate' }, name, tail));
  else el.append(face, name, tail);

  const render = (): void => {
    const state = current.state ?? 'idle';
    el.dataset.state = state;
    setPlayerColor(el, current.avatar.color);
    updateAvatar(svg, current.avatar, {
      ring: stack,
      expression: state === 'asleep' ? 'asleep' : state === 'out' ? 'hit' : state === 'ready' ? 'happy' : 'idle',
    });
    name.textContent = current.name;
    tail.textContent = '';
    const stateIcon = STATE_ICON[state];
    if (stateIcon) tail.append(icon(stateIcon));
    if (current.score !== undefined) tail.append(String(current.score));
  };
  render();

  return {
    el,
    update(patch) {
      Object.assign(current, patch);
      render();
    },
  };
}

// ---------------------------------------------------------------------------
// Meter: a row of filled and empty markers (hearts, ammo)
// ---------------------------------------------------------------------------

export interface MeterHandle {
  el: HTMLSpanElement;
  set(filled: number, total?: number): void;
}

export function meter(options: { filled: number; total: number; icon?: IconId }): MeterHandle {
  const el = h('span', { class: 'pp-meter', role: 'img' });
  let total = options.total;
  const set = (filled: number, nextTotal = total): void => {
    total = nextTotal;
    el.textContent = '';
    el.setAttribute('aria-label', `${filled} / ${total}`);
    for (let i = 0; i < total; i++) {
      const mark = icon(options.icon ?? 'heart');
      if (i >= filled) mark.classList.add('is-empty');
      el.append(mark);
    }
  };
  set(options.filled);
  return { el, set };
}

// ---------------------------------------------------------------------------
// Timers. Times are in the clock given by `now` (pass the server-synced clock).
// ---------------------------------------------------------------------------

export interface TimerOptions {
  /** The clock deadlines are measured on. Default `Date.now`. */
  now?: () => number;
  /** Remaining time, in ms, at which the timer turns urgent. Default 5000. */
  lowAt?: number;
  onEnd?: () => void;
}

export interface TimerHandle {
  el: HTMLElement;
  /** Counts down to `endsAt`. `durationMs` is the full length, for the fill. */
  start(endsAt: number, durationMs: number): void;
  /** Freezes the display where it is. */
  pause(): void;
  /** Shows a fixed remaining time without running. */
  show(remainingMs: number, durationMs: number): void;
  stop(): void;
}

function makeTimer(el: HTMLElement, options: TimerOptions, paint: (remainingMs: number, fraction: number) => void): TimerHandle {
  const now = options.now ?? Date.now;
  const lowAt = options.lowAt ?? 5000;
  let frame = 0;
  let endsAt = 0;
  let duration = 1;
  let ended = false;

  const draw = (remaining: number): void => {
    const left = Math.max(0, remaining);
    paint(left, duration > 0 ? Math.min(1, left / duration) : 0);
    el.classList.toggle('is-low', left > 0 && left <= lowAt);
  };
  const tick = (): void => {
    const remaining = endsAt - now();
    draw(remaining);
    if (remaining <= 0) {
      frame = 0;
      if (!ended) {
        ended = true;
        options.onEnd?.();
      }
      return;
    }
    frame = requestAnimationFrame(tick);
  };
  const halt = (): void => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };

  return {
    el,
    start(end, durationMs) {
      halt();
      endsAt = end;
      duration = durationMs;
      ended = false;
      tick();
    },
    pause: halt,
    show(remainingMs, durationMs) {
      halt();
      duration = durationMs;
      draw(remainingMs);
    },
    stop() {
      halt();
      el.classList.remove('is-low');
    },
  };
}

/** A draining bar. The fill takes the player's colour where one is set. */
export function timerBar(options: TimerOptions = {}): TimerHandle {
  const fill = h('div', { class: 'pp-timerbar__fill' });
  const el = h('div', { class: 'pp-timerbar', role: 'timer' }, fill);
  return makeTimer(el, options, (_left, fraction) => {
    el.style.setProperty('--p', fraction.toFixed(4));
  });
}

/** Formats a remaining time: seconds under a minute, otherwise m:ss. */
export function formatTime(remainingMs: number): string {
  const total = Math.ceil(Math.max(0, remainingMs) / 1000);
  if (total < 60) return String(total);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** A ring that drains around the remaining time. Size it with `font-size`. */
export function timerClock(options: TimerOptions = {}): TimerHandle {
  const R = 42;
  const LENGTH = 2 * Math.PI * R;
  const el = h('div', { class: 'pp-clock', role: 'timer' });
  el.innerHTML =
    `<svg viewBox="0 0 100 100" aria-hidden="true">` +
    `<circle class="pp-clock__track" cx="50" cy="50" r="${R}" stroke-width="11"/>` +
    `<circle class="pp-clock__ring" cx="50" cy="50" r="${R}" stroke-width="11" stroke-dasharray="${LENGTH}"/></svg>`;
  const ring = el.querySelector<SVGCircleElement>('.pp-clock__ring')!;
  const digits = h('span', { class: 'pp-clock__digits' });
  el.append(digits);
  let shown = '';
  return makeTimer(el, options, (left, fraction) => {
    ring.style.strokeDashoffset = String(LENGTH * (1 - fraction));
    const text = formatTime(left);
    if (text !== shown) {
      shown = text;
      digits.textContent = text;
      el.classList.toggle('is-long', text.length > 2);
    }
  });
}

// ---------------------------------------------------------------------------
// Form controls
// ---------------------------------------------------------------------------

export interface TextFieldOptions {
  value?: string;
  placeholder?: string;
  maxLength?: number;
  /** Larger, centred text: name and code entry. */
  big?: boolean;
  /** Keyboard to show on phones. */
  inputMode?: 'text' | 'numeric';
  ariaLabel?: string;
  onInput?: (value: string) => void;
  /** Enter pressed. */
  onSubmit?: (value: string) => void;
}

export function textField(options: TextFieldOptions = {}): HTMLInputElement {
  const el = h('input', {
    class: `pp-field${options.big ? ' pp-field--big' : ''}`,
    type: 'text',
    placeholder: options.placeholder,
    maxlength: options.maxLength,
    inputmode: options.inputMode,
    'aria-label': options.ariaLabel ?? options.placeholder,
    autocomplete: 'off',
    autocapitalize: 'words',
    spellcheck: 'false',
    enterkeyhint: 'done',
  });
  el.value = options.value ?? '';
  el.addEventListener('input', () => options.onInput?.(el.value));
  el.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') options.onSubmit?.(el.value);
  });
  return el;
}

export interface ToggleHandle {
  el: HTMLButtonElement;
  set(value: boolean): void;
}

export function toggle(options: { label?: string; value?: boolean; ariaLabel?: string; onChange?: (value: boolean) => void }): ToggleHandle {
  let value = options.value ?? false;
  const el = h(
    'button',
    { type: 'button', class: 'pp-toggle', role: 'switch', 'aria-label': options.ariaLabel },
    h('span', { class: 'pp-toggle__track' }, h('span', { class: 'pp-toggle__knob' })),
    options.label && h('span', {}, options.label),
  );
  const set = (next: boolean): void => {
    value = next;
    el.setAttribute('aria-checked', String(value));
  };
  set(value);
  el.addEventListener('click', () => {
    set(!value);
    uiSound('toggle');
    options.onChange?.(value);
  });
  return { el, set };
}

export interface StepperHandle {
  el: HTMLDivElement;
  set(value: number): void;
}

export function stepper(options: {
  value: number;
  min: number;
  max: number;
  step?: number;
  format?: (value: number) => string;
  onChange?: (value: number) => void;
}): StepperHandle {
  let value = options.value;
  const step = options.step ?? 1;
  const format = options.format ?? String;
  const text = h('span', { class: 'pp-stepper__value' });
  const change = (delta: number): void => {
    set(Math.min(options.max, Math.max(options.min, value + delta)));
    options.onChange?.(value);
  };
  const less = button({ icon: 'arrow-left', variant: 'soft', size: 's', ariaLabel: 'Less', onPress: () => change(-step) });
  const more = button({ icon: 'arrow-right', variant: 'soft', size: 's', ariaLabel: 'More', onPress: () => change(step) });
  const el = h('div', { class: 'pp-stepper' }, less, text, more);
  const set = (next: number): void => {
    value = next;
    text.textContent = format(value);
    less.disabled = value <= options.min;
    more.disabled = value >= options.max;
  };
  set(value);
  return { el, set };
}

// ---------------------------------------------------------------------------
// Backdrop
// ---------------------------------------------------------------------------

/** Slow drifting shapes for behind the host screen. Put it first inside a `.pp-backdrop`. */
export function backdrop(count = 9): HTMLDivElement {
  const el = h('div', { class: 'pp-drift', 'aria-hidden': 'true' });
  // Fixed pseudo-random placement, so the screen looks the same after a refresh.
  let seed = 11;
  const next = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let i = 0; i < count; i++) {
    const shape = document.createElement('i');
    const size = 8 + next() * 18;
    shape.style.cssText =
      `width:${size.toFixed(1)}vmin;height:${size.toFixed(1)}vmin;` +
      `left:${(next() * 96 - 4).toFixed(1)}%;top:${(next() * 96 - 4).toFixed(1)}%;` +
      `animation-duration:${(22 + next() * 22).toFixed(0)}s;animation-delay:-${(next() * 20).toFixed(0)}s;` +
      `rotate:${(next() * 90).toFixed(0)}deg`;
    el.append(shape);
  }
  return el;
}
