// Copycat's own drawing on the TV, from theme tokens only: the library card
// (a cat doodle copied worse and worse along three sheets) and the row of
// steps under the "who has finished" panel, each with its seconds, so the room
// sees the time shrink. Players' drawings are the doodle kit's to draw.

import type { ThemeTokens } from '../../../../shared/theme.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { TAU } from '../../sdk/helpers.ts';

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

/** A small seeded jitter, so the card looks the same every time it is drawn. */
function jitter(seed: number): () => number {
  let s = seed * 2654435761;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) | 0;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
}

/** A cat face on a sheet `size` across, its lines moved about by up to `mess` of the size. */
function drawCat(g: CanvasRenderingContext2D, t: ThemeTokens, size: number, mess: number, seed: number): void {
  const r = jitter(seed);
  const m = size * mess;
  const p = (x: number, y: number): [number, number] => [x * size + r() * m, y * size + r() * m];
  const path = (points: [number, number][], close = false): void => {
    g.beginPath();
    points.forEach(([x, y], i) => (i === 0 ? g.moveTo(x, y) : g.lineTo(x, y)));
    if (close) g.closePath();
    g.stroke();
  };
  g.strokeStyle = t.ink;
  g.fillStyle = t.ink;
  g.lineWidth = Math.max(2, size * 0.035);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  // Head: a wobbly ring.
  const head: [number, number][] = [];
  for (let i = 0; i <= 16; i++) {
    const a = (i / 16) * TAU;
    head.push(p(Math.cos(a) * 0.27, 0.06 + Math.sin(a) * 0.23));
  }
  path(head, true);
  // Ears, eyes, nose and whiskers.
  path([p(-0.24, -0.06), p(-0.2, -0.32), p(-0.06, -0.16)]);
  path([p(0.06, -0.16), p(0.2, -0.32), p(0.24, -0.06)]);
  for (const x of [-0.1, 0.1]) {
    const [ex, ey] = p(x, 0.02);
    g.beginPath();
    g.arc(ex, ey, size * 0.03, 0, TAU);
    g.fill();
  }
  path([p(-0.03, 0.1), p(0, 0.13), p(0.03, 0.1)]);
  path([p(-0.08, 0.15), p(-0.38, 0.1)]);
  path([p(-0.08, 0.18), p(-0.36, 0.22)]);
  path([p(0.08, 0.15), p(0.38, 0.1)]);
  path([p(0.08, 0.18), p(0.36, 0.22)]);
}

/** One sheet of paper centred on (x, y), turned by `tilt`, with the cat on it. */
function drawCardSheet(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, size: number, tilt: number, mess: number, seed: number): void {
  const w = size * 1.2;
  const h = size;
  g.save();
  g.translate(x, y);
  g.rotate(tilt);
  g.fillStyle = t['world-shadow'];
  g.beginPath();
  g.roundRect(-w / 2 + size * 0.04, -h / 2 + size * 0.06, w, h, t['radius-s']);
  g.fill();
  g.fillStyle = t.surface;
  g.strokeStyle = t.outline;
  g.lineWidth = t['outline-width'];
  g.beginPath();
  g.roundRect(-w / 2, -h / 2, w, h, t['radius-s']);
  g.fill();
  g.stroke();
  drawCat(g, t, size, mess, seed);
  g.restore();
}

/** A small arrow from one sheet to the next. */
function drawArrow(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, size: number): void {
  g.strokeStyle = t['world-line'];
  g.lineWidth = size * 0.12;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(x - size / 2, y);
  g.lineTo(x + size / 2, y);
  g.moveTo(x + size * 0.15, y - size * 0.32);
  g.lineTo(x + size / 2, y);
  g.lineTo(x + size * 0.15, y + size * 0.32);
  g.stroke();
}

/** The library card: one cat, copied twice, worse each time. */
export function drawCard(g: CanvasRenderingContext2D, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-ground'];
  g.fillRect(0, 0, width, height);
  g.fillStyle = t['world-ground-2'];
  const dots = jitter(11);
  for (let i = 0; i < 14; i++) {
    g.beginPath();
    g.arc((dots() * 0.5 + 0.5) * width, (dots() * 0.5 + 0.5) * height, height * (0.05 + Math.abs(dots()) * 0.08), 0, TAU);
    g.fill();
  }
  // The library crops the card's sides: keep the sheets inside about x 120 to 656 of 776.
  const left = width * 0.155;
  const band = width * 0.69;
  const size = height * 0.6;
  const sheets = [
    { x: 0.17, tilt: -0.07, mess: 0 },
    { x: 0.5, tilt: 0.05, mess: 0.035 },
    { x: 0.83, tilt: -0.1, mess: 0.09 },
  ];
  sheets.forEach((s, i) => drawCardSheet(g, t, left + band * s.x, height * 0.5, size, s.tilt, s.mess, i + 3));
  drawArrow(g, t, left + band * 0.335, height * 0.5, height * 0.15);
  drawArrow(g, t, left + band * 0.665, height * 0.5, height * 0.15);
}

// ---------------------------------------------------------------------------
// The steps on the TV
// ---------------------------------------------------------------------------

/**
 * A row of pips, one per step, each with its seconds: steps done are ticked,
 * the current one is large and on paper, the rest are outlines. Centred in
 * `area`. Drawn on the backdrop, so in the backdrop's colours.
 */
export function drawSteps(g: CanvasRenderingContext2D, t: ThemeTokens, seconds: readonly number[], current: number, area: Rect): void {
  const n = seconds.length;
  if (n === 0) return;
  const r = Math.min(area.h * 0.36, 40);
  const gap = Math.min(r * 4.2, (area.w - r * 2) / Math.max(1, n - 1));
  const y = area.y + area.h / 2;
  const x0 = area.x + area.w / 2 - (gap * (n - 1)) / 2;
  g.save();
  g.lineCap = 'round';
  g.lineWidth = Math.max(3, r * 0.14);
  g.strokeStyle = t['on-bg-soft'];
  g.globalAlpha = 0.5;
  g.beginPath();
  g.moveTo(x0, y);
  g.lineTo(x0 + gap * (n - 1), y);
  g.stroke();
  g.globalAlpha = 1;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let i = 0; i < n; i++) {
    const x = x0 + gap * i;
    const now = i === current;
    const done = i < current;
    const radius = now ? r * 1.25 : r;
    g.beginPath();
    g.arc(x, y, radius, 0, TAU);
    g.fillStyle = now ? t.surface : done ? t['on-bg-soft'] : t.bg;
    g.fill();
    g.lineWidth = t['outline-width'];
    g.strokeStyle = now ? t.outline : t['on-bg-soft'];
    g.stroke();
    if (done) {
      g.strokeStyle = t.bg;
      g.lineWidth = Math.max(3, r * 0.16);
      g.beginPath();
      g.moveTo(x - r * 0.38, y + r * 0.02);
      g.lineTo(x - r * 0.08, y + r * 0.32);
      g.lineTo(x + r * 0.42, y - r * 0.3);
      g.stroke();
    } else {
      g.fillStyle = now ? t.ink : t['on-bg-soft'];
      g.font = `${t['weight-display']} ${Math.round(radius * 0.9)}px ${t['font-display']}`;
      g.fillText(String(seconds[i]), x, y + radius * 0.04);
    }
  }
  g.restore();
}
