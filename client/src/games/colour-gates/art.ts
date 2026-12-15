// Colour Gates' drawing: the four marks, gate tiles, plates, lift bands, the
// exit with a slot per member, the badge each avatar wears, reset votes, edge
// pointers and the library card. Every colour that is not a player's comes
// from the theme; player colours come from their ramps.

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Mark } from './crews.ts';

type G = CanvasRenderingContext2D;

/** What a slot is drawn in: its player's ramp, or theme colours once its player has gone. */
export interface Paint {
  base: string;
  dark: string;
  light: string;
  on: string;
}

export function paintOf(color: PlayerColor | undefined, t: ThemeTokens): Paint {
  if (color) return { base: color.base, dark: color.dark, light: color.light, on: color.on };
  return { base: t['world-item'], dark: t['world-wall-edge'], light: t['world-ground'], on: t.ink };
}

// ---------------------------------------------------------------------------
// Marks: four shapes that differ in outline, not only in colour
// ---------------------------------------------------------------------------

/** Traces a mark centred on (x, y), `r` from the centre to its furthest point. Fill or stroke after. */
export function traceMark(g: G, mark: Mark, x: number, y: number, r: number): void {
  g.beginPath();
  if (mark === 'star') {
    for (let i = 0; i < 10; i += 1) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const k = i % 2 === 0 ? r : r * 0.46;
      if (i === 0) g.moveTo(x + Math.cos(a) * k, y + Math.sin(a) * k);
      else g.lineTo(x + Math.cos(a) * k, y + Math.sin(a) * k);
    }
    g.closePath();
  } else if (mark === 'heart') {
    g.moveTo(x, y + r * 0.9);
    g.bezierCurveTo(x - r * 1.25, y + r * 0.05, x - r * 0.9, y - r * 1.05, x, y - r * 0.42);
    g.bezierCurveTo(x + r * 0.9, y - r * 1.05, x + r * 1.25, y + r * 0.05, x, y + r * 0.9);
    g.closePath();
  } else if (mark === 'moon') {
    // A crescent: the big circle less a smaller one up and to the right.
    const r2 = r * 0.82;
    const cx = x + r * 0.42;
    const cy = y - r * 0.3;
    const d = Math.hypot(cx - x, cy - y);
    const a = (r * r - r2 * r2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, r * r - a * a));
    const ux = (cx - x) / d;
    const uy = (cy - y) / d;
    const px = x + ux * a;
    const py = y + uy * a;
    const p1 = { x: px - uy * h, y: py + ux * h };
    const p2 = { x: px + uy * h, y: py - ux * h };
    const a1 = Math.atan2(p1.y - y, p1.x - x);
    const a2 = Math.atan2(p2.y - y, p2.x - x);
    const b1 = Math.atan2(p1.y - cy, p1.x - cx);
    const b2 = Math.atan2(p2.y - cy, p2.x - cx);
    g.arc(x, y, r, a1, a2, false);
    g.arc(cx, cy, r2, b2, b1, true);
    g.closePath();
  } else {
    const pts: [number, number][] = [
      [0.18, -1],
      [-0.6, 0.12],
      [-0.06, 0.12],
      [-0.24, 1],
      [0.6, -0.16],
      [0.06, -0.16],
    ];
    pts.forEach(([px, py], i) => (i === 0 ? g.moveTo(x + px * r, y + py * r) : g.lineTo(x + px * r, y + py * r)));
    g.closePath();
  }
}

/** A filled mark with an outline. */
export function drawMark(g: G, mark: Mark, x: number, y: number, r: number, fill: string, edge: string, width: number): void {
  traceMark(g, mark, x, y, r);
  g.lineJoin = 'round';
  g.lineWidth = width;
  g.strokeStyle = edge;
  g.stroke();
  g.fillStyle = fill;
  g.fill();
}

// ---------------------------------------------------------------------------
// The level's furniture, in world coordinates
// ---------------------------------------------------------------------------

function roundRect(g: G, x: number, y: number, w: number, h: number, r: number): void {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + k, y);
  g.arcTo(x + w, y, x + w, y + h, k);
  g.arcTo(x + w, y + h, x, y + h, k);
  g.arcTo(x, y + h, x, y, k);
  g.arcTo(x, y, x + w, y, k);
  g.closePath();
}

/**
 * One gate tile. Shut: a solid block in the owner's colour with bars and the
 * owner's mark. Open (0..1): the block slides up into its top and leaves a
 * dashed outline with a faint mark, so an open gate still says whose it is.
 */
export function drawGateTile(g: G, t: ThemeTokens, cell: Rect, paint: Paint, mark: Mark, openness: number): void {
  const pad = cell.w * 0.06;
  const x = cell.x + pad;
  const y = cell.y + pad;
  const w = cell.w - pad * 2;
  const h = cell.h - pad * 2;
  const lw = Math.max(2, t['outline-width']);
  const shut = 1 - openness;

  // The outline is always there.
  g.save();
  g.setLineDash([w * 0.16, w * 0.12]);
  roundRect(g, x, y, w, h, w * 0.14);
  g.lineWidth = lw;
  g.strokeStyle = paint.base;
  g.globalAlpha = 0.85;
  g.stroke();
  g.restore();

  if (shut > 0.01) {
    const sh = h * shut;
    roundRect(g, x, y, w, sh, w * 0.14);
    g.fillStyle = paint.base;
    g.fill();
    g.lineWidth = lw;
    g.strokeStyle = paint.dark;
    g.stroke();
    // Bars.
    g.save();
    g.beginPath();
    g.rect(x, y, w, sh);
    g.clip();
    g.strokeStyle = paint.dark;
    g.lineWidth = lw * 0.9;
    g.globalAlpha = 0.55;
    for (const k of [0.2, 0.8]) {
      g.beginPath();
      g.moveTo(x + w * k, y + 4);
      g.lineTo(x + w * k, y + sh - 4);
      g.stroke();
    }
    g.restore();
  }
  g.save();
  g.globalAlpha = 0.35 + 0.65 * shut;
  drawMark(g, mark, cell.x + cell.w / 2, cell.y + cell.h / 2, cell.w * 0.26, shut > 0.5 ? paint.on : paint.base, paint.dark, lw * 0.8);
  g.restore();
}

/** A plate's mark, floating over it: bright and bobbing while pressed. */
export function drawPlateMark(g: G, t: ThemeTokens, x: number, y: number, tile: number, paint: Paint, mark: Mark, on: boolean, now: number): void {
  const bob = on ? Math.sin(now / 120) * tile * 0.04 : 0;
  const lw = Math.max(2, t['outline-width']);
  g.save();
  g.globalAlpha = on ? 1 : 0.9;
  drawMark(g, mark, x, y - tile * 0.42 + bob, tile * 0.27, paint.base, paint.dark, lw);
  g.restore();
}

/** The band on a lift: its slot's colour along the top and the slot's mark on its face. */
export function drawLiftBand(g: G, t: ThemeTokens, r: Rect, paint: Paint, mark: Mark, moving: boolean): void {
  const lw = Math.max(2, t['outline-width']);
  const band = Math.min(14, r.h * 0.3);
  roundRect(g, r.x + 2, r.y + 2, r.w - 4, band, band / 2);
  g.fillStyle = paint.base;
  g.fill();
  g.lineWidth = lw * 0.8;
  g.strokeStyle = paint.dark;
  g.stroke();
  g.save();
  g.globalAlpha = moving ? 1 : 0.85;
  drawMark(g, mark, r.x + r.w / 2, r.y + r.h * 0.62, Math.min(r.h, r.w) * 0.24, paint.base, paint.dark, lw * 0.8);
  g.restore();
}

/** The exit's slots: one ring per member above the exit, filled in their colour while they stand in it. */
export function drawExitSlots(
  g: G,
  t: ThemeTokens,
  exit: Rect,
  slots: { paint: Paint; mark: Mark; home: boolean; counted: boolean }[],
  tile: number,
): void {
  const r = tile * 0.2;
  const gap = r * 2.5;
  const cx = exit.x + exit.w / 2;
  const y = exit.y - r * 1.6;
  const lw = Math.max(2, t['outline-width']);
  slots.forEach((s, i) => {
    const x = cx + (i - (slots.length - 1) / 2) * gap;
    g.beginPath();
    g.arc(x, y, r * 1.18, 0, TAU);
    g.fillStyle = s.home ? s.paint.base : t['world-shadow'];
    g.globalAlpha = s.counted ? 1 : 0.45;
    g.fill();
    g.lineWidth = lw;
    g.strokeStyle = s.home ? s.paint.dark : t['world-line'];
    g.stroke();
    drawMark(g, s.mark, x, y, r * 0.78, s.home ? s.paint.on : s.paint.base, s.paint.dark, lw * 0.6);
    g.globalAlpha = 1;
  });
}

/** The badge each avatar wears: their mark on a disc of their colour. */
export function drawBadge(g: G, t: ThemeTokens, x: number, y: number, r: number, paint: Paint, mark: Mark): void {
  const lw = Math.max(2, t['outline-width']);
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = paint.base;
  g.fill();
  g.lineWidth = lw;
  g.strokeStyle = t.outline;
  g.stroke();
  drawMark(g, mark, x, y, r * 0.66, paint.on, paint.dark, lw * 0.5);
}

/** A reset vote over a head: a looping arrow. */
export function drawVote(g: G, t: ThemeTokens, x: number, y: number, r: number): void {
  const lw = Math.max(3, t['outline-width'] * 1.4);
  g.beginPath();
  g.arc(x, y, r * 1.35, 0, TAU);
  g.fillStyle = t.surface;
  g.fill();
  g.lineWidth = lw * 0.6;
  g.strokeStyle = t.outline;
  g.stroke();
  g.beginPath();
  g.arc(x, y, r * 0.75, -Math.PI * 0.15, Math.PI * 1.45);
  g.lineWidth = lw;
  g.lineCap = 'round';
  g.strokeStyle = t.warn;
  g.stroke();
  const ax = x + Math.cos(-Math.PI * 0.15) * r * 0.75;
  const ay = y + Math.sin(-Math.PI * 0.15) * r * 0.75;
  g.beginPath();
  g.moveTo(ax - r * 0.42, ay - r * 0.2);
  g.lineTo(ax + r * 0.08, ay + r * 0.18);
  g.lineTo(ax + r * 0.28, ay - r * 0.42);
  g.stroke();
  g.lineCap = 'butt';
}

/** A pointer at the edge of a view for a member who is outside it: a tab that points their way. */
export function drawPointer(g: G, t: ThemeTokens, x: number, y: number, angle: number, r: number): void {
  const lw = Math.max(2, t['outline-width']);
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.beginPath();
  g.moveTo(r * 1.55, 0);
  g.lineTo(r * 0.7, -r * 0.62);
  g.lineTo(r * 0.7, r * 0.62);
  g.closePath();
  g.fillStyle = t.outline;
  g.fill();
  g.restore();
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = t.surface;
  g.fill();
  g.lineWidth = lw;
  g.strokeStyle = t.outline;
  g.stroke();
}

// ---------------------------------------------------------------------------
// HUD pieces, in stage coordinates
// ---------------------------------------------------------------------------

/** Level pips: filled for cleared, a ring for the one being played. */
export function drawLevelPips(g: G, t: ThemeTokens, x: number, y: number, r: number, cleared: number, total: number, playing: number | null): void {
  const gap = r * 2.7;
  const lw = Math.max(2, t['outline-width']);
  for (let i = 0; i < total; i += 1) {
    const cx = x + i * gap;
    g.beginPath();
    g.arc(cx, y, r, 0, TAU);
    g.fillStyle = i < cleared ? t.good : t['surface-2'];
    g.fill();
    g.lineWidth = i === playing ? lw * 2 : lw;
    g.strokeStyle = i === playing ? t.ink : t.outline;
    g.stroke();
  }
}

export function levelPipsWidth(r: number, total: number): number {
  return (total - 1) * r * 2.7 + r * 2;
}

/** A rounded card, for the copy panels and the race board. */
export function drawCard(g: G, t: ThemeTokens, r: Rect): void {
  roundRect(g, r.x, r.y, r.w, r.h, t['radius-l']);
  g.fillStyle = t.surface;
  g.globalAlpha = 0.92;
  g.fill();
  g.globalAlpha = 1;
  g.lineWidth = Math.max(2, t['outline-width']);
  g.strokeStyle = t['surface-edge'];
  g.stroke();
}

/** Relative luminance of a #rgb / #rrggbb / rgb() colour, or null. */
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
  const [r, gr, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * gr + 0.0722 * b;
}

/** Whichever of `first` and `second` stands out more against `against`; `first` when it cannot tell. */
export function readableOn(against: string, first: string, second: string): string {
  const [f, a, b] = [against, first, second].map(luminance);
  if (f === null || a === null || b === null) return first;
  const contrast = (x: number): number => (Math.max(x, f) + 0.05) / (Math.min(x, f) + 0.05);
  return contrast(b) > contrast(a) ? second : first;
}

/** Big outlined words over a copy ("Level 2", "Clear"): pale letters, dark edge, in every theme. */
export function drawBigText(g: G, t: ThemeTokens, text: string, x: number, y: number, size: number, alpha: number, scale = 1): void {
  if (alpha <= 0) return;
  g.save();
  g.globalAlpha = alpha;
  g.translate(x, y);
  g.scale(scale, scale);
  g.font = `${t['weight-display']} ${size}px ${t['font-display']}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(6, size * 0.14);
  g.strokeStyle = t.outline;
  g.strokeText(text, 0, 0);
  g.fillStyle = readableOn(t.outline, t.surface, t.ink);
  g.fillText(text, 0, 0);
  g.restore();
}

/** Small text, for "3/5" in a corner. */
export function drawLabel(g: G, t: ThemeTokens, text: string, x: number, y: number, size: number, align: 'left' | 'center' | 'right' = 'left'): void {
  g.font = `${t['weight-display']} ${size}px ${t['font-display']}`;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.fillStyle = t.ink;
  g.fillText(text, x, y);
}

/** A corner tag over a view, such as "3/5": a pill on the theme's surface. */
export function drawCornerTag(g: G, t: ThemeTokens, text: string, x: number, y: number, size: number): void {
  g.font = `${t['weight-display']} ${size}px ${t['font-display']}`;
  const w = g.measureText(text).width + size * 1.1;
  const h = size * 1.5;
  roundRect(g, x, y, w, h, h / 2);
  g.fillStyle = t.surface;
  g.globalAlpha = 0.92;
  g.fill();
  g.globalAlpha = 1;
  g.lineWidth = Math.max(2, t['outline-width']);
  g.strokeStyle = t.outline;
  g.stroke();
  drawLabel(g, t, text, x + w / 2, y + h / 2 + 1, size, 'center');
}

/** Bits of confetti in the crew's colours when a level clears, `age` ms after it did. */
export function drawBurst(g: G, x: number, y: number, age: number, paints: Paint[], seed: number): void {
  if (age < 0 || age > 1400 || paints.length === 0) return;
  const k = age / 1400;
  for (let i = 0; i < 36; i += 1) {
    const a = ((i * 137.5 + seed * 31) % 360) * (Math.PI / 180);
    const speed = 260 + ((i * 53 + seed) % 7) * 60;
    const px = x + Math.cos(a) * speed * k;
    const py = y + Math.sin(a) * speed * k + 420 * k * k;
    g.globalAlpha = 1 - k;
    g.fillStyle = paints[i % paints.length]!.base;
    g.fillRect(px - 6, py - 6, 12, 12);
  }
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

export function drawCardArt(g: G, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
  // Drawn for a 776 x 184 card; the library crops the sides, so keep to the middle.
  const k = height / 184;
  g.save();
  g.scale(k, k);
  const W = width / k;
  const mid = W / 2;
  const tile = 46;
  const floor = 166;
  g.fillStyle = t['world-wall'];
  g.fillRect(0, floor, W, 184 - floor);
  g.fillStyle = t['world-wall-edge'];
  g.fillRect(0, floor, W, 6);
  const red = paintOf(playerColor('cherry'), t);
  const blue = paintOf(playerColor('sky'), t);
  for (let row = 0; row < 3; row += 1) {
    drawGateTile(g, t, { x: mid - 80 - tile / 2, y: floor - (row + 1) * tile, w: tile, h: tile }, red, 'star', 0);
    drawGateTile(g, t, { x: mid + 40 - tile / 2, y: floor - (row + 1) * tile, w: tile, h: tile }, blue, 'heart', 1);
  }
  g.fillStyle = blue.base;
  g.fillRect(mid + 175 - 32, floor - 10, 64, 10);
  drawAvatar(g, { color: 'cherry', body: 'bean', face: 'cheeky', extra: 'cap' }, mid - 200, floor - 54, 108, { expression: 'happy' });
  drawAvatar(g, { color: 'sky', body: 'round', face: 'wide', extra: 'none' }, mid + 175, floor - 64, 108, { expression: 'happy' });
  drawBadge(g, t, mid - 200 + 44, floor - 104, 17, red, 'star');
  drawBadge(g, t, mid + 175 + 44, floor - 114, 17, blue, 'heart');
  g.restore();
}
