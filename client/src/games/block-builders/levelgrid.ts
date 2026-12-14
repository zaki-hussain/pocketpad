// Block Builders: a level as a plain grid, with the walking rules in tiles.
// The tests use it to check levels without the kit's physics: where a player
// can get to (walk, step up one tile, fall, walk over a one-wide dip), where a
// block lands, and whether a stock of blocks can get a crew to the door.
//
// It follows the kit's feel for this game: tuning.stepUp is one tile and a
// body is narrower than a tile, so it walks over a one-wide dip whose far side
// is level, but not a two-wide one.

import type { LevelSource } from '../_platform-kit/level.ts';
import { landing } from './blocks.ts';
import type { GridCell, KindId, Landing } from './blocks.ts';

/** Grid characters that are solid ground. */
const SOLID_CHARS = new Set(['#', 'H', 'o', '%']);

export interface PlainGrid {
  cols: number;
  rows: number;
  /** 1 where solid, row by row. */
  solid: Uint8Array;
  /** Cells no block may take: the door and the row above it. */
  reserved: Uint8Array;
  /** The door's cells (where the crew stands to clear). */
  exit: GridCell[];
  spawns: GridCell[];
  /** The first row under water at the start: standing with feet in it is being caught. Past the grid: none. */
  water: number;
}

export function plainGrid(source: LevelSource, water = Number.POSITIVE_INFINITY): PlainGrid {
  const rows = source.grid.length;
  const cols = source.grid[0]?.length ?? 0;
  const solid = new Uint8Array(cols * rows);
  const reserved = new Uint8Array(cols * rows);
  const exit: GridCell[] = [];
  const spawns: GridCell[] = [];
  source.grid.forEach((line, row) => {
    for (let col = 0; col < cols; col += 1) {
      const ch = line[col] ?? '.';
      if (SOLID_CHARS.has(ch)) solid[row * cols + col] = 1;
      if (ch === 'S') spawns.push({ col, row });
      if (ch === 'E') {
        exit.push({ col, row });
        reserved[row * cols + col] = 1;
        if (row > 0) reserved[(row - 1) * cols + col] = 1;
      }
    }
  });
  return { cols, rows, solid, reserved, exit, spawns, water };
}

export function copyGrid(grid: PlainGrid): PlainGrid {
  return { ...grid, solid: grid.solid.slice() };
}

/** Solid for walking. Past the sides and the bottom is solid; above the top is open. */
export function isSolid(grid: PlainGrid, col: number, row: number): boolean {
  if (col < 0 || col >= grid.cols || row >= grid.rows) return true;
  if (row < 0) return false;
  return grid.solid[row * grid.cols + col] === 1;
}

/** A block may take this cell: inside the grid, empty, not the door's. */
export function blockFree(grid: PlainGrid, col: number, row: number): boolean {
  if (col < 0 || col >= grid.cols || row < 0 || row >= grid.rows) return false;
  const i = row * grid.cols + col;
  return grid.solid[i] === 0 && grid.reserved[i] === 0;
}

export function canStand(grid: PlainGrid, col: number, row: number): boolean {
  return row >= 0 && row < grid.rows && !isSolid(grid, col, row) && isSolid(grid, col, row + 1);
}

/** Standing here, the feet are in the water: caught. */
export function wet(grid: PlainGrid, row: number): boolean {
  return row >= grid.water;
}

/** Where someone standing in (col, row) lands after falling down that column. */
export function fallFrom(grid: PlainGrid, col: number, row: number): GridCell {
  let r = row;
  while (!isSolid(grid, col, r + 1)) r += 1;
  return { col, row: r };
}

/** Standing spots one walk away, going `dir`. */
export function walkOne(grid: PlainGrid, col: number, row: number, dir: 1 | -1): GridCell[] {
  const n = col + dir;
  if (n < 0 || n >= grid.cols) return [];
  if (!isSolid(grid, n, row)) {
    if (isSolid(grid, n, row + 1)) return [{ col: n, row }];
    const out = [fallFrom(grid, n, row)];
    // A one-wide dip with level ground beyond is walked over.
    if (canStand(grid, n + dir, row)) out.push({ col: n + dir, row });
    return out;
  }
  // A one-tile step up, with room for the head on both sides.
  if (row - 1 >= 0 && !isSolid(grid, n, row - 1) && !isSolid(grid, col, row - 1)) return [{ col: n, row: row - 1 }];
  return [];
}

const key = (grid: PlainGrid, c: GridCell): number => c.row * grid.cols + c.col;

/** Every standing spot reachable from `starts`, as cell indices. */
export function reachable(grid: PlainGrid, starts: readonly GridCell[]): Set<number> {
  const seen = new Set<number>();
  const queue: GridCell[] = [];
  for (const s of starts) {
    const f = fallFrom(grid, s.col, s.row);
    if (wet(grid, f.row)) continue;
    if (!seen.has(key(grid, f))) {
      seen.add(key(grid, f));
      queue.push(f);
    }
  }
  while (queue.length > 0) {
    const c = queue.shift()!;
    for (const dir of [1, -1] as const) {
      for (const n of walkOne(grid, c.col, c.row, dir)) {
        if (wet(grid, n.row)) continue;
        const k = key(grid, n);
        if (!seen.has(k)) {
          seen.add(k);
          queue.push(n);
        }
      }
    }
  }
  return seen;
}

export function atDoor(grid: PlainGrid, spots: Set<number>): boolean {
  return grid.exit.some((c) => spots.has(key(grid, c)));
}

/** Where a block lands on this grid, placed from (col, feetRow). */
export function landOn(grid: PlainGrid, kind: KindId, facing: 1 | -1, col: number, feetRow: number): Landing | null {
  return landing(kind, facing, col, feetRow, (c, r) => blockFree(grid, c, r));
}

/** Makes a landing's cells solid. */
export function fill(grid: PlainGrid, cells: readonly GridCell[]): void {
  for (const c of cells) grid.solid[c.row * grid.cols + c.col] = 1;
}

export type Stock = Partial<Record<KindId, number>>;

/** One placement in a solo search: the block, where it was placed from, and where it landed. */
export interface SoloMove {
  kind: KindId;
  col: number;
  row: number;
  facing: 1 | -1;
  cells: GridCell[];
}

/**
 * Can one player get from the first spawn to the door with this stock?
 * Breadth-first over the blocks placed so far and where the player stands: a
 * player who walks into a hole stays there. It leaves out lifts (one player
 * cannot lift themselves), so it answers "could a single player do it alone".
 * Returns the placements of a shortest solution, false when there is none, and
 * null when it gave up after `limit` states.
 */
export function soloSolve(source: LevelSource, stock: Stock, water = Number.POSITIVE_INFINITY, limit = 400_000): SoloMove[] | false | null {
  const base = plainGrid(source, water);
  const kinds = (Object.keys(stock) as KindId[]).filter((k) => (stock[k] ?? 0) > 0);
  interface State {
    grid: PlainGrid;
    left: Stock;
    at: number;
    moves: SoloMove[];
  }
  const start = fallFrom(base, base.spawns[0]!.col, base.spawns[0]!.row);
  const seen = new Set<string>();
  const stateKey = (s: State): string => `${s.at}|${kinds.map((k) => s.left[k] ?? 0).join(',')}|${s.grid.solid.join('')}`;
  const queue: State[] = [{ grid: base, left: { ...stock }, at: key(base, start), moves: [] }];
  seen.add(stateKey(queue[0]!));
  let head = 0;
  while (head < queue.length) {
    if (head > limit) return null;
    const s = queue[head]!;
    head += 1;
    const cols = s.grid.cols;
    const spots = reachable(s.grid, [{ col: s.at % cols, row: Math.floor(s.at / cols) }]);
    if (atDoor(s.grid, spots)) return s.moves;
    for (const k of kinds) {
      if ((s.left[k] ?? 0) <= 0) continue;
      for (const spot of spots) {
        const col = spot % cols;
        const row = Math.floor(spot / cols);
        for (const facing of [1, -1] as const) {
          const land = landOn(s.grid, k, facing, col, row);
          if (!land) continue;
          const grid = copyGrid(s.grid);
          fill(grid, land.cells);
          const move: SoloMove = { kind: k, col, row, facing, cells: land.cells };
          const next: State = { grid, left: { ...s.left, [k]: (s.left[k] ?? 0) - 1 }, at: spot, moves: [...s.moves, move] };
          const nk = stateKey(next);
          if (seen.has(nk)) continue;
          seen.add(nk);
          queue.push(next);
        }
      }
    }
  }
  return false;
}

/** soloSolve as a yes or no; null when it gave up. */
export function soloSolvable(source: LevelSource, stock: Stock, water = Number.POSITIVE_INFINITY, limit = 400_000): boolean | null {
  const r = soloSolve(source, stock, water, limit);
  return r === null ? null : r !== false;
}
