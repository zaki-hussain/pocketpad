// Paint Grab's drawing: the painted floor, the share bar, the big countdown, the
// round's reveal, the splat pickup, and the library card. Painted floor is drawn
// in the players' colours (that is the game); every other colour comes from the theme.

import { playerColor } from '../../../../shared/palette.ts';
import type { PlayerColor } from '../../../../shared/palette.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { drawAvatar } from '../../avatar/index.ts';
import { TAU, clamp, ease } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { BODY, CHUNK } from './rules.ts';
import type { Floor } from './rules.ts';

type G = CanvasRenderingContext2D;

// ---------------------------------------------------------------------------
// Where things go on the 1920×1080 stage
// ---------------------------------------------------------------------------

/**
 * The HUD's score strip, as the platform draws it (host/runner.css): from y 54,
 * between x 96 and 290 px from the right. Its pills are 80 px tall, 68 px from
 * nine players, 12 px apart, with a lip under them. It wraps to a second row
 * when the pills don't fit: measured on the wall, twelve one-digit pills only
 * just fit (Arcade's wider digits wrap), so from eleven players, or with
 * two-digit scores, the layout keeps room for two rows.
 */
export const STRIP = { x: 96, y: 54, w: 1920 - 96 - 290, gap: 12, lip: 6 } as const;
/** The HUD's clock, top right: measured, its edge and lip reach y 192. */
export const CLOCK_BOTTOM = 192;
/** The wall round the floor. */
export const FRAME = 12;
/** The TV-safe area's floor, left and right edges, less the wall. */
const SAFE = { x: 96 + FRAME + 4, right: 1920 - 96 - FRAME - 4, bottom: 1080 - 54 - FRAME };
/** A painter is drawn this many cells across: the avatar art has room round the body. */
export const DRAWN = BODY * 2.7;
/** A name tag sits this many drawn sizes above its painter's middle. */
export const TAG_LIFT = 0.62;
/** A name tag's height at scale 1 (the HUD's tags are 28 px text in a pill 1.5 times that). */
export const NAME_TAG_HEIGHT = 42;

/** The name tags' scale for a floor drawn at this zoom: never below 0.74, so they stay readable at twelve. */
export function tagScale(zoom: number): number {
  return clamp(0.3 + zoom * 0.02, 0.74, 0.9);
}

/** How many rows the score strip takes, for this many players with scores of this many digits. */
export function stripRows(players: number, digits: number): 1 | 2 {
  if (players >= 11) return 2;
  const small = players > 8;
  // A pill's width as measured, the widest theme's, and room to spare.
  const pill = (small ? 118 : 143) + (digits - 1) * (small ? 22 : 27);
  return players * (pill + STRIP.gap) - STRIP.gap > STRIP.w - 40 ? 2 : 1;
}

/** Where the floor is drawn: its top-left on the stage and the size of a cell, in stage pixels. */
export interface View {
  x: number;
  y: number;
  zoom: number;
  w: number;
  h: number;
}

/** Everything placed on the stage for one game: worked out once, so nothing moves mid-game. */
export interface Layout {
  /** The share bar, under the strip and as wide as it, so the two read as one block. */
  bar: Rect;
  /** The lowest the strip, the share bar and the clock reach: floor, wall and name tags stay under it. */
  top: number;
  view: View;
}

/**
 * The layout for a floor of `cols` by `rows` with this many players whose
 * scores reach `digits` digits. The share bar goes under the strip, the floor
 * under the bar and the clock, with room above it for the name tags of
 * painters at the top wall, and the floor takes the rest of the TV-safe area.
 */
export function layoutFor(cols: number, rows: number, players: number, digits: number): Layout {
  const lines = stripRows(players, digits);
  const pill = players > 8 ? 68 : 80;
  const stripBottom = STRIP.y + lines * pill + (lines - 1) * STRIP.gap + STRIP.lip;
  const bar: Rect = { x: STRIP.x, y: Math.max(150, stripBottom + 10), w: STRIP.w, h: 40 };
  const top = Math.max(bar.y + bar.h, CLOCK_BOTTOM) + 4;
  // Room over the floor for a name tag above a painter at the top wall. The zoom
  // sets that room and the room sets the zoom, so settle it in a few passes.
  const room = (zoom: number): number => Math.max(FRAME, (DRAWN * TAG_LIFT - BODY) * zoom + (NAME_TAG_HEIGHT * tagScale(zoom)) / 2 + 4);
  let zoom = Math.min((SAFE.right - SAFE.x) / cols, (SAFE.bottom - top) / rows);
  for (let i = 0; i < 4; i++) zoom = Math.min((SAFE.right - SAFE.x) / cols, (SAFE.bottom - top - room(zoom)) / rows);
  const w = cols * zoom;
  const h = rows * zoom;
  const above = top + room(zoom);
  return { bar, top, view: { x: (SAFE.x + SAFE.right - w) / 2, y: above + (SAFE.bottom - above - h) / 2, zoom, w, h } };
}

/** Theme numbers can be missing in odd themes: fall back to something sane. */
const num = (value: number, fallback: number): number => (Number.isFinite(value) && value > 0 ? value : fallback);

function roundRect(g: G, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  if (typeof g.roundRect === 'function') g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
  else g.rect(x, y, w, h);
}

// ---------------------------------------------------------------------------
// The floor
// ---------------------------------------------------------------------------

/** A painted cell is a round blob a little bigger than the cell, so paint looks like paint, not tiles. */
const BLOB = 0.74;
/** And an edge in the player's dark shade. */
const RIM = 0.1;
/**
 * A colour too close to the floor under it (Snow on a cream floor) would read as
 * bare floor from across the room. Such paint gets a thick edge and speckles in
 * whichever of its shades stands out from the floor.
 */
const MARKED_RIM = 0.24;
const SPECKLE = 0.2;
/** Colours nearer than this (straight-line RGB distance) count as the same from the sofa. */
const CLOSE = 60;

/** Red, green and blue of a theme or palette colour; null for anything that is not a plain colour. */
function rgbOf(color: string): [number, number, number] | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (hex) {
    const v = hex[1]!;
    const full = v.length === 3 ? [...v].map((d) => d + d).join('') : v;
    return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(color.trim());
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

function distance(a: string, b: string): number {
  const x = rgbOf(a);
  const y = rgbOf(b);
  if (!x || !y) return Infinity;
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/**
 * The shade to mark a player's paint with when it is close to any of
 * `backgrounds`, or null when it stands out by itself.
 */
export function markFor(color: PlayerColor, backgrounds: readonly string[]): string | null {
  if (!backgrounds.some((b) => distance(color.base, b) < CLOSE)) return null;
  const far = (shade: string): number => Math.min(...backgrounds.map((b) => distance(shade, b)));
  return far(color.dark) >= far(color.light) ? color.dark : color.light;
}

/** Speckles over a rectangle (the caller clips): the same mark as on the floor, for the bars. */
function speckle(g: G, mark: string, x: number, y: number, w: number, h: number, gap: number): void {
  g.fillStyle = mark;
  g.beginPath();
  for (let row = 0, sy = y + gap / 2; sy < y + h + gap; row++, sy += gap) {
    for (let sx = x + (row % 2 === 0 ? gap / 2 : 0); sx < x + w + gap; sx += gap) {
      g.moveTo(sx + gap * 0.2, sy);
      g.arc(sx, sy, gap * 0.2, 0, TAU);
    }
  }
  g.fill();
}
/** Unpainted floor has big tiles of this many cells, in the theme's two floor colours. */
const TILE = 3;

/** Makes a canvas to draw on off screen, or null where there is none (tests). */
export type CanvasMaker = (width: number, height: number) => HTMLCanvasElement | null;

/**
 * The painted floor, kept on its own canvas and redrawn only where it changed:
 * the rules mark 4×4-cell chunks dirty, and only those are drawn again. With
 * twelve players that is a few dozen small patches a frame instead of the
 * whole floor.
 */
export class PaintLayer {
  private readonly make: CanvasMaker;
  private canvas: HTMLCanvasElement | null = null;
  private g: G | null = null;
  private scale = 0;
  private cols = 0;
  private rows = 0;
  private key = '';
  private failed = false;
  /** By seat: the mark for paint too close to the floor, or null. */
  private marks: (string | null)[] = [];

  constructor(make: CanvasMaker) {
    this.make = make;
  }

  /** Brings the layer up to date and draws it at `view`. `colors` is indexed by seat. */
  draw(target: G, floor: Floor, colors: readonly (PlayerColor | undefined)[], t: ThemeTokens, view: View): void {
    // Draw at the screen's real resolution (the stage may be scaled up on a big TV), within reason.
    const transform = typeof target.getTransform === 'function' ? target.getTransform() : null;
    const device = clamp(transform ? Math.hypot(transform.a, transform.b) : 1, 0.5, 2);
    const scale = Math.max(4, Math.round(view.zoom * device));
    if (!this.ensure(floor, scale)) return;
    const g = this.g!;

    const key = [t['world-ground'], t['world-ground-2'], ...colors.map((c) => c?.base ?? '')].join('|');
    if (key !== this.key) {
      this.key = key;
      this.marks = colors.map((c) => (c ? markFor(c, [t['world-ground'], t['world-ground-2']]) : null));
      floor.allDirty = true;
    }
    if (floor.allDirty) {
      floor.allDirty = false;
      floor.dirty.fill(0);
      for (let cy = 0; cy < floor.chunkRows; cy++) for (let cx = 0; cx < floor.chunkCols; cx++) this.chunk(g, floor, cx, cy, colors, t);
    } else {
      const { dirty, chunkCols } = floor;
      for (let i = 0; i < dirty.length; i++) {
        if (dirty[i] === 0) continue;
        dirty[i] = 0;
        this.chunk(g, floor, i % chunkCols, Math.floor(i / chunkCols), colors, t);
      }
    }
    target.drawImage(this.canvas!, view.x, view.y, view.w, view.h);
  }

  private ensure(floor: Floor, scale: number): boolean {
    if (this.failed) return false;
    if (this.canvas && this.scale === scale && this.cols === floor.cols && this.rows === floor.rows) return true;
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
    floor.allDirty = true;
    return true;
  }

  /** Redraws one chunk: bare floor, then the blobs of every painted cell that reaches into it. */
  private chunk(g: G, floor: Floor, cx: number, cy: number, colors: readonly (PlayerColor | undefined)[], t: ThemeTokens): void {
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

    // Blobs from the cells in the chunk and one cell round it. First every rim,
    // then every fill in reading order, so where two colours meet neither one's
    // rim shows, and which spills over the other depends only on position.
    const lo = { c: Math.max(0, c0 - 1), r: Math.max(0, r0 - 1) };
    const hi = { c: Math.min(floor.cols, c1 + 1), r: Math.min(floor.rows, r1 + 1) };
    for (const pass of ['dark', 'base'] as const) {
      let current = -1;
      let radius = 0;
      for (let r = lo.r; r < hi.r; r++) {
        for (let c = lo.c; c < hi.c; c++) {
          const seat = floor.owner[r * floor.cols + c]!;
          const color = seat === 0 ? undefined : colors[seat];
          if (!color) continue;
          if (seat !== current) {
            if (current >= 0) g.fill();
            current = seat;
            const mark = this.marks[seat] ?? null;
            if (pass === 'dark') {
              g.fillStyle = mark ?? color.dark;
              radius = (BLOB + (mark ? MARKED_RIM : RIM)) * s;
            } else {
              g.fillStyle = color.base;
              radius = BLOB * s;
            }
            g.beginPath();
          }
          const x = (c + 0.5) * s;
          const y = (r + 0.5) * s;
          g.moveTo(x + radius, y);
          g.arc(x, y, radius, 0, TAU);
        }
      }
      if (current >= 0) g.fill();
    }

    // Speckles on paint that is close to the floor colour, on every other cell.
    // A cell's centre is only ever covered by its own blob, so they stay inside it.
    let current = -1;
    const dot = SPECKLE * s;
    for (let r = r0; r < r1; r++) {
      for (let c = c0 + ((c0 + r) % 2); c < c1; c += 2) {
        const seat = floor.owner[r * floor.cols + c]!;
        const mark = seat === 0 ? null : (this.marks[seat] ?? null);
        if (!mark) continue;
        if (seat !== current) {
          if (current >= 0) g.fill();
          current = seat;
          g.fillStyle = mark;
          g.beginPath();
        }
        const x = (c + 0.5) * s;
        const y = (r + 0.5) * s;
        g.moveTo(x + dot, y);
        g.arc(x, y, dot, 0, TAU);
      }
    }
    if (current >= 0) g.fill();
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

// ---------------------------------------------------------------------------
// The share bar
// ---------------------------------------------------------------------------

export interface BarEntry {
  color: PlayerColor;
  /** Where the segment starts and how long it is, as shares of the whole floor. */
  from: number;
  share: number;
  /** Draws the player's face at (x, y), `size` across. */
  face(x: number, y: number, size: number): void;
}

/**
 * Each colour's share of the floor along the top, biggest first, with the
 * unpainted floor as the bar's own track. `hidden` covers it for the last seconds.
 */
/** The share bar's numbers: the smallest text the TV shows. */
const BAR_TEXT = 28;

export function drawShareBar(g: G, t: ThemeTokens, bar: Rect, entries: readonly BarEntry[], hidden: boolean, now: number): void {
  const { x, y, w, h } = bar;
  const line = num(t['outline-width'], 3);
  // The bar's lip, like the strip's pills above it.
  roundRect(g, x, y + line * 1.5, w, h, h / 2);
  g.fillStyle = t['surface-edge'];
  g.fill();
  roundRect(g, x, y, w, h, h / 2);
  g.fillStyle = t['surface-2'];
  g.fill();

  g.save();
  roundRect(g, x, y, w, h, h / 2);
  g.clip();
  if (hidden) {
    // Who leads is a secret until the end: stripes sliding by, and a question mark.
    g.fillStyle = t['surface'];
    const stripe = 36;
    const shift = (now / 40) % (stripe * 2);
    g.beginPath();
    for (let sx = x - stripe * 2 - h + shift; sx < x + w + stripe; sx += stripe * 2) {
      g.moveTo(sx, y + h);
      g.lineTo(sx + h, y);
      g.lineTo(sx + h + stripe, y);
      g.lineTo(sx + stripe, y + h);
      g.closePath();
    }
    g.fill();
  } else {
    for (const e of entries) {
      const sx = x + e.from * w;
      const sw = e.share * w;
      if (sw < 0.5) continue;
      g.fillStyle = e.color.base;
      g.fillRect(sx, y, sw, h);
      const mark = markFor(e.color, [t['surface-2']]);
      if (mark) {
        g.save();
        g.beginPath();
        g.rect(sx, y, sw, h);
        g.clip();
        speckle(g, mark, sx, y, sw, h, 14);
        g.restore();
      }
      g.fillStyle = e.color.dark;
      g.fillRect(sx + sw - line, y, line, h);
    }
  }
  g.restore();

  roundRect(g, x, y, w, h, h / 2);
  g.lineWidth = line;
  g.strokeStyle = t.outline;
  g.stroke();

  if (hidden) {
    label(g, t, '?', x + w / 2, y + h / 2, h * 0.9, t.ink);
    return;
  }
  // A face and a number on every segment wide enough to hold them.
  for (const e of entries) {
    const sw = e.share * w;
    const sx = x + e.from * w;
    const pct = `${Math.round(e.share * 100)}%`;
    if (sw >= 118) {
      e.face(sx + h * 0.62, y + h / 2, h * 1.05);
      label(g, t, pct, sx + h * 1.2 + (sw - h * 1.2) / 2, y + h / 2, BAR_TEXT, e.color.on);
    } else if (sw >= 66) {
      label(g, t, pct, sx + sw / 2, y + h / 2, BAR_TEXT, e.color.on);
    } else if (sw >= 30) {
      e.face(sx + sw / 2, y + h / 2, Math.min(h, sw) * 0.95);
    }
  }
}

function label(g: G, t: ThemeTokens, text: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'center'): void {
  g.font = `${t['weight-display']} ${Math.round(size)}px ${t['font-display']}`;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.fillStyle = color;
  g.fillText(text, x, y + size * 0.04);
}

// ---------------------------------------------------------------------------
// The big countdown
// ---------------------------------------------------------------------------

/** The last ten seconds, big over the middle of the floor. `k` runs 0 to 1 through each second. */
export function drawCountdown(g: G, t: ThemeTokens, view: View, n: number, k: number): void {
  // Each number slams in, then fades a little so the play under it shows through.
  const pop = k < 0.2 ? ease.outBack(k / 0.2) : 1;
  const size = (n <= 3 ? 460 : 400) * (0.55 + 0.45 * pop);
  const x = view.x + view.w / 2;
  const y = view.y + view.h / 2 + size * 0.04;
  const line = num(t['outline-width'], 3);
  g.save();
  // Solid while it is read, then see-through for the rest of its second.
  g.globalAlpha = k < 0.55 ? 1 : 1 - (k - 0.55) * 1.2;
  g.font = `${t['weight-display']} ${Math.round(size)}px ${t['font-display']}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  // A sticker: a wide halo in the panel colour, the outline, then the digit.
  g.lineWidth = line * 14;
  g.strokeStyle = t.surface;
  g.strokeText(String(n), x, y);
  g.lineWidth = line * 3;
  g.strokeStyle = t.outline;
  g.strokeText(String(n), x, y);
  g.fillStyle = n <= 3 ? t.warn : t.ink;
  g.fillText(String(n), x, y);
  g.restore();
}

// ---------------------------------------------------------------------------
// The reveal at the end of a round
// ---------------------------------------------------------------------------

export interface RevealEntry {
  color: PlayerColor;
  share: number;
}

export interface Podium {
  color: PlayerColor;
  share: number;
  points: number;
  place: number;
  /** Draws the player's face; `alpha` is the panel's, so it fades with it. */
  face(x: number, y: number, size: number, happy: boolean, alpha: number): void;
}

/**
 * A big bar over the middle of the floor that fills from the left, biggest
 * share first (`p` 0 to 1), then the round's scorers pop up under it (`q` 0 to 1).
 */
export function drawReveal(g: G, t: ThemeTokens, view: View, fade: number, entries: readonly RevealEntry[], p: number, podium: readonly Podium[], q: number): void {
  const line = num(t['outline-width'], 3);
  g.save();
  g.globalAlpha = 0.55 * fade;
  g.fillStyle = t.overlay;
  g.fillRect(view.x, view.y, view.w, view.h);
  g.restore();

  const w = Math.min(1240, view.w - 80);
  const h = podium.length > 0 ? 360 : 200;
  const x = view.x + (view.w - w) / 2;
  const y = view.y + (view.h - h) / 2 + (1 - ease.outBack(clamp(fade, 0, 1))) * 60;
  g.save();
  g.globalAlpha = clamp(fade, 0, 1);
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

  const bx = x + 50;
  const bw = w - 100;
  const by = y + 50;
  const bh = 100;
  roundRect(g, bx, by, bw, bh, bh / 2);
  g.fillStyle = t['surface-2'];
  g.fill();
  g.save();
  roundRect(g, bx, by, bw, bh, bh / 2);
  g.clip();
  const edge = bx + bw * ease.inOutQuad(clamp(p, 0, 1));
  let from = 0;
  for (const e of entries) {
    const sx = bx + from * bw;
    const sw = Math.min(e.share * bw, edge - sx);
    from += e.share;
    if (sw <= 0) continue;
    g.fillStyle = e.color.base;
    g.fillRect(sx, by, sw, bh);
    const mark = markFor(e.color, [t['surface-2']]);
    if (mark) {
      g.save();
      g.beginPath();
      g.rect(sx, by, sw, bh);
      g.clip();
      speckle(g, mark, sx, by, sw, bh, 26);
      g.restore();
    }
    g.fillStyle = e.color.dark;
    g.fillRect(sx + sw - line, by, line, bh);
  }
  g.restore();
  roundRect(g, bx, by, bw, bh, bh / 2);
  g.lineWidth = line * 1.5;
  g.strokeStyle = t.outline;
  g.stroke();
  // Numbers on the segments, once the sweep has passed them.
  from = 0;
  for (const e of entries) {
    const sx = bx + from * bw;
    const sw = e.share * bw;
    from += e.share;
    if (sw < 76 || sx + sw > edge + 1) continue;
    label(g, t, `${Math.round(e.share * 100)}%`, sx + sw / 2, by + bh / 2, 46, e.color.on);
  }

  // The scorers: face, share and the points they took, in place order.
  const slot = 260;
  const left = x + w / 2 - (slot * podium.length) / 2 + slot / 2;
  podium.forEach((e, i) => {
    const k = clamp(q * podium.length * 1.4 - (podium.length - 1 - i) * 0.9, 0, 1);
    if (k <= 0) return;
    const s = ease.outBack(k);
    const cx = left + i * slot;
    const cy = by + bh + 110;
    g.save();
    g.translate(cx, cy);
    g.scale(s, s);
    e.face(-58, 0, 112, e.place === 1, clamp(fade, 0, 1));
    // Two places that round to the same number get a decimal, so the order makes sense.
    const twin = podium.some((o) => o.place !== e.place && Math.round(o.share * 100) === Math.round(e.share * 100));
    label(g, t, `${(e.share * 100).toFixed(twin ? 1 : 0)}%`, 6, -22, 42, t.ink, 'left');
    // The points, on a pill in the player's colour.
    const pill = { x: 4, y: 8, w: 92, h: 50 };
    roundRect(g, pill.x, pill.y, pill.w, pill.h, pill.h / 2);
    g.fillStyle = e.color.base;
    g.fill();
    g.lineWidth = line;
    g.strokeStyle = e.color.dark;
    g.stroke();
    label(g, t, `+${e.points}`, pill.x + pill.w / 2, pill.y + pill.h / 2, 36, e.color.on);
    g.restore();
  });
  g.restore();
}

// ---------------------------------------------------------------------------
// Pickups and effects
// ---------------------------------------------------------------------------

/** The splat pickup: a fat paint drop that bobs, with a ring that pulses round it. `left` is ms until it goes. */
export function drawPickup(g: G, t: ThemeTokens, x: number, y: number, size: number, age: number, left: number): void {
  const grow = ease.outBack(clamp(age / 400, 0, 1));
  if (grow <= 0) return;
  // Blinks in its last two seconds.
  if (left < 2000 && Math.floor(left / 160) % 2 === 0) return;
  const bob = Math.sin(age / 220) * size * 0.08;
  const r = size * 0.5 * grow;
  const line = num(t['outline-width'], 3);
  // Shadow on the floor.
  g.beginPath();
  g.ellipse(x, y + size * 0.45, r * 0.8, r * 0.28, 0, 0, TAU);
  g.fillStyle = t['world-shadow'];
  g.fill();
  // A ring that keeps spreading out, so it is seen from across the room.
  const ring = (age % 1200) / 1200;
  g.beginPath();
  g.arc(x, y, r * (1.2 + ring * 1.4), 0, TAU);
  g.lineWidth = line * 1.6 * (1 - ring);
  g.strokeStyle = t['world-item'];
  g.globalAlpha = 1 - ring;
  g.stroke();
  g.globalAlpha = 1;
  // The drop: round at the bottom, pointed at the top, with a shine.
  const cy = y - bob;
  g.beginPath();
  g.moveTo(x, cy - r * 1.35);
  g.bezierCurveTo(x + r * 0.35, cy - r * 0.9, x + r, cy - r * 0.35, x + r, cy + r * 0.15);
  g.arc(x, cy + r * 0.15, r, 0, Math.PI);
  g.bezierCurveTo(x - r, cy - r * 0.35, x - r * 0.35, cy - r * 0.9, x, cy - r * 1.35);
  g.closePath();
  g.fillStyle = t['world-item'];
  g.fill();
  g.lineWidth = line * 1.4;
  g.lineJoin = 'round';
  g.strokeStyle = t.outline;
  g.stroke();
  g.beginPath();
  g.ellipse(x - r * 0.38, cy - r * 0.05, r * 0.16, r * 0.3, -0.4, 0, TAU);
  g.fillStyle = t.outline;
  g.globalAlpha = 0.25;
  g.fill();
  g.globalAlpha = 1;
}

/** A splat going off: a ring in the taker's colour racing out to the splat's edge, and droplets. */
export function drawSplatBurst(g: G, t: ThemeTokens, x: number, y: number, radius: number, color: PlayerColor, age: number): void {
  const k = clamp(age / 520, 0, 1);
  if (k >= 1) return;
  const r = radius * ease.outCubic(k);
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.lineWidth = 10 * (1 - k) + 2;
  g.strokeStyle = color.dark;
  g.globalAlpha = 1 - k;
  g.stroke();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU + 0.4;
    const d = r * (1.05 + 0.15 * (i % 3));
    g.beginPath();
    g.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, radius * 0.07 * (1 - k) + 2, 0, TAU);
    g.fillStyle = color.base;
    g.fill();
    g.lineWidth = num(t['outline-width'], 3);
    g.strokeStyle = color.dark;
    g.stroke();
  }
  g.globalAlpha = 1;
}

/** Little stars circling a stunned painter's head. */
export function drawDizzy(g: G, t: ThemeTokens, x: number, y: number, size: number, now: number): void {
  const line = num(t['outline-width'], 3);
  for (let i = 0; i < 3; i++) {
    const a = now / 180 + (i * TAU) / 3;
    const sx = x + Math.cos(a) * size * 0.42;
    const sy = y + Math.sin(a) * size * 0.14;
    const r = size * 0.1 * (0.8 + 0.2 * Math.sin(a));
    g.beginPath();
    for (let j = 0; j < 10; j++) {
      const b = -Math.PI / 2 + (j * Math.PI) / 5;
      const d = j % 2 === 0 ? r : r * 0.48;
      g.lineTo(sx + Math.cos(b) * d, sy + Math.sin(b) * d);
    }
    g.closePath();
    g.fillStyle = t['world-item'];
    g.fill();
    g.lineWidth = line;
    g.lineJoin = 'round';
    g.strokeStyle = t.outline;
    g.stroke();
  }
}

// ---------------------------------------------------------------------------
// The library card
// ---------------------------------------------------------------------------

export function drawCard(g: G, width: number, height: number, t: ThemeTokens): void {
  // Drawn for a wide, short strip (the card shows it about 390 by 90): a few
  // big things that read at that size. Two painters racing out of their own
  // paint towards the splat in the middle.
  const cell = height / 8;
  g.fillStyle = t['world-ground'];
  g.fillRect(0, 0, width, height);
  g.fillStyle = t['world-ground-2'];
  for (let r = 0; r * cell * TILE < height; r++) for (let c = r % 2; c * cell * TILE < width; c += 2) g.fillRect(c * cell * TILE, r * cell * TILE, cell * TILE, cell * TILE);

  const cols = Math.ceil(width / cell);
  const blobs: { color: PlayerColor; inside: (x: number, y: number) => boolean }[] = [
    { color: playerColor('cherry'), inside: (x, y) => x < 0.3 + 0.05 * Math.sin(y * 3.1) || (x < 0.42 && Math.abs(y - 4.6) < 1.6) },
    { color: playerColor('sky'), inside: (x, y) => x > 0.7 - 0.05 * Math.cos(y * 2.3) || (x > 0.58 && Math.abs(y - 3.2) < 1.6) },
  ];
  for (const pass of ['dark', 'base'] as const) {
    for (const b of blobs) {
      g.fillStyle = b.color[pass];
      g.beginPath();
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < cols; c++) {
          if (!b.inside((c + 0.5) / cols, r + 0.5)) continue;
          const x = (c + 0.5) * cell;
          const y = (r + 0.5) * cell;
          const radius = (pass === 'dark' ? BLOB + RIM : BLOB) * cell;
          g.moveTo(x + radius, y);
          g.arc(x, y, radius, 0, TAU);
        }
      }
      g.fill();
    }
  }
  drawPickup(g, t, width * 0.5, height * 0.52, height * 0.38, 1000, 9000);
  drawAvatar(g, { color: 'cherry', body: 'round', face: 'beam', extra: 'cap' }, width * 0.4, height * 0.56, height * 0.8, { expression: 'happy' });
  drawAvatar(g, { color: 'sky', body: 'bean', face: 'wide', extra: 'headphones' }, width * 0.62, height * 0.44, height * 0.8, { expression: 'idle', flip: true });
}
