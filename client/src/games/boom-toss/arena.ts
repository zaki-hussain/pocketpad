// Boom Toss's arenas: a grid of tiles, generated fresh each round from a seed.
//
// Pieces of wall and clumps of crates go into the top-left quarter and are
// mirrored into the other three, so every corner is the same. A piece stays only
// if the arena is still fully connected afterwards (crates counted as solid), so
// nobody starts boxed in. Movement is free: the grid only says where walls are.

import type { Random, Vec2 } from '../../sdk/helpers.ts';

export const TILE = 56;
/** Odd both ways, so the arena has a middle row and column. */
export const COLS = 27;
export const ROWS = 13;
/**
 * The arena on the stage: centred across, inside the TV-safe area, and low
 * enough that the score strip's second row (over eight players) never covers a
 * name tag on the top row.
 */
export const ARENA = { x: (1920 - COLS * TILE) / 2, y: 252, w: COLS * TILE, h: ROWS * TILE };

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
 * Spawn tiles, all one tile in from the edge, every six tiles along the top and
 * bottom and in the middle of the sides. The order fills opposite corners first,
 * then the other corners, the middles, and the rest, so a small game starts
 * spread out. The set as a whole is mirrored both ways.
 */
export const SPAWN_TILES: readonly [number, number][] = [
  [1, 1],
  [COLS - 2, ROWS - 2],
  [COLS - 2, 1],
  [1, ROWS - 2],
  [(COLS - 1) / 2, 1],
  [(COLS - 1) / 2, ROWS - 2],
  [1, (ROWS - 1) / 2],
  [COLS - 2, (ROWS - 1) / 2],
  [7, 1],
  [COLS - 8, ROWS - 2],
  [COLS - 8, 1],
  [7, ROWS - 2],
];

export const MAX_SPAWNS = SPAWN_TILES.length;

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
const RESERVED = (() => {
  const keep = new Uint8Array(COLS * ROWS);
  for (const [sc, sr] of SPAWN_TILES) {
    for (let r = sr - 1; r <= sr + 1; r++) for (let c = sc - 1; c <= sc + 1; c++) if (inside(c, r)) keep[index(c, r)] = 1;
  }
  return keep;
})();

/** The open tiles reachable from the first spawn, stepping between open neighbours. One flag per tile. */
export function reachable(cells: Uint8Array): Uint8Array {
  const out = new Uint8Array(COLS * ROWS);
  const [sc, sr] = SPAWN_TILES[0]!;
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

/** Puts a piece and its mirror images in, unless that would cut the arena up. */
function place(cells: Uint8Array, tiles: readonly [number, number][], kind: number): boolean {
  const all = tiles.flatMap(([c, r]) => mirrorsOf(c, r));
  if (all.some(([c, r]) => !inside(c, r) || cells[index(c, r)] !== OPEN || RESERVED[index(c, r)])) return false;
  for (const [c, r] of all) cells[index(c, r)] = kind;
  if (isConnected(cells)) return true;
  for (const [c, r] of all) cells[index(c, r)] = OPEN;
  return false;
}

/** The spawn points on the stage, in seat-filling order. */
export function spawnPoints(): Vec2[] {
  return SPAWN_TILES.map(([c, r]) => centreOf(c, r));
}

/** A fresh arena. The same random sequence gives the same arena. */
export function makeLayout(random: Random): Layout {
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
      if (place(cells, shape.map(([dx, dy]) => [c + dx, r + dy] as [number, number]), kind)) placed += 1;
    }
  };
  piece(SHAPES, WALL, random.int(4, 6), 80);
  piece(CLUMPS, CRATE, random.int(6, 8), 120);
  return { cells, spawns: spawnPoints() };
}
