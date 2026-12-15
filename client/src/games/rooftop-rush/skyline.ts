// One run's skyline: chunks from chunks.ts, picked with the run's seed and
// lined up roof to roof, between a long starting roof and a long finishing
// one. Also what the rules need to know about it, column by column: where the
// roofs are, which building each column belongs to (a landing on a new one
// scores), and where a fallen runner can be set down again.
//
// The rows here are the level's grid exactly; host.ts hands the parts to the
// kit's stitchLevels and parseLevel. Only types come from the kit, so the
// library card (art.ts) can draw a skyline without loading it.

import { STAGE_WIDTH, createRandom } from '../../sdk/helpers.ts';
import type { LevelSource } from '../_platform-kit/index.ts';
import { CHUNKS, CRADLE, ROOF_LEGEND } from './chunks.ts';
import type { Chunk, Tier } from './chunks.ts';
import { FRONT_X, RUN_MS, cameraDistance, speedStep, stepSpeed, timeToReach } from './rules.ts';

/** Tile size, stage pixels. 18 rows fill the stage's height exactly. */
export const TILE = 60;
export const ROWS = 18;
/** Every roof stays between these rows (y 540 to 840). */
export const ROOF_TOP = 9;
export const ROOF_BOTTOM = 14;
/** Nothing stands higher than this row: the score strip is above it. */
export const FEATURE_TOP = 3;
/**
 * Nothing a runner can stand on is higher than this row: roofs, chimney and
 * tank tops, a cradle at the top of its ride. A leap from here peaks with the
 * avatar's top under the score strip at its tallest (tests/games/rooftop-rush-chunks.test.ts).
 */
export const STAND_TOP = 9;
/** Gaps show the street from this row down. */
export const STREET_ROW = 15;
/** The starting roof: long enough for the pack to stand on and run a while. */
export const START_ROW = 12;
export const START_COLS = 40;
export const FINISH_COLS = 40;
/** The flat roof between two chunks is this long in time at the speed it is reached: longer as the camera speeds up. */
export const JOINT_MS = 400;
/** A fallen runner is set down only where the roof runs on this many tiles with nothing on it. */
export const RESPAWN_AHEAD = 4;

/** The speed steps (rules.ts) each tier is used at, first and last. */
export const TIER_STEPS: Readonly<Record<Tier, readonly [number, number]>> = {
  1: [0, 1],
  2: [1, 3],
  3: [2, 4],
  4: [3, 4],
};

// ---------------------------------------------------------------------------
// Chunks
// ---------------------------------------------------------------------------

/** The first row (from the top) holding a roof in a column of a grid; -1 for a gap. */
export function roofRow(grid: readonly string[], col: number): number {
  for (let r = 0; r < grid.length; r++) if (grid[r]![col] === 'R') return r;
  return -1;
}

export interface ChunkShape {
  cols: number;
  rows: number;
  /** Roof rows of its first and last columns, in its own rows. */
  entry: number;
  exit: number;
  /** Its highest and lowest roofs. */
  highRoof: number;
  lowRoof: number;
  /** Its highest row with anything in it. */
  top: number;
  /** Its highest row a runner can stand on: a roof, a chimney or tank top, a cradle at the top of its ride. */
  standTop: number;
}

/** The highest row a runner can stand on in a column of a grid; Infinity for none. Billboards are out of reach. */
export function standRow(grid: readonly string[], col: number): number {
  for (let r = 0; r < grid.length; r++) {
    const ch = grid[r]![col];
    if (ch === 'R' || ch === 'c' || ch === 't') return r;
    if (ch === 'm') return r + CRADLE.dy;
  }
  return Infinity;
}

export function chunkShape(chunk: Pick<Chunk, 'grid'>): ChunkShape {
  const { grid } = chunk;
  const cols = grid[0]!.length;
  let highRoof = Infinity;
  let lowRoof = -Infinity;
  for (let c = 0; c < cols; c++) {
    const r = roofRow(grid, c);
    if (r < 0) continue;
    highRoof = Math.min(highRoof, r);
    lowRoof = Math.max(lowRoof, r);
  }
  const top = grid.findIndex((row) => /[^.]/.test(row));
  let standTop = Infinity;
  for (let c = 0; c < cols; c++) standTop = Math.min(standTop, standRow(grid, c));
  return { cols, rows: grid.length, entry: roofRow(grid, 0), exit: roofRow(grid, cols - 1), highRoof, lowRoof, top, standTop };
}

/**
 * The chunk can go where the last roof is at `row`: its roofs stay in range,
 * nothing pokes into the score strip, and nothing a runner stands on is so
 * high that a leap from it would.
 */
export function fits(chunk: Pick<Chunk, 'grid'>, row: number): boolean {
  const s = chunkShape(chunk);
  const shift = row - s.entry;
  return s.highRoof + shift >= ROOF_TOP && s.lowRoof + shift <= ROOF_BOTTOM && s.top + shift >= FEATURE_TOP && s.standTop + shift >= STAND_TOP;
}

/**
 * The chunk as ROWS full rows, with its first roof at `row`: air above it,
 * its last row carried on down (walls stay walls, gaps stay open), and the
 * street at the foot of every gap.
 */
export function placeChunk(chunk: Pick<Chunk, 'grid' | 'name'>, row: number): string[] {
  const s = chunkShape(chunk);
  const shift = row - s.entry;
  if (s.top + shift < 0) throw new Error(`rooftop-rush: chunk '${chunk.name}' does not fit at row ${row}`);
  const last = chunk.grid[chunk.grid.length - 1]!;
  const below = [...last].map((ch) => (ch === 'R' || ch === 'W' ? 'W' : '.')).join('');
  const out: string[] = [];
  for (let r = 0; r < ROWS; r++) {
    const i = r - shift;
    const line = i < 0 ? '.'.repeat(s.cols) : i < s.rows ? chunk.grid[i]! : below;
    out.push(r >= STREET_ROW ? line.replace(/\./g, '_') : line);
  }
  return out;
}

/** A plain roof `cols` long: the start, the finish and the joints. */
export function flatRoof(name: string, cols: number): Chunk {
  return { name, tier: 1, grid: ['R'.repeat(cols), 'W'.repeat(cols)], legend: ROOF_LEGEND };
}

// ---------------------------------------------------------------------------
// The skyline
// ---------------------------------------------------------------------------

export interface Part {
  name: string;
  /** 0 for the start, the finish and the joints between chunks. */
  tier: number;
  /** Its first column in the skyline. */
  col: number;
  cols: number;
  /** The speed step it is reached at. */
  step: number;
  /** Placed: ROWS rows, in the kit's level format. */
  source: LevelSource;
}

export interface Skyline {
  seed: number;
  rows: string[];
  cols: number;
  parts: Part[];
  /** Per column: the roof's row, or -1 over a gap. */
  roof: number[];
  /** Per column: which building, counted from 0 at the start, or -1 over a gap. */
  building: number[];
  /** Per column: nothing on the roof or over it (no chimney, tank or billboard). */
  open: boolean[];
}

/** Columns one run needs: as far as the camera goes in a run, plus a screen and a little. */
export function runColumns(): number {
  return Math.ceil((cameraDistance(RUN_MS) + STAGE_WIDTH) / TILE) + 8;
}

/** The speed step at which the leader reaches a column. */
export function stepAtColumn(col: number): number {
  const t = timeToReach(col * TILE - FRONT_X);
  return speedStep(Number.isFinite(t) ? t : RUN_MS);
}

/** Columns of flat roof between two chunks at a speed step. */
export function jointCols(step: number): number {
  return Math.ceil(((JOINT_MS / 1000) * stepSpeed(step)) / TILE);
}

/** The chunks a run may use at a speed step. */
export function chunksForStep(step: number, chunks: readonly Chunk[] = CHUNKS): Chunk[] {
  return chunks.filter((c) => TIER_STEPS[c.tier][0] <= step && step <= TIER_STEPS[c.tier][1]);
}

/**
 * A run's skyline from its seed: the starting roof, chunks to at least `cols`
 * columns, then the finishing roof. The same seed always gives the same skyline.
 */
export function buildSkyline(seed: number, cols = runColumns(), chunks: readonly Chunk[] = CHUNKS): Skyline {
  const random = createRandom(seed);
  const parts: Part[] = [];
  let col = 0;
  let row = START_ROW;
  const add = (chunk: Chunk, tier: number): void => {
    const placed = placeChunk(chunk, row);
    const shape = chunkShape(chunk);
    parts.push({
      name: chunk.name,
      tier,
      col,
      cols: shape.cols,
      step: stepAtColumn(col),
      source: { name: chunk.name, tile: TILE, grid: placed, legend: ROOF_LEGEND },
    });
    col += shape.cols;
    row += shape.exit - shape.entry;
  };
  add(flatRoof('start', START_COLS), 0);
  let last = '';
  while (col < cols) {
    add(flatRoof('joint', jointCols(stepAtColumn(col))), 0);
    const step = stepAtColumn(col);
    let pool = chunksForStep(step, chunks).filter((c) => c.name !== last && fits(c, row));
    // Nothing of this step's tiers fits here (a tiny test list): anything that fits.
    if (pool.length === 0) pool = chunks.filter((c) => fits(c, row));
    const chunk = pool.length > 0 ? random.pick(pool) : flatRoof('flat', 8);
    add(chunk, chunk.tier);
    last = chunk.name;
  }
  add(flatRoof('finish', FINISH_COLS), 0);

  const rows = Array.from({ length: ROWS }, (_, r) => parts.map((p) => p.source.grid[r]!).join(''));
  return { seed, rows, cols: rows[0]!.length, parts, ...analyseRows(rows) };
}

/** Roofs, buildings and open roof, column by column, for any grid of skyline rows (the library card uses a small one). */
export function analyseRows(rows: readonly string[]): Pick<Skyline, 'roof' | 'building' | 'open'> {
  const width = rows[0]!.length;
  const roof: number[] = [];
  const building: number[] = [];
  const open: boolean[] = [];
  let b = -1;
  for (let c = 0; c < width; c++) {
    const r = roofRow(rows, c);
    roof.push(r);
    if (r < 0) building.push(-1);
    else {
      if (c === 0 || roof[c - 1] !== r) b += 1;
      building.push(b);
    }
    let clear = r >= 0;
    for (let y = 0; y < r && clear; y++) if (rows[y]![c] !== '.') clear = false;
    open.push(clear);
  }
  return { roof, building, open };
}

/** The building under a column, or -1. */
export function buildingAt(skyline: Skyline, col: number): number {
  return skyline.building[col] ?? -1;
}

/**
 * Where a fallen runner arriving at world x can be set down: a roof under x
 * that runs on RESPAWN_AHEAD tiles, one behind, with nothing on or over it.
 * Its column and the roof's top in world units, or null to wait a moment.
 */
export function landingSpot(skyline: Skyline, x: number): { col: number; y: number } | null {
  const col = Math.floor(x / TILE);
  const r = skyline.roof[col];
  if (r === undefined || r < 0) return null;
  for (let c = col - 1; c <= col + RESPAWN_AHEAD; c++) {
    if (skyline.roof[c] !== r || skyline.building[c] !== skyline.building[col] || !skyline.open[c]) return null;
  }
  return { col, y: r * TILE };
}
