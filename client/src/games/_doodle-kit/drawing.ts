// Small tools for `Drawing` values (shared/controller.ts): a blank page, how big
// a picture is, a deep copy, and a compact copy for checkpoints. Pure functions,
// no canvas.
//
// Used by: all three games, and by the rest of the kit.
//
// The drawing format, in short: x runs 0..1000 across the pad, y runs
// 0..(1000 / aspect) down it, on one scale; a stroke is an ink colour `c`, a
// width `w` in the same units, and flattened points `p` (x0, y0, x1, y1, ...).
//
// Paper: a drawing's `bg` is the paper the player drew on, part of the art like
// the inks. When nothing says otherwise it is the draw pad's own paper,
// DRAW_PAD_PAPER (shared/controller.ts).
//
//   const page = blankDrawing(1);
//   isBlankDrawing(page);                       // true
//   countPoints(drawing);                       // 412
//   ctx.checkpoint({ chains: chains.map((c) => ({ ...c, entries: c.entries.map(compactEntry) })) });
//   //   where compactEntry turns each drawing entry into compactDrawing(entry.drawing)

import { DRAW_COORD_MAX, DRAW_PAD_PAPER } from '../../../../shared/controller.ts';
import type { Drawing, Stroke } from '../../../../shared/controller.ts';

/** An empty page, on the pad's own paper unless `bg` says otherwise. */
export function blankDrawing(aspect = 1, bg: string = DRAW_PAD_PAPER): Drawing {
  return { v: 1, aspect, bg, strokes: [] };
}

/** True when there is no ink at all. */
export function isBlankDrawing(drawing: Drawing): boolean {
  return drawing.strokes.every((stroke) => stroke.p.length < 2);
}

/** Height of the drawing in its own units: 1000 / aspect. */
export function drawingHeight(drawing: Pick<Drawing, 'aspect'>): number {
  return DRAW_COORD_MAX / (drawing.aspect > 0 ? drawing.aspect : 1);
}

/** How many points the drawing holds, over every stroke. */
export function countPoints(drawing: Drawing): number {
  let n = 0;
  for (const stroke of drawing.strokes) n += Math.floor(stroke.p.length / 2);
  return n;
}

/** The length of the line one stroke draws, in drawing units. A dot has length 0. */
export function strokeLength(stroke: Stroke): number {
  const p = stroke.p;
  let length = 0;
  for (let i = 2; i + 1 < p.length; i += 2) length += Math.hypot(p[i]! - p[i - 2]!, p[i + 1]! - p[i - 1]!);
  return length;
}

/** Total length of ink over every stroke, in drawing units. Replays pace themselves by it. */
export function inkLength(drawing: Drawing): number {
  let length = 0;
  for (const stroke of drawing.strokes) length += strokeLength(stroke);
  return length;
}

/** A deep copy: keep one of these when the original may still change (a live picture). */
export function cloneDrawing(drawing: Drawing): Drawing {
  return { v: 1, aspect: drawing.aspect, bg: drawing.bg, strokes: drawing.strokes.map((s) => ({ c: s.c, w: s.w, p: s.p.slice() })) };
}

/**
 * A copy with fewer points that looks the same: points that lie within
 * `tolerance` drawing units of the line through their neighbours are dropped
 * (Ramer-Douglas-Peucker), and every coordinate is a whole number. Use it on
 * drawings that go into a checkpoint, which has to fit in the browser's storage.
 * A tolerance of 1.5 typically halves a hand-drawn picture.
 */
export function compactDrawing(drawing: Drawing, tolerance = 1.5): Drawing {
  const limit = Math.max(0, tolerance);
  return {
    v: 1,
    aspect: drawing.aspect,
    bg: drawing.bg,
    strokes: drawing.strokes.map((stroke) => ({ c: stroke.c, w: stroke.w, p: simplify(stroke.p, limit) })),
  };
}

/** Ramer-Douglas-Peucker on flattened points, without recursion; the ends always stay. */
function simplify(p: readonly number[], tolerance: number): number[] {
  const n = Math.floor(p.length / 2);
  if (n <= 2) return p.slice(0, n * 2).map(Math.round);
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const spans: [number, number][] = [[0, n - 1]];
  while (spans.length > 0) {
    const [a, b] = spans.pop()!;
    if (b - a < 2) continue;
    const ax = p[a * 2]!;
    const ay = p[a * 2 + 1]!;
    const dx = p[b * 2]! - ax;
    const dy = p[b * 2 + 1]! - ay;
    const len = Math.hypot(dx, dy);
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = p[i * 2]! - ax;
      const py = p[i * 2 + 1]! - ay;
      // Distance to the segment's line, or to its start when the ends coincide.
      const d = len === 0 ? Math.hypot(px, py) : Math.abs(px * dy - py * dx) / len;
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > tolerance) {
      keep[at] = 1;
      spans.push([a, at], [at, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(Math.round(p[i * 2]!), Math.round(p[i * 2 + 1]!));
  return out;
}
