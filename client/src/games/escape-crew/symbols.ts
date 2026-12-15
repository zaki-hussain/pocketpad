// The twelve symbols on the TV canvas, drawn from the same shapes as the kit's
// icons (client/src/design/icons.ts: copied, not imported, since a game only
// touches the SDK), so a symbol looks the same on the TV as on the phone. The
// shapes sit on a 24 x 24 grid: chunky round strokes 2.4 wide, and solid
// shapes filled with a thin 1.6 stroke softening their corners.

import type { Sym } from './puzzle.ts';

interface Shape {
  d: string;
  /** Filled in the ink colour. */
  fill?: boolean;
  /** Holes cut out (the skull's and the ghost's eyes). */
  evenodd?: boolean;
  /** Stroke width on the 24 grid; 2.4 unless given, 1.6 for a filled shape. */
  width?: number;
  /** False: fill only, no outline (the eye's pupil). */
  stroke?: boolean;
}

const circle = (cx: number, cy: number, r: number): string => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const solid = (d: string, width = 1.6): Shape => ({ d, fill: true, width });
const holed = (d: string): Shape => ({ d, fill: true, evenodd: true, width: 1.6 });

export const SYMBOL_SHAPES: Record<Sym, Shape[]> = {
  moon: [solid('M20 14.3A8.5 8.5 0 0 1 9.7 4 8.5 8.5 0 1 0 20 14.3z')],
  sun: [solid(circle(12, 12, 4.4)), { d: 'M12 2.2v2M12 19.8v2M2.2 12h2M19.8 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5' }],
  star: [solid('M12 3.2 14.5 9.1 21 9.6 16 13.8 17.6 20.2 12 16.7 6.4 20.2 8 13.8 3 9.6 9.5 9.1z', 2)],
  heart: [solid('M12 20.4C5.4 15.6 3 12.3 3 8.9a4.5 4.5 0 0 1 9-1.1 4.5 4.5 0 0 1 9 1.1c0 3.4-2.4 6.7-9 11.5z')],
  crown: [solid('M3.2 8.2 7.6 12 12 5l4.4 7 4.4-3.8L19 18.6H5z', 2)],
  skull: [
    holed(
      'M12 2.8c-4.9 0-8.4 3.4-8.4 7.8 0 2.7 1.3 4.9 3.4 6.2v2a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-2c2.1-1.3 3.4-3.5 3.4-6.2 0-4.4-3.5-7.8-8.4-7.8zM6.4 11a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0-4.4 0zM13.2 11a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0-4.4 0zM12 14.2l-1.2 2.2h2.4z',
    ),
  ],
  bolt: [solid('M13.6 2.8 5.2 13.4h5.2l-1.1 7.8 8.5-10.8h-5.2z')],
  fire: [solid('M12.4 2.6c.3 3.6 5.4 5.6 5.4 11a5.8 5.8 0 0 1-11.6 0c0-2.3 1-4 2.3-5.2.2 1.7.9 2.8 2 3.2.3-3-.3-6 1.9-9z')],
  shield: [solid('M12 2.8 4.8 5.6v5.8c0 4.8 3 8.2 7.2 9.8 4.2-1.6 7.2-5 7.2-9.8V5.6z')],
  eye: [{ d: 'M2.2 12c2.5-4.4 5.9-6.8 9.8-6.8s7.3 2.4 9.8 6.8c-2.5 4.4-5.9 6.8-9.8 6.8S4.7 16.4 2.2 12z' }, { d: circle(12, 12, 3.2), fill: true, stroke: false }],
  ghost: [
    holed(
      'M12 2.8c-4.3 0-7.4 3.2-7.4 7.6v10.2l2.5-1.9 2.4 1.9 2.5-1.9 2.5 1.9 2.4-1.9 2.5 1.9V10.4c0-4.4-3.1-7.6-7.4-7.6zM7.6 10.4a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0zM13 10.4a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0z',
    ),
  ],
  bomb: [solid(circle(10.5, 14, 7)), { d: 'm15.6 8.9 2.2-2.2' }, { d: 'M19.8 2.2v2.2M22.4 6.2h-2.2M22 3l-1.4 1.4', width: 1.9 }],
};

/** Path2D is a browser object: in tests (Node) symbols are simply not drawn. */
const paths = new Map<string, Path2D>();
function pathOf(d: string): Path2D | null {
  if (typeof Path2D === 'undefined') return null;
  let p = paths.get(d);
  if (!p) {
    p = new Path2D(d);
    paths.set(d, p);
  }
  return p;
}

/** Draws a symbol centred on (x, y), `size` pixels across, in one ink colour. */
export function drawSymbol(g: CanvasRenderingContext2D, sym: Sym, x: number, y: number, size: number, ink: string, alpha = 1): void {
  const k = size / 24;
  g.save();
  g.globalAlpha *= alpha;
  g.translate(x - size / 2, y - size / 2);
  g.scale(k, k);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.fillStyle = ink;
  g.strokeStyle = ink;
  for (const shape of SYMBOL_SHAPES[sym]) {
    const p = pathOf(shape.d);
    if (!p) continue;
    if (shape.fill) g.fill(p, shape.evenodd ? 'evenodd' : 'nonzero');
    if (shape.stroke !== false) {
      g.lineWidth = shape.width ?? (shape.fill ? 1.6 : 2.4);
      g.stroke(p);
    }
  }
  g.restore();
}
