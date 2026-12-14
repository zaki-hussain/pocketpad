// Bounce Ball's look, from theme tokens only (players' own colours aside):
// clay slabs that shake and crack, thin shelves, start ledges, bubble pads,
// sleep bubbles, the bumper at the view's right edge, the shadow at its left,
// the mist over the drop, crumbs, charge dots and the squashing ball. Shared
// by the game and its library card.

import type { AvatarSpec } from '../../../../shared/avatar.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { TAU, clamp } from '../../sdk/helpers.ts';
import { AVATAR_SIZE, arcAt, leapFor } from './tuning.ts';

/** Which ends of a run of cells get round corners. */
export interface Ends {
  left: boolean;
  right: boolean;
}

export type SlabLook = 'slab' | 'shelf' | 'ledge';

export interface SlabState {
  /** 0..1 through its shaking; 0 when steady. */
  shake: number;
  /** 0..1 through growing back; 1 when whole. */
  grow: number;
  /** Ms, for the jitter. */
  time: number;
  /** Changes the crack pattern from cell to cell. */
  seed: number;
}

const STEADY: SlabState = { shake: 0, grow: 1, time: 0, seed: 0 };

function roundedRect(g: CanvasRenderingContext2D, r: Rect, radius: number, ends: Ends): void {
  const rad = Math.min(radius, r.h / 2, r.w / 2);
  const l = ends.left ? rad : 0;
  const rr = ends.right ? rad : 0;
  g.beginPath();
  g.roundRect(r.x, r.y, r.w, r.h, [l, rr, rr, l]);
}

/** A little hash: the same cell always cracks the same way. */
function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * One cell of a slab, shelf or ledge, at `cell` (world units). Shaking slabs
 * jitter and crack more as they near their drop; regrowing ones swell back in.
 */
export function drawSlabCell(g: CanvasRenderingContext2D, t: ThemeTokens, look: SlabLook, cell: Rect, ends: Ends, state: SlabState = STEADY): void {
  const line = t['outline-width'];
  const thin = look === 'shelf';
  const jitter = state.shake > 0 ? Math.sin(state.time * 0.11 + state.seed * 0.7) * (1.5 + state.shake * 4.5) : 0;
  const lift = state.shake > 0 ? Math.cos(state.time * 0.13 + state.seed) * state.shake * 2 : 0;
  const grow = clamp(state.grow, 0, 1);
  // Growing back: swells from the middle of its top edge, with a small overshoot.
  const k = grow >= 1 ? 1 : Math.sin(grow * Math.PI * 0.62) / Math.sin(Math.PI * 0.62);
  const h = (thin ? cell.h * 0.32 : cell.h * 0.86) * k;
  const w = cell.w * (0.6 + 0.4 * k);
  const r: Rect = { x: cell.x + (cell.w - w) / 2 + jitter, y: cell.y + lift + (thin ? 0 : cell.h * 0.06), w, h };
  if (r.h < 1) return;

  g.save();
  roundedRect(g, r, t['radius-s'], ends);
  g.fillStyle = look === 'ledge' ? t['world-ground-2'] : t['world-wall'];
  g.fill();
  // The soft top: a band of walkable ground along the upper edge.
  g.save();
  g.clip();
  g.fillStyle = t['world-ground'];
  g.fillRect(r.x, r.y, r.w, Math.min(r.h, thin ? r.h * 0.55 : 16));
  g.restore();
  roundedRect(g, r, t['radius-s'], ends);
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();

  // Cracks spread as the shaking goes on.
  if (state.shake > 0.05 && !thin) {
    g.beginPath();
    const n = 2;
    for (let i = 0; i < n; i++) {
      const sx = r.x + r.w * (0.25 + 0.5 * hash(state.seed * 3 + i));
      let x = sx;
      let y = r.y + 4;
      g.moveTo(x, y);
      const steps = Math.ceil(state.shake * 4);
      for (let s = 0; s < steps; s++) {
        x += (hash(state.seed * 7 + i * 13 + s) - 0.5) * 22;
        y += r.h / 4.2;
        g.lineTo(clamp(x, r.x + 4, r.x + r.w - 4), Math.min(y, r.y + r.h - 3));
      }
    }
    g.lineWidth = Math.max(2, line * 0.9);
    g.strokeStyle = t['world-line'];
    g.stroke();
  }
  g.restore();
}

/** A moving slab: a whole slab drawn at its platform's rectangle; a ghost while gone. */
export function drawMover(g: CanvasRenderingContext2D, t: ThemeTokens, rect: Rect, state: SlabState, gone: boolean): void {
  g.save();
  if (gone) g.globalAlpha *= 0.22;
  drawSlabCell(g, t, 'slab', { x: rect.x, y: rect.y - rect.h * 0.06, w: rect.w, h: rect.h }, { left: true, right: true }, state);
  // Little runners under it, so it reads as something that moves.
  if (!gone) {
    g.fillStyle = t['world-wall-edge'];
    for (const fx of [0.25, 0.75]) {
      g.beginPath();
      g.arc(rect.x + rect.w * fx, rect.y + rect.h * 0.95, 5, 0, TAU);
      g.fill();
    }
  }
  g.restore();
}

/** A bubble pad: a soft see-through lozenge that blinks before it pops. `left` is ms until it pops. */
export function drawPad(g: CanvasRenderingContext2D, t: ThemeTokens, rect: Rect, left: number, age: number): void {
  const appear = clamp(age / 180, 0, 1);
  const blink = left < 600 && Math.floor(left / 100) % 2 === 0 ? 0.35 : 1;
  g.save();
  g.globalAlpha *= blink * appear;
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2 + 2;
  const rx = (rect.w / 2) * (0.7 + 0.3 * appear);
  const ry = Math.max(rect.h, 14);
  g.beginPath();
  g.ellipse(cx, cy, rx, ry, 0, 0, TAU);
  g.fillStyle = t['world-item'];
  g.globalAlpha *= 0.55;
  g.fill();
  g.globalAlpha /= 0.55;
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t['world-line'];
  g.stroke();
  // A shine.
  g.beginPath();
  g.ellipse(cx - rx * 0.4, cy - ry * 0.35, rx * 0.22, ry * 0.25, -0.2, 0, TAU);
  g.fillStyle = t['world-ground'];
  g.globalAlpha *= 0.6;
  g.fill();
  g.restore();
}

/** The bubble a sleeping ball floats in. */
export function drawSleepBubble(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, radius: number): void {
  g.save();
  g.beginPath();
  g.arc(x, y, radius, 0, TAU);
  g.fillStyle = t['world-item'];
  g.globalAlpha *= 0.25;
  g.fill();
  g.globalAlpha /= 0.25;
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t['world-line'];
  g.stroke();
  g.beginPath();
  g.arc(x - radius * 0.35, y - radius * 0.4, radius * 0.18, 0, TAU);
  g.fillStyle = t['world-ground'];
  g.globalAlpha *= 0.7;
  g.fill();
  g.restore();
}

/** How a ball's avatar is squashed and stretched now. */
export interface BallPose {
  scaleX: number;
  scaleY: number;
  /** A shiver at full charge, in world units. */
  shiver: number;
}

/**
 * The squash: flattened by the charge (down to 60 % height), stretched just
 * after take-off, splatted briefly on landing or when someone boings off it.
 */
export function ballPose(charge: number, sinceLeap: number, sinceLand: number, landSpeed: number, sinceSquashed: number, time: number): BallPose {
  let sy = 1;
  if (charge > 0) sy = 1 - 0.4 * charge;
  else if (sinceLeap >= 0 && sinceLeap < 260) sy = 1 + 0.28 * (1 - sinceLeap / 260);
  if (sinceLand >= 0 && sinceLand < 220 && charge === 0) {
    const k = clamp(landSpeed / 1200, 0.2, 1);
    sy = Math.min(sy, 1 - 0.3 * k * Math.sin((sinceLand / 220) * Math.PI));
  }
  if (sinceSquashed >= 0 && sinceSquashed < 260) sy = Math.min(sy, 1 - 0.35 * Math.sin((sinceSquashed / 260) * Math.PI));
  // Keep the volume: flatter is wider.
  const sx = 1 / Math.sqrt(Math.max(0.3, sy));
  const shiver = charge >= 1 ? Math.sin(time * 0.6) * 2.2 : 0;
  return { scaleX: sx, scaleY: sy, shiver };
}

/** The ball's avatar centre for a box whose bottom is at `feet`, squashed onto it. */
export function ballCentre(feet: number, pose: BallPose, size = AVATAR_SIZE): number {
  return feet - (size / 2) * pose.scaleY * 0.86;
}

/** Three dots in the player's colour where a leap of this charge would head out. */
export function drawChargeDots(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, charge: number, color: string): void {
  const leap = leapFor(charge);
  g.save();
  for (let i = 1; i <= 3; i++) {
    const p = arcAt(leap, 55 + i * 55);
    g.beginPath();
    g.arc(x + p.x, y + p.y, 9 - i, 0, TAU);
    g.fillStyle = color;
    g.fill();
    g.lineWidth = Math.max(2, t['outline-width'] * 0.7);
    g.strokeStyle = t.outline;
    g.stroke();
  }
  g.restore();
}

/** The springy bumper along the view's right edge, bulging in when hit (`flex` 0..1). Stage coordinates. */
export function drawBumper(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, top: number, bottom: number, flex: number): void {
  const w = 22;
  const bulge = flex * 26;
  g.save();
  g.beginPath();
  g.moveTo(x, top);
  g.lineTo(x - w, top);
  g.quadraticCurveTo(x - w - bulge, (top + bottom) / 2, x - w, bottom);
  g.lineTo(x, bottom);
  g.closePath();
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = t['outline-width'];
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  g.clip();
  // Stripes.
  g.strokeStyle = t['world-line'];
  g.lineWidth = 8;
  for (let y = top - 40; y < bottom + 40; y += 46) {
    g.beginPath();
    g.moveTo(x - w - bulge - 4, y);
    g.lineTo(x + 4, y + 26);
    g.stroke();
  }
  g.restore();
}

/** A soft shadow along the view's left edge, where it pushes. Stage coordinates. */
export function drawEdgeShadow(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, top: number, bottom: number): void {
  g.save();
  const band = 70;
  for (let i = 0; i < 5; i++) {
    g.globalAlpha = 0.16 * (1 - i / 5);
    g.fillStyle = t['world-shadow'];
    g.fillRect(x, top, band * (1 - i / 5), bottom - top);
  }
  g.restore();
}

/** The mist over the drop: a wavy band of the void colour across the bottom. Stage coordinates. */
export function drawMist(g: CanvasRenderingContext2D, t: ThemeTokens, width: number, top: number, bottom: number, scroll: number): void {
  g.save();
  for (const [shift, alpha, rise] of [
    [0.35, 0.45, 0],
    [0.7, 0.75, 34],
  ] as const) {
    g.beginPath();
    g.moveTo(0, bottom);
    for (let x = 0; x <= width + 40; x += 40) {
      const y = top + rise + Math.sin((x + scroll * shift) / 110) * 12 + Math.sin((x + scroll * shift) / 47) * 5;
      g.lineTo(x, y);
    }
    g.lineTo(width, bottom);
    g.closePath();
    g.globalAlpha = alpha;
    g.fillStyle = t['world-void'];
    g.fill();
  }
  g.restore();
}

/** A crumb of a dropped slab. World units; `age` and `life` in ms. */
export interface Crumb {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number;
  size: number;
  age: number;
  life: number;
}

export function drawCrumbs(g: CanvasRenderingContext2D, t: ThemeTokens, crumbs: readonly Crumb[]): void {
  g.save();
  g.fillStyle = t['world-wall'];
  g.strokeStyle = t['world-wall-edge'];
  g.lineWidth = Math.max(1.5, t['outline-width'] * 0.6);
  for (const c of crumbs) {
    g.globalAlpha = clamp(1 - c.age / c.life, 0, 1);
    g.save();
    g.translate(c.x, c.y);
    g.rotate(c.spin * (c.age / 1000));
    g.beginPath();
    g.roundRect(-c.size / 2, -c.size / 2, c.size, c.size, 3);
    g.fill();
    g.stroke();
    g.restore();
  }
  g.restore();
}

// --- The library card ----------------------------------------------------------

const CARD_BALLS: readonly { spec: AvatarSpec; x: number; y: number; sx: number; sy: number }[] = [
  { spec: { color: 'cherry', body: 'round', face: 'beam', extra: 'none' }, x: 0.25, y: 0.62, sx: 1.25, sy: 0.64 },
  { spec: { color: 'sky', body: 'round', face: 'wide', extra: 'cap' }, x: 0.62, y: 0.3, sx: 0.88, sy: 1.22 },
];

/** Library card art: two slabs over the mist, one cracking; a ball squashed to leap, another flying. */
export function drawCard(g: CanvasRenderingContext2D, width: number, height: number, t: ThemeTokens): void {
  g.save();
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
  // Far hills.
  g.fillStyle = t['world-ground-2'];
  g.globalAlpha = 0.45;
  for (const [cx, r] of [
    [0.15, 0.4],
    [0.55, 0.32],
    [0.9, 0.45],
  ] as const) {
    g.beginPath();
    g.arc(width * cx, height * 0.95, height * r, Math.PI, 0);
    g.fill();
  }
  g.globalAlpha = 1;
  drawMist(g, t, width, height * 0.84, height, 0);
  const tile = height / 7;
  const row = height * 0.72;
  const slab = (col: number, cols: number, y: number, shake: number): void => {
    for (let c = 0; c < cols; c++) {
      drawSlabCell(g, t, 'slab', { x: col * tile + c * tile, y, w: tile, h: tile }, { left: c === 0, right: c === cols - 1 }, { shake, grow: 1, time: 40, seed: c + col });
    }
  };
  slab(0.6, 3, row, 0.7);
  slab(5.2, 3, height * 0.56, 0);
  for (const b of CARD_BALLS) {
    const size = height * 0.36;
    drawAvatar(g, b.spec, width * b.x, height * b.y, size, { expression: 'happy', scaleX: b.sx, scaleY: b.sy });
  }
  // The squashed ball's charge dots.
  const dotColor = t['world-line'];
  for (let i = 1; i <= 3; i++) {
    g.beginPath();
    g.arc(width * 0.25 + i * tile * 0.42, height * 0.56 - i * tile * 0.5, tile * (0.13 - i * 0.02), 0, TAU);
    g.fillStyle = dotColor;
    g.fill();
  }
  g.restore();
}
