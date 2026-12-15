// Tank Tussle's drawing: the arena, tanks, shots, pickups and the little
// explosions. Every colour that is not a player's comes from the theme.

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';
import { ARENA, COLS, CRATE, ROWS, TILE, VOID, WALL, cellAt, ringOf } from './arena.ts';
import type { Burst, PickupKind } from './world.ts';

/** How tall the front face of a wall looks: walls are seen a little from the front. */
const DEPTH = 12;

type G = CanvasRenderingContext2D;

/** Relative luminance of a `#rgb`, `#rrggbb` or `rgb()` colour; null for any other form. */
function luminance(color: string): number | null {
  const text = color.trim();
  let rgb: number[] | null = null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    rgb = [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16));
  } else {
    const parts = /^rgba?\(([^)]+)\)$/i.exec(text)?.[1]?.split(/[\s,/]+/).filter(Boolean);
    if (parts && parts.length >= 3) rgb = parts.slice(0, 3).map(Number);
  }
  if (!rgb || rgb.some((v) => !Number.isFinite(v))) return null;
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

let inkFor = '';
let ink = '';
/**
 * Ink for small marks drawn straight on the floor (a shot's rim, ammo dots,
 * the power ring): the theme's dark `outline` on a pale floor, its pale
 * `world-item` on a dark one, whichever stands out more from `world-ground`.
 */
export function floorInk(t: ThemeTokens): string {
  const key = `${t['world-ground']}|${t.outline}|${t['world-item']}`;
  if (key === inkFor) return ink;
  const [ground, dark, pale] = [t['world-ground'], t.outline, t['world-item']].map(luminance);
  const contrast = (x: number): number => (Math.max(x, ground!) + 0.05) / (Math.min(x, ground!) + 0.05);
  ink = ground === null || dark === null || pale === null || contrast(dark) >= contrast(pale) ? t.outline : t['world-item'];
  inkFor = key;
  return ink;
}

// ---------------------------------------------------------------------------
// The arena
// ---------------------------------------------------------------------------

/** The arena floor, walls, crates and closed-off tiles. `warning` is the ring about to close. */
export function drawArena(g: G, t: ThemeTokens, cells: Uint8Array, warning: number, now: number): void {
  const line = t['outline-width'] * 2;
  // A frame round the edge, in the walls' colours.
  g.beginPath();
  g.roundRect(ARENA.x - 16, ARENA.y - 16, ARENA.w + 32, ARENA.h + 32, t['radius-l']);
  g.fillStyle = t['world-wall-edge'];
  g.fill();
  g.fillStyle = t['world-ground'];
  g.fillRect(ARENA.x, ARENA.y, ARENA.w, ARENA.h);
  g.fillStyle = t['world-ground-2'];
  for (let r = 0; r < ROWS; r++) for (let c = r % 2; c < COLS; c += 2) g.fillRect(ARENA.x + c * TILE, ARENA.y + r * TILE, TILE, TILE);

  const at = (c: number, r: number) => ({ x: ARENA.x + c * TILE, y: ARENA.y + r * TILE });
  const cell = (c: number, r: number): number => cellAt(cells, c, r);

  // The ring about to close flashes.
  if (warning >= 0) {
    g.fillStyle = t.warn;
    g.globalAlpha = 0.25 + 0.3 * (0.5 + 0.5 * Math.sin(now / 90));
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (ringOf(c, r) === warning && cell(c, r) !== VOID) g.fillRect(at(c, r).x, at(c, r).y, TILE, TILE);
    g.globalAlpha = 1;
  }

  // Closed tiles: a sunken dark floor.
  g.fillStyle = t['world-void'];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (cell(c, r) === VOID) g.fillRect(at(c, r).x - 0.5, at(c, r).y - 0.5, TILE + 1, TILE + 1);

  // Walls: one solid shape, a lighter top and a darker front face where the wall ends.
  const isWall = (c: number, r: number): boolean => cell(c, r) === WALL && c >= 0 && c < COLS && r >= 0 && r < ROWS;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (!isWall(c, r)) continue;
      const { x, y } = at(c, r);
      const front = !isWall(c, r + 1);
      g.fillStyle = t['world-wall'];
      g.fillRect(x, y, TILE, TILE);
      if (front) {
        g.fillStyle = t['world-wall-edge'];
        g.fillRect(x, y + TILE - DEPTH, TILE, DEPTH);
      }
      if (!isWall(c, r - 1)) {
        // A shine along the top edge, unbroken where the wall carries on sideways.
        const left = isWall(c - 1, r) && !isWall(c - 1, r - 1) ? 0 : line;
        const right = isWall(c + 1, r) && !isWall(c + 1, r - 1) ? 0 : line;
        g.fillStyle = t['world-ground-2'];
        g.globalAlpha = 0.25;
        g.fillRect(x + left, y + line, TILE - left - right, 7);
        g.globalAlpha = 1;
      }
    }
  }
  g.lineWidth = line;
  g.lineCap = 'round';
  g.strokeStyle = t['world-wall-edge'];
  g.beginPath();
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (!isWall(c, r)) continue;
      const { x, y } = at(c, r);
      if (!isWall(c - 1, r)) {
        g.moveTo(x, y);
        g.lineTo(x, y + TILE);
      }
      if (!isWall(c + 1, r)) {
        g.moveTo(x + TILE, y);
        g.lineTo(x + TILE, y + TILE);
      }
      if (!isWall(c, r - 1)) {
        g.moveTo(x, y);
        g.lineTo(x + TILE, y);
      }
      if (!isWall(c, r + 1)) {
        g.moveTo(x, y + TILE);
        g.lineTo(x + TILE, y + TILE);
      }
    }
  }
  g.stroke();

  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (cell(c, r) === CRATE) drawCrate(g, t, at(c, r).x, at(c, r).y);
}

function drawCrate(g: G, t: ThemeTokens, x: number, y: number): void {
  const inset = 5;
  const line = t['outline-width'] * 1.6;
  const w = TILE - inset * 2;
  g.beginPath();
  g.roundRect(x + inset, y + inset, w, w, t['radius-s'] / 2);
  g.fillStyle = t['world-line'];
  g.fill();
  // Front face.
  g.fillStyle = t['world-wall'];
  g.globalAlpha = 0.45;
  g.fillRect(x + inset + 2, y + inset + w - DEPTH, w - 4, DEPTH - 2);
  g.globalAlpha = 1;
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  // Planks: a frame and a cross brace.
  g.beginPath();
  g.globalAlpha = 0.4;
  g.lineWidth = line * 0.7;
  g.moveTo(x + inset + 8, y + inset + 8);
  g.lineTo(x + inset + w - 8, y + inset + w - DEPTH - 4);
  g.moveTo(x + inset + w - 8, y + inset + 8);
  g.lineTo(x + inset + 8, y + inset + w - DEPTH - 4);
  g.stroke();
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// Tanks and shots
// ---------------------------------------------------------------------------

export interface TankLook {
  /** Tread scroll, in pixels. */
  rolled: number;
  /** 0 to 1, just after firing: the barrel kicks back. */
  recoil: number;
  triple: boolean;
  /** Drawn as a burnt-out shell. */
  wreck?: boolean;
  alpha?: number;
}

/** A tank seen from above, pointing along `heading`. The rider is drawn separately, upright. */
export function drawTank(g: G, t: ThemeTokens, x: number, y: number, heading: number, color: Pick<PlayerColor, 'base' | 'dark'>, look: TankLook): void {
  const line = t['outline-width'] * 1.6;
  const base = look.wreck ? t['world-wall'] : color.base;
  const dark = look.wreck ? t['world-wall-edge'] : color.dark;
  g.save();
  g.globalAlpha = look.alpha ?? 1;
  g.translate(x, y);
  g.rotate(heading);
  // Treads, with ridges that roll as it drives.
  for (const side of [-1, 1]) {
    g.beginPath();
    g.roundRect(-34, side * 23 - 10, 68, 20, 8);
    g.fillStyle = dark;
    g.fill();
    g.save();
    g.clip();
    g.strokeStyle = base;
    g.globalAlpha *= 0.45;
    g.lineWidth = 4;
    const step = 12;
    const shift = ((look.rolled % step) + step) % step;
    g.beginPath();
    for (let k = -40 - shift; k < 40; k += step) {
      g.moveTo(k, side * 23 - 10);
      g.lineTo(k, side * 23 + 10);
    }
    g.stroke();
    g.restore();
  }
  // Hull.
  g.beginPath();
  g.roundRect(-29, -19, 58, 38, 12);
  g.fillStyle = base;
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = dark;
  g.stroke();
  // Barrel or barrels.
  const kick = look.recoil * 8;
  for (const a of look.triple ? [-0.2, 0, 0.2] : [0]) {
    g.save();
    g.rotate(a);
    g.beginPath();
    g.roundRect(8 - kick, -7, 38, 14, 6);
    g.fillStyle = base;
    g.fill();
    g.lineWidth = line;
    g.strokeStyle = dark;
    g.stroke();
    g.restore();
  }
  // The hatch the rider sits in.
  g.beginPath();
  g.arc(0, 0, 17, 0, TAU);
  g.fillStyle = dark;
  g.fill();
  g.restore();
}

/** The soft bubble round a shielded tank. */
export function drawShield(g: G, t: ThemeTokens, x: number, y: number, now: number): void {
  const r = 46 + Math.sin(now / 160) * 2;
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = t['world-item'];
  g.globalAlpha = 0.18;
  g.fill();
  g.globalAlpha = 0.85;
  g.lineWidth = t['outline-width'] * 1.4;
  g.strokeStyle = t['world-item'];
  g.stroke();
  g.globalAlpha = 1;
}

export function drawShot(g: G, t: ThemeTokens, x: number, y: number, vx: number, vy: number, color: Pick<PlayerColor, 'base' | 'dark'>): void {
  const speed = Math.hypot(vx, vy) || 1;
  // A short tail behind it.
  for (let i = 3; i >= 1; i--) {
    g.beginPath();
    g.arc(x - (vx / speed) * i * 10, y - (vy / speed) * i * 10, 9 - i * 2, 0, TAU);
    g.fillStyle = color.base;
    g.globalAlpha = 0.5 - i * 0.12;
    g.fill();
  }
  g.globalAlpha = 1;
  g.beginPath();
  g.arc(x, y, 10, 0, TAU);
  g.fillStyle = color.base;
  g.fill();
  g.lineWidth = t['outline-width'] * 1.3;
  g.strokeStyle = floorInk(t);
  g.stroke();
}

/** Width of the ammo dots drawn by drawAmmo, for lining things up beside them. */
export function ammoWidth(total: number): number {
  return (total - 1) * 16 + 12;
}

/** A power running out: its icon in a small badge, with a ring that drains and blinks for the last two seconds. */
export function drawPowerBadge(g: G, t: ThemeTokens, kind: PickupKind, x: number, y: number, leftMs: number, totalMs: number): void {
  if (leftMs < 2000 && Math.floor(leftMs / 150) % 2 === 0) return;
  const r = 12;
  g.save();
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
  g.fillStyle = t.outline;
  if (kind === 'speed') boltIcon(g, x, y, r * 0.62);
  if (kind === 'triple') tripleIcon(g, x, y, r * 0.62);
  if (kind === 'shield') shieldIcon(g, x, y, r * 0.62);
  // The ring: what is left, from the top, clockwise.
  g.lineWidth = 4;
  g.lineCap = 'round';
  g.strokeStyle = floorInk(t);
  g.globalAlpha = 0.2;
  g.beginPath();
  g.arc(x, y, r + 4, 0, TAU);
  g.stroke();
  g.globalAlpha = 1;
  g.beginPath();
  g.arc(x, y, r + 4, -Math.PI / 2, -Math.PI / 2 + TAU * Math.max(0, Math.min(1, leftMs / totalMs)));
  g.stroke();
  g.restore();
}

/** Shots in hand: a row of small dots under a tank. Loaded ones are filled; the next one fills as it comes back. */
export function drawAmmo(g: G, t: ThemeTokens, x: number, y: number, ready: number, total: number, charge: number, color: Pick<PlayerColor, 'base' | 'dark'>): void {
  const r = 6;
  const gap = 16;
  const left = x - ((total - 1) * gap) / 2;
  g.save();
  g.lineWidth = 2;
  g.strokeStyle = floorInk(t);
  g.fillStyle = color.base;
  for (let i = 0; i < total; i++) {
    const cx = left + i * gap;
    g.beginPath();
    g.arc(cx, y, r, 0, TAU);
    if (i < ready) {
      g.globalAlpha = 0.75;
      g.fill();
      g.globalAlpha = 0.45;
      g.stroke();
      continue;
    }
    g.globalAlpha = 0.25;
    g.stroke();
    if (i === ready && charge > 0) {
      g.beginPath();
      g.arc(cx, y, r * charge, 0, TAU);
      g.globalAlpha = 0.45;
      g.fill();
    }
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// Pickups and bursts
// ---------------------------------------------------------------------------

function shieldIcon(g: G, x: number, y: number, s: number): void {
  g.beginPath();
  g.moveTo(x, y - s);
  g.quadraticCurveTo(x + s * 0.9, y - s * 0.8, x + s * 0.85, y - s * 0.55);
  g.quadraticCurveTo(x + s * 0.8, y + s * 0.5, x, y + s);
  g.quadraticCurveTo(x - s * 0.8, y + s * 0.5, x - s * 0.85, y - s * 0.55);
  g.quadraticCurveTo(x - s * 0.9, y - s * 0.8, x, y - s);
  g.fill();
}

function boltIcon(g: G, x: number, y: number, s: number): void {
  g.beginPath();
  g.moveTo(x + s * 0.2, y - s);
  g.lineTo(x - s * 0.6, y + s * 0.15);
  g.lineTo(x - s * 0.05, y + s * 0.15);
  g.lineTo(x - s * 0.25, y + s);
  g.lineTo(x + s * 0.6, y - s * 0.2);
  g.lineTo(x + s * 0.05, y - s * 0.2);
  g.closePath();
  g.fill();
}

function tripleIcon(g: G, x: number, y: number, s: number): void {
  for (const [dx, dy] of [
    [0, -0.5],
    [-0.52, 0.42],
    [0.52, 0.42],
  ] as const) {
    g.beginPath();
    g.arc(x + dx * s, y + dy * s, s * 0.36, 0, TAU);
    g.fill();
  }
}

export function drawPickup(g: G, t: ThemeTokens, kind: PickupKind, x: number, y: number, age: number, leftMs: number): void {
  const grow = Math.min(1, age / 250);
  const bob = Math.sin(age / 240) * 4;
  // Blinks for its last three seconds.
  if (leftMs < 3000 && Math.floor(leftMs / 150) % 2 === 0) return;
  const r = 24 * grow;
  g.beginPath();
  g.ellipse(x, y + 22, r * 0.8, r * 0.28, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
  g.beginPath();
  g.arc(x, y + bob - 4, r, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineWidth = t['outline-width'] * 1.4;
  g.strokeStyle = t.outline;
  g.stroke();
  g.fillStyle = t.outline;
  const s = r * 0.55;
  if (kind === 'shield') shieldIcon(g, x, y + bob - 4, s);
  if (kind === 'speed') boltIcon(g, x, y + bob - 4, s);
  if (kind === 'triple') tripleIcon(g, x, y + bob - 4, s);
}

export function drawBurst(g: G, t: ThemeTokens, b: Burst, now: number): void {
  const age = (now - b.at) / 1000;
  if (b.kind === 'boom') {
    const k = Math.min(1, age / 0.5);
    g.beginPath();
    g.arc(b.x, b.y, 20 + 70 * k, 0, TAU);
    g.lineWidth = 14 * (1 - k);
    g.strokeStyle = t.warn;
    g.globalAlpha = 1 - k;
    g.stroke();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + 0.3;
      const d = 30 + 60 * k;
      g.beginPath();
      g.arc(b.x + Math.cos(a) * d, b.y + Math.sin(a) * d, 12 * (1 - k) + 2, 0, TAU);
      g.fillStyle = i % 2 === 0 ? t['world-item'] : t['world-shadow'];
      g.fill();
    }
    g.globalAlpha = 1;
    return;
  }
  if (b.kind === 'crate') {
    const k = Math.min(1, age / 0.45);
    g.fillStyle = t['world-line'];
    g.strokeStyle = t['world-wall-edge'];
    g.lineWidth = 3;
    g.globalAlpha = 1 - k;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      const d = 10 + 46 * k;
      g.save();
      g.translate(b.x + Math.cos(a) * d, b.y + Math.sin(a) * d + 30 * k * k);
      g.rotate(a + k * 4);
      g.beginPath();
      g.rect(-8, -5, 16, 10);
      g.fill();
      g.stroke();
      g.restore();
    }
    g.globalAlpha = 1;
    return;
  }
  if (b.kind === 'shield') {
    const k = Math.min(1, age / 0.4);
    g.beginPath();
    g.arc(b.x, b.y, 46 + 30 * k, 0, TAU);
    g.lineWidth = 6 * (1 - k);
    g.strokeStyle = t['world-item'];
    g.globalAlpha = 1 - k;
    g.stroke();
    g.globalAlpha = 1;
    return;
  }
  // A puff: where a shot ended, or a pickup was taken.
  const k = Math.min(1, age / 0.3);
  g.beginPath();
  g.arc(b.x, b.y, (b.kind === 'pickup' ? 26 : 10) + 22 * k, 0, TAU);
  g.fillStyle = t['world-item'];
  g.globalAlpha = 0.7 * (1 - k);
  g.fill();
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-ground'];
  g.fillRect(0, 0, width, height);
  const k = height / 640;
  g.save();
  g.scale(k, k);
  const W = width / k;
  const tile = 80;
  g.fillStyle = t['world-ground-2'];
  for (let r = 0; r < 9; r++) for (let c = r % 2; c * tile < W; c += 2) g.fillRect(c * tile, r * tile, tile, tile);
  const block = (x: number, y: number, w: number, h: number): void => {
    g.beginPath();
    g.rect(x, y, w, h);
    g.fillStyle = t['world-wall'];
    g.fill();
    g.fillStyle = t['world-wall-edge'];
    g.fillRect(x, y + h - 16, w, 16);
    g.lineWidth = t['outline-width'] * 2.5;
    g.strokeStyle = t['world-wall-edge'];
    g.stroke();
  };
  block(W * 0.5 - tile, 80, tile, tile * 3);
  block(W * 0.5 - tile, 400, tile * 2, tile);
  const red = playerColor('cherry');
  const blue = playerColor('sky');
  g.save();
  g.scale(2.2, 2.2);
  drawTank(g, t, (W * 0.24) / 2.2, 330 / 2.2, -0.35, red, { rolled: 0, recoil: 0.6, triple: false });
  drawTank(g, t, (W * 0.78) / 2.2, 250 / 2.2, Math.PI + 0.25, blue, { rolled: 0, recoil: 0, triple: false });
  g.restore();
  drawShot(g, t, W * 0.37, 270, 700, -250, red);
  drawShot(g, t, W * 0.62, 300, -700, 180, blue);
  drawAvatar(g, { color: 'cherry', body: 'bean', face: 'cheeky', extra: 'cap' }, W * 0.24, 318, 120, { expression: 'happy' });
  drawAvatar(g, { color: 'sky', body: 'round', face: 'wide', extra: 'none' }, W * 0.78, 238, 120, { expression: 'hit' });
  g.restore();
}
