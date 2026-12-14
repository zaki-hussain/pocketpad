// Draw pad (PLAN 4.1 and 6.7, `DrawPadPart` in shared/controller.ts): a canvas
// with a few inks and brush sizes, undo, clear and Done, optionally streamed
// live so the TV can show the strokes as they are drawn.
//
// Coordinates follow `Drawing`: integers, x 0..1000 across the paper, y
// 0..1000/aspect down it. Strokes are thinned as they are drawn (points closer
// than MIN_STEP, and points on nearly straight runs, are dropped), and ink stops
// politely at the caps, with a shake and a soft thud: MAX_DRAWING_STROKES,
// MAX_DRAWING_POINTS, and a byte budget that keeps the whole drawing, sent as
// one phone message, under MAX_PHONE_MESSAGE_BYTES.
//
// The live stream, for a game that rebuilds the picture as it comes:
//   stroke-start {c, w, x, y}   a new stroke, with its first point
//   stroke-add   {p}            more points for that stroke, batched every LIVE_BATCH_MS
//   stroke-end                  that stroke is finished
//   undo                        remove the last stroke (never sent mid-stroke)
//   clear                       remove every stroke
// Replaying it gives exactly the strokes `drawing` sends on Done.
//
// What survives an update() (a patch, or the same screen sent again after a
// reconnect): everything drawn, and the ink and brush picked. The strokes are
// replaced only when the host means it:
//   - `value` changes: the pad shows the new value and drawing goes on over it
//     (a value that only repeats strokes the pad already has is an echo, and
//     changes nothing);
//   - `locked` goes from true to false: a finished drawing reopened, so the pad
//     starts again from `value`, or blank.
// Done sends the drawing and then rests until the drawing changes or the host
// updates the part; the pad stays open until the host locks it.
//
// Painting is incremental: a move paints only its new curve segment (quadratic
// curves through the midpoints, held close to sharp corners so a thinned
// straight run keeps its shape), on a canvas sized for the screen's density.
// The whole picture is painted again only on resize, undo, clear or a new value.

import { DRAW_COORD_MAX, DRAW_PAD_INKS, DRAW_PAD_PAPER, DRAW_PAD_SIZES } from '../../../shared/controller.ts';
import type { DrawPadPart, Drawing, Stroke } from '../../../shared/controller.ts';
import { MAX_DRAWING_POINTS, MAX_DRAWING_STROKES, MAX_PHONE_MESSAGE_BYTES } from '../../../shared/limits.ts';
import { icon } from '../design/index.ts';
import { h } from '../ui/index.ts';
import type { Box } from './geometry.ts';
import { registerPart } from './runtime.ts';
import type { PartFactory } from './runtime.ts';
// After the kit's own styles (runtime.ts brings kit.css), which these refine.
import './draw.css';

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------

// The inks, brushes and paper used when a game names none are DRAW_PAD_INKS,
// DRAW_PAD_SIZES and DRAW_PAD_PAPER in shared/controller.ts, so the host knows
// them too. They are the drawing's own colours, sent as data, not theme tokens.

/** A point closer than this (drawing units) to the last one taken is dropped. */
export const MIN_STEP = 4;
/** A point within this distance (drawing units) of a straight run is dropped. */
export const STRAIGHT_TOLERANCE = 1.5;
/** Longest run of dropped points before one is kept anyway: bounds the work per point. */
const MAX_RUN = 48;
/** Live points go out in batches this often. */
export const LIVE_BATCH_MS = 50;
/** A point held back on a straight run goes out anyway once it is this old, so the TV keeps up. */
export const LIVE_HOLD_MS = 120;
/** Room kept in a message for the envelope around the drawing: message kind, part id, revision. */
const ENVELOPE_BYTES = 512;
/** The most a drawing may take as JSON, so the `drawing` message stays under the server's cap. */
export const DRAWING_BYTE_BUDGET = MAX_PHONE_MESSAGE_BYTES - ENVELOPE_BYTES;
/** Hold the bin this long to clear. */
export const CLEAR_HOLD_MS = 650;
/** Touches this close outside the paper (stage pixels) still start a stroke, at the edge. */
const EDGE_REACH = 14;
/** Aspect ratios outside this range are clamped: a sliver of paper cannot be drawn on. */
const MIN_ASPECT = 0.25;
const MAX_ASPECT = 4;
/** Backing pixels per CSS pixel are capped, so a cheap phone with a dense screen does not paint 9x. */
const MAX_DENSITY = 2.5;

// ---------------------------------------------------------------------------
// Thinning a stroke as it is drawn
// ---------------------------------------------------------------------------

/** Distance from (px, py) to the segment (ax, ay)-(bx, by). */
function toSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  let t = length > 0 ? ((px - ax) * dx + (py - ay) * dy) / length : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Decides, point by point, which points of a stroke to keep. It works online,
 * so the live stream and the final drawing hold the same points: a point is
 * either kept (returned, rounded to integers) or dropped for good.
 *
 *   - A point closer than MIN_STEP to the previous one is dropped.
 *   - Each point is held back until the next shows whether it sits on a
 *     straight run. It is dropped if it, and every point dropped since the last
 *     kept one, stays within STRAIGHT_TOLERANCE of the line from that kept
 *     point to the new one.
 */
export class InkLine {
  /** The last kept point. */
  private ax: number;
  private ay: number;
  /** The point held back, and when it was first held. */
  private px = 0;
  private py = 0;
  private pendingAt = 0;
  private pending = false;
  /** Points dropped since the last kept one, flattened. */
  private readonly skipped: number[] = [];

  /** Starts a stroke at its first point, which the caller keeps (as integers). */
  constructor(x: number, y: number) {
    this.ax = x;
    this.ay = y;
  }

  /** Takes a new point. Returns the point this lets go of, if any, as integers. */
  add(x: number, y: number, at = 0): [number, number] | null {
    const lastX = this.pending ? this.px : this.ax;
    const lastY = this.pending ? this.py : this.ay;
    if (Math.hypot(x - lastX, y - lastY) < MIN_STEP) return null;
    if (!this.pending) {
      this.hold(x, y, at);
      return null;
    }
    if (this.skipped.length < MAX_RUN * 2 && this.straight(x, y)) {
      // The held point lies on the run: drop it, and hold the new one instead.
      this.skipped.push(this.px, this.py);
      this.px = x;
      this.py = y;
      return null;
    }
    const kept = this.keep();
    this.hold(x, y, at);
    return kept;
  }

  /** Keeps the held point if it has waited at least `ms` (for live drawing). */
  flushOlderThan(now: number, ms: number): [number, number] | null {
    if (!this.pending || now - this.pendingAt < ms) return null;
    return this.keep();
  }

  /** The stroke ended: the held point, if any, is kept. */
  finish(): [number, number] | null {
    return this.pending ? this.keep() : null;
  }

  private hold(x: number, y: number, at: number): void {
    this.px = x;
    this.py = y;
    this.pendingAt = at;
    this.pending = true;
  }

  /** Are the held point, and everything dropped before it, close to the line from the last kept point to (x, y)? */
  private straight(x: number, y: number): boolean {
    if (toSegment(this.px, this.py, this.ax, this.ay, x, y) > STRAIGHT_TOLERANCE) return false;
    const s = this.skipped;
    for (let i = 0; i < s.length; i += 2) {
      if (toSegment(s[i]!, s[i + 1]!, this.ax, this.ay, x, y) > STRAIGHT_TOLERANCE) return false;
    }
    return true;
  }

  private keep(): [number, number] | null {
    this.pending = false;
    this.skipped.length = 0;
    const x = Math.round(this.px);
    const y = Math.round(this.py);
    if (x === this.ax && y === this.ay) return null;
    this.ax = x;
    this.ay = y;
    return [x, y];
  }
}

// ---------------------------------------------------------------------------
// Painting
// ---------------------------------------------------------------------------

/**
 * How far (drawing units) a curve may reach either side of a corner point.
 * Close points are joined by quadratic curves through their midpoints; a corner
 * between long straight runs, which thinning leaves as two far-apart points,
 * is only rounded off this much instead of being smoothed into a blob.
 */
export const CORNER_REACH = 16;

/**
 * One corner of a smoothed stroke: the curve around (cx, cy) from the segment
 * coming from (ax, ay) to the segment going on to (bx, by). Returns where the
 * curve starts and ends, which are the midpoints when the points are close.
 */
function corner(ax: number, ay: number, cx: number, cy: number, bx: number, by: number): [number, number, number, number] {
  const into = Math.hypot(cx - ax, cy - ay);
  const out = Math.hypot(bx - cx, by - cy);
  const r = Math.min(into / 2, out / 2, CORNER_REACH);
  const k1 = into > 0 ? r / into : 0;
  const k2 = out > 0 ? r / out : 0;
  return [cx + (ax - cx) * k1, cy + (ay - cy) * k1, cx + (bx - cx) * k2, cy + (by - cy) * k2];
}

/**
 * Paints one stroke on a context whose transform is in drawing units: a dot for
 * a single point, otherwise straight runs joined by quadratic curves through
 * the midpoints, each reaching at most CORNER_REACH from its corner.
 */
export function paintStroke(g: CanvasRenderingContext2D, stroke: Stroke): void {
  const p = stroke.p;
  const n = Math.floor(p.length / 2);
  if (n === 0) return;
  g.strokeStyle = stroke.c;
  g.fillStyle = stroke.c;
  g.lineWidth = stroke.w;
  g.beginPath();
  if (n === 1) {
    g.arc(p[0]!, p[1]!, stroke.w / 2, 0, Math.PI * 2);
    g.fill();
    return;
  }
  g.moveTo(p[0]!, p[1]!);
  for (let i = 1; i < n - 1; i++) {
    const cx = p[i * 2]!;
    const cy = p[i * 2 + 1]!;
    const [sx, sy, ex, ey] = corner(p[i * 2 - 2]!, p[i * 2 - 1]!, cx, cy, p[i * 2 + 2]!, p[i * 2 + 3]!);
    g.lineTo(sx, sy);
    g.quadraticCurveTo(cx, cy, ex, ey);
  }
  g.lineTo(p[n * 2 - 2]!, p[n * 2 - 1]!);
  g.stroke();
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const digits = (n: number): number => String(n).length;

/** Bytes a stroke takes inside a drawing's JSON, with the comma after it. */
function strokeBytes(stroke: Stroke): number {
  return JSON.stringify(stroke).length + 1;
}

/** Bytes a drawing takes as JSON before any stroke. */
function emptyBytes(aspect: number, bg: string): number {
  return JSON.stringify({ v: 1, aspect, bg, strokes: [] }).length;
}

function cleanAspect(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.max(MIN_ASPECT, Math.min(MAX_ASPECT, value)) : null;
}

function copyStrokes(strokes: readonly Stroke[] | undefined): Stroke[] {
  if (!Array.isArray(strokes)) return [];
  const out: Stroke[] = [];
  for (const s of strokes) {
    if (!s || typeof s.c !== 'string' || typeof s.w !== 'number' || !Array.isArray(s.p)) continue;
    out.push({ c: s.c, w: s.w, p: s.p.slice(0, s.p.length - (s.p.length % 2)) });
  }
  return out;
}

const valueKey = (value: Drawing | null | undefined): string => (value ? JSON.stringify(value) : '');

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** Captures a pointer so its moves and lift keep arriving here; harmless where unsupported. */
function capture(el: Element, pointerId: number): void {
  try {
    el.setPointerCapture?.(pointerId);
  } catch {
    // The pointer may already be gone.
  }
}

type Timer = ReturnType<typeof setTimeout> | 0;

// ---------------------------------------------------------------------------
// The part
// ---------------------------------------------------------------------------

/** The stroke under the finger. */
interface Current {
  pointerId: number;
  stroke: Stroke;
  ink: InkLine;
  /** The canvas on the stage, measured when the stroke began. */
  box: Box;
  /**
   * Painting runs on the raw points, in drawing units, the way paintStroke runs
   * on kept ones: where the pen is, the corner not yet painted, and the point
   * before that corner.
   */
  startX: number;
  startY: number;
  ctrl: { x: number; y: number } | null;
  prevX: number;
  prevY: number;
  /** The last raw point taken, to skip jitter under a pixel. */
  lastX: number;
  lastY: number;
  /** A cap was reached: the rest of this stroke is ignored. */
  stopped: boolean;
}

export const drawPad: PartFactory<DrawPadPart> = (initial, ctx) => {
  let part = initial;

  // ---- What is drawn ----

  let strokes: Stroke[] = copyStrokes(initial.value?.strokes);
  let points = 0;
  let bytes = 0;
  let current: Current | null = null;
  /** Bumped on every change to the drawing; Done rests while it equals `sentVersion`. */
  let version = 0;
  let sentVersion = -1;
  let shownValue = valueKey(initial.value);
  let hostLocked = initial.locked === true;

  const aspect = (): number => cleanAspect(part.aspect) ?? cleanAspect(part.value?.aspect) ?? 1;
  const paperColor = (): string => (typeof part.bg === 'string' && part.bg ? part.bg : part.value?.bg || DRAW_PAD_PAPER);
  const inks = (): readonly string[] => {
    const list = (part.colors ?? []).filter((c) => typeof c === 'string' && c.length > 0 && c.length <= 32);
    return list.length > 0 ? list : DRAW_PAD_INKS;
  };
  const sizes = (): readonly number[] => {
    const list = (part.sizes ?? []).filter((n) => typeof n === 'number' && Number.isFinite(n) && n > 0);
    return list.length > 0 ? list : DRAW_PAD_SIZES;
  };
  const middle = (list: readonly number[]): number => list[Math.floor((list.length - 1) / 2)]!;
  const maxY = (): number => Math.round(DRAW_COORD_MAX / aspect());

  const recount = (): void => {
    points = 0;
    bytes = emptyBytes(aspect(), paperColor());
    for (const s of strokes) {
      points += s.p.length / 2;
      bytes += strokeBytes(s);
    }
  };
  recount();

  let ink = inks()[0]!;
  let size = middle(sizes());

  const toDrawing = (): Drawing => ({
    v: 1,
    aspect: aspect(),
    bg: paperColor(),
    strokes: strokes.map((s) => ({ c: s.c, w: s.w, p: s.p.slice() })),
  });

  // ---- Elements ----

  const canvas = h('canvas', { class: 'ppk-draw__canvas' });
  const badge = h('span', { class: 'ppk-draw__badge', 'aria-hidden': 'true' }, icon('check'));
  const paper = h('div', { class: 'ppk-draw__paper' }, canvas, badge);
  const fit = h('div', { class: 'ppk-draw__fit' }, paper);
  const well = h('div', { class: 'ppk-draw__well' }, fit);

  const inkRow = h('div', { class: 'ppk-draw__inks', role: 'group', 'aria-label': 'Ink' });
  const sizeRow = h('div', { class: 'ppk-draw__sizes', role: 'group', 'aria-label': 'Brush' });
  const undoButton = h('button', { class: 'ppk-draw__tool', type: 'button', 'data-tool': 'undo', 'aria-label': 'Undo' }, icon('undo'));
  const clearButton = h(
    'button',
    { class: 'ppk-draw__tool ppk-draw__tool--clear', type: 'button', 'data-tool': 'clear', 'aria-label': 'Clear' },
    h('span', { class: 'ppk-draw__hold', 'aria-hidden': 'true' }),
    icon('trash'),
  );
  clearButton.style.setProperty('--ppk-draw-hold', `${CLEAR_HOLD_MS}ms`);
  const doneLabel = h('span', { class: 'ppk-btn__label' });
  const doneButton = h(
    'button',
    { class: 'ppk-btn ppk-btn--primary ppk-draw__done', type: 'button' },
    h('span', { class: 'ppk-btn__top' }, h('span', { class: 'ppk-btn__icon' }, icon('check'))),
    doneLabel,
  );
  const tools = h(
    'div',
    { class: 'ppk-draw__tools' },
    inkRow,
    h('div', { class: 'ppk-draw__row' }, sizeRow, h('span', { class: 'ppk-draw__gap' }), undoButton, clearButton),
    h('div', { class: 'ppk-foot ppk-draw__foot' }, doneButton),
  );
  const el = h('div', { class: 'ppk-draw' }, well, tools);

  // ---- Painting ----

  const g = canvas.getContext('2d');
  /** Backing pixels per drawing unit; 0 until the paper has a size. */
  let unit = 0;
  /** The paper's size on the stage, in CSS pixels. */
  let cssWidth = 0;
  let cssHeight = 0;

  /** The context set up for drawing units, or null while there is nothing to paint on. */
  const pen = (): CanvasRenderingContext2D | null => {
    if (!g || unit <= 0) return null;
    g.setTransform(unit, 0, 0, unit, 0, 0);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    return g;
  };

  /** Paints everything again. Only for resize, undo, clear and a new value, never on a move. */
  const repaint = (): void => {
    if (!g) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = paperColor();
    g.fillRect(0, 0, canvas.width, canvas.height);
    const c = pen();
    if (!c) return;
    for (const s of strokes) paintStroke(c, s);
  };

  /** Sizes the paper to fill its well at the pad's aspect, with a backing store for the screen's density. */
  const fitPaper = (): void => {
    const a = aspect();
    paper.style.setProperty('--ppk-draw-aspect', String(a));
    const box = ctx.boxOf(fit);
    if (box.width < 4 || box.height < 4) return;
    const width = Math.floor(Math.min(box.width, box.height * a));
    const height = Math.floor(width / a);
    const density = Math.min(MAX_DENSITY, Math.max(1, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1));
    const pixels = Math.max(1, Math.round(width * density));
    if (width === cssWidth && height === cssHeight && canvas.width === pixels) return;
    cssWidth = width;
    cssHeight = height;
    paper.style.width = `${width}px`;
    paper.style.height = `${height}px`;
    canvas.width = pixels;
    canvas.height = Math.max(1, Math.round(pixels / a));
    unit = canvas.width / DRAW_COORD_MAX;
    repaint();
  };

  // ---- What the tools show ----

  const renderState = (): void => {
    el.classList.toggle('is-locked', hostLocked);
    const paperShade = paperColor();
    paper.style.background = paperShade;
    el.style.setProperty('--ppk-draw-paper', paperShade);
    el.style.setProperty('--ppk-draw-ink', ink);
    const empty = strokes.length === 0;
    undoButton.disabled = hostLocked || empty;
    clearButton.disabled = hostLocked || empty;
    const sent = sentVersion === version;
    doneButton.disabled = hostLocked || empty || sent;
    doneButton.classList.toggle('is-sent', sent && !empty);
    doneLabel.textContent = part.submitLabel || 'Done';
    for (const b of inkRow.children) b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.ink === ink));
    for (const b of sizeRow.children) b.setAttribute('aria-pressed', String(Number((b as HTMLElement).dataset.size) === size));
  };

  let toolsKey = '';
  const renderTools = (): void => {
    const list = inks();
    const widths = sizes();
    if (!list.includes(ink)) ink = list[0]!;
    if (!widths.includes(size)) size = middle(widths);
    const key = JSON.stringify([list, widths]);
    if (key === toolsKey) return;
    toolsKey = key;
    inkRow.textContent = '';
    inkRow.style.setProperty('--ppk-draw-count', String(list.length));
    for (const color of list) {
      const b = h('button', { class: 'ppk-draw__ink', type: 'button', 'data-ink': color, 'aria-label': color });
      b.style.setProperty('--ppk-draw-swatch', color);
      b.addEventListener('click', () => pickInk(color));
      inkRow.append(b);
    }
    sizeRow.textContent = '';
    const small = Math.min(...widths);
    const big = Math.max(...widths);
    for (const width of widths) {
      // The dot grows with the brush, from a speck to most of the button.
      const t = big > small ? (width - small) / (big - small) : 0.5;
      const dot = h('i', {});
      dot.style.setProperty('--ppk-draw-dot', (0.3 + t * 0.95).toFixed(2));
      const b = h('button', { class: 'ppk-draw__size', type: 'button', 'data-size': String(width), 'aria-label': String(width) }, dot);
      b.addEventListener('click', () => pickSize(width));
      sizeRow.append(b);
    }
  };

  // ---- Feedback ----

  let shakeTimer: Timer = 0;
  /** No more ink: a short shake and a soft thud, no words. */
  const refuse = (): void => {
    paper.classList.remove('is-full');
    void paper.offsetWidth;
    paper.classList.add('is-full');
    if (shakeTimer) clearTimeout(shakeTimer);
    shakeTimer = setTimeout(() => {
      shakeTimer = 0;
      paper.classList.remove('is-full');
    }, 400);
    ctx.sfx('error');
    ctx.vibrate([18, 40, 18]);
  };

  // ---- The live stream ----

  let queue: number[] = [];
  let batchTimer: Timer = 0;

  const sendQueue = (): void => {
    if (queue.length === 0) return;
    const p = queue;
    queue = [];
    ctx.emit({ n: 'stroke-add', p });
  };

  /** Every LIVE_BATCH_MS while a live stroke is drawn: send what has been kept. */
  const batch = (): void => {
    batchTimer = 0;
    const c = current;
    if (!c) return;
    const held = c.stopped ? null : c.ink.flushOlderThan(now(), LIVE_HOLD_MS);
    if (held) take(c, held[0], held[1]);
    sendQueue();
    batchTimer = setTimeout(batch, LIVE_BATCH_MS);
  };

  // ---- Strokes ----

  const room = (morePoints: number, moreBytes: number): boolean =>
    points + morePoints <= MAX_DRAWING_POINTS && bytes + moreBytes <= DRAWING_BYTE_BUDGET;

  /** Adds a kept point to the stroke being drawn, if there is room. False when a cap stops it. */
  const take = (c: Current, x: number, y: number): boolean => {
    const cost = digits(x) + digits(y) + 2;
    if (!room(1, cost)) {
      c.stopped = true;
      refuse();
      // Anything painted past the last kept point must not stay on screen.
      repaint();
      return false;
    }
    c.stroke.p.push(x, y);
    points += 1;
    bytes += cost;
    if (part.live) queue.push(x, y);
    return true;
  };

  /** Paints the raw path on to (x, y): one new curve segment, nothing else. */
  const paintTo = (c: Current, x: number, y: number): void => {
    if (!c.ctrl) {
      c.ctrl = { x, y };
      return;
    }
    const [sx, sy, ex, ey] = corner(c.prevX, c.prevY, c.ctrl.x, c.ctrl.y, x, y);
    const p = pen();
    if (p) {
      p.strokeStyle = c.stroke.c;
      p.lineWidth = c.stroke.w;
      p.beginPath();
      p.moveTo(c.startX, c.startY);
      p.lineTo(sx, sy);
      p.quadraticCurveTo(c.ctrl.x, c.ctrl.y, ex, ey);
      p.stroke();
    }
    c.startX = ex;
    c.startY = ey;
    c.prevX = c.ctrl.x;
    c.prevY = c.ctrl.y;
    c.ctrl = { x, y };
  };

  /** A touch, as drawing units on the paper measured in `box`, held to the paper's edges. */
  const toUnits = (event: { clientX: number; clientY: number }, box: Box): { x: number; y: number } => {
    const at = ctx.point(event);
    const k = box.width > 0 ? DRAW_COORD_MAX / box.width : 0;
    return {
      x: Math.max(0, Math.min(DRAW_COORD_MAX, (at.x - box.x) * k)),
      y: Math.max(0, Math.min(maxY(), (at.y - box.y) * k)),
    };
  };

  const begin = (pointerId: number, event: { clientX: number; clientY: number }, box: Box): boolean => {
    const raw = toUnits(event, box);
    const x = Math.round(raw.x);
    const y = Math.round(raw.y);
    const stroke: Stroke = { c: ink, w: size, p: [x, y] };
    if (strokes.length >= MAX_DRAWING_STROKES || !room(1, strokeBytes(stroke))) {
      refuse();
      return false;
    }
    strokes.push(stroke);
    points += 1;
    bytes += strokeBytes(stroke);
    version += 1;
    current = {
      pointerId,
      stroke,
      ink: new InkLine(x, y),
      box,
      startX: raw.x,
      startY: raw.y,
      ctrl: null,
      prevX: raw.x,
      prevY: raw.y,
      lastX: raw.x,
      lastY: raw.y,
      stopped: false,
    };
    // A dot at once, so a tap shows.
    const p = pen();
    if (p) {
      p.fillStyle = stroke.c;
      p.beginPath();
      p.arc(raw.x, raw.y, stroke.w / 2, 0, Math.PI * 2);
      p.fill();
    }
    if (part.live) {
      ctx.emit({ n: 'stroke-start', c: stroke.c, w: stroke.w, x, y });
      batchTimer = setTimeout(batch, LIVE_BATCH_MS);
    }
    renderState();
    return true;
  };

  const extend = (event: { clientX: number; clientY: number }): void => {
    const c = current;
    if (!c || c.stopped) return;
    const raw = toUnits(event, c.box);
    // Jitter under half a pixel is not worth a segment.
    const jitter = (0.5 * DRAW_COORD_MAX) / Math.max(1, c.box.width);
    if (Math.hypot(raw.x - c.lastX, raw.y - c.lastY) < jitter) return;
    c.lastX = raw.x;
    c.lastY = raw.y;
    const kept = c.ink.add(raw.x, raw.y, now());
    if (kept && !take(c, kept[0], kept[1])) return;
    paintTo(c, raw.x, raw.y);
  };

  /** Ends the stroke being drawn: the held point is kept, the tail painted, the live stroke closed. */
  const end = (): void => {
    const c = current;
    if (!c) return;
    current = null;
    if (batchTimer) clearTimeout(batchTimer);
    batchTimer = 0;
    if (!c.stopped) {
      const last = c.ink.finish();
      if (last) take(c, last[0], last[1]);
      const p = pen();
      if (p && c.ctrl && !c.stopped) {
        p.strokeStyle = c.stroke.c;
        p.lineWidth = c.stroke.w;
        p.beginPath();
        p.moveTo(c.startX, c.startY);
        p.lineTo(c.ctrl.x, c.ctrl.y);
        p.stroke();
      }
    }
    if (part.live) {
      sendQueue();
      ctx.emit({ n: 'stroke-end' });
    }
    renderState();
  };

  // ---- Input ----

  well.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    // One finger draws; a second is ignored, and so are a mouse's other buttons.
    if (current || hostLocked || event.button > 0) return;
    const box = ctx.boxOf(canvas);
    if (box.width <= 0 || box.height <= 0) return;
    // Around the paper, only a touch right at its edge counts.
    const at = ctx.point(event);
    if (
      at.x < box.x - EDGE_REACH ||
      at.x > box.x + box.width + EDGE_REACH ||
      at.y < box.y - EDGE_REACH ||
      at.y > box.y + box.height + EDGE_REACH
    ) {
      return;
    }
    disarm();
    if (begin(event.pointerId, event, box)) capture(well, event.pointerId);
  });
  well.addEventListener('pointermove', (event) => {
    if (!current || event.pointerId !== current.pointerId) return;
    event.preventDefault();
    // Every point the screen saw since the last event, for smooth fast strokes.
    const list = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
    if (list.length > 0) for (const e of list) extend(e);
    else extend(event);
  });
  const onLift = (event: PointerEvent): void => {
    if (current && event.pointerId === current.pointerId) end();
  };
  well.addEventListener('pointerup', onLift);
  well.addEventListener('pointercancel', onLift);
  well.addEventListener('lostpointercapture', onLift);

  const pickInk = (color: string): void => {
    if (hostLocked || color === ink) return;
    ink = color;
    disarm();
    ctx.sfx('select');
    ctx.vibrate(8);
    renderState();
  };

  const pickSize = (width: number): void => {
    if (hostLocked || width === size) return;
    size = width;
    disarm();
    ctx.sfx('select');
    ctx.vibrate(8);
    renderState();
  };

  undoButton.addEventListener('click', () => {
    if (hostLocked || strokes.length === 0) return;
    end();
    disarm();
    const gone = strokes.pop()!;
    points -= gone.p.length / 2;
    bytes -= strokeBytes(gone);
    version += 1;
    repaint();
    if (part.live) ctx.emit({ n: 'undo' });
    ctx.sfx('tap');
    ctx.vibrate(8);
    renderState();
  });

  // Clear is a hold, so a stray tap cannot wipe a drawing: the bin fills, then the page empties.
  let holdTimer: Timer = 0;
  let holdBy: number | null = null;
  const disarm = (): void => {
    if (holdTimer) clearTimeout(holdTimer);
    holdTimer = 0;
    holdBy = null;
    clearButton.classList.remove('is-holding');
  };
  const clearAll = (): void => {
    disarm();
    if (hostLocked || strokes.length === 0) return;
    end();
    strokes = [];
    recount();
    version += 1;
    repaint();
    if (part.live) ctx.emit({ n: 'clear' });
    ctx.sfx('whoosh');
    ctx.vibrate([12, 30, 12]);
    renderState();
  };
  clearButton.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    if (holdBy !== null || hostLocked || strokes.length === 0) return;
    holdBy = event.pointerId;
    capture(clearButton, event.pointerId);
    clearButton.classList.remove('is-nudged');
    clearButton.classList.add('is-holding');
    ctx.sfx('tap');
    holdTimer = setTimeout(clearAll, CLEAR_HOLD_MS);
  });
  const onClearLift = (event: PointerEvent): void => {
    if (event.pointerId !== holdBy) return;
    // Let go too soon: a wiggle says "hold it".
    disarm();
    void clearButton.offsetWidth;
    clearButton.classList.add('is-nudged');
  };
  clearButton.addEventListener('pointerup', onClearLift);
  clearButton.addEventListener('pointercancel', onClearLift);
  clearButton.addEventListener('lostpointercapture', onClearLift);
  clearButton.addEventListener('animationend', () => clearButton.classList.remove('is-nudged'));

  doneButton.addEventListener('click', (event) => {
    event.preventDefault();
    if (hostLocked || strokes.length === 0 || sentVersion === version) return;
    end();
    disarm();
    sentVersion = version;
    ctx.emit({ n: 'drawing', drawing: toDrawing() });
    ctx.sfx('confirm');
    ctx.vibrate(14);
    renderState();
  });

  paper.addEventListener('animationend', () => paper.classList.remove('is-full'));

  // ---- Layout ----

  // The well changes size with the screen, and when tools hide on lock.
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => fitPaper()) : null;
  observer?.observe(fit);

  renderTools();
  renderState();
  fitPaper();

  return {
    el,
    update(next) {
      const before = { aspect: aspect(), bg: paperColor() };
      const wasLocked = hostLocked;
      part = next;
      hostLocked = next.locked === true;
      const key = valueKey(next.value);
      let replace: Stroke[] | null = null;
      if (key !== shownValue) {
        shownValue = key;
        const incoming = copyStrokes(next.value?.strokes);
        // The host repeating strokes the pad already has is an echo, not a new picture.
        const finished = current ? strokes.slice(0, -1) : strokes;
        const echo =
          incoming.length > 0 &&
          incoming.length <= finished.length &&
          incoming.every((s, i) => JSON.stringify(s) === JSON.stringify(finished[i]));
        if (!echo) replace = incoming;
      } else if (wasLocked && !hostLocked) {
        // A finished drawing reopened: start again from the value, or blank.
        replace = copyStrokes(next.value?.strokes);
      }
      if (replace || hostLocked) end();
      if (replace) {
        strokes = replace;
        version += 1;
      }
      // The host has had its say: whatever it holds, Done may be pressed again.
      sentVersion = -1;
      renderTools();
      recount();
      if (before.aspect !== aspect()) {
        cssWidth = 0;
        fitPaper();
      } else if (replace || before.bg !== paperColor()) repaint();
      renderState();
    },
    release() {
      end();
      disarm();
    },
    resize: fitPaper,
    destroy() {
      if (batchTimer) clearTimeout(batchTimer);
      if (shakeTimer) clearTimeout(shakeTimer);
      batchTimer = 0;
      current = null;
      disarm();
      observer?.disconnect();
    },
  };
};

/** Registers this part. Called once by the kit's index. */
export function registerDraw(): void {
  registerPart('draw', drawPad);
}
