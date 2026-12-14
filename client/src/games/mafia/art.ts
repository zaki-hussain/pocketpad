// Mafia's TV scenery: the town square by day and by night, where the players
// sit, and the library card. Theme tokens only.

import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';

/** The circle of players: an ellipse round the middle of the stage, clear of the top corners. */
export const RING = { x: 960, y: 582, rx: 700, ry: 318 } as const;

export interface Seat {
  x: number;
  y: number;
}

/** Where `count` players sit, clockwise from the top. */
export function seatPositions(count: number): Seat[] {
  return Array.from({ length: count }, (_, i) => {
    const a = -Math.PI / 2 + (TAU * i) / Math.max(1, count);
    return { x: RING.x + Math.cos(a) * RING.rx, y: RING.y + Math.sin(a) * RING.ry };
  });
}

/** Avatar size for a circle of `count`: big in a small room, smaller when it is full. */
export function seatSize(count: number): number {
  return count <= 6 ? 150 : count <= 9 ? 132 : 116;
}

/** The cast in a row along the bottom, for the end replay. */
const LINEUP_Y = 900;
const lineupSpacing = (count: number): number => Math.min(200, 1680 / Math.max(1, count));

export function lineupPositions(count: number): Seat[] {
  const spacing = lineupSpacing(count);
  return Array.from({ length: count }, (_, i) => ({ x: RING.x + (i - (count - 1) / 2) * spacing, y: LINEUP_Y }));
}

export function lineupSize(count: number): number {
  return Math.min(seatSize(count), lineupSpacing(count) * 0.72);
}

/** A spot a fraction `k` of the way from a seat towards the middle. */
export function towardsMiddle(seat: Seat, k: number): Seat {
  return { x: seat.x + (RING.x - seat.x) * k, y: seat.y + (RING.y - seat.y) * k };
}

/** Fixed star positions, the same every frame. */
const STARS = Array.from({ length: 46 }, (_, i) => {
  const a = Math.sin(i * 12.9898) * 43758.5453;
  const b = Math.sin(i * 78.233) * 12543.123;
  return { x: (a - Math.floor(a)) * 1920, y: (b - Math.floor(b)) * 1080, r: 2 + (i % 3), phase: i * 0.7 };
});

const MOON = { x: 230, y: 190, r: 62 };

/**
 * The square by day (`night` 0) or by night (1), or a blend while the sun goes
 * down or comes up. `time` (ms) makes the stars twinkle.
 */
export function drawScene(g: CanvasRenderingContext2D, t: ThemeTokens, width: number, height: number, night: number, time: number): void {
  // Day: a warm square under a sun.
  if (night < 1) {
    g.fillStyle = t['world-ground'];
    g.fillRect(0, 0, width, height);
    drawSun(g, t, MOON.x, MOON.y, MOON.r, time);
  }
  // Night: the dark sky over it, with stars and the moon where the sun was.
  if (night > 0) {
    g.save();
    g.globalAlpha = night;
    const sky = g.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, t.bg);
    sky.addColorStop(1, t['bg-2']);
    g.fillStyle = sky;
    g.fillRect(0, 0, width, height);
    g.fillStyle = t['on-bg'];
    for (const s of STARS) {
      g.globalAlpha = night * (0.35 + 0.35 * Math.sin(time / 900 + s.phase));
      g.beginPath();
      g.arc(s.x, s.y, s.r, 0, TAU);
      g.fill();
    }
    g.globalAlpha = night;
    drawMoon(g, t, MOON.x, MOON.y, MOON.r);
    g.restore();
  }
  drawSquare(g, t, night);
}

/** The round square the players stand around. */
function drawSquare(g: CanvasRenderingContext2D, t: ThemeTokens, night: number): void {
  g.save();
  g.beginPath();
  g.ellipse(RING.x, RING.y + 12, RING.rx - 110, RING.ry - 70, 0, 0, TAU);
  g.fillStyle = t['world-ground-2'];
  g.globalAlpha = 1 - night * 0.82;
  g.fill();
  g.lineWidth = t['outline-width'] * 2;
  g.strokeStyle = t['world-line'];
  g.globalAlpha = 0.6 * (1 - night) + 0.18 * night;
  g.stroke();
  g.restore();
}

function drawSun(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number, time: number): void {
  g.save();
  g.translate(x, y);
  g.rotate(time / 12_000);
  g.strokeStyle = t.warn;
  g.lineWidth = r * 0.16;
  g.lineCap = 'round';
  for (let i = 0; i < 10; i++) {
    const a = (TAU * i) / 10;
    g.beginPath();
    g.moveTo(Math.cos(a) * r * 1.3, Math.sin(a) * r * 1.3);
    g.lineTo(Math.cos(a) * r * 1.62, Math.sin(a) * r * 1.62);
    g.stroke();
  }
  g.beginPath();
  g.arc(0, 0, r, 0, TAU);
  g.fillStyle = t.warn;
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t.outline;
  g.stroke();
  g.restore();
}

function drawMoon(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number): void {
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = t['on-bg'];
  g.fill();
  // The shadow side, in the sky's own colour, makes the crescent.
  g.beginPath();
  g.arc(x + r * 0.42, y - r * 0.22, r * 0.86, 0, TAU);
  g.fillStyle = t.bg;
  g.fill();
}

/** The library card (a wide strip): a sleeping town under the moon, and one pair of eyes open. */
export function drawCard(g: CanvasRenderingContext2D, width: number, height: number, t: ThemeTokens): void {
  const sky = g.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, t.bg);
  sky.addColorStop(1, t['bg-2']);
  g.fillStyle = sky;
  g.fillRect(0, 0, width, height);
  g.save();
  g.fillStyle = t['on-bg'];
  for (const s of STARS) {
    g.globalAlpha = 0.25 + 0.4 * ((s.phase * 7) % 1);
    g.beginPath();
    g.arc((s.x / 1920) * width, (s.y / 1080) * height, s.r * 0.6, 0, TAU);
    g.fill();
  }
  g.restore();
  drawMoon(g, t, height * 0.62, height * 0.42, height * 0.2);
  g.save();
  g.beginPath();
  g.ellipse(width * 0.6, height * 1.08, width * 0.38, height * 0.42, 0, 0, TAU);
  g.fillStyle = t['world-ground-2'];
  g.globalAlpha = 0.22;
  g.fill();
  g.restore();
  const sleepers = [
    { color: 'sky', body: 'round', face: 'dots', extra: 'none', open: false },
    { color: 'tangerine', body: 'bean', face: 'beam', extra: 'cap', open: false },
    { color: 'cherry', body: 'drop', face: 'cheeky', extra: 'none', open: true },
    { color: 'lime', body: 'round', face: 'wide', extra: 'none', open: false },
    { color: 'grape', body: 'bean', face: 'dots', extra: 'none', open: false },
  ] as const;
  const size = height * 0.6;
  sleepers.forEach((s, i) => {
    const x = width * (0.34 + i * 0.13);
    const y = height * (0.6 + (i % 2) * 0.06);
    drawAvatar(g, { color: s.color, body: s.body, face: s.face, extra: s.extra }, x, y, size, { expression: s.open ? 'idle' : 'asleep' });
  });
}
