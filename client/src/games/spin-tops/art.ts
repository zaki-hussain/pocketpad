// Spin Tops' drawing: the bowl, the tops with their spin rings, sparks and the
// library card. Every colour that is not a player's comes from the theme.

import { playerColor } from '../../../../shared/palette.ts';
import type { ColorId, PlayerColor } from '../../../../shared/palette.ts';
import type { AvatarSpec } from '../../../../shared/avatar.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU, clamp } from '../../sdk/helpers.ts';
import { SPIN_MAX, TOP_RADIUS, WOBBLE_BELOW, wobbleOf } from './world.ts';

type G = CanvasRenderingContext2D;

/** The rim's width outside the bowl's edge. */
export const RIM_WIDTH = 26;
/** The spin ring sits this far out from the top's middle. */
export const RING_RADIUS = TOP_RADIUS + 14;
export const RING_WIDTH = 10;

export interface Scrape {
  angle: number;
  at: number;
}

// ---------------------------------------------------------------------------
// The bowl
// ---------------------------------------------------------------------------

/**
 * The bowl centred on (cx, cy): bands that get deeper toward the middle, rings
 * and ticks for the slope, and the rim. Scrapes flash on the rim; in wind down
 * the rim glows `warn`.
 */
export function drawBowl(g: G, t: ThemeTokens, cx: number, cy: number, radius: number, now: number, scrapes: readonly Scrape[], windDown: boolean): void {
  const outer = radius + RIM_WIDTH;
  // The drop beyond the rim.
  g.beginPath();
  g.arc(cx, cy, outer + 30, 0, TAU);
  g.fillStyle = t['world-void'];
  g.fill();

  // The rim: a thick lip with an edge either side.
  g.beginPath();
  g.arc(cx, cy, outer, 0, TAU);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = t['outline-width'] * 1.5;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();

  // The floor: bands from the rim in.
  const bands = 5;
  for (let i = 0; i < bands; i++) {
    g.beginPath();
    g.arc(cx, cy, radius * (1 - i / bands), 0, TAU);
    g.fillStyle = i % 2 === 0 ? t['world-ground-2'] : t['world-ground'];
    g.fill();
  }
  // The edge where the floor meets the rim.
  g.beginPath();
  g.arc(cx, cy, radius, 0, TAU);
  g.lineWidth = t['outline-width'] * 2;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();

  // Rings and ticks: the slope down to the middle.
  g.strokeStyle = t['world-line'];
  g.lineWidth = 3;
  g.globalAlpha = 0.55;
  for (const k of [0.25, 0.5, 0.75]) {
    g.beginPath();
    g.arc(cx, cy, radius * k, 0, TAU);
    g.stroke();
  }
  g.lineCap = 'round';
  g.lineWidth = 4;
  const ticks = 32;
  for (let i = 0; i < ticks; i++) {
    const a = (i / ticks) * TAU;
    const from = radius * (i % 2 === 0 ? 0.82 : 0.88);
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * from, cy + Math.sin(a) * from);
    g.lineTo(cx + Math.cos(a) * (radius - 10), cy + Math.sin(a) * (radius - 10));
    g.stroke();
  }
  g.globalAlpha = 1;
  // The dimple in the middle.
  g.beginPath();
  g.arc(cx, cy, 16, 0, TAU);
  g.fillStyle = t['world-line'];
  g.globalAlpha = 0.5;
  g.fill();
  g.globalAlpha = 1;

  // Wind down: the rim glows.
  if (windDown) {
    g.beginPath();
    g.arc(cx, cy, radius + RIM_WIDTH / 2, 0, TAU);
    g.lineWidth = RIM_WIDTH - 6;
    g.strokeStyle = t.warn;
    g.globalAlpha = 0.3 + 0.25 * (0.5 + 0.5 * Math.sin(now / 160));
    g.stroke();
    g.globalAlpha = 1;
  }

  // Scrapes: a flash on the rim where a top met it.
  g.lineCap = 'round';
  for (const s of scrapes) {
    const age = (now - s.at) / 450;
    if (age < 0 || age >= 1) continue;
    g.beginPath();
    g.arc(cx, cy, radius + RIM_WIDTH / 2, s.angle - 0.16, s.angle + 0.16);
    g.lineWidth = RIM_WIDTH - 4;
    g.strokeStyle = t.warn;
    g.globalAlpha = 1 - age;
    g.stroke();
  }
  g.globalAlpha = 1;
  g.lineCap = 'butt';
}

// ---------------------------------------------------------------------------
// Tops
// ---------------------------------------------------------------------------

export interface TopLook {
  /** Stripe angle, radians. */
  turn: number;
  spin: number;
  seat: number;
  /** Squash for toppling: 1 upright, smaller lying over. */
  lean?: number;
  scale?: number;
  alpha?: number;
  /** Streaks behind a dash, along this direction. */
  dash?: { x: number; y: number } | null;
}

/** The offset of a wobbling top from where it really is. */
export function wobbleOffset(spin: number, seat: number, now: number): { x: number; y: number } {
  const w = wobbleOf(spin);
  if (w === 0) return { x: 0, y: 0 };
  const a = now / 85 + seat * 1.7;
  return { x: Math.cos(a) * 7 * w, y: Math.sin(a) * 7 * w };
}

/** One top from above: a disc in the player's colour with curved stripes that turn with its spin. */
export function drawTop(g: G, t: ThemeTokens, x: number, y: number, color: PlayerColor, look: TopLook, now: number): void {
  const r = TOP_RADIUS * (look.scale ?? 1);
  const alpha = look.alpha ?? 1;
  const lean = look.lean ?? 1;
  const w = wobbleOf(look.spin);
  g.save();
  g.globalAlpha = alpha;

  // A dash leaves streaks.
  if (look.dash) {
    const len = Math.hypot(look.dash.x, look.dash.y) || 1;
    const dx = look.dash.x / len;
    const dy = look.dash.y / len;
    g.strokeStyle = t['world-item'];
    g.lineCap = 'round';
    g.lineWidth = 6;
    g.globalAlpha = alpha * 0.75;
    for (const side of [-0.6, 0, 0.6]) {
      const sx = x - dx * r * 1.1 - dy * r * side;
      const sy = y - dy * r * 1.1 + dx * r * side;
      const l = r * (side === 0 ? 1.4 : 0.9);
      g.beginPath();
      g.moveTo(sx, sy);
      g.lineTo(sx - dx * l, sy - dy * l);
      g.stroke();
    }
    g.globalAlpha = alpha;
  }

  // The shadow under the tip.
  g.beginPath();
  g.ellipse(x + 5, y + 10, r * 0.95, r * 0.75 * lean, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();

  g.translate(x, y);
  // A wobbling top leans as it circles its tip.
  const tilt = 1 - 0.14 * w;
  const lean2 = lean * tilt;
  const phi = now / 85 + look.seat * 1.7;
  g.rotate(phi);
  g.scale(1, lean2);
  g.rotate(-phi);

  g.beginPath();
  g.arc(0, 0, r, 0, TAU);
  g.fillStyle = color.base;
  g.fill();
  g.lineWidth = Math.max(3, t['outline-width'] * 1.2);
  g.strokeStyle = color.dark;
  g.stroke();

  // Stripes: three curved blades. Fast tops leave faint copies behind.
  const blades = (turn: number, a: number): void => {
    g.globalAlpha = alpha * a;
    g.strokeStyle = color.light;
    g.lineWidth = r * 0.17;
    g.lineCap = 'round';
    for (let k = 0; k < 3; k++) {
      const at = turn + (k * TAU) / 3;
      g.beginPath();
      g.moveTo(Math.cos(at) * r * 0.5, Math.sin(at) * r * 0.5);
      g.quadraticCurveTo(Math.cos(at - 0.15) * r * 0.82, Math.sin(at - 0.15) * r * 0.82, Math.cos(at - 0.55) * r * 0.86, Math.sin(at - 0.55) * r * 0.86);
      g.stroke();
    }
  };
  const fast = clamp((look.spin - 35) / 65, 0, 1);
  if (fast > 0) {
    blades(look.turn - 0.22, 0.35 * fast);
    blades(look.turn - 0.44, 0.15 * fast);
  }
  blades(look.turn, 1);
  g.globalAlpha = alpha;

  // The hub the rider sits on.
  g.beginPath();
  g.arc(0, 0, r * 0.44, 0, TAU);
  g.fillStyle = color.dark;
  g.fill();
  g.restore();
}

/**
 * The spin gauge round a top: a ring filled clockwise from twelve o'clock in the
 * player's colour, over a dark track. It blinks when spin is low.
 */
export function drawSpinRing(g: G, t: ThemeTokens, x: number, y: number, spin: number, color: PlayerColor, now: number): void {
  const share = clamp(spin / SPIN_MAX, 0, 1);
  g.save();
  g.lineCap = 'round';
  g.beginPath();
  g.arc(x, y, RING_RADIUS, 0, TAU);
  g.lineWidth = RING_WIDTH + 4;
  g.strokeStyle = t['world-shadow'];
  g.globalAlpha = 0.7;
  g.stroke();
  g.globalAlpha = spin < WOBBLE_BELOW ? 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(now / 70)) : 1;
  if (share > 0) {
    const from = -Math.PI / 2;
    const to = from + share * TAU;
    g.beginPath();
    g.arc(x, y, RING_RADIUS, from, to);
    g.lineWidth = RING_WIDTH + 4;
    g.strokeStyle = color.dark;
    g.stroke();
    g.beginPath();
    g.arc(x, y, RING_RADIUS, from, to);
    g.lineWidth = RING_WIDTH - 1;
    g.strokeStyle = color.base;
    g.stroke();
  }
  // A notch at twelve o'clock, where the gauge starts and ends: a full ring still reads as a gauge.
  g.globalAlpha = 1;
  g.beginPath();
  g.moveTo(x, y - RING_RADIUS - RING_WIDTH / 2 - 3);
  g.lineTo(x, y - RING_RADIUS + RING_WIDTH / 2 + 3);
  g.lineWidth = 4;
  g.strokeStyle = t.outline;
  g.stroke();
  g.restore();
}

// ---------------------------------------------------------------------------
// Sparks
// ---------------------------------------------------------------------------

export interface Spark {
  x: number;
  y: number;
  at: number;
  /** 0 to 1: how hard the clash was. */
  power: number;
  colors: string[];
}

export const SPARK_MS = 380;

export function drawSpark(g: G, t: ThemeTokens, s: Spark, now: number): void {
  const p = (now - s.at) / SPARK_MS;
  if (p < 0 || p >= 1) return;
  const count = 10;
  const reach = 22 + 46 * s.power;
  g.save();
  g.lineCap = 'round';
  g.globalAlpha = 1 - p;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU + s.at * 0.37;
    const inner = reach * (0.2 + 0.8 * p);
    const outer = inner + 14 + 12 * s.power * (1 - p);
    g.beginPath();
    g.moveTo(s.x + Math.cos(a) * inner, s.y + Math.sin(a) * inner);
    g.lineTo(s.x + Math.cos(a) * outer, s.y + Math.sin(a) * outer);
    g.lineWidth = 6 - 3 * p;
    g.strokeStyle = i % 3 === 0 ? t['world-item'] : (s.colors[i % s.colors.length] ?? t['world-item']);
    g.stroke();
  }
  g.beginPath();
  g.arc(s.x, s.y, 12 * (1 - p) + 4, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
  g.restore();
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** Relative luminance of a `#rgb`, `#rrggbb` or `rgb()` colour; null for any other form. */
function luminance(color: string): number | null {
  const text = color.trim();
  let rgb: number[] | null = null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    rgb = [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16));
  } else {
    const parts = /^rgba?\(([^)]+)\)$/i.exec(text)?.[1]?.split(/[\s,/]+/).filter(Boolean);
    if (parts && parts.length >= 3) rgb = parts.slice(0, 3).map(Number);
  }
  if (!rgb || rgb.some((v) => !Number.isFinite(v))) return null;
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * The plain fill for a word inside the theme's outline: whichever of the
 * theme's pale colours stands out from it most (a dark theme's surface is dark,
 * so it would vanish there).
 */
export function wordFill(t: ThemeTokens): string {
  const edge = luminance(t.outline);
  if (edge === null) return t.surface;
  const contrast = (c: string): number => {
    const l = luminance(c);
    return l === null ? 0 : (Math.max(l, edge) + 0.05) / (Math.min(l, edge) + 0.05);
  };
  return [t.surface, t['on-bg'], t['world-item']].reduce((best, c) => (contrast(c) > contrast(best) ? c : best));
}

/**
 * A word in the display font, centred on (x, y): `fill` inside a thick outline,
 * like the countdown's numbers. Shrunk to fit `maxWidth`; `scale` grows it about its middle.
 */
export function drawWord(g: G, t: ThemeTokens, text: string, x: number, y: number, size: number, fill: string, look: { alpha?: number; scale?: number; maxWidth?: number } = {}): void {
  const font = (px: number): string => `${t['weight-display']} ${px}px ${t['font-display']}`;
  g.save();
  g.font = font(size);
  const width = g.measureText(text).width;
  if (look.maxWidth && width > look.maxWidth) {
    size *= look.maxWidth / width;
    g.font = font(size);
  }
  g.translate(x, y);
  g.scale(look.scale ?? 1, look.scale ?? 1);
  g.globalAlpha = clamp(look.alpha ?? 1, 0, 1);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(4, size * 0.13);
  g.strokeStyle = t.outline;
  g.strokeText(text, 0, 0);
  g.fillStyle = fill;
  g.fillText(text, 0, 0);
  g.restore();
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

/** Tops in a bowl: two clashing in the middle with sparks, two more spinning, one of them low. */
export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-bg'];
  g.fillRect(0, 0, width, height);
  // Drawn 640 tall, as wide as the card is; the bowl is big enough that its rim curves in at the sides.
  const k = height / 640;
  g.save();
  g.scale(k, k);
  const W = width / k;
  const cx = W / 2;
  drawBowl(g, t, cx, 320, Math.min(W * 0.44, 1250), 0, [], false);
  const top = (x: number, y: number, size: number, color: ColorId, avatar: AvatarSpec, spin: number, turn: number, dash?: { x: number; y: number }): void => {
    const c = playerColor(color);
    g.save();
    g.translate(x, y);
    g.scale(size, size);
    drawTop(g, t, 0, 0, c, { turn, spin, seat: 0, dash: dash ?? null }, 0);
    drawSpinRing(g, t, 0, 0, spin, c, 0);
    g.restore();
    drawAvatar(g, avatar, x, y - 6 * size, 52 * size, { expression: avatar.color === 'sky' ? 'hit' : 'happy' });
  };
  top(cx - 205, 340, 3.5, 'cherry', { color: 'cherry', body: 'bean', face: 'cheeky', extra: 'cap' }, 92, 0.4, { x: 1, y: -0.1 });
  top(cx + 205, 300, 3.5, 'sky', { color: 'sky', body: 'round', face: 'wide', extra: 'none' }, 48, 2.1);
  top(W * 0.2, 330, 2.8, 'lime', { color: 'lime', body: 'drop', face: 'dots', extra: 'none' }, 75, 1.2);
  top(W * 0.8, 340, 2.8, 'honey', { color: 'honey', body: 'star', face: 'dots', extra: 'none' }, 22, 3.0);
  g.save();
  g.translate(cx, 322);
  g.scale(3, 3);
  drawSpark(g, t, { x: 0, y: 0, at: -120, power: 1, colors: [playerColor('cherry').base, playerColor('sky').base] }, 0);
  g.restore();
  g.restore();
}
