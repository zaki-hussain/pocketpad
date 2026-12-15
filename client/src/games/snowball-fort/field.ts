// Snowball Fort's field: two halves on a 1920×1080 stage, a frozen creek
// between them, and the four fort layouts. Plain data, no platform calls.
//
// Each half is a grid of COLS × ROWS cells of one snow block each. Columns are
// counted from a side's own back edge (0) to the creek (COLS - 1), so one
// layout describes both forts and the right one is the left one mirrored.

import type { Rect, Vec2 } from '../../sdk/helpers.ts';

/** Left is side 1 (theme token `team-1`), right is side 2 (`team-2`). */
export type Side = 1 | 2;

export const BLOCK = 60;
export const COLS = 13;
export const ROWS = 13;
/** The creek down the middle: nobody crosses it. */
export const CREEK = 30;
export const MID = 960;
export const HALF_W = COLS * BLOCK;
/** The whole field, below the score strip, the pennants and the round clock (which reaches y 198), its bottom row inside the TV-safe area. */
export const FIELD: Rect = { x: MID - HALF_W - CREEK / 2, y: 234, w: HALF_W * 2 + CREEK, h: ROWS * BLOCK };

/** A side's own half, where its players walk. */
export function halfOf(side: Side): Rect {
  return side === 1 ? { x: FIELD.x, y: FIELD.y, w: HALF_W, h: FIELD.h } : { x: MID + CREEK / 2, y: FIELD.y, w: HALF_W, h: FIELD.h };
}

/** The other side. */
export function rival(side: Side): Side {
  return side === 1 ? 2 : 1;
}

/** Where cell (col, row) of a side's fort is on the stage. Col 0 is that side's back edge. */
export function cellRect(side: Side, col: number, row: number): Rect {
  const y = FIELD.y + row * BLOCK;
  const x = side === 1 ? FIELD.x + col * BLOCK : FIELD.x + FIELD.w - (col + 1) * BLOCK;
  return { x, y, w: BLOCK, h: BLOCK };
}

export interface Fort {
  name: string;
  /** Snow blocks as [col, row], for the left fort; the right one is mirrored. */
  cells: readonly (readonly [number, number])[];
}

/** The forts. Every one is the same top to bottom, so no spot in a side is better placed than its mirror. */
export const FORTS: readonly Fort[] = [
  {
    // A front wall by the creek with two gaps, and two lone blocks at the back.
    name: 'Long wall',
    cells: [
      [9, 1],
      [9, 2],
      [9, 3],
      [9, 6],
      [9, 9],
      [9, 10],
      [9, 11],
      [4, 3],
      [4, 9],
    ],
  },
  {
    // Four pillars of two blocks, two near the middle and two further forward.
    name: 'Pillars',
    cells: [
      [7, 2],
      [7, 3],
      [7, 9],
      [7, 10],
      [10, 4],
      [10, 5],
      [10, 7],
      [10, 8],
      [3, 4],
      [3, 8],
    ],
  },
  {
    // Three short walls, staggered: two forward at the edges, one back in the middle.
    name: 'Zigzag',
    cells: [
      [10, 1],
      [10, 2],
      [10, 3],
      [7, 5],
      [7, 6],
      [7, 7],
      [10, 9],
      [10, 10],
      [10, 11],
      [3, 2],
      [3, 10],
    ],
  },
  {
    // Two L-shaped walls at the top and bottom, the middle open.
    name: 'Corners',
    cells: [
      [8, 1],
      [9, 1],
      [10, 1],
      [10, 2],
      [10, 3],
      [8, 11],
      [9, 11],
      [10, 11],
      [10, 10],
      [10, 9],
      [4, 4],
      [4, 8],
    ],
  },
];

/** Where a side's players start: spread down its back edge, in the given order. */
export function spawnSpots(side: Side, count: number): Vec2[] {
  const x = side === 1 ? FIELD.x + BLOCK * 1.5 : FIELD.x + FIELD.w - BLOCK * 1.5;
  return Array.from({ length: count }, (_, i) => ({ x, y: FIELD.y + (FIELD.h * (i + 0.5)) / count }));
}
