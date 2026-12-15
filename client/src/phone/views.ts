// The phone's own screens (PLAN 5.3), as plain DOM. Views are dumb: they draw
// what they are given and report taps. The flow lives in app.ts.
//
// Copy rule: a label is a word or two and nothing has helper text under it.

import './lobby-stick.css';

import { AVATAR_EXTRAS, AVATAR_BODIES, AVATAR_FACES } from '../../../shared/avatar.ts';
import type { AvatarExpression, AvatarSpec } from '../../../shared/avatar.ts';
import type { IconId } from '../../../shared/controller.ts';
import { NAME_MAX_LENGTH, ROOM_CODE_LENGTH } from '../../../shared/limits.ts';
import { PLAYER_COLORS } from '../../../shared/palette.ts';
import type { ColorId } from '../../../shared/palette.ts';
import { LOBBY_STICK_ID, cleanName, isValidName } from '../../../shared/protocol.ts';
import type { PlayerPublic } from '../../../shared/protocol.ts';
import { avatarSvg, updateAvatar } from '../avatar/index.ts';
import { Frame } from '../controller-kit/geometry.ts';
import type { Box } from '../controller-kit/geometry.ts';
import { joystick } from '../controller-kit/parts.ts';
import type { PartContext, PartHandle } from '../controller-kit/runtime.ts';
import { icon } from '../design/index.ts';
import { button, h, playerChip, textField } from '../ui/index.ts';
import type { Child } from '../ui/index.ts';

export interface View {
  el: HTMLElement;
  dispose?(): void;
}

/** "482913" as "482 913". */
export function formatCode(code: string): string {
  const half = Math.ceil(code.length / 2);
  return `${code.slice(0, half)} ${code.slice(half)}`.trim();
}

export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

/** Plays a one-shot CSS animation class again, even if it is already on. */
function replay(el: HTMLElement, cls: string): void {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

function dots(): HTMLElement {
  return h('span', { class: 'ph-dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));
}

function wordmark(): HTMLElement {
  return h('div', { class: 'ph-wordmark pp-title' }, 'Pocketpad');
}

// ---------------------------------------------------------------------------
// Splash: shown while a saved session is being picked up
// ---------------------------------------------------------------------------

export function splashView(): View {
  return { el: h('div', { class: 'pp-page ph-view ph-splash' }, wordmark(), dots()) };
}

// ---------------------------------------------------------------------------
// Join, step one: the room code
// ---------------------------------------------------------------------------

export interface CodeView extends View {
  focus(): void;
  /** Wrong code: shake and clear. */
  reject(): void;
}

export function codeView(options: { value?: string; onDone(code: string): void }): CodeView {
  const boxes: HTMLElement[] = [];
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) boxes.push(h('span', { class: 'ph-code__box pp-number' }));
  const half = ROOM_CODE_LENGTH / 2;
  const row = h(
    'div',
    { class: 'ph-code__boxes', 'aria-hidden': 'true' },
    h('span', { class: 'ph-code__group' }, ...boxes.slice(0, half)),
    h('span', { class: 'ph-code__group' }, ...boxes.slice(half)),
  );
  // One real field lies over the boxes, so the numeric keypad, paste and
  // autofill all behave; the boxes only show what is in it.
  const input = h('input', {
    class: 'ph-code__input',
    type: 'text',
    inputmode: 'numeric',
    pattern: '[0-9]*',
    maxlength: ROOM_CODE_LENGTH,
    autocomplete: 'off',
    enterkeyhint: 'go',
    'aria-label': 'Code',
  });
  let timer: ReturnType<typeof setTimeout> | undefined;

  const paint = (): void => {
    const value = input.value;
    boxes.forEach((box, i) => {
      box.textContent = value[i] ?? '';
      box.classList.toggle('is-filled', i < value.length);
      box.classList.toggle('is-next', i === Math.min(value.length, ROOM_CODE_LENGTH - 1) && value.length < ROOM_CODE_LENGTH);
    });
  };
  const read = (): void => {
    const digits = input.value.replace(/\D/g, '').slice(0, ROOM_CODE_LENGTH);
    if (digits !== input.value) input.value = digits;
    paint();
    clearTimeout(timer);
    // A beat, so the last digit is seen landing before the screen changes.
    if (digits.length === ROOM_CODE_LENGTH) timer = setTimeout(() => options.onDone(digits), 160);
  };
  input.addEventListener('input', read);
  input.value = (options.value ?? '').replace(/\D/g, '').slice(0, ROOM_CODE_LENGTH);
  paint();

  const field = h('div', { class: 'ph-code' }, row, input);
  const el = h('div', { class: 'pp-page ph-view ph-join' }, wordmark(), h('div', { class: 'ph-join__body' }, h('div', { class: 'pp-small' }, 'Code'), field));
  return {
    el,
    focus: () => input.focus({ preventScroll: true }),
    reject() {
      clearTimeout(timer);
      input.value = '';
      paint();
      replay(field, 'is-shaking');
      input.focus({ preventScroll: true });
    },
    dispose: () => clearTimeout(timer),
  };
}

// ---------------------------------------------------------------------------
// Join, step two: the name
// ---------------------------------------------------------------------------

export interface NameView extends View {
  focus(): void;
  setBusy(busy: boolean): void;
  /** The name was refused: shake. */
  reject(): void;
}

export function nameView(options: { code: string; value?: string; onBack(): void; onJoin(name: string): void }): NameView {
  let busy = false;
  const submit = (): void => {
    const name = cleanName(field.value);
    if (busy || !isValidName(name)) {
      if (!busy) replay(field, 'is-shaking');
      return;
    }
    options.onJoin(name);
  };
  const field = textField({
    big: true,
    placeholder: 'Name',
    maxLength: NAME_MAX_LENGTH,
    value: options.value ?? '',
    onInput: () => sync(),
    onSubmit: submit,
  });
  const join = button({ label: 'Join', variant: 'primary', size: 'l', block: true, onPress: submit });
  const wait = dots();
  join.append(wait);
  const sync = (): void => {
    join.disabled = busy || !isValidName(cleanName(field.value));
    join.classList.toggle('is-busy', busy);
    field.disabled = busy;
  };
  sync();

  const back = button({ icon: 'arrow-left', variant: 'ghost', size: 's', ariaLabel: 'Back', onPress: options.onBack });
  const code = h('span', { class: 'ph-pill pp-number' }, icon('tv'), formatCode(options.code));
  const el = h(
    'div',
    { class: 'pp-page ph-view ph-join' },
    h('div', { class: 'ph-top' }, back, code, h('span', { class: 'ph-top__gap' })),
    h('div', { class: 'ph-join__body' }, field, join),
  );
  return {
    el,
    focus: () => field.focus({ preventScroll: true }),
    setBusy(next) {
      busy = next;
      sync();
    },
    reject() {
      replay(field, 'is-shaking');
      field.focus({ preventScroll: true });
    },
  };
}

// ---------------------------------------------------------------------------
// The menu row on the phone's own screens: leave (held) and mute
// ---------------------------------------------------------------------------

export const HOLD_MS = 900;

/** A button that only fires after being held down, with a fill that shows the wait. */
export function holdButton(options: { label: string; icon?: IconId; ms?: number; onConfirm(): void }): HTMLButtonElement {
  const ms = options.ms ?? HOLD_MS;
  const el = h(
    'button',
    { type: 'button', class: 'ph-hold', 'aria-label': `Hold: ${options.label}` },
    h('span', { class: 'ph-hold__fill' }),
    options.icon && icon(options.icon),
    h('span', {}, options.label),
  );
  el.style.setProperty('--hold-ms', `${ms}ms`);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = (): void => {
    clearTimeout(timer);
    timer = undefined;
    el.classList.remove('is-holding');
  };
  el.addEventListener('pointerdown', () => {
    stop();
    el.classList.add('is-holding');
    timer = setTimeout(() => {
      stop();
      options.onConfirm();
    }, ms);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) el.addEventListener(type, stop);
  return el;
}

export interface MenuOptions {
  muted: boolean;
  onMute(muted: boolean): void;
  onLeave(): void;
}

function menuRow(options: MenuOptions): HTMLElement {
  let muted = options.muted;
  const mute = h('button', { type: 'button', class: 'ph-iconbtn' });
  const paint = (): void => {
    mute.replaceChildren(icon(muted ? 'mute' : 'sound'));
    mute.setAttribute('aria-label', muted ? 'Sound on' : 'Sound off');
    mute.setAttribute('aria-pressed', String(muted));
  };
  paint();
  mute.addEventListener('click', () => {
    muted = !muted;
    paint();
    options.onMute(muted);
  });
  return h('div', { class: 'ph-top' }, holdButton({ label: 'Leave', icon: 'arrow-left', onConfirm: options.onLeave }), h('span', { class: 'ph-top__gap' }), mute);
}

// ---------------------------------------------------------------------------
// Room screens shown when the game has not put a controller on the phone
// ---------------------------------------------------------------------------

export interface RoomInfo {
  me: PlayerPublic;
  code: string;
  /** The game in play, if any. */
  game: string | null;
  /** 1 for the top of the session leaderboard. */
  rank: number;
}

/** lobby: waiting for a game · intro: Ready · watch: eyes on the TV · next: joined mid-game · results */
export type RoomKind = 'lobby' | 'intro' | 'watch' | 'next' | 'results';

export interface RoomView extends View {
  readonly kind: RoomKind;
  update(info: RoomInfo): void;
  /** Greys the lobby stick out (true) while the big screen's floor is stopped, or brings it back. */
  setStickOff?(off: boolean): void;
}

/** Where the lobby screen's little stick sends its value (PLAN 5.4). */
export interface LobbyStick {
  /** The stick's value, each axis -1 to 1. */
  axis(x: number, y: number): void;
  /** The thumb lifted, or the stick is going away: back to the middle. */
  release(): void;
  /** The server's clock, in ms. */
  now(): number;
}

export interface RoomViewOptions extends MenuOptions {
  kind: RoomKind;
  info: RoomInfo;
  onEdit(): void;
  onReady(ready: boolean): void;
  /** On the lobby screen: a small joystick under everything else, for the lobby playground. */
  stick?: LobbyStick;
  /** The stick starts greyed out: the big screen's floor is stopped. */
  stickOff?: boolean;
}

function boxOf(el: Element): Box {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

/**
 * The controller kit's own joystick, on the phone's lobby screen. It is never
 * drawn turned, so the glass and the stick share one set of coordinates.
 */
function lobbyStick(stick: LobbyStick, me: () => PlayerPublic): { el: HTMLElement; handle: PartHandle; setOff(off: boolean): void; dispose(): void } {
  const el = h('div', { class: 'ph-stickpad' });
  const context: PartContext = {
    slot: 'left',
    emit: () => false,
    axis: (x, y) => stick.axis(x, y),
    releaseAxis: () => stick.release(),
    now: () => stick.now(),
    frame: () => new Frame(boxOf(el), false),
    boxOf,
    point: (event) => ({ x: event.clientX, y: event.clientY }),
    sfx: () => {},
    vibrate: () => {},
    me,
    players: () => [me()],
  };
  const handle = joystick({ type: 'joystick', id: LOBBY_STICK_ID }, context);
  el.append(handle.el);
  // The stick rests in the middle of its pad, which only has a size once it is on the page.
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => handle.resize?.()) : null;
  observer?.observe(el);
  return {
    el,
    handle,
    setOff(off: boolean) {
      if (el.classList.contains('is-off') === off) return;
      el.classList.toggle('is-off', off);
      el.setAttribute('aria-disabled', String(off));
      if (off) handle.release?.();
    },
    dispose() {
      observer?.disconnect();
      handle.release?.();
      handle.destroy();
    },
  };
}

const ROOM_FACE: Record<RoomKind, AvatarExpression> = { lobby: 'happy', intro: 'idle', watch: 'idle', next: 'idle', results: 'cheer' };

export function roomView(options: RoomViewOptions): RoomView {
  const { kind } = options;
  let info = options.info;
  const face = avatarSvg(info.me.avatar, { expression: ROOM_FACE[kind] });
  const chip = playerChip({ name: info.me.name, avatar: info.me.avatar, size: 'l' });
  const title = h('div', { class: 'pp-title ph-room__title' });
  const pill = h('span', { class: 'ph-pill pp-number' });
  const foot = h('div', { class: 'ph-foot' });

  let ready: HTMLButtonElement | null = null;
  let stick: ReturnType<typeof lobbyStick> | null = null;
  if (kind === 'lobby') {
    foot.append(button({ label: 'Edit', icon: 'pencil', variant: 'player', size: 'l', block: true, onPress: options.onEdit }));
    if (options.stick) {
      stick = lobbyStick(options.stick, () => info.me);
      stick.setOff(options.stickOff === true);
    }
  } else if (kind === 'intro') {
    ready = button({ label: 'Ready', icon: 'check', variant: 'player', size: 'l', block: true, onPress: () => options.onReady(!info.me.ready) });
    ready.classList.add('ph-ready');
    foot.append(ready);
  }

  const paint = (): void => {
    const { me } = info;
    updateAvatar(face, me.avatar, { expression: kind === 'intro' && me.ready ? 'happy' : ROOM_FACE[kind] });
    chip.update({ name: me.name, avatar: me.avatar, ...(me.score > 0 && kind !== 'results' ? { score: me.score } : {}) });
    pill.replaceChildren();
    switch (kind) {
      case 'lobby':
        title.textContent = "You're in!";
        pill.append(icon('tv'), formatCode(info.code));
        break;
      case 'intro':
        title.textContent = info.game ?? 'Get ready';
        break;
      case 'watch':
        title.textContent = info.game ?? 'Playing';
        pill.append(icon('tv'), 'Watch');
        break;
      case 'next':
        title.textContent = 'Next game';
        pill.append(icon('clock'), info.game ?? 'Soon');
        break;
      case 'results':
        title.textContent = ordinal(info.rank);
        pill.append(icon('star'), String(me.score));
        break;
    }
    pill.hidden = pill.childNodes.length === 0;
    if (ready) {
      ready.classList.toggle('is-on', me.ready);
      ready.setAttribute('aria-pressed', String(me.ready));
    }
  };
  paint();

  const el = h(
    'div',
    { class: `pp-page ph-view ph-room ph-room--${kind}${stick ? ' has-stick' : ''}` },
    menuRow(options),
    h('div', { class: 'ph-room__body' }, h('div', { class: 'ph-room__face' }, face), chip.el, title, pill),
    foot,
    stick?.el ?? null,
  );
  return {
    el,
    kind,
    update(next) {
      info = next;
      paint();
      stick?.handle.resize?.();
    },
    setStickOff(off) {
      stick?.setOff(off);
    },
    dispose() {
      stick?.dispose();
      stick = null;
    },
  };
}

// ---------------------------------------------------------------------------
// Avatar customiser
// ---------------------------------------------------------------------------

export interface CustomiserState {
  /** What to show: the player's look, with any change still on its way to the server. */
  look: AvatarSpec;
  name: string;
  /** Colours other players hold, with who holds them. */
  owners: Map<ColorId, PlayerPublic>;
  /** A colour being claimed right now. */
  claiming: ColorId | null;
}

export interface CustomiserView extends View {
  update(state: CustomiserState): void;
  /** The name was refused: put the real one back and shake. */
  rejectName(name: string): void;
}

type Tab = 'color' | 'body' | 'face' | 'extra';
const TABS: { id: Tab; label: string }[] = [
  { id: 'color', label: 'Colour' },
  { id: 'body', label: 'Body' },
  { id: 'face', label: 'Face' },
  { id: 'extra', label: 'Extras' },
];

export function customiserView(options: {
  state: CustomiserState;
  onColor(color: ColorId): void;
  onLook(change: Partial<AvatarSpec>): void;
  onName(name: string): void;
  onDice(): void;
  onDone(): void;
}): CustomiserView {
  let state = options.state;
  let tab: Tab = 'color';

  const preview = avatarSvg(state.look, { expression: 'happy' });
  const stage = h('div', { class: 'ph-custom__preview' }, preview);
  const commitName = (): void => {
    const name = cleanName(nameField.value);
    if (!isValidName(name)) {
      nameField.value = state.name;
      return;
    }
    nameField.value = name;
    if (name !== state.name) options.onName(name);
  };
  const nameField = textField({ value: state.name, maxLength: NAME_MAX_LENGTH, ariaLabel: 'Name', onSubmit: () => nameField.blur() });
  nameField.classList.add('ph-custom__name');
  nameField.addEventListener('blur', commitName);

  const tabs = h('div', { class: 'ph-tabs', role: 'tablist' });
  const grid = h('div', { class: 'ph-grid', role: 'tabpanel' });

  const tile = (spec: AvatarSpec, on: boolean, label: string, pick: () => void): HTMLButtonElement => {
    const el = h('button', { type: 'button', class: `ph-tile${on ? ' is-on' : ''}`, 'aria-label': label, 'aria-pressed': String(on) }, avatarSvg(spec));
    el.addEventListener('click', pick);
    return el;
  };

  const paintGrid = (): void => {
    const { look } = state;
    grid.dataset.tab = tab;
    grid.replaceChildren();
    if (tab === 'color') {
      for (const color of PLAYER_COLORS) {
        const owner = state.owners.get(color.id);
        const mine = look.color === color.id;
        const el = h('button', {
          type: 'button',
          class: `ph-swatch${mine ? ' is-on' : ''}${owner ? ' is-taken' : ''}${state.claiming === color.id ? ' is-claiming' : ''}`,
          'aria-label': owner ? `${color.name}: ${owner.name}` : color.name,
          'aria-pressed': String(mine),
        });
        el.style.setProperty('--sw', color.base);
        el.style.setProperty('--sw-dark', color.dark);
        el.style.setProperty('--sw-on', color.on);
        if (owner) {
          // Taken: the owner looks out of the swatch, and it cannot be pressed.
          el.disabled = true;
          el.append(avatarSvg(owner.avatar), h('span', { class: 'ph-swatch__lock' }, icon('lock')));
        } else if (mine) {
          el.append(icon('check'));
        }
        el.addEventListener('click', () => options.onColor(color.id));
        grid.append(el);
      }
    } else if (tab === 'body') {
      for (const body of AVATAR_BODIES) grid.append(tile({ ...look, body }, look.body === body, body, () => options.onLook({ body })));
    } else if (tab === 'face') {
      for (const face of AVATAR_FACES) grid.append(tile({ ...look, face }, look.face === face, face, () => options.onLook({ face })));
    } else {
      for (const extra of AVATAR_EXTRAS) {
        grid.append(tile({ ...look, extra }, look.extra === extra, extra, () => options.onLook({ extra })));
      }
    }
  };

  const paintTabs = (): void => {
    tabs.replaceChildren(
      ...TABS.map(({ id, label }) => {
        const el = h('button', { type: 'button', class: `ph-tab${id === tab ? ' is-on' : ''}`, role: 'tab', 'aria-selected': String(id === tab) }, label);
        el.addEventListener('click', () => {
          tab = id;
          paintTabs();
          paintGrid();
        });
        return el;
      }),
    );
  };

  let shown = '';
  const paint = (): void => {
    updateAvatar(preview, state.look, { expression: 'happy' });
    const key = JSON.stringify(state.look);
    if (shown !== '' && shown !== key) replay(stage, 'is-popping');
    shown = key;
    if (document.activeElement !== nameField) nameField.value = state.name;
    paintGrid();
  };
  paintTabs();
  paint();

  const dice = button({ icon: 'dice', variant: 'soft', size: 'l', ariaLabel: 'Random', onPress: options.onDice });
  const done = button({
    label: 'Done',
    icon: 'check',
    variant: 'player',
    size: 'l',
    block: true,
    onPress: () => {
      commitName();
      options.onDone();
    },
  });
  const el = h('div', { class: 'pp-page ph-view ph-custom' }, stage, nameField, tabs, grid, h('div', { class: 'ph-foot ph-foot--row' }, dice, done));
  return {
    el,
    update(next) {
      state = next;
      paint();
    },
    rejectName(name) {
      nameField.value = name;
      replay(nameField, 'is-shaking');
    },
  };
}

// ---------------------------------------------------------------------------
// The bar above a practice controller during the intro: the game and Ready
// ---------------------------------------------------------------------------

export interface ReadyBar extends View {
  update(state: { game: string | null; ready: boolean; sideways: boolean }): void;
}

export function readyBar(options: { onReady(ready: boolean): void }): ReadyBar {
  let ready = false;
  const name = h('span', { class: 'ph-bar__game pp-label' });
  const btn = button({ label: 'Ready', icon: 'check', variant: 'player', size: 's', onPress: () => options.onReady(!ready) });
  btn.classList.add('ph-ready');
  const el = h('div', { class: 'ph-bar' }, name, btn);
  return {
    el,
    update(state) {
      ready = state.ready;
      name.textContent = state.game ?? '';
      btn.classList.toggle('is-on', ready);
      btn.setAttribute('aria-pressed', String(ready));
      // Beside a controller drawn on its side, the bar turns with it.
      el.classList.toggle('is-sideways', state.sideways);
    },
  };
}

// ---------------------------------------------------------------------------
// 3 · 2 · 1 · GO, in step with the big screen
// ---------------------------------------------------------------------------

export interface CountdownView extends View {
  /** `text` null hides it. A new text pops in. */
  show(text: string | null, sideways: boolean): void;
}

export function countdownView(): CountdownView {
  const num = h('div', { class: 'ph-count__num pp-display pp-number' });
  const el = h('div', { class: 'ph-count', 'aria-live': 'assertive' }, num);
  el.hidden = true;
  let shown: string | null = null;
  return {
    el,
    show(text, sideways) {
      el.classList.toggle('is-sideways', sideways);
      if (text === shown) return;
      shown = text;
      el.hidden = text === null;
      if (text === null) return;
      num.textContent = text;
      num.classList.toggle('is-go', text === 'GO');
      replay(num, 'is-popping');
    },
  };
}

// ---------------------------------------------------------------------------
// Overlays: something has happened to the connection or the room
// ---------------------------------------------------------------------------

export interface OverlayOptions {
  icon: IconId;
  title: string;
  /** Shows the waiting dots. */
  busy?: boolean;
  action?: { label: string; onPress(): void };
  /** Lets touches through to what is underneath (not used for anything that blocks play). */
  light?: boolean;
}

export function overlayView(options: OverlayOptions): View {
  const children: Child[] = [h('div', { class: 'ph-overlay__icon' }, icon(options.icon)), h('div', { class: 'pp-title' }, options.title)];
  if (options.busy) children.push(dots());
  if (options.action) {
    children.push(button({ label: options.action.label, variant: 'primary', size: 'l', block: true, onPress: options.action.onPress }));
  }
  const box = h('div', { class: 'pp-card ph-overlay__card', role: 'alertdialog', 'aria-label': options.title }, ...children);
  return { el: h('div', { class: `ph-overlay${options.light ? ' ph-overlay--light' : ''}` }, box) };
}
