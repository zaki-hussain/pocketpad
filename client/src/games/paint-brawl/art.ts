// Paint Brawl's drawing: the painted floor, bases and blocks, the side bar, the
// players' blasters, blobs and splats, the bucket, the big countdown, the
// round's reveal, and the library card. Paint and everything a side owns is in
// the theme's `team-1` and `team-2`; every other colour comes from the theme too.
// Players themselves are drawn by the host, with the shared avatar.

import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU, clamp, ease } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { CHUNK } from './rules.ts';
import type { Arena, Floor, Side } from './rules.ts';

type G = CanvasRenderingContext2D;

// ---------------------------------------------------------------------------
// Where things go on the 1920×1080 stage
// ---------------------------------------------------------------------------

/**
 * The side bar takes the score strip's place (the strip is not used): a cap
 * for each side at the ends, the share track between, and each side's faces in
 * a row under the track. It stops short of the HUD clock in the top right.
 */
export const BAR: Rect = { x: 96, y: 54, w: 1920 - 96 - 290, h: 80 };
export const CAP_W = 220;
export const TRACK: Rect = { x: BAR.x + CAP_W + 16, y: BAR.y + 12, w: BAR.w - CAP_W * 2 - 32, h: 56 };
/** The row of faces under the track: its middle, and a face's size. */
export const FACES_Y = 158;
export const FACE = 46;
/** The box the floor is fitted into, inside the TV-safe area and under the faces. */
export const AREA: Rect = { x: 112, y: 206, w: 1696, h: 808 };
/** The wall round the floor. */
export const FRAME = 12;

/** Where the floor is drawn: its top-left on the stage and the size of a cell, in stage pixels. */
export interface View {
  x: number;
  y: number;
  zoom: number;
  w: number;
  h: number;
}

export function viewFor(cols: number, rows: number): View {
  const zoom = Math.min(AREA.w / cols, AREA.h / rows);
  const w = cols * zoom;
  const h = rows * zoom;
  return { x: AREA.x + (AREA.w - w) / 2, y: AREA.y + (AREA.h - h) / 2, zoom, w, h };
}

export function teamColor(t: ThemeTokens, side: Side): string {
  return side === 1 ? t['team-1'] : t['team-2'];
}

/** Theme numbers can be missing in odd themes: fall back to something sane. */
const num = (value: number, fallback: number): number => (Number.isFinite(value) && value > 0 ? value : fallback);

function roundRect(g: G, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  if (typeof g.roundRect === 'function') g.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
  else g.rect(x, y, w, h);
}

/** Text in the theme's ink on a halo of its surface: reads on paint, bare floor and caps, light theme or dark. */
function label(g: G, t: ThemeTokens, text: string, x: number, y: number, size: number, align: CanvasTextAlign = 'center'): void {
  g.font = `${t['weight-display']} ${Math.round(size)}px ${t['font-display']}`;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = num(t['outline-width'], 3) * 2.2;
  g.strokeStyle = t.surface;
  g.strokeText(text, x, y + size * 0.04);
  g.fillStyle = t.ink;
  g.fillText(text, x, y + size * 0.04);
}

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

/** A lit pip inside the outline: the surface, or the ink where the surface is as dark as the outline (dark themes). */
export function litColor(t: ThemeTokens): string {
  const edge = luminance(t.outline);
  if (edge === null) return t.surface;
  const contrast = (c: string): number => {
    const l = luminance(c);
    return l === null ? 0 : (Math.max(l, edge) + 0.05) / (Math.min(l, edge) + 0.05);
  };
  return contrast(t.ink) > contrast(t.surface) ? t.ink : t.surface;
}

/** A side's colour, darkened with the outline: rims and edges. */
function shade(g: G, t: ThemeTokens, side: Side, amount = 0.35): void {
  g.fillStyle = teamColor(t, side);
  g.fill();
  g.globalAlpha *= amount;
  g.fillStyle = t.outline;
  g.fill();
  g.globalAlpha /= amount;
}

// ---------------------------------------------------------------------------
// The floor
// ---------------------------------------------------------------------------

/** A painted cell is a round blob a little bigger than the cell, so paint looks like paint, not tiles. */
const BLOB = 0.74;
/** And a darker edge, so the shape of the paint reads on a pale floor. */
const RIM = 0.1;
/** Unpainted floor has big tiles of this many cells, in the theme's two floor colours. */
const TILE = 3;

/** Makes a canvas to draw on off screen, or null where there is none (tests). */
export type CanvasMaker = (width: number, height: number) => HTMLCanvasElement | null;

/**
 * The painted floor, kept on its own canvas and redrawn only where it changed:
 * the rules mark 4×4-cell chunks dirty, and only those are drawn again.
 */
export class PaintLayer {
  private readonly make: CanvasMaker;
  private canvas: HTMLCanvasElement | null = null;
  private g: G | null = null;
  private scale = 0;
  private cols = 0;
  private rows = 0;
  private floor: Floor | null = null;
  private key = '';
  private failed = false;

  constructor(make: CanvasMaker) {
    this.make = make;
  }

  /** Brings the layer up to date and draws it at `view`. */
  draw(target: G, floor: Floor, t: ThemeTokens, view: View): void {
    // Draw at the screen's real resolution (the stage may be scaled up on a big TV), within reason.
    const transform = typeof target.getTransform === 'function' ? target.getTransform() : null;
    const device = clamp(transform ? Math.hypot(transform.a, transform.b) : 1, 0.5, 2);
    const scale = Math.max(4, Math.round(view.zoom * device));
    if (!this.ensure(floor, scale)) return;
    const g = this.g!;

    const key = [t['world-ground'], t['world-ground-2'], t['team-1'], t['team-2'], t.outline].join('|');
    if (key !== this.key) {
      this.key = key;
      floor.allDirty = true;
    }
    if (floor.allDirty) {
      floor.allDirty = false;
      floor.dirty.fill(0);
      for (let cy = 0; cy < floor.chunkRows; cy++) for (let cx = 0; cx < floor.chunkCols; cx++) this.chunk(g, floor, cx, cy, t);
    } else {
      const { dirty, chunkCols } = floor;
      for (let i = 0; i < dirty.length; i++) {
        if (dirty[i] === 0) continue;
        dirty[i] = 0;
        this.chunk(g, floor, i % chunkCols, Math.floor(i / chunkCols), t);
      }
    }
    target.drawImage(this.canvas!, view.x, view.y, view.w, view.h);
  }

  private ensure(floor: Floor, scale: number): boolean {
    if (this.failed) return false;
    if (this.canvas && this.scale === scale && this.floor === floor && this.cols === floor.cols && this.rows === floor.rows) return true;
    const canvas = this.canvas ?? this.make(floor.cols * scale, floor.rows * scale);
    const g = canvas?.getContext('2d') ?? null;
    if (!canvas || !g) {
      this.failed = true;
      return false;
    }
    canvas.width = floor.cols * scale;
    canvas.height = floor.rows * scale;
    this.canvas = canvas;
    this.g = g;
    this.scale = scale;
    this.cols = floor.cols;
    this.rows = floor.rows;
    this.floor = floor;
    floor.allDirty = true;
    return true;
  }

  /** Redraws one chunk: bare floor, then the blobs of every painted cell that reaches into it. */
  private chunk(g: G, floor: Floor, cx: number, cy: number, t: ThemeTokens): void {
    const s = this.scale;
    const c0 = cx * CHUNK;
    const r0 = cy * CHUNK;
    const c1 = Math.min(floor.cols, c0 + CHUNK);
    const r1 = Math.min(floor.rows, r0 + CHUNK);
    g.save();
    g.beginPath();
    g.rect(c0 * s, r0 * s, (c1 - c0) * s, (r1 - r0) * s);
    g.clip();
    g.fillStyle = t['world-ground'];
    g.fillRect(c0 * s, r0 * s, (c1 - c0) * s, (r1 - r0) * s);
    g.fillStyle = t['world-ground-2'];
    for (let tr = Math.floor(r0 / TILE); tr * TILE < r1; tr++) {
      for (let tc = Math.floor(c0 / TILE); tc * TILE < c1; tc++) {
        if ((tc + tr) % 2 === 0) g.fillRect(tc * TILE * s, tr * TILE * s, TILE * s, TILE * s);
      }
    }
    // Blobs from the cells in the chunk and one cell round it: every rim first,
    // then every fill, so where the two sides meet neither one's rim shows.
    const lo = { c: Math.max(0, c0 - 1), r: Math.max(0, r0 - 1) };
    const hi = { c: Math.min(floor.cols, c1 + 1), r: Math.min(floor.rows, r1 + 1) };
    for (const pass of ['rim', 'fill'] as const) {
      const radius = (pass === 'rim' ? BLOB + RIM : BLOB) * s;
      for (const side of [1, 2] as const) {
        g.beginPath();
        let any = false;
        for (let r = lo.r; r < hi.r; r++) {
          for (let c = lo.c; c < hi.c; c++) {
            if (floor.owner[r * floor.cols + c] !== side) continue;
            const x = (c + 0.5) * s;
            const y = (r + 0.5) * s;
            g.moveTo(x + radius, y);
            g.arc(x, y, radius, 0, TAU);
            any = true;
          }
        }
        if (!any) continue;
        if (pass === 'rim') shade(g, t, side);
        else {
          g.fillStyle = teamColor(t, side);
          g.fill();
        }
      }
    }
    g.restore();
  }
}

/** The wall round the floor, drawn under the paint layer. */
export function drawFrame(g: G, t: ThemeTokens, view: View): void {
  const radius = num(t['radius-l'], 24);
  roundRect(g, view.x - FRAME, view.y - FRAME, view.w + FRAME * 2, view.h + FRAME * 2, radius);
  g.fillStyle = t['world-wall'];
  g.fill();
  g.lineWidth = num(t['outline-width'], 3) * 2;
  g.strokeStyle = t['world-wall-edge'];
  g.stroke();
  // Bare floor for frames drawn before the paint layer exists.
  g.fillStyle = t['world-ground'];
  g.fillRect(view.x, view.y, view.w, view.h);
}

/** Each side's base: a striped pad in the side's colour, half a disc against its end wall. */
export function drawBases(g: G, t: ThemeTokens, view: View, arena: Arena, now: number): void {
  const line = num(t['outline-width'], 3);
  const z = view.zoom;
  for (const side of [1, 2] as const) {
    const b = arena.bases[side];
    const x = view.x + b.x * z;
    const y = view.y + b.y * z;
    const r = b.r * z;
    const from = side === 1 ? -Math.PI / 2 : Math.PI / 2;
    g.save();
    g.beginPath();
    g.rect(view.x, view.y, view.w, view.h);
    g.clip();
    g.beginPath();
    g.moveTo(x, y - r);
    g.arc(x, y, r, from, from + Math.PI);
    g.closePath();
    shade(g, t, side, 0.18);
    g.clip();
    // Stripes that drift slowly outwards, so a base never reads as painted floor.
    g.strokeStyle = t.surface;
    g.globalAlpha = 0.28;
    g.lineWidth = z * 0.55;
    const gap = z * 1.4;
    const drift = ((now / 60) % gap) * (side === 1 ? 1 : -1);
    for (let k = -r * 2; k < r * 2; k += gap) {
      g.beginPath();
      g.moveTo(x + k + drift - r, y + r);
      g.lineTo(x + k + drift + r, y - r);
      g.stroke();
    }
    g.globalAlpha = 1;
    g.restore();
    g.beginPath();
    g.arc(x, y, r, from, from + Math.PI);
    g.lineWidth = line * 2;
    g.strokeStyle = t.outline;
    g.stroke();
    g.beginPath();
    g.arc(x, y, r - line * 2.5, from, from + Math.PI);
    g.lineWidth = line;
    g.strokeStyle = t.surface;
    g.globalAlpha = 0.6;
    g.stroke();
    g.globalAlpha = 1;
  }
}

/** The blocks: chunky walls and posts with a darker side under them. */
export function drawBlocks(g: G, t: ThemeTokens, view: View, arena: Arena): void {
  const line = num(t['outline-width'], 3);
  const z = view.zoom;
  const lift = z * 0.35;
  const radius = Math.min(num(t['radius-m'], 16), z * 0.6);
  for (const pass of ['side', 'top'] as const) {
    for (const w of arena.walls) {
      const x = view.x + w.x * z;
      const y = view.y + w.y * z;
      if (pass === 'side') roundRect(g, x, y, w.w * z, w.h * z, radius);
      else roundRect(g, x, y - lift, w.w * z, w.h * z, radius);
      g.fillStyle = pass === 'side' ? t['world-wall-edge'] : t['world-wall'];
      g.fill();
      g.lineWidth = line;
      g.strokeStyle = t['world-wall-edge'];
      g.stroke();
    }
    for (const p of arena.posts) {
      g.beginPath();
      g.arc(view.x + p.x * z, view.y + p.y * z - (pass === 'top' ? lift : 0), p.r * z, 0, TAU);
      g.fillStyle = pass === 'side' ? t['world-wall-edge'] : t['world-wall'];
      g.fill();
      g.lineWidth = line;
      g.strokeStyle = t['world-wall-edge'];
      g.stroke();
    }
  }
  // A soft shine on each top, so the blocks read as raised.
  g.globalAlpha = 0.18;
  g.fillStyle = t['world-item'];
  for (const w of arena.walls) {
    roundRect(g, view.x + w.x * z + line * 2, view.y + w.y * z - lift + line * 2, Math.max(0, w.w * z - line * 4), Math.max(0, Math.min(w.h * z * 0.3, z) - line), radius / 2);
    g.fill();
  }
  for (const p of arena.posts) {
    g.beginPath();
    g.ellipse(view.x + p.x * z - p.r * z * 0.25, view.y + p.y * z - lift - p.r * z * 0.35, p.r * z * 0.45, p.r * z * 0.28, -0.4, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// The side bar
// ---------------------------------------------------------------------------

export interface BarSide {
  side: Side;
  /** The share shown, eased towards the real one. */
  share: number;
  wins: number;
  /** The side's players, drawn from the outer end inwards: (x, y, size). */
  faces: ((x: number, y: number, size: number) => void)[];
}

/** Round wins needed for the game: the pips in each cap. */
const PIPS = 2;

/**
 * Left's share fills the track from the left, Right's from the right, bare floor
 * between, with a notch at half way: whoever is past the notch leads. Caps at
 * the ends hold each side's percentage and round wins.
 */
export function drawSideBar(g: G, t: ThemeTokens, left: BarSide, right: BarSide): void {
  const line = num(t['outline-width'], 3);
  const lip = num(t.lip, 6);
  for (const s of [left, right]) {
    const x = s.side === 1 ? BAR.x : BAR.x + BAR.w - CAP_W;
    roundRect(g, x, BAR.y + lip, CAP_W, BAR.h, num(t['radius-l'], 24));
    shade(g, t, s.side, 0.45);
    roundRect(g, x, BAR.y, CAP_W, BAR.h, num(t['radius-l'], 24));
    g.fillStyle = teamColor(t, s.side);
    g.fill();
    g.lineWidth = line * 1.5;
    g.strokeStyle = t.outline;
    g.stroke();
    // Round wins: two pips on the inner side of the cap.
    const px = s.side === 1 ? x + CAP_W - 30 : x + 30;
    for (let i = 0; i < PIPS; i++) {
      g.beginPath();
      g.arc(px, BAR.y + BAR.h / 2 + (i - 0.5) * 30, 11, 0, TAU);
      g.fillStyle = i < s.wins ? litColor(t) : t.outline;
      g.globalAlpha = i < s.wins ? 1 : 0.35;
      g.fill();
      g.globalAlpha = 1;
      g.lineWidth = line;
      g.strokeStyle = t.outline;
      g.stroke();
    }
    const tx = s.side === 1 ? x + (CAP_W - 44) / 2 : x + 44 + (CAP_W - 44) / 2;
    label(g, t, `${Math.round(s.share * 100)}%`, tx, BAR.y + BAR.h / 2, 54);
  }

  // The track: bare floor, with each side's share growing in from its end.
  const { x, y, w, h } = TRACK;
  roundRect(g, x, y + line * 1.5, w, h, h / 2);
  g.fillStyle = t['surface-edge'];
  g.fill();
  roundRect(g, x, y, w, h, h / 2);
  g.fillStyle = t['world-ground'];
  g.fill();
  g.save();
  roundRect(g, x, y, w, h, h / 2);
  g.clip();
  const lw = clamp(left.share, 0, 1) * w;
  const rw = clamp(right.share, 0, 1) * w;
  g.fillStyle = teamColor(t, 1);
  g.fillRect(x, y, lw, h);
  g.fillStyle = teamColor(t, 2);
  g.fillRect(x + w - rw, y, rw, h);
  g.fillStyle = t.outline;
  if (lw > 0) g.fillRect(x + lw - line / 2, y, line, h);
  if (rw > 0) g.fillRect(x + w - rw - line / 2, y, line, h);
  g.restore();
  roundRect(g, x, y, w, h, h / 2);
  g.lineWidth = line * 1.5;
  g.strokeStyle = t.outline;
  g.stroke();

  // The notch at half way, through the track with a point above and below.
  const mx = x + w / 2;
  g.fillStyle = t.outline;
  g.fillRect(mx - line, y - 4, line * 2, h + 8);
  for (const dir of [-1, 1]) {
    const ty = dir < 0 ? y - 4 : y + h + 4;
    g.beginPath();
    g.moveTo(mx - 11, ty + dir * 10);
    g.lineTo(mx + 11, ty + dir * 10);
    g.lineTo(mx, ty);
    g.closePath();
    g.fillStyle = litColor(t);
    g.fill();
    g.lineWidth = line;
    g.lineJoin = 'round';
    g.strokeStyle = t.outline;
    g.stroke();
  }

  // Each side's faces in a row under the track, from its own end.
  const step = FACE + 8;
  left.faces.forEach((face, i) => face(x + FACE / 2 + 6 + i * step, FACES_Y, FACE));
  right.faces.forEach((face, i) => face(x + w - FACE / 2 - 6 - i * step, FACES_Y, FACE));
}

// ---------------------------------------------------------------------------
// Players' things
// ---------------------------------------------------------------------------

/** The ring under a player's feet, in their side's colour with an outline, so it shows on any paint. */
export function drawTeamRing(g: G, t: ThemeTokens, x: number, y: number, size: number, side: Side, alpha = 1): void {
  g.save();
  g.globalAlpha = alpha;
  const rx = size * 0.42;
  const ry = size * 0.17;
  g.beginPath();
  g.ellipse(x + size * 0.03, y + size * 0.06, rx, ry, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
  g.beginPath();
  g.ellipse(x, y, rx, ry, 0, 0, TAU);
  g.lineWidth = size * 0.13;
  g.strokeStyle = t.outline;
  g.stroke();
  g.lineWidth = size * 0.075;
  g.strokeStyle = teamColor(t, side);
  g.stroke();
  g.restore();
}

/**
 * A stubby paint blaster in the side's colour, held at (x, y) and pointing along
 * (dx, dy): a barrel, a round paint tank on top and a nozzle. `kick` (0 to 1) is
 * the recoil just after a shot.
 */
export function drawBlaster(g: G, t: ThemeTokens, x: number, y: number, size: number, dx: number, dy: number, side: Side, kick: number): void {
  const line = Math.max(2, size * 0.035);
  const a = Math.atan2(dy, dx);
  g.save();
  g.translate(x - dx * kick * size * 0.08, y - dy * kick * size * 0.08);
  g.rotate(a);
  // Upside down when pointing left, so the tank stays on top.
  if (Math.cos(a) < 0) g.scale(1, -1);
  const len = size * 0.6;
  const th = size * 0.24;
  g.lineJoin = 'round';
  // Nozzle.
  roundRect(g, len * 0.42, -th * 0.28, len * 0.3, th * 0.56, th * 0.2);
  g.fillStyle = t.outline;
  g.fill();
  // Barrel.
  roundRect(g, -len * 0.4, -th / 2, len * 0.9, th, th / 2);
  g.fillStyle = teamColor(t, side);
  g.fill();
  g.lineWidth = line;
  g.strokeStyle = t.outline;
  g.stroke();
  // Paint tank on top.
  g.beginPath();
  g.arc(-len * 0.08, -th * 0.72, th * 0.62, 0, TAU);
  g.fillStyle = teamColor(t, side);
  g.fill();
  g.stroke();
  g.beginPath();
  g.arc(-len * 0.14, -th * 0.86, th * 0.2, 0, TAU);
  g.fillStyle = litColor(t);
  g.globalAlpha = 0.6;
  g.fill();
  g.restore();
}

/** Drops of a rival's paint on someone just hit. Deterministic per `seed`, so they stay put. */
export function drawDrips(g: G, t: ThemeTokens, x: number, y: number, size: number, side: Side, seed: number, k: number): void {
  const line = Math.max(2, size * 0.03);
  g.save();
  g.globalAlpha = clamp(k, 0, 1);
  for (let i = 0; i < 6; i++) {
    const a = seed * 1.7 + i * 2.39;
    const d = size * (0.12 + 0.2 * ((i * 37 + seed * 11) % 7) / 7);
    const r = size * (0.07 + 0.035 * (i % 3));
    g.beginPath();
    g.arc(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.9, r, 0, TAU);
    g.fillStyle = teamColor(t, side);
    g.fill();
    g.lineWidth = line;
    g.strokeStyle = t.outline;
    g.stroke();
  }
  g.restore();
}

/** The bubble round someone just back at base. Blinks as it runs out. */
export function drawBubble(g: G, t: ThemeTokens, x: number, y: number, size: number, left: number, now: number): void {
  if (left < 500 && Math.floor(left / 100) % 2 === 0) return;
  const r = size * (0.62 + 0.03 * Math.sin(now / 130));
  g.save();
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = t['world-item'];
  g.globalAlpha = 0.16;
  g.fill();
  g.globalAlpha = 0.85;
  g.lineWidth = Math.max(3, size * 0.05);
  g.strokeStyle = t['world-item'];
  g.stroke();
  g.beginPath();
  g.arc(x, y, r, -2.4, -1.7);
  g.lineCap = 'round';
  g.lineWidth = Math.max(4, size * 0.07);
  g.stroke();
  g.restore();
}

/** Dots along the arc home, in the side's colour, behind someone flying back to base. */
export function drawFlightTrail(g: G, t: ThemeTokens, points: readonly { x: number; y: number }[], size: number, side: Side): void {
  g.save();
  points.forEach((p, i) => {
    g.beginPath();
    g.arc(p.x, p.y, size * (0.04 + 0.05 * (i / points.length)), 0, TAU);
    g.globalAlpha = 0.3 + 0.6 * (i / points.length);
    g.fillStyle = teamColor(t, side);
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = t.outline;
    g.stroke();
  });
  g.restore();
}

/** A blob in flight: a fat drop stretched along its path, with a shadow on the floor. */
export function drawBlob(g: G, t: ThemeTokens, x: number, y: number, vx: number, vy: number, r: number, side: Side): void {
  const a = Math.atan2(vy, vx);
  g.beginPath();
  g.ellipse(x, y + r * 1.6, r * 0.9, r * 0.4, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
  g.save();
  g.translate(x, y);
  g.rotate(a);
  g.beginPath();
  g.ellipse(-r * 0.25, 0, r * 1.45, r, 0, 0, TAU);
  g.fillStyle = teamColor(t, side);
  g.fill();
  g.lineWidth = Math.max(2, r * 0.3);
  g.strokeStyle = t.outline;
  g.stroke();
  g.beginPath();
  g.arc(r * 0.3, -r * 0.35, r * 0.28, 0, TAU);
  g.fillStyle = litColor(t);
  g.globalAlpha = 0.7;
  g.fill();
  g.restore();
}

/**
 * Paint landing: droplets thrown out round a splat. `kind` sets the drama: a blob
 * landing is small and quick, a hit bigger, a bucket's splash a ring racing out.
 */
export function drawBurst(g: G, t: ThemeTokens, x: number, y: number, radius: number, side: Side, age: number, kind: 'blob' | 'hit' | 'splash'): void {
  const life = kind === 'blob' ? 320 : kind === 'hit' ? 520 : 620;
  const k = clamp(age / life, 0, 1);
  if (k >= 1) return;
  const line = num(t['outline-width'], 3);
  g.save();
  g.globalAlpha = 1 - k;
  if (kind === 'splash') {
    g.beginPath();
    g.arc(x, y, radius * ease.outCubic(k), 0, TAU);
    g.lineWidth = 12 * (1 - k) + 3;
    g.strokeStyle = t.outline;
    g.stroke();
    g.lineWidth = 7 * (1 - k) + 1;
    g.strokeStyle = teamColor(t, side);
    g.stroke();
  }
  const count = kind === 'blob' ? 6 : 10;
  const spread = kind === 'blob' ? 1.25 : 1.15;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU + x * 0.01;
    const d = radius * (0.7 + (spread - 0.7) * ease.outCubic(k) + 0.12 * (i % 3));
    g.beginPath();
    g.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, radius * (kind === 'blob' ? 0.1 : 0.08) * (1 - k) + 2, 0, TAU);
    g.fillStyle = teamColor(t, side);
    g.fill();
    g.lineWidth = line * 0.8;
    g.strokeStyle = t.outline;
    g.stroke();
  }
  g.restore();
}

/**
 * The paint bucket: a pail brimming with both sides' paint, bobbing, with a
 * ring that keeps spreading so it is seen across the room. Blinks in its last
 * two seconds. `left` is ms until it goes.
 */
export function drawBucket(g: G, t: ThemeTokens, x: number, y: number, size: number, age: number, left: number): void {
  const grow = ease.outBack(clamp(age / 400, 0, 1));
  if (grow <= 0) return;
  if (left < 2000 && Math.floor(left / 160) % 2 === 0) return;
  const line = num(t['outline-width'], 3);
  const s = size * grow;
  const bob = Math.sin(age / 240) * s * 0.06;
  g.beginPath();
  g.ellipse(x, y + s * 0.5, s * 0.45, s * 0.14, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
  const ring = (age % 1200) / 1200;
  g.save();
  g.beginPath();
  g.arc(x, y, s * (0.6 + ring * 0.9), 0, TAU);
  g.lineWidth = line * 1.6 * (1 - ring);
  g.strokeStyle = t['world-item'];
  g.globalAlpha = 1 - ring;
  g.stroke();
  g.restore();

  const cy = y - bob;
  const top = cy - s * 0.32;
  const bottom = cy + s * 0.42;
  const wt = s * 0.36;
  const wb = s * 0.28;
  g.lineJoin = 'round';
  // Handle.
  g.beginPath();
  g.arc(x, top, wt * 0.95, Math.PI * 1.05, Math.PI * 1.95);
  g.lineWidth = line * 1.4;
  g.strokeStyle = t.outline;
  g.stroke();
  // Pail.
  g.beginPath();
  g.moveTo(x - wt, top);
  g.lineTo(x + wt, top);
  g.lineTo(x + wb, bottom);
  g.quadraticCurveTo(x, bottom + s * 0.06, x - wb, bottom);
  g.closePath();
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineWidth = line * 1.3;
  g.strokeStyle = t.outline;
  g.stroke();
  // Paint brimming over: half each side's colour, with a drip down each flank.
  for (const side of [1, 2] as const) {
    const dir = side === 1 ? -1 : 1;
    g.beginPath();
    g.ellipse(x + dir * wt * 0.45, top, wt * 0.6, s * 0.1, 0, 0, TAU);
    g.fillStyle = teamColor(t, side);
    g.fill();
    g.lineWidth = line;
    g.stroke();
    g.beginPath();
    g.moveTo(x + dir * wt * 0.98, top);
    g.lineTo(x + dir * wt * 0.9, top + s * 0.26);
    g.arc(x + dir * wt * 0.8, top + s * 0.26, wt * 0.1, 0, Math.PI);
    g.lineTo(x + dir * wt * 0.6, top);
    g.closePath();
    g.fillStyle = teamColor(t, side);
    g.fill();
    g.stroke();
  }
}

// ---------------------------------------------------------------------------
// The big countdown and the reveal
// ---------------------------------------------------------------------------

/** The last seconds, big and see-through over the middle of the floor. `k` runs 0 to 1 through each second. */
export function drawCountdown(g: G, t: ThemeTokens, view: View, n: number, k: number): void {
  const pop = k < 0.18 ? ease.outBack(k / 0.18) : 1;
  const size = 300 * (0.6 + 0.4 * pop);
  const line = num(t['outline-width'], 3);
  const x = view.x + view.w / 2;
  const y = view.y + view.h / 2;
  g.save();
  // Near solid while it is read, then see-through for the rest of its second, so play shows under it.
  g.globalAlpha = k < 0.5 ? 0.92 : 0.92 - (k - 0.5) * 0.9;
  g.font = `${t['weight-display']} ${Math.round(size)}px ${t['font-display']}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  // A sticker, light theme or dark: a wide halo of the surface, the outline, then the digit in ink (warn for the last three).
  g.lineWidth = line * 10;
  g.strokeStyle = t.surface;
  g.strokeText(String(n), x, y);
  g.lineWidth = line * 2.5;
  g.strokeStyle = t.outline;
  g.strokeText(String(n), x, y);
  g.fillStyle = n <= 3 ? t.warn : t.ink;
  g.fillText(String(n), x, y);
  g.restore();
}

export interface RevealSide {
  side: Side;
  share: number;
  won: boolean;
  /** The side's players: (x, y, size, happy). */
  faces: ((x: number, y: number, size: number, happy: boolean) => void)[];
}

/**
 * A big panel over the floor: the two shares sweep in from the ends (`p` 0 to 1),
 * the numbers land, then the winners' faces hop under their side (`q` 0 to 1,
 * `now` for the hopping).
 */
export function drawReveal(g: G, t: ThemeTokens, view: View, fade: number, left: RevealSide, right: RevealSide, p: number, q: number, now: number): void {
  const line = num(t['outline-width'], 3);
  const a = clamp(fade, 0, 1);
  g.save();
  g.globalAlpha = 0.5 * a;
  g.fillStyle = t.overlay;
  g.fillRect(view.x, view.y, view.w, view.h);
  g.restore();

  const w = Math.min(1400, view.w - 60);
  const h = 400;
  const x = view.x + (view.w - w) / 2;
  const y = view.y + (view.h - h) / 2 + (1 - ease.outBack(a)) * 60;
  g.save();
  g.globalAlpha = a;
  const lip = num(t.lip, 6);
  roundRect(g, x, y + lip, w, h, num(t['radius-l'], 24));
  g.fillStyle = t['surface-edge'];
  g.fill();
  roundRect(g, x, y, w, h, num(t['radius-l'], 24));
  g.fillStyle = t.surface;
  g.fill();
  g.lineWidth = line * 1.5;
  g.strokeStyle = t.outline;
  g.stroke();

  const bx = x + 60;
  const bw = w - 120;
  const by = y + 56;
  const bh = 120;
  roundRect(g, bx, by, bw, bh, bh / 2);
  g.fillStyle = t['world-ground'];
  g.fill();
  g.save();
  roundRect(g, bx, by, bw, bh, bh / 2);
  g.clip();
  const sweep = ease.inOutQuad(clamp(p, 0, 1));
  const lw = left.share * bw * sweep;
  const rw = right.share * bw * sweep;
  g.fillStyle = teamColor(t, 1);
  g.fillRect(bx, by, lw, bh);
  g.fillStyle = teamColor(t, 2);
  g.fillRect(bx + bw - rw, by, rw, bh);
  g.fillStyle = t.outline;
  if (lw > 0) g.fillRect(bx + lw - line / 2, by, line, bh);
  if (rw > 0) g.fillRect(bx + bw - rw - line / 2, by, line, bh);
  g.restore();
  roundRect(g, bx, by, bw, bh, bh / 2);
  g.lineWidth = line * 1.5;
  g.strokeStyle = t.outline;
  g.stroke();
  g.fillStyle = t.outline;
  g.fillRect(bx + bw / 2 - line, by - 10, line * 2, bh + 20);

  // The numbers, counting up with the sweep, at each end.
  for (const s of [left, right]) {
    const pct = `${Math.round(s.share * 100 * sweep)}%`;
    const tx = s.side === 1 ? bx + 40 : bx + bw - 40;
    label(g, t, pct, tx, by + bh / 2, 78, s.side === 1 ? 'left' : 'right');
  }

  // Under each side: its players, hopping if they won.
  for (const s of [left, right]) {
    const n = s.faces.length;
    const size = n > 4 ? 86 : 104;
    const step = size + 14;
    const mid = s.side === 1 ? bx + bw / 4 : bx + (bw * 3) / 4;
    s.faces.forEach((face, i) => {
      const k = clamp(q * 1.6 - i * 0.12, 0, 1);
      if (k <= 0) return;
      const pop = ease.outBack(k);
      const hop = s.won ? Math.abs(Math.sin(now / 170 + i * 0.7)) * 22 : 0;
      const fx = mid + (i - (n - 1) / 2) * step;
      const fy = by + bh + 34 + size / 2 + 20 - hop;
      g.save();
      g.translate(fx, fy);
      g.scale(pop, pop);
      g.globalAlpha = a * (s.won ? 1 : 0.75);
      face(0, 0, size, s.won);
      g.restore();
    });
  }
  g.restore();
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  g.fillStyle = t['world-ground'];
  g.fillRect(0, 0, width, height);
  const k = height / 640;
  g.save();
  g.scale(k, k);
  const W = width / k;
  const cell = 40;
  g.fillStyle = t['world-ground-2'];
  for (let r = 0; r * cell * TILE < 640; r++) for (let c = r % 2; c * cell * TILE < W; c += 2) g.fillRect(c * cell * TILE, r * cell * TILE, cell * TILE, cell * TILE);

  // Left's paint pushing in from the left, Right's from the right, a splat of each in the other's ground.
  const cols = Math.ceil(W / cell);
  const cells: Record<Side, [number, number][]> = { 1: [], 2: [] };
  for (let r = 0; r < 16; r++) {
    for (let c = 0; c < cols; c++) {
      const fx = c / cols;
      const fy = r / 16;
      const edge = 0.5 + 0.06 * Math.sin(fy * 9 + 1) + 0.03 * Math.sin(fy * 23);
      const splat1 = Math.hypot((fx - 0.66) * 2.6, fy - 0.78) < 0.17;
      const splat2 = Math.hypot((fx - 0.3) * 2.6, fy - 0.2) < 0.15;
      if (splat1) cells[1].push([c, r]);
      else if (splat2) cells[2].push([c, r]);
      else if (fx < edge - 0.1 && fy > 0.06 + 0.04 * Math.sin(c)) cells[1].push([c, r]);
      else if (fx > edge + 0.1 && fy < 0.94 - 0.04 * Math.cos(c)) cells[2].push([c, r]);
    }
  }
  for (const pass of ['rim', 'fill'] as const) {
    for (const side of [1, 2] as const) {
      g.beginPath();
      for (const [c, r] of cells[side]) {
        const x = (c + 0.5) * cell;
        const y = (r + 0.5) * cell;
        const radius = (pass === 'rim' ? BLOB + RIM : BLOB) * cell;
        g.moveTo(x + radius, y);
        g.arc(x, y, radius, 0, TAU);
      }
      if (pass === 'rim') shade(g, t, side);
      else {
        g.fillStyle = teamColor(t, side);
        g.fill();
      }
    }
  }
  drawBlob(g, t, W * 0.47, 250, 1, -0.25, 22, 1);
  drawBlob(g, t, W * 0.56, 420, -1, 0.15, 22, 2);
  const size = 190;
  const lx = W * 0.24;
  const rx = W * 0.76;
  drawTeamRing(g, t, lx, 330 + size * 0.42, size, 1);
  drawTeamRing(g, t, rx, 330 + size * 0.42, size, 2);
  drawAvatar(g, { color: 'honey', body: 'round', face: 'beam', extra: 'cap' }, lx, 330, size, { expression: 'happy', ring: true });
  drawBlaster(g, t, lx + size * 0.38, 330 + size * 0.15, size, 1, -0.1, 1, 0);
  drawAvatar(g, { color: 'grape', body: 'bean', face: 'wide', extra: 'headphones' }, rx, 330, size, { expression: 'hit', ring: true, flip: true });
  drawDrips(g, t, rx, 330, size, 1, 3, 1);
  drawBlaster(g, t, rx - size * 0.38, 330 + size * 0.15, size, -1, 0.1, 2, 0);
  g.restore();
}
