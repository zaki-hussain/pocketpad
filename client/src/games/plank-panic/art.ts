// Plank Panic's drawing: the drop, the planks (flashing and crumbling), the
// little extras round each walker, and the library card. Every colour that is
// not a player's comes from the theme; outlines take the theme's glow and wobble.

import type { PlayerColor } from '../../../../shared/palette.ts';
import { playerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU, clamp } from '../../sdk/helpers.ts';
import { CENTRE, HALF } from './maps.ts';
import type { Section } from './maps.ts';
import type { Effect, Plank } from './world.ts';

type G = CanvasRenderingContext2D;

/** How thick a plank looks: its front face, seen a little from the front. */
export const DEPTH = 16;
/** The gap between boards. */
const BOARD = 26;
/** How long crumbled planks take to fall away. */
export const DEBRIS_MS = 900;
/** The pit's edge, round the whole map. */
export const PIT = { x: CENTRE.x - HALF.x - 44, y: CENTRE.y - HALF.y - 36, w: HALF.x * 2 + 88, h: HALF.y * 2 + 72 };

/** A small repeatable hash, for scattering specks and wobble without a random source. */
function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * A straight line, or a slightly hand-drawn one when the theme has wobble.
 * Adds to the current path.
 */
function line(g: G, t: ThemeTokens, x1: number, y1: number, x2: number, y2: number, seed: number): void {
  const wobble = t.wobble;
  g.moveTo(x1, y1);
  if (wobble <= 0) {
    g.lineTo(x2, y2);
    return;
  }
  const len = Math.hypot(x2 - x1, y2 - y1);
  const steps = Math.max(2, Math.round(len / 40));
  const nx = -(y2 - y1) / (len || 1);
  const ny = (x2 - x1) / (len || 1);
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    const off = i === steps ? 0 : (hash(seed + i * 7.3) - 0.5) * 5 * wobble;
    g.lineTo(x1 + (x2 - x1) * k + nx * off, y1 + (y2 - y1) * k + ny * off);
  }
}

/** A rectangle's outline as four lines, wobbly when the theme says so. */
function rectPath(g: G, t: ThemeTokens, x: number, y: number, w: number, h: number, seed: number): void {
  if (t.wobble <= 0) {
    g.roundRect(x, y, w, h, Math.min(t['radius-s'], w / 4, h / 4));
    return;
  }
  line(g, t, x, y, x + w, y, seed);
  line(g, t, x + w, y, x + w, y + h, seed + 1);
  line(g, t, x + w, y + h, x, y + h, seed + 2);
  line(g, t, x, y + h, x, y, seed + 3);
}

/** Turns on the theme's glow for the strokes that follow. */
function glow(g: G, t: ThemeTokens, color: string): void {
  if (t.glow <= 0) return;
  g.shadowColor = color;
  g.shadowBlur = t.glow;
}

function noGlow(g: G): void {
  g.shadowBlur = 0;
}

// ---------------------------------------------------------------------------
// The drop
// ---------------------------------------------------------------------------

/** The backdrop and the pit everything stands over, with specks drifting far below. */
export function drawPit(g: G, t: ThemeTokens, width: number, height: number, now: number): void {
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
  g.beginPath();
  g.roundRect(PIT.x, PIT.y, PIT.w, PIT.h, t['radius-l']);
  g.fillStyle = t['world-void'];
  g.fill();
  g.save();
  g.clip();
  // Specks far below, drifting slowly: the drop is deep.
  g.fillStyle = t['world-line'];
  for (let i = 0; i < 90; i++) {
    const depth = 0.3 + hash(i) * 0.7;
    const x = PIT.x + ((hash(i + 0.5) * PIT.w + (now / 1000) * 6 * depth) % PIT.w);
    const y = PIT.y + ((hash(i + 0.25) * PIT.h + (now / 1000) * 14 * depth) % PIT.h);
    g.globalAlpha = 0.06 + 0.12 * depth;
    g.beginPath();
    g.arc(x, y, 1.5 + depth * 2.5, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
  g.restore();
  // The rim: an edge all round, and a dark band inside it.
  g.beginPath();
  g.roundRect(PIT.x + 9, PIT.y + 9, PIT.w - 18, PIT.h - 18, Math.max(0, t['radius-l'] - 9));
  g.lineWidth = 18;
  g.strokeStyle = t['world-shadow'];
  g.stroke();
  g.beginPath();
  g.roundRect(PIT.x, PIT.y, PIT.w, PIT.h, t['radius-l']);
  g.lineWidth = t['outline-width'] * 2;
  g.strokeStyle = t['world-wall-edge'];
  glow(g, t, t['world-line']);
  g.stroke();
  noGlow(g);
}

// ---------------------------------------------------------------------------
// Planks
// ---------------------------------------------------------------------------

/** A plank flashing before it crumbles shakes a little. */
function shakeOf(p: Plank, now: number): { dx: number; dy: number } {
  if (p.state !== 'warning') return { dx: 0, dy: 0 };
  const k = clamp((now - p.warnAt) / 2500, 0, 1);
  const amp = 1 + k * 2.5;
  return { dx: Math.sin(now / 37 + p.id) * amp, dy: Math.cos(now / 43 + p.id * 2) * amp * 0.6 };
}

/**
 * Every plank still there. Drawn in layers so joined planks read as one
 * walkway: one outline round them all, front faces, then the tops in order.
 */
export function drawPlanks(g: G, t: ThemeTokens, planks: readonly Plank[], now: number): void {
  const live = planks.filter((p) => p.state !== 'gone');
  const edge = t['outline-width'] * 2;

  // A soft shadow cast down on the drop.
  g.fillStyle = t['world-shadow'];
  for (const p of live) {
    const s = shakeOf(p, now);
    g.beginPath();
    g.roundRect(p.x + 10 + s.dx, p.y + DEPTH + 14 + s.dy, p.w, p.h, t['radius-s']);
    g.fill();
  }

  // The outline round the walkway and its front face.
  g.fillStyle = t['world-wall-edge'];
  glow(g, t, t['world-line']);
  for (const p of live) {
    const s = shakeOf(p, now);
    g.beginPath();
    rectPath(g, t, p.x - edge + s.dx, p.y - edge + s.dy, p.w + edge * 2, p.h + DEPTH + edge * 2, p.id * 13);
    g.fill();
  }
  noGlow(g);

  // Front faces.
  g.fillStyle = t['world-wall'];
  for (const p of live) {
    const s = shakeOf(p, now);
    g.beginPath();
    g.roundRect(p.x + s.dx, p.y + DEPTH + s.dy, p.w, p.h, Math.min(t['radius-s'], p.w / 4, p.h / 4));
    g.fill();
  }

  // Tops, with their boards, in order: pads cover the ends of the beams that meet them.
  for (const p of live) drawTop(g, t, p, now);
}

function drawTop(g: G, t: ThemeTokens, p: Plank, now: number): void {
  const s = shakeOf(p, now);
  const x = p.x + s.dx;
  const y = p.y + s.dy;
  const r = Math.min(t['radius-s'], p.w / 4, p.h / 4);
  g.beginPath();
  g.roundRect(x, y, p.w, p.h, r);
  g.fillStyle = p.kind === 'beam' ? t['world-ground'] : t['world-ground-2'];
  g.fill();
  g.save();
  g.clip();
  // Boards: across a beam (like a bridge), along a pad.
  const across = p.kind === 'beam' ? p.w >= p.h : p.w < p.h;
  g.strokeStyle = t['world-line'];
  g.lineWidth = Math.max(2, t['outline-width']);
  g.beginPath();
  if (across) {
    // Lines run top to bottom, spaced along x.
    for (let bx = x + BOARD; bx < x + p.w - 4; bx += BOARD) line(g, t, bx, y, bx, y + p.h, p.id * 31 + bx);
  } else {
    for (let by = y + BOARD; by < y + p.h - 4; by += BOARD) line(g, t, x, by, x + p.w, by, p.id * 31 + by);
  }
  g.stroke();
  // Nails at the ends of the boards on a beam.
  if (p.kind === 'beam') {
    g.fillStyle = t['world-wall-edge'];
    g.globalAlpha = 0.35;
    const horizontal = p.w >= p.h;
    const len = horizontal ? p.w : p.h;
    for (let a = BOARD / 2; a < len - 4; a += BOARD) {
      for (const side of [9, (horizontal ? p.h : p.w) - 9]) {
        g.beginPath();
        g.arc(horizontal ? x + a : x + side, horizontal ? y + side : y + a, 3, 0, TAU);
        g.fill();
      }
    }
    g.globalAlpha = 1;
  }
  // The core never crumbles: a faint ring marks it.
  if (p.kind === 'core') {
    g.strokeStyle = t['world-line'];
    g.lineWidth = t['outline-width'] * 1.5;
    g.setLineDash([12, 10]);
    g.beginPath();
    g.roundRect(x + 10, y + 10, p.w - 20, p.h - 20, r);
    g.stroke();
    g.setLineDash([]);
  }
  // About to crumble: it flashes, and cracks spread across it.
  if (p.state === 'warning') {
    const k = clamp((now - p.warnAt) / 2500, 0, 1);
    g.fillStyle = t.warn;
    g.globalAlpha = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(now / (110 - 50 * k)));
    g.fillRect(x, y, p.w, p.h);
    g.globalAlpha = 1;
    drawCracks(g, t, x, y, p.w, p.h, p.id, 0.35 + 0.65 * k);
  }
  g.restore();
}

/** Zig-zag cracks from the middle of a plank, `grow` 0..1 of their full length. */
function drawCracks(g: G, t: ThemeTokens, x: number, y: number, w: number, h: number, seed: number, grow: number): void {
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = t['outline-width'] * 1.2;
  g.lineJoin = 'round';
  g.lineCap = 'round';
  const cx = x + w / 2;
  const cy = y + h / 2;
  const reach = Math.hypot(w, h) / 2;
  g.beginPath();
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + hash(seed + i) * 1.2;
    let px = cx;
    let py = cy;
    g.moveTo(px, py);
    const steps = 4;
    for (let s = 1; s <= steps * grow; s++) {
      const d = (reach * s) / steps;
      const jitter = (hash(seed * 3 + i * 5 + s) - 0.5) * 0.9;
      px = cx + Math.cos(a + jitter) * d;
      py = cy + Math.sin(a + jitter) * d;
      g.lineTo(px, py);
    }
  }
  g.stroke();
}

/** Planks that crumbled a moment ago: their boards break up and drop away. */
export function drawDebris(g: G, t: ThemeTokens, planks: readonly Plank[], now: number): void {
  for (const p of planks) {
    if (p.state !== 'gone') continue;
    const k = (now - p.goneAt) / DEBRIS_MS;
    if (k < 0 || k >= 1) continue;
    const horizontal = p.kind === 'beam' ? p.w >= p.h : p.w < p.h;
    const len = horizontal ? p.w : p.h;
    const pieces = Math.max(2, Math.round(len / BOARD / 1.5));
    for (let i = 0; i < pieces; i++) {
      const a = (i + 0.5) / pieces;
      const cx = horizontal ? p.x + a * p.w : p.x + p.w / 2;
      const cy = horizontal ? p.y + p.h / 2 : p.y + a * p.h;
      const pw = horizontal ? p.w / pieces : p.w;
      const ph = horizontal ? p.h : p.h / pieces;
      const delay = hash(p.id * 7 + i) * 0.35;
      const f = clamp((k - delay) / (1 - delay), 0, 1);
      const scale = 1 - f * 0.75;
      g.save();
      g.translate(cx + (hash(i + p.id) - 0.5) * 30 * f, cy + f * f * 40);
      g.rotate((hash(i * 3 + p.id) - 0.5) * 2.4 * f);
      g.scale(scale, scale);
      g.globalAlpha = 1 - f;
      g.beginPath();
      g.rect(-pw / 2 + 2, -ph / 2 + 2, pw - 4, ph - 4);
      g.fillStyle = p.kind === 'beam' ? t['world-ground'] : t['world-ground-2'];
      g.fill();
      g.lineWidth = t['outline-width'];
      g.strokeStyle = t['world-wall-edge'];
      g.stroke();
      g.restore();
    }
  }
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// Round the walkers
// ---------------------------------------------------------------------------

/** A soft oval on the planks under a walker's feet, at (x, y). */
export function drawFootShadow(g: G, t: ThemeTokens, x: number, y: number, size: number): void {
  g.beginPath();
  g.ellipse(x, y, size * 0.42, size * 0.16, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
}

/** A little arrow on the planks round a walker's feet at (x, y), showing which way it faces: where its push goes. */
export function drawPointer(g: G, t: ThemeTokens, x: number, y: number, angle: number, color: Pick<PlayerColor, 'base' | 'dark'>, alpha: number): void {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.globalAlpha = alpha;
  g.beginPath();
  g.moveTo(52, 0);
  g.lineTo(38, -11);
  g.lineTo(38, 11);
  g.closePath();
  g.fillStyle = color.base;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.lineJoin = 'round';
  g.strokeStyle = color.dark;
  g.stroke();
  g.restore();
}

/** Two mitts shoving forward from a body whose middle is (x, y), `k` 0..1 through the push (out, then back). */
export function drawMitts(g: G, t: ThemeTokens, x: number, y: number, angle: number, k: number, color: Pick<PlayerColor, 'base' | 'dark'>): void {
  const out = k < 0.3 ? k / 0.3 : 1 - (k - 0.3) / 0.7;
  const reach = 26 + 30 * out;
  g.lineWidth = t['outline-width'];
  g.strokeStyle = color.dark;
  g.fillStyle = color.base;
  for (const side of [-0.55, 0.55]) {
    const a = angle + side * (1 - out * 0.5);
    g.beginPath();
    g.arc(x + Math.cos(a) * reach, y + 4 + Math.sin(a) * reach, 11, 0, TAU);
    g.fill();
    g.stroke();
  }
}

/** A safe walker's bubble, round its body's middle (x, y). */
export function drawSafe(g: G, t: ThemeTokens, x: number, y: number, size: number, now: number): void {
  const r = size * 0.62 + Math.sin(now / 140) * 2;
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = t['world-item'];
  g.globalAlpha = 0.16;
  g.fill();
  g.globalAlpha = 0.85;
  g.lineWidth = t['outline-width'] * 1.4;
  g.strokeStyle = t['world-item'];
  g.setLineDash([10, 8]);
  g.lineDashOffset = -now / 40;
  glow(g, t, t['world-item']);
  g.stroke();
  noGlow(g);
  g.setLineDash([]);
  g.globalAlpha = 1;
}

/** Lives left, as a row of dots centred on (x, y). */
export function drawLives(g: G, t: ThemeTokens, x: number, y: number, lives: number, total: number, color: Pick<PlayerColor, 'base' | 'dark'>): void {
  const r = 6;
  const gap = 17;
  const left = x - ((total - 1) * gap) / 2;
  g.lineWidth = 2;
  for (let i = 0; i < total; i++) {
    g.beginPath();
    g.arc(left + i * gap, y, r, 0, TAU);
    if (i < lives) {
      g.fillStyle = color.base;
      g.fill();
      g.strokeStyle = color.dark;
      g.stroke();
    } else {
      g.strokeStyle = t['world-wall-edge'];
      g.globalAlpha = 0.45;
      g.stroke();
      g.globalAlpha = 1;
    }
  }
}

/** How a push reaches: as far as `reach`, `arc` radians either side of where the pusher faces. */
export interface PushShape {
  reach: number;
  arc: number;
}

/**
 * Short-lived marks: a push's sweep over the planks (as far and as wide as it
 * reaches), a push stopped by a safe walker (round its body, `body` above its
 * feet), a splash far below a fall (`fallMs` after it). Effects are at feet.
 */
export function drawEffects(g: G, t: ThemeTokens, effects: readonly Effect[], now: number, push: PushShape, fallMs: number, body: number): void {
  for (const e of effects) {
    const age = now - e.at;
    if (e.kind === 'push') {
      const k = age / 260;
      if (k >= 1) continue;
      g.save();
      g.translate(e.x, e.y);
      g.rotate(e.angle);
      g.strokeStyle = t['world-item'];
      g.lineCap = 'round';
      glow(g, t, t['world-item']);
      for (const [r, w] of [
        [push.reach * (0.55 + 0.45 * k), 7],
        [push.reach * (0.35 + 0.45 * k), 4],
      ] as const) {
        g.globalAlpha = 0.85 * (1 - k);
        g.lineWidth = w;
        g.beginPath();
        g.arc(0, 0, r, -push.arc, push.arc);
        g.stroke();
      }
      noGlow(g);
      g.restore();
      g.globalAlpha = 1;
    } else if (e.kind === 'block') {
      const k = age / 350;
      if (k >= 1) continue;
      g.beginPath();
      g.arc(e.x, e.y - body, 40 + 26 * k, 0, TAU);
      g.lineWidth = 6 * (1 - k);
      g.strokeStyle = t['world-item'];
      g.globalAlpha = 1 - k;
      g.stroke();
      g.globalAlpha = 1;
    } else if (e.kind === 'drop') {
      // A ring far below, once the fall has gone deep.
      const k = (age - fallMs * 0.75) / 500;
      if (k < 0 || k >= 1) continue;
      g.beginPath();
      g.ellipse(e.x, e.y + 8, 10 + 30 * k, 4 + 12 * k, 0, 0, TAU);
      g.lineWidth = 3;
      g.strokeStyle = t['world-line'];
      g.globalAlpha = 0.6 * (1 - k);
      g.stroke();
      g.globalAlpha = 1;
    }
  }
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

/** A stand-in plank for the card, in the same layers as the game draws. */
function cardPlanks(g: G, t: ThemeTokens, sections: Section[]): void {
  const planks: Plank[] = sections.map((s) => ({ ...s, state: 'solid', warnAt: 0, goneAt: 0 }));
  drawPlanks(g, t, planks, 0);
}

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  // Drawn at the card's own size (776 by 184), so the two walkers read at a glance.
  g.fillStyle = t['world-void'];
  g.fillRect(0, 0, width, height);
  g.fillStyle = t['world-line'];
  for (let i = 0; i < 30; i++) {
    g.globalAlpha = 0.1 + 0.15 * hash(i + 3);
    g.beginPath();
    g.arc(hash(i) * width, hash(i + 0.5) * height, 1.5 + hash(i + 0.7) * 2, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
  const at = (id: number, kind: Section['kind'], x: number, y: number, w: number, h: number): Section => ({ id, kind, x, y, w, h, wave: 0 });
  const w = width / 776;
  cardPlanks(g, t, [
    at(0, 'pad', 20 * w, 26, 170 * w, 150),
    at(1, 'beam', 190 * w, 46, 420 * w, 84),
    at(2, 'pad', 610 * w, 16, 150 * w, 140),
  ]);
  // One shoves; the other goes over the edge.
  const pusher = playerColor('tangerine');
  const px = 320 * w;
  const py = 74;
  const angle = 0.55;
  drawFootShadow(g, t, px, py + 48, 132);
  drawEffects(g, t, [{ kind: 'push', x: px, y: py + 4, at: 0, angle, id: '' }], 90, { reach: 140, arc: 0.72 }, 0, 0);
  drawMitts(g, t, px, py, angle, 0.3, pusher);
  drawAvatar(g, { color: 'tangerine', body: 'round', face: 'beam', extra: 'cap' }, px, py, 132, { expression: 'happy' });
  drawAvatar(g, { color: 'sky', body: 'bean', face: 'wide', extra: 'none' }, 470 * w, 148, 120, { expression: 'hit', rotation: 0.7 });
}
