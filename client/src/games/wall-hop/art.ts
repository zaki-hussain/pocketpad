// Wall Hop's own drawing, from theme tokens only: the calm cliff around the
// shaft copies, the lava, gems, sliders, slick stone, marker lines, and the
// library card. The kit draws the shaft's rock, spikes and the climbers.
//
// One colour rule for the eye: anything molten hurts. The lava's crust, the
// spikes' tips and the sliders' teeth are all `warn`, edged in `bad`.

import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { drawMarker } from '../_platform-kit/index.ts';

const TAU = Math.PI * 2;

/** Paints with a see-through fill without touching the caller's alpha afterwards. */
function withAlpha(g: CanvasRenderingContext2D, alpha: number, draw: () => void): void {
  const before = g.globalAlpha;
  g.globalAlpha = before * alpha;
  draw();
  g.globalAlpha = before;
}

/**
 * The cliff the copies are cut into: one flat rock colour with faint strata
 * that move with the world (`scrollY` is the camera's world y), so the whole
 * picture reads as one cliff and the shafts stand out. Stage coordinates.
 */
export function drawCliff(g: CanvasRenderingContext2D, t: ThemeTokens, width: number, height: number, scrollY: number): void {
  g.fillStyle = t['world-wall'];
  g.fillRect(0, 0, width, height);
  const spacing = 150;
  const offset = ((-scrollY % spacing) + spacing) % spacing;
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = t['outline-width'];
  g.lineCap = 'round';
  withAlpha(g, 0.22, () => {
    for (let y = offset - spacing, i = 0; y < height + spacing; y += spacing, i++) {
      // Broken strata, staggered row by row so they never line up into stripes.
      const row = Math.floor((y - offset + scrollY) / spacing);
      const shift = ((row * 389) % 260) - 130;
      for (let x = shift - 260; x < width; x += 260) {
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + 150, y + 6);
        g.stroke();
      }
    }
  });
}

/** The wavy top of the lava at `x`. */
function wave(x: number, timeMs: number): number {
  const s = timeMs / 1000;
  return Math.sin(x / 70 + s * 2.2) * 5 + Math.sin(x / 31 - s * 3.1) * 3;
}

export interface Splash {
  x: number;
  /** Ms on the same clock as `timeMs` in drawLava. */
  at: number;
}

export const SPLASH_MS = 700;

/**
 * The lava across the whole stage below `y`: a glow above it (stronger while
 * it surges), a dark molten body, a bright crust, bubbles, and splashes where
 * climbers went in. Stage coordinates.
 */
export function drawLava(
  g: CanvasRenderingContext2D,
  t: ThemeTokens,
  y: number,
  width: number,
  height: number,
  timeMs: number,
  surge: number,
  splashes: readonly Splash[],
): void {
  // Heat glow: bands that fade upwards.
  const bands = 7;
  const strength = 0.1 + 0.18 * surge;
  g.fillStyle = t.warn;
  for (let k = 0; k < bands; k++) {
    withAlpha(g, strength * (1 - k / bands), () => g.fillRect(0, y - (k + 1) * 16, width, 16));
  }

  const path = (): void => {
    g.beginPath();
    g.moveTo(0, height + 10);
    for (let x = 0; x <= width + 24; x += 24) g.lineTo(x, y + wave(x, timeMs));
    g.lineTo(width, height + 10);
    g.closePath();
  };
  path();
  g.fillStyle = t['world-void'];
  g.fill();

  // Bubbles rising and popping just under the crust.
  for (let i = 0; i < 14; i++) {
    const cycle = 1400 + ((i * 337) % 900);
    const phase = ((timeMs + i * 613) % cycle) / cycle;
    const bx = ((i * 467 + Math.floor((timeMs + i * 613) / cycle) * 211) % (width + 80)) - 40;
    const by = y + 70 - phase * 66;
    const r = 6 + ((i * 7) % 8) * (0.6 + phase * 0.6);
    withAlpha(g, 0.75 * (1 - phase * 0.5), () => {
      g.beginPath();
      g.arc(bx, by, r, 0, TAU);
      g.fillStyle = i % 3 === 0 ? t.bad : t.warn;
      g.fill();
    });
  }

  // The crust: a thick bright line along the surface, a darker one under it.
  g.lineJoin = 'round';
  g.beginPath();
  for (let x = 0; x <= width + 24; x += 24) {
    if (x === 0) g.moveTo(x, y + wave(x, timeMs));
    else g.lineTo(x, y + wave(x, timeMs));
  }
  g.strokeStyle = t.bad;
  g.lineWidth = 16;
  g.stroke();
  g.strokeStyle = t.warn;
  g.lineWidth = 8;
  g.stroke();

  // Splashes: a ring of drops thrown up where a climber went in.
  for (const s of splashes) {
    const k = (timeMs - s.at) / SPLASH_MS;
    if (k < 0 || k > 1) continue;
    withAlpha(g, 1 - k, () => {
      g.fillStyle = t.warn;
      for (let i = 0; i < 7; i++) {
        const a = Math.PI * (0.15 + (0.7 * i) / 6);
        const speed = 170 + (i % 3) * 50;
        const dx = Math.cos(a) * speed * k;
        const dy = -Math.sin(a) * speed * k + 300 * k * k;
        g.beginPath();
        g.arc(s.x + dx, y + dy, 9 * (1 - k * 0.5), 0, TAU);
        g.fill();
      }
    });
  }
}

/**
 * A gem: the kit's pickup gem on a soft dark halo, so a pale gem still shows
 * on a pale shaft, gently bobbing. `pop` (0..1) grows and fades it once taken.
 * World or stage coordinates.
 */
export function drawGem(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, size: number, timeMs: number, pop = 0): void {
  const bob = Math.sin(timeMs / 260 + x * 0.05) * 4 * (1 - pop);
  const s = size * (1 + pop * 0.8);
  withAlpha(g, 0.28 * (1 - pop), () => {
    g.beginPath();
    g.arc(x, y + bob, s * 0.62, 0, TAU);
    g.fillStyle = t['world-wall'];
    g.fill();
  });
  drawMarker(g, t, 'pickup', x, y + bob, s, { alpha: 1 - pop });
}

/** Spikes along one side of a rectangle, pointing `facing` (+1 right, -1 left). */
function teeth(g: CanvasRenderingContext2D, t: ThemeTokens, r: Rect, facing: 1 | -1, count: number, depth: number): void {
  const base = facing === 1 ? r.x + r.w : r.x;
  const step = r.h / count;
  g.beginPath();
  for (let i = 0; i < count; i++) {
    const y0 = r.y + i * step;
    g.moveTo(base, y0 + 2);
    g.lineTo(base + facing * depth, y0 + step / 2);
    g.lineTo(base, y0 + step - 2);
  }
  g.closePath();
  g.fillStyle = t.warn;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.lineJoin = 'round';
  g.strokeStyle = t.bad;
  g.stroke();
}

/** A slider: a red block hugging the wall, its teeth filling the rest of its cell towards the shaft. World coordinates. */
export function drawSlider(g: CanvasRenderingContext2D, t: ThemeTokens, r: Rect, facing: 1 | -1): void {
  const inset = 2;
  const body = { x: r.x + inset, y: r.y + inset, w: r.w * 0.5, h: r.h - inset * 2 };
  if (facing === -1) body.x = r.x + r.w - inset - body.w;
  teeth(g, t, body, facing, 3, r.w * 0.46);
  g.beginPath();
  g.roundRect(body.x, body.y, body.w, body.h, t['radius-s']);
  g.fillStyle = t.bad;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
  // Two dark bolts, so it reads as a machine and not as a spike strip.
  g.fillStyle = t.outline;
  for (const k of [0.3, 0.7]) {
    g.beginPath();
    g.arc(body.x + body.w / 2, body.y + body.h * k, Math.max(2.5, body.w * 0.12), 0, TAU);
    g.fill();
  }
}

/** A slick cell: a wet sheen on its face toward the shaft (`face` 1: the right side), and a drop running down. World coordinates. */
export function drawSlick(g: CanvasRenderingContext2D, t: ThemeTokens, r: Rect, timeMs: number, seed: number, face: 1 | -1): void {
  // Inside the cell, so the sheen never looks like more room than there is.
  const w = 16;
  const x = face > 0 ? r.x + r.w - w : r.x;
  g.fillStyle = t['world-item'];
  withAlpha(g, 0.85, () => g.fillRect(x, r.y, w, r.h));
  g.fillStyle = t['world-wall-edge'];
  g.fillRect(face > 0 ? x - 3 : x + w, r.y, 3, r.h);
  g.strokeStyle = t['world-line'];
  g.lineCap = 'round';
  g.lineWidth = 3;
  withAlpha(g, 0.6, () => {
    g.beginPath();
    g.moveTo(x + w / 2, r.y + 8 + (seed % 3) * 6);
    g.lineTo(x + w / 2, r.y + r.h - 14);
    g.stroke();
  });
  const k = ((timeMs + seed * 397) % 1100) / 1100;
  const dy = r.y + k * r.h;
  g.beginPath();
  g.arc(x + w / 2 + face * (w / 2 + 3), dy, 5, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
}

/** A marker line across the shaft's open width. World coordinates. */
export function drawMarkerLine(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, w: number, y: number): void {
  g.save();
  g.setLineDash([18, 14]);
  g.lineWidth = 4;
  g.strokeStyle = t['world-line'];
  g.globalAlpha *= 0.55;
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x + w, y);
  g.stroke();
  g.restore();
}

/** The height of a marker's number pill. */
export const MARKER_LABEL_H = 38;

/** Relative luminance of a '#rgb' or '#rrggbb' colour; null for anything else. */
function luminance(color: string): number | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return null;
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** Of `on-bg` and `bg` (a pair that always contrasts), the one that reads better on `fill`. */
function textOn(t: ThemeTokens, fill: string): string {
  const lf = luminance(fill);
  const la = luminance(t['on-bg']);
  const lb = luminance(t.bg);
  if (lf === null || la === null || lb === null) return t['on-bg'];
  const ratio = (l: number): number => (Math.max(l, lf) + 0.05) / (Math.min(l, lf) + 0.05);
  return ratio(lb) > ratio(la) ? t.bg : t['on-bg'];
}

/** A marker's number in a small pill centred on (x, y). Stage coordinates. */
export function drawMarkerLabel(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, text: string): void {
  g.font = `${t['weight-display']} 28px ${t['font-display']}`;
  const w = Math.max(44, g.measureText(text).width + 18);
  const h = MARKER_LABEL_H;
  g.beginPath();
  g.roundRect(x - w / 2, y - h / 2, w, h, t['radius-pill']);
  g.fillStyle = t['world-wall-edge'];
  g.fill();
  // Light on the dark pill in most themes; Sketchbook's on-bg is ink, so there it is the paper.
  g.fillStyle = textOn(t, t['world-wall-edge']);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, x, y + 1);
}

/** The library card: a slice of the shaft, a climber on the wall, one mid-hop, spikes, a gem, and the lava below. */
export function drawCard(g: CanvasRenderingContext2D, width: number, height: number, t: ThemeTokens): void {
  drawCliff(g, t, width, height, 40);
  const k = height / 184;
  const cx = width / 2;
  const X = (x: number): number => cx + x * k;
  const Y = (y: number): number => y * k;
  // The shaft's inside, with the cave's hanging shapes.
  const left = X(-190);
  const right = X(190);
  g.fillStyle = t['world-ground'];
  g.fillRect(left, 0, right - left, height);
  g.fillStyle = t['world-ground-2'];
  for (const [x, w, h] of [
    [-150, 70, 120],
    [-30, 90, 90],
    [100, 60, 140],
  ] as const) {
    g.beginPath();
    g.moveTo(X(x - w / 2), 0);
    g.lineTo(X(x + w / 2), 0);
    g.lineTo(X(x), Y(h));
    g.closePath();
    g.fill();
  }
  g.fillStyle = t['world-wall-edge'];
  g.fillRect(left - 8 * k, 0, 8 * k, height);
  g.fillRect(right, 0, 8 * k, height);
  teeth(g, t, { x: right, y: Y(14), w: 0, h: Y(66) }, -1, 3, 26 * k);
  drawGem(g, t, X(40), Y(40), 34 * k, 0);
  // The hop's arc, in dots, from the climber on the left wall to the one in the air.
  g.fillStyle = t['world-line'];
  for (let i = 1; i <= 6; i++) {
    const s = i / 7;
    g.beginPath();
    g.arc(X(-150 + 250 * s), Y(118 - 120 * s + 60 * s * s), (7 - i * 0.5) * k, 0, TAU);
    g.fill();
  }
  drawAvatar(g, { color: 'tangerine', body: 'round', face: 'wide', extra: 'none' }, X(-160), Y(118), 74 * k, { expression: 'idle', rotation: -0.1 });
  drawAvatar(g, { color: 'sky', body: 'bean', face: 'beam', extra: 'cap' }, X(118), Y(70), 74 * k, { expression: 'happy', rotation: 0.25 });
  drawLava(g, t, Y(160), width, height, 400, 0.6, []);
}
