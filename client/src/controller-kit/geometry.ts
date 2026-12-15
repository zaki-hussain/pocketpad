// Pure geometry for the controller: where the stage sits, how a touch on the
// glass maps into it when it is drawn rotated, and what a thumb offset means as
// a stick value. No DOM in here, so all of it is unit-tested.

import type { Axis, JoystickPart, Orientation } from '../../../shared/controller.ts';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The stage: the rectangle a controller screen is laid out in.
 *
 * Browsers cannot be made to rotate and many phones have rotation locked
 * (PLAN 4.3), so a screen that wants landscape on a portrait viewport is drawn
 * turned a quarter clockwise and the player holds the phone sideways, top to
 * the left. `Frame` converts between the glass (client coordinates) and the
 * stage's own upright coordinates for both cases.
 */
export class Frame {
  /** The area on the glass the stage covers, in client coordinates. */
  readonly area: Box;
  /** True when the stage is drawn turned a quarter clockwise. */
  readonly rotated: boolean;
  /** Stage size in its own upright coordinates. */
  readonly width: number;
  readonly height: number;

  constructor(area: Box, rotated: boolean) {
    this.area = area;
    this.rotated = rotated;
    this.width = rotated ? area.height : area.width;
    this.height = rotated ? area.width : area.height;
  }

  /** A point on the glass, in stage coordinates. */
  toLocal(clientX: number, clientY: number): { x: number; y: number } {
    const px = clientX - this.area.x;
    const py = clientY - this.area.y;
    return this.rotated ? { x: py, y: this.area.width - px } : { x: px, y: py };
  }

  /** A movement on the glass, as a movement in stage coordinates. */
  vectorToLocal(dx: number, dy: number): { x: number; y: number } {
    // `+ 0` turns a negative zero into zero.
    return this.rotated ? { x: dy, y: -dx + 0 } : { x: dx, y: dy };
  }

  /** A box on the glass (e.g. from getBoundingClientRect), in stage coordinates. */
  boxToLocal(box: Box): Box {
    if (!this.rotated) return { x: box.x - this.area.x, y: box.y - this.area.y, width: box.width, height: box.height };
    // The box's top-right corner on the glass is its top-left on the stage.
    const corner = this.toLocal(box.x + box.width, box.y);
    return { x: corner.x, y: corner.y, width: box.height, height: box.width };
  }

  /** CSS that places an element of the stage's size over `area`. Offsets are relative to the area. */
  stageStyle(): { width: string; height: string; transform: string } {
    return {
      width: `${this.width}px`,
      height: `${this.height}px`,
      transform: this.rotated ? `translateX(${this.area.width}px) rotate(90deg)` : 'none',
    };
  }
}

/** The least height worth fitting a controller into above the keyboard. */
export const KEYBOARD_MIN_LEFT = 80;

/**
 * How far the on-screen keyboard cuts into a box, from its top and from its
 * bottom, in whole pixels. A phone's keyboard covers the page without resizing
 * it (iPhone, and Android by default): only the visual viewport shrinks, and the
 * browser may pan it to show the focused field. `box` is in client coordinates
 * and `visible` is the visual viewport's `offsetTop` and `height`, in the same
 * coordinates. Nothing is cut when the box is all in view, or when so little
 * would be left that the browser's own panning does better.
 */
export function keyboardCut(box: Box, visible: { y: number; height: number }): { top: number; bottom: number } {
  const none = { top: 0, bottom: 0 };
  if (!(box.height > 0) || !(visible.height > 0)) return none;
  // Sub-pixel differences are rounding, not a keyboard.
  const whole = (px: number): number => (px < 1 ? 0 : Math.ceil(px));
  const top = whole(visible.y - box.y);
  const bottom = whole(box.y + box.height - (visible.y + visible.height));
  if (box.height - top - bottom < KEYBOARD_MIN_LEFT) return none;
  return { top, bottom };
}

/** Whether a screen wanting `orientation` is drawn rotated in an area of this size. */
export function needsRotation(orientation: Orientation, width: number, height: number): boolean {
  return orientation === 'landscape' && height > width;
}

export const DEFAULT_DEAD_ZONE = 0.15;

/**
 * What a thumb offset from the stick's centre reads as. `dx`, `dy` are in
 * stage pixels, `radius` is the stick's travel. The result follows the
 * contract in shared/controller.ts: x right-positive, y down-positive, length
 * never above 1, exactly (0, 0) inside the dead zone.
 */
export function stickValue(
  dx: number,
  dy: number,
  radius: number,
  options: { mode?: JoystickPart['mode']; deadZone?: number } = {},
): Axis {
  const mode = options.mode ?? 'analog';
  const dead = Math.max(0, Math.min(0.9, options.deadZone ?? DEFAULT_DEAD_ZONE));
  if (radius <= 0) return { x: 0, y: 0 };

  if (mode === 'horizontal') {
    const raw = Math.max(-1, Math.min(1, dx / radius));
    const size = Math.abs(raw);
    if (size <= dead) return { x: 0, y: 0 };
    return { x: (Math.sign(raw) * (size - dead)) / (1 - dead), y: 0 };
  }

  const length = Math.min(1, Math.hypot(dx, dy) / radius);
  if (length <= dead) return { x: 0, y: 0 };
  let angle = Math.atan2(dy, dx);

  if (mode === '8way') {
    angle = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
    // Full strength, and diagonals keep length 1.
    return { x: tidy(Math.cos(angle)), y: tidy(Math.sin(angle)) };
  }

  const strength = (length - dead) / (1 - dead);
  return { x: tidy(Math.cos(angle) * strength), y: tidy(Math.sin(angle) * strength) };
}

/** Kills floating-point dust such as 6e-17, and negative zero. */
function tidy(value: number): number {
  return Math.abs(value) < 1e-9 ? 0 : value;
}

/**
 * Where the stick's centre should be after the thumb has moved to an offset of
 * (dx, dy) from it: unchanged while inside the travel, dragged along behind the
 * thumb beyond it, so reversing direction never needs a long swipe back.
 */
export function followOrigin(originX: number, originY: number, dx: number, dy: number, radius: number): { x: number; y: number } {
  const distance = Math.hypot(dx, dy);
  if (distance <= radius || distance === 0) return { x: originX, y: originY };
  const extra = (distance - radius) / distance;
  return { x: originX + dx * extra, y: originY + dy * extra };
}

/** Keeps a point at least `margin` inside a box (when the box is big enough). */
export function clampInto(x: number, y: number, box: Box, margin: number): { x: number; y: number } {
  if (box.width < margin * 2 || box.height < margin * 2) return { x, y };
  return {
    x: Math.max(box.x + margin, Math.min(box.x + box.width - margin, x)),
    y: Math.max(box.y + margin, Math.min(box.y + box.height - margin, y)),
  };
}

/** 1 → "1st", 2 → "2nd", 11 → "11th". */
export function ordinal(place: number): string {
  const n = Math.max(0, Math.floor(place));
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

/** How much shorter the controller must get, while a field has focus, to be the keyboard. */
export const KEYBOARD_MIN_SQUEEZE = 120;

/**
 * Whether the keyboard has shrunk the page itself: Android's resize mode (an
 * older Chrome, some in-app browsers), where nothing is cut because the whole
 * page got shorter. `rest` is the controller's box before the field had focus.
 * A change of width is the phone turning, not a keyboard.
 */
export function keyboardSqueezed(rest: Box, now: Box): boolean {
  return Math.abs(now.width - rest.width) < 1 && rest.height - now.height >= KEYBOARD_MIN_SQUEEZE;
}
