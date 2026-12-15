// Kickabout's teams: dealing players into two even sides, evening them out
// after swaps and kicks, and where each player lines up for a kick-off.
// Plain data in and out, no platform calls.

import { CENTRE, PITCH } from './world.ts';
import type { Side } from './world.ts';

export type Sides = Record<string, Side>;

/** Deals players into sides in turn, starting with the left: even, or one more on the left. */
export function dealSides(ids: readonly string[]): Sides {
  const sides: Sides = {};
  ids.forEach((id, i) => {
    sides[id] = i % 2 === 0 ? 'left' : 'right';
  });
  return sides;
}

export function sideCounts(sides: Sides): Record<Side, number> {
  const counts = { left: 0, right: 0 };
  for (const side of Object.values(sides)) counts[side] += 1;
  return counts;
}

/**
 * Evens out sides that differ by two or more, moving players from the bigger
 * side to the smaller one until they differ by one at most. `moveFirst` lists
 * who should move first; anyone missing from it moves after them, last in the
 * list first. Changes `sides` in place and returns who moved, in order.
 */
export function evenSides(sides: Sides, moveFirst: readonly string[] = []): string[] {
  const moved: string[] = [];
  const order = [...moveFirst.filter((id) => id in sides), ...Object.keys(sides).filter((id) => !moveFirst.includes(id)).reverse()];
  for (;;) {
    const counts = sideCounts(sides);
    if (Math.abs(counts.left - counts.right) < 2) return moved;
    const big: Side = counts.left > counts.right ? 'left' : 'right';
    const who = order.find((id) => sides[id] === big)!;
    sides[who] = big === 'left' ? 'right' : 'left';
    moved.push(who);
  }
}

/**
 * Where the players of one side line up, in seat order. `u` runs from the
 * side's own goal line (0) to the halfway line (1), `v` from top to bottom.
 * The right side is the left one mirrored, so neither has an edge. Nobody
 * starts inside the centre circle, and whatever the numbers, each side's
 * nearest player starts the same distance from the ball.
 */
const SHAPES: readonly (readonly [number, number][])[] = [
  [],
  [[0.72, 0.5]],
  [
    [0.3, 0.5],
    [0.72, 0.5],
  ],
  [
    [0.3, 0.5],
    [0.76, 0.356],
    [0.76, 0.644],
  ],
  [
    [0.24, 0.5],
    [0.52, 0.22],
    [0.52, 0.78],
    [0.72, 0.5],
  ],
  [
    [0.2, 0.5],
    [0.48, 0.2],
    [0.48, 0.8],
    [0.76, 0.356],
    [0.76, 0.644],
  ],
  [
    [0.18, 0.5],
    [0.44, 0.16],
    [0.44, 0.5],
    [0.44, 0.84],
    [0.76, 0.356],
    [0.76, 0.644],
  ],
];

export function lineUp(side: Side, count: number): { x: number; y: number }[] {
  let shape: [number, number][];
  if (count < SHAPES.length) {
    shape = SHAPES[count]!.map(([u, v]) => [u, v]);
  } else {
    // While sides are being picked one side can hold almost everyone: three
    // columns, filled from the back.
    shape = [];
    const columns = [0.2, 0.48, 0.76];
    const perColumn = Math.ceil(count / columns.length);
    for (let c = 0; c < columns.length; c++) {
      const here = Math.min(perColumn, count - c * perColumn);
      for (let r = 0; r < here; r++) shape.push([columns[c]!, (r + 1) / (here + 1)]);
    }
  }
  const half = PITCH.w / 2;
  return shape.map(([u, v]) => ({
    x: side === 'left' ? PITCH.x + u * half : PITCH.x + PITCH.w - u * half,
    y: PITCH.y + v * PITCH.h,
  }));
}

/** How far a point is from the halfway line. */
export function fromHalfway(x: number): number {
  return Math.abs(x - CENTRE.x);
}
