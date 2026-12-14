// Tank Tussle's arenas: a grid of tiles, generated fresh each round from a seed.
//
// Pieces of wall and a few crates go into the top-left quarter and are mirrored
// into the other three, so every corner is the same. A piece stays only if the
// arena is still fully connected afterwards: every open tile can be reached by a
// tank from every spawn, with crates counted as solid, so nobody is ever boxed in.

import type { Random, Vec2 } from '../../sdk/helpers.ts';

export const TILE = 58;
export const COLS = 28;
export const ROWS = 14;
/** The arena on the stage: centred across, below the score strip, inside the TV-safe area. */
export const ARENA = { x: (1920 - COLS * TILE) / 2, y: 196, w: COLS * TILE, h: ROWS * TILE };

export const OPEN = 0;
export const WALL = 1;
/** Breakable: one shot clears it. */
export const CRATE = 2;
/** Closed off by the shrinking arena. Solid. */
export const VOID = 3;

export interface Layout {
  /** Row by row, `COLS * ROWS` cells. */
  cells: Uint8Array;
  /** Where tanks start, in the order seats are filled: opposite corners first. */
  spawns: Vec2[];
}

/**
 * A spawn is a 2×2 block of tiles, given by its top-left tile; the tank sits
 * where the four meet. Opposite corners first, then the other corners, then the
 * middles of the sides, so two players start as far apart as they can.
 */
const SPAWN_BLOCKS: readonly [number, number][] = [
  [1, 1],
  [COLS - 3, ROWS - 3],
  [COLS - 3, 1],
  [1, ROWS - 3],
  [1, ROWS / 2 - 1],
  [COLS - 3, ROWS / 2 - 1],
  [COLS / 2 - 1, 1],
  [COLS / 2 - 1, ROWS - 3],
];

export const MAX_SPAWNS = SPAWN_BLOCKS.length;

/** Shapes of wall, as tile offsets. */
const SHAPES: readonly (readonly [number, number][])[] = [
  [[0, 0]],
  [[0, 0], [1, 0]],
  [[0, 0], [0, 1]],
  [[0, 0], [1, 0], [2, 0]],
  [[0, 0], [0, 1], [0, 2]],
  [[0, 0], [1, 0], [2, 0], [3, 0]],
  [[0, 0], [1, 0], [0, 1], [1, 1]],
  [[0, 0], [1, 0], [0, 1]],
  [[0, 0], [1, 0], [1, 1]],
  [[0, 0], [0, 1], [1, 1]],
  [[1, 0], [0, 1], [1, 1]],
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

function mirrorsOf(c: number, r: number): [number, number][] {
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

/** Tiles kept clear around each spawn: the 2×2 block and one tile round it. */
const RESERVED = (() => {
  const keep = new Uint8Array(COLS * ROWS);
  for (const [bc, br] of SPAWN_BLOCKS) {
    for (let r = br - 1; r <= br + 2; r++) for (let c = bc - 1; c <= bc + 2; c++) if (inside(c, r)) keep[index(c, r)] = 1;
  }
  return keep;
})();

/**
 * The open tiles a tank can reach from the first spawn. A tank needs a 2×2 block
 * of open tiles to sit in, and moves between blocks that overlap; a tile is
 * reachable when some block it belongs to is. Returns one flag per tile.
 */
export function reachable(cells: Uint8Array): Uint8Array {
  const WC = COLS - 1;
  const WR = ROWS - 1;
  const open = (c: number, r: number): boolean =>
    cells[index(c, r)] === OPEN && cells[index(c + 1, r)] === OPEN && cells[index(c, r + 1)] === OPEN && cells[index(c + 1, r + 1)] === OPEN;
  const seen = new Uint8Array(WC * WR);
  const out = new Uint8Array(COLS * ROWS);
  const [sc, sr] = SPAWN_BLOCKS[0]!;
  if (!open(sc, sr)) return out;
  const queue: number[] = [sr * WC + sc];
  seen[sr * WC + sc] = 1;
  while (queue.length > 0) {
    const w = queue.pop()!;
    const c = w % WC;
    const r = (w - c) / WC;
    out[index(c, r)] = out[index(c + 1, r)] = out[index(c, r + 1)] = out[index(c + 1, r + 1)] = 1;
    for (const [nc, nr] of [
      [c + 1, r],
      [c - 1, r],
      [c, r + 1],
      [c, r - 1],
    ] as const) {
      if (nc < 0 || nr < 0 || nc >= WC || nr >= WR) continue;
      const n = nr * WC + nc;
      if (seen[n] || !open(nc, nr)) continue;
      seen[n] = 1;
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

/** A fresh arena. The same random sequence gives the same arena. */
export function makeLayout(random: Random): Layout {
  const qc = COLS / 2;
  const qr = ROWS / 2;
  const cells = new Uint8Array(COLS * ROWS);
  const pieces = random.int(5, 7);
  let placed = 0;
  for (let tries = 0; tries < 80 && placed < pieces; tries++) {
    const shape = random.pick(SHAPES);
    const w = Math.max(...shape.map(([dx]) => dx)) + 1;
    const h = Math.max(...shape.map(([, dy]) => dy)) + 1;
    const c = random.int(0, qc - w);
    const r = random.int(0, qr - h);
    if (place(cells, shape.map(([dx, dy]) => [c + dx, r + dy] as [number, number]), WALL)) placed += 1;
  }
  const crates = random.int(3, 5);
  placed = 0;
  for (let tries = 0; tries < 60 && placed < crates; tries++) {
    if (place(cells, [[random.int(0, qc - 1), random.int(0, qr - 1)]], CRATE)) placed += 1;
  }
  const spawns = SPAWN_BLOCKS.map(([c, r]) => ({ x: ARENA.x + (c + 1) * TILE, y: ARENA.y + (r + 1) * TILE }));
  return { cells, spawns };
}
