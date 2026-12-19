// Cannon Islands' drawing: sky, sea, islands, cannon forts, shots, bursts and
// the wind gauge. Every colour that is not a player's comes from the theme.

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';
import { BARREL, COL_W, COLS, PIVOT_H, SEA_Y, STAGE_H, STAGE_W, colOf, colX } from './world.ts';
import type { Slice } from './world.ts';

type G = CanvasRenderingContext2D;
type Ink = Pick<PlayerColor, 'base' | 'dark'>;

/** Where the sky ends at the top: the score strip sits above it. */
export const SKY_TOP = 150;

/**
 * Where the sky shows under the score strip for this many players. With hearts
 * its cells wrap to two rows from 6 players, and to three at 11 or 12 once
 * scores reach two digits.
 */
export function skyTop(count: number): number {
  return count <= 5 ? SKY_TOP : count <= 10 ? 240 : 290;
}
/**
 * The wind gauge's middle: under the HUD's clock in the top right corner, which
 * the score strip (wrapping to two rows from 6 players, with hearts) and the
 * banners (centred, from y 196) never reach.
 */
export const WIND_X = 1742;
export const WIND_Y = 224;

// ---------------------------------------------------------------------------
// Sky and sea
// ---------------------------------------------------------------------------

/** Puffs of cloud that drift with the wind; `drift` is how far they have blown, in pixels. */
export function drawSky(g: G, t: ThemeTokens, drift: number): void {
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, STAGE_W, STAGE_H);
  g.save();
  g.fillStyle = t['world-line'];
  g.globalAlpha = 0.12;
  const span = STAGE_W + 400;
  for (let i = 0; i < 6; i++) {
    const speed = 0.6 + (i % 3) * 0.25;
    const x = ((((i * 397 + drift * speed) % span) + span) % span) - 200;
    const y = 250 + ((i * 131) % 330);
    const w = 90 + ((i * 53) % 70);
    for (const [dx, dy, r] of [
      [-0.55, 0.15, 0.42],
      [0, -0.12, 0.55],
      [0.5, 0.1, 0.45],
    ] as const) {
      g.beginPath();
      g.ellipse(x + dx * w, y + dy * w, r * w, r * w * 0.7, 0, 0, TAU);
      g.fill();
    }
  }
  g.restore();
}

/** Relative luminance of a `#rgb` or `#rrggbb` colour; null for any other form. */
function luminance(color: string): number | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return null;
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = Number.parseInt(full.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Whether two theme colours are too close to tell apart across a room. */
function alike(a: string, b: string): boolean {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return false;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05) < 1.25;
}

/** The sea over everything below the waterline, with waves moving downwind. */
export function drawSea(g: G, t: ThemeTokens, now: number, wind: number, top = SEA_Y, width = STAGE_W, bottom = STAGE_H): void {
  g.save();
  g.fillStyle = t['world-void'];
  g.globalAlpha = 0.9;
  g.fillRect(0, top, width, bottom - top);
  if (alike(t['world-void'], t['world-bg'])) {
    // A theme whose void is its sky (Midnight): a wash of the line colour, so the sea is its own tone.
    g.fillStyle = t['world-line'];
    g.globalAlpha = 0.14;
    g.fillRect(0, top, width, bottom - top);
  }
  g.globalAlpha = 1;
  const flow = (now / 1000) * (24 + 22 * Math.abs(wind)) * (wind < 0 ? -1 : 1);
  g.lineCap = 'round';
  g.strokeStyle = t['world-line'];
  // The waterline first, strong; two fainter rows of waves under it.
  for (const [row, alpha, thick, amp] of [
    [0, 0.9, 6, 5],
    [42, 0.38, 4, 4],
    [92, 0.24, 4, 3],
  ] as const) {
    g.globalAlpha = alpha;
    g.lineWidth = thick;
    g.beginPath();
    const shift = flow * (1 - row / 200);
    for (let x = 0; x <= width + 12; x += 12) {
      const y = top + row + Math.sin((x + shift) / 38 + row) * amp;
      if (x === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// The islands
// ---------------------------------------------------------------------------

/** Runs of land, as [first column, last column]. */
function runs(top: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= COLS; i++) {
    const land = i < COLS && (top[i] ?? SEA_Y) < SEA_Y;
    if (land && start < 0) start = i;
    if (!land && start >= 0) {
      out.push([start, i - 1]);
      start = -1;
    }
  }
  return out;
}

/** An island's outline: the ground above the sea, and a base that flares out under it. */
function landPath(g: G, top: readonly number[], a: number, b: number): void {
  const flare = 26;
  g.beginPath();
  g.moveTo(a * COL_W - flare, SEA_Y + 60);
  g.quadraticCurveTo(a * COL_W - 2, SEA_Y + 30, a * COL_W, SEA_Y);
  for (let i = a; i <= b; i++) g.lineTo(colX(i), top[i]!);
  g.lineTo((b + 1) * COL_W, SEA_Y);
  g.quadraticCurveTo((b + 1) * COL_W + 2, SEA_Y + 30, (b + 1) * COL_W + flare, SEA_Y + 60);
  g.closePath();
}

/** 0 to 1 and back, for the crumble warning. */
const pulse = (now: number): number => 0.5 + 0.5 * Math.sin(now / 110);

/** Every island: rock, a sandy top that follows the ground, an outline. `flash` marks edges about to fall. */
export function drawLand(g: G, t: ThemeTokens, top: readonly number[], flash: readonly Slice[], now: number): void {
  const line = t['outline-width'] * 1.5;
  for (const [a, b] of runs(top)) {
    g.save();
    landPath(g, top, a, b);
    g.fillStyle = t['world-ground-2'];
    g.fill();
    g.clip();
    // The sandy top: a thick line along the ground, only its inner half showing.
    g.beginPath();
    for (let i = a; i <= b; i++) {
      if (i === a) g.moveTo(colX(i) - COL_W, top[i]!);
      g.lineTo(colX(i), top[i]!);
    }
    g.lineTo(colX(b) + COL_W, top[b]!);
    g.lineWidth = 30;
    g.lineJoin = 'round';
    g.strokeStyle = t['world-ground'];
    g.stroke();
    // Faint strata in the rock.
    g.strokeStyle = t['world-wall-edge'];
    g.globalAlpha = 0.12;
    g.lineWidth = 3;
    for (let y = SEA_Y - 40; y > SEA_Y - 260; y -= 44) {
      g.beginPath();
      g.moveTo(a * COL_W, y + ((a * 7) % 9));
      g.lineTo((b + 1) * COL_W, y - ((b * 5) % 9));
      g.stroke();
    }
    g.globalAlpha = 1;
    // Edges about to crumble: the land in them glows.
    if (flash.length > 0) {
      g.fillStyle = t.warn;
      g.globalAlpha = 0.4 + 0.45 * pulse(now);
      for (const f of flash) g.fillRect(f.x0, SEA_Y - 300, f.x1 - f.x0, 300);
      g.globalAlpha = 1;
    }
    g.restore();
    landPath(g, top, a, b);
    g.lineWidth = line;
    g.lineJoin = 'round';
    g.strokeStyle = t['world-wall-edge'];
    g.stroke();
  }
}

/**
 * The slices due to fall, so even a thin foot reads from across a room: a
 * glowing band from the sea up past the island's top, and a dashed crack where
 * the land will break. Slices with no land left in them are skipped.
 */
export function drawCrumbleWarning(g: G, t: ThemeTokens, top: readonly number[], slices: readonly Slice[], now: number): void {
  const p = pulse(now);
  g.save();
  for (const f of slices) {
    let land = false;
    for (let i = colOf(f.x0); i <= colOf(f.x1 - 0.01); i++) if ((top[i] ?? SEA_Y) < SEA_Y) land = true;
    if (!land) continue;
    const y0 = f.top - 24;
    g.fillStyle = t.warn;
    g.globalAlpha = 0.22 + 0.28 * p;
    g.fillRect(f.x0, y0, f.x1 - f.x0, SEA_Y - y0);
    g.globalAlpha = 0.6 + 0.4 * p;
    g.strokeStyle = t.warn;
    g.lineWidth = t['outline-width'] * 2;
    g.lineCap = 'round';
    g.setLineDash([12, 9]);
    g.beginPath();
    g.moveTo(f.inner, y0);
    g.lineTo(f.inner, SEA_Y);
    g.stroke();
    g.setLineDash([]);
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// Cannons
// ---------------------------------------------------------------------------

export interface FortLook {
  /** Scale: avatar size / 64. */
  k: number;
  /** Degrees, 0 right, 90 up. */
  angle: number;
  /** 0 to 1, just after firing. */
  recoil: number;
}

/** The barrel, drawn behind the avatar. (x, y) is the pivot. */
export function drawBarrel(g: G, t: ThemeTokens, x: number, y: number, color: Ink, look: FortLook): void {
  const a = (look.angle * Math.PI) / 180;
  const dx = Math.cos(a);
  const dy = -Math.sin(a);
  const len = (50 - 10 * look.recoil) * look.k;
  const tipX = x + dx * len;
  const tipY = y + dy * len;
  g.save();
  g.lineCap = 'round';
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = 17 * look.k;
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(tipX, tipY);
  g.stroke();
  g.strokeStyle = t['world-wall'];
  g.lineWidth = 17 * look.k - t['outline-width'] * 2;
  g.stroke();
  // A ring at the muzzle in the player's colour.
  g.beginPath();
  g.moveTo(tipX - dx * 7 * look.k, tipY - dy * 7 * look.k);
  g.lineTo(tipX, tipY);
  g.lineCap = 'butt';
  g.strokeStyle = color.base;
  g.lineWidth = 19 * look.k;
  g.stroke();
  g.restore();
}

/** The fort the avatar rides in, in front of the avatar. (x, y) is the ground under it. */
export function drawFort(g: G, t: ThemeTokens, x: number, y: number, color: Ink, k: number): void {
  const w = 52 * k;
  const h = 26 * k;
  const line = t['outline-width'] * 1.3;
  g.save();
  g.beginPath();
  g.roundRect(x - w / 2, y - h, w, h + 6 * k, [10 * k, 10 * k, 4 * k, 4 * k]);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  // The rim in the player's colour.
  g.beginPath();
  g.roundRect(x - w / 2 - 2 * k, y - h - 3 * k, w + 4 * k, 10 * k, 5 * k);
  g.fillStyle = color.base;
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = color.dark;
  g.stroke();
  // Two stones on the front.
  g.fillStyle = t['world-wall-edge'];
  g.globalAlpha = 0.35;
  g.beginPath();
  g.roundRect(x - w * 0.32, y - h * 0.45, w * 0.26, h * 0.26, 3 * k);
  g.roundRect(x + w * 0.08, y - h * 0.45, w * 0.26, h * 0.26, 3 * k);
  g.fill();
  g.restore();
}

/** The pennant's pole reaches this far above the ground (× k). */
export const POLE_H = 78;
/** The top of a fort (× k): its barrel's round tip when it stands upright, over the pole. */
export const FORT_TOP = PIVOT_H + BARREL + 9;

/** A pennant on a pole at the fort's back, streaming downwind. */
export function drawPennant(g: G, t: ThemeTokens, x: number, y: number, k: number, wind: number, color: Ink, now: number): void {
  const poleX = x - 30 * k;
  const poleTop = y - POLE_H * k;
  g.save();
  g.lineCap = 'round';
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = 4 * k;
  g.beginPath();
  g.moveTo(poleX, y - 20 * k);
  g.lineTo(poleX, poleTop);
  g.stroke();
  const dir = wind === 0 ? 0 : Math.sign(wind);
  const len = (16 + 7 * Math.abs(wind)) * k;
  const flap = Math.sin(now / (90 - 12 * Math.abs(wind)) + x) * (2 + Math.abs(wind)) * k;
  g.beginPath();
  if (dir === 0) {
    // Calm: it hangs.
    g.moveTo(poleX, poleTop);
    g.lineTo(poleX + 5 * k, poleTop + 18 * k);
    g.lineTo(poleX, poleTop + 12 * k);
  } else {
    g.moveTo(poleX, poleTop);
    g.lineTo(poleX + dir * len, poleTop + 6 * k + flap);
    g.lineTo(poleX, poleTop + 12 * k);
  }
  g.closePath();
  g.fillStyle = color.base;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = color.dark;
  g.stroke();
  g.restore();
}

function heartPath(g: G, x: number, y: number, s: number): void {
  g.beginPath();
  g.moveTo(x, y + s * 0.42);
  g.bezierCurveTo(x - s * 0.95, y - s * 0.2, x - s * 0.45, y - s * 0.75, x, y - s * 0.3);
  g.bezierCurveTo(x + s * 0.45, y - s * 0.75, x + s * 0.95, y - s * 0.2, x, y + s * 0.42);
  g.closePath();
}

/** The size of the plate drawHearts puts `total` hearts of `size` on. */
export function heartsPlate(total: number, size: number): { w: number; h: number } {
  return { w: (total - 1) * size * 1.2 + size * 1.6, h: size * 1.4 };
}

/**
 * A row of hearts on a little plate centred on (x, y), so they read on any sky:
 * full ones filled, lost ones as soft outlines.
 */
export function drawHearts(g: G, t: ThemeTokens, x: number, y: number, filled: number, total: number, size: number): void {
  const gap = size * 1.2;
  const left = x - ((total - 1) * gap) / 2;
  const { w, h } = heartsPlate(total, size);
  g.save();
  g.beginPath();
  g.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
  g.fillStyle = t.surface;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t['surface-edge'];
  g.stroke();
  g.lineJoin = 'round';
  for (let i = 0; i < total; i++) {
    heartPath(g, left + i * gap, y + size * 0.02, size);
    if (i < filled) {
      g.fillStyle = t.bad;
      g.fill();
      g.strokeStyle = t.outline;
      g.stroke();
    } else {
      g.strokeStyle = t['ink-soft'];
      g.globalAlpha = 0.75;
      g.stroke();
      g.globalAlpha = 1;
    }
  }
  g.restore();
}

/** Ready: a lit fuse spark and a tick badge. */
export function drawReady(g: G, t: ThemeTokens, x: number, y: number, r: number, now: number): void {
  g.save();
  const pop = 1 + 0.08 * Math.sin(now / 90);
  g.beginPath();
  g.arc(x, y, r * pop, 0, TAU);
  g.fillStyle = t.good;
  g.fill();
  g.lineWidth = Math.max(2, t['outline-width']);
  g.strokeStyle = t.outline;
  g.stroke();
  g.beginPath();
  g.moveTo(x - r * 0.45, y + r * 0.02);
  g.lineTo(x - r * 0.1, y + r * 0.38);
  g.lineTo(x + r * 0.5, y - r * 0.35);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = r * 0.32;
  g.strokeStyle = t['world-item'];
  g.stroke();
  g.restore();
}

/** A fuse spark: a flickering star. */
export function drawSpark(g: G, t: ThemeTokens, x: number, y: number, r: number, now: number): void {
  g.save();
  g.translate(x, y);
  g.rotate(now / 120);
  const flick = 0.8 + 0.3 * Math.sin(now / 37);
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU;
    const d = (i % 2 === 0 ? r : r * 0.45) * flick;
    if (i === 0) g.moveTo(Math.cos(a) * d, Math.sin(a) * d);
    else g.lineTo(Math.cos(a) * d, Math.sin(a) * d);
  }
  g.closePath();
  g.fillStyle = t.warn;
  g.fill();
  g.beginPath();
  g.arc(0, 0, r * 0.3, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
  g.restore();
}

// ---------------------------------------------------------------------------
// Shots
// ---------------------------------------------------------------------------

/** A shot in the air: a fading trail in the player's colour and a ball; above `top`, a marker under it. */
export function drawShot(g: G, t: ThemeTokens, x: number, y: number, path: readonly number[], color: Ink, top = SKY_TOP): void {
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = color.base;
  const from = Math.max(0, path.length - 20);
  let px = x;
  let py = y;
  // Newest first, thinning and fading towards the tail.
  for (let i = path.length - 2, n = 0; i >= from; i -= 2, n++) {
    const qx = path[i]!;
    const qy = path[i + 1]!;
    g.globalAlpha = 0.6 * (1 - n / 10);
    g.lineWidth = 9 * (1 - n / 12);
    g.beginPath();
    g.moveTo(px, py);
    g.lineTo(qx, qy);
    g.stroke();
    px = qx;
    py = qy;
  }
  g.globalAlpha = 1;
  if (y < top) {
    // Above the top of the picture: a marker on the edge in its colour.
    const my = top + 14;
    g.beginPath();
    g.moveTo(x, my - 14);
    g.lineTo(x + 13, my + 10);
    g.lineTo(x - 13, my + 10);
    g.closePath();
    g.fillStyle = color.base;
    g.fill();
    g.lineWidth = t['outline-width'];
    g.strokeStyle = t.outline;
    g.stroke();
  } else {
    g.beginPath();
    g.arc(x, y, 12, 0, TAU);
    g.fillStyle = color.base;
    g.fill();
    g.lineWidth = t['outline-width'] * 1.3;
    g.strokeStyle = t.outline;
    g.stroke();
    g.beginPath();
    g.arc(x - 4, y - 4, 3.5, 0, TAU);
    g.fillStyle = t['world-item'];
    g.globalAlpha = 0.7;
    g.fill();
  }
  g.restore();
}

/**
 * Where a cannon is aiming, while everyone aims: a dashed line on from the
 * muzzle (x, y) along `angle`, longer with more power, ending in an arrowhead.
 */
export function drawAim(g: G, t: ThemeTokens, x: number, y: number, angle: number, power: number, color: Ink, k: number): void {
  const a = (angle * Math.PI) / 180;
  const dx = Math.cos(a);
  const dy = -Math.sin(a);
  const len = (20 + power) * k;
  const head = 13 * k;
  const ex = x + dx * len;
  const ey = y + dy * len;
  const lx = ex - dx * head;
  const ly = ey - dy * head;
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.setLineDash([9 * k, 7 * k]);
  g.beginPath();
  g.moveTo(x + dx * 6 * k, y + dy * 6 * k);
  g.lineTo(lx, ly);
  g.strokeStyle = t.outline;
  g.lineWidth = 9 * k;
  g.stroke();
  g.strokeStyle = color.base;
  g.lineWidth = 9 * k - t['outline-width'] * 2;
  g.stroke();
  g.setLineDash([]);
  g.beginPath();
  g.moveTo(ex, ey);
  g.lineTo(lx - dy * head * 0.75, ly + dx * head * 0.75);
  g.lineTo(lx + dy * head * 0.75, ly - dx * head * 0.75);
  g.closePath();
  g.fillStyle = color.base;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
  g.restore();
}

/** Last volley's path, as faint dots in the player's colour, under `top`. */
export function drawPath(g: G, path: readonly number[], color: Ink, top = SKY_TOP): void {
  g.save();
  g.fillStyle = color.base;
  g.globalAlpha = 0.4;
  for (let i = 0; i + 1 < path.length; i += 4) {
    const y = path[i + 1]!;
    if (y < top) continue;
    g.beginPath();
    g.arc(path[i]!, y, 3.5, 0, TAU);
    g.fill();
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// Effects
// ---------------------------------------------------------------------------

export type Fx =
  | { kind: 'burst'; x: number; y: number; at: number; color: Ink; k: number }
  | { kind: 'splash'; x: number; at: number }
  | { kind: 'flash'; x: number; y: number; at: number; angle: number; k: number }
  | { kind: 'chunk'; x: number; y: number; vx: number; vy: number; spin: number; size: number; at: number };

/** How long each effect lasts, in ms. */
export function fxLife(fx: Fx): number {
  if (fx.kind === 'burst') return 700;
  if (fx.kind === 'splash') return 600;
  if (fx.kind === 'flash') return 220;
  return 1600;
}

export function drawFx(g: G, t: ThemeTokens, fx: Fx, now: number): void {
  const age = (now - fx.at) / 1000;
  const life = fxLife(fx) / 1000;
  if (age < 0 || age > life) return;
  const k = age / life;
  g.save();
  if (fx.kind === 'burst') {
    // A flash, then a ring in the shooter's colour, and dirt thrown out.
    if (k < 0.35) {
      g.beginPath();
      g.arc(fx.x, fx.y, (26 + 40 * (k / 0.35)) * fx.k, 0, TAU);
      g.fillStyle = t.warn;
      g.globalAlpha = 0.85 * (1 - k / 0.35);
      g.fill();
    }
    g.beginPath();
    g.arc(fx.x, fx.y, (24 + 60 * k) * fx.k, 0, TAU);
    g.lineWidth = 12 * (1 - k);
    g.strokeStyle = fx.color.base;
    g.globalAlpha = 1 - k;
    g.stroke();
    for (let i = 0; i < 7; i++) {
      const a = -Math.PI * (0.1 + (0.8 * i) / 6);
      const v = 260 + (i % 3) * 60;
      const px = fx.x + Math.cos(a) * v * age;
      const py = fx.y + Math.sin(a) * v * age + 0.5 * 900 * age * age;
      g.beginPath();
      g.arc(px, py, 6 * (1 - k) + 2, 0, TAU);
      g.fillStyle = i % 2 === 0 ? t['world-ground'] : t['world-ground-2'];
      g.globalAlpha = 1;
      g.fill();
    }
  } else if (fx.kind === 'splash') {
    g.strokeStyle = t['world-item'];
    g.lineCap = 'round';
    g.globalAlpha = 0.8 * (1 - k);
    g.lineWidth = 4;
    g.beginPath();
    g.ellipse(fx.x, SEA_Y + 2, 12 + 40 * k, 4 + 8 * k, 0, 0, TAU);
    g.stroke();
    g.fillStyle = t['world-item'];
    for (let i = -2; i <= 2; i++) {
      const vx = i * 50;
      const vy = -260 + Math.abs(i) * 50;
      const py = SEA_Y + vy * age + 0.5 * 1000 * age * age;
      if (py > SEA_Y) continue;
      g.beginPath();
      g.arc(fx.x + vx * age, py, 4.5, 0, TAU);
      g.fill();
    }
  } else if (fx.kind === 'flash') {
    const a = (fx.angle * Math.PI) / 180;
    g.translate(fx.x, fx.y);
    g.rotate(-a);
    g.fillStyle = t.warn;
    g.globalAlpha = 1 - k;
    g.beginPath();
    g.ellipse(14 * fx.k, 0, 26 * fx.k * (0.6 + k), 13 * fx.k, 0, 0, TAU);
    g.fill();
    g.fillStyle = t['world-item'];
    g.beginPath();
    g.arc(6 * fx.k, 0, 8 * fx.k, 0, TAU);
    g.fill();
  } else {
    const px = fx.x + fx.vx * age;
    const py = fx.y + fx.vy * age + 0.5 * 900 * age * age;
    if (py > SEA_Y + 20) {
      g.restore();
      return;
    }
    g.translate(px, py);
    g.rotate(fx.spin * age);
    g.beginPath();
    g.rect(-fx.size / 2, -fx.size / 2, fx.size, fx.size * 0.8);
    g.fillStyle = t['world-ground-2'];
    g.fill();
    g.lineWidth = t['outline-width'];
    g.strokeStyle = t['world-wall-edge'];
    g.stroke();
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// The wind gauge
// ---------------------------------------------------------------------------

/** Chevrons pointing downwind, one per level; a ring when calm. `since` is when this wind arrived. */
export function drawWind(g: G, t: ThemeTokens, x: number, y: number, wind: number, since: number, now: number): void {
  const pop = Math.max(0, 1 - (now - since) / 350);
  // 0.82: 164 by 52, between the clock (bottom ~182) and the row's top; right of the score strip (to x 1630).
  const s = 0.82 * (1 + 0.25 * Math.sin(pop * Math.PI));
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  const w = 200;
  const h = 64;
  g.beginPath();
  g.roundRect(-w / 2, -h / 2, w, h, h / 2);
  g.fillStyle = t['world-void'];
  g.globalAlpha = 0.6;
  g.fill();
  g.globalAlpha = 1;
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t['world-line'];
  g.stroke();
  g.strokeStyle = t['world-item'];
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = 9;
  const n = Math.abs(wind);
  if (n === 0) {
    g.beginPath();
    g.arc(0, 0, 11, 0, TAU);
    g.lineWidth = 7;
    g.stroke();
  } else {
    const dir = Math.sign(wind);
    const gap = 34;
    for (let i = 0; i < n; i++) {
      const cx = (i - (n - 1) / 2) * gap;
      // A shimmer that runs downwind.
      g.globalAlpha = 0.65 + 0.35 * (0.5 + 0.5 * Math.sin(now / 160 - i * dir * 1.4));
      g.beginPath();
      g.moveTo(cx - dir * 9, -16);
      g.lineTo(cx + dir * 9, 0);
      g.lineTo(cx - dir * 9, 16);
      g.stroke();
    }
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  const k = height / 640;
  g.save();
  g.scale(k, k);
  const W = width / k;
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, W, 640);
  const sea = 520;
  // Two islands.
  const island = (cx: number, half: number, tall: number): void => {
    g.beginPath();
    g.moveTo(cx - half, sea + 10);
    g.bezierCurveTo(cx - half * 0.6, sea - tall * 0.2, cx - half * 0.7, sea - tall, cx - half * 0.3, sea - tall);
    g.lineTo(cx + half * 0.3, sea - tall);
    g.bezierCurveTo(cx + half * 0.7, sea - tall, cx + half * 0.6, sea - tall * 0.2, cx + half, sea + 10);
    g.closePath();
    g.fillStyle = t['world-ground-2'];
    g.fill();
    g.lineWidth = t['outline-width'] * 3;
    g.strokeStyle = t['world-wall-edge'];
    g.stroke();
    g.fillStyle = t['world-ground'];
    g.fillRect(cx - half * 0.32, sea - tall + 4, half * 0.64, 14);
  };
  island(W * 0.2, 150, 170);
  island(W * 0.8, 150, 130);
  // The arc between them.
  const red = playerColor('cherry');
  const blue = playerColor('sky');
  g.fillStyle = red.base;
  g.globalAlpha = 0.7;
  for (let i = 1; i < 12; i++) {
    const u = i / 12;
    const x = W * 0.2 + 70 + u * (W * 0.6 - 120);
    const y = sea - 240 - 300 * u + 420 * u * u;
    g.beginPath();
    g.arc(x, y, 9, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
  g.beginPath();
  g.arc(W * 0.2 + 70 + (11.5 / 12) * (W * 0.6 - 120), sea - 240 - 300 * (11.5 / 12) + 420 * (11.5 / 12) ** 2, 18, 0, TAU);
  g.fillStyle = red.base;
  g.fill();
  g.lineWidth = t['outline-width'] * 2;
  g.strokeStyle = t.outline;
  g.stroke();
  const fort = (x: number, ground: number, angle: number, color: Ink, avatar: Parameters<typeof drawAvatar>[1], expression: 'happy' | 'hit'): void => {
    const s = 2.2;
    drawBarrel(g, t, x, ground - 30 * s, color, { k: s, angle, recoil: 0 });
    drawAvatar(g, avatar, x, ground - 26 * s - 64 * s * 0.2, 64 * s, { expression });
    drawFort(g, t, x, ground, color, s);
  };
  fort(W * 0.2, sea - 170, 50, red, { color: 'cherry', body: 'bean', face: 'cheeky', extra: 'cap' }, 'happy');
  fort(W * 0.8, sea - 130, 140, blue, { color: 'sky', body: 'round', face: 'wide', extra: 'none' }, 'hit');
  drawSea(g, t, 0, 1, sea, W, 640);
  g.restore();
}
