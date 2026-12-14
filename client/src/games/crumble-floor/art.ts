// Crumble Floor's drawing: the pit, the tiles (whole, crumbling, dropping), the
// ring under each player's feet, puffs and the library card. Every colour that
// is not a player's comes from the theme.

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { CRUMBLE_MS, CRUMBLING, DROP_MS, GONE, WHOLE } from './world.ts';
import type { Puff, World } from './world.ts';
import { ringOf } from './floors.ts';

type G = CanvasRenderingContext2D;
type Ramp = Pick<PlayerColor, 'base' | 'dark' | 'light'>;

/** Where the board sits on the stage: its top-left corner and the size of a tile, in pixels. */
export interface View {
  x: number;
  y: number;
  px: number;
  cols: number;
  rows: number;
}

/** The board as large as fits in `area`, centred, with tiles at most `maxPx`. */
export function boardView(cols: number, rows: number, area: Rect, maxPx = 124): View {
  const px = Math.floor(Math.min(area.w / cols, area.h / rows, maxPx));
  return { x: Math.round(area.x + (area.w - cols * px) / 2), y: Math.round(area.y + (area.h - rows * px) / 2), px, cols, rows };
}

export function toStage(v: View, x: number, y: number): { x: number; y: number } {
  return { x: v.x + x * v.px, y: v.y + y * v.px };
}

// ---------------------------------------------------------------------------
// Tiles
// ---------------------------------------------------------------------------

/** Gap round a tile and the depth of its front face, in tiles. */
const GAP = 0.045;
const LIP = 0.15;

interface SlabLook {
  /** Fill for the top face. */
  top: string;
  /** A wash over the top face, in a player's colour, and how strong. */
  wash?: string;
  washAlpha?: number;
  /** Cracks across the top, 0 (none) to 1. */
  cracks?: number;
  crackColor?: string;
  alpha?: number;
  scale?: number;
  /** An outline round the top face, and how strong. */
  edge?: string;
  edgeAlpha?: number;
}

/** One raised tile: a body in the edge colour with the top face on it. (x, y) is its top-left in pixels. */
function drawSlab(g: G, t: ThemeTokens, x: number, y: number, px: number, look: SlabLook, seed: number): void {
  const s = px * (1 - GAP * 2) * (look.scale ?? 1);
  const ox = x + (px - s) / 2;
  const oy = y + (px - s) / 2;
  const lip = px * LIP * (look.scale ?? 1);
  const radius = Math.min(t['radius-s'], s * 0.18);
  g.globalAlpha = look.alpha ?? 1;
  g.beginPath();
  g.roundRect(ox, oy, s, s, radius);
  g.fillStyle = t['world-wall-edge'];
  g.fill();
  g.beginPath();
  g.roundRect(ox, oy, s, s - lip, radius);
  g.fillStyle = look.top;
  g.fill();
  if (look.wash && look.washAlpha) {
    g.globalAlpha = (look.alpha ?? 1) * look.washAlpha;
    g.fillStyle = look.wash;
    g.fill();
    g.globalAlpha = look.alpha ?? 1;
  }
  if (look.edge && look.edgeAlpha) {
    g.globalAlpha = (look.alpha ?? 1) * look.edgeAlpha;
    g.lineWidth = Math.max(3, px * 0.07);
    g.strokeStyle = look.edge;
    g.stroke();
    g.globalAlpha = look.alpha ?? 1;
  }
  if (look.cracks && look.cracks > 0) {
    // A few jagged lines from the middle outwards, longer as it goes.
    g.strokeStyle = look.crackColor ?? t['world-wall-edge'];
    g.lineWidth = Math.max(2, px * 0.04);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    const cx = ox + s / 2;
    const cy = oy + (s - lip) / 2;
    g.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = seed * 1.7 + (i / 4) * TAU + 0.4 * Math.sin(seed + i);
      const len = (s / 2) * 0.9 * look.cracks;
      g.moveTo(cx, cy);
      g.lineTo(cx + Math.cos(a + 0.35) * len * 0.5, cy + Math.sin(a + 0.35) * len * 0.5 * 0.8);
      g.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len * 0.8);
    }
    g.stroke();
  }
  g.globalAlpha = 1;
}

/** The ink for a tile's top face: a soft checker. */
function topOf(t: ThemeTokens, c: number, r: number): string {
  return (c + r) % 2 === 0 ? t['world-ground'] : t['world-ground-2'];
}

/**
 * The pit and every tile still dropping. Drawn first, so the falling players
 * and the whole tiles both go over them.
 */
export function drawPit(g: G, t: ThemeTokens, w: World, v: View, now: number, colorOf: (id: string) => Ramp | null): void {
  const pad = v.px * 0.3;
  g.beginPath();
  g.roundRect(v.x - pad, v.y - pad, v.cols * v.px + pad * 2, v.rows * v.px + pad * 2, t['radius-l']);
  g.fillStyle = t['world-void'];
  g.fill();
  g.lineWidth = t['outline-width'] * 2;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();

  for (let k = 0; k < w.state.length; k++) {
    if (w.state[k] !== GONE) continue;
    const age = now - w.at[k]!;
    if (age < 0 || age >= DROP_MS) continue;
    const q = age / DROP_MS;
    const c = k % v.cols;
    const r = Math.floor(k / v.cols);
    const who = w.leaver[k];
    const ramp = who ? colorOf(who) : null;
    drawSlab(
      g,
      t,
      v.x + c * v.px,
      v.y + r * v.px + q * q * v.px * 0.5,
      v.px,
      { top: topOf(t, c, r), wash: ramp ? ramp.light : t.warn, washAlpha: 0.7, cracks: 1, crackColor: ramp?.dark, alpha: 1 - q, scale: 1 - 0.45 * q },
      k,
    );
  }
}

/** Every tile still up: whole ones, crumbling ones shaking in the leaver's colour, and the ring about to go. */
export function drawTiles(g: G, t: ThemeTokens, w: World, v: View, now: number, colorOf: (id: string) => Ramp | null): void {
  const blink = 0.5 + 0.5 * Math.sin(now / 85);
  for (let r = 0; r < v.rows; r++) {
    for (let c = 0; c < v.cols; c++) {
      const k = r * v.cols + c;
      const state = w.state[k];
      if (state === GONE) continue;
      let x = v.x + c * v.px;
      let y = v.y + r * v.px;
      const look: SlabLook = { top: topOf(t, c, r) };
      if (state === CRUMBLING) {
        const p = Math.min(1, Math.max(0, 1 - (w.at[k]! - now) / CRUMBLE_MS));
        const who = w.leaver[k];
        const ramp = who ? colorOf(who) : null;
        x += Math.sin(now / 22 + k * 1.3) * v.px * 0.045 * (0.3 + p);
        y += Math.cos(now / 19 + k) * v.px * 0.03 * (0.3 + p) + p * v.px * 0.04;
        look.wash = ramp ? ramp.light : t.warn;
        look.washAlpha = 0.45 + 0.4 * p;
        look.cracks = 0.35 + 0.65 * p;
        look.crackColor = ramp?.dark;
      } else if (state === WHOLE && w.warning >= 0 && ringOf(c, r, v.cols, v.rows) === w.warning) {
        look.wash = t.warn;
        look.washAlpha = 0.3 + 0.5 * blink;
        look.edge = t.warn;
        look.edgeAlpha = 0.5 + 0.5 * blink;
      }
      drawSlab(g, t, x, y, v.px, look, k);
    }
  }
}

/** A thin ring in the player's colour on the tile under them: what goes when they move. */
export function drawOwnTile(g: G, t: ThemeTokens, v: View, tile: number, color: Ramp): void {
  if (tile < 0) return;
  const c = tile % v.cols;
  const r = Math.floor(tile / v.cols);
  const inset = v.px * (GAP + 0.04);
  const s = v.px - inset * 2;
  g.beginPath();
  g.roundRect(v.x + c * v.px + inset, v.y + r * v.px + inset, s, s - v.px * LIP, Math.min(t['radius-s'], s * 0.16));
  g.lineWidth = Math.max(3, v.px * 0.06);
  g.strokeStyle = color.base;
  g.stroke();
}

/** A small arrow at the feet, in the player's colour: where Shove goes. */
export function drawPointer(g: G, t: ThemeTokens, x: number, y: number, angle: number, px: number, color: Ramp): void {
  const d = px * 0.5;
  const s = px * 0.13;
  g.save();
  g.translate(x + Math.cos(angle) * d, y + Math.sin(angle) * d);
  g.rotate(angle);
  g.beginPath();
  g.moveTo(s, 0);
  g.lineTo(-s * 0.7, -s);
  g.lineTo(-s * 0.7, s);
  g.closePath();
  g.fillStyle = color.base;
  g.fill();
  g.lineWidth = Math.max(2, t['outline-width']);
  g.strokeStyle = color.dark;
  g.stroke();
  g.restore();
}

/** A puff where a shove landed, or a ring where two met. */
export function drawPuff(g: G, t: ThemeTokens, p: Puff, v: View, now: number): void {
  const k = Math.min(1, (now - p.at) / 300);
  const at = toStage(v, p.x, p.y);
  if (p.kind === 'clash') {
    g.beginPath();
    g.arc(at.x, at.y, v.px * (0.2 + 0.5 * k), 0, TAU);
    g.lineWidth = v.px * 0.1 * (1 - k);
    g.strokeStyle = t['world-item'];
    g.globalAlpha = 1 - k;
    g.stroke();
    g.globalAlpha = 1;
    return;
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + 0.5;
    const d = v.px * (0.15 + 0.4 * k);
    g.beginPath();
    g.arc(at.x + Math.cos(a) * d, at.y + Math.sin(a) * d, v.px * 0.1 * (1 - k) + 2, 0, TAU);
    g.fillStyle = t['world-item'];
    g.globalAlpha = 0.85 * (1 - k);
    g.fill();
  }
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-void'];
  g.fillRect(0, 0, width, height);
  // Tiles edge to edge, about three and a half rows showing.
  const rows = 4;
  const px = height / 3.4;
  const cols = Math.ceil(width / px) + 1;
  const v: View = { x: (width - cols * px) / 2, y: (height - rows * px) / 2, px, cols, rows };
  const mid = Math.floor(cols / 2);
  const red = playerColor('cherry');
  const blue = playerColor('sky');
  // Red's trail of holes from the left, the last tiles still crumbling; a few holes ahead of blue.
  const holes = new Set([
    [mid - 7, 2],
    [mid - 6, 2],
    [mid - 5, 2],
    [mid - 4, 2],
    [mid - 3, 2],
    [mid + 2, 1],
    [mid + 2, 2],
    [mid + 4, 0],
    [mid + 5, 3],
    [mid - 5, 0],
  ].map(([c, r]) => `${c},${r}`));
  const crumbling = new Map<string, [number, Ramp]>([
    [`${mid - 2},2`, [0.85, red]],
    [`${mid - 2},1`, [0.45, red]],
    [`${mid},1`, [0.2, blue]],
  ]);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const key = `${c},${r}`;
      if (holes.has(key)) continue;
      const hit = crumbling.get(key);
      const look: SlabLook = hit
        ? { top: topOf(t, c, r), wash: hit[1].light, washAlpha: 0.45 + 0.4 * hit[0], cracks: 0.35 + 0.65 * hit[0], crackColor: hit[1].dark }
        : { top: topOf(t, c, r) };
      drawSlab(g, t, v.x + c * px, v.y + r * px, px, look, c * 7 + r);
    }
  }
  drawOwnTile(g, t, v, cols + mid - 1, red);
  const at = (c: number, r: number) => ({ x: v.x + (c + 0.5) * px, y: v.y + (r + 0.5) * px });
  const a = at(mid - 1, 1);
  const b = at(mid, 1);
  drawPuff(g, t, { x: mid + 0.05, y: 1.5, at: 0, kind: 'shove' }, v, 120);
  drawAvatar(g, { color: 'cherry', body: 'bean', face: 'cheeky', extra: 'cap' }, a.x + px * 0.1, a.y - px * 0.08, px * 0.95, { expression: 'happy', scaleX: 1.15, scaleY: 0.88 });
  drawAvatar(g, { color: 'sky', body: 'round', face: 'wide', extra: 'none' }, b.x + px * 0.35, b.y - px * 0.1, px * 0.95, { expression: 'hit', rotation: 0.35 });
}
