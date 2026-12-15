// Swing Rush's circus, drawn from theme tokens only: the tent's back wall and
// roof, rings on chains, stars, the safety net, the curtain, and the effects
// in a player's colour (rope, streak, sparkle, pop). The kit draws the bricks,
// planks and movers. Shared by the game and its library card. Lines the theme
// styles (outlines, chains, the net) go by its `outline-width`.

import type { ThemeTokens } from '../../../../shared/theme.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { TAU } from '../../sdk/helpers.ts';
import { playerColor } from '../../../../shared/palette.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { NET_Y } from './rules.ts';

export const RING_RADIUS = 21;

/** The tent's back wall: broad panels that drift by slower than the course. Stage coordinates. */
export function drawTentWall(g: CanvasRenderingContext2D, t: ThemeTokens, viewport: Rect, scrollX: number): void {
  const panel = 240;
  const shift = -((scrollX * 0.3) % (panel * 2));
  g.save();
  g.beginPath();
  g.rect(viewport.x, viewport.y, viewport.w, viewport.h);
  g.clip();
  g.fillStyle = t['world-ground-2'];
  g.globalAlpha = 0.35;
  for (let x = viewport.x + shift - panel * 2; x < viewport.x + viewport.w + panel; x += panel * 2) {
    // Each panel bellies out a little at the bottom, like hanging canvas.
    g.beginPath();
    g.moveTo(x, viewport.y);
    g.lineTo(x + panel, viewport.y);
    g.quadraticCurveTo(x + panel + 18, viewport.y + viewport.h * 0.6, x + panel, viewport.y + viewport.h);
    g.lineTo(x, viewport.y + viewport.h);
    g.quadraticCurveTo(x + 18, viewport.y + viewport.h * 0.6, x, viewport.y);
    g.fill();
  }
  g.restore();
}

/**
 * One cell of the tent roof: stripes by column, and a scalloped edge along
 * the bottom of the lowest cell. World coordinates.
 */
export function drawRoofCell(g: CanvasRenderingContext2D, t: ThemeTokens, cell: Rect, col: number, lowest: boolean): void {
  const fill = col % 2 === 0 ? t['world-wall'] : t['world-wall-edge'];
  g.fillStyle = fill;
  // A pixel over into the next cell, so no seam shows when the stage is scaled down.
  g.fillRect(cell.x, cell.y, cell.w + 1, cell.h + 1);
  if (!lowest) return;
  const r = cell.w / 2;
  g.beginPath();
  g.moveTo(cell.x, cell.y + cell.h - 1);
  g.arc(cell.x + r, cell.y + cell.h - 1, r, 0, Math.PI);
  g.closePath();
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.beginPath();
  g.arc(cell.x + r, cell.y + cell.h - 1, r, 0, Math.PI);
  g.stroke();
}

/** A chain from the roof down to a ring. World coordinates. */
export function drawChain(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, top: number, ringY: number): void {
  const bottom = ringY - RING_RADIUS;
  if (bottom <= top) return;
  g.save();
  g.strokeStyle = t['world-line'];
  g.lineWidth = t['outline-width'] * 2;
  g.lineCap = 'round';
  g.setLineDash([9, 7]);
  g.beginPath();
  g.moveTo(x, top);
  g.lineTo(x, bottom);
  g.stroke();
  g.restore();
}

/** A ring to grab. `glow` (0..1) lights it while someone holds it. World coordinates. */
export function drawRing(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, glow = 0): void {
  const band = 7 + glow * 3;
  g.lineCap = 'round';
  g.beginPath();
  g.arc(x, y, RING_RADIUS, 0, TAU);
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = band + t['outline-width'] * 2;
  g.stroke();
  g.strokeStyle = t['world-item'];
  g.lineWidth = band;
  g.stroke();
}

function starPath(g: CanvasRenderingContext2D, x: number, y: number, r: number, turn: number): void {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = turn - Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.48;
    if (i === 0) g.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    else g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
}

/** A star on a great release's arc. World coordinates. */
export function drawStar(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number, turn: number): void {
  starPath(g, x, y, r, turn);
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineJoin = 'round';
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
}

/** The safety net across [x0, x1], and the drop under it. World coordinates. */
export function drawNet(g: CanvasRenderingContext2D, t: ThemeTokens, x0: number, x1: number, bottom: number): void {
  g.fillStyle = t['world-void'];
  g.fillRect(x0, NET_Y + 12, x1 - x0, bottom - NET_Y);
  const cell = 34;
  const depth = 38;
  const start = Math.floor(x0 / cell) * cell - cell;
  g.save();
  g.strokeStyle = t['world-line'];
  g.lineWidth = t['outline-width'];
  g.globalAlpha = 0.85;
  g.beginPath();
  for (let x = start; x < x1 + cell; x += cell) {
    g.moveTo(x, NET_Y);
    g.lineTo(x + depth, NET_Y + depth);
    g.moveTo(x + depth, NET_Y);
    g.lineTo(x, NET_Y + depth);
  }
  g.stroke();
  g.globalAlpha = 1;
  g.lineWidth = t['outline-width'] * 2;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(x0, NET_Y);
  g.lineTo(x1, NET_Y);
  g.moveTo(x0, NET_Y + depth);
  g.lineTo(x1, NET_Y + depth);
  g.stroke();
  g.restore();
}

/**
 * The curtain sweeping in from the left of the view, its edge at stage x
 * `edge`, `width` deep (the cloth runs on off the left), folds rippling. Stage
 * coordinates.
 */
export function drawCurtain(g: CanvasRenderingContext2D, t: ThemeTokens, viewport: Rect, edge: number, width: number, timeMs: number): void {
  if (edge < viewport.x - 40) return;
  const x = viewport.x - 20;
  const top = viewport.y;
  const bottom = viewport.y + viewport.h;
  g.save();
  g.beginPath();
  g.rect(viewport.x, viewport.y, viewport.w, viewport.h);
  g.clip();
  // A soft shadow it throws onto the ring.
  g.fillStyle = t['world-shadow'];
  g.globalAlpha = 0.45;
  g.fillRect(edge, top, 26, bottom - top);
  g.globalAlpha = 1;
  // The cloth, its edge rippling.
  g.beginPath();
  g.moveTo(x, top);
  g.lineTo(edge, top);
  const waves = 9;
  for (let i = 0; i <= waves; i++) {
    const y = top + ((bottom - top) * i) / waves;
    const wobble = Math.sin(timeMs / 260 + i * 1.3) * 7;
    g.lineTo(edge + wobble, y);
  }
  g.lineTo(x, bottom);
  g.closePath();
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
  // Folds, the band's width apart.
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = t['outline-width'] * 2.5;
  g.lineCap = 'round';
  for (let i = 0; edge - width * (0.32 + i * 0.4) > x; i++) {
    const fx = edge - width * (0.32 + i * 0.4);
    g.beginPath();
    g.moveTo(fx, top);
    g.lineTo(fx + Math.sin(timeMs / 330 + i * 1.9) * 4, bottom);
    g.stroke();
  }
  g.restore();
}

/** A rope in a player's colour, from their hands to the ring. World coordinates. */
export function drawRope(g: CanvasRenderingContext2D, base: string, dark: string, x0: number, y0: number, x1: number, y1: number): void {
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.strokeStyle = dark;
  g.lineWidth = 10;
  g.stroke();
  g.strokeStyle = base;
  g.lineWidth = 5;
  g.stroke();
}

/** A rope flicked out at nothing: a short stub towards up-ahead, `k` 0..1 through its life. */
export function drawWhiff(g: CanvasRenderingContext2D, base: string, x: number, y: number, k: number): void {
  const len = 70 * Math.sin(Math.PI * Math.min(1, k));
  g.save();
  g.globalAlpha = 0.8;
  g.lineCap = 'round';
  g.strokeStyle = base;
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x + len * 0.45, y - len);
  g.stroke();
  g.restore();
}

export interface StreakPoint {
  x: number;
  y: number;
  /** 1 where it leaves the flyer, falling to 0 at its end. */
  k: number;
}

/** A flyer's streak: one tapering, fading line in their colour. World coordinates. */
export function drawStreak(g: CanvasRenderingContext2D, color: string, points: readonly StreakPoint[], width: number): void {
  if (points.length < 2) return;
  g.save();
  g.lineCap = 'round';
  g.strokeStyle = color;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const k = (a.k + b.k) / 2;
    if (k <= 0) continue;
    g.globalAlpha = 0.55 * k;
    g.lineWidth = Math.max(2, width * k);
    g.beginPath();
    g.moveTo(a.x, a.y);
    g.lineTo(b.x, b.y);
    g.stroke();
  }
  g.restore();
}

/** A great release: rays bursting out in the player's colour; `k` 0..1 through its life. */
export function drawSparkle(g: CanvasRenderingContext2D, color: string, outline: string, x: number, y: number, k: number): void {
  if (k < 0 || k > 1) return;
  g.save();
  g.globalAlpha = 1 - k;
  for (let i = 0; i < 8; i++) {
    const a = (i * TAU) / 8 + 0.2;
    const r0 = 30 + 40 * k;
    const r1 = r0 + 22 * (1 - k) + 6;
    starPath(g, x + Math.cos(a) * r1, y + Math.sin(a) * r1, 11 * (1 - k * 0.5), a);
    g.fillStyle = color;
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = outline;
    g.stroke();
  }
  g.restore();
}

/** A star taken: a ring popping out in the player's colour; `k` 0..1. */
export function drawPop(g: CanvasRenderingContext2D, color: string, x: number, y: number, k: number): void {
  if (k < 0 || k > 1) return;
  g.save();
  g.globalAlpha = 1 - k;
  g.strokeStyle = color;
  g.lineWidth = 8 * (1 - k) + 2;
  g.beginPath();
  g.arc(x, y, 20 + 46 * k, 0, TAU);
  g.stroke();
  g.restore();
}

/**
 * The library card (a wide strip, 776 by 184): the tent roof, rings on chains,
 * one acrobat swinging and one flying off with a streak, a star, the net.
 */
export function drawCard(g: CanvasRenderingContext2D, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
  g.save();
  const k = height / 184;
  g.scale(k, k);
  const W = width / k;
  drawTentWall(g, t, { x: 0, y: 0, w: W, h: 184 }, 0);
  const cell = 40;
  for (let col = 0; col * cell < W; col++) drawRoofCell(g, t, { x: col * cell, y: -14, w: cell, h: cell }, col, true);
  g.save();
  g.translate(0, 168 - NET_Y);
  drawNet(g, t, 0, W, NET_Y + 60);
  g.restore();
  const roofBottom = 26;
  const rings = [
    { x: W * 0.17, y: 62 },
    { x: W * 0.53, y: 50 },
    { x: W * 0.88, y: 66 },
  ];
  for (const r of rings) {
    drawChain(g, t, r.x, roofBottom, r.y);
    drawRing(g, t, r.x, r.y);
  }
  drawStar(g, t, W * 0.73, 96, 17, 0.2);
  // One swinging up from the middle ring, one flying off the first.
  const size = 104;
  const swing = { x: rings[1]!.x + 70, y: 118 };
  const turn = Math.atan2(rings[1]!.x - swing.x, -(rings[1]!.y - swing.y));
  const sky = playerColor('sky');
  drawRope(g, sky.base, sky.dark, swing.x + Math.sin(turn) * size * 0.4, swing.y - Math.cos(turn) * size * 0.4, rings[1]!.x, rings[1]!.y);
  drawAvatar(g, { color: 'sky', body: 'round', face: 'beam', extra: 'cap' }, swing.x, swing.y, size, { expression: 'happy', rotation: turn });
  const fly = { x: W * 0.33, y: 92 };
  drawStreak(
    g,
    playerColor('tangerine').base,
    [0, 1, 2, 3, 4, 5].map((i) => ({ x: fly.x - 36 - i * 26, y: fly.y + 14 + i * i * 2.4, k: 1 - i / 5 })),
    20,
  );
  drawAvatar(g, { color: 'tangerine', body: 'bean', face: 'wide', extra: 'bow' }, fly.x, fly.y, size * 0.92, { expression: 'happy', rotation: 0.35 });
  g.restore();
}
