// Crack Up's floor: its size for the player count, where it sits on the stage,
// a fresh mirrored floor each round, the spawn spots, and the order the quakes
// crack tiles in. No platform calls here.
//
// Tile units throughout: tile (c, r) covers [c, c + 1) × [r, r + 1), and a
// player standing in its middle is at (c + 0.5, r + 0.5).

import type { Random } from '../../sdk/helpers.ts';

/** Gone: a hole, the drop. */
export const HOLE = 0;
/** Never stepped on. */
export const WHOLE = 1;
/** Stepped on once: the next step breaks it. */
export const CRACKED = 2;

export interface FloorSize {
  cols: number;
  rows: number;
}

/** The floor grows with the player count: about 20 to 35 tiles each. */
export const SIZES: readonly (FloorSize & { upTo: number })[] = [
  { upTo: 3, cols: 11, rows: 7 },
  { upTo: 6, cols: 15, rows: 9 },
  { upTo: 9, cols: 18, rows: 10 },
  { upTo: 12, cols: 21, rows: 11 },
];

export function sizeFor(players: number): FloorSize {
  const size = SIZES.find((s) => players <= s.upTo) ?? SIZES[SIZES.length - 1]!;
  return { cols: size.cols, rows: size.rows };
}

/** Where the floor may go: inside the TV's safe area, under the score strip. */
export const AREA = { x: 96, y: 176, w: 1728, h: 842 };
/** Tiles grow to fill the stage at small counts (120 px on the smallest floor), up to this. */
export const MAX_TILE = 128;

export interface Geometry extends FloorSize {
  /** Stage position of the floor's top-left corner. */
  x: number;
  y: number;
  /** One tile, in stage pixels. */
  tile: number;
}

export function geometry(size: FloorSize): Geometry {
  // Eleven or more players fill two rows of score chips, so the biggest floor starts lower.
  const top = size.rows >= 11 ? AREA.y + 48 : AREA.y;
  const height = AREA.y + AREA.h - top;
  const tile = Math.floor(Math.min(AREA.w / size.cols, height / size.rows, MAX_TILE));
  return {
    cols: size.cols,
    rows: size.rows,
    tile,
    x: Math.round(AREA.x + (AREA.w - size.cols * tile) / 2),
    y: Math.round(top + (height - size.rows * tile) / 2),
  };
}

/** From round 2, a share of the floor starts cracked, and a smaller share as holes. */
export const PRE_CRACKED = 0.06;
export const PRE_HOLES = 0.04;

export interface Spot {
  c: number;
  r: number;
}

export interface Floor extends FloorSize {
  cells: Uint8Array;
  /** One per player, evenly round the floor. */
  spawns: Spot[];
  /** Every tile with its mirror images, in the order the quakes crack them. */
  groups: number[][];
}

/** A tile and its mirror images across both middles, each once. */
export function mirrorGroup(size: FloorSize, c: number, r: number): number[] {
  const { cols, rows } = size;
  const out = new Set<number>();
  for (const [x, y] of [
    [c, r],
    [cols - 1 - c, r],
    [c, rows - 1 - r],
    [cols - 1 - c, rows - 1 - r],
  ] as const) {
    out.add(y * cols + x);
  }
  return [...out];
}

/**
 * `n` spots evenly round an oval in the floor, starting on the left: two
 * players face each other across the middle. Every spot is a tile's middle.
 */
export function spawnSpots(size: FloorSize, n: number): Spot[] {
  const cx = (size.cols - 1) / 2;
  const cy = (size.rows - 1) / 2;
  const ax = cx * 0.74;
  const ay = cy * 0.74;
  const spots: Spot[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.PI + (i * Math.PI * 2) / n;
    spots.push({ c: Math.round(cx + Math.cos(a) * ax), r: Math.round(cy + Math.sin(a) * ay) });
  }
  return spots;
}

const near = (a: Spot, b: Spot, d: number): boolean => Math.abs(a.c - b.c) <= d && Math.abs(a.r - b.r) <= d;

/**
 * A round's floor. Round 1 is whole. Later rounds start with a few holes and
 * cracked tiles, mirrored both ways and kept clear of the spawns; holes stand
 * alone, so the floor is never cut in two.
 */
export function makeFloor(size: FloorSize, players: number, round: number, random: Random): Floor {
  const { cols, rows } = size;
  const cells = new Uint8Array(cols * rows).fill(WHOLE);
  const spawns = spawnSpots(size, players);
  const spotOf = (i: number): Spot => ({ c: i % cols, r: Math.floor(i / cols) });
  const clearOfSpawns = (group: number[]): boolean => group.every((i) => spawns.every((s) => !near(spotOf(i), s, 1)));

  if (round >= 2) {
    const total = cols * rows;
    const qc = Math.ceil(cols / 2);
    const qr = Math.ceil(rows / 2);
    const place = (target: number, kind: number): void => {
      let placed = 0;
      for (let tries = 0; tries < 400 && placed < target; tries++) {
        const group = mirrorGroup(size, random.int(0, qc - 1), random.int(0, qr - 1));
        if (!clearOfSpawns(group) || group.some((i) => cells[i] !== WHOLE)) continue;
        if (kind === HOLE) {
          // A hole stands alone: nothing else gone round it, its mirror images included.
          const alone = group.every((i) => {
            const a = spotOf(i);
            for (let r = a.r - 1; r <= a.r + 1; r++) {
              for (let c = a.c - 1; c <= a.c + 1; c++) {
                if (c < 0 || r < 0 || c >= cols || r >= rows || (c === a.c && r === a.r)) continue;
                const j = r * cols + c;
                if (cells[j] === HOLE || group.includes(j)) return false;
              }
            }
            return true;
          });
          if (!alone) continue;
        }
        for (const i of group) cells[i] = kind;
        placed += group.length;
      }
    };
    place(Math.round(total * PRE_HOLES), HOLE);
    place(Math.round(total * PRE_CRACKED), CRACKED);
  }

  const seen = new Set<number>();
  const groups: number[][] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (seen.has(r * cols + c)) continue;
      const group = mirrorGroup(size, c, r);
      for (const i of group) seen.add(i);
      groups.push(group);
    }
  }
  return { cols, rows, cells, spawns, groups: random.shuffle(groups) };
}
