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
// the inks. The kit uses `''` to mean "paper not known yet" (a live picture
// before the pad has said what paper it uses); the TV then shows the theme's
// paper (`surface`) instead.
//
//   const page = blankDrawing(1);
//   isBlankDrawing(page);                       // true
//   countPoints(drawing);                       // 412
//   ctx.checkpoint({ chains: chains.map((c) => ({ ...c, entries: c.entries.map(compactEntry) })) });
//   //   where compactEntry turns each drawing entry into compactDrawing(entry.drawing)

import { DRAW_COORD_MAX } from '../../../../shared/controller.ts';
import type { Drawing, Stroke } from '../../../../shared/controller.ts';

/** An empty page. `bg` `''` means the paper is not known (see the header). */
export function blankDrawing(aspect = 1, bg = ''): Drawing {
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
  throw new Error('doodle-kit: not built yet');
}

/** Total length of ink over every stroke, in drawing units. Replays pace themselves by it. */
export function inkLength(drawing: Drawing): number {
  throw new Error('doodle-kit: not built yet');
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
  throw new Error('doodle-kit: not built yet');
}
