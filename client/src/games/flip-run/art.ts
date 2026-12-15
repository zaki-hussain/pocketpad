// Flip Run's own drawing, on top of the kit's scene: gates, the void at the
// left edge, the bobbing slabs, flip streaks, the warning glow, and the
// library card. Theme tokens only; player colours only for a player's own
// streak.

import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';

/** A player colour (`#rrggbb`) with some see-through; anything else is returned as it is. */
export function withAlpha(color: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1]!, 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/**
 * A gate: a little flag on the floor and one hanging from the ceiling, at
 * world x. Grey until a runner passes, then the good colour. World coordinates.
 */
export function drawGate(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, ceilingY: number, floorY: number, lit: boolean): void {
  const line = Math.max(2, t['outline-width']);
  const pole = 74;
  const flag = { w: 34, h: 24 };
  for (const [base, dir] of [
    [floorY, -1],
    [ceilingY, 1],
  ] as const) {
    const tip = base + dir * pole;
    g.strokeStyle = t['world-line'];
    g.lineWidth = line * 1.5;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x, base);
    g.lineTo(x, tip);
    g.stroke();
    // The flag at the pole's tip, pointing the way the runners go.
    const y0 = tip;
    const y1 = tip - dir * flag.h;
    g.beginPath();
    g.moveTo(x, y0);
    g.lineTo(x + flag.w, (y0 + y1) / 2);
    g.lineTo(x, y1);
    g.closePath();
    g.fillStyle = lit ? t.good : t['world-item'];
    g.fill();
    g.lineWidth = line;
    g.strokeStyle = t.outline;
    g.stroke();
  }
}

/**
 * The left edge: the void eating the corridor. A solid band up to `edgeX`, a
 * soft fade past it, and chevrons drifting left. Stage coordinates.
 */
export function drawEdge(g: CanvasRenderingContext2D, t: ThemeTokens, edgeX: number, top: number, height: number, timeMs: number): void {
  g.save();
  g.beginPath();
  g.rect(0, top, edgeX + 60, height);
  g.clip();
  g.fillStyle = t['world-void'];
  g.fillRect(0, top, edgeX, height);
  // The fade: strips of falling strength (no gradients, so any colour format works).
  const strips = 6;
  const fade = 54;
  for (let i = 0; i < strips; i++) {
    g.globalAlpha = 0.5 * (1 - i / strips);
    g.fillRect(edgeX + (i * fade) / strips, top, fade / strips + 0.5, height);
  }
  // The edge line itself.
  g.globalAlpha = 0.8;
  g.fillStyle = t.bad;
  g.fillRect(edgeX - 3, top, 6, height);
  // Chevrons pointing left, drifting slowly downwards.
  g.globalAlpha = 0.55;
  g.strokeStyle = t.bad;
  g.lineWidth = 6;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const step = 120;
  const drift = (timeMs / 1000) * 30;
  for (let y = top - step + (drift % step); y < top + height + step; y += step) {
    const cx = edgeX * 0.5;
    g.beginPath();
    g.moveTo(cx + 12, y - 18);
    g.lineTo(cx - 10, y);
    g.lineTo(cx + 12, y + 18);
    g.stroke();
  }
  g.restore();
}

/**
 * A bobbing slab: a block of the pillars' brick on a dashed track that shows
 * how far it goes, with chevrons up and down. `top` and `bottom` are the
 * track's ends (the slab's highest top and lowest bottom). World coordinates.
 */
export function drawSlab(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, w: number, h: number, top: number, bottom: number): void {
  const line = t['outline-width'] * 2;
  const cx = x + w / 2;
  g.save();
  // The track, behind the slab.
  g.strokeStyle = t['world-line'];
  g.globalAlpha = 0.5;
  g.lineWidth = line;
  g.lineCap = 'round';
  g.setLineDash([line * 2, line * 3]);
  g.beginPath();
  for (const tx of [cx - w * 0.2, cx + w * 0.2]) {
    g.moveTo(tx, top);
    g.lineTo(tx, bottom);
  }
  g.stroke();
  g.setLineDash([]);
  g.globalAlpha = 1;
  // The slab: brick, like the pillars, outlined all round.
  const rad = Math.min(t['radius-s'] * 1.2, h * 0.3);
  const outline = (): void => {
    g.beginPath();
    g.roundRect(x + line / 2, y + line / 2, w - line, h - line, rad);
  };
  outline();
  g.fillStyle = t['world-wall'];
  g.fill();
  g.save();
  g.clip();
  g.strokeStyle = t['world-wall-edge'];
  g.globalAlpha = 0.55;
  g.lineWidth = line * 0.4;
  g.beginPath();
  const course = h / 4;
  for (let k = 1; k < 4; k++) {
    g.moveTo(x, y + k * course);
    g.lineTo(x + w, y + k * course);
  }
  const brick = course * 2;
  for (let k = 0; k < 4; k++) {
    for (let bx = x + (k % 2) * (brick / 2) + brick / 2; bx < x + w; bx += brick) {
      g.moveTo(bx, y + k * course);
      g.lineTo(bx, y + (k + 1) * course);
    }
  }
  g.stroke();
  g.restore();
  outline();
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  // Chevrons on a plain plate in the middle: it goes up and down.
  const size = Math.min(w, h) * 0.16;
  g.beginPath();
  g.roundRect(cx - size * 1.7, y + h * 0.1, size * 3.4, h * 0.8, size * 0.6);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = line * 0.9;
  g.lineJoin = 'round';
  for (const dir of [-1, 1]) {
    const tipY = y + h / 2 + dir * h * 0.32;
    g.beginPath();
    g.moveTo(cx - size, tipY - dir * size * 0.7);
    g.lineTo(cx, tipY);
    g.lineTo(cx + size, tipY - dir * size * 0.7);
    g.stroke();
  }
  g.restore();
}

/** A puff where a runner who left was: little rings spreading and fading as k goes from 0 to 1. Any coordinates. */
export function drawPuff(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, k: number, color: string): void {
  if (k <= 0 || k >= 1) return;
  g.save();
  g.globalAlpha = 1 - k;
  g.fillStyle = color;
  g.strokeStyle = t.outline;
  g.lineWidth = 3;
  const out = 20 + k * 46;
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + 0.4;
    const r = 16 * (1 - k * 0.6);
    g.beginPath();
    g.arc(x + Math.cos(a) * out, y + Math.sin(a) * out, r, 0, TAU);
    g.fill();
    g.stroke();
  }
  g.restore();
}

/** A soft pulsing ring behind a runner close to the edge. Any coordinates. */
export function drawWarn(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, radius: number, strength: number, timeMs: number): void {
  const pulse = 0.5 + 0.5 * Math.sin((timeMs / 1000) * TAU * 2.4);
  g.save();
  g.globalAlpha = Math.min(1, strength) * (0.35 + 0.35 * pulse);
  g.fillStyle = t.warn;
  g.beginPath();
  g.arc(x, y, radius * (1 + 0.12 * pulse), 0, TAU);
  g.fill();
  g.restore();
}

/** A point on a streak: `k` is 1 at the runner and falls to 0 at the streak's end. */
export interface StreakPoint {
  x: number;
  y: number;
  k: number;
}

/** A flip's streak: one smooth band through `points` (newest first), thinning and fading to its end. */
export function drawStreak(g: CanvasRenderingContext2D, points: readonly StreakPoint[], color: string, width: number): void {
  if (points.length < 2) return;
  const top: [number, number][] = [];
  const bottom: [number, number][] = [];
  points.forEach((p, i) => {
    const a = points[Math.max(0, i - 1)]!;
    const b = points[Math.min(points.length - 1, i + 1)]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / len;
    const ny = (b.x - a.x) / len;
    const half = (width / 2) * Math.max(0, p.k);
    top.push([p.x + nx * half, p.y + ny * half]);
    bottom.push([p.x - nx * half, p.y - ny * half]);
  });
  g.beginPath();
  g.moveTo(top[0]![0], top[0]![1]);
  for (const [x, y] of top.slice(1)) g.lineTo(x, y);
  for (const [x, y] of bottom.reverse()) g.lineTo(x, y);
  g.closePath();
  g.fillStyle = withAlpha(color, 0.45);
  g.fill();
}

/** A row of spikes along a surface, pointing `dir` (-1 up, 1 down). For the card. */
function spikes(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, w: number, size: number, dir: -1 | 1): void {
  const n = Math.max(1, Math.round(w / size));
  const each = w / n;
  g.beginPath();
  for (let i = 0; i < n; i++) {
    g.moveTo(x + i * each, y);
    g.lineTo(x + (i + 0.5) * each, y + dir * size);
    g.lineTo(x + (i + 1) * each, y);
  }
  g.closePath();
  g.fillStyle = t['world-line'];
  g.fill();
  g.lineWidth = Math.max(2, t['outline-width']);
  g.strokeStyle = t.outline;
  g.stroke();
}

/** The library card: one runner on the floor, one mid-flip, one upside down over a gap. */
export function drawCard(g: CanvasRenderingContext2D, width: number, height: number, t: ThemeTokens): void {
  const ceiling = height * 0.2;
  const floor = height * 0.8;
  const line = Math.max(2, t['outline-width']) * (height / 360);
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
  // Rock above and below, with a gap in the floor.
  const gap = { from: width * 0.56, to: width * 0.74 };
  g.fillStyle = t['world-wall'];
  g.fillRect(0, 0, width, ceiling);
  g.fillRect(0, floor, gap.from, height - floor);
  g.fillRect(gap.to, floor, width - gap.to, height - floor);
  g.fillStyle = t['world-void'];
  g.fillRect(gap.from, floor, gap.to - gap.from, height - floor);
  g.fillStyle = t['world-wall-edge'];
  g.fillRect(0, ceiling - line, width, line * 2);
  g.fillRect(0, floor - line, gap.from, line * 2);
  g.fillRect(gap.to, floor - line, width - gap.to, line * 2);
  spikes(g, t, width * 0.76, ceiling + line, width * 0.08, height * 0.09, 1);

  const size = height * 0.3;
  const runners = [
    { color: 'clover', body: 'bean', face: 'beam', extra: 'cap', x: 0.22, y: floor - size * 0.42, upside: false, rot: 0 },
    { color: 'sky', body: 'round', face: 'wide', extra: 'none', x: 0.4, y: height * 0.5, upside: false, rot: -2.2 },
    { color: 'tangerine', body: 'drop', face: 'cheeky', extra: 'headphones', x: 0.64, y: ceiling + size * 0.42, upside: true, rot: 0 },
  ] as const;
  // The flipper's streak, rising from the floor behind it.
  drawStreak(
    g,
    [
      { x: width * 0.4 - size * 0.2, y: height * 0.5, k: 1 },
      { x: width * 0.35, y: height * 0.6, k: 0.75 },
      { x: width * 0.31, y: height * 0.68, k: 0.45 },
      { x: width * 0.28, y: floor - size * 0.3, k: 0 },
    ],
    t['world-line'],
    size * 0.45,
  );
  for (const r of runners) {
    drawAvatar(g, { color: r.color, body: r.body, face: r.face, extra: r.extra }, width * r.x, r.y, size, {
      expression: 'happy',
      rotation: r.upside ? Math.PI : r.rot,
      flip: r.upside,
    });
  }
}
