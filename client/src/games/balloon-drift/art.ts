// Balloon Drift's art: the balloon (envelope, ropes, basket), birds, spike
// balls, stars, the thorn row, the progress rail and the library card. Every
// colour is a theme token or a player's ramp; nothing is fixed.

import type { PlayerColor } from '../../../../shared/palette.ts';
import { playerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';
import { BODY_H } from './rules.ts';

// The balloon is laid out for a box 150 tall and drawn scaled to the real box.
const LAYOUT_H = 150;
/** Where the rider sits below the box's centre, and how big it is drawn, before scaling. */
export const RIDER_DY = 42;
export const RIDER_SIZE = 58;
/** How much bigger than its layout a balloon is drawn. */
export const BALLOON_SCALE = BODY_H / LAYOUT_H;
/** The envelope's half-width and half-height, and its centre above the box's centre. */
const ENV_RX = 44;
const ENV_RY = 48;
const ENV_DY = -27;

function line(t: ThemeTokens, k = 1): number {
  return Math.max(2, t['outline-width'] * k);
}

/** The envelope's outline: round on top, narrowing to its mouth. */
function envelopePath(g: CanvasRenderingContext2D, x: number, y: number): void {
  const cy = y + ENV_DY;
  g.beginPath();
  g.moveTo(x - 13, y + 21);
  g.bezierCurveTo(x - 30, y + 6, x - ENV_RX, cy + 22, x - ENV_RX, cy);
  g.ellipse(x, cy, ENV_RX, ENV_RY, 0, Math.PI, TAU);
  g.bezierCurveTo(x + ENV_RX, cy + 22, x + 30, y + 6, x + 13, y + 21);
  g.closePath();
}

/** The envelope in the player's colour, with its seams and a shine; `flame` 0..1 lights it from below. */
export function drawEnvelope(g: CanvasRenderingContext2D, t: ThemeTokens, color: PlayerColor, x: number, y: number, flame = 0): void {
  const cy = y + ENV_DY;
  envelopePath(g, x, y);
  g.fillStyle = color.base;
  g.fill();
  g.save();
  envelopePath(g, x, y);
  g.clip();
  // A light middle gore and two seams either side.
  g.beginPath();
  g.ellipse(x, cy, ENV_RX * 0.24, ENV_RY + 6, 0, 0, TAU);
  g.fillStyle = color.light;
  g.globalAlpha = 0.7;
  g.fill();
  g.globalAlpha = 1;
  g.lineWidth = line(t, 0.8);
  g.strokeStyle = color.dark;
  for (const k of [0.6, 0.24]) {
    g.beginPath();
    g.ellipse(x, cy, ENV_RX * k, ENV_RY + 6, 0, 0, TAU);
    g.stroke();
  }
  // The shine.
  g.beginPath();
  g.ellipse(x - ENV_RX * 0.45, cy - ENV_RY * 0.45, 8, 13, -0.5, 0, TAU);
  g.fillStyle = color.light;
  g.globalAlpha = 0.55;
  g.fill();
  g.globalAlpha = 1;
  if (flame > 0) {
    // The burner's glow inside the mouth.
    g.beginPath();
    g.ellipse(x, y + 18, 30, 44 * flame + 10, 0, 0, TAU);
    g.fillStyle = t.warn;
    g.globalAlpha = 0.6 * flame;
    g.fill();
    g.globalAlpha = 1;
  }
  g.restore();
  envelopePath(g, x, y);
  g.lineWidth = line(t, 1.1);
  g.strokeStyle = color.dark;
  g.stroke();
  // The skirt at the mouth.
  g.beginPath();
  g.moveTo(x - 13, y + 19);
  g.lineTo(x + 13, y + 19);
  g.lineTo(x + 10, y + 27);
  g.lineTo(x - 10, y + 27);
  g.closePath();
  g.fillStyle = color.dark;
  g.fill();
}

/**
 * A Puff's flame: a tongue of fire from the mouth up into the envelope, `k`
 * 0..1. Drawn over the rider, whose head sits in the mouth, so it shows.
 */
export function drawFlame(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, k: number): void {
  if (k <= 0) return;
  const h = 26 + 44 * k;
  const w = 9 + 5 * k;
  const by = y + 24;
  g.save();
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(x - w, by);
  g.quadraticCurveTo(x - w * 1.3, by - h * 0.5, x, by - h);
  g.quadraticCurveTo(x + w * 1.3, by - h * 0.5, x + w, by);
  g.quadraticCurveTo(x, by + 7, x - w, by);
  g.closePath();
  g.fillStyle = t.warn;
  g.fill();
  g.lineWidth = line(t, 0.7);
  g.strokeStyle = t.outline;
  g.stroke();
  g.beginPath();
  g.moveTo(x - w * 0.45, by);
  g.quadraticCurveTo(x - w * 0.6, by - h * 0.35, x, by - h * 0.6);
  g.quadraticCurveTo(x + w * 0.6, by - h * 0.35, x + w * 0.45, by);
  g.closePath();
  g.fillStyle = t['world-item'];
  g.fill();
  g.restore();
}

/** The ropes from the mouth to the basket. `slack` 0..1 lets them dangle (a falling basket). */
export function drawRopes(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, slack = 0): void {
  g.lineWidth = line(t, 0.7);
  g.strokeStyle = t.outline;
  g.beginPath();
  for (const s of [-1, 1]) {
    const top = { x: x + s * 12, y: y + 27 - slack * 40 };
    const end = { x: x + s * 22, y: y + 52 };
    g.moveTo(end.x, end.y);
    g.quadraticCurveTo(x + s * (17 + slack * 18), (top.y + end.y) / 2, top.x + s * slack * 16, top.y);
  }
  g.stroke();
}

/** The basket's front, drawn over the rider's legs. */
export function drawBasket(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number): void {
  const top = y + 50;
  const h = LAYOUT_H / 2 - 50;
  g.beginPath();
  g.roundRect(x - 27, top, 54, h, t['radius-s'] / 2);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = line(t);
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  // Wicker: a rim and two weave lines.
  g.lineWidth = line(t, 0.6);
  g.beginPath();
  g.moveTo(x - 27, top + 6);
  g.lineTo(x + 27, top + 6);
  for (const k of [-9, 9]) {
    g.moveTo(x + k, top + 6);
    g.lineTo(x + k, top + h);
  }
  g.stroke();
}

/**
 * A whole balloon centred on its box at (x, y): envelope, ropes, the rider
 * (drawn by `rider` at the point and size it is given) and the basket's front.
 */
export function drawBalloon(
  g: CanvasRenderingContext2D,
  t: ThemeTokens,
  color: PlayerColor,
  x: number,
  y: number,
  rider: (x: number, y: number, size: number) => void,
  options: { flame?: number; alpha?: number } = {},
): void {
  const alpha = options.alpha ?? 1;
  const flame = options.flame ?? 0;
  g.save();
  g.globalAlpha *= alpha;
  g.translate(x, y);
  g.scale(BALLOON_SCALE, BALLOON_SCALE);
  drawRopes(g, t, 0, 0);
  drawEnvelope(g, t, color, 0, 0, flame);
  rider(0, RIDER_DY, RIDER_SIZE);
  drawFlame(g, t, 0, 0, flame);
  drawBasket(g, t, 0, 0);
  g.restore();
}

/** A popped balloon's basket and rider tumbling down, the ropes trailing. */
export function drawFalling(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, spin: number, rider: (x: number, y: number, size: number) => void): void {
  g.save();
  g.translate(x, y);
  g.scale(BALLOON_SCALE, BALLOON_SCALE);
  g.translate(0, RIDER_DY);
  g.rotate(spin);
  g.translate(0, -RIDER_DY);
  drawRopes(g, t, 0, 0, 1);
  rider(0, RIDER_DY, RIDER_SIZE);
  drawBasket(g, t, 0, 0);
  g.restore();
}

/** Scraps of a burst envelope. */
export interface Scrap {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number;
  size: number;
}

export function drawScrap(g: CanvasRenderingContext2D, t: ThemeTokens, color: PlayerColor, s: Scrap, angle: number, alpha: number): void {
  g.save();
  g.globalAlpha = alpha;
  g.translate(s.x, s.y);
  g.rotate(angle);
  g.beginPath();
  g.moveTo(-s.size, -s.size * 0.6);
  g.lineTo(s.size, -s.size * 0.2);
  g.lineTo(-s.size * 0.2, s.size * 0.8);
  g.closePath();
  g.fillStyle = color.base;
  g.fill();
  g.lineWidth = line(t, 0.6);
  g.strokeStyle = color.dark;
  g.stroke();
  g.restore();
}

/** A bird facing `dir`, wings at `flap` (radians of the beat). About 64 across. */
export function drawBird(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, dir: 1 | -1, flap: number): void {
  const w = line(t, 0.8);
  g.save();
  g.translate(x, y);
  g.scale(dir, 1);
  // A pale halo round the whole bird: nothing on a light sky, an edge on a dark one.
  g.beginPath();
  g.moveTo(-22, -2);
  g.lineTo(-36, -10);
  g.lineTo(-34, 8);
  g.closePath();
  g.ellipse(-2, 2, 26, 15, 0, 0, TAU);
  g.moveTo(32, -7);
  g.arc(20, -7, 12, 0, TAU);
  g.moveTo(29, -11);
  g.lineTo(44, -5);
  g.lineTo(29, -1);
  g.lineJoin = 'round';
  g.lineWidth = w + 8;
  g.strokeStyle = t['world-item'];
  g.stroke();
  // Tail.
  g.beginPath();
  g.moveTo(-22, -2);
  g.lineTo(-36, -10);
  g.lineTo(-34, 8);
  g.closePath();
  g.fillStyle = t['world-wall-edge'];
  g.fill();
  g.lineWidth = w;
  g.strokeStyle = t.outline;
  g.stroke();
  // Body and head.
  g.beginPath();
  g.ellipse(-2, 2, 26, 15, 0, 0, TAU);
  g.fillStyle = t['world-wall-edge'];
  g.fill();
  g.stroke();
  g.beginPath();
  g.arc(20, -7, 12, 0, TAU);
  g.fill();
  g.stroke();
  // Beak.
  g.beginPath();
  g.moveTo(29, -11);
  g.lineTo(44, -5);
  g.lineTo(29, -1);
  g.closePath();
  g.fillStyle = t['world-void'];
  g.fill();
  g.stroke();
  // Eye.
  g.beginPath();
  g.arc(22, -10, 4, 0, TAU);
  g.fillStyle = t['world-bg'];
  g.fill();
  g.beginPath();
  g.arc(23, -10, 2, 0, TAU);
  g.fillStyle = t.outline;
  g.fill();
  // Wing, flapping.
  const lift = Math.sin(flap);
  g.beginPath();
  g.moveTo(-12, -4);
  g.quadraticCurveTo(-6, -4 - 30 * lift, 8, -6 - 26 * lift);
  g.quadraticCurveTo(6, -2, -12, -4);
  g.closePath();
  g.fillStyle = t['world-wall'];
  g.fill();
  g.stroke();
  g.restore();
}

/** A spike ball, `r` to the tips of its spikes, turned by `spin`. */
export function drawSpikeBall(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number, spin: number): void {
  const inner = r * 0.62;
  g.save();
  g.lineJoin = 'round';
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = spin + (i / 10) * TAU;
    const b = spin + ((i + 0.5) / 10) * TAU;
    g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    g.lineTo(x + Math.cos(b) * inner, y + Math.sin(b) * inner);
  }
  g.closePath();
  // The spikes in world-item, as the shaft's spike tiles are drawn: they read on any sky.
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineWidth = line(t, 0.9);
  g.strokeStyle = t.outline;
  g.stroke();
  g.beginPath();
  g.arc(x, y, inner * 0.92, 0, TAU);
  g.fillStyle = t['world-void'];
  g.fill();
  g.stroke();
  g.beginPath();
  g.arc(x - inner * 0.3, y - inner * 0.3, inner * 0.22, 0, TAU);
  g.fillStyle = t['world-bg'];
  g.globalAlpha = 0.5;
  g.fill();
  g.restore();
}

/** A five-pointed star pickup. */
export function drawStar(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, r: number, turn = 0): void {
  g.save();
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = turn - Math.PI / 2 + (i / 10) * TAU;
    const k = i % 2 === 0 ? r : r * 0.46;
    g.lineTo(x + Math.cos(a) * k, y + Math.sin(a) * k);
  }
  g.closePath();
  g.fillStyle = t.warn;
  g.fill();
  g.lineWidth = line(t, 1.1);
  g.strokeStyle = t.outline;
  g.lineJoin = 'round';
  g.stroke();
  // A light heart, so it shines on any sky.
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = turn - Math.PI / 2 + (i / 10) * TAU;
    const k = i % 2 === 0 ? r * 0.45 : r * 0.21;
    g.lineTo(x + Math.cos(a) * k, y - r * 0.06 + Math.sin(a) * k);
  }
  g.closePath();
  g.fillStyle = t['world-item'];
  g.globalAlpha *= 0.85;
  g.fill();
  g.restore();
}

/** The thorn row along the bottom of the view, tips at `tipY`, from x0 to x1, down to `bottom`. Stage coordinates. */
export function drawThorns(g: CanvasRenderingContext2D, t: ThemeTokens, x0: number, x1: number, tipY: number, bottom: number, shift: number): void {
  const base = tipY + (bottom - tipY) * 0.5;
  g.save();
  g.fillStyle = t['world-wall-edge'];
  g.fillRect(x0, base, x1 - x0, bottom - base);
  const step = 46;
  g.beginPath();
  const start = x0 - step + (((shift % step) + step) % step);
  for (let x = start, i = 0; x < x1 + step; x += step, i++) {
    const tall = i % 2 === 0 ? 1 : 0.7;
    g.moveTo(x - step * 0.55, base + 6);
    g.lineTo(x, base - (base - tipY) * tall);
    g.lineTo(x + step * 0.55, base + 6);
  }
  g.fillStyle = t['world-void'];
  g.fill();
  g.lineWidth = line(t, 0.9);
  g.strokeStyle = t.outline;
  g.lineJoin = 'round';
  g.stroke();
  g.beginPath();
  g.moveTo(x0, base + 6);
  g.lineTo(x1, base + 6);
  g.stroke();
  g.restore();
}

/** A dotted line across the shaft between two sections. World coordinates. */
export function drawSectionLine(g: CanvasRenderingContext2D, t: ThemeTokens, x0: number, x1: number, y: number): void {
  // A row of dots, so it never reads as the kit's wind streaks.
  g.save();
  g.fillStyle = t['world-line'];
  g.globalAlpha = 0.6;
  const gap = 34;
  const n = Math.floor((x1 - x0) / gap);
  const start = x0 + (x1 - x0 - n * gap) / 2;
  for (let i = 0; i <= n; i++) {
    g.beginPath();
    g.arc(start + i * gap, y, 4.5, 0, TAU);
    g.fill();
  }
  g.restore();
}

/** The finish: a line of pennants across the shaft. World coordinates. */
export function drawFinish(g: CanvasRenderingContext2D, t: ThemeTokens, x0: number, x1: number, y: number, wave: number): void {
  g.lineWidth = line(t, 0.9);
  g.strokeStyle = t.outline;
  g.beginPath();
  g.moveTo(x0, y);
  g.lineTo(x1, y);
  g.stroke();
  const step = 64;
  for (let x = x0 + step / 2, i = 0; x < x1; x += step, i++) {
    const sway = Math.sin(wave + i * 0.8) * 4;
    g.beginPath();
    g.moveTo(x - 20, y);
    g.lineTo(x + 20, y);
    g.lineTo(x + sway, y + 34);
    g.closePath();
    g.fillStyle = i % 2 === 0 ? t['world-item'] : t['world-line'];
    g.fill();
    g.stroke();
  }
}

/**
 * The progress rail: a line from `bottom` up to a flag at `top`, ticks at each
 * section (fractions 0..1 from the bottom), and a marker at `progress`. Stage coordinates.
 */
export function drawRail(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, top: number, bottom: number, ticks: readonly number[], progress: number): void {
  const at = (k: number): number => bottom - (bottom - top) * k;
  g.save();
  g.lineCap = 'round';
  g.lineWidth = 10;
  g.strokeStyle = t['world-shadow'];
  g.beginPath();
  g.moveTo(x, bottom);
  g.lineTo(x, top);
  g.stroke();
  g.lineWidth = 6;
  g.strokeStyle = t['world-line'];
  g.beginPath();
  g.moveTo(x, bottom);
  g.lineTo(x, at(progress));
  g.stroke();
  g.lineWidth = line(t, 0.8);
  g.strokeStyle = t['world-line'];
  for (const k of ticks) {
    g.beginPath();
    g.moveTo(x - 11, at(k));
    g.lineTo(x + 11, at(k));
    g.stroke();
  }
  // The flag at the top.
  g.lineWidth = line(t, 0.9);
  g.strokeStyle = t.outline;
  g.beginPath();
  g.moveTo(x, top);
  g.lineTo(x, top - 46);
  g.stroke();
  g.beginPath();
  g.moveTo(x, top - 46);
  g.lineTo(x + 30, top - 36);
  g.lineTo(x, top - 26);
  g.closePath();
  g.fillStyle = t['world-item'];
  g.fill();
  g.stroke();
  // The marker: a little balloon.
  const y = at(progress);
  g.beginPath();
  g.ellipse(x, y - 4, 13, 15, 0, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
  g.stroke();
  g.beginPath();
  g.roundRect(x - 6, y + 13, 12, 8, 2);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.stroke();
  g.restore();
}

/** Rock walls for the card: a filled band with an edge facing the shaft. */
function cardWall(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, w: number, h: number, edgeAt: number): void {
  g.fillStyle = t['world-wall'];
  g.fillRect(x, 0, w, h);
  g.fillStyle = t['world-wall-edge'];
  g.fillRect(edgeAt - 4, 0, 8, h);
}

/** The library card (a wide strip): three balloons rising past a spiked ledge and a bird, in the game's sky. */
export function drawCard(g: CanvasRenderingContext2D, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-ground'];
  g.fillRect(0, 0, width, height);
  g.save();
  // Laid out 220 units tall, as wide as the card is.
  const H = 220;
  const k = height / H;
  g.scale(k, k);
  const W = width / k;
  // Clouds far behind.
  g.fillStyle = t['world-ground-2'];
  for (const [cx, cy, r] of [
    [W * 0.25, 64, 30],
    [W * 0.29, 56, 24],
    [W * 0.58, 176, 34],
    [W * 0.53, 182, 24],
    [W * 0.86, 120, 26],
  ] as const) {
    g.beginPath();
    g.arc(cx, cy, r, 0, TAU);
    g.fill();
  }
  const wall = 30;
  cardWall(g, t, 0, wall, H, wall);
  cardWall(g, t, W - wall, wall, H, W - wall);
  // A ledge from the right wall with spikes underneath.
  const ledgeX = W * 0.66;
  const ledgeH = 26;
  g.fillStyle = t['world-wall'];
  g.fillRect(ledgeX, 0, W - wall - ledgeX + 2, ledgeH);
  g.fillStyle = t['world-wall-edge'];
  g.fillRect(ledgeX, 0, 6, ledgeH);
  g.beginPath();
  for (let x = ledgeX + 4; x < W - wall - 8; x += 24) {
    g.moveTo(x, ledgeH);
    g.lineTo(x + 12, ledgeH + 20);
    g.lineTo(x + 24, ledgeH);
  }
  g.fillStyle = t['world-void'];
  g.fill();
  g.lineWidth = line(t, 0.8);
  g.strokeStyle = t.outline;
  g.stroke();
  drawStar(g, t, W * 0.47, 52, 18, 0.2);
  drawBird(g, t, W * 0.8, 112, -1, 0.75);
  const riders = [
    { color: 'cherry', body: 'round', face: 'beam', extra: 'none', x: 0.16, y: 116, s: 1 },
    { color: 'sky', body: 'drop', face: 'wide', extra: 'cap', x: 0.35, y: 140, s: 0.86 },
    { color: 'honey', body: 'bean', face: 'cheeky', extra: 'none', x: 0.62, y: 150, s: 0.78 },
  ] as const;
  for (const r of riders) {
    g.save();
    const x = W * r.x;
    g.translate(x, r.y);
    g.scale(r.s, r.s);
    g.translate(-x, -r.y);
    drawBalloon(g, t, playerColor(r.color), x, r.y, (ax, ay, size) =>
      drawAvatar(g, { color: r.color, body: r.body, face: r.face, extra: r.extra }, ax, ay, size, { expression: 'happy' }),
    { flame: r.x < 0.2 ? 0.8 : 0 },
    );
    g.restore();
  }
  g.restore();
}

