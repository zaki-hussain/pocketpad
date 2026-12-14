// Flutter Rush's scenery: sky, hills, toy-block towers and the ground, drawn
// from theme tokens only. Shared by the game and its library card.

import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';

/** One block of a tower is this tall for a tower `TOWER_WIDTH` wide. */
export const TOWER_WIDTH = 150;
export const BLOCK_HEIGHT = 74;
/** The block that faces the gap sticks out this far on each side. */
export const CAP_OVERHANG = 12;

function block(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, w: number, h: number): void {
  const line = t['outline-width'] * 2;
  g.beginPath();
  g.roundRect(x + line / 2, y + line / 2, w - line, h - line, t['radius-s']);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  // A soft shine along the top edge, so the stack reads as separate toy blocks.
  g.beginPath();
  g.roundRect(x + line * 1.6, y + line * 1.4, w - line * 3.2, Math.min(h * 0.22, 14), t['radius-s'] / 2);
  g.fillStyle = t['world-ground-2'];
  g.globalAlpha *= 0.28;
  g.fill();
  g.globalAlpha /= 0.28;
}

/**
 * A tower of blocks between `top` and `bottom`. The block at the gap end
 * (`capAt`) is wider, like the lip of a pipe.
 */
export function drawTower(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, top: number, bottom: number, capAt: 'top' | 'bottom'): void {
  const height = bottom - top;
  if (height <= 0) return;
  const cap = Math.min(BLOCK_HEIGHT, height);
  const capY = capAt === 'top' ? top : bottom - cap;
  // Body blocks, laid from the cap outwards so a cut block lands at the screen edge.
  if (capAt === 'top') {
    for (let y = top + cap; y < bottom; y += BLOCK_HEIGHT) block(g, t, x, y, TOWER_WIDTH, Math.min(BLOCK_HEIGHT, bottom - y + BLOCK_HEIGHT * 0.2));
  } else {
    for (let y = bottom - cap - BLOCK_HEIGHT; y > top - BLOCK_HEIGHT; y -= BLOCK_HEIGHT) {
      const from = Math.max(y, top - BLOCK_HEIGHT * 0.2);
      block(g, t, x, from, TOWER_WIDTH, y + BLOCK_HEIGHT - from);
    }
  }
  block(g, t, x - CAP_OVERHANG, capY, TOWER_WIDTH + CAP_OVERHANG * 2, cap);
}

/** The sky and two layers of rolling hills, which drift at a fraction of `scroll`. */
export function drawSky(g: CanvasRenderingContext2D, t: ThemeTokens, width: number, ground: number, scroll: number): void {
  g.fillStyle = t['world-ground'];
  g.fillRect(0, 0, width, ground);
  g.fillStyle = t['world-ground-2'];
  for (const [speed, radius, spacing, rise] of [
    [0.12, 300, 560, 0.55],
    [0.3, 190, 380, 0.3],
  ] as const) {
    const offset = (scroll * speed) % spacing;
    g.globalAlpha = speed < 0.2 ? 0.55 : 1;
    for (let x = -offset - radius; x < width + radius; x += spacing) {
      g.beginPath();
      g.arc(x, ground + radius * (1 - rise), radius, Math.PI, 0);
      g.fill();
    }
  }
  g.globalAlpha = 1;
}

/** The ground band from `top` to `bottom`, with stripes that move with the towers. */
export function drawGround(g: CanvasRenderingContext2D, t: ThemeTokens, width: number, top: number, bottom: number, scroll: number): void {
  const line = t['outline-width'] * 2;
  g.fillStyle = t['world-wall'];
  g.fillRect(0, top, width, bottom - top);
  g.save();
  g.beginPath();
  g.rect(0, top, width, bottom - top);
  g.clip();
  g.fillStyle = t['world-wall-edge'];
  const step = 90;
  const offset = scroll % step;
  for (let x = -offset - step; x < width + step; x += step) {
    g.beginPath();
    g.moveTo(x, bottom);
    g.lineTo(x + 40, top + line);
    g.lineTo(x + 76, top + line);
    g.lineTo(x + 36, bottom);
    g.closePath();
    g.fill();
  }
  g.restore();
  g.fillStyle = t['world-wall-edge'];
  g.fillRect(0, top, width, line * 1.5);
}

/** The library card: three flyers threading a gap. */
export function drawCard(g: CanvasRenderingContext2D, width: number, height: number, t: ThemeTokens): void {
  const ground = height * 0.84;
  drawSky(g, t, width, ground, 140);
  g.save();
  const k = height / 640;
  g.scale(k, k);
  const W = width / k;
  const G = ground / k;
  drawTower(g, t, W * 0.6, -20, 150, 'bottom');
  drawTower(g, t, W * 0.6, 420, G, 'top');
  const flyers = [
    { color: 'tangerine', body: 'round', face: 'beam', accessory: 'propeller', x: 0.42, y: 300 },
    { color: 'sky', body: 'drop', face: 'wide', accessory: 'none', x: 0.27, y: 210 },
    { color: 'lime', body: 'bean', face: 'cheeky', accessory: 'cap', x: 0.13, y: 380 },
  ] as const;
  for (const f of flyers) {
    for (let i = 1; i <= 5; i++) {
      g.beginPath();
      g.arc(W * f.x - 70 - i * 46, f.y + i * 7, 22 - i * 3, 0, Math.PI * 2);
      g.fillStyle = t['world-ground-2'];
      g.fill();
    }
    drawAvatar(g, { color: f.color, body: f.body, face: f.face, accessory: f.accessory }, W * f.x, f.y, 190, { expression: 'happy', rotation: -0.15 });
  }
  g.restore();
  drawGround(g, t, width, ground, height, 140);
}

/** A point on a trail: `k` is 1 where it leaves the flyer and falls to 0 at its end. */
export interface StreakPoint {
  x: number;
  y: number;
  k: number;
}

/** A player colour (`#rrggbb`) with some see-through. */
function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1]!, 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/**
 * A flyer's trail: one smooth streak through `points`, newest first. It is
 * `width` wide at the flyer and thins and fades to nothing at its end.
 */
export function drawStreak(g: CanvasRenderingContext2D, points: readonly StreakPoint[], color: string, width: number): void {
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
  const head = points[0]!;
  const tail = points[points.length - 1]!;
  g.beginPath();
  g.moveTo(top[0]![0], top[0]![1]);
  for (const [x, y] of top.slice(1)) g.lineTo(x, y);
  for (const [x, y] of bottom.reverse()) g.lineTo(x, y);
  g.closePath();
  if (Math.abs(head.x - tail.x) < 1) {
    // Not moving sideways (the world is still): no direction to fade along.
    g.fillStyle = withAlpha(color, 0.3);
  } else {
    const fade = g.createLinearGradient(head.x, 0, tail.x, 0);
    fade.addColorStop(0, withAlpha(color, 0.55));
    fade.addColorStop(1, withAlpha(color, 0));
    g.fillStyle = fade;
  }
  g.fill();
}
