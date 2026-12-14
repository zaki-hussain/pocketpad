// The phone-side controller runtime (PLAN 4). The host describes a screen as
// JSON; this lays it out from the registered parts, keeps it in step with
// patches, and sends input back tagged with the screen's revision.
//
// The phone holds no game code: everything it can show is a part in the
// registry below. A later wave adds a part with `registerPart` and nothing in
// this file changes.

import './kit.css';

import { MAX_ACTION_BUTTONS, TEMPLATE_ORIENTATION, applyPartPatch } from '../../../shared/controller.ts';
import type {
  BuzzPattern,
  ButtonPart,
  ControllerPart,
  ControllerScreen,
  Drawing,
  FormPrompt,
  PartEvent,
  PartId,
  PartOf,
  PartType,
  StatusPanelPart,
  TimerBarPart,
} from '../../../shared/controller.ts';
import type { HostToPhone, PlayerPublic, RoomSnapshot } from '../../../shared/protocol.ts';
import type { SfxName } from '../audio/phone.ts';
import { icon, setPlayerColor } from '../design/index.ts';
import { Store } from '../net/clients.ts';
import { h, playerChip } from '../ui/index.ts';
import type { PlayerChipHandle } from '../ui/index.ts';
import { Frame, keyboardCut, keyboardSqueezed, needsRotation } from './geometry.ts';
import type { Box } from './geometry.ts';

// ---------------------------------------------------------------------------
// What a part is
// ---------------------------------------------------------------------------

/** Where a template placed a part. A part may draw itself differently per slot. */
export type PartSlot =
  /** The thin strip along the top of `gamepad` and `tap`. */
  | 'strip'
  /** The stick side of a gamepad. */
  | 'left'
  /** The button side of a gamepad. */
  | 'right'
  /** The whole screen of the `tap` template. */
  | 'zone'
  /** The middle of a form. */
  | 'content'
  /** The middle of a message. */
  | 'main'
  /** Under the header of a form or message. */
  | 'timer'
  /** The footer button of a form or message. */
  | 'action';

/** Everything a part may use. It never touches the network or the page directly. */
export interface PartContext {
  readonly slot: PartSlot;
  /**
   * Sends a discrete event from this part, tagged with the screen's revision.
   * False when it could not go (the phone's link is down): don't show it as sent.
   */
  emit(event: PartEvent): boolean;
  /** Reports this part's stick value, each axis from -1 to 1. Rate limiting is handled for you. */
  axis(x: number, y: number): void;
  /** The thumb lifted: back to (0, 0). */
  releaseAxis(): void;
  /** The server's clock in ms, for anything timed. */
  now(): number;
  /**
   * How long, in ms, the game has stood still so far (paused, or the big screen
   * away). The game's own clock stops then, so a cooldown counts only the rest.
   */
  stoppedMs?(): number;
  /** The current stage frame. It changes on resize and rotation, so read it when needed, never keep it. */
  frame(): Frame;
  /** An element's box in stage coordinates, correct whether or not the stage is drawn rotated. */
  boxOf(el: Element): Box;
  /** A touch position in stage coordinates. */
  point(event: { clientX: number; clientY: number }): { x: number; y: number };
  sfx(name: SfxName): void;
  vibrate(pattern: number | number[]): void;
  /** This phone's player, once known. */
  me(): PlayerPublic | null;
  /** Everyone in the room, for parts that show people. */
  players(): PlayerPublic[];
}

export interface PartHandle<P extends ControllerPart = ControllerPart> {
  readonly el: HTMLElement;
  /** The part's props changed (a patch, or the same screen sent again). `part` is the full new state. */
  update(part: P): void;
  /** Let go of anything held: the page was hidden or the screen is going away. */
  release?(): void;
  /**
   * The same screen came again as a new revision: the host may have lost track
   * of what is held in a drop. Say again what is still pressed, as
   * `{ n: 'down', again: true }`, never as a new press.
   */
  resync?(): void;
  /** The stage changed size or orientation. */
  resize?(): void;
  /** The room changed (names, avatars, scores), for parts that show people. */
  roomChanged?(): void;
  destroy(): void;
}

export type PartFactory<P extends ControllerPart = ControllerPart> = (part: P, ctx: PartContext) => PartHandle<P>;

const registry = new Map<PartType, PartFactory>();

/**
 * Makes a part type available to every screen. Registering a type again
 * replaces the earlier factory.
 */
export function registerPart<T extends PartType>(type: T, factory: PartFactory<PartOf<T>>): void {
  registry.set(type, factory as unknown as PartFactory);
}

export function isPartRegistered(type: PartType): boolean {
  return registry.has(type);
}

const MISSING_ICON: Record<PartType, Parameters<typeof icon>[0]> = {
  tap: 'phone',
  button: 'bolt',
  joystick: 'steer',
  tilt: 'steer',
  choice: 'check',
  text: 'pencil',
  draw: 'pencil',
  card: 'eye',
  status: 'clock',
  timer: 'clock',
};

/** Stands in for a part type nobody has registered yet: neutral, silent, harmless. */
function missingPart(part: ControllerPart): PartHandle {
  const el = h('div', { class: 'ppk-missing', 'data-part': part.type }, icon(MISSING_ICON[part.type] ?? 'clock'));
  return { el, update() {}, destroy() {} };
}

// ---------------------------------------------------------------------------
// The runtime
// ---------------------------------------------------------------------------

/**
 * The slice of `PhoneClient` the runtime uses. `PhoneClient` satisfies it; so
 * does a small fake, which is how the demo page and the tests run.
 */
export interface ControllerClient {
  onHostMessage(listener: (payload: HostToPhone) => void): () => void;
  sendEvent(partId: PartId, event: PartEvent, rev: number): boolean;
  readonly inputs: {
    set(partId: PartId, x: number, y: number): void;
    release(partId: PartId): void;
    releaseAll(immediately?: boolean): void;
    /** Sends every off-centre value again: what the host last heard may be stale. */
    resync(): void;
  };
  serverNow(): number;
  me(): PlayerPublic | null;
  readonly room: { get(): RoomSnapshot | null; subscribe(listener: (room: RoomSnapshot | null) => void): () => void };
}

export interface ControllerRuntimeOptions {
  /** The runtime fills this element. Give it the whole phone screen. */
  mount: HTMLElement;
  client: ControllerClient;
  /** Phone audio, for press and buzz sounds. Silent without it. */
  audio?: { sfx(name: SfxName): unknown };
  /** For tests: the stage area on the glass. Default: measured from the DOM. */
  measure?: () => Box;
  /** For tests: an element's box on the glass. Default: getBoundingClientRect. */
  boxOf?: (el: Element) => Box;
  /** For tests. Default: navigator.vibrate where it exists. */
  vibrate?: (pattern: number | number[]) => void;
  /** For tests: the visual viewport, which the on-screen keyboard shrinks. Default: window.visualViewport. */
  viewport?: KeyboardViewport | null;
}

/** The slice of `VisualViewport` the runtime watches for the on-screen keyboard. */
export interface KeyboardViewport {
  readonly offsetTop: number;
  readonly height: number;
  addEventListener(type: 'resize' | 'scroll', listener: () => void): void;
  removeEventListener(type: 'resize' | 'scroll', listener: () => void): void;
}

export interface ControllerRuntime {
  /** The screen being shown; null when the host has set none. */
  readonly screen: Store<ControllerScreen | null>;
  /** Revision of the screen being shown; 0 before the first. */
  readonly rev: number;
  /** Re-measures and lays out again. Called automatically on resize. */
  relayout(): void;
  dispose(): void;
}

const BUZZ: Record<BuzzPattern, { sfx: SfxName; vibrate: number | number[] }> = {
  tap: { sfx: 'tap', vibrate: 12 },
  hit: { sfx: 'hit', vibrate: 60 },
  win: { sfx: 'win', vibrate: [30, 60, 30, 60, 90] },
  lose: { sfx: 'eliminated', vibrate: 160 },
  turn: { sfx: 'your-turn', vibrate: [25, 70, 25] },
};

interface Mounted {
  part: ControllerPart;
  slot: PartSlot;
  handle: PartHandle;
}

/** What makes two screens "the same layout", so the second can reuse the first's parts. */
function signature(screen: ControllerScreen, placed: Array<[ControllerPart, PartSlot]>): string {
  const prompt = screen.template === 'form' && screen.prompt ? 'prompt' : '';
  return [screen.template, prompt, ...placed.map(([part, slot]) => `${slot}:${part.type}:${part.id}`)].join('|');
}

export function createControllerRuntime(options: ControllerRuntimeOptions): ControllerRuntime {
  const { mount, client, audio } = options;
  const screenStore = new Store<ControllerScreen | null>(null);

  const stage = h('div', { class: 'ppk-stage' });
  const turnHint = h('div', { class: 'ppk-turn', 'aria-hidden': 'true' }, icon('rotate'));
  const area = h('div', { class: 'ppk-area' }, stage, turnHint);
  const root = h('div', { class: 'ppk pp-surface' }, area);
  root.hidden = true;
  mount.append(root);

  let rev = 0;
  let frame = new Frame({ x: 0, y: 0, width: 0, height: 0 }, false);
  let mounted = new Map<PartId, Mounted>();
  let currentSignature = '';
  let chip: PlayerChipHandle | null = null;
  let chipHolder: HTMLElement | null = null;
  let promptEl: HTMLElement | null = null;
  let disposed = false;
  /** Parts are being destroyed: their focus changes are not worth a layout. */
  let clearing = false;

  const clientBox = (el: Element): Box => {
    if (options.boxOf) return options.boxOf(el);
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  };

  // A `quiet` screen silences the phone: every kit sound and vibration passes here.
  let quiet = false;

  const vibrate = (pattern: number | number[]): void => {
    if (quiet) return;
    if (options.vibrate) return options.vibrate(pattern);
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
    } catch {
      // Not allowed before a gesture on some browsers; nothing to do.
    }
  };

  const sfx = (name: SfxName): void => {
    if (quiet) return;
    try {
      audio?.sfx(name);
    } catch {
      // Sound must never break input.
    }
  };

  // The game's clock stands still while the room is paused or the big screen is
  // away; cooldowns on the phone stand still with it, so they end when the
  // game's do.
  const pageNow = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  let stoppedSince: number | null = null;
  let stoppedTotal = 0;
  const stoppedMs = (): number => stoppedTotal + (stoppedSince === null ? 0 : pageNow() - stoppedSince);
  const noteStopped = (snapshot: RoomSnapshot | null): void => {
    const stopped = snapshot !== null && snapshot.phase !== 'lobby' && (snapshot.paused || !snapshot.hostConnected);
    if (stopped && stoppedSince === null) stoppedSince = pageNow();
    if (!stopped && stoppedSince !== null) {
      stoppedTotal += pageNow() - stoppedSince;
      stoppedSince = null;
    }
  };
  noteStopped(client.room.get());

  const contextFor = (partId: PartId, slot: PartSlot): PartContext => ({
    slot,
    emit: (event) => client.sendEvent(partId, event, rev),
    axis: (x, y) => client.inputs.set(partId, x, y),
    releaseAxis: () => client.inputs.release(partId),
    now: () => client.serverNow(),
    stoppedMs,
    frame: () => frame,
    boxOf: (el) => frame.boxToLocal(clientBox(el)),
    point: (event) => frame.toLocal(event.clientX, event.clientY),
    sfx,
    vibrate,
    me: () => client.me(),
    players: () => client.room.get()?.players ?? [],
  });

  // ---- Header ----

  const refreshHeader = (): void => {
    const me = client.me();
    root.dataset.player = me?.id ?? '';
    if (me) setPlayerColor(root, me.avatar.color);
    if (!chipHolder) return;
    if (!me) {
      chipHolder.textContent = '';
      chip = null;
      return;
    }
    const state = { name: me.name, avatar: me.avatar, score: me.score };
    if (chip) chip.update(state);
    else {
      chip = playerChip({ ...state, size: 's' });
      chipHolder.append(chip.el);
    }
  };

  const header = (): HTMLElement => {
    chip = null;
    chipHolder = h('div', { class: 'ppk-who' });
    return chipHolder;
  };

  // ---- Templates ----

  const place = (part: ControllerPart, slot: PartSlot): HTMLElement => {
    const factory = registry.get(part.type);
    let handle: PartHandle;
    try {
      handle = factory ? factory(part, contextFor(part.id, slot)) : missingPart(part);
    } catch (error) {
      console.error(`[controller-kit] part "${part.type}" failed to build`, error);
      handle = missingPart(part);
    }
    handle.el.dataset.slot = slot;
    mounted.set(part.id, { part, slot, handle });
    return handle.el;
  };

  const renderPrompt = (prompt: FormPrompt | undefined): void => {
    if (!promptEl) return;
    promptEl.textContent = '';
    promptEl.hidden = !prompt || (!prompt.text && !prompt.icon && !prompt.drawing);
    if (!prompt) return;
    if (prompt.icon) promptEl.append(icon(prompt.icon));
    if (prompt.text) promptEl.append(h('span', { class: 'ppk-prompt__text' }, prompt.text));
    if (prompt.drawing) promptEl.append(drawingCanvas(prompt.drawing));
  };

  /** The parts of a screen in the slots its template gives them, in layout order. */
  const slotsOf = (screen: ControllerScreen): Array<[ControllerPart, PartSlot]> => {
    const list: Array<[ControllerPart | undefined, PartSlot]> = [];
    switch (screen.template) {
      case 'gamepad':
        list.push([screen.status, 'strip'], [screen.left, 'left']);
        for (const b of screen.right.slice(0, MAX_ACTION_BUTTONS)) list.push([b, 'right']);
        break;
      case 'tap':
        list.push([screen.status, 'strip'], [screen.zone, 'zone']);
        break;
      case 'form':
        list.push([screen.timer, 'timer'], [screen.content, 'content'], [screen.action, 'action']);
        break;
      case 'message':
        list.push([screen.timer, 'timer'], [screen.status, 'main'], [screen.action, 'action']);
        break;
    }
    return list.filter((entry): entry is [ControllerPart, PartSlot] => entry[0] !== undefined);
  };

  const build = (screen: ControllerScreen): string => {
    const opt = <P extends ControllerPart>(part: P | undefined, slot: PartSlot): HTMLElement | null =>
      part ? place(part, slot) : null;
    promptEl = null;
    let body: HTMLElement;

    switch (screen.template) {
      case 'gamepad': {
        const buttons = screen.right.slice(0, MAX_ACTION_BUTTONS);
        body = h(
          'div',
          { class: 'ppk-pad' },
          h('div', { class: 'ppk-strip' }, header(), opt<StatusPanelPart>(screen.status, 'strip')),
          h('div', { class: 'ppk-pad__left' }, place(screen.left, 'left')),
          h(
            'div',
            { class: `ppk-pad__right ppk-pad__right--${buttons.length}` },
            ...buttons.map((b) => place(b, 'right')),
          ),
        );
        break;
      }
      case 'tap': {
        // The zone lies under the strip, which lets touches through: the whole screen taps.
        body = h(
          'div',
          { class: 'ppk-tapscreen' },
          place(screen.zone, 'zone'),
          h('div', { class: 'ppk-strip' }, header(), opt<StatusPanelPart>(screen.status, 'strip')),
        );
        break;
      }
      case 'form': {
        promptEl = h('div', { class: 'ppk-prompt' });
        const timer = opt<TimerBarPart>(screen.timer, 'timer');
        body = h(
          'div',
          { class: 'ppk-form' },
          h('div', { class: 'ppk-strip' }, header()),
          timer,
          promptEl,
          h('div', { class: 'ppk-form__content' }, place(screen.content, 'content')),
          screen.action ? h('div', { class: 'ppk-foot' }, opt<ButtonPart>(screen.action, 'action')) : null,
        );
        renderPrompt(screen.prompt);
        break;
      }
      case 'message': {
        const timer = opt<TimerBarPart>(screen.timer, 'timer');
        body = h(
          'div',
          { class: 'ppk-msg' },
          h('div', { class: 'ppk-strip' }, header()),
          timer,
          h('div', { class: 'ppk-msg__main' }, place(screen.status, 'main')),
          screen.action ? h('div', { class: 'ppk-foot' }, opt<ButtonPart>(screen.action, 'action')) : null,
        );
        break;
      }
      default: {
        body = h('div', { class: 'ppk-msg' });
        break;
      }
    }

    stage.append(body);
    stage.dataset.template = screen.template;
    refreshHeader();
    return signature(screen, slotsOf(screen));
  };

  // ---- Layout ----

  /** `fresh`: the parts were just built, so they need placing but nothing is held. */
  const relayout = (fresh = false): void => {
    const screen = screenStore.get();
    if (!screen) return;
    const box = options.measure ? options.measure() : clientBox(area);
    const wasRotated = frame.rotated;
    const orientation = TEMPLATE_ORIENTATION[screen.template] ?? 'any';
    const next = new Frame(box, needsRotation(orientation, box.width, box.height));
    const changed =
      next.rotated !== frame.rotated ||
      next.width !== frame.width ||
      next.height !== frame.height ||
      next.area.x !== frame.area.x ||
      next.area.y !== frame.area.y;
    frame = next;
    const style = frame.stageStyle();
    stage.style.width = style.width;
    stage.style.height = style.height;
    stage.style.transform = style.transform;
    // One unit for everything inside: phones differ by a third in size.
    const short = Math.min(frame.width, frame.height);
    stage.style.fontSize = `${Math.max(13, Math.min(20, short / 23)).toFixed(2)}px`;
    stage.dataset.shape = frame.width >= frame.height ? 'wide' : 'tall';
    root.dataset.rotated = String(frame.rotated);
    if (frame.rotated && !wasRotated) {
      // A wordless nudge to hold the phone sideways; it fades by itself.
      turnHint.classList.remove('is-on');
      void turnHint.offsetWidth;
      turnHint.classList.add('is-on');
    } else if (!frame.rotated) turnHint.classList.remove('is-on');
    // Anything held was aimed at the old layout.
    if (changed && !fresh) releaseHeld(false);
    if (changed || fresh) for (const { handle } of mounted.values()) handle.resize?.();
  };

  // ---- The on-screen keyboard ----

  // While a field in the controller has focus, the controller is fitted to the
  // part of its box the keyboard leaves in view, so the field and its button
  // never sit under the keys. `data-keyboard` on the root says it is up.
  const viewport =
    options.viewport !== undefined ? options.viewport : typeof window !== 'undefined' ? (window.visualViewport ?? null) : null;
  let cut = { top: 0, bottom: 0 };
  /** The page itself got shorter for the keyboard (Android's resize mode): nothing to cut, still up. */
  let squeezed = false;
  /** The controller's box while nothing is being typed, to tell when the keyboard shrinks the page. */
  let rest: Box | null = null;

  const typing = (): boolean => {
    const active = document.activeElement;
    return active instanceof HTMLElement && root.contains(active) && (active.isContentEditable || active.matches('input, textarea'));
  };

  /** True when the fit changed. */
  const fitKeyboard = (): boolean => {
    const box = clientBox(mount);
    const isTyping = typing();
    if (!isTyping || !rest || Math.abs(box.width - rest.width) >= 1) rest = box;
    const next = viewport && isTyping ? keyboardCut(box, { y: viewport.offsetTop, height: viewport.height }) : { top: 0, bottom: 0 };
    const nextSqueezed = isTyping && keyboardSqueezed(rest, box);
    if (next.top === cut.top && next.bottom === cut.bottom && nextSqueezed === squeezed) return false;
    cut = next;
    squeezed = nextSqueezed;
    const isCut = next.top > 0 || next.bottom > 0;
    root.style.top = isCut ? `${next.top}px` : '';
    root.style.bottom = isCut ? `${next.bottom}px` : '';
    if (isCut || squeezed) root.dataset.keyboard = 'up';
    else delete root.dataset.keyboard;
    return true;
  };
  const onKeyboard = (): void => {
    // A field let go of while its screen is taken down: the next screen fits itself.
    if (!clearing && fitKeyboard()) relayout(false);
  };

  // ---- Screen changes ----

  const releaseHeld = (immediately: boolean): void => {
    for (const { handle } of mounted.values()) {
      try {
        handle.release?.();
      } catch (error) {
        console.error('[controller-kit] release failed', error);
      }
    }
    client.inputs.releaseAll(immediately);
  };

  const clear = (): void => {
    releaseHeld(false);
    clearing = true;
    for (const { handle } of mounted.values()) {
      try {
        handle.destroy();
      } catch (error) {
        console.error('[controller-kit] destroy failed', error);
      }
    }
    clearing = false;
    mounted = new Map();
    currentSignature = '';
    chip = null;
    chipHolder = null;
    promptEl = null;
    stage.textContent = '';
  };

  const show = (screen: ControllerScreen | null, nextRev: number): void => {
    quiet = screen?.quiet === true;
    if (!screen) {
      clear();
      rev = nextRev;
      root.hidden = true;
      screenStore.set(null);
      return;
    }

    // The same layout again (a re-send after a reconnect, or a game refreshing
    // its screen): keep the parts, so a held stick or button is not dropped.
    const placed = slotsOf(screen);
    if (currentSignature !== '' && signature(screen, placed) === currentSignature) {
      const again = nextRev !== rev;
      rev = nextRev;
      for (const [part] of placed) {
        const entry = mounted.get(part.id);
        if (!entry) continue;
        entry.part = part;
        entry.handle.update(part);
        if (again) entry.handle.resync?.();
      }
      if (screen.template === 'form') renderPrompt(screen.prompt);
      screenStore.set(screen);
      return;
    }

    clear();
    rev = nextRev;
    root.hidden = false;
    currentSignature = build(screen);
    screenStore.set(screen);
    fitKeyboard();
    relayout(true);
  };

  const patch = (partId: PartId, change: Parameters<typeof applyPartPatch>[1], forRev: number): void => {
    if (forRev !== rev) return;
    const entry = mounted.get(partId);
    if (!entry) return;
    applyPartPatch(entry.part, change);
    entry.handle.update(entry.part);
  };

  const buzz = (pattern: BuzzPattern): void => {
    const feedback = BUZZ[pattern];
    if (!feedback) return;
    sfx(feedback.sfx);
    vibrate(feedback.vibrate);
  };

  const offMessage = client.onHostMessage((payload) => {
    if (disposed) return;
    switch (payload[0]) {
      case 's':
        show(payload[1], payload[2]);
        break;
      case 'p':
        patch(payload[1], payload[2], payload[3]);
        break;
      case 'b':
        buzz(payload[1]);
        break;
    }
  });

  // The host zeroes everyone's input while its own connection is down. A stick
  // held perfectly still would then read zero until it moved, so held values
  // are sent again the moment the big screen is back.
  let hostWasConnected = client.room.get()?.hostConnected ?? true;
  const offRoom = client.room.subscribe((snapshot) => {
    if (disposed) return;
    noteStopped(snapshot);
    if (snapshot) {
      if (snapshot.hostConnected && !hostWasConnected) client.inputs.resync();
      hostWasConnected = snapshot.hostConnected;
    }
    refreshHeader();
    for (const { handle } of mounted.values()) handle.roomChanged?.();
  });

  // ---- Page events ----

  const onHidden = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') return;
    releaseHeld(true);
  };
  const onLeave = (): void => releaseHeld(true);
  const onResize = (): void => {
    fitKeyboard();
    relayout(false);
  };

  const view = typeof window !== 'undefined' ? window : null;
  document.addEventListener('visibilitychange', onHidden);
  view?.addEventListener('pagehide', onLeave);
  view?.addEventListener('blur', onLeave);
  view?.addEventListener('resize', onResize);
  view?.addEventListener('orientationchange', onResize);
  viewport?.addEventListener('resize', onKeyboard);
  viewport?.addEventListener('scroll', onKeyboard);
  root.addEventListener('focusin', onKeyboard);
  root.addEventListener('focusout', onKeyboard);
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
  observer?.observe(area);

  return {
    screen: screenStore,
    get rev() {
      return rev;
    },
    relayout: () => relayout(false),
    dispose() {
      if (disposed) return;
      disposed = true;
      offMessage();
      offRoom();
      document.removeEventListener('visibilitychange', onHidden);
      view?.removeEventListener('pagehide', onLeave);
      view?.removeEventListener('blur', onLeave);
      view?.removeEventListener('resize', onResize);
      view?.removeEventListener('orientationchange', onResize);
      viewport?.removeEventListener('resize', onKeyboard);
      viewport?.removeEventListener('scroll', onKeyboard);
      observer?.disconnect();
      clear();
      root.remove();
    },
  };
}

// ---------------------------------------------------------------------------
// Drawings, shown read-only (a prompt to copy, a card). The draw pad itself
// arrives with the drawing games.
// ---------------------------------------------------------------------------

/** A canvas showing a finished drawing. It scales with its CSS width. */
export function drawingCanvas(drawing: Drawing, pixels = 480): HTMLCanvasElement {
  const aspect = drawing.aspect > 0 ? drawing.aspect : 1;
  const canvas = h('canvas', { class: 'ppk-drawing' });
  canvas.width = pixels;
  canvas.height = Math.round(pixels / aspect);
  canvas.style.aspectRatio = String(aspect);
  const g = canvas.getContext('2d');
  if (!g) return canvas;
  const k = pixels / 1000;
  g.fillStyle = drawing.bg;
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const stroke of drawing.strokes) {
    const p = stroke.p;
    if (p.length < 2) continue;
    g.strokeStyle = stroke.c;
    g.fillStyle = stroke.c;
    g.lineWidth = Math.max(1, stroke.w * k);
    if (p.length === 2) {
      g.beginPath();
      g.arc(p[0]! * k, p[1]! * k, g.lineWidth / 2, 0, Math.PI * 2);
      g.fill();
      continue;
    }
    g.beginPath();
    g.moveTo(p[0]! * k, p[1]! * k);
    for (let i = 2; i + 1 < p.length; i += 2) g.lineTo(p[i]! * k, p[i + 1]! * k);
    g.stroke();
  }
  return canvas;
}
