// Drawings on the TV: a player's picture as a sheet of paper on the stage
// canvas, and a line of words as a card. Pure drawing functions: hand them
// `ctx.theme` every frame (the theme can change mid-game).
//
// Used by: all three games, and by the album, the replay and the demo.
//
// What comes from where:
//   - the ink and the paper are the player's art and stay exactly as drawn
//     (`stroke.c`, `drawing.bg`); a paper that is not a hex colour is shown as
//     the pad's own, DRAW_PAD_PAPER; the ink is painted by the pad's own
//     painter (controller-kit/ink.ts), so curves look as they did on the phone;
//   - everything around it comes from the theme: the outline (`outline`,
//     `outline-width`), the corners (`radius-s`), the shadow (`world-shadow`),
//     the glow (`glow`), a hand-drawn edge (`wobble`), and for text cards the
//     card (`surface`, `ink`) and the type (`font-display`, `weight-display`).
//
// Secrecy: these draw whatever they are given. Never hand `drawTextCard` a
// guess in Sketch & Guess: the TV shows who guessed, never what.
//
// A sheet keeps its drawing's shape: `drawSheet` fits the largest sheet of the
// drawing's aspect inside the area you give it, centred, and returns where it
// went, so name tags and avatars can be placed against it.
//
//   render(g) {
//     const t = ctx.theme;
//     const sheet = drawSheet(g, t, drawing, { x: 560, y: 200, w: 800, h: 760 }, { tilt: -0.02 });
//     ctx.drawAvatar(g, author, sheet.x, sheet.y + sheet.h, 96);
//     drawTextCard(g, t, 'a dragon eating pizza', { x: 160, y: 200, w: 360, h: 200 });
//   }
//
//   // A live whiteboard (Sketch & Guess), with the pen's tip marked:
//   drawSheet(g, t, live.drawing(artist.id), board, { tip: true, shadow: false });

import { DRAW_COORD_MAX, DRAW_PAD_PAPER } from '../../../../shared/controller.ts';
import type { Drawing } from '../../../../shared/controller.ts';
import type { ThemeTokens } from '../../../../shared/theme.ts';
import { paintInk } from '../../controller-kit/ink.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { drawingHeight } from './drawing.ts';
import { partialDrawing } from './replay.ts';
import { clampAspect, isHexColor } from './sanitize.ts';

export interface SheetStyle {
  /** How much of the drawing is inked, 0..1, stroke by stroke in drawing order (a replay). Default 1. */
  progress?: number;
  /** Turns the sheet about its centre, in radians: a casual pile of pages. Default 0. */
  tilt?: number;
  /** Grows or shrinks the sheet about its centre: pops and page flips. Default 1. */
  scale?: number;
  /** 0..1. Default 1. */
  alpha?: number;
  /** A drop shadow under the sheet. Default true. */
  shadow?: boolean;
  /** Marks the end of the last stroke with a pen dot: a picture being drawn live. Default false. */
  tip?: boolean;
  /** Paper left around the drawing, as a share of the sheet's shorter side. Default 0.04. */
  margin?: number;
  /** Seeds the hand-drawn edge under a wobbly theme, so it does not shimmer between frames. Default 0. */
  seed?: number;
}

export interface CardStyle {
  tilt?: number;
  scale?: number;
  alpha?: number;
  shadow?: boolean;
  /** Largest and smallest type size in stage pixels; the text shrinks to fit. Defaults 72 and 28. */
  maxFont?: number;
  minFont?: number;
  seed?: number;
}

/** The largest rectangle of this aspect (width / height) that fits in `area`, centred in it. */
export function fitSheet(aspect: number, area: Rect): Rect {
  const a = aspect > 0 ? aspect : 1;
  const w = Math.min(area.w, area.h * a);
  const h = w / a;
  return { x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h };
}

/**
 * Draws a sheet of paper with the drawing on it, fitted inside `area` (see the
 * header). `drawing` null draws an empty sheet of the pad's paper, square.
 * Returns the sheet's rectangle before tilt and scale.
 */
export function drawSheet(g: CanvasRenderingContext2D, theme: ThemeTokens, drawing: Drawing | null, area: Rect, style: SheetStyle = {}): Rect {
  const aspect = drawing ? clampAspect(drawing.aspect) : 1;
  const sheet = fitSheet(aspect, area);
  if (sheet.w <= 1 || sheet.h <= 1) return sheet;
  const radius = Math.min(theme['radius-s'], Math.min(sheet.w, sheet.h) * 0.08);
  const wobble = theme.wobble;
  const seed = style.seed ?? 0;
  g.save();
  transformAbout(g, sheet, style);
  if (style.shadow !== false) dropShadow(g, theme, sheet, radius, wobble, seed);

  tracePaper(g, sheet, radius, wobble, seed);
  g.fillStyle = drawing && isHexColor(drawing.bg) ? drawing.bg : DRAW_PAD_PAPER;
  g.fill();

  if (drawing && drawing.strokes.length > 0) {
    const margin = Math.max(0, style.margin ?? 0.04) * Math.min(sheet.w, sheet.h);
    const inner = { x: sheet.x + margin, y: sheet.y + margin, w: sheet.w - margin * 2, h: sheet.h - margin * 2 };
    g.save();
    tracePaper(g, sheet, radius, wobble, seed);
    g.clip();
    drawInk(g, drawing, inner, style.progress ?? 1);
    if (style.tip) drawTip(g, theme, drawing, inner, style.progress ?? 1);
    g.restore();
  }

  outline(g, theme, sheet, radius, wobble, seed);
  g.restore();
  return sheet;
}

/**
 * Only the ink: the strokes scaled into `rect` (which should already have the
 * drawing's aspect), no paper and no frame. `progress` as in SheetStyle. For
 * thumbnails and custom frames. Painted by the draw pad's own painter
 * (controller-kit/ink.ts), so a picture has the same curves, dots, round ends
 * and one-pixel minimum on the TV as on the phone that drew it.
 */
export function drawInk(g: CanvasRenderingContext2D, drawing: Drawing, rect: Rect, progress = 1): void {
  const shown = progress >= 1 ? drawing : partialDrawing(drawing, progress);
  const strokes = shown.strokes.filter((s) => isHexColor(s.c));
  if (strokes.length === 0) return;
  const { scale, x0, y0 } = inkFrame(drawing, rect);
  g.save();
  g.translate(x0, y0);
  paintInk(g, strokes, scale);
  g.restore();
}

/** The smallest text the kit puts on the TV, px on the 1920×1080 stage. */
export const TV_TEXT_MIN = 28;

/**
 * Draws a card with a short text on it (a prompt, a description), filling
 * `area`. The text wraps onto lines between words, never inside one, and
 * shrinks between `maxFont` and `minFont` (never under TV_TEXT_MIN) to fit.
 * What still does not fit is cut short with an ellipsis: a word too long for
 * the card, and the lines past the last that fits. Returns the card's
 * rectangle. Never a guess in Sketch & Guess (see the header).
 */
export function drawTextCard(g: CanvasRenderingContext2D, theme: ThemeTokens, text: string, area: Rect, style: CardStyle = {}): Rect {
  const card = { x: area.x, y: area.y, w: area.w, h: area.h };
  if (card.w <= 1 || card.h <= 1) return card;
  const radius = Math.min(theme['radius-m'], Math.min(card.w, card.h) * 0.12);
  const wobble = theme.wobble;
  const seed = style.seed ?? 0;
  g.save();
  transformAbout(g, card, style);
  if (style.shadow !== false) dropShadow(g, theme, card, radius, wobble, seed);
  tracePaper(g, card, radius, wobble, seed);
  g.fillStyle = theme.surface;
  g.fill();
  outline(g, theme, card, radius, wobble, seed);

  const pad = Math.min(card.w, card.h) * 0.1;
  const min = Math.max(TV_TEXT_MIN, style.minFont ?? TV_TEXT_MIN);
  const fit = fitText(g, theme, text, card.w - pad * 2, card.h - pad * 2, Math.max(min, style.maxFont ?? 72), min);
  g.font = fontOf(theme, fit.size);
  g.fillStyle = theme.ink;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const lineHeight = fit.size * LINE_HEIGHT;
  const top = card.y + card.h / 2 - (lineHeight * (fit.lines.length - 1)) / 2;
  fit.lines.forEach((line, i) => g.fillText(line, card.x + card.w / 2, top + i * lineHeight + fit.size * 0.04));
  g.restore();
  return card;
}

// ---------------------------------------------------------------------------
// Inside
// ---------------------------------------------------------------------------

const LINE_HEIGHT = 1.16;

/** Drawing units to stage pixels: one scale for both axes, the drawing centred in `rect`. */
function inkFrame(drawing: Drawing, rect: Rect): { scale: number; x0: number; y0: number } {
  const height = drawingHeight({ aspect: clampAspect(drawing.aspect) });
  const scale = Math.max(0, Math.min(rect.w / DRAW_COORD_MAX, rect.h / height));
  return { scale, x0: rect.x + (rect.w - DRAW_COORD_MAX * scale) / 2, y0: rect.y + (rect.h - height * scale) / 2 };
}

function transformAbout(g: CanvasRenderingContext2D, r: Rect, style: { tilt?: number; scale?: number; alpha?: number }): void {
  const tilt = style.tilt ?? 0;
  const scale = style.scale ?? 1;
  g.globalAlpha *= Math.max(0, Math.min(1, style.alpha ?? 1));
  if (tilt === 0 && scale === 1) return;
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  g.translate(cx, cy);
  if (tilt !== 0) g.rotate(tilt);
  if (scale !== 1) g.scale(scale, scale);
  g.translate(-cx, -cy);
}

function dropShadow(g: CanvasRenderingContext2D, theme: ThemeTokens, r: Rect, radius: number, wobble: number, seed: number): void {
  const drop = Math.max(4, Math.min(r.w, r.h) * 0.025);
  tracePaper(g, { x: r.x + drop * 0.4, y: r.y + drop, w: r.w, h: r.h }, radius, wobble, seed);
  g.fillStyle = theme['world-shadow'];
  g.fill();
}

function outline(g: CanvasRenderingContext2D, theme: ThemeTokens, r: Rect, radius: number, wobble: number, seed: number): void {
  g.save();
  tracePaper(g, r, radius, wobble, seed);
  if (theme.glow > 0) {
    g.shadowBlur = theme.glow;
    g.shadowColor = theme.outline;
  }
  g.lineWidth = Math.max(2, theme['outline-width']);
  g.lineJoin = 'round';
  g.strokeStyle = theme.outline;
  g.stroke();
  g.restore();
}

/** The pen dot at the end of the last stroke that has been drawn. */
function drawTip(g: CanvasRenderingContext2D, theme: ThemeTokens, drawing: Drawing, rect: Rect, progress: number): void {
  const shown = progress >= 1 ? drawing : partialDrawing(drawing, progress);
  const last = shown.strokes.at(-1);
  if (!last || last.p.length < 2 || !isHexColor(last.c)) return;
  const { scale, x0, y0 } = inkFrame(drawing, rect);
  const x = x0 + last.p[last.p.length - 2]! * scale;
  const y = y0 + last.p[last.p.length - 1]! * scale;
  const r = Math.max(6, last.w * scale * 0.7);
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = last.c;
  g.fill();
  g.lineWidth = Math.max(2, theme['outline-width'] * 0.8);
  g.strokeStyle = theme.outline;
  g.stroke();
}

/**
 * The outline of a sheet or card as the current path: a rounded rectangle, or
 * under a wobbly theme a hand-drawn one whose edge drifts smoothly in and out.
 * The drift comes from `seed`, so the same sheet keeps the same edge.
 */
function tracePaper(g: CanvasRenderingContext2D, r: Rect, radius: number, wobble: number, seed: number): void {
  g.beginPath();
  if (!(wobble > 0.001)) {
    if (typeof g.roundRect === 'function') g.roundRect(r.x, r.y, r.w, r.h, radius);
    else g.rect(r.x, r.y, r.w, r.h);
    return;
  }
  const amp = Math.min(wobble, 1) * Math.max(1.5, Math.min(5, Math.min(r.w, r.h) * 0.012));
  const rad = Math.max(0, Math.min(radius, r.w / 2, r.h / 2));
  const points = perimeter(r, rad, 26);
  const phase1 = hash(seed * 7 + 1) * Math.PI * 2;
  const phase2 = hash(seed * 7 + 2) * Math.PI * 2;
  points.forEach((pt, i) => {
    const t = (i / points.length) * Math.PI * 2;
    const d = amp * (Math.sin(t * 5 + phase1) * 0.6 + Math.sin(t * 13 + phase2) * 0.4);
    const x = pt.x + pt.nx * d;
    const y = pt.y + pt.ny * d;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  });
  g.closePath();
}

interface EdgePoint {
  x: number;
  y: number;
  /** Outward normal. */
  nx: number;
  ny: number;
}

/** Points round a rounded rectangle, clockwise from the top-left corner's end, about `step` apart. */
function perimeter(r: Rect, rad: number, step: number): EdgePoint[] {
  const out: EdgePoint[] = [];
  const edge = (x1: number, y1: number, x2: number, y2: number, nx: number, ny: number): void => {
    const n = Math.max(1, Math.round(Math.hypot(x2 - x1, y2 - y1) / step));
    for (let i = 0; i < n; i++) out.push({ x: x1 + ((x2 - x1) * i) / n, y: y1 + ((y2 - y1) * i) / n, nx, ny });
  };
  const arc = (cx: number, cy: number, from: number): void => {
    const n = Math.max(2, Math.round((rad * Math.PI) / 2 / step));
    for (let i = 0; i < n; i++) {
      const a = from + ((Math.PI / 2) * i) / n;
      out.push({ x: cx + Math.cos(a) * rad, y: cy + Math.sin(a) * rad, nx: Math.cos(a), ny: Math.sin(a) });
    }
  };
  const { x, y, w, h } = r;
  edge(x + rad, y, x + w - rad, y, 0, -1);
  arc(x + w - rad, y + rad, -Math.PI / 2);
  edge(x + w, y + rad, x + w, y + h - rad, 1, 0);
  arc(x + w - rad, y + h - rad, 0);
  edge(x + w - rad, y + h, x + rad, y + h, 0, 1);
  arc(x + rad, y + h - rad, Math.PI / 2);
  edge(x, y + h - rad, x, y + rad, -1, 0);
  arc(x + rad, y + rad, Math.PI);
  return out;
}

/** A number in [0, 1) from an integer, the same every time. */
function hash(n: number): number {
  let h = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** The smallest a name tag is drawn (the HUD's tags are 28 px at 1). */
export const TAG_MIN = 0.72;

/** How wide the HUD draws a name tag at this scale (hud.ts drawNameTag). */
export function tagWidth(g: CanvasRenderingContext2D, t: ThemeTokens, name: string, scale: number): number {
  const size = 28 * scale;
  g.save();
  g.font = `${t['weight-display']} ${size}px ${t['font-display']}`;
  const w = g.measureText(name).width + size * 1.1;
  g.restore();
  return w;
}

/**
 * The name as it fits a tag `room` wide at this scale: whole, or cut short with
 * an ellipsis; '' when not even a letter fits.
 */
export function fitTagName(g: CanvasRenderingContext2D, t: ThemeTokens, name: string, scale: number, room: number): string {
  if (tagWidth(g, t, name, scale) <= room) return name;
  const letters = [...name];
  for (let n = letters.length - 1; n >= 1; n--) {
    const short = `${letters.slice(0, n).join('').trimEnd()}…`;
    if (tagWidth(g, t, short, scale) <= room) return short;
  }
  return '';
}

export function fontOf(theme: ThemeTokens, size: number): string {
  return `${theme['weight-display']} ${Math.round(size)}px ${theme['font-display']}`;
}

interface TextFit {
  size: number;
  lines: string[];
}

const fits = new Map<string, TextFit>();

/**
 * The biggest type size from `max` down to `min` at which `text` fits the box
 * whole, and its lines; failing that, at `min`, with a word too wide cut short
 * and the lines past the box ending on an ellipsis. Remembered.
 */
function fitText(g: CanvasRenderingContext2D, theme: ThemeTokens, text: string, maxW: number, maxH: number, max: number, min: number): TextFit {
  const key = `${text}|${Math.round(maxW)}|${Math.round(maxH)}|${max}|${min}|${theme['font-display']}|${theme['weight-display']}`;
  const known = fits.get(key);
  if (known) return known;
  let fit: TextFit | null = null;
  for (let size = max; size >= min && !fit; size -= 2) {
    g.font = fontOf(theme, size);
    const { lines, cut } = wrap(g, text, maxW);
    if (!cut && lines.length * size * LINE_HEIGHT <= maxH) fit = { size, lines };
  }
  if (!fit) {
    g.font = fontOf(theme, min);
    const lines = wrap(g, text, maxW).lines;
    const room = Math.max(1, Math.floor(maxH / (min * LINE_HEIGHT)));
    if (lines.length > room) {
      const kept = lines.slice(0, room);
      kept[room - 1] = ellipsis(g, `${kept[room - 1]!}…`, maxW);
      fit = { size: min, lines: kept };
    } else fit = { size: min, lines };
  }
  if (fits.size > 300) fits.clear();
  fits.set(key, fit);
  return fit;
}

/**
 * Greedy word wrap at the current font. Lines break between words only; a word
 * wider than a line has a line of its own, cut short with an ellipsis (`cut`).
 */
function wrap(g: CanvasRenderingContext2D, text: string, maxW: number): { lines: string[]; cut: boolean } {
  const lines: string[] = [];
  let cut = false;
  let line = '';
  for (const word of text.split(/\s+/).filter((w) => w !== '')) {
    const next = line ? `${line} ${word}` : word;
    if (g.measureText(next).width <= maxW) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    if (g.measureText(word).width > maxW) {
      cut = true;
      lines.push(ellipsis(g, `${word}…`, maxW));
      line = '';
    }
  }
  if (line) lines.push(line);
  return { lines: lines.length > 0 ? lines : [''], cut };
}

/**
 * `text`, ending in an ellipsis, cut back until it fits `maxW` at the current
 * font: whole words off the end first, then letters off a lone word.
 */
function ellipsis(g: CanvasRenderingContext2D, text: string, maxW: number): string {
  let body = text.endsWith('…') ? text.slice(0, -1).trimEnd() : text;
  const fits = (s: string): boolean => g.measureText(`${s}…`).width <= maxW;
  while (body.includes(' ') && !fits(body)) body = body.slice(0, body.lastIndexOf(' ')).trimEnd();
  const letters = [...body];
  while (letters.length > 1 && !fits(letters.join(''))) letters.pop();
  return `${letters.join('').trimEnd()}…`;
}
