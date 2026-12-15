// Bumper Boats' drawing: the pool with its whirlpool and tyres, the boats, their
// wakes, ripples and the library card. Every colour that is not a player's
// comes from the theme.

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU, clamp, pulse } from '../../sdk/helpers.ts';
import { BOAT_RADIUS, Pool, TYRE_OFFSET } from './pool.ts';
import type { Ripple } from './pool.ts';

type G = CanvasRenderingContext2D;
type Ramp = Pick<PlayerColor, 'base' | 'dark' | 'light'>;

/** How wide the deck round the pool is, past the water's edge. */
export const DECK = 56;

// ---------------------------------------------------------------------------
// The pool
// ---------------------------------------------------------------------------

/** The deck, the water, the swirl, the foam ring, the eye and the tyres. `growing` tints the foam ring. */
export function drawPool(g: G, t: ThemeTokens, pool: Pool, now: number, growing: boolean): void {
  const { cx, cy, radius: R } = pool;
  const line = t['outline-width'];

  // The deck: a ring of tiles round the pool.
  g.beginPath();
  g.arc(cx, cy, R + DECK, 0, TAU);
  g.fillStyle = t['world-ground-2'];
  g.fill();
  g.lineWidth = line * 2;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  g.strokeStyle = t['world-line'];
  g.lineWidth = 2;
  g.beginPath();
  const seams = Math.round((TAU * (R + DECK)) / 70);
  for (let k = 0; k < seams; k++) {
    const a = (k / seams) * TAU;
    g.moveTo(cx + Math.cos(a) * (R + 28), cy + Math.sin(a) * (R + 28));
    g.lineTo(cx + Math.cos(a) * (R + DECK - 2), cy + Math.sin(a) * (R + DECK - 2));
  }
  g.stroke();

  // The water, darker towards the drain; the darkening stays inside the water.
  g.beginPath();
  g.arc(cx, cy, R + 6, 0, TAU);
  g.fillStyle = t['world-ground'];
  g.fill();
  g.save();
  g.clip();
  g.fillStyle = t['world-void'];
  const deep = pool.strength;
  for (let k = 0; k < 8; k++) {
    g.beginPath();
    g.arc(cx, cy, pool.foam * (2.5 - k * 0.2), 0, TAU);
    g.globalAlpha = 0.06 * deep;
    g.fill();
  }
  g.restore();

  // The current: dashes on rings that turn faster towards the middle.
  g.lineCap = 'round';
  for (const ring of pool.swirl) {
    if (ring.r < pool.eye + 8) continue;
    const near = clamp(pool.foam / ring.r, 0, 1);
    const count = Math.max(2, Math.round(ring.r / 60));
    const len = clamp((26 + 30 * near) / ring.r, 0.08, 0.7);
    g.strokeStyle = near > 0.55 ? t['world-item'] : t['world-line'];
    g.lineWidth = 4 + 3 * near;
    g.globalAlpha = (0.35 + 0.5 * near) * (0.4 + 0.6 * pool.strength);
    g.beginPath();
    for (let k = 0; k < count; k++) {
      const a = ring.turned + (k / count) * TAU;
      g.moveTo(cx + Math.cos(a) * ring.r, cy + Math.sin(a) * ring.r);
      g.arc(cx, cy, ring.r, a, a + len);
    }
    g.stroke();
  }
  g.globalAlpha = 1;

  // The foam ring: past it the pull beats any engine.
  const beat = 0.5 + 0.5 * Math.sin(now / 180);
  if (growing) {
    g.beginPath();
    g.arc(cx, cy, pool.foam + 9, 0, TAU);
    g.strokeStyle = t.warn;
    g.lineWidth = 6;
    g.globalAlpha = 0.45 + 0.4 * beat;
    g.stroke();
  }
  // Froth: a ring of bubbles that bob and turn with the water.
  const froth = 0.3 + 0.7 * pool.strength;
  const turn = (pool.swirl[0]?.turned ?? 0) * 0.5;
  const bubbles = Math.max(16, Math.round((TAU * pool.foam) / 24));
  g.lineWidth = 2.5;
  g.strokeStyle = t['world-line'];
  g.fillStyle = t['world-item'];
  for (let k = 0; k < bubbles; k++) {
    const a = turn + (k / bubbles) * TAU;
    const r = pool.foam + Math.sin(k * 1.7 + now / 240) * 3;
    const size = 6 + 3 * (0.5 + 0.5 * Math.sin(k * 2.3 + now / 200));
    g.globalAlpha = froth * (0.75 + 0.25 * beat);
    g.beginPath();
    g.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, size, 0, TAU);
    g.fill();
    g.stroke();
  }
  g.globalAlpha = 1;

  drawEye(g, t, cx, cy, pool.eye * (0.25 + 0.75 * pool.strength), pool.eyeTurn);
  drawTyres(g, t, pool, now);
}

/** The drain: a dark hole with a spiral turning into it. */
function drawEye(g: G, t: ThemeTokens, cx: number, cy: number, r: number, turn: number): void {
  if (r < 2) return;
  g.beginPath();
  g.arc(cx, cy, r + 6, 0, TAU);
  g.fillStyle = t['world-wall'];
  g.globalAlpha = 0.55;
  g.fill();
  g.globalAlpha = 1;
  g.beginPath();
  g.arc(cx, cy, r, 0, TAU);
  g.fillStyle = t['world-void'];
  g.fill();
  g.strokeStyle = t['world-wall'];
  g.lineWidth = Math.max(2, r * 0.09);
  g.lineCap = 'round';
  for (let arm = 0; arm < 4; arm++) {
    g.beginPath();
    for (let s = 0; s <= 1.0001; s += 0.1) {
      const rr = r * (1 - s * 0.85);
      const a = turn + (arm / 4) * TAU - s * 2.4;
      const x = cx + Math.cos(a) * rr;
      const y = cy + Math.sin(a) * rr;
      if (s === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  }
}

/** The ring of tyres round the rim. A tyre that was just hit squashes flat and springs back. */
function drawTyres(g: G, t: ThemeTokens, pool: Pool, now: number): void {
  const line = t['outline-width'];
  const n = pool.tyreCount;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const squash = pulse(clamp((now - pool.tyreHits[i]!) / 320, 0, 1));
    const thick = 28 * (1 - 0.35 * squash);
    const long = 46 * (1 + 0.12 * squash);
    const r = pool.radius + TYRE_OFFSET + (28 - thick) / 2;
    g.save();
    g.translate(pool.cx + Math.cos(a) * r, pool.cy + Math.sin(a) * r);
    g.rotate(a);
    g.beginPath();
    g.roundRect(-thick / 2, -long / 2, thick, long, thick / 2);
    g.fillStyle = t['world-wall'];
    g.fill();
    g.lineWidth = line * 1.2;
    g.strokeStyle = t['world-wall-edge'];
    g.stroke();
    // The hole down the middle of the tyre.
    g.beginPath();
    g.moveTo(0, -long / 2 + 9);
    g.lineTo(0, long / 2 - 9);
    g.lineCap = 'round';
    g.lineWidth = 5;
    g.globalAlpha = 0.8;
    g.stroke();
    g.restore();
  }
}

// ---------------------------------------------------------------------------
// Boats
// ---------------------------------------------------------------------------

export interface BoatLook {
  /** 0 to 1 just after a bump: the tube wobbles. */
  wobble: number;
  /** Seconds since the bump, for the wobble's swing. */
  since: number;
  scale?: number;
  alpha?: number;
}

/** An inflatable ring in the player's colour, with a little motor at the back. The rider is drawn separately. */
export function drawBoat(g: G, t: ThemeTokens, x: number, y: number, heading: number, spin: number, color: Ramp, look: BoatLook): void {
  const line = t['outline-width'];
  const R = BOAT_RADIUS;
  g.save();
  g.globalAlpha = look.alpha ?? 1;
  g.translate(x, y);
  const s = look.scale ?? 1;
  g.scale(s, s);

  // The motor, at the back.
  g.save();
  g.rotate(heading);
  g.beginPath();
  g.roundRect(-R - 15, -9, 22, 18, 6);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = line * 1.2;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  g.restore();

  // The tube, squashed one way then the other after a bump.
  const swing = look.wobble * 0.13 * Math.cos(look.since * 34);
  g.scale(1 + swing, 1 - swing);
  g.beginPath();
  g.arc(0, 0, R, 0, TAU);
  g.arc(0, 0, R * 0.56, 0, TAU, true);
  g.fillStyle = color.base;
  g.fill('evenodd');
  g.beginPath();
  g.arc(0, 0, R * 0.56, 0, TAU);
  g.fillStyle = color.dark;
  g.globalAlpha *= 0.45;
  g.fill();
  g.globalAlpha = look.alpha ?? 1;
  // Stripes on the tube turn with the ring.
  g.strokeStyle = color.light;
  g.lineWidth = 6;
  g.lineCap = 'round';
  g.beginPath();
  for (let k = 0; k < 4; k++) {
    const a = spin + (k / 4) * TAU;
    g.moveTo(Math.cos(a) * R * 0.66, Math.sin(a) * R * 0.66);
    g.lineTo(Math.cos(a) * R * 0.9, Math.sin(a) * R * 0.9);
  }
  g.stroke();
  // A shine from the top left.
  g.beginPath();
  g.arc(0, 0, R * 0.78, -2.7, -1.75);
  g.lineWidth = 4;
  g.globalAlpha = (look.alpha ?? 1) * 0.85;
  g.stroke();
  g.globalAlpha = look.alpha ?? 1;
  g.lineWidth = line * 1.4;
  g.strokeStyle = color.dark;
  g.beginPath();
  g.arc(0, 0, R, 0, TAU);
  g.stroke();
  g.beginPath();
  g.arc(0, 0, R * 0.56, 0, TAU);
  g.stroke();
  g.restore();
}

/** The wake behind a moving boat, and spray for a moment after a boost. */
export function drawWake(g: G, t: ThemeTokens, x: number, y: number, vx: number, vy: number, boosted: number, now: number): void {
  const speed = Math.hypot(vx, vy);
  if (speed < 40 && boosted <= 0) return;
  const bx = speed > 1 ? -vx / speed : 0;
  const by = speed > 1 ? -vy / speed : 0;
  const k = clamp(speed / 420, 0, 1);
  g.save();
  g.lineCap = 'round';
  g.strokeStyle = t['world-item'];
  g.lineWidth = 5;
  g.globalAlpha = 0.7 * k;
  const back = BOAT_RADIUS + 4;
  const tail = 26 + 40 * k;
  g.beginPath();
  for (const side of [-1, 1]) {
    const sx = x + bx * back - by * side * 18;
    const sy = y + by * back + bx * side * 18;
    g.moveTo(sx, sy);
    g.quadraticCurveTo(sx + bx * tail * 0.5 - by * side * 6, sy + by * tail * 0.5 + bx * side * 6, sx + bx * tail - by * side * 20, sy + by * tail + bx * side * 20);
  }
  g.stroke();
  if (boosted > 0) {
    g.fillStyle = t['world-item'];
    for (let i = 0; i < 7; i++) {
      const spread = Math.sin(i * 12.9898 + now / 90) * 22;
      const dist = back + 10 + ((i * 17 + now / 6) % 60);
      g.globalAlpha = boosted * (1 - (dist - back) / 80);
      g.beginPath();
      g.arc(x + bx * dist - by * spread, y + by * dist + bx * spread, 5 + (i % 3) * 2, 0, TAU);
      g.fill();
    }
  }
  g.restore();
}

/** An anchor on a line beside a boat whose phone has gone, haloed so it reads on any water. */
export function drawAnchor(g: G, t: ThemeTokens, x: number, y: number): void {
  const ax = x + BOAT_RADIUS + 22;
  const ay = y + 20;
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const anchor = (): void => {
    g.beginPath();
    g.arc(ax, ay - 19, 5, 0, TAU);
    g.moveTo(ax, ay - 14);
    g.lineTo(ax, ay + 13);
    g.moveTo(ax - 9, ay - 5);
    g.lineTo(ax + 9, ay - 5);
    g.moveTo(ax - 14, ay + 3);
    g.quadraticCurveTo(ax, ay + 23, ax + 14, ay + 3);
    g.stroke();
  };
  const rope = (): void => {
    g.beginPath();
    g.moveTo(x + BOAT_RADIUS * 0.8, y + 6);
    g.lineTo(ax, ay - 24);
    g.stroke();
  };
  g.strokeStyle = t['world-item'];
  g.lineWidth = 7;
  rope();
  g.lineWidth = 11;
  anchor();
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = 3;
  g.setLineDash([5, 6]);
  rope();
  g.setLineDash([]);
  g.lineWidth = 5;
  anchor();
  g.restore();
}

/** Stars circling over a knocked-out boat's rider. */
export function drawDizzy(g: G, t: ThemeTokens, x: number, y: number, now: number, alpha: number): void {
  if (alpha <= 0) return;
  g.save();
  g.globalAlpha = alpha;
  g.lineJoin = 'round';
  g.lineWidth = 3;
  g.fillStyle = t['world-item'];
  g.strokeStyle = t['world-wall-edge'];
  for (let k = 0; k < 3; k++) {
    const a = now / 160 + (k / 3) * TAU;
    const sx = x + Math.cos(a) * 34;
    const sy = y + Math.sin(a) * 10;
    const r = 12 + 2.5 * Math.sin(a);
    g.beginPath();
    for (let p = 0; p < 10; p++) {
      const pr = p % 2 === 0 ? r : r * 0.45;
      const pa = -Math.PI / 2 + (p / 10) * TAU + a;
      if (p === 0) g.moveTo(sx + Math.cos(pa) * pr, sy + Math.sin(pa) * pr);
      else g.lineTo(sx + Math.cos(pa) * pr, sy + Math.sin(pa) * pr);
    }
    g.closePath();
    g.fill();
    g.stroke();
  }
  g.restore();
}

/** Rings spreading on the water: a boat gone in, or one that left the game. */
export function drawRipples(g: G, t: ThemeTokens, ripples: readonly Ripple[], now: number): void {
  g.save();
  g.strokeStyle = t['world-item'];
  for (const r of ripples) {
    const p = (now - r.at) / 1200;
    if (p < 0 || p >= 1) continue;
    for (const lag of [0, 0.22]) {
      const q = p - lag;
      if (q <= 0) continue;
      g.beginPath();
      g.arc(r.x, r.y, (14 + 70 * q) * r.size, 0, TAU);
      g.lineWidth = 6 * (1 - q);
      g.globalAlpha = 0.9 * (1 - q);
      g.stroke();
    }
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

const NO_EVENTS = { sunk() {}, bump() {}, knock() {}, boost() {}, tyre() {}, foam() {}, closeCall() {} };

/**
 * The library card: a wide, short strip, cropped at both ends on the card, so
 * the scene sits in the middle: a red boat boosting into a blue one at the edge
 * of the froth, the drain beyond, and the tyres curving in at the left.
 */
export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
  const k = height / 230;
  g.save();
  g.scale(k, k);
  const mid = width / k / 2;
  const pool = new Pool(mid + 120, 115, 430, NO_EVENTS);
  pool.strength = 1;
  pool.eyeTurn = 0.6;
  for (const ring of pool.swirl) ring.turned = (ring.r * 0.045) % TAU;
  drawPool(g, t, pool, 0, false);
  const red = playerColor('cherry');
  const blue = playerColor('sky');
  const s = 1.25;
  const a = { x: mid - 150, y: 92 };
  const b = { x: mid - 20, y: 128 };
  g.save();
  g.scale(s, s);
  drawWake(g, t, a.x / s, a.y / s, 420, 110, 1, 400);
  drawBoat(g, t, a.x / s, a.y / s, 0.25, 0.3, red, { wobble: 0, since: 0 });
  drawBoat(g, t, b.x / s, b.y / s, Math.PI - 0.5, 1.1, blue, { wobble: 1, since: 0.03 });
  g.restore();
  drawAvatar(g, { color: 'cherry', body: 'bean', face: 'cheeky', extra: 'cap' }, a.x, a.y - 5, 70, { expression: 'happy' });
  drawAvatar(g, { color: 'sky', body: 'round', face: 'wide', extra: 'none' }, b.x, b.y - 5, 70, { expression: 'hit' });
  g.restore();
}
