// Tilt (PLAN 4.1 and 4.3, `TiltPart` in shared/controller.ts): steer by tilting
// the phone like a steering wheel. The part owns the whole flow around the
// motion sensor:
//
//   stick  no sensor, not a secure page (plain HTTP), no reading within a short
//          wait, permission declined, or the player chose the stick: the kit's
//          joystick, left-right only for steering.
//   ask    iPhone: motion needs a tap before the browser will ask. A "Tilt" button.
//   wait   listening for the first reading.
//   tilt   live. The hold when tilt starts reads as centre, and a small button
//          recentres. A wheel (steering) or a ball (`axes: 'xy'`) moves with it.
//
// With `allowSwitch` (the default) one small button swaps tilt and stick, and
// the choice is kept on the phone for later screens.
//
// The maths is pure and exported, so every way of holding the phone is
// unit-tested: beta and gamma give the direction of "up" in the device's own
// axes, and the way the picture is drawn (the browser's rotation, plus a
// quarter turn when the kit draws the stage rotated) gives the picture's right
// and up in those same axes. Steering is how far the picture's right edge has
// dropped below level, which is the same whether the phone is held upright like
// a wheel or tipped back towards flat.

import './tilt.css';

import type { Axis, JoystickPart, TiltPart } from '../../../shared/controller.ts';
import { icon } from '../design/index.ts';
import { pageStorage } from '../net/clients.ts';
import { h } from '../ui/index.ts';
import { joystick } from './parts.ts';
import { registerPart } from './runtime.ts';
import type { PartContext, PartFactory, PartHandle } from './runtime.ts';

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------

/** Tilt in degrees for full deflection when the part gives no `maxAngle`. */
export const DEFAULT_MAX_ANGLE = 30;
/** Fraction of `maxAngle` around the centre that still reads as zero, so straight is easy to hold. */
export const TILT_DEAD_ZONE = 0.05;
/** Fraction of `maxAngle` that already reads as full, so full lock is easy to reach and hold. */
export const TILT_FULL_AT = 0.97;
/** How long to wait for a first reading before falling back to the stick. */
export const TILT_WAIT_MS = 1000;
/** Readings averaged into the centre when tilt starts or is recentred (fewer once CENTRE_MS has passed). */
export const CENTRE_SAMPLES = 3;
export const CENTRE_MS = 150;
/**
 * Smoothing: a one-euro filter on the angles. A steady hold is smoothed with
 * this cutoff; the faster the phone turns, the higher the cutoff
 * (SPEED_COEFFICIENT Hz per degree a second), so a quick turn comes through
 * with almost no lag.
 */
export const MIN_CUTOFF_HZ = 2;
export const SPEED_COEFFICIENT = 0.04;
/**
 * Chrome sends a reading only when the angle moves (about 0.1 degrees), so a
 * phone held dead still goes quiet. The output then keeps easing towards the
 * last reading: a step every EASE_STEP_MS, from EASE_AFTER_MS after it, until
 * smoothed and raw angles are within SETTLED_DEG.
 */
export const EASE_AFTER_MS = 40;
export const EASE_STEP_MS = 16;
export const SETTLED_DEG = 0.02;
/** How far the wheel on screen turns at full deflection, in degrees. */
export const WHEEL_TURN_DEG = 90;
/**
 * When the picture's top points further below level than this (a cosine), the
 * phone is held the other way round from the picture, and steering follows the hands.
 */
export const FLIP_BELOW = -0.6;

/** Where the player's choice of tilt or stick is kept on the phone. */
export const STEER_KEY = 'pocketpad:steer';

// ---------------------------------------------------------------------------
// Orientation maths
// ---------------------------------------------------------------------------

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

const clamp = (value: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, value));
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;

/** Kills floating-point dust such as 6e-17, and negative zero. */
function tidy(value: number): number {
  return Math.abs(value) < 1e-9 ? 0 : value;
}

/** An angle in degrees, in [0, 360). */
export function normAngle(deg: number): number {
  const a = deg % 360;
  return tidy(a < 0 ? a + 360 : a);
}

/** An angle difference in degrees, in [-180, 180). */
export function wrapDeg(deg: number): number {
  return normAngle(deg + 180) - 180;
}

/**
 * The direction of "up" in the device's own axes (x to the right of the screen
 * in its natural orientation, y to its top, z out of the glass), from a
 * deviceorientation event's beta and gamma. The W3C order is Z-X'-Y'', so this
 * is the third row of Rz(alpha) Rx(beta) Ry(gamma); alpha, the compass
 * heading, plays no part.
 */
export function worldUp(beta: number, gamma: number): Vec3 {
  const b = beta * RAD;
  const g = gamma * RAD;
  return { x: tidy(-Math.cos(b) * Math.sin(g)), y: tidy(Math.sin(b)), z: tidy(Math.cos(b) * Math.cos(g)) };
}

/** The picture's rightward and upward directions in device axes, for a picture turned `phi` degrees anticlockwise. */
export function pictureAxes(phi: number): { right: Vec3; up: Vec3 } {
  const c = tidy(Math.cos(phi * RAD));
  const s = tidy(Math.sin(phi * RAD));
  return { right: { x: c, y: tidy(-s), z: 0 }, up: { x: s, y: c, z: 0 } };
}

/**
 * How the picture is turned on the device, in degrees anticlockwise as the
 * player looks at it: the browser's own rotation (`screenAngle`) plus a quarter
 * turn when the kit draws a landscape stage on a portrait screen
 * (Frame.rotated: the phone is held with its top to the left).
 */
export function pictureAngle(screenAngle: number, rotated: boolean): number {
  return normAngle(screenAngle + (rotated ? 90 : 0));
}

/**
 * The hold, as two angles in degrees relative to the picture:
 *   roll   how far its right edge is below level (positive steers right)
 *   pitch  how far its top edge is raised from lying flat (90 is upright)
 */
export function holdAngles(up: Vec3, phi: number): { roll: number; pitch: number } {
  const axes = pictureAxes(phi);
  const roll = Math.asin(clamp(-dot(up, axes.right), -1, 1)) * DEG;
  const pitch = Math.atan2(dot(up, axes.up), up.z) * DEG;
  return { roll: tidy(roll), pitch: tidy(pitch) };
}

/**
 * The picture angle to steer by. Normally `base`; but when gravity says the
 * picture's top points clearly downwards, the phone is held the other way
 * round (a browser that reports its rotation the other way, or a rotation
 * lock), so steering follows the hands rather than the report. `flipped` is
 * the previous answer: the wide margin keeps it from chattering.
 */
export function heldAngle(base: number, up: Vec3, flipped: boolean): { phi: number; flipped: boolean } {
  let turned = flipped;
  let phi = normAngle(base + (turned ? 180 : 0));
  if (dot(up, pictureAxes(phi).up) < FLIP_BELOW) {
    turned = !turned;
    phi = normAngle(phi + 180);
  }
  return { phi, flipped: turned };
}

/**
 * Tilt away from the centre, in degrees, as an axis value with the joystick's
 * contract: x right-positive, y down-positive (top edge raised towards the
 * player), length at most 1, exactly zero inside the dead zone.
 */
export function tiltValue(roll: number, pitch: number, axes: TiltPart['axes'], maxAngle: number, deadZone = TILT_DEAD_ZONE): Axis {
  const max = Math.max(1, maxAngle);
  const dead = clamp(deadZone, 0, 0.9);
  const full = Math.max(dead + 0.05, TILT_FULL_AT);
  const strength = (size: number): number => clamp((size - dead) / (full - dead), 0, 1);
  if (axes !== 'xy') {
    const size = Math.abs(roll / max);
    if (size <= dead) return { x: 0, y: 0 };
    return { x: tidy(Math.sign(roll) * strength(size)), y: 0 };
  }
  const x = roll / max;
  const y = pitch / max;
  const length = Math.hypot(x, y);
  if (length <= dead) return { x: 0, y: 0 };
  const k = strength(length) / length;
  return { x: tidy(x * k), y: tidy(y * k) };
}

/**
 * One-euro filter (Casiez, Roussel and Vogel, 2012): a low-pass whose cutoff
 * rises with speed, so a steady hold is smoothed hard and a fast turn hardly at all.
 */
export class OneEuroFilter {
  private value: number | null = null;
  private speed = 0;
  private at = 0;
  private readonly minCutoff: number;
  private readonly coefficient: number;

  constructor(minCutoff = MIN_CUTOFF_HZ, coefficient = SPEED_COEFFICIENT) {
    this.minCutoff = minCutoff;
    this.coefficient = coefficient;
  }

  /** The smoothed value, given a new sample taken at `timeMs`. */
  next(sample: number, timeMs: number): number {
    if (this.value === null) {
      this.value = sample;
      this.speed = 0;
      this.at = timeMs;
      return sample;
    }
    const dt = Math.max(0.001, (timeMs - this.at) / 1000);
    this.at = timeMs;
    this.speed += smoothing(dt, 1) * ((sample - this.value) / dt - this.speed);
    const cutoff = this.minCutoff + this.coefficient * Math.abs(this.speed);
    this.value += smoothing(dt, cutoff) * (sample - this.value);
    return this.value;
  }

  reset(): void {
    this.value = null;
  }
}

function smoothing(dt: number, cutoffHz: number): number {
  const tau = 1 / (2 * Math.PI * cutoffHz);
  return 1 / (1 + tau / dt);
}

// ---------------------------------------------------------------------------
// The browser
// ---------------------------------------------------------------------------

type PermissionAsk = () => Promise<string>;

interface OrientationGlobals {
  isSecureContext?: boolean;
  DeviceOrientationEvent?: { requestPermission?: PermissionAsk };
  orientation?: unknown;
  screen?: { orientation?: { angle?: unknown } };
}

const env = (): OrientationGlobals => globalThis as unknown as OrientationGlobals;

/** Whether this page could ever read tilt: a secure page, on a browser with the API. */
export function tiltSupported(): boolean {
  const g = env();
  return g.isSecureContext === true && g.DeviceOrientationEvent != null;
}

/** iPhone's extra step: a tap must ask before any reading arrives. */
function permissionAsk(): PermissionAsk | null {
  const api = env().DeviceOrientationEvent;
  const ask = api?.requestPermission;
  return typeof ask === 'function' ? () => ask.call(api) : null;
}

/**
 * How the browser has turned the page, in degrees anticlockwise. The old
 * `window.orientation` comes first: it means the same everywhere, while
 * `screen.orientation.angle` has been reported the other way round on iPhone.
 * (heldAngle also checks the answer against gravity.)
 */
export function screenAngle(): number {
  const g = env();
  if (typeof g.orientation === 'number' && Number.isFinite(g.orientation)) return normAngle(g.orientation);
  const angle = g.screen?.orientation?.angle;
  if (typeof angle === 'number' && Number.isFinite(angle)) return normAngle(angle);
  return 0;
}

/** What this page has learned about tilt, shared by every tilt part it shows. */
const page = {
  permission: 'unknown' as 'unknown' | 'granted' | 'denied',
  sensor: 'unknown' as 'unknown' | 'works' | 'none',
};

/** Forgets what the page has learned about permission and the sensor. For tests. */
export function resetTiltPage(): void {
  page.permission = 'unknown';
  page.sensor = 'unknown';
}

function savedChoice(): 'stick' | 'tilt' | null {
  try {
    const value = pageStorage()?.getItem(STEER_KEY);
    return value === 'stick' || value === 'tilt' ? value : null;
  } catch {
    return null;
  }
}

function saveChoice(choice: 'stick' | 'tilt'): void {
  try {
    pageStorage()?.setItem(STEER_KEY, choice);
  } catch {
    // Storage blocked: the choice lasts for this screen only.
  }
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

// ---------------------------------------------------------------------------
// The look
// ---------------------------------------------------------------------------

function svg(markup: string, cls: string): SVGSVGElement {
  const holder = document.createElement('div');
  holder.innerHTML = `<svg class="${cls}" viewBox="-50 -50 100 100" aria-hidden="true">${markup}</svg>`;
  return holder.firstElementChild as SVGSVGElement;
}

interface Indicator {
  readonly el: HTMLElement;
  show(x: number, y: number): void;
  /** Springs back to the middle, as a recentre lands. */
  settle(): void;
}

/** Plays the springy return once. Live movement has no transition, so nothing lags. */
function settle(el: HTMLElement, reset: () => void): void {
  el.classList.remove('is-settling');
  void el.offsetWidth;
  el.classList.add('is-settling');
  reset();
  setTimeout(() => el.classList.remove('is-settling'), 320);
}

/** Steering: a wheel in the player's colour that turns with the phone, under a fixed pointer. */
function wheel(): Indicator {
  const turn = h(
    'div',
    { class: 'ppk-tilt__turn' },
    svg(
      '<circle class="ppk-tilt__rim-edge" r="38"/><circle class="ppk-tilt__rim" r="38"/>' +
        '<path class="ppk-tilt__spokes" d="M-35 3H35M0 3V36"/>' +
        '<circle class="ppk-tilt__hub" cy="3" r="11"/>' +
        '<path class="ppk-tilt__mark" d="M-8 -37.2A38 38 0 0 1 8 -37.2"/>',
      'ppk-tilt__wheel',
    ),
  );
  const el = h(
    'div',
    { class: 'ppk-tilt__dial' },
    svg('<path class="ppk-tilt__pointer" d="M-6.5 -50H6.5L0 -43Z"/>', 'ppk-tilt__frame'),
    h('div', { class: 'ppk-tilt__lip' }, turn),
  );
  return {
    el,
    show(x) {
      turn.style.transform = `rotate(${(x * WHEEL_TURN_DEG).toFixed(1)}deg)`;
    },
    settle() {
      settle(el, () => (turn.style.transform = 'rotate(0deg)'));
    },
  };
}

/** Two axes: a ball in a round well, like a spirit level. */
function bubble(): Indicator {
  const ball = h('div', { class: 'ppk-tilt__ball' });
  const el = h(
    'div',
    { class: 'ppk-tilt__dial ppk-tilt__dial--xy' },
    svg('<circle class="ppk-tilt__well" r="47"/><path class="ppk-tilt__cross" d="M-47 0H47M0 -47V47"/><circle class="ppk-tilt__cross" r="17"/>', 'ppk-tilt__frame'),
    ball,
  );
  // The ball is 30% of the well, so its centre travels 35% of the well: 117% of its own size.
  const travel = 116.7;
  return {
    el,
    show(x, y) {
      ball.style.transform = `translate(${(x * travel).toFixed(1)}%, ${(y * travel).toFixed(1)}%)`;
    },
    settle() {
      settle(el, () => (ball.style.transform = 'translate(0%, 0%)'));
    },
  };
}

/**
 * Two glyphs the shared icon set lacks, drawn in its style (24 grid, round 2.4
 * strokes): a joystick (the host library draws the same one for its cards) and
 * "centre", a target like a map's recentre button. If ICON_IDS gains them,
 * these become icon('joystick') and icon('centre').
 */
const GLYPHS = {
  stick: '<path d="M5 19.6h14M12 19.6v-9"/><circle cx="12" cy="7" r="3.8" fill="currentColor" stroke="none"/>',
  centre:
    '<circle cx="12" cy="12" r="6.4"/><circle cx="12" cy="12" r="2.3" fill="currentColor" stroke="none"/>' +
    '<path d="M12 2.6v2.6M12 18.8v2.6M2.6 12h2.6M18.8 12h2.6"/>',
} as const;

function glyph(name: keyof typeof GLYPHS): SVGSVGElement {
  const holder = document.createElement('div');
  holder.innerHTML =
    `<svg class="pp-icon" data-glyph="${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" ` +
    `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${GLYPHS[name]}</svg>`;
  return holder.firstElementChild as SVGSVGElement;
}

/** A small round button in a corner of the zone. */
function toolButton(cls: string, onPress: () => void): HTMLButtonElement {
  const el = h('button', { type: 'button', class: `pp-btn pp-btn--soft pp-btn--s pp-btn--icon ppk-tilt__tool ${cls}` });
  const up = (): void => el.classList.remove('is-pressed');
  el.addEventListener('pointerdown', () => el.classList.add('is-pressed'));
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', up);
  // A click, not a pointerdown: iPhone only lets a finished tap ask for motion.
  el.addEventListener('click', (event) => {
    event.preventDefault();
    onPress();
  });
  return el;
}

// ---------------------------------------------------------------------------
// The part
// ---------------------------------------------------------------------------

type Mode = 'tilt' | 'wait' | 'ask' | 'stick';

const asStick = (tilt: TiltPart): JoystickPart => ({
  type: 'joystick',
  id: tilt.id,
  mode: tilt.axes === 'xy' ? 'analog' : 'horizontal',
});

export const tiltPart: PartFactory<TiltPart> = (initial, ctx: PartContext): PartHandle<TiltPart> => {
  let part = initial;
  const view = h('div', { class: 'ppk-tilt__view' });
  const askButton = h(
    'button',
    { type: 'button', class: 'pp-btn pp-btn--primary pp-btn--l ppk-tilt__ask' },
    h('span', { class: 'ppk-tilt__rock' }, icon('phone')),
    h('span', {}, 'Tilt'),
  );
  const switchButton = toolButton('ppk-tilt__switch', () => toggle());
  const centreButton = toolButton('ppk-tilt__centre', () => recentre());
  centreButton.setAttribute('aria-label', 'Centre');
  centreButton.append(glyph('centre'));
  const el = h('div', { class: 'ppk-tilt' }, view, askButton, switchButton, centreButton);

  let mode: Mode = 'wait';
  /** What the part is trying to show; answers that arrive late are checked against it. */
  let wanted: 'tilt' | 'stick' = 'tilt';
  /** The stick is showing because tilt failed, not because the player chose it. */
  let fellBack = false;
  /** The fallback stick has been touched, so a sensor that wakes up late no longer takes over. */
  let stickUsed = false;
  let stick: PartHandle<JoystickPart> | null = null;
  let indicator: Indicator | null = null;
  let indicatorAxes: 'x' | 'xy' | null = null;
  let asking = false;
  let disposed = false;
  let waitTimer: ReturnType<typeof setTimeout> | 0 = 0;
  let face: 'stick' | 'tilt' | null = null;
  // The runtime patches the part object in place, so what it was is kept here.
  let shownAxes: 'x' | 'xy' = initial.axes === 'xy' ? 'xy' : 'x';
  let shownAllowed = initial.allowSwitch !== false;

  // Live tilt.
  let centre = { roll: 0, pitch: 0 };
  let centring: { roll: number; pitch: number; count: number; since: number } | null = null;
  let centreTimer: ReturnType<typeof setTimeout> | 0 = 0;
  /** The last reading this part heard. A still phone sends nothing new, so it stays true. */
  let latest: { beta: number; gamma: number } | null = null;
  /** The hold the output is easing towards, relative to the picture. */
  let hold: { roll: number; pitch: number } | null = null;
  let easeTimer: ReturnType<typeof setTimeout> | 0 = 0;
  /** The window has lost focus (a notification shade, a system dialog): steering waits for it to come back. */
  let blurred = false;
  let lastBase: number | null = null;
  let flipped = false;
  const filterX = new OneEuroFilter();
  const filterY = new OneEuroFilter();

  const axesOf = (p: TiltPart): 'x' | 'xy' => (p.axes === 'xy' ? 'xy' : 'x');
  const maxAngle = (): number => {
    const value = part.maxAngle;
    return clamp(typeof value === 'number' && Number.isFinite(value) ? value : DEFAULT_MAX_ANGLE, 5, 90);
  };
  const switchAllowed = (): boolean => part.allowSwitch !== false;
  /** Tilt could work here, as far as this page knows. */
  const tiltPossible = (): boolean => tiltSupported() && page.permission !== 'denied' && page.sensor !== 'none';
  const needsAsk = (): boolean => permissionAsk() !== null && page.permission !== 'granted';

  // ---- Drawing ----

  const render = (): void => {
    el.dataset.mode = mode;
    el.dataset.axes = axesOf(part);
    const live = mode === 'tilt' || mode === 'wait';
    view.hidden = !live;
    if (live && (!indicator || indicatorAxes !== axesOf(part))) {
      indicator?.el.remove();
      indicator = axesOf(part) === 'xy' ? bubble() : wheel();
      indicatorAxes = axesOf(part);
      view.append(indicator.el);
    }
    askButton.hidden = mode !== 'ask';
    askButton.disabled = asking;
    centreButton.hidden = mode !== 'tilt';
    switchButton.hidden = !switchAllowed() || !tiltPossible();
    // The switch shows where a tap takes you: a small stick, or a phone.
    const to = mode === 'stick' ? 'tilt' : 'stick';
    if (to !== face) {
      face = to;
      switchButton.dataset.to = to;
      switchButton.setAttribute('aria-label', to === 'tilt' ? 'Tilt' : 'Stick');
      switchButton.replaceChildren(to === 'tilt' ? icon('phone') : glyph('stick'));
    }
  };

  const measure = (): void => {
    const box = ctx.boxOf(el);
    const short = Math.min(box.width, box.height);
    if (short > 0) el.style.setProperty('--ppk-tilt-d', `${Math.round(short * 0.74)}px`);
  };

  // ---- Modes ----

  const stopWaiting = (): void => {
    if (waitTimer) clearTimeout(waitTimer);
    waitTimer = 0;
  };

  const dropStick = (): void => {
    if (!stick) return;
    stick.release?.();
    stick.destroy();
    stick.el.remove();
    stick = null;
  };

  const showStick = (failed: boolean): void => {
    stopWaiting();
    stopCentring();
    stopEasing();
    fellBack = failed;
    if (!failed) wanted = 'stick';
    if (mode !== 'stick') ctx.releaseAxis();
    mode = 'stick';
    if (!stick) {
      stickUsed = false;
      stick = joystick(asStick(part), ctx);
      el.prepend(stick.el);
      stick.resize?.();
    }
    render();
  };

  const stopEasing = (): void => {
    if (easeTimer) clearTimeout(easeTimer);
    easeTimer = 0;
  };

  const stopCentring = (): void => {
    if (centreTimer) clearTimeout(centreTimer);
    centreTimer = 0;
    centring = null;
  };

  /** Readings are not used: the page is hidden, or the window has lost focus. */
  const away = (): boolean => blurred || (typeof document !== 'undefined' && document.visibilityState === 'hidden');

  /** A reading as roll and pitch relative to the picture, however the phone is held. */
  const holdOf = (reading: { beta: number; gamma: number }): { roll: number; pitch: number } => {
    const up = worldUp(reading.beta, reading.gamma);
    const base = pictureAngle(screenAngle(), ctx.frame().rotated);
    if (base !== lastBase) {
      lastBase = base;
      flipped = false;
    }
    const held = heldAngle(base, up, flipped);
    flipped = held.flipped;
    return holdAngles(up, held.phi);
  };

  /** The centre is the average of what arrived; with nothing yet, the next reading finishes it. */
  const finishCentring = (): void => {
    if (!centring || centring.count === 0) return;
    centre = { roll: centring.roll / centring.count, pitch: centring.pitch / centring.count };
    stopCentring();
    filterX.reset();
    filterY.reset();
    // A phone held still may send nothing more: show how it is held against the new centre.
    easeSoon(0);
  };

  /** The hold from the last reading heard, which a still phone keeps true. */
  const seedHold = (): { roll: number; pitch: number } | null => {
    hold = latest ? holdOf(latest) : null;
    return hold;
  };

  /**
   * However the phone is held now is straight ahead. `seed` is that hold when
   * a reading has been heard (a still phone may send nothing more); without
   * one, the next readings, over CENTRE_MS at most, set the centre.
   */
  const beginCentring = (seed: { roll: number; pitch: number } | null): void => {
    stopEasing();
    stopCentring();
    filterX.reset();
    filterY.reset();
    ctx.releaseAxis();
    if (seed) {
      centre = { ...seed };
      return;
    }
    centring = { roll: 0, pitch: 0, count: 0, since: now() };
    centreTimer = setTimeout(() => {
      centreTimer = 0;
      finishCentring();
    }, CENTRE_MS);
  };

  /** Readings are flowing: show the wheel, and let the next few set the centre (from the last one heard when `seeded`). */
  const goLive = (seeded: boolean): void => {
    stopWaiting();
    dropStick();
    fellBack = false;
    wanted = 'tilt';
    mode = 'tilt';
    beginCentring(seeded ? seedHold() : null);
    render();
    indicator?.settle();
    ctx.sfx('confirm');
    ctx.vibrate(12);
  };

  const beginWait = (): void => {
    if (page.sensor === 'none') {
      showStick(true);
      return;
    }
    // Readings already came while the stick showed: a phone held still may send no more.
    if (latest && !away()) {
      goLive(true);
      return;
    }
    dropStick();
    mode = 'wait';
    render();
    stopWaiting();
    waitTimer = setTimeout(() => {
      waitTimer = 0;
      if (mode !== 'wait' || disposed) return;
      // Nothing came: no sensor, or one that will not talk to this page.
      page.sensor = 'none';
      showStick(true);
    }, TILT_WAIT_MS);
  };

  /**
   * Asks for motion. From a tap the browser may show its prompt; without one,
   * it can only report an earlier answer, or refuse because there was no tap.
   */
  const ask = (fromTap: boolean): void => {
    const request = permissionAsk();
    if (!request) return;
    asking = true;
    render();
    let pending: Promise<string>;
    try {
      pending = request();
    } catch (error) {
      pending = Promise.reject(error);
    }
    pending.then(
      (answer) => {
        asking = false;
        if (disposed) return;
        // The browser's question has closed, and with it any loss of focus it caused.
        if (fromTap) blurred = false;
        if (answer === 'granted') {
          page.permission = 'granted';
          if (wanted === 'tilt' && mode !== 'tilt') beginWait();
          else render();
          return;
        }
        page.permission = 'denied';
        if (fromTap) ctx.sfx('error');
        if (mode !== 'stick') showStick(true);
        else render();
      },
      () => {
        // Refused for want of a tap: offer the "Tilt" button.
        asking = false;
        if (disposed) return;
        if (wanted === 'tilt' && mode !== 'tilt') {
          dropStick();
          mode = 'ask';
        }
        render();
      },
    );
  };

  /** Tilt is wanted: start it, or find out why not. */
  const startTilt = (fromTap: boolean): void => {
    wanted = 'tilt';
    if (!tiltPossible()) {
      showStick(true);
      return;
    }
    if (!needsAsk()) {
      beginWait();
      return;
    }
    // From the switch the stick stays under the thumb while the browser asks.
    if (!fromTap || mode !== 'stick') {
      dropStick();
      mode = 'wait';
      render();
    }
    ask(fromTap);
  };

  const toggle = (): void => {
    if (!switchAllowed()) return;
    ctx.sfx('select');
    if (mode === 'stick') {
      saveChoice('tilt');
      startTilt(true);
    } else {
      saveChoice('stick');
      showStick(false);
    }
  };

  const recentre = (): void => {
    if (mode !== 'tilt') return;
    beginCentring(seedHold());
    indicator?.settle();
    ctx.sfx('tap');
    ctx.vibrate(10);
  };

  // ---- Readings ----

  /** Sends the smoothed value for the current hold; true once it has caught up with it. */
  const steer = (t: number): boolean => {
    if (!hold) return true;
    const roll = hold.roll - centre.roll;
    const pitch = wrapDeg(hold.pitch - centre.pitch);
    const x = filterX.next(roll, t);
    const y = filterY.next(pitch, t);
    // Close enough to see no difference: land exactly on the hold.
    const settled = Math.abs(x - roll) < SETTLED_DEG && Math.abs(y - pitch) < SETTLED_DEG;
    const value = settled ? tiltValue(roll, pitch, part.axes, maxAngle()) : tiltValue(x, y, part.axes, maxAngle());
    indicator?.show(value.x, value.y);
    ctx.axis(value.x, value.y);
    return settled;
  };

  /** Keeps easing towards the last reading after readings stop, until settled. */
  const ease = (): void => {
    easeTimer = 0;
    if (disposed || mode !== 'tilt' || centring || away() || !hold) return;
    if (!steer(now())) easeTimer = setTimeout(ease, EASE_STEP_MS);
  };

  const easeSoon = (delay: number): void => {
    stopEasing();
    if (mode === 'tilt' && !centring && !away() && hold) easeTimer = setTimeout(ease, delay);
  };

  const onReading = (reading: { beta: number; gamma: number }): void => {
    hold = holdOf(reading);
    const t = now();
    if (centring) {
      centring.roll += hold.roll;
      centring.pitch += hold.pitch;
      centring.count += 1;
      if (centring.count >= CENTRE_SAMPLES || t - centring.since >= CENTRE_MS) finishCentring();
      return;
    }
    stopEasing();
    if (!steer(t)) easeSoon(EASE_AFTER_MS);
  };

  const onOrientation = (event: Event): void => {
    if (disposed) return;
    const { beta, gamma } = event as unknown as { beta: unknown; gamma: unknown };
    const couldSwitch = !switchButton.hidden;
    if (typeof beta !== 'number' || typeof gamma !== 'number' || !Number.isFinite(beta) || !Number.isFinite(gamma)) {
      // A browser with no sensor says so with an empty reading.
      if (page.sensor !== 'works') {
        page.sensor = 'none';
        if (mode === 'wait') showStick(true);
        else render();
      }
      return;
    }
    page.sensor = 'works';
    // Readings only flow once motion is allowed.
    if (permissionAsk() !== null) page.permission = 'granted';
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    latest = { beta, gamma };
    // Out of focus, the hold is noted (and sets the centre if tilt is just starting) but nothing is steered until focus is back.
    if (blurred) {
      if (mode === 'wait' || mode === 'ask') goLive(true);
      return;
    }
    if (mode === 'stick') {
      // A sensor that wakes up late takes over from a fallback nobody has touched yet.
      if (fellBack && !stickUsed) goLive(false);
      else {
        if (couldSwitch !== (switchAllowed() && tiltPossible())) render();
        return;
      }
    } else if (mode !== 'tilt') goLive(false);
    onReading(latest);
  };

  const onVisibility = (): void => {
    if (disposed) return;
    if (document.visibilityState === 'hidden') {
      stopEasing();
      if (mode === 'tilt') ctx.releaseAxis();
      return;
    }
    // Back on the phone: what was heard before is stale, and however it is held now is the new centre.
    blurred = false;
    latest = null;
    hold = null;
    if (mode === 'tilt') beginCentring(null);
  };

  const onBlur = (): void => {
    if (disposed) return;
    blurred = true;
    stopEasing();
    if (mode === 'tilt') ctx.releaseAxis();
  };

  /** Focus is back (or the page was touched, which brings it): carry on from the same centre. */
  const onFocus = (): void => {
    if (disposed || !blurred) return;
    blurred = false;
    if (mode !== 'tilt' || !latest) return;
    if (centring) {
      onReading(latest);
      return;
    }
    hold = holdOf(latest);
    filterX.reset();
    filterY.reset();
    easeSoon(0);
  };

  el.addEventListener(
    'pointerdown',
    (event) => {
      if (stick && stick.el.contains(event.target as Node)) stickUsed = true;
    },
    true,
  );
  askButton.addEventListener('click', (event) => {
    event.preventDefault();
    if (mode !== 'ask' || asking) return;
    ctx.sfx('tap');
    ask(true);
  });

  const win = typeof window !== 'undefined' ? window : null;
  const listening = tiltSupported();
  if (listening) win?.addEventListener('deviceorientation', onOrientation);
  win?.addEventListener('blur', onBlur);
  win?.addEventListener('focus', onFocus);
  win?.addEventListener('pointerdown', onFocus, true);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);

  // ---- The first mode ----

  if (!tiltSupported()) showStick(true);
  else if (switchAllowed() && savedChoice() === 'stick') {
    showStick(false);
    // Learn quietly whether a later switch could work (iPhone: an earlier answer).
    if (needsAsk()) ask(false);
  } else startTilt(false);

  return {
    el,
    update(next) {
      part = next;
      const axesChanged = axesOf(part) !== shownAxes;
      const stoppedSwitching = shownAllowed && !switchAllowed();
      shownAxes = axesOf(part);
      shownAllowed = switchAllowed();
      stick?.update(asStick(part));
      if (axesChanged && mode === 'tilt') {
        filterX.reset();
        filterY.reset();
        ctx.releaseAxis();
      }
      // A game that stops letting players choose gets tilt where it can.
      if (stoppedSwitching && wanted === 'stick') startTilt(false);
      else render();
      // New props (maxAngle, axes) show at once, even on a phone held still.
      easeSoon(0);
    },
    release() {
      if (stick) {
        stick.release?.();
        return;
      }
      stopEasing();
      filterX.reset();
      filterY.reset();
      ctx.releaseAxis();
      // Only a new layout lets go while the page is in use: pick the hold up again.
      easeSoon(EASE_AFTER_MS);
    },
    resize() {
      measure();
      stick?.resize?.();
    },
    destroy() {
      disposed = true;
      stopWaiting();
      stopCentring();
      stopEasing();
      if (listening) win?.removeEventListener('deviceorientation', onOrientation);
      win?.removeEventListener('blur', onBlur);
      win?.removeEventListener('focus', onFocus);
      win?.removeEventListener('pointerdown', onFocus, true);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      dropStick();
      ctx.releaseAxis();
    },
  };
};

/** Registers this part. Called once by the kit's index. */
export function registerTilt(): void {
  registerPart('tilt', tiltPart);
}
