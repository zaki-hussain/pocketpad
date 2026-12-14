// Boom Toss's drawing: the arena, bombs, blasts, power-ups and the little
// markers round each bomber. Every colour that is not a player's comes from the
// theme.

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU } from '../../sdk/helpers.ts';
import { ARENA, COLS, CRATE, ROWS, TILE, VOID, WALL, cellAt } from './arena.ts';
import type { Blast, Burst, PowerKind, ThrowPlan } from './world.ts';

/** How tall the front face of a wall looks: walls are seen a little from the front. */
const DEPTH = 12;

type G = CanvasRenderingContext2D;
type Ramp = Pick<PlayerColor, 'base' | 'dark'>;

// ---------------------------------------------------------------------------
// The arena
// ---------------------------------------------------------------------------

/** The floor, walls, crates and closed-off tiles. `warning` is the ring about to close. */
export function drawArena(g: G, t: ThemeTokens, cells: Uint8Array, warning: number, now: number): void {
  const line = t['outline-width'] * 2;
  g.beginPath();
  g.roundRect(ARENA.x - 16, ARENA.y - 16, ARENA.w + 32, ARENA.h + 32, t['radius-l']);
  g.fillStyle = t['world-wall-edge'];
  g.fill();
  g.fillStyle = t['world-ground'];
  g.fillRect(ARENA.x, ARENA.y, ARENA.w, ARENA.h);
  g.fillStyle = t['world-ground-2'];
  for (let r = 0; r < ROWS; r++) for (let c = r % 2; c < COLS; c += 2) g.fillRect(ARENA.x + c * TILE, ARENA.y + r * TILE, TILE, TILE);

  const at = (c: number, r: number) => ({ x: ARENA.x + c * TILE, y: ARENA.y + r * TILE });
  const cell = (c: number, r: number): number => cellAt(cells, c, r);

  // Closed tiles: a sunken dark floor.
  g.fillStyle = t['world-void'];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (cell(c, r) === VOID) g.fillRect(at(c, r).x - 0.5, at(c, r).y - 0.5, TILE + 1, TILE + 1);

  // Walls: one solid shape, a lighter top and a darker front face where the wall ends.
  const isWall = (c: number, r: number): boolean => cell(c, r) === WALL && c >= 0 && c < COLS && r >= 0 && r < ROWS;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (!isWall(c, r)) continue;
      const { x, y } = at(c, r);
      g.fillStyle = t['world-wall'];
      g.fillRect(x, y, TILE, TILE);
      if (!isWall(c, r + 1)) {
        g.fillStyle = t['world-wall-edge'];
        g.fillRect(x, y + TILE - DEPTH, TILE, DEPTH);
      }
      if (!isWall(c, r - 1)) {
        const left = isWall(c - 1, r) && !isWall(c - 1, r - 1) ? 0 : line;
        const right = isWall(c + 1, r) && !isWall(c + 1, r - 1) ? 0 : line;
        g.fillStyle = t['world-ground-2'];
        g.globalAlpha = 0.25;
        g.fillRect(x + left, y + line, TILE - left - right, 7);
        g.globalAlpha = 1;
      }
    }
  }
  g.lineWidth = line;
  g.lineCap = 'round';
  g.strokeStyle = t['world-wall-edge'];
  g.beginPath();
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (!isWall(c, r)) continue;
      const { x, y } = at(c, r);
      if (!isWall(c - 1, r)) {
        g.moveTo(x, y);
        g.lineTo(x, y + TILE);
      }
      if (!isWall(c + 1, r)) {
        g.moveTo(x + TILE, y);
        g.lineTo(x + TILE, y + TILE);
      }
      if (!isWall(c, r - 1)) {
        g.moveTo(x, y);
        g.lineTo(x + TILE, y);
      }
      if (!isWall(c, r + 1)) {
        g.moveTo(x, y + TILE);
        g.lineTo(x + TILE, y + TILE);
      }
    }
  }
  g.stroke();

  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (cell(c, r) === CRATE) drawCrate(g, t, at(c, r).x, at(c, r).y);

  if (warning >= 0) drawWarning(g, t, warning, now);
}

/** Relative luminance of a `#rgb` or `#rrggbb` colour; 0.5 for any other form. */
function luminance(color: string): number {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return 0.5;
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = Number.parseInt(full.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Of two colours, the one that stands out more on `fill`. */
function contrasting(fill: string, a: string, b: string): string {
  const f = luminance(fill);
  const ratio = (x: string): number => {
    const l = luminance(x);
    return (Math.max(l, f) + 0.05) / (Math.min(l, f) + 0.05);
  };
  return ratio(b) > ratio(a) ? b : a;
}

/**
 * The ring about to close: hazard stripes over the whole band, walls and crates
 * included, pulsing, with a thick `bad` line along its inner edge, the line to
 * get inside. The band is `warn`; the stripes are `outline` or `world-item`,
 * whichever stands out more on it (ink on gold, or white on Sketchbook's brown).
 */
function drawWarning(g: G, t: ThemeTokens, ring: number, now: number): void {
  const x0 = ARENA.x + ring * TILE;
  const y0 = ARENA.y + ring * TILE;
  const w = ARENA.w - ring * 2 * TILE;
  const h = ARENA.h - ring * 2 * TILE;
  const pulse = 0.5 + 0.5 * Math.sin(now / 110);
  g.save();
  // The band: the ring's outer rectangle less its inner one.
  g.beginPath();
  g.rect(x0, y0, w, h);
  g.rect(x0 + TILE, y0 + TILE, w - 2 * TILE, h - 2 * TILE);
  g.clip('evenodd');
  g.globalAlpha = 0.72 + 0.2 * pulse;
  g.fillStyle = t.warn;
  g.fillRect(x0, y0, w, h);
  // Stripes slant across and creep along.
  const step = 36;
  const shift = (now / 30) % (step * 2);
  g.globalAlpha = 0.55 + 0.25 * pulse;
  g.fillStyle = contrasting(t.warn, t.outline, t['world-item']);
  g.beginPath();
  for (let s = -h - step * 2 + shift; s < w + h; s += step * 2) {
    g.moveTo(x0 + s, y0 + h);
    g.lineTo(x0 + s + step, y0 + h);
    g.lineTo(x0 + s + step + h, y0);
    g.lineTo(x0 + s + h, y0);
    g.closePath();
  }
  g.fill();
  g.restore();
  // The edge of the safe ground.
  g.save();
  g.lineJoin = 'round';
  g.globalAlpha = 1;
  g.strokeStyle = t.outline;
  g.lineWidth = 12;
  g.strokeRect(x0 + TILE, y0 + TILE, w - 2 * TILE, h - 2 * TILE);
  g.strokeStyle = t.bad;
  g.lineWidth = 7 + 3 * pulse;
  g.strokeRect(x0 + TILE, y0 + TILE, w - 2 * TILE, h - 2 * TILE);
  g.restore();
}

function drawCrate(g: G, t: ThemeTokens, x: number, y: number): void {
  const inset = 5;
  const line = t['outline-width'] * 1.6;
  const w = TILE - inset * 2;
  g.beginPath();
  g.roundRect(x + inset, y + inset, w, w, t['radius-s'] / 2);
  g.fillStyle = t['world-line'];
  g.fill();
  g.fillStyle = t['world-wall'];
  g.globalAlpha = 0.45;
  g.fillRect(x + inset + 2, y + inset + w - DEPTH, w - 4, DEPTH - 2);
  g.globalAlpha = 1;
  g.lineWidth = line;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  // Planks: a cross brace.
  g.beginPath();
  g.globalAlpha = 0.4;
  g.lineWidth = line * 0.7;
  g.moveTo(x + inset + 8, y + inset + 8);
  g.lineTo(x + inset + w - 8, y + inset + w - DEPTH - 4);
  g.moveTo(x + inset + w - 8, y + inset + 8);
  g.lineTo(x + inset + 8, y + inset + w - DEPTH - 4);
  g.stroke();
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// Bombs and blasts
// ---------------------------------------------------------------------------

export interface BombLook {
  /** Fuse left, 1 to 0, or null while it has not landed. */
  fuse: number | null;
  /** Lift off the ground, for a bomb in the air. */
  lift?: number;
  scale?: number;
  /** Draw the shadow under it. Default true. */
  shadow?: boolean;
}

/** A round bomb in its thrower's colour, with a fizzing fuse. It flashes faster as the fuse runs down. */
export function drawBomb(g: G, t: ThemeTokens, x: number, y: number, color: Ramp, now: number, look: BombLook): void {
  const s = look.scale ?? 1;
  const lift = look.lift ?? 0;
  const fuse = look.fuse;
  // Swells a little in its last moments.
  const swell = fuse === null ? 1 : 1 + Math.max(0, 0.35 - fuse) * 0.6;
  const r = 16 * s * swell;
  if (look.shadow !== false) {
    g.beginPath();
    g.ellipse(x, y + 8 * s, r * (1 - Math.min(0.5, lift / 400)), r * 0.38, 0, 0, TAU);
    g.fillStyle = t['world-shadow'];
    g.fill();
  }
  const cy = y - lift;
  // The fuse: a short curl and a spark.
  g.beginPath();
  g.moveTo(x + r * 0.5, cy - r * 0.72);
  g.quadraticCurveTo(x + r * 0.9, cy - r * 1.35, x + r * 1.15, cy - r * 1.05);
  g.lineWidth = 3.5 * s;
  g.lineCap = 'round';
  g.strokeStyle = t.outline;
  g.stroke();
  const flicker = 0.75 + 0.25 * Math.sin(now / 40 + x);
  g.beginPath();
  g.arc(x + r * 1.15, cy - r * 1.05, 6 * s * flicker, 0, TAU);
  g.fillStyle = t.warn;
  g.fill();
  g.beginPath();
  g.arc(x + r * 1.15, cy - r * 1.05, 2.8 * s * flicker, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
  // The body.
  g.beginPath();
  g.arc(x, cy, r, 0, TAU);
  // Flashing: slow at first, quick at the end.
  const flash = fuse !== null && Math.sin((1 - fuse) * (1 - fuse) * 70) > 0.35;
  g.fillStyle = flash ? t['world-item'] : color.base;
  g.fill();
  g.lineWidth = t['outline-width'] * 1.3 * s;
  g.strokeStyle = t.outline;
  g.stroke();
  // A cap where the fuse goes in, and a shine.
  g.beginPath();
  g.roundRect(x + r * 0.28, cy - r * 0.98, r * 0.5, r * 0.4, 3 * s);
  g.fillStyle = color.dark;
  g.fill();
  g.beginPath();
  g.arc(x - r * 0.35, cy - r * 0.35, r * 0.24, 0, TAU);
  g.fillStyle = t['world-item'];
  g.globalAlpha = 0.65;
  g.fill();
  g.globalAlpha = 1;
}

/** Traces the blast's shape: each ray as far as it got before a wall. */
function blastPath(g: G, b: Blast, k: number): void {
  const n = b.rays.length;
  g.beginPath();
  for (let i = 0; i <= n; i++) {
    const ray = b.rays[i % n]! * k;
    const a = (i / n) * TAU;
    const x = b.x + Math.cos(a) * ray;
    const y = b.y + Math.sin(a) * ray;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.closePath();
}

/** A blast, `age` 0 to 1 through its showing: it bursts out to its full reach, stopped by walls, then fades. */
export function drawBlast(g: G, t: ThemeTokens, b: Blast, age: number): void {
  if (age < 0 || age >= 1) return;
  const grow = Math.min(1, 0.55 + age * 4);
  const fade = age < 0.35 ? 1 : 1 - (age - 0.35) / 0.65;
  g.save();
  if (t.glow > 0) {
    g.shadowBlur = t.glow * 2;
    g.shadowColor = t.warn;
  }
  g.globalAlpha = 0.9 * fade;
  blastPath(g, b, grow);
  g.fillStyle = t.warn;
  g.fill();
  g.lineWidth = t['outline-width'] * 1.6;
  g.strokeStyle = t.bad;
  g.stroke();
  g.shadowBlur = 0;
  g.globalAlpha = fade;
  blastPath(g, b, grow * 0.55);
  g.fillStyle = t['world-item'];
  g.fill();
  g.restore();
}

/** Where a bomb will come down with the charge so far, and how far its blast will reach. */
export function drawAim(
  g: G,
  t: ThemeTokens,
  fromX: number,
  fromY: number,
  plan: Pick<ThrowPlan, 'to' | 'rest' | 'roll'>,
  reach: number,
  color: Ramp,
  now: number,
  inArena = true,
): void {
  const { x: toX, y: toY } = plan.to;
  const { x: restX, y: restY } = plan.rest;
  const d = Math.hypot(toX - fromX, toY - fromY);
  g.save();
  // Kept to the arena, so a throw at the edge does not spill onto the backdrop.
  if (inArena) {
    g.beginPath();
    g.rect(ARENA.x, ARENA.y, ARENA.w, ARENA.h);
    g.clip();
  }
  // A dotted arc, rising off the ground.
  const peak = 40 + d * 0.22;
  const dots = Math.max(3, Math.round(d / 34));
  const drift = (now / 400) % 1;
  g.fillStyle = color.base;
  g.strokeStyle = t.outline;
  g.lineWidth = 2;
  for (let i = 1; i < dots; i++) {
    const k = (i + drift) / dots;
    if (k >= 1) continue;
    const x = fromX + (toX - fromX) * k;
    const y = fromY + (toY - fromY) * k - 4 * peak * k * (1 - k) * 0.6;
    g.beginPath();
    g.arc(x, y, 5, 0, TAU);
    g.globalAlpha = 0.85;
    g.fill();
    g.globalAlpha = 0.5;
    g.stroke();
  }
  // A bomb that rolls on (bouncy): its way along the floor to where it will burst.
  const rolled = Math.hypot(restX - toX, restY - toY);
  if (rolled > 30) {
    g.globalAlpha = 0.85;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.setLineDash([2, 14]);
    g.lineDashOffset = -now / 25;
    g.lineWidth = 9;
    g.strokeStyle = color.dark;
    g.beginPath();
    plan.roll.forEach((p, i) => (i === 0 ? g.moveTo(p.x, p.y) : g.lineTo(p.x, p.y)));
    g.stroke();
    g.setLineDash([]);
  }
  // The blast's reach, dashed, round where it will burst.
  g.globalAlpha = 0.75;
  g.setLineDash([12, 10]);
  g.lineDashOffset = -now / 40;
  g.lineWidth = 4;
  g.strokeStyle = color.base;
  g.beginPath();
  g.arc(restX, restY, reach, 0, TAU);
  g.stroke();
  g.setLineDash([]);
  g.globalAlpha = 0.18;
  g.fillStyle = color.base;
  g.fill();
  // The spot it lands on.
  g.globalAlpha = 0.9;
  g.lineWidth = 4;
  g.strokeStyle = color.dark;
  g.beginPath();
  g.moveTo(toX - 10, toY - 10);
  g.lineTo(toX + 10, toY + 10);
  g.moveTo(toX + 10, toY - 10);
  g.lineTo(toX - 10, toY + 10);
  g.stroke();
  // And, if it rolls on, the spot it bursts on: a ring round a dot.
  if (rolled > 30) {
    g.beginPath();
    g.arc(restX, restY, 12, 0, TAU);
    g.stroke();
    g.beginPath();
    g.arc(restX, restY, 4, 0, TAU);
    g.fillStyle = color.dark;
    g.fill();
  }
  g.restore();
}

/** Throw held point blank at a wall or the edge: nowhere to land. A cross just in front. */
export function drawBlocked(g: G, t: ThemeTokens, x: number, y: number, angle: number): void {
  const cx = x + Math.cos(angle) * 46;
  const cy = y + Math.sin(angle) * 46;
  g.save();
  g.lineCap = 'round';
  for (const [color, width] of [
    [t.outline, 11],
    [t.bad, 6],
  ] as const) {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(cx - 9, cy - 9);
    g.lineTo(cx + 9, cy + 9);
    g.moveTo(cx + 9, cy - 9);
    g.lineTo(cx - 9, cy + 9);
    g.stroke();
  }
  g.restore();
}

/** A small wedge on the ground in front of a bomber: the way a throw goes. */
export function drawFacing(g: G, t: ThemeTokens, x: number, y: number, angle: number, color: Ramp): void {
  const d = 40;
  g.save();
  g.translate(x + Math.cos(angle) * d, y + Math.sin(angle) * d);
  g.rotate(angle);
  g.beginPath();
  g.moveTo(10, 0);
  g.lineTo(-6, -10);
  g.lineTo(-2, 0);
  g.lineTo(-6, 10);
  g.closePath();
  g.fillStyle = color.base;
  g.fill();
  g.lineWidth = 2.5;
  g.lineJoin = 'round';
  g.strokeStyle = color.dark;
  g.stroke();
  g.restore();
  void t;
}

/** The soft bubble round a shielded bomber. */
export function drawShield(g: G, t: ThemeTokens, x: number, y: number, now: number): void {
  const r = 42 + Math.sin(now / 160) * 2;
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = t['world-item'];
  g.globalAlpha = 0.2;
  g.fill();
  g.globalAlpha = 0.9;
  g.lineWidth = t['outline-width'] * 1.4;
  g.strokeStyle = t['world-item'];
  g.stroke();
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// Hearts and power-ups
// ---------------------------------------------------------------------------

function heartPath(g: G, x: number, y: number, s: number): void {
  g.beginPath();
  g.moveTo(x, y + s * 0.85);
  g.bezierCurveTo(x - s * 1.2, y + s * 0.05, x - s * 0.95, y - s * 0.95, x, y - s * 0.35);
  g.bezierCurveTo(x + s * 0.95, y - s * 0.95, x + s * 1.2, y + s * 0.05, x, y + s * 0.85);
  g.closePath();
}

/** A row of small hearts, centred on (x, y). */
export function drawHearts(g: G, t: ThemeTokens, x: number, y: number, filled: number, total: number): void {
  const gap = 20;
  const left = x - ((total - 1) * gap) / 2;
  g.save();
  g.lineWidth = 2.5;
  g.strokeStyle = t.outline;
  for (let i = 0; i < total; i++) {
    heartPath(g, left + i * gap, y, 8);
    g.fillStyle = i < filled ? t.bad : t['world-shadow'];
    g.globalAlpha = i < filled ? 1 : 0.6;
    g.fill();
    g.globalAlpha = i < filled ? 0.9 : 0.35;
    g.stroke();
  }
  g.restore();
}

/** Width of the hearts drawn by drawHearts, for lining things up beside them. */
export function heartsWidth(total: number): number {
  return (total - 1) * 20 + 18;
}

/** A power's glyph in the current fill colour, `s` about half its size. The same pictures as the phone's icons. */
export function powerGlyph(g: G, kind: PowerKind, x: number, y: number, s: number): void {
  if (kind === 'shield') {
    g.beginPath();
    g.moveTo(x, y - s);
    g.lineTo(x + s * 0.85, y - s * 0.65);
    g.lineTo(x + s * 0.85, y - s * 0.05);
    g.quadraticCurveTo(x + s * 0.75, y + s * 0.75, x, y + s);
    g.quadraticCurveTo(x - s * 0.75, y + s * 0.75, x - s * 0.85, y - s * 0.05);
    g.lineTo(x - s * 0.85, y - s * 0.65);
    g.closePath();
    g.fill();
    return;
  }
  if (kind === 'speed') {
    g.beginPath();
    g.moveTo(x + s * 0.2, y - s);
    g.lineTo(x - s * 0.6, y + s * 0.15);
    g.lineTo(x - s * 0.05, y + s * 0.15);
    g.lineTo(x - s * 0.25, y + s);
    g.lineTo(x + s * 0.6, y - s * 0.2);
    g.lineTo(x + s * 0.05, y - s * 0.2);
    g.closePath();
    g.fill();
    return;
  }
  if (kind === 'blast') {
    // A flame.
    g.beginPath();
    g.moveTo(x + s * 0.05, y - s);
    g.bezierCurveTo(x + s * 0.2, y - s * 0.4, x + s * 0.8, y - s * 0.2, x + s * 0.8, y + s * 0.3);
    g.arc(x, y + s * 0.3, s * 0.8, 0, Math.PI);
    g.bezierCurveTo(x - s * 0.8, y - s * 0.1, x - s * 0.5, y - s * 0.35, x - s * 0.3, y - s * 0.45);
    g.bezierCurveTo(x - s * 0.25, y - s * 0.15, x - s * 0.1, y, x, y);
    g.bezierCurveTo(x - s * 0.05, y - s * 0.5, x - s * 0.15, y - s * 0.7, x + s * 0.05, y - s);
    g.closePath();
    g.fill();
    return;
  }
  if (kind === 'double') {
    // A bomb with its fuse, like the phone's bomb icon.
    g.beginPath();
    g.arc(x - s * 0.12, y + s * 0.18, s * 0.68, 0, TAU);
    g.fill();
    g.save();
    g.lineWidth = s * 0.26;
    g.lineCap = 'round';
    g.strokeStyle = g.fillStyle;
    g.beginPath();
    g.moveTo(x + s * 0.35, y - s * 0.3);
    g.lineTo(x + s * 0.62, y - s * 0.58);
    g.moveTo(x + s * 0.88, y - s * 0.95);
    g.lineTo(x + s * 0.88, y - s * 0.75);
    g.moveTo(x + s * 1.05, y - s * 0.6);
    g.lineTo(x + s * 0.88, y - s * 0.6);
    g.stroke();
    g.restore();
    return;
  }
  // Bouncy: a ball on the move, like the phone's kick icon.
  g.beginPath();
  g.arc(x + s * 0.2, y + s * 0.05, s * 0.62, 0, TAU);
  g.fill();
  g.save();
  g.lineWidth = s * 0.26;
  g.lineCap = 'round';
  g.strokeStyle = g.fillStyle;
  g.beginPath();
  g.moveTo(x - s * 1.0, y - s * 0.4);
  g.lineTo(x - s * 0.62, y - s * 0.4);
  g.moveTo(x - s * 1.1, y + s * 0.05);
  g.lineTo(x - s * 0.75, y + s * 0.05);
  g.moveTo(x - s * 1.0, y + s * 0.5);
  g.lineTo(x - s * 0.62, y + s * 0.5);
  g.stroke();
  g.restore();
}

export function drawPickup(g: G, t: ThemeTokens, kind: PowerKind, x: number, y: number, age: number, leftMs: number): void {
  // Blinks for its last three seconds.
  if (leftMs < 3000 && Math.floor(leftMs / 150) % 2 === 0) return;
  // Pops up out of the crate.
  const grow = Math.min(1, age / 220);
  const pop = age < 400 ? Math.sin((age / 400) * Math.PI) * 18 : 0;
  const bob = Math.sin(age / 240) * 4;
  const r = 24 * grow;
  g.beginPath();
  g.ellipse(x, y + 20, r * 0.8, r * 0.28, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
  const cy = y + bob - 4 - pop;
  g.beginPath();
  g.arc(x, cy, r, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineWidth = t['outline-width'] * 1.4;
  g.strokeStyle = t.outline;
  g.stroke();
  g.fillStyle = t.outline;
  powerGlyph(g, kind, x, cy, r * 0.58);
}

/** A power running out: its glyph in a small badge, with a ring that drains and blinks for the last two seconds. */
export function drawPowerBadge(g: G, t: ThemeTokens, kind: PowerKind, x: number, y: number, leftMs: number | null, totalMs: number): void {
  if (leftMs !== null && leftMs < 2000 && Math.floor(leftMs / 150) % 2 === 0) return;
  const r = 12;
  g.save();
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = t.outline;
  g.stroke();
  g.fillStyle = t.outline;
  powerGlyph(g, kind, x, y, r * 0.62);
  if (leftMs !== null) {
    g.lineWidth = 4;
    g.lineCap = 'round';
    g.globalAlpha = 0.2;
    g.beginPath();
    g.arc(x, y, r + 4, 0, TAU);
    g.stroke();
    g.globalAlpha = 1;
    g.beginPath();
    g.arc(x, y, r + 4, -Math.PI / 2, -Math.PI / 2 + TAU * Math.max(0, Math.min(1, leftMs / totalMs)));
    g.stroke();
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// Bursts
// ---------------------------------------------------------------------------

/** Scorch marks lie on the floor under everything. */
export function drawScorch(g: G, t: ThemeTokens, b: Burst, now: number): void {
  const k = (now - b.at) / 4000;
  if (k >= 1) return;
  g.beginPath();
  g.ellipse(b.x, b.y + 4, 34, 22, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.globalAlpha = 1 - k;
  g.fill();
  g.globalAlpha = 1;
}

export function drawBurst(g: G, t: ThemeTokens, b: Burst, now: number): void {
  const age = (now - b.at) / 1000;
  if (b.kind === 'scorch') return;
  if (b.kind === 'crate') {
    const k = Math.min(1, age / 0.5);
    g.fillStyle = t['world-line'];
    g.strokeStyle = t['world-wall-edge'];
    g.lineWidth = 3;
    g.globalAlpha = 1 - k;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.4;
      const d = 10 + 50 * k;
      g.save();
      g.translate(b.x + Math.cos(a) * d, b.y + Math.sin(a) * d + 30 * k * k);
      g.rotate(a + k * 4);
      g.beginPath();
      g.rect(-9, -5, 18, 10);
      g.fill();
      g.stroke();
      g.restore();
    }
    g.globalAlpha = 1;
    return;
  }
  if (b.kind === 'shield') {
    const k = Math.min(1, age / 0.4);
    g.beginPath();
    g.arc(b.x, b.y, 42 + 34 * k, 0, TAU);
    g.lineWidth = 7 * (1 - k);
    g.strokeStyle = t['world-item'];
    g.globalAlpha = 1 - k;
    g.stroke();
    g.globalAlpha = 1;
    return;
  }
  if (b.kind === 'heart') {
    // A heart floats up off the bomber and fades.
    const k = Math.min(1, age / 0.9);
    g.save();
    g.globalAlpha = 1 - k * k;
    heartPath(g, b.x + 28, b.y - 50 - 50 * k, 14 * (1 + 0.3 * Math.sin(k * Math.PI)));
    g.fillStyle = t.bad;
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = t.outline;
    g.stroke();
    g.restore();
    return;
  }
  if (b.kind === 'land') {
    const k = Math.min(1, age / 0.3);
    g.beginPath();
    g.ellipse(b.x, b.y + 6, 14 + 22 * k, 6 + 8 * k, 0, 0, TAU);
    g.strokeStyle = t['world-line'];
    g.lineWidth = 4 * (1 - k);
    g.globalAlpha = 1 - k;
    g.stroke();
    g.globalAlpha = 1;
    return;
  }
  // A puff where a power-up was taken.
  const k = Math.min(1, age / 0.3);
  g.beginPath();
  g.arc(b.x, b.y, 26 + 22 * k, 0, TAU);
  g.fillStyle = t['world-item'];
  g.globalAlpha = 0.7 * (1 - k);
  g.fill();
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-ground'];
  g.fillRect(0, 0, width, height);
  const k = height / 360;
  g.save();
  g.scale(k, k);
  const W = width / k;
  const tile = 90;
  g.fillStyle = t['world-ground-2'];
  for (let r = 0; r < 4; r++) for (let c = r % 2; c * tile < W; c += 2) g.fillRect(c * tile, r * tile, tile, tile);
  // A wall the bomb sails over, and a crate.
  const wx = Math.round((W * 0.47) / tile) * tile - tile / 2;
  g.beginPath();
  g.rect(wx, 40, tile, tile * 1.5);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.fillStyle = t['world-wall-edge'];
  g.fillRect(wx, 40 + tile * 1.5 - 16, tile, 16);
  g.lineWidth = t['outline-width'] * 2.5;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  g.save();
  g.translate(W * 0.6, 230);
  g.scale(tile / TILE, tile / TILE);
  drawCrate(g, t, 0, 0);
  g.restore();

  const red = playerColor('cherry');
  // The red one lobs a bomb over the wall at the blue one, who is caught in a blast.
  const from = { x: W * 0.17, y: 215 };
  const to = { x: W * 0.8, y: 205 };
  const blast: Blast = { x: to.x - 10, y: to.y - 5, r: 165, at: 0, rays: Array.from({ length: 72 }, () => 165), ownerId: 'card' };
  drawBlast(g, t, blast, 0.12);
  drawAim(g, t, from.x, from.y, { to, rest: to, roll: [to] }, 0, red, 0, false);
  const d = Math.hypot(to.x - from.x, to.y - from.y);
  const lift = (40 + d * 0.22) * 0.6;
  drawBomb(g, t, (from.x + to.x) / 2, (from.y + to.y) / 2, red, 0, { fuse: null, lift, scale: 2.6 });
  drawAvatar(g, { color: 'cherry', body: 'bean', face: 'cheeky', extra: 'cap' }, from.x, from.y, 230, { expression: 'happy', shadow: t['world-shadow'] });
  drawAvatar(g, { color: 'sky', body: 'round', face: 'wide', extra: 'none' }, to.x + 40, to.y, 210, { expression: 'hit' });
  g.restore();
}
