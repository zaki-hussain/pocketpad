// Rooftop Rush's scenery, from theme tokens only: buildings with windows and
// roof caps, chimneys, water tanks, billboards, window-cleaners' cradles, the
// street at the foot of a gap, umbrellas for runners coming back, streak
// badges and speed lines. Player colours appear only on umbrellas. Shared by
// the game and its library card.
//
// Cells are drawn one at a time (the kit calls drawRoofCell for every tile it
// shows), each looking at its neighbours, so a building reads as one block
// and a two-by-two tank is drawn whole whichever of its cells is on screen.

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { analyseRows, STREET_ROW } from './skyline.ts';
import type { Skyline } from './skyline.ts';

/** What drawing a cell needs to know about the skyline. */
export type SkyCells = Pick<Skyline, 'rows' | 'roof' | 'building'>;

const at = (sky: SkyCells, col: number, row: number): string => sky.rows[row]?.[col] ?? '.';
const isBuilding = (ch: string): boolean => ch === 'W' || ch === 'R';

/** A steady 0..1 per cell, so lit windows stay lit. */
function hash(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x27d4eb2f, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return ((h >>> 0) % 1000) / 1000;
}

function rounded(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  if (typeof g.roundRect === 'function') g.roundRect(x, y, w, h, r);
  else g.rect(x, y, w, h);
}

/** Lines along the cell's sides where the building ends: another building, or air. */
function buildingEdges(g: CanvasRenderingContext2D, t: ThemeTokens, sky: SkyCells, col: number, row: number, r: Rect): void {
  const b = sky.building[col];
  const line = t['outline-width'] * 1.5;
  g.fillStyle = t['world-wall-edge'];
  const left = at(sky, col - 1, row);
  const right = at(sky, col + 1, row);
  if (!isBuilding(left) || sky.building[col - 1] !== b) g.fillRect(r.x, r.y, line, r.h);
  if (!isBuilding(right) || sky.building[col + 1] !== b) g.fillRect(r.x + r.w - line, r.y, line, r.h);
}

function drawWall(g: CanvasRenderingContext2D, t: ThemeTokens, sky: SkyCells, col: number, row: number, r: Rect): void {
  g.fillStyle = t['world-wall'];
  g.fillRect(r.x, r.y, r.w + 0.5, r.h + 0.5);
  // Windows: each building has its own pattern; some are lit.
  const b = Math.max(0, sky.building[col] ?? 0);
  const lit = hash(col, row) < 0.3;
  g.fillStyle = lit ? t['world-line'] : t['world-wall-edge'];
  g.globalAlpha = lit ? 0.95 : 0.5;
  const k = r.w / 60;
  switch (b % 3) {
    case 0:
      rounded(g, r.x + 18 * k, r.y + 14 * k, 24 * k, 30 * k, 4 * k);
      g.fill();
      break;
    case 1:
      rounded(g, r.x + 10 * k, r.y + 16 * k, 14 * k, 28 * k, 3 * k);
      g.fill();
      rounded(g, r.x + 36 * k, r.y + 16 * k, 14 * k, 28 * k, 3 * k);
      g.fill();
      break;
    default:
      g.fillRect(r.x + 4 * k, r.y + 22 * k, r.w - 8 * k, 16 * k);
      break;
  }
  g.globalAlpha = 1;
  buildingEdges(g, t, sky, col, row, r);
}

function drawRoof(g: CanvasRenderingContext2D, t: ThemeTokens, sky: SkyCells, col: number, row: number, r: Rect): void {
  g.fillStyle = t['world-wall'];
  g.fillRect(r.x, r.y, r.w + 0.5, r.h + 0.5);
  buildingEdges(g, t, sky, col, row, r);
  // The cap: the walkable top, sticking out a little where the building ends.
  const k = r.w / 60;
  const cap = 22 * k;
  const line = t['outline-width'] * 1.5;
  const endLeft = !isBuilding(at(sky, col - 1, row)) || sky.building[col - 1] !== sky.building[col];
  const endRight = !isBuilding(at(sky, col + 1, row)) || sky.building[col + 1] !== sky.building[col];
  const x0 = r.x - (endLeft ? 6 * k : 0);
  const x1 = r.x + r.w + (endRight ? 6 * k : 0.5);
  g.fillStyle = t['world-wall-edge'];
  g.fillRect(x0, r.y - line / 2, x1 - x0, cap + line);
  g.fillStyle = t['world-ground'];
  g.fillRect(x0 + (endLeft ? line : 0), r.y + line / 2, x1 - x0 - (endLeft ? line : 0) - (endRight ? line : 0), cap - line);
  // A ledge line under the cap.
  g.fillStyle = t['world-shadow'];
  g.fillRect(r.x, r.y + cap + line / 2, r.w + 0.5, 6 * k);
}

function drawChimney(g: CanvasRenderingContext2D, t: ThemeTokens, r: Rect): void {
  const k = r.w / 60;
  const line = t['outline-width'] * 1.5;
  rounded(g, r.x + 8 * k, r.y + 10 * k, r.w - 16 * k, r.h - 8 * k, 4 * k);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  // Brick courses, and a lip on top.
  g.fillStyle = t['world-wall-edge'];
  g.globalAlpha = 0.45;
  for (let y = r.y + 26 * k; y < r.y + r.h - 6 * k; y += 14 * k) g.fillRect(r.x + 10 * k, y, r.w - 20 * k, 2 * k);
  g.globalAlpha = 1;
  rounded(g, r.x + 3 * k, r.y + 2 * k, r.w - 6 * k, 12 * k, 4 * k);
  g.fill();
}

/** The cells of the 2x2 shape a cell belongs to: its top-left cell, found by walking up and left. */
function originOf(sky: SkyCells, ch: string, col: number, row: number): { col: number; row: number } {
  let c = col;
  let r = row;
  while (at(sky, c - 1, r) === ch && c > col - 8) c -= 1;
  while (at(sky, c, r - 1) === ch && r > row - 8) r -= 1;
  return { col: c, row: r };
}

function drawTank(g: CanvasRenderingContext2D, t: ThemeTokens, sky: SkyCells, col: number, row: number, r: Rect): void {
  const o = originOf(sky, 't', col, row);
  const k = r.w / 60;
  const x = r.x - (col - o.col) * r.w;
  const y = r.y - (row - o.row) * r.h;
  const w = 2 * r.w;
  const h = 2 * r.h;
  const line = t['outline-width'] * 1.5;
  g.save();
  g.beginPath();
  g.rect(r.x, r.y, r.w + 0.5, r.h + 0.5);
  g.clip();
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  // Legs and a cross brace.
  g.fillStyle = t['world-wall-edge'];
  g.fillRect(x + 16 * k, y + h - 34 * k, 8 * k, 34 * k);
  g.fillRect(x + w - 24 * k, y + h - 34 * k, 8 * k, 34 * k);
  g.beginPath();
  g.moveTo(x + 20 * k, y + h - 30 * k);
  g.lineTo(x + w - 20 * k, y + h - 4 * k);
  g.moveTo(x + w - 20 * k, y + h - 30 * k);
  g.lineTo(x + 20 * k, y + h - 4 * k);
  g.stroke();
  // The barrel, with hoops.
  rounded(g, x + 8 * k, y + 30 * k, w - 16 * k, h - 64 * k, 8 * k);
  g.fillStyle = t['world-line'];
  g.fill();
  g.stroke();
  g.fillStyle = t['world-wall-edge'];
  g.globalAlpha = 0.6;
  for (const f of [0.38, 0.62]) g.fillRect(x + 8 * k, y + h * f, w - 16 * k, 4 * k);
  g.globalAlpha = 1;
  // A pointed lid.
  g.beginPath();
  g.moveTo(x + 2 * k, y + 34 * k);
  g.lineTo(x + w / 2, y + 4 * k);
  g.lineTo(x + w - 2 * k, y + 34 * k);
  g.closePath();
  g.fillStyle = t['world-wall'];
  g.fill();
  g.stroke();
  g.restore();
}

function drawSign(g: CanvasRenderingContext2D, t: ThemeTokens, sky: SkyCells, col: number, row: number, r: Rect): void {
  let first = col;
  let last = col;
  while (at(sky, first - 1, row) === 's' && first > col - 12) first -= 1;
  while (at(sky, last + 1, row) === 's' && last < col + 12) last += 1;
  const k = r.w / 60;
  const x = r.x - (col - first) * r.w;
  const w = (last - first + 1) * r.w;
  const line = t['outline-width'] * 1.5;
  // Posts down to the roof, from the first and last cells with a roof under them.
  const withRoof: number[] = [];
  for (let c = first; c <= last; c++) if ((sky.roof[c] ?? -1) > row) withRoof.push(c);
  const posts = withRoof.length > 1 ? [withRoof[0]!, withRoof[withRoof.length - 1]!] : withRoof;
  if (posts.includes(col)) {
    const roofY = r.y + ((sky.roof[col] ?? row) - row) * r.h;
    g.fillStyle = t['world-wall-edge'];
    g.fillRect(r.x + r.w / 2 - 4 * k, r.y + r.h - 8 * k, 8 * k, roofY - r.y - r.h + 8 * k);
  }
  g.save();
  g.beginPath();
  g.rect(r.x, r.y - 4 * k, r.w + 0.5, r.h + 8 * k);
  g.clip();
  rounded(g, x + 4 * k, r.y + 4 * k, w - 8 * k, r.h - 10 * k, 6 * k);
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineWidth = line * 1.4;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  // A simple picture: a sun over a wave, in the world's own line colour.
  g.fillStyle = t['world-line'];
  g.beginPath();
  g.arc(x + w * 0.3, r.y + r.h * 0.42, r.h * 0.17, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = 6 * k;
  g.strokeStyle = t['world-line'];
  g.beginPath();
  for (let i = 0; i <= 24; i++) {
    const px = x + w * 0.45 + ((w * 0.45) / 24) * i;
    const py = r.y + r.h * 0.55 + Math.sin(i / 3) * 6 * k;
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.stroke();
  g.restore();
}

function drawStreet(g: CanvasRenderingContext2D, t: ThemeTokens, row: number, r: Rect): void {
  g.fillStyle = t['world-void'];
  if (row > STREET_ROW) {
    g.fillRect(r.x, r.y, r.w + 0.5, r.h + 0.5);
    return;
  }
  // The top street row fades in, so the gap looks deep rather than floored.
  for (let i = 0; i < 6; i++) {
    g.globalAlpha = (i + 1) / 6;
    g.fillRect(r.x, r.y + (i * r.h) / 6, r.w + 0.5, r.h / 6 + 0.5);
  }
  g.globalAlpha = 1;
}

/** One cell of the skyline, in world coordinates (the kit's drawTile for every custom tile). */
export function drawRoofCell(g: CanvasRenderingContext2D, t: ThemeTokens, sky: SkyCells, col: number, row: number, r: Rect): void {
  switch (at(sky, col, row)) {
    case 'W':
      return drawWall(g, t, sky, col, row, r);
    case 'R':
      return drawRoof(g, t, sky, col, row, r);
    case 'c':
      return drawChimney(g, t, r);
    case 't':
      return drawTank(g, t, sky, col, row, r);
    case 's':
      return drawSign(g, t, sky, col, row, r);
    case '_':
      return drawStreet(g, t, row, r);
    default:
  }
}

/** A window-cleaner's cradle: a box with rails, hung on two cables from above. World coordinates, top-left based. */
export function drawCradle(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, w: number, h: number): void {
  const line = t['outline-width'] * 1.5;
  g.strokeStyle = t['world-line'];
  g.lineWidth = 3;
  g.beginPath();
  for (const cx of [x + 14, x + w - 14]) {
    g.moveTo(cx, y);
    g.lineTo(cx, y - 1200);
  }
  g.stroke();
  // Rails, then the box.
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = line;
  g.beginPath();
  g.moveTo(x + 4, y + 2);
  g.lineTo(x + 4, y - 22);
  g.lineTo(x + w - 4, y - 22);
  g.lineTo(x + w - 4, y + 2);
  g.stroke();
  rounded(g, x, y, w, Math.min(h, 42), 6);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.stroke();
  g.fillStyle = t['world-ground'];
  g.fillRect(x + line, y + line / 2, w - line * 2, 8);
}

/** An umbrella in a player's colour, its handle ending at (x, y). */
export function drawUmbrella(g: CanvasRenderingContext2D, t: ThemeTokens, color: PlayerColor, x: number, y: number, size: number, tilt = 0): void {
  const r = size / 2;
  g.save();
  g.translate(x, y);
  g.rotate(tilt);
  const top = -size * 0.7;
  g.lineWidth = Math.max(3, size * 0.05);
  g.strokeStyle = t['world-wall-edge'];
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(0, top);
  g.stroke();
  // Canopy: a dome with a scalloped rim.
  g.beginPath();
  g.moveTo(-r, top);
  g.arc(0, top, r, Math.PI, 0);
  const scallops = 4;
  for (let i = scallops; i > 0; i--) {
    const cx = -r + ((i - 0.5) * 2 * r) / scallops;
    g.arc(cx, top, r / scallops, 0, Math.PI, true);
  }
  g.closePath();
  g.fillStyle = color.base;
  g.fill();
  g.lineWidth = Math.max(2, size * 0.04);
  g.strokeStyle = color.dark;
  g.stroke();
  g.beginPath();
  g.arc(0, top - r - size * 0.04, size * 0.04, 0, Math.PI * 2);
  g.fillStyle = color.dark;
  g.fill();
  g.restore();
}

/** A streak badge, `x2` or `x3`, centred on (x, y). Stage coordinates. */
export function drawBadge(g: CanvasRenderingContext2D, t: ThemeTokens, text: string, x: number, y: number, scale = 1, pop = 0): void {
  const size = 26 * scale * (1 + 0.35 * pop);
  g.save();
  g.font = `${t['weight-display']} ${size}px ${t['font-display']}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const w = g.measureText(text).width + size * 0.8;
  const h = size * 1.35;
  rounded(g, x - w / 2, y - h / 2, w, h, h / 2);
  g.fillStyle = t.warn;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
  g.fillStyle = t.ink;
  g.fillText(text, x, y + size * 0.04);
  g.restore();
}

/** Streaks of wind across the view as the camera speeds up. `k` 0..1, `scroll` how far the camera has gone. World coordinates over `view`. */
export function drawSpeedLines(g: CanvasRenderingContext2D, t: ThemeTokens, view: Rect, k: number, scroll: number): void {
  if (k <= 0) return;
  g.save();
  g.strokeStyle = t['world-line'];
  g.lineCap = 'round';
  g.lineWidth = 4;
  for (let i = 0; i < 14; i++) {
    const y = view.y + 190 + hash(i, 7) * (view.h - 260);
    const len = 90 + hash(i, 3) * 160;
    const span = view.w + len;
    const x = view.x + view.w - ((scroll * (1.2 + hash(i, 5) * 0.6) + hash(i, 9) * span) % span);
    g.globalAlpha = k * (0.12 + 0.14 * hash(i, 11));
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + len, y);
    g.stroke();
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

const CARD_ROWS = [
  '..............................',
  '..............................',
  '.................tt...........',
  '......c..........tt...........',
  'RRRRRRRRR....RRRRRRRR.........',
  'WWWWWWWWW....WWWWWWWW.........',
  'WWWWWWWWW____WWWWWWWW___RRRRRR',
];

/** The library card (776 x 184, shown cropped to fill): one runner runs on, one leaps a gap, one floats down onto a lower roof. */
export function drawCard(g: CanvasRenderingContext2D, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
  const tile = height / CARD_ROWS.length;
  const sky: SkyCells = { rows: CARD_ROWS, ...analyseRows(CARD_ROWS) };
  // Far-off towers across the whole card.
  g.fillStyle = t['world-ground-2'];
  g.globalAlpha = 0.18;
  for (let i = 0; i < 14; i++) {
    const w = tile * (1.2 + hash(i, 1) * 1.4);
    const h = tile * (2 + hash(i, 2) * 3);
    g.fillRect((i / 14) * width + hash(i, 3) * tile, height * 0.8 - h, w, h);
  }
  g.globalAlpha = 1;
  const cols = CARD_ROWS[0]!.length;
  const shift = (width - cols * tile) / 2;
  for (let row = 0; row < CARD_ROWS.length; row++) {
    for (let col = 0; col < cols; col++) {
      drawRoofCell(g, t, sky, col, row, { x: shift + col * tile, y: row * tile, w: tile, h: tile });
    }
  }
  const size = tile * 2.2;
  const roof = 4 * tile;
  const runner = { color: 'lime', body: 'bean', face: 'cheeky', extra: 'cap' } as const;
  const leaper = { color: 'tangerine', body: 'round', face: 'beam', extra: 'none' } as const;
  const floater = { color: 'sky', body: 'drop', face: 'wide', extra: 'none' } as const;
  drawAvatar(g, runner, shift + tile * 3.5, roof - size * 0.45, size, { expression: 'happy' });
  drawAvatar(g, leaper, shift + tile * 11, roof - tile * 2, size, { expression: 'happy', rotation: -0.2, scaleX: 0.9, scaleY: 1.12 });
  // The umbrella's top just inside the card.
  const fx = shift + tile * 26.5;
  const fy = 4 + size * 1.9;
  drawUmbrella(g, t, playerColor(floater.color), fx, fy - size * 0.3, size * 1.25, 0.08);
  drawAvatar(g, floater, fx, fy, size, { expression: 'idle' });
}
