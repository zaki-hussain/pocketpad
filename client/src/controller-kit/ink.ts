// One stroke painter for every screen that shows a drawing: the draw pad as it
// is drawn and painted again, read-only drawings on a phone (a drawing to copy,
// a private card), and the TV (the doodle kit's replays and albums). It imports
// nothing with styles, so host code can use it as it is.
//
// A stroke (`Stroke` in shared/controller.ts) is a list of points in drawing
// units. One point is a dot. Otherwise the line runs through quadratic curves
// whose control points are the stroke's points and whose ends are the midpoints
// between them, so a quick, sparse stroke (a fast circle) still comes out round.
// A sharp turn is the exception: the pad thins a straight run down to its two
// ends, and midpoint curves would melt a square into a blob, so a turn sharper
// than SHARP_TURN is rounded off only CORNER_REACH either side of its point,
// blending in from SMOOTH_TURN. And no curve strays more than MAX_BULGE from the
// corner it rounds, so a gentle bend between two long straight runs (a house's
// roof, thinned to its corners) stays a bend, as it was drawn, not a dome.
//
//   paintInk(g, drawing, canvas.width / 1000);              // fill a canvas
//   g.translate(box.x, box.y);
//   paintInk(g, drawing.strokes, box.width / 1000);         // into a box
//
// Paper is the caller's: paintInk paints ink only, with round ends and joins,
// never thinner than one pixel.

import type { Drawing, Stroke } from '../../../shared/controller.ts';

/** How far (drawing units) a curve may reach either side of a sharp corner. */
export const CORNER_REACH = 16;
/** Turns gentler than this (degrees) are smoothed all the way to the midpoints. */
export const SMOOTH_TURN = 50;
/** Turns sharper than this (degrees) keep their corner, rounded off by CORNER_REACH. */
export const SHARP_TURN = 80;

/** The furthest (drawing units) a curve may pass from the corner point it rounds. */
export const MAX_BULGE = 10;

const SMOOTH = (SMOOTH_TURN * Math.PI) / 180;
const SHARP = (SHARP_TURN * Math.PI) / 180;

/**
 * The curve around the corner (cx, cy), from the segment coming from (ax, ay)
 * to the segment going on to (bx, by): where it starts and where it ends, on
 * those two segments. The corner point is its control point.
 */
export function curveCorner(ax: number, ay: number, cx: number, cy: number, bx: number, by: number): [number, number, number, number] {
  const ix = cx - ax;
  const iy = cy - ay;
  const ox = bx - cx;
  const oy = by - cy;
  const into = Math.hypot(ix, iy);
  const out = Math.hypot(ox, oy);
  let r = Math.min(into, out) / 2;
  if (into > 0 && out > 0) {
    const turn = Math.acos(Math.max(-1, Math.min(1, (ix * ox + iy * oy) / (into * out))));
    if (turn > SMOOTH) {
      const t = Math.min(1, (turn - SMOOTH) / (SHARP - SMOOTH));
      r -= t * (r - Math.min(r, CORNER_REACH));
    }
    // The curve passes the corner at a quarter of r times the change of direction.
    const bend = 2 * Math.sin(turn / 2);
    if (bend > 0) r = Math.min(r, (4 * MAX_BULGE) / bend);
  }
  const k1 = into > 0 ? r / into : 0;
  const k2 = out > 0 ? r / out : 0;
  return [cx - ix * k1, cy - iy * k1, cx + ox * k2, cy + oy * k2];
}

/**
 * Paints one stroke on a context whose transform is in drawing units, at least
 * `minWidth` wide. Sets the ink and width; the caller sets round caps and joins.
 */
export function paintStroke(g: CanvasRenderingContext2D, stroke: Stroke, minWidth = 0): void {
  const p = stroke.p;
  const n = Math.floor(p.length / 2);
  if (n === 0) return;
  const w = Math.max(stroke.w, minWidth);
  g.strokeStyle = stroke.c;
  g.fillStyle = stroke.c;
  g.lineWidth = w;
  g.beginPath();
  if (n === 1) {
    g.arc(p[0]!, p[1]!, w / 2, 0, Math.PI * 2);
    g.fill();
    return;
  }
  g.moveTo(p[0]!, p[1]!);
  for (let i = 1; i < n - 1; i++) {
    const cx = p[i * 2]!;
    const cy = p[i * 2 + 1]!;
    const [sx, sy, ex, ey] = curveCorner(p[i * 2 - 2]!, p[i * 2 - 1]!, cx, cy, p[i * 2 + 2]!, p[i * 2 + 3]!);
    g.lineTo(sx, sy);
    g.quadraticCurveTo(cx, cy, ex, ey);
  }
  g.lineTo(p[n * 2 - 2]!, p[n * 2 - 1]!);
  g.stroke();
}

/**
 * Paints a drawing's ink (or a list of strokes) at `scale` pixels per drawing
 * unit, from the context's current origin. Leaves the context as it found it.
 */
export function paintInk(g: CanvasRenderingContext2D, ink: Drawing | readonly Stroke[], scale = 1): void {
  const strokes = 'strokes' in ink ? ink.strokes : ink;
  if (strokes.length === 0 || !(scale > 0)) return;
  g.save();
  g.scale(scale, scale);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const stroke of strokes) paintStroke(g, stroke, 1 / scale);
  g.restore();
}
