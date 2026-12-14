// Doodle Telephone's own pictures, from theme tokens only: the table the game is
// played on, the row of steps along the bottom of the TV, and the library card.
// The drawings and the album come from the doodle kit.

import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Task } from './rules.ts';

type G = CanvasRenderingContext2D;

/** The backdrop: a plain table with a faint dot grid, so the paper stands out. */
export function drawTable(g: G, t: ThemeTokens, width: number, height: number): void {
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
  g.save();
  g.globalAlpha = 0.35;
  g.fillStyle = t['world-line'];
  const gap = 64;
  for (let y = gap / 2; y < height; y += gap) {
    for (let x = (y / gap) % 2 < 1 ? gap / 2 : gap; x < width; x += gap) {
      g.beginPath();
      g.arc(x, y, 3, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.restore();
}

/** A rounded rectangle path. */
function rounded(g: G, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

/** Short lines that read as handwriting, inside `area`. */
function scribbleLines(g: G, t: ThemeTokens, area: Rect, lines: number, seed: number): void {
  g.strokeStyle = t['ink-soft'];
  g.lineWidth = Math.max(2, area.h / (lines * 4.5));
  g.lineCap = 'round';
  const step = area.h / lines;
  for (let i = 0; i < lines; i++) {
    const y = area.y + step * (i + 0.5);
    const end = area.x + area.w * (i === lines - 1 ? 0.55 + 0.2 * ((seed + i) % 2) : 0.95);
    g.beginPath();
    g.moveTo(area.x, y);
    for (let x = area.x; x < end; x += 10) g.lineTo(x, y + Math.sin((x + seed * 37) / 9) * (step * 0.08));
    g.stroke();
  }
}

/**
 * The steps of the game as a row of small pages along the bottom of the TV:
 * a card for words, a sheet for a drawing. Steps already played are filled
 * in, the one being played is lifted and highlighted, the rest are outlines.
 * Never says what is on any page. `bob` (0..1, looping) lifts the current one.
 */
export function drawSteps(g: G, t: ThemeTokens, tasks: readonly Task[], current: number, centreX: number, centreY: number, bob = 0): void {
  const unit = 44;
  const gap = 26;
  const sizes = tasks.map((task) => (task === 'draw' ? { w: unit * 1.0, h: unit * 1.25 } : { w: unit * 1.5, h: unit * 0.95 }));
  const total = sizes.reduce((sum, s) => sum + s.w, 0) + gap * Math.max(0, tasks.length - 1);
  let x = centreX - total / 2;
  const line = t['outline-width'];
  g.save();
  tasks.forEach((task, i) => {
    const s = sizes[i]!;
    const now = i === current;
    const done = i < current;
    const scale = now ? 1.25 : 1;
    const w = s.w * scale;
    const h = s.h * scale;
    const cx = x + s.w / 2;
    const cy = centreY - (now ? 8 + Math.sin(bob * Math.PI * 2) * 4 : 0);
    const left = cx - w / 2;
    const top = cy - h / 2;
    g.globalAlpha = done || now ? 1 : 0.45;
    rounded(g, left, top, w, h, t['radius-s']);
    g.fillStyle = now ? t.accent : done ? t.surface : t['surface-2'];
    g.fill();
    g.lineWidth = line;
    g.strokeStyle = now ? t['accent-edge'] : t.outline;
    g.stroke();
    // A hint of what the page holds: lines of words, or a squiggle.
    const ink = now ? t['on-accent'] : t['ink-soft'];
    g.strokeStyle = ink;
    g.lineCap = 'round';
    g.lineWidth = Math.max(2, line * 0.8);
    g.beginPath();
    if (task === 'draw') {
      g.arc(cx, cy, w * 0.2, 0.3, Math.PI * 1.7);
    } else {
      g.moveTo(left + w * 0.22, cy - h * 0.14);
      g.lineTo(left + w * 0.78, cy - h * 0.14);
      g.moveTo(left + w * 0.22, cy + h * 0.16);
      g.lineTo(left + w * (task === 'write' ? 0.55 : 0.68), cy + h * 0.16);
    }
    g.stroke();
    x += s.w + gap;
  });
  g.restore();
}

/** The library card: words become a doodle, the doodle becomes words. */
export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  drawTable(g, t, width, height);
  const k = height / 640;
  g.save();
  g.scale(k, k);
  const W = width / k;
  const line = t['outline-width'] * 2;

  const page = (cx: number, cy: number, w: number, h: number, tilt: number, inside: () => void): void => {
    g.save();
    g.translate(cx, cy);
    g.rotate(tilt);
    g.fillStyle = t['world-shadow'];
    rounded(g, -w / 2 + 10, -h / 2 + 14, w, h, t['radius-m']);
    g.fill();
    g.fillStyle = t.surface;
    rounded(g, -w / 2, -h / 2, w, h, t['radius-m']);
    g.fill();
    g.lineWidth = line;
    g.strokeStyle = t.outline;
    g.stroke();
    inside();
    g.restore();
  };
  const arrow = (x: number, y: number): void => {
    g.save();
    g.strokeStyle = t['on-bg'];
    g.lineWidth = line * 1.6;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(x - 34, y);
    g.lineTo(x + 30, y);
    g.moveTo(x + 8, y - 22);
    g.lineTo(x + 30, y);
    g.lineTo(x + 8, y + 22);
    g.stroke();
    g.restore();
  };

  const cy = 300;
  // Words...
  page(W * 0.17, cy, W * 0.24, 170, -0.08, () => scribbleLines(g, t, { x: -W * 0.09, y: -55, w: W * 0.18, h: 110 }, 3, 1));
  arrow(W * 0.335, cy);
  // ...a doodle of them: a sun over a little house...
  page(W * 0.5, cy - 10, W * 0.24, 300, 0.05, () => {
    g.strokeStyle = t.ink;
    g.lineWidth = line * 1.3;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    g.arc(-W * 0.045, -70, 30, 0, Math.PI * 2);
    for (let a = 0; a < 8; a++) {
      const r = (a / 8) * Math.PI * 2;
      g.moveTo(-W * 0.045 + Math.cos(r) * 42, -70 + Math.sin(r) * 42);
      g.lineTo(-W * 0.045 + Math.cos(r) * 58, -70 + Math.sin(r) * 58);
    }
    g.moveTo(-W * 0.06, 110);
    g.lineTo(-W * 0.06, 30);
    g.lineTo(W * 0.0, -10);
    g.lineTo(W * 0.06, 30);
    g.lineTo(W * 0.06, 110);
    g.closePath();
    g.moveTo(-W * 0.012, 110);
    g.lineTo(-W * 0.012, 70);
    g.lineTo(W * 0.016, 70);
    g.lineTo(W * 0.016, 110);
    g.stroke();
  });
  arrow(W * 0.665, cy);
  // ...and words again, not quite the same.
  page(W * 0.83, cy, W * 0.24, 170, 0.07, () => scribbleLines(g, t, { x: -W * 0.09, y: -55, w: W * 0.18, h: 110 }, 3, 2));

  drawAvatar(g, { color: 'tangerine', body: 'round', face: 'beam', extra: 'none' }, W * 0.2, 535, 130, { expression: 'happy', rotation: -0.1 });
  drawAvatar(g, { color: 'grape', body: 'bean', face: 'wide', extra: 'glasses' }, W * 0.5, 545, 130, { expression: 'idle' });
  drawAvatar(g, { color: 'teal', body: 'drop', face: 'cheeky', extra: 'bow' }, W * 0.8, 535, 130, { expression: 'happy', rotation: 0.1 });
  g.restore();
}
