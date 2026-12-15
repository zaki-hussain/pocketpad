// Escape Crew's TV: one room per crew, side by side. Every colour comes from the
// theme; players are drawn with the shared avatar. Nothing here ever draws a
// clue: only the room, its props, the lock's slots and keys, and the crew.
//
// A room is drawn on a fixed 960 x 800 scene, scaled into its panel:
//   wall (top), floor (bottom), the door on the right with three padlocks (one
//   per lock), two lock objects on the floor, the active lock's prop on the
//   wall (picture frames, a coded board or a wheel), and the lock plate in the
//   middle: its slots filling as the keyholder taps, its keys small beneath.

import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU, clamp } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { AvatarDrawOptions, Player } from '../../sdk/types.ts';
import type { Lock, Room, Sym, Thing, WallLook, WindowLook } from './puzzle.ts';
import { drawSymbol } from './symbols.ts';

type G = CanvasRenderingContext2D;

export const SCENE = { w: 960, h: 800 } as const;
const GAP = 24;

/**
 * The round clock in the stage's top-right corner, as the HUD draws it (the
 * game builder's guide, "Where the HUD sits"): x 1674 to 1824, down to y 192
 * with its shadow. It is not up yet when the panels are placed, so it is kept
 * clear by hand; the score strip is measured (ctx.hud.top()).
 */
export const CLOCK = { left: 1674, bottom: 192, clear: 12 } as const;
/** Room for a crew label above a panel (its text runs about 32 px, centred 26 above the scene). */
export const TOP_LABEL_H = 48;

/**
 * Where the panels start: under the HUD (`hudTop`, from ctx.hud.top()). Two or
 * three crews side by side reach the clock's corner, so there the scene, under
 * its label, starts below the clock too. One crew's scene and a 2×2 grid's stay
 * left of it.
 */
export function panelTop(hudTop: number, count: number): number {
  const besideClock = count === 2 || count === 3;
  return besideClock ? Math.max(hudTop, CLOCK.bottom + CLOCK.clear - TOP_LABEL_H) : hudTop;
}

/** What a crew's panel shows. Plain data, built by the host each frame. */
export interface PanelView {
  room: Room;
  /** "Crew 2" when there is more than one crew. */
  label: string | null;
  /** The lock on show, in this crew's symbols; null once out. */
  lock: Lock | null;
  /** Keypad order, as on the keyholder's phone. */
  keys: readonly Sym[];
  /** 0–2: the lock being worked on; 3: out. */
  lockIndex: number;
  entry: readonly Sym[];
  hints: number;
  jammed: boolean;
  flashAge: number;
  openAge: number;
  hintAge: number;
  opening: boolean;
  /** Time since this crew got out; negative while inside. */
  escapeAge: number;
  lockedIn: boolean;
  /** The crew's escape time, once out. */
  time: string | null;
  members: { player: Player; key: boolean }[];
  /** Emptied by kicks. */
  empty: boolean;
  /** The room's clock has started. */
  started: boolean;
}

export interface Drawers {
  avatar(g: G, player: Player, x: number, y: number, size: number, options: AvatarDrawOptions): void;
  tag(g: G, player: Player, x: number, y: number, scale: number): void;
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

/** One copy fills the stage; 2 and 3 sit side by side; 4 make a 2 x 2 grid. */
/** Where a panel's crew label goes: above it, or beside it on the outer side. */
export type LabelSide = 'top' | 'left' | 'right';

/** A crew's panel on the stage, and where its label goes. */
export interface PanelRect extends Rect {
  side: LabelSide;
}

/** Room left beside a scene for a side label. */
export const SIDE_LABEL_W = 150;

export function panelRects(count: number, safe: Rect, top: number): PanelRect[] {
  const area = { x: safe.x, y: top, w: safe.w, h: safe.y + safe.h - top };
  if (count <= 1) return [{ ...area, side: 'top' }];
  if (count <= 3) {
    // Width is what limits these, so a label above costs nothing.
    const w = (area.w - GAP * (count - 1)) / count;
    return Array.from({ length: count }, (_, i) => ({ x: area.x + i * (w + GAP), y: area.y, w, h: area.h, side: 'top' as const }));
  }
  // A 2×2 grid is limited by height: labels go beside the panels, on the outer side,
  // and each scene keeps to the middle of the stage.
  const w = (area.w - GAP) / 2;
  const h = (area.h - GAP) / 2;
  return Array.from({ length: count }, (_, i) => ({
    x: area.x + (i % 2) * (w + GAP),
    y: area.y + Math.floor(i / 2) * (h + GAP),
    w,
    h,
    side: i % 2 === 0 ? ('left' as const) : ('right' as const),
  }));
}

/** Where the scene sits in a panel: as big as fits, leaving room for the crew label. */
export function sceneBox(rect: PanelRect, labelled: boolean): { x: number; y: number; k: number } {
  if (labelled && rect.side !== 'top') {
    const k = Math.min((rect.w - SIDE_LABEL_W) / SCENE.w, rect.h / SCENE.h);
    const w = SCENE.w * k;
    const h = SCENE.h * k;
    return { x: rect.side === 'left' ? rect.x + rect.w - w : rect.x, y: rect.y + (rect.h - h) / 2, k };
  }
  const labelH = labelled ? TOP_LABEL_H : 0;
  const k = Math.min(rect.w / SCENE.w, (rect.h - labelH) / SCENE.h);
  const w = SCENE.w * k;
  const h = SCENE.h * k;
  return { x: rect.x + (rect.w - w) / 2, y: rect.y + labelH + (rect.h - labelH - h) / 2, k };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function rr(g: G, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  if (typeof g.roundRect === 'function') g.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
  else g.rect(x, y, w, h);
}

function box(g: G, t: ThemeTokens, x: number, y: number, w: number, h: number, fill: string, r = 10, line = 1): void {
  rr(g, x, y, w, h, r);
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = t['outline-width'] * line;
  g.strokeStyle = t.outline;
  g.stroke();
}

function font(t: ThemeTokens, px: number): string {
  return `${t['weight-display']} ${Math.round(px)}px ${t['font-display']}`;
}

/** A small padlock, open or shut, centred on (x, y). */
function padlock(g: G, t: ThemeTokens, x: number, y: number, s: number, open: boolean): void {
  g.save();
  g.lineCap = 'round';
  g.lineWidth = s * 0.16;
  g.strokeStyle = t.outline;
  const lift = open ? s * 0.28 : 0;
  g.beginPath();
  g.arc(x, y - s * 0.12 - lift, s * 0.26, Math.PI, open ? Math.PI * 1.85 : TAU);
  if (!open) g.lineTo(x + s * 0.26, y);
  g.stroke();
  g.beginPath();
  g.moveTo(x - s * 0.26, y - s * 0.12 - lift);
  g.lineTo(x - s * 0.26, y - (open ? lift * 0.2 : 0));
  g.stroke();
  box(g, t, x - s * 0.4, y - s * 0.08, s * 0.8, s * 0.6, open ? t.good : t['world-item'], s * 0.14, 1);
  if (!open) {
    g.beginPath();
    g.arc(x, y + s * 0.18, s * 0.07, 0, TAU);
    g.fillStyle = t.outline;
    g.fill();
  }
  g.restore();
}

/** A soft pulsing ring around the thing being worked on. */
function glow(g: G, t: ThemeTokens, x: number, y: number, w: number, h: number, now: number): void {
  g.save();
  g.globalAlpha = 0.35 + 0.25 * Math.sin(now / 260);
  g.lineWidth = 10;
  g.strokeStyle = t.warn;
  rr(g, x - 12, y - 12, w + 24, h + 24, 22);
  g.stroke();
  g.restore();
}

/** Little bursts when something opens. */
function sparkle(g: G, t: ThemeTokens, x: number, y: number, age: number): void {
  if (age < 0 || age > 900) return;
  const f = age / 900;
  g.save();
  g.globalAlpha = 1 - f;
  g.strokeStyle = t.warn;
  g.lineWidth = 6;
  g.lineCap = 'round';
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    const r0 = 30 + 70 * f;
    g.beginPath();
    g.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0);
    g.lineTo(x + Math.cos(a) * (r0 + 22), y + Math.sin(a) * (r0 + 22));
    g.stroke();
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// The room
// ---------------------------------------------------------------------------

const WALL_H = 560;

function wallPattern(g: G, t: ThemeTokens, look: WallLook): void {
  g.save();
  g.strokeStyle = t['world-line'];
  g.fillStyle = t['world-line'];
  g.globalAlpha = 0.5;
  g.lineWidth = 4;
  switch (look) {
    case 'stripes':
      for (let x = 30; x < SCENE.w; x += 80) g.fillRect(x, 0, 28, WALL_H);
      break;
    case 'bricks':
      for (let r = 0; r * 44 < WALL_H; r++) {
        g.beginPath();
        g.moveTo(0, r * 44);
        g.lineTo(SCENE.w, r * 44);
        for (let x = (r % 2) * 55; x < SCENE.w; x += 110) {
          g.moveTo(x, r * 44);
          g.lineTo(x, r * 44 + 44);
        }
        g.stroke();
      }
      break;
    case 'planks':
      for (let y = 46; y < WALL_H; y += 46) {
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(SCENE.w, y);
        g.stroke();
      }
      break;
    case 'tiles':
      for (let y = 60; y < WALL_H; y += 60) {
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(SCENE.w, y);
        g.stroke();
      }
      for (let x = 60; x < SCENE.w; x += 60) {
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, WALL_H);
        g.stroke();
      }
      break;
    case 'dots':
      for (let y = 30; y < WALL_H; y += 56) for (let x = 30 + ((y / 56) % 2) * 28; x < SCENE.w; x += 56) {
        g.beginPath();
        g.arc(x, y, 5, 0, TAU);
        g.fill();
      }
      break;
    case 'panels':
      for (let x = 20; x + 140 < SCENE.w; x += 160) {
        rr(g, x, 330, 140, 200, 10);
        g.stroke();
      }
      break;
  }
  g.restore();
}

function windowPane(g: G, t: ThemeTokens, look: WindowLook): void {
  if (look === 'none') return;
  const x = 800;
  const y = 36;
  const w = 130;
  const h = 110;
  box(g, t, x - 8, y - 8, w + 16, h + 16, t['world-wall-edge'], 14);
  g.save();
  rr(g, x, y, w, h, 8);
  g.clip();
  g.fillStyle = look === 'day' ? t['world-item'] : t['world-void'];
  g.fillRect(x, y, w, h);
  if (look === 'day') {
    g.beginPath();
    g.arc(x + 92, y + 34, 18, 0, TAU);
    g.fillStyle = t.warn;
    g.fill();
  } else if (look === 'night') {
    g.fillStyle = t['world-item'];
    for (const [sx, sy] of [
      [22, 24],
      [64, 18],
      [104, 40],
      [40, 70],
      [88, 86],
    ] as const) {
      g.beginPath();
      g.arc(x + sx, y + sy, 3.5, 0, TAU);
      g.fill();
    }
  } else {
    g.strokeStyle = t['world-line'];
    g.lineWidth = 5;
    g.lineCap = 'round';
    for (let r = 0; r < 3; r++) {
      g.beginPath();
      for (let i = 0; i <= 13; i++) {
        const px = x + i * 10;
        const py = y + 50 + r * 22 + Math.sin(i * 1.2 + r) * 5;
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.stroke();
    }
  }
  g.restore();
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = 6;
  g.beginPath();
  g.moveTo(x + w / 2, y);
  g.lineTo(x + w / 2, y + h);
  g.moveTo(x, y + h / 2);
  g.lineTo(x + w, y + h / 2);
  g.stroke();
}

/** Where each lock's thing stands: the two objects on the floor, then the door. */
const SPOTS = [
  { x: 25, y: 470, w: 140, h: 170 },
  { x: 620, y: 470, w: 140, h: 170 },
  { x: 790, y: 210, w: 150, h: 350 },
] as const;

function drawThing(g: G, t: ThemeTokens, thing: Thing, spot: { x: number; y: number; w: number; h: number }, open: boolean): void {
  const { x, y, w, h } = spot;
  const bottom = y + h;
  const cx = x + w / 2;
  // A shadow on the floor.
  g.beginPath();
  g.ellipse(cx, bottom, w * 0.55, 14, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
  const body = t['world-wall'];
  const edge = t['world-wall-edge'];
  switch (thing) {
    case 'chest': {
      const bh = 90;
      box(g, t, x, bottom - bh, w, bh, body, 12);
      g.fillStyle = edge;
      g.fillRect(x + 6, bottom - bh + 30, w - 12, 8);
      if (open) {
        g.save();
        g.translate(x, bottom - bh);
        g.rotate(-0.9);
        box(g, t, 0, -36, w, 36, body, 12);
        g.restore();
        g.beginPath();
        g.ellipse(cx, bottom - bh + 4, w * 0.4, 10, 0, 0, TAU);
        g.fillStyle = t.warn;
        g.fill();
      } else {
        box(g, t, x - 4, bottom - bh - 34, w + 8, 40, body, 14);
        padlock(g, t, cx, bottom - bh + 14, 40, false);
      }
      break;
    }
    case 'crate': {
      const bh = 110;
      box(g, t, x, bottom - bh, w, bh, body, 6);
      g.strokeStyle = edge;
      g.lineWidth = 8;
      g.beginPath();
      g.moveTo(x + 10, bottom - bh + 10);
      g.lineTo(x + w - 10, bottom - 10);
      g.moveTo(x + w - 10, bottom - bh + 10);
      g.lineTo(x + 10, bottom - 10);
      g.stroke();
      if (open) {
        g.save();
        g.translate(x + w, bottom - bh);
        g.rotate(0.5);
        box(g, t, -10, -20, w * 0.8, 20, body, 4);
        g.restore();
      } else {
        box(g, t, x - 4, bottom - bh - 18, w + 8, 20, body, 4);
        padlock(g, t, cx, bottom - bh + 30, 40, false);
      }
      break;
    }
    case 'cabinet': {
      box(g, t, x, y, w, h, body, 12);
      if (open) {
        rr(g, x + 10, y + 10, w - 20, h - 20, 6);
        g.fillStyle = t['world-void'];
        g.fill();
        g.fillStyle = t.warn;
        g.fillRect(x + 20, y + h * 0.45, w - 40, 8);
        box(g, t, x - 26, y + 8, 30, h - 16, body, 6);
        box(g, t, x + w - 4, y + 8, 30, h - 16, body, 6);
      } else {
        g.strokeStyle = edge;
        g.lineWidth = 5;
        g.beginPath();
        g.moveTo(cx, y + 12);
        g.lineTo(cx, y + h - 12);
        g.stroke();
        padlock(g, t, cx, y + h * 0.45, 40, false);
      }
      break;
    }
    case 'safe': {
      const s = Math.min(w, 140);
      const sy = bottom - s;
      box(g, t, cx - s / 2, sy, s, s, body, 14);
      if (open) {
        rr(g, cx - s / 2 + 12, sy + 12, s - 24, s - 24, 8);
        g.fillStyle = t['world-void'];
        g.fill();
        g.beginPath();
        g.arc(cx, sy + s / 2, 14, 0, TAU);
        g.fillStyle = t.warn;
        g.fill();
        box(g, t, cx - s / 2 - 36, sy + 6, 40, s - 12, body, 8);
      } else {
        g.beginPath();
        g.arc(cx, sy + s / 2, 30, 0, TAU);
        g.fillStyle = t['world-item'];
        g.fill();
        g.lineWidth = t['outline-width'];
        g.strokeStyle = t.outline;
        g.stroke();
        padlock(g, t, cx, sy + s / 2 + 2, 34, false);
      }
      break;
    }
    case 'clock': {
      const cw = 96;
      box(g, t, cx - cw / 2, y, cw, h, body, 14);
      g.beginPath();
      g.arc(cx, y + 48, 32, 0, TAU);
      g.fillStyle = t['world-item'];
      g.fill();
      g.lineWidth = t['outline-width'];
      g.strokeStyle = t.outline;
      g.stroke();
      g.beginPath();
      g.moveTo(cx, y + 48);
      g.lineTo(cx, y + 28);
      g.moveTo(cx, y + 48);
      g.lineTo(cx + 14, y + 54);
      g.stroke();
      if (open) {
        rr(g, cx - 30, y + 96, 60, h - 110, 8);
        g.fillStyle = t['world-void'];
        g.fill();
        g.beginPath();
        g.arc(cx, y + h - 34, 12, 0, TAU);
        g.fillStyle = t.warn;
        g.fill();
      } else {
        padlock(g, t, cx, y + 120, 36, false);
      }
      break;
    }
    case 'door':
      break;
  }
}

function drawDoor(g: G, t: ThemeTokens, solved: number, out: boolean, outAge: number): void {
  const { x, y, w, h } = SPOTS[2];
  box(g, t, x - 12, y - 12, w + 24, h + 12, t['world-wall-edge'], 16);
  rr(g, x, y, w, h, 10);
  g.fillStyle = t['world-void'];
  g.fill();
  const swing = out ? clamp(outAge / 500, 0, 1) : 0;
  const dw = w * (1 - swing * 0.82);
  // The door itself, swinging in on its left hinge.
  box(g, t, x, y, dw, h, t['world-wall'], 10);
  if (swing < 0.6) {
    for (let i = 0; i < 3; i++) padlock(g, t, x + dw - 34, y + 90 + i * 90, 44, i < solved);
    g.beginPath();
    g.arc(x + 26, y + h * 0.55, 9, 0, TAU);
    g.fillStyle = t['world-item'];
    g.fill();
  }
}

// ---------------------------------------------------------------------------
// The lock: prop, plate, slots
// ---------------------------------------------------------------------------

const PLATE = { x: 190, y: 300, w: 420, h: 266 } as const;
const SLOT = 84;
const SLOT_GAP = 14;
const SLOT_Y = PLATE.y + 60;
/** The keys, under the slots in two rows. */
const KEY = 58;
const KEY_ROWS = [PLATE.y + 148, PLATE.y + 218] as const;

const slotX = (i: number, len: number): number => PLATE.x + PLATE.w / 2 + (i - (len - 1) / 2) * (SLOT + SLOT_GAP);

/** The smallest text on the TV, in stage pixels: scene text is sized up so it never draws smaller. */
export const MIN_TEXT_PX = 30;
/** The smallest symbol on the TV, in stage pixels. */
export const MIN_ICON_PX = 28;
/** The smallest name tag. */
export const TAG_MIN_SCALE = 0.72;

/** A symbol's size in scene units: as designed, or bigger where the scene is drawn small. `k`: the scene's scale. */
const iconSize = (base: number, k: number): number => Math.max(base, MIN_ICON_PX / k);
/** A text size in scene units, the same way. */
const textSize = (base: number, k: number): number => Math.max(base, MIN_TEXT_PX / k);

/** Rows of up to `per`, as even as they go: 7 is 4 and 3. */
function rowsOf<T>(items: readonly T[], per: number): T[][] {
  const rows = Math.max(1, Math.ceil(items.length / per));
  const size = Math.ceil(items.length / rows);
  return Array.from({ length: rows }, (_, r) => items.slice(r * size, (r + 1) * size));
}

/** The gallery: every key in a numbered frame, two rows on the wall. */
function drawFrames(g: G, t: ThemeTokens, frames: readonly Sym[], k: number): void {
  const fw = 112;
  const fh = 140;
  const step = 150;
  const fs = textSize(34, k);
  const icon = iconSize(56, k);
  let n = 0;
  rowsOf(frames, 4).forEach((row, r) => {
    const y = 10 + r * (fh + 6);
    const left = 400 - ((row.length - 1) * step) / 2;
    row.forEach((s, i) => {
      const cx = left + i * step;
      n += 1;
      box(g, t, cx - fw / 2, y, fw, fh, t['world-wall-edge'], 8);
      box(g, t, cx - fw / 2 + 8, y + 8, fw - 16, 72, t.surface, 4, 0.6);
      drawSymbol(g, s, cx, y + 44, icon, t.ink);
      // Its number on a plate under the picture.
      box(g, t, cx - fw / 2 + 8, y + 86, fw - 16, 46, t.surface, 6, 0.6);
      g.fillStyle = t.ink;
      g.font = font(t, fs);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(n), cx, y + 110);
    });
  });
}

function drawBoard(g: G, t: ThemeTokens, message: readonly Sym[], k: number): void {
  const len = message.length;
  const w = len * (SLOT + SLOT_GAP) + 40;
  const x = PLATE.x + PLATE.w / 2 - w / 2;
  box(g, t, x - 14, 32, w + 28, 214, t['world-wall-edge'], 16);
  rr(g, x, 46, w, 186, 8);
  g.fillStyle = t['world-wall'];
  g.fill();
  message.forEach((s, i) => {
    const cx = slotX(i, len);
    drawSymbol(g, s, cx, 120, iconSize(76, k), t['world-item']);
    // An arrow down to the slot it stands for.
    g.save();
    g.globalAlpha = 0.7;
    g.strokeStyle = t['world-item'];
    g.lineWidth = 5;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(cx, 184);
    g.lineTo(cx, 214);
    g.moveTo(cx - 10, 204);
    g.lineTo(cx, 216);
    g.lineTo(cx + 10, 204);
    g.stroke();
    g.restore();
  });
}

function drawWheel(g: G, t: ThemeTokens, wheel: readonly Sym[], k: number): void {
  const cx = PLATE.x + PLATE.w / 2;
  const cy = 154;
  const r = 136;
  g.beginPath();
  g.arc(cx, cy, r, 0, TAU);
  g.fillStyle = t.surface;
  g.fill();
  g.lineWidth = t['outline-width'] * 1.5;
  g.strokeStyle = t.outline;
  g.stroke();
  const n = wheel.length;
  const icon = Math.min(iconSize(54, k), (TAU * (r - 42)) / n - 10);
  wheel.forEach((s, i) => {
    const a = -Math.PI / 2 + (i / n) * TAU;
    drawSymbol(g, s, cx + Math.cos(a) * (r - 42), cy + Math.sin(a) * (r - 42), icon, t.ink);
    const b = a + Math.PI / n;
    g.beginPath();
    g.moveTo(cx + Math.cos(b) * (r - 74), cy + Math.sin(b) * (r - 74));
    g.lineTo(cx + Math.cos(b) * (r - 8), cy + Math.sin(b) * (r - 8));
    g.lineWidth = 3;
    g.strokeStyle = t['ink-soft'];
    g.stroke();
  });
  g.beginPath();
  g.arc(cx, cy, 28, 0, TAU);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
  // Clockwise is "right": an arrow round the rim, top right.
  g.save();
  g.strokeStyle = t['on-bg'];
  g.lineWidth = 9;
  g.lineCap = 'round';
  g.beginPath();
  g.arc(cx, cy, r + 22, -Math.PI * 0.4, -Math.PI * 0.05);
  g.stroke();
  const end = -Math.PI * 0.05;
  const ex = cx + Math.cos(end) * (r + 22);
  const ey = cy + Math.sin(end) * (r + 22);
  g.beginPath();
  g.moveTo(ex - 16, ey - 10);
  g.lineTo(ex, ey + 4);
  g.lineTo(ex + 14, ey - 12);
  g.stroke();
  g.restore();
}

function drawPlate(g: G, t: ThemeTokens, v: PanelView, lock: Lock, now: number, k: number): void {
  const len = lock.answer.length;
  const shake = v.flashAge >= 0 && v.flashAge < 500 ? Math.sin(v.flashAge / 22) * 10 * (1 - v.flashAge / 500) : 0;
  g.save();
  g.translate(shake, 0);
  box(g, t, PLATE.x, PLATE.y, PLATE.w, PLATE.h, t.surface, 18, 1.2);
  const solvedShow = v.opening || v.lockedIn;
  const tone = v.opening ? t.good : v.lockedIn ? t.bad : v.flashAge >= 0 && v.flashAge < 900 ? t.bad : t.outline;
  const slotIcon = iconSize(58, k);
  for (let i = 0; i < len; i++) {
    const cx = slotX(i, len);
    rr(g, cx - SLOT / 2, SLOT_Y - SLOT / 2, SLOT, SLOT, 12);
    g.fillStyle = t['surface-2'];
    g.fill();
    g.lineWidth = t['outline-width'] * (tone === t.outline ? 1 : 2);
    g.strokeStyle = tone;
    g.stroke();
    const shown = solvedShow ? lock.answer[i] : v.entry[i];
    if (shown) {
      drawSymbol(g, shown, cx, SLOT_Y, slotIcon, t.ink);
    } else if (i < v.hints) {
      // A hint: the right symbol, faint, waiting to be tapped.
      const fresh = clamp(v.hintAge / 400, 0, 1);
      drawSymbol(g, lock.answer[i]!, cx, SLOT_Y, slotIcon * (1.3 - 0.3 * fresh), t.ink, 0.32);
    }
  }
  // The keys, in the keypad's order, two rows under the slots.
  const keys = v.keys.length > 0 ? v.keys : lock.keys;
  const keyIcon = iconSize(KEY, k);
  rowsOf(keys, 4).forEach((row, r) => {
    const step = Math.min(keyIcon + 18, (PLATE.w - 30) / row.length);
    const left = PLATE.x + PLATE.w / 2 - ((row.length - 1) * step) / 2;
    row.forEach((s, i) => drawSymbol(g, s, left + i * step, KEY_ROWS[r] ?? KEY_ROWS[1], keyIcon, t['ink-soft'], v.jammed ? 0.18 : 0.9));
  });
  // Jammed: a padlock over the keys, which cannot be tapped until it lets go.
  if (v.jammed) {
    g.globalAlpha = 0.75 + 0.25 * Math.sin(now / 120);
    padlock(g, t, PLATE.x + PLATE.w / 2, (KEY_ROWS[0] + KEY_ROWS[1]) / 2, 64, false);
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// Panels
// ---------------------------------------------------------------------------

export function drawBackdrop(g: G, t: ThemeTokens, width: number, height: number): void {
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
}

export function drawPanel(g: G, t: ThemeTokens, rect: PanelRect, v: PanelView, now: number, draw: Drawers): void {
  const s = sceneBox(rect, v.label !== null);
  const solved = Math.min(3, v.lockIndex);
  const out = v.escapeAge >= 0;

  g.save();
  g.translate(s.x, s.y);
  g.scale(s.k, s.k);
  rr(g, 0, 0, SCENE.w, SCENE.h, t['radius-l'] / s.k);
  g.save();
  g.clip();
  g.fillStyle = t['world-ground-2'];
  g.fillRect(0, 0, SCENE.w, WALL_H);
  wallPattern(g, t, v.room.look.wall);
  g.fillStyle = t['world-ground'];
  g.fillRect(0, WALL_H, SCENE.w, SCENE.h - WALL_H);
  g.strokeStyle = t['world-line'];
  g.lineWidth = 3;
  for (let y = WALL_H + 60; y < SCENE.h; y += 60) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(SCENE.w, y);
    g.stroke();
  }
  g.fillStyle = t['world-wall-edge'];
  g.fillRect(0, WALL_H - 8, SCENE.w, 16);
  windowPane(g, t, v.room.look.window);

  // The things, opened as their locks fall; the active one glows.
  const things = v.room.locks.map((l) => l.thing);
  for (let i = 0; i < 2; i++) {
    const spot = SPOTS[i]!;
    drawThing(g, t, things[i]!, spot, solved > i);
    if (solved === i + 1) sparkle(g, t, spot.x + spot.w / 2, spot.y + spot.h / 2, v.openAge);
  }
  drawDoor(g, t, solved, out, v.escapeAge);
  if (v.started && !out && !v.lockedIn && !v.empty && solved < 3) {
    const spot = SPOTS[solved]!;
    glow(g, t, spot.x, spot.y, spot.w, spot.h, now);
  }

  // The lock being worked on: its prop on the wall, and the plate.
  const lock = v.lock;
  if (lock && !out) {
    if (lock.frames) drawFrames(g, t, lock.frames, s.k);
    if (lock.message) drawBoard(g, t, lock.message, s.k);
    if (lock.wheel) drawWheel(g, t, lock.wheel, s.k);
    drawPlate(g, t, v, lock, now, s.k);
  }

  if (v.empty) {
    g.fillStyle = t.overlay;
    g.fillRect(0, 0, SCENE.w, SCENE.h);
  }
  g.restore();
  rr(g, 0, 0, SCENE.w, SCENE.h, t['radius-l'] / s.k);
  g.lineWidth = (t['outline-width'] * 1.5) / s.k;
  g.strokeStyle = t.outline;
  g.stroke();
  g.restore();

  // The crew, in screen space so faces and names stay readable when small.
  const toX = (x: number): number => s.x + x * s.k;
  const toY = (y: number): number => s.y + y * s.k;
  const size = clamp(86 * s.k, 44, 96);
  const n = v.members.length;
  // Name tags: never below the floor size; where long names would touch, every
  // other one drops to a second row, and the crew stands higher to keep both in the room.
  const tagScale = clamp(s.k * 1.15, TAG_MIN_SCALE, 1);
  const tagH = 28 * tagScale * 1.5;
  const homeX = (i: number): number => toX(170 + (n > 1 ? (i * 560) / (n - 1) : 280));
  g.font = `${t['weight-display']} ${28 * tagScale}px ${t['font-display']}`;
  const tagW = v.members.map((m) => g.measureText(m.player.name).width + 28 * tagScale * 1.1);
  // A long name at either end slides in so its tag stays inside the scene.
  const sceneRight = s.x + SCENE.w * s.k;
  const tagX = v.members.map((_, i) => clamp(homeX(i), s.x + tagW[i]! / 2 + 6, sceneRight - tagW[i]! / 2 - 6));
  const crowded = v.members.some((_, i) => i > 0 && tagX[i]! - tagX[i - 1]! < (tagW[i - 1]! + tagW[i]!) / 2 + 6);
  const rows = crowded ? 2 : 1;
  const tagGap = 4;
  const floorY = s.y + SCENE.h * s.k - 4;
  const standY = Math.min(toY(712), floorY - tagH / 2 - (rows - 1) * (tagH + tagGap) - size * 0.72);
  const placed = v.members.map((m, i) => {
    let x = 170 + (n > 1 ? (i * 560) / (n - 1) : 280);
    let y = (standY - s.y) / s.k;
    let alpha = 1;
    let expression: AvatarDrawOptions['expression'] = m.player.connected ? 'idle' : 'asleep';
    if (out) {
      // Hop over to the open door, then out through it, one after another.
      const f = clamp((v.escapeAge - i * 120) / 900, 0, 1);
      const through = clamp((v.escapeAge - 900 - i * 180) / 450, 0, 1);
      x = x + (865 + (i - (n - 1) / 2) * 34 - x) * f;
      y = y - Math.abs(Math.sin(v.escapeAge / 160 + i)) * 26 * f * (1 - through) - 130 * through;
      alpha = 1 - through;
      expression = 'happy';
    } else if (v.lockedIn) {
      expression = 'hit';
    } else if (v.opening) {
      expression = 'happy';
      y -= Math.abs(Math.sin(v.openAge / 140 + i)) * 18;
    } else if (v.flashAge >= 0 && v.flashAge < 900) {
      expression = 'hit';
    }
    if (!m.player.connected) alpha = Math.min(alpha, 0.75);
    return { m, x: toX(x), y: toY(y), alpha, expression };
  });
  for (const p of placed) {
    if (p.alpha <= 0) continue;
    draw.avatar(g, p.m.player, p.x, p.y, size, { expression: p.expression, alpha: p.alpha, shadow: t['world-shadow'] });
    if (p.m.key) drawKey(g, t, p.x + size * 0.42, p.y - size * 0.55, size * 0.42);
  }
  // Names stay in the room: a crew on its way out needs none.
  if (!out) placed.forEach((p, i) => draw.tag(g, p.m.player, tagX[i]!, standY + size * 0.72 + (crowded && i % 2 === 1 ? tagH + tagGap : 0), tagScale));

  // The crew's label, and its time once out.
  if (v.label) {
    g.font = font(t, 32);
    g.textBaseline = 'middle';
    g.fillStyle = t['on-bg'];
    if (rect.side === 'top') {
      g.textAlign = 'left';
      g.fillText(v.label, s.x + 6, s.y - 26);
    } else {
      // Beside the scene, level with its top, on the side away from the middle.
      g.textAlign = rect.side === 'left' ? 'right' : 'left';
      g.fillText(v.label, rect.side === 'left' ? s.x - 18 : s.x + SCENE.w * s.k + 18, s.y + 24);
    }
  }
  if (out && v.time) {
    const pop = clamp(v.escapeAge / 300, 0, 1);
    const fs = clamp(90 * s.k, 40, 96) * (0.75 + 0.25 * pop);
    const cx = toX(400);
    const cy = toY(300);
    g.font = font(t, fs);
    const w = g.measureText(v.time).width + fs * 1.6;
    box(g, t, cx - w / 2, cy - fs * 0.75, w, fs * 1.5, t.surface, fs * 0.75, 1.2);
    drawSymbol(g, 'crown', cx - w / 2 + fs * 0.72, cy, fs * 0.8, t.warn);
    g.fillStyle = t.ink;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(v.time, cx + fs * 0.35, cy + fs * 0.04);
  }
}

/** A small key above the keyholder's head. */
function drawKey(g: G, t: ThemeTokens, x: number, y: number, s: number): void {
  g.save();
  g.translate(x, y);
  g.rotate(-0.6);
  g.lineCap = 'round';
  g.lineWidth = s * 0.34;
  g.strokeStyle = t.outline;
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(s * 1.05, 0);
  g.moveTo(s * 0.8, 0);
  g.lineTo(s * 0.8, s * 0.3);
  g.stroke();
  g.lineWidth = s * 0.18;
  g.strokeStyle = t.warn;
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(s * 1.05, 0);
  g.moveTo(s * 0.8, 0);
  g.lineTo(s * 0.8, s * 0.3);
  g.stroke();
  g.beginPath();
  g.arc(-s * 0.1, 0, s * 0.32, 0, TAU);
  g.fillStyle = t.warn;
  g.fill();
  g.lineWidth = s * 0.12;
  g.strokeStyle = t.outline;
  g.stroke();
  g.restore();
}

// ---------------------------------------------------------------------------
// Library card
// ---------------------------------------------------------------------------

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
  const k = Math.min(width / SCENE.w, height / (SCENE.h * 0.82));
  g.save();
  g.translate((width - SCENE.w * k) / 2, height - SCENE.h * k);
  g.scale(k, k);
  g.fillStyle = t['world-ground-2'];
  g.fillRect(0, 0, SCENE.w, WALL_H);
  wallPattern(g, t, 'stripes');
  g.fillStyle = t['world-ground'];
  g.fillRect(0, WALL_H, SCENE.w, SCENE.h - WALL_H);
  g.fillStyle = t['world-wall-edge'];
  g.fillRect(0, WALL_H - 8, SCENE.w, 16);
  drawThing(g, t, 'chest', SPOTS[0], true);
  drawThing(g, t, 'safe', SPOTS[1], false);
  drawDoor(g, t, 1, false, 0);
  drawWheel(g, t, ['moon', 'sun', 'star', 'heart', 'crown', 'skull'], 1);
  box(g, t, PLATE.x, PLATE.y, PLATE.w, 124, t.surface, 18, 1.2);
  (['star', 'heart', 'moon'] as const).forEach((s, i) => {
    const cx = slotX(i, 3);
    rr(g, cx - SLOT / 2, SLOT_Y - SLOT / 2, SLOT, SLOT, 12);
    g.fillStyle = t['surface-2'];
    g.fill();
    g.lineWidth = t['outline-width'];
    g.strokeStyle = t.outline;
    g.stroke();
    if (i < 2) drawSymbol(g, s, cx, SLOT_Y, 58, t.ink);
  });
  drawAvatar(g, { color: 'tangerine', body: 'bean', face: 'cheeky', extra: 'cap' }, 250, 700, 150, { expression: 'happy' });
  drawAvatar(g, { color: 'sky', body: 'round', face: 'wide', extra: 'none' }, 560, 700, 150, { expression: 'idle' });
  g.restore();
}
