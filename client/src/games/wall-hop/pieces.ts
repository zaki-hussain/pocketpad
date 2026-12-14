// Wall Hop's shaft, as hand-built pieces in the platform kit's level format.
// Each piece is the whole width of the shaft (a wall, seven open columns, a
// wall) and 20 rows tall: 10 m, one marker apart. A round stacks the floor and
// about forty pieces picked with its seed (shaft.ts), easy ones first.
//
//   #  rock wall (kit 'ground')         w  slick wall: no grip
//   >  spikes on the left wall          <  spikes on the right wall
//   =  a ledge to rest on (one-way)     *  a gem
//   u  a slider, travelling up the wall from here and back
//   d  a slider, travelling down the wall from here and back
//   S  a start spot (the floor only)
//
// Every piece starts and ends on plain rows, so any two join. Every piece but
// the floor can be mirrored (shaft.ts swaps the walls and the spikes' facing).
// The tests climb every piece both ways round without a hit.

import type { LegendEntry, LevelSource, TileType } from '../_platform-kit/index.ts';

/** Tile size, world units (stage pixels at zoom 1). Smaller than the kit's default so four copies fit the TV. */
export const TILE_PX = 48;
/** A wall, seven open columns, a wall. */
export const SHAFT_COLS = 9;
export const PIECE_ROWS = 20;
/** Two tiles to the metre: a piece is 10 m. */
export const TILES_PER_M = 2;

/** Slider tuning: a spiked block one tile square. */
export const SLIDER_TILES = 6;
export const SLIDER_SPEED = 130;
export const SLIDER_WAIT_MS = 250;

/** The tile type Wall Hop adds to the kit's. Its tag is read from a body's touches. */
export const WALL_HOP_TILES: readonly TileType[] = [{ name: 'slick', kind: 'solid', look: 'brick', tag: 'slick' }];

const slider = (dy: number): LegendEntry => ({
  thing: 'platform',
  props: { dy, speed: SLIDER_SPEED, wait: SLIDER_WAIT_MS, hazard: true, kind: 'none', look: 'none', tag: 'slider' },
});

/** Laid over the kit's legend (which already has # . = < > S). */
export const LEGEND: Readonly<Record<string, LegendEntry>> = {
  w: 'slick',
  '*': { thing: 'gem' },
  u: slider(-SLIDER_TILES),
  d: slider(SLIDER_TILES),
};

export type Tier = 1 | 2 | 3;

export interface Piece {
  id: string;
  tier: Tier;
  /** Top row first. */
  grid: readonly string[];
}

const P = '#.......#';

/** `rows` rows, plain except where `marks` says: row number to row text. */
function piece(id: string, tier: Tier, marks: Record<number, string>): Piece {
  const grid: string[] = [];
  for (let r = 0; r < PIECE_ROWS; r++) grid.push(marks[r] ?? P);
  return { id, tier, grid };
}

/** The same row text on rows `from` to `to`, both included. */
function span(from: number, to: number, row: string): Record<number, string> {
  const out: Record<number, string> = {};
  for (let r = from; r <= to; r++) out[r] = row;
  return out;
}

const L_SPIKES = '#>......#';
const R_SPIKES = '#......<#';
const L_SLICK = 'w.......#';
const R_SLICK = '#.......w';
const GEM_MID = '#...*...#';

/** Solid rows under the start spots; the lava starts at their bottom, the grid's last row. */
export const FLOOR_ROWS = 3;

/** The start: plain walls over a thick floor, with three start spots (left wall, middle, right wall). */
export const FLOOR: Piece = piece('floor', 1, {
  [PIECE_ROWS - FLOOR_ROWS - 1]: '#S..S..S#',
  ...span(PIECE_ROWS - FLOOR_ROWS, PIECE_ROWS - 1, '#########'),
});

export const PIECES: readonly Piece[] = [
  // --- Easy ---
  piece('warm-up', 1, { 10: GEM_MID }),
  piece('teeth', 1, { ...span(4, 5, L_SPIKES), ...span(13, 14, R_SPIKES) }),
  piece('wet-patch', 1, { ...span(6, 11, L_SLICK), 15: GEM_MID }),
  piece('ledges', 1, { 3: GEM_MID, 7: '#=......#', 15: '#......=#' }),
  piece('gem-zigzag', 1, { 4: '#....*..#', 9: '#..*....#', 14: '#....*..#' }),
  // --- Middle ---
  piece('zipper', 2, { ...span(1, 3, L_SPIKES), ...span(8, 10, R_SPIKES), ...span(15, 17, L_SPIKES) }),
  piece('wet-walls', 2, { ...span(3, 6, L_SLICK), ...span(7, 11, 'w.......w'), ...span(12, 15, R_SLICK) }),
  piece('slider', 2, { ...span(4, 5, R_SPIKES), 7: GEM_MID, 16: '#u......#' }),
  piece('long-teeth', 2, { ...span(3, 6, L_SPIKES), ...span(11, 14, R_SPIKES) }),
  piece('gem-teeth', 2, { ...span(4, 5, L_SPIKES), 8: GEM_MID, ...span(10, 11, R_SPIKES), 13: GEM_MID, ...span(16, 17, L_SPIKES) }),
  // --- Hard ---
  piece('gauntlet', 3, {
    ...span(2, 4, L_SPIKES),
    ...span(5, 7, R_SPIKES),
    ...span(9, 11, L_SPIKES),
    ...span(12, 14, R_SPIKES),
    ...span(16, 17, L_SPIKES),
  }),
  piece('twin-sliders', 3, { 3: '#......d#', 9: GEM_MID, 16: '#u......#' }),
  piece('slick-spikes', 3, { ...span(2, 8, L_SLICK), ...span(9, 10, L_SPIKES), ...span(11, 15, R_SLICK), ...span(16, 17, R_SPIKES) }),
  piece('chimney', 3, {
    ...span(1, 3, L_SPIKES),
    ...span(4, 6, R_SPIKES),
    5: '#...*..<#',
    ...span(7, 9, L_SPIKES),
    ...span(10, 12, R_SPIKES),
    11: '#...*..<#',
    ...span(13, 15, L_SPIKES),
    ...span(16, 18, R_SPIKES),
  }),
];

/** A piece's rows with the walls swapped: each row reversed, spikes turned round. */
export function mirrorGrid(grid: readonly string[]): string[] {
  const swap: Record<string, string> = { '<': '>', '>': '<' };
  return grid.map((row) =>
    [...row]
      .reverse()
      .map((c) => swap[c] ?? c)
      .join(''),
  );
}

/** A piece as kit level data, mirrored or not. */
export function pieceSource(p: Piece, mirrored = false): LevelSource {
  return {
    name: mirrored ? `${p.id} (mirrored)` : p.id,
    tile: TILE_PX,
    grid: mirrored ? mirrorGrid(p.grid) : [...p.grid],
    legend: LEGEND,
    edges: { left: 'solid', right: 'solid', top: 'open', bottom: 'open' },
  };
}
