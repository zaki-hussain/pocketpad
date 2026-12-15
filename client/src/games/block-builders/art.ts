// Block Builders' drawing: placed blocks in their placer's colour, marked by
// kind; the ghost of where a block will land; the chip that shows what a player
// carries; each copy's badge, its big word between tries, the race board, and
// the library card. Every colour that is not a player's comes from the theme.

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { drawMarker } from '../_platform-kit/index.ts';
import { KINDS } from './blocks.ts';
import type { GridCell, KindId } from './blocks.ts';

type G = CanvasRenderingContext2D;

export function font(t: ThemeTokens, size: number, weight: 'display' | 'bold' = 'display'): string {
  return `${weight === 'display' ? t['weight-display'] : t['weight-bold']} ${Math.round(size)}px ${t['font-display']}`;
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

export interface BlockLook {
  kind: KindId;
  cells: readonly GridCell[];
}

/** Edges of a set of cells that face outside it, for the outline. */
function outlineOf(cells: readonly GridCell[], tile: number, dy: number): [number, number, number, number][] {
  const has = new Set(cells.map((c) => `${c.col},${c.row}`));
  const out: [number, number, number, number][] = [];
  for (const c of cells) {
    const x = c.col * tile;
    const y = c.row * tile + dy;
    if (!has.has(`${c.col},${c.row - 1}`)) out.push([x, y, x + tile, y]);
    if (!has.has(`${c.col},${c.row + 1}`)) out.push([x, y + tile, x + tile, y + tile]);
    if (!has.has(`${c.col - 1},${c.row}`)) out.push([x, y, x, y + tile]);
    if (!has.has(`${c.col + 1},${c.row}`)) out.push([x + tile, y, x + tile, y + tile]);
  }
  return out;
}

/** The kind's marks inside one cell: mortar, grain, a post's core, a step's tread. */
function marks(g: G, kind: KindId, x: number, y: number, s: number, first: boolean, last: boolean): void {
  g.beginPath();
  switch (kind) {
    case 'brick':
      g.moveTo(x + s * 0.12, y + s * 0.5);
      g.lineTo(x + s * 0.88, y + s * 0.5);
      g.moveTo(x + s * 0.5, y + s * 0.14);
      g.lineTo(x + s * 0.5, y + s * 0.5);
      g.moveTo(x + s * 0.25, y + s * 0.5);
      g.lineTo(x + s * 0.25, y + s * 0.86);
      g.moveTo(x + s * 0.75, y + s * 0.5);
      g.lineTo(x + s * 0.75, y + s * 0.86);
      break;
    case 'plank':
      g.moveTo(x + (first ? s * 0.18 : 0), y + s * 0.36);
      g.lineTo(x + (last ? s * 0.82 : s), y + s * 0.36);
      g.moveTo(x + (first ? s * 0.3 : 0), y + s * 0.64);
      g.lineTo(x + (last ? s * 0.7 : s), y + s * 0.64);
      break;
    case 'post':
      g.moveTo(x + s * 0.5, y + (first ? s * 0.18 : 0));
      g.lineTo(x + s * 0.5, y + (last ? s * 0.82 : s));
      g.moveTo(x + s * 0.3, y + s * 0.5);
      g.lineTo(x + s * 0.7, y + s * 0.5);
      break;
    case 'steps':
      g.moveTo(x + s * 0.16, y + s * 0.26);
      g.lineTo(x + s * 0.84, y + s * 0.26);
      break;
  }
  g.stroke();
}

/**
 * A placed block in world coordinates, `dy` above where it rests (the drop).
 * `color` null (its placer has gone): drawn in the walls' colours.
 */
export function drawBlock(g: G, t: ThemeTokens, block: BlockLook, color: PlayerColor | null, tile: number, dy = 0): void {
  const fill = color?.base ?? t['world-wall'];
  const edge = color?.dark ?? t['world-wall-edge'];
  const line = Math.max(2, t['outline-width'] * 2);
  const inset = line / 2;
  g.save();
  g.fillStyle = fill;
  for (const c of block.cells) g.fillRect(c.col * tile, c.row * tile + dy, tile, tile);
  // A darker underside on each cell that has nothing of the block below.
  g.fillStyle = edge;
  g.globalAlpha = 0.35;
  const has = new Set(block.cells.map((c) => `${c.col},${c.row}`));
  for (const c of block.cells) if (!has.has(`${c.col},${c.row + 1}`)) g.fillRect(c.col * tile, (c.row + 1) * tile + dy - tile * 0.14, tile, tile * 0.14);
  g.globalAlpha = 0.6;
  g.strokeStyle = edge;
  g.lineWidth = line * 0.8;
  g.lineCap = 'round';
  const sorted = [...block.cells].sort((a, b) => a.col - b.col || a.row - b.row);
  sorted.forEach((c, i) => {
    const kind = block.kind;
    const along = kind === 'plank' || kind === 'post';
    marks(g, kind, c.col * tile, c.row * tile + dy, tile, !along || i === 0, !along || i === sorted.length - 1);
  });
  g.globalAlpha = 1;
  g.lineWidth = line;
  g.beginPath();
  for (const [x0, y0, x1, y1] of outlineOf(block.cells, tile, dy)) {
    // Pulled in by half a line so neighbouring blocks keep a seam between them.
    const sx = x0 === x1 ? (has.has(`${Math.round(x0 / tile) - 1},${Math.floor((y0 - dy) / tile)}`) ? -inset : inset) : 0;
    g.moveTo(x0 + sx, y0);
    g.lineTo(x1 + sx, y1);
  }
  g.stroke();
  g.restore();
}

/** Where the next block will land: the cells in the player's colour, see-through, dashed. */
export function drawGhost(g: G, t: ThemeTokens, cells: readonly GridCell[], color: PlayerColor, tile: number, now: number): void {
  const line = Math.max(2, t['outline-width'] * 2);
  g.save();
  g.globalAlpha = 0.26 + 0.08 * Math.sin(now / 160);
  g.fillStyle = color.base;
  for (const c of cells) g.fillRect(c.col * tile, c.row * tile, tile, tile);
  g.globalAlpha = 0.95;
  g.strokeStyle = color.base;
  g.lineWidth = line;
  g.setLineDash([tile * 0.16, tile * 0.12]);
  g.lineDashOffset = -now / 40;
  g.beginPath();
  for (const [x0, y0, x1, y1] of outlineOf(cells, tile, 0)) {
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
  }
  g.stroke();
  g.restore();
}

/** No room in front: a soft cross where the block would go. */
export function drawNoRoom(g: G, t: ThemeTokens, col: number, row: number, tile: number): void {
  const x = (col + 0.5) * tile;
  const y = (row + 0.5) * tile;
  const r = tile * 0.22;
  g.save();
  g.globalAlpha = 0.7;
  g.strokeStyle = t['world-line'];
  g.lineWidth = Math.max(3, t['outline-width'] * 2.5);
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(x - r, y - r);
  g.lineTo(x + r, y + r);
  g.moveTo(x + r, y - r);
  g.lineTo(x - r, y + r);
  g.stroke();
  g.restore();
}

/** The door: an arch standing on its floor, open once the crew is through. */
export function drawDoor(g: G, t: ThemeTokens, exit: Rect, tile: number, open: boolean): void {
  const size = tile * 1.5;
  drawMarker(g, t, 'exit', exit.x + exit.w / 2, exit.y + exit.h - size / 2, size, { on: open });
}

/** How high the water may climb: a dashed line at the door's sill. */
export function drawSill(g: G, t: ThemeTokens, y: number, width: number, tile: number): void {
  g.save();
  g.strokeStyle = t.warn;
  g.globalAlpha = 0.75;
  g.lineWidth = Math.max(2, t['outline-width'] * 1.5);
  g.setLineDash([tile * 0.25, tile * 0.2]);
  g.beginPath();
  g.moveTo(0, y);
  g.lineTo(width, y);
  g.stroke();
  g.restore();
}

/** A sleeping player the water reached: they float in a bubble. World coordinates. */
export function drawBubble(g: G, t: ThemeTokens, x: number, y: number, r: number, now: number): void {
  const wob = 1 + 0.04 * Math.sin(now / 300);
  g.save();
  g.globalAlpha = 0.25;
  g.fillStyle = t['world-ground'];
  g.beginPath();
  g.ellipse(x, y, r * wob, r / wob, 0, 0, TAU);
  g.fill();
  g.globalAlpha = 0.9;
  g.strokeStyle = t['world-line'];
  g.lineWidth = Math.max(2, t['outline-width'] * 1.5);
  g.stroke();
  g.beginPath();
  g.arc(x - r * 0.35, y - r * 0.35, r * 0.18, Math.PI, Math.PI * 1.5);
  g.stroke();
  g.restore();
}

// ---------------------------------------------------------------------------
// Stage furniture (stage coordinates)
// ---------------------------------------------------------------------------

function pill(g: G, t: ThemeTokens, x: number, y: number, w: number, h: number): void {
  g.beginPath();
  g.roundRect(x, y, w, h, Math.min(h / 2, t['radius-pill']));
  g.fillStyle = t.surface;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
}

/** A kind's shape, small, in a colour: the glyph on the held chip and the race board. */
export function drawKindGlyph(g: G, t: ThemeTokens, kind: KindId, cx: number, cy: number, size: number, color: PlayerColor, alpha = 1): void {
  const cells = KINDS[kind].cells;
  const xs = cells.map(([x]) => x);
  const ys = cells.map(([, y]) => y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const span = Math.max(Math.max(...xs) - minX + 1, Math.max(...ys) - minY + 1);
  const s = size / span;
  const w = (Math.max(...xs) - minX + 1) * s;
  const h = (Math.max(...ys) - minY + 1) * s;
  g.save();
  g.globalAlpha = alpha;
  g.fillStyle = color.base;
  g.strokeStyle = color.dark;
  g.lineWidth = Math.max(1.5, s * 0.12);
  for (const [x, y] of cells) {
    const px = cx - w / 2 + (x - minX) * s;
    const py = cy - h / 2 + (y - minY) * s;
    g.fillRect(px, py, s, s);
    g.strokeRect(px + g.lineWidth / 2, py + g.lineWidth / 2, s - g.lineWidth, s - g.lineWidth);
  }
  g.restore();
}

/** Height of the held chip, by the view's zoom; never under 40 px, so its count (0.7 of it) is at least 28 px. */
export function chipHeight(zoom: number): number {
  return Math.max(40, Math.min(46, 44 * zoom));
}

/** Width of a held chip `h` tall. */
export function chipWidth(h: number): number {
  return h * 1.75;
}

/** One player's label: their name tag and what they carry, side by side, over their head. */
export interface LabelBox {
  /** Over this x (the body's centre), and above this y (the top of the head). Stage pixels. */
  x: number;
  head: number;
  w: number;
  h: number;
}

/** Room between a label and the head under it, and between stacked labels. */
const LABEL_GAP = 4;

/**
 * Where each label goes (its centre x and top y): over its head, inside
 * `view`. Labels that would overlap are stacked, the first nearest the heads;
 * a stack with no room above its heads stands beside them instead, on the side
 * towards the middle of the view.
 */
export function layoutLabels(labels: readonly LabelBox[], view: Rect, avatarPx: number): { x: number; y: number }[] {
  const out = labels.map(() => ({ x: 0, y: 0 }));
  const place = (group: number[]): Rect => {
    const h = group.reduce((n, i) => n + labels[i]!.h, 0) + LABEL_GAP * (group.length - 1);
    const w = Math.max(...group.map((i) => labels[i]!.w));
    const xs = group.map((i) => labels[i]!.x);
    const heads = group.map((i) => labels[i]!.head);
    let cx = xs.reduce((a, b) => a + b, 0) / xs.length;
    let top = Math.min(...heads) - LABEL_GAP - h;
    if (top < view.y + LABEL_GAP) {
      // No room above: beside the group, level with its heads.
      const left = Math.min(...xs) - avatarPx / 2;
      const right = Math.max(...xs) + avatarPx / 2;
      cx = cx > view.x + view.w / 2 ? left - LABEL_GAP * 2 - w / 2 : right + LABEL_GAP * 2 + w / 2;
      top = Math.min(...heads) + avatarPx / 2 - h / 2;
    }
    cx = Math.min(Math.max(cx, view.x + w / 2 + LABEL_GAP), view.x + view.w - w / 2 - LABEL_GAP);
    top = Math.min(Math.max(top, view.y + LABEL_GAP), view.y + view.h - h - LABEL_GAP);
    let y = top + h;
    for (const i of group) {
      y -= labels[i]!.h;
      out[i] = { x: cx, y };
      y -= LABEL_GAP;
    }
    return { x: cx - w / 2, y: top, w, h };
  };
  const meets = (a: Rect, b: Rect): boolean => a.x < b.x + b.w + LABEL_GAP && b.x < a.x + a.w + LABEL_GAP && a.y < b.y + b.h + LABEL_GAP && b.y < a.y + a.h + LABEL_GAP;
  let groups = labels.map((_, i) => [i]);
  for (let pass = 0; pass < labels.length; pass += 1) {
    const boxes = groups.map(place);
    let merged = false;
    for (let a = 0; a < groups.length && !merged; a += 1) {
      for (let b = a + 1; b < groups.length && !merged; b += 1) {
        if (!meets(boxes[a]!, boxes[b]!)) continue;
        groups = [...groups.filter((_, i) => i !== a && i !== b), [...groups[a]!, ...groups[b]!].sort((x, y) => x - y)];
        merged = true;
      }
    }
    if (!merged) break;
  }
  groups.forEach(place);
  return out;
}

/** What a player carries: their kind's shape and how many are left, beside the avatar. */
export function drawHeld(g: G, t: ThemeTokens, kind: KindId, left: number, color: PlayerColor, cx: number, cy: number, h: number): void {
  const w = chipWidth(h);
  g.save();
  g.globalAlpha = left > 0 ? 1 : 0.55;
  pill(g, t, cx - w / 2, cy - h / 2, w, h);
  drawKindGlyph(g, t, kind, cx - w * 0.2, cy, h * 0.6, color);
  g.fillStyle = t.ink;
  g.font = font(t, h * 0.7);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(left), cx + w * 0.24, cy + h * 0.04);
  g.restore();
}

/** Six dots: levels cleared filled, the current one ringed. */
function levelDots(g: G, t: ThemeTokens, x: number, cy: number, r: number, cleared: number, total: number, current: number): number {
  const gap = r * 2.7;
  for (let i = 0; i < total; i += 1) {
    const cx = x + r + i * gap;
    g.beginPath();
    g.arc(cx, cy, i === current ? r * 1.15 : r, 0, TAU);
    if (i < cleared) {
      g.fillStyle = t.good;
      g.fill();
    } else {
      g.fillStyle = t['surface-2'];
      g.fill();
    }
    g.lineWidth = i === current ? t['outline-width'] * 1.5 : t['outline-width'];
    g.strokeStyle = i === current ? t.ink : t.outline;
    g.stroke();
  }
  return r * 2 + (total - 1) * gap;
}

/**
 * A copy's corner badge: the crew (when there are several), the levels as
 * dots, and live reset votes. Bottom left of the view.
 */
/** The corner badge's text ("Crew 2", "Reset 1/3"): TV text, so 28 px or more. */
export const BADGE_PX = 30;

export function drawBadge(
  g: G,
  t: ThemeTokens,
  view: Rect,
  label: string | null,
  cleared: number,
  total: number,
  current: number,
  votes: { have: number; need: number } | null,
): void {
  const h = 48;
  const r = 8;
  const pad = 18;
  g.save();
  g.font = font(t, BADGE_PX);
  const labelW = label ? g.measureText(label).width + 14 : 0;
  const dotsW = r * 2 + (total - 1) * r * 2.7;
  const votesText = votes ? `Reset ${votes.have}/${votes.need}` : '';
  const votesW = votes ? g.measureText(votesText).width + 18 : 0;
  const w = pad * 2 + labelW + dotsW + votesW;
  // Bottom left, over the bedrock every level has: never over the build.
  const x = view.x + 12;
  const y = view.y + view.h - h - 10;
  pill(g, t, x, y, w, h);
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  if (label) {
    g.fillStyle = t.ink;
    g.fillText(label, x + pad, y + h / 2 + 1);
  }
  levelDots(g, t, x + pad + labelW, y + h / 2, r, cleared, total, current);
  if (votes) {
    g.fillStyle = t.warn;
    g.fillText(votesText, x + pad + labelW + dotsW + 18, y + h / 2 + 1);
  }
  g.restore();
}

/** The big word over a copy between tries. */
export function drawWord(g: G, t: ThemeTokens, view: Rect, text: string, tone: 'good' | 'bad' | 'warn', k: number): void {
  const size = Math.min(140, view.h * 0.22) * (0.85 + 0.15 * Math.min(1, k));
  g.save();
  g.globalAlpha = Math.min(1, k * 2);
  g.font = font(t, size);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(6, size * 0.12);
  g.strokeStyle = t.outline;
  const x = view.x + view.w / 2;
  const y = view.y + view.h * 0.42;
  g.strokeText(text, x, y);
  g.fillStyle = t[tone];
  g.fillText(text, x, y);
  g.restore();
}

export interface BoardRow {
  label: string;
  cleared: number;
  current: number;
  /** Draws one member's avatar, centred, `size` across. */
  members: ((g: G, x: number, y: number, size: number) => void)[];
}

/** With three crews, the fourth cell: each crew's progress, best first. */
export function drawBoard(g: G, t: ThemeTokens, area: Rect, rows: readonly BoardRow[], total: number): void {
  const rowH = Math.min(96, (area.h - 24) / Math.max(1, rows.length));
  const top = area.y + (area.h - rowH * rows.length) / 2;
  g.save();
  g.beginPath();
  g.roundRect(area.x + 12, top - 12, area.w - 24, rowH * rows.length + 24, t['radius-l']);
  g.fillStyle = t.surface;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
  rows.forEach((row, i) => {
    const cy = top + rowH * (i + 0.5);
    let x = area.x + 36;
    g.font = font(t, 30);
    g.fillStyle = t.ink;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(row.label, x, cy + 1);
    x += 120;
    x += levelDots(g, t, x, cy, 9, row.cleared, total, row.current) + 28;
    const size = Math.min(56, rowH * 0.7);
    for (const draw of row.members) {
      draw(g, x + size / 2, cy, size);
      x += size * 0.9;
    }
  });
  g.restore();
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  // Five rows of tiles fill the height; the strip is as many columns wide as fit.
  const tile = Math.min(height / 5, width / 16);
  const cols = Math.floor(width / tile);
  const rows = height / tile;
  const line = Math.max(2, t['outline-width'] * 2 * (tile / 64));
  g.save();
  g.fillStyle = t['world-ground'];
  g.fillRect(0, 0, width, height);
  // The start bank on the left, the door's pillar on the right.
  const ground = (c0: number, c1: number, top: number): void => {
    g.fillStyle = t['world-wall'];
    g.fillRect(c0 * tile, top * tile, (c1 - c0) * tile, height - top * tile + 2);
    g.strokeStyle = t['world-wall-edge'];
    g.lineWidth = line;
    g.strokeRect(c0 * tile, top * tile, (c1 - c0) * tile, height - top * tile + line);
  };
  ground(-1, 4, rows - 2);
  ground(cols - 3, cols + 1, rows - 4);
  const sill = (rows - 4) * tile;
  drawMarker(g, t, 'exit', (cols - 1.5) * tile, sill - tile * 0.75, tile * 1.5, { on: true });
  // A bridge of planks, then bricks and steps up to the door: everyone's colour in it.
  const cells = (kind: KindId, col: number, row: number): GridCell[] => KINDS[kind].cells.map(([dx, dy]) => ({ col: col + dx, row: row + dy }));
  const r = Math.round(rows) - 2;
  const at: [KindId, number, number, PlayerColor][] = [
    ['plank', 4, r - 1, playerColor('sky')],
    ['plank', 7, r - 1, playerColor('cherry')],
    ['steps', cols - 8, r - 1, playerColor('honey')],
    ['brick', cols - 6, r - 1, playerColor('grape')],
    ['brick', cols - 6, r - 2, playerColor('grape')],
    ['post', cols - 5, r - 1, playerColor('sky')],
    ['brick', cols - 4, r - 1, playerColor('cherry')],
    ['brick', cols - 4, r - 2, playerColor('cherry')],
    ['brick', cols - 4, r - 3, playerColor('honey')],
  ];
  const dy = (rows - Math.round(rows)) * tile;
  g.save();
  g.translate(0, dy);
  for (const [kind, col, row, c] of at) drawBlock(g, t, { kind, cells: cells(kind, col, row) }, c, tile);
  drawGhost(g, t, cells('plank', 10, r - 1), playerColor('cherry'), tile, 0);
  g.restore();
  // The water, rising under it all.
  const water = height - tile * 0.8;
  g.globalAlpha = 0.45;
  g.fillStyle = t['world-void'];
  g.fillRect(0, water, width, height - water);
  g.globalAlpha = 1;
  g.strokeStyle = t['world-item'];
  g.lineWidth = line;
  g.beginPath();
  for (let x = 0; x <= width; x += 6) g.lineTo(x, water + (tile / 14) * Math.sin(x / (tile * 0.4)));
  g.stroke();
  const size = tile * 1.35;
  const standOn = (row: number): number => dy + row * tile - size / 2 + size * 0.04;
  drawAvatar(g, { color: 'cherry', body: 'bean', face: 'cheeky', extra: 'cap' }, 9.5 * tile, standOn(r - 1), size, { expression: 'happy', flip: false });
  drawAvatar(g, { color: 'sky', body: 'round', face: 'wide', extra: 'none' }, 2 * tile, standOn(r), size, { expression: 'idle' });
  drawAvatar(g, { color: 'honey', body: 'drop', face: 'beam', extra: 'none' }, (cols - 7.5) * tile, standOn(r - 2), size, { expression: 'happy' });
  g.restore();
}
