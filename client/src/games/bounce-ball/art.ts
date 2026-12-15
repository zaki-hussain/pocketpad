// Bounce Ball's look, from theme tokens only (players' own colours aside):
// clay slabs that shake and crack, thin shelves, start ledges, bubble pads,
// sleep bubbles, the shadow at the view's left edge, the mist over the drop,
// crumbs, charge dots and the squashing ball. Shared
// by the game and its library card.

import type { AvatarSpec } from '../../../../shared/avatar.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { TAU, clamp } from '../../sdk/helpers.ts';
import { AVATAR_SIZE, arcAt, leapFor } from './tuning.ts';

/** The left edge's shadow: how wide (stage px), and coats of the shadow token at the edge. */
const EDGE_SHADOW_BAND = 90;
const EDGE_SHADOW_COATS = 3;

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
 * A whole slab, shelf or ledge over `r` (world units): a clay body with a soft
 * top. Shaking ones jitter and crack more as they near their drop; regrowing
 * ones swell back in with a small overshoot.
 */
export function drawSlab(g: CanvasRenderingContext2D, t: ThemeTokens, look: SlabLook, area: Rect, ends: Ends, state: SlabState = STEADY): void {
  const line = t['outline-width'];
  const thin = look === 'shelf';
  const jitter = state.shake > 0 ? Math.sin(state.time * 0.11 + state.seed * 0.7) * (1.5 + state.shake * 4.5) : 0;
  const lift = state.shake > 0 ? Math.cos(state.time * 0.13 + state.seed) * state.shake * 2 : 0;
  const grow = clamp(state.grow, 0, 1);
  const k = grow >= 1 ? 1 : Math.sin(grow * Math.PI * 0.62) / Math.sin(Math.PI * 0.62);
  const h = (thin ? area.h * 0.34 : area.h * 0.9) * k;
  const w = area.w * (0.7 + 0.3 * k);
  const r: Rect = { x: area.x + (area.w - w) / 2 + jitter, y: area.y + lift, w, h };
  if (r.h < 1) return;
  const top = thin ? r.h * 0.5 : Math.min(r.h * 0.34, 22);

  g.save();
  roundedRect(g, r, t['radius-s'], ends);
  g.fillStyle = t['world-wall'];
  g.fill();
  // The soft top.
  g.save();
  g.clip();
  g.fillStyle = look === 'ledge' ? t['world-ground-2'] : t['world-line'];
  g.fillRect(r.x, r.y, r.w, top);
  g.restore();
  roundedRect(g, r, t['radius-s'], ends);
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  if (!thin) {
    // Where the top meets the body.
    g.beginPath();
    g.moveTo(r.x + line, r.y + top);
    g.lineTo(r.x + r.w - line, r.y + top);
    g.lineWidth = Math.max(1.5, line * 0.6);
    g.stroke();
  }

  // Cracks spread down from the top as the shaking goes on, one per tile or so.
  if (state.shake > 0.05) {
    g.beginPath();
    const n = Math.max(2, Math.round(r.w / 64));
    for (let i = 0; i < n; i++) {
      let x = r.x + (r.w * (i + 0.3 + 0.4 * hash(state.seed * 3 + i))) / n;
      let y = r.y + 3;
      g.moveTo(x, y);
      const steps = Math.ceil(state.shake * 4);
      for (let s = 0; s < steps; s++) {
        x += (hash(state.seed * 7 + i * 13 + s) - 0.5) * 22;
        y += r.h / 4.2;
        g.lineTo(clamp(x, r.x + 4, r.x + r.w - 4), Math.min(y, r.y + r.h - 3));
      }
    }
    g.lineWidth = Math.max(2.5, line);
    g.strokeStyle = t['world-ground'];
    g.stroke();
  }
  g.restore();
}

/** A moving slab: a whole slab drawn at its platform's rectangle; a ghost while gone. */
export function drawMover(g: CanvasRenderingContext2D, t: ThemeTokens, rect: Rect, state: SlabState, gone: boolean): void {
  g.save();
  if (gone) g.globalAlpha *= 0.22;
  drawSlab(g, t, 'slab', rect, { left: true, right: true }, state);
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

/** A soft shadow along the view's left edge, where it pushes: a smooth fade. Stage coordinates. */
export function drawEdgeShadow(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, top: number, bottom: number): void {
  g.save();
  g.fillStyle = t['world-shadow'];
  // Thin strips, each a touch fainter: no step shows. The token is see-through, so each strip goes on a few times.
  const strips = 30;
  const w = EDGE_SHADOW_BAND / strips;
  for (let i = 0; i < strips; i++) {
    g.globalAlpha = (1 - (i + 0.5) / strips) ** 1.5;
    for (let n = 0; n < EDGE_SHADOW_COATS; n++) g.fillRect(x + i * w, top, w, bottom - top);
  }
  g.restore();
}

/** The mist over the drop: a wavy band of the void colour across the bottom of `area`, from `top` down. Stage coordinates. */
export function drawMist(g: CanvasRenderingContext2D, t: ThemeTokens, area: Rect, top: number, scroll: number): void {
  const bottom = area.y + area.h;
  const right = area.x + area.w;
  g.save();
  g.beginPath();
  g.rect(area.x, area.y, area.w, area.h);
  g.clip();
  for (const [shift, alpha, rise] of [
    [0.35, 0.45, 0],
    [0.7, 0.75, 34],
  ] as const) {
    g.beginPath();
    g.moveTo(area.x, bottom);
    for (let x = 0; x <= area.w + 40; x += 40) {
      const y = top + rise + Math.sin((x + scroll * shift) / 110) * 12 + Math.sin((x + scroll * shift) / 47) * 5;
      g.lineTo(area.x + x, y);
    }
    g.lineTo(right, bottom);
    g.closePath();
    g.globalAlpha = alpha;
    g.fillStyle = t['world-void'];
    g.fill();
  }
  g.restore();
}

/** A pop: a ring flying out and fading, with a few bits. `k` 0..1 through it; world or stage units alike. */
export function drawPop(g: CanvasRenderingContext2D, t: ThemeTokens, x: number, y: number, radius: number, k: number, color: string): void {
  const e = clamp(k, 0, 1);
  g.save();
  g.globalAlpha = 1 - e;
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = t['outline-width'] * (1.4 - e);
  g.beginPath();
  g.arc(x, y, radius * (0.7 + 0.7 * e), 0, TAU);
  g.stroke();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + 0.3;
    const r = radius * (0.9 + 0.9 * e);
    g.beginPath();
    g.arc(x + Math.cos(a) * r, y + Math.sin(a) * r, radius * 0.12 * (1 - e * 0.6), 0, TAU);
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
  drawMist(g, t, { x: 0, y: 0, w: width, h: height }, height * 0.84, 0);
  const tile = height / 7;
  const row = height * 0.72;
  const slab = (col: number, cols: number, y: number, shake: number): void => {
    drawSlab(g, t, 'slab', { x: col * tile, y, w: cols * tile, h: tile }, { left: true, right: true }, { shake, grow: 1, time: 40, seed: col });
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
