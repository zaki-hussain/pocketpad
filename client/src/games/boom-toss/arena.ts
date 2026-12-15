// Boom Toss's arenas: a grid of tiles, generated fresh each round from a seed.
//
// Pieces of wall and clumps of crates go into the top-left quarter and are
// mirrored into the other three, so every corner is the same. A piece stays only
// if the arena is still fully connected afterwards (crates counted as solid), so
// nobody starts boxed in. Movement is free: the grid only says where walls are.

import type { Random, Vec2 } from '../../sdk/helpers.ts';

export const TILE = 51;
/** Odd both ways, so the arena has a middle row and column. */
export const COLS = 27;
export const ROWS = 13;
/**
 * The arena on the stage: centred across, inside the TV-safe area, and low
 * enough that a name tag on the top row stays 40 px clear of the score strip
 * at its tallest (two rows of full-size cells, from 7 or 8 players, reach
 * y 226), with the hearts under the bottom row still inside the safe area.
 */
export const ARENA = { x: Math.round((1920 - COLS * TILE) / 2), y: 318, w: COLS * TILE, h: ROWS * TILE };

export const OPEN = 0;
export const WALL = 1;
/** Breakable: a blast clears it, and it may leave a power-up. */
export const CRATE = 2;
/** Closed off by the shrinking arena. Solid. */
export const VOID = 3;

export interface Layout {
  /** Row by row, `COLS * ROWS` cells. */
  cells: Uint8Array;
  /** Where bombers start, in the order seats are filled. */
  spawns: Vec2[];
}

/**
 * Where bombers start, one set for each number of players (2 to 12). Each set
 * is chosen so that everyone's nearest rival is about as far off as everyone
 * else's, as far as the arena allows, and is the same seen from the left or the
 * right. Nobody starts in the middle. Nearest rival, in tiles:
 *
 *   2: 26.9   3: 15.6   4: 10   5: 11.7   6: 10   7: 8   8: 8
 *   9: 6     10: 6     11: 5.8 to 6     12: 5.8 to 6
 */
export const SPAWN_SETS: Readonly<Record<number, readonly (readonly [number, number])[]>> = {
  2: [[1, 1], [25, 11]],
  // A wide triangle: two top corners and the middle of the bottom.
  3: [[1, 1], [25, 1], [13, 11]],
  4: [[1, 1], [25, 11], [25, 1], [1, 11]],
  5: [[1, 1], [25, 1], [13, 1], [7, 11], [19, 11]],
  6: [[1, 1], [25, 11], [25, 1], [1, 11], [13, 1], [13, 11]],
  // Four along the top, three in the gaps along the bottom.
  7: [[1, 1], [9, 1], [17, 1], [25, 1], [5, 11], [13, 11], [21, 11]],
  8: [[1, 1], [9, 1], [17, 1], [25, 1], [1, 11], [9, 11], [17, 11], [25, 11]],
  9: [[1, 1], [7, 1], [13, 1], [19, 1], [25, 1], [4, 11], [10, 11], [16, 11], [22, 11]],
  10: [[1, 1], [7, 1], [13, 1], [19, 1], [25, 1], [1, 11], [7, 11], [13, 11], [19, 11], [25, 11]],
  // Five along the top and bottom, and one each side, a few tiles in so the corners keep their room.
  11: [[1, 1], [7, 1], [13, 1], [19, 1], [25, 1], [1, 11], [7, 11], [19, 11], [25, 11], [4, 6], [22, 6]],
  12: [[1, 1], [7, 1], [13, 1], [19, 1], [25, 1], [1, 11], [7, 11], [13, 11], [19, 11], [25, 11], [4, 6], [22, 6]],
};

export const MAX_SPAWNS = 12;

/** The spawn tiles for a round of `count` players (held to 2 to 12). */
export function spawnTiles(count: number): readonly (readonly [number, number])[] {
  return SPAWN_SETS[Math.max(2, Math.min(MAX_SPAWNS, Math.round(count)))]!;
}

/** Shapes of wall, as tile offsets. */
const SHAPES: readonly (readonly [number, number][])[] = [
  [[0, 0]],
  [[0, 0], [1, 0]],
  [[0, 0], [0, 1]],
  [[0, 0], [1, 0], [2, 0]],
  [[0, 0], [0, 1], [0, 2]],
  [[0, 0], [1, 0], [0, 1], [1, 1]],
  [[0, 0], [1, 0], [0, 1]],
  [[0, 0], [1, 0], [1, 1]],
  [[0, 0], [0, 1], [1, 1]],
];

/** Clumps of crates. */
const CLUMPS: readonly (readonly [number, number][])[] = [
  [[0, 0]],
  [[0, 0], [1, 0]],
  [[0, 0], [0, 1]],
  [[0, 0], [1, 0], [0, 1]],
];

export const index = (c: number, r: number): number => r * COLS + c;
export const inside = (c: number, r: number): boolean => c >= 0 && c < COLS && r >= 0 && r < ROWS;

/** The tile under a stage point, which may be outside the arena. */
export function tileOf(x: number, y: number): { c: number; r: number } {
  return { c: Math.floor((x - ARENA.x) / TILE), r: Math.floor((y - ARENA.y) / TILE) };
}

/** The centre of a tile on the stage. */
export function centreOf(c: number, r: number): Vec2 {
  return { x: ARENA.x + (c + 0.5) * TILE, y: ARENA.y + (r + 0.5) * TILE };
}

/** How many tiles in from the arena's edge: the outer ring is 0. The arena shrinks ring by ring. */
export function ringOf(c: number, r: number): number {
  return Math.min(c, r, COLS - 1 - c, ROWS - 1 - r);
}

/** What a tile is. Outside the arena counts as wall. */
export function cellAt(cells: Uint8Array, c: number, r: number): number {
  return inside(c, r) ? cells[index(c, r)]! : WALL;
}

/** A tile and its mirror images across both middle lines, without repeats. */
export function mirrorsOf(c: number, r: number): [number, number][] {
  const out: [number, number][] = [];
  for (const [mc, mr] of [
    [c, r],
    [COLS - 1 - c, r],
    [c, ROWS - 1 - r],
    [COLS - 1 - c, ROWS - 1 - r],
  ] as const) {
    if (!out.some(([oc, or]) => oc === mc && or === mr)) out.push([mc, mr]);
  }
  return out;
}

/** Tiles kept clear: each spawn tile and the eight round it. */
function reserved(spawns: readonly (readonly [number, number])[]): Uint8Array {
  const keep = new Uint8Array(COLS * ROWS);
  for (const [sc, sr] of spawns) {
    for (let r = sr - 1; r <= sr + 1; r++) for (let c = sc - 1; c <= sc + 1; c++) if (inside(c, r)) keep[index(c, r)] = 1;
  }
  return keep;
}

/** The open tiles reachable from the top-left corner spawn, stepping between open neighbours. One flag per tile. */
export function reachable(cells: Uint8Array): Uint8Array {
  const out = new Uint8Array(COLS * ROWS);
  const [sc, sr] = [1, 1];
  if (cells[index(sc, sr)] !== OPEN) return out;
  const queue: number[] = [index(sc, sr)];
  out[index(sc, sr)] = 1;
  while (queue.length > 0) {
    const i = queue.pop()!;
    const c = i % COLS;
    const r = (i - c) / COLS;
    for (const [nc, nr] of [
      [c + 1, r],
      [c - 1, r],
      [c, r + 1],
      [c, r - 1],
    ] as const) {
      if (!inside(nc, nr)) continue;
      const n = index(nc, nr);
      if (out[n] || cells[n] !== OPEN) continue;
      out[n] = 1;
      queue.push(n);
    }
  }
  return out;
}

/** True when every open tile can be reached, so every spawn reaches every other. */
export function isConnected(cells: Uint8Array): boolean {
  const reach = reachable(cells);
  for (let i = 0; i < cells.length; i++) if (cells[i] === OPEN && !reach[i]) return false;
  return true;
}

/** Puts a piece and its mirror images in, unless that would cut the arena up or cover a spawn. */
function place(cells: Uint8Array, keep: Uint8Array, tiles: readonly [number, number][], kind: number): boolean {
  const all = tiles.flatMap(([c, r]) => mirrorsOf(c, r));
  if (all.some(([c, r]) => !inside(c, r) || cells[index(c, r)] !== OPEN || keep[index(c, r)])) return false;
  for (const [c, r] of all) cells[index(c, r)] = kind;
  if (isConnected(cells)) return true;
  for (const [c, r] of all) cells[index(c, r)] = OPEN;
  return false;
}

/** The spawn points on the stage for `count` players. */
export function spawnPoints(count: number): Vec2[] {
  return spawnTiles(count).map(([c, r]) => centreOf(c, r));
}

/** A fresh arena for `count` players. The same random sequence and count give the same arena. */
export function makeLayout(random: Random, count = MAX_SPAWNS): Layout {
  const spawns = spawnTiles(count);
  const keep = reserved(spawns);
  // The top-left quarter, middle row and column included.
  const qc = (COLS - 1) / 2;
  const qr = (ROWS - 1) / 2;
  const cells = new Uint8Array(COLS * ROWS);
  const piece = (shapes: readonly (readonly [number, number][])[], kind: number, want: number, tries: number): void => {
    let placed = 0;
    for (let t = 0; t < tries && placed < want; t++) {
      const shape = random.pick(shapes);
      const w = Math.max(...shape.map(([dx]) => dx)) + 1;
      const h = Math.max(...shape.map(([, dy]) => dy)) + 1;
      const c = random.int(0, qc + 1 - w);
      const r = random.int(0, qr + 1 - h);
      if (place(cells, keep, shape.map(([dx, dy]) => [c + dx, r + dy] as [number, number]), kind)) placed += 1;
    }
  };
  piece(SHAPES, WALL, random.int(4, 6), 80);
  piece(CLUMPS, CRATE, random.int(6, 8), 120);
  return { cells, spawns: spawns.map(([c, r]) => centreOf(c, r)) };
}
