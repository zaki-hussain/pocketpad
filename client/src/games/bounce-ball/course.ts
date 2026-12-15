// Bounce Ball's course: hand-made pieces in the platform kit's level format,
// lined up at the start of each round by a seeded shuffle: the start piece,
// three easy pieces, three medium ones, then hard ones until the course is
// longer than any round can take a ball. Each piece's upper tier (shelves `u`, the
// upper start ledge `K` and its spawns `T`) is only kept from UPPER_TIER_FROM
// players up, so a crowd has room and a small group a clear path.
//
// Pieces are 17 rows high: the view's full height. The main path runs along
// rows 10 to 12, shelves sit two or three rows above it, and everything below
// row 12 is the drop. Every piece starts its main path at column 1 and ends it
// one or two columns from its right edge, at rows 10 to 12, so any piece can
// follow any other. tests/games/bounce-ball-course.test.ts checks that every
// slab can be reached from the one before it with the leaps in tuning.ts.
//
// Characters (LEGEND):
//   a b c   main slabs: easy, medium, hard (they shake for longer or shorter)
//   u       a shelf of the upper tier: one-way, so leaps pass up through it
//   L K     the start ledges, lower (solid) and upper (one-way)
//   S T     spawns on the lower and the upper ledge
// Moving slabs are things given by position (type 'platform'), never in the grid.

import type { LegendEntry, LevelSource, Props, TileType } from '../_platform-kit/index.ts';
import { TILE, stitchLevels } from '../_platform-kit/index.ts';
import { STAGE_WIDTH, createRandom } from '../../sdk/helpers.ts';
import {
  CRUMBLE_MS,
  REGROW_MS,
  ROUND_CAP_MS,
  SHELF_CRUMBLE_MS,
  START_CRUMBLE_MS,
  UPPER_TIER_FROM,
  fastestPace,
  scrollDistanceAt,
} from './tuning.ts';

export type Tier = 'a' | 'b' | 'c';
/** What a run of tiles is to the game: a main slab, a shelf, or a start ledge. */
export type SlabKind = 'slab' | 'shelf' | 'ledge';

export const ROWS = 17;

/** The game's tile types, over the kit's. Tags say which kind of slab a tile is part of. */
export const TILES: readonly TileType[] = [
  { name: 'slab-a', kind: 'solid', look: 'custom', tag: 'slab', crumble: { ms: CRUMBLE_MS.a, backMs: REGROW_MS } },
  { name: 'slab-b', kind: 'solid', look: 'custom', tag: 'slab', crumble: { ms: CRUMBLE_MS.b, backMs: REGROW_MS } },
  { name: 'slab-c', kind: 'solid', look: 'custom', tag: 'slab', crumble: { ms: CRUMBLE_MS.c, backMs: REGROW_MS } },
  { name: 'shelf', kind: 'oneway', look: 'custom', tag: 'shelf', crumble: { ms: SHELF_CRUMBLE_MS, backMs: REGROW_MS } },
  // The start ledges hold until START_HOLD_MS; then the game swaps in the crumbling kind.
  { name: 'ledge', kind: 'solid', look: 'custom', tag: 'ledge' },
  { name: 'ledge-up', kind: 'oneway', look: 'custom', tag: 'ledge' },
  { name: 'ledge-go', kind: 'solid', look: 'custom', tag: 'ledge', crumble: { ms: START_CRUMBLE_MS } },
  { name: 'ledge-up-go', kind: 'oneway', look: 'custom', tag: 'ledge', crumble: { ms: START_CRUMBLE_MS } },
];

/** The crumbling kind each start ledge tile turns into. */
export const LEDGE_GOES: Readonly<Record<string, string>> = { ledge: 'ledge-go', 'ledge-up': 'ledge-up-go' };

export const LEGEND: Readonly<Record<string, LegendEntry>> = {
  a: 'slab-a',
  b: 'slab-b',
  c: 'slab-c',
  u: 'shelf',
  L: 'ledge',
  K: 'ledge-up',
  S: { thing: 'spawn' },
  T: { thing: 'spawn-up' },
};

/** Characters of the upper tier, dropped below UPPER_TIER_FROM players. */
const UPPER = /[uKT]/g;

/** A moving slab: solid, drawn by the game, and it crumbles like the rest (world.ts). */
const MOVER: Props = { speed: 70, wait: 500, kind: 'solid', look: 'none', tag: 'slab' };

/** Everyone starts here: six spawns on the lower ledge, six more on the upper one. */
export const START: LevelSource = {
  name: 'Start',
  props: { tier: 'a' },
  legend: LEGEND,
  grid: [
    '...................',
    '...................',
    '...................',
    '...................',
    '...................',
    '...................',
    '...................',
    '..T.T.T.T.T.T......',
    '.KKKKKKKKKKKK.uuu..',
    '...................',
    '...................',
    '..S.S.S.S.S.S.aaaa.',
    '.LLLLLLLLLLLL......',
    '...................',
    '...................',
    '...................',
    '...................',
  ],
};

/** The pieces, by tier. Names are for tests and debugging; nobody sees them. */
const RAW: readonly LevelSource[] = [
  {
    name: 'Steps',
    props: { tier: 'a' },
    grid: [
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '.....uuu........',
      '................',
      '...........aaaa.',
      '.aaaa.aaa.......',
      '................',
      '................',
      '................',
      '................',
      '................',
    ],
  },
  {
    name: 'Wide',
    props: { tier: 'a' },
    grid: [
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '............uu...',
      '......uuu........',
      '.................',
      '........aaaa..aa.',
      '.aaaaa...........',
      '.................',
      '.................',
      '.................',
      '.................',
    ],
  },
  {
    name: 'Hop',
    props: { tier: 'a' },
    grid: [
      '...............',
      '...............',
      '...............',
      '...............',
      '...............',
      '...............',
      '...............',
      '.......uuu.....',
      '...............',
      '...............',
      '.....aaa.......',
      '.aaa.....aaaa..',
      '...............',
      '...............',
      '...............',
      '...............',
      '...............',
    ],
  },
  {
    name: 'Dip',
    props: { tier: 'a' },
    grid: [
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '.....uuu........',
      '................',
      '.aaaa...........',
      '............aaa.',
      '.......aaaa.....',
      '................',
      '................',
      '................',
      '................',
    ],
  },
  {
    name: 'Pairs',
    props: { tier: 'a' },
    grid: [
      '..................',
      '..................',
      '..................',
      '..................',
      '..................',
      '..................',
      '..................',
      '........uuu.......',
      '..................',
      '..................',
      '..........aaa.aaa.',
      '.aaa.aaa..........',
      '..................',
      '..................',
      '..................',
      '..................',
      '..................',
    ],
  },
  {
    name: 'Rise',
    props: { tier: 'a' },
    grid: [
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '.........uu.....',
      '...uuu..........',
      '...........aaaa.',
      '......aaa.......',
      '.aaaa...........',
      '................',
      '................',
      '................',
      '................',
    ],
  },
  {
    name: 'Gaps',
    props: { tier: 'b' },
    grid: [
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '....uuu..........',
      '.................',
      '............bbbb.',
      '.bbb...bbb.......',
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
    ],
  },
  {
    name: 'Climb',
    props: { tier: 'b' },
    grid: [
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '........uuu.....',
      '................',
      '................',
      '......bbb.......',
      '...........bbbb.',
      '.bbb............',
      '................',
      '................',
      '................',
      '................',
    ],
  },
  {
    name: 'Narrow',
    props: { tier: 'b' },
    grid: [
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '......uuu.......',
      '................',
      '.........bb.....',
      '.bb..bb......bb.',
      '................',
      '................',
      '................',
      '................',
      '................',
    ],
  },
  {
    name: 'Drop',
    props: { tier: 'b' },
    grid: [
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '....uuu..........',
      '.................',
      '.................',
      '.bbb.............',
      '............bbbb.',
      '.......bbb.......',
      '.................',
      '.................',
      '.................',
      '.................',
    ],
  },
  {
    name: 'Zig',
    props: { tier: 'b' },
    grid: [
      '..................',
      '..................',
      '..................',
      '..................',
      '..................',
      '..................',
      '..................',
      '..................',
      '........uuu.......',
      '..................',
      '......bbb.........',
      '...............bb.',
      '.bbb.......bb.....',
      '..................',
      '..................',
      '..................',
      '..................',
    ],
  },
  {
    name: 'Shelf',
    props: { tier: 'b' },
    grid: [
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '.........uu.....',
      '...uuuu.........',
      '................',
      '...........bbbb.',
      '.bbb...bb.......',
      '................',
      '................',
      '................',
      '................',
      '................',
    ],
  },
  {
    name: 'Far',
    props: { tier: 'c' },
    grid: [
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '....uuu..........',
      '.................',
      '.................',
      '.......cc........',
      '.cc..........ccc.',
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
    ],
  },
  {
    name: 'Lift',
    props: { tier: 'c' },
    grid: [
      '..................',
      '..................',
      '..................',
      '..................',
      '..................',
      '..................',
      '..................',
      '...........uuu....',
      '..................',
      '..................',
      '..................',
      '.ccc...........cc.',
      '..................',
      '..................',
      '..................',
      '..................',
      '..................',
    ],
    things: [
      { id: 'mover1', type: 'platform', at: [8, 11], size: [3, 1], props: { ...MOVER, dy: -2 } },
    ],
  },
  {
    name: 'Teeth',
    props: { tier: 'c' },
    grid: [
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '......uuu.......',
      '................',
      '.cc......cc.....',
      '.............cc.',
      '.....cc.........',
      '................',
      '................',
      '................',
      '................',
    ],
  },
  {
    name: 'Bob',
    props: { tier: 'c' },
    grid: [
      '..................',
      '..................',
      '..................',
      '..................',
      '..................',
      '..................',
      '..................',
      '..................',
      '....uu............',
      '..................',
      '..................',
      '............cc.cc.',
      '.ccc..............',
      '..................',
      '..................',
      '..................',
      '..................',
    ],
    things: [
      { id: 'mover1', type: 'platform', at: [7, 10], size: [2, 1], props: { ...MOVER, dy: 2 } },
    ],
  },
  {
    name: 'Stairs',
    props: { tier: 'c' },
    grid: [
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '.................',
      '..........uuu....',
      '.................',
      '.................',
      '.................',
      '.........cc......',
      '.....cc......ccc.',
      '.cc..............',
      '.................',
      '.................',
      '.................',
      '.................',
    ],
  },
  {
    name: 'Leap',
    props: { tier: 'c' },
    grid: [
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '....uuu...uu....',
      '................',
      '................',
      '.ccc....cc...cc.',
      '................',
      '................',
      '................',
      '................',
      '................',
    ],
  },

];

export const PIECES: readonly LevelSource[] = RAW.map((piece) => ({ ...piece, legend: LEGEND }));

export function tierOf(piece: LevelSource): Tier {
  const tier = piece.props?.tier;
  return tier === 'b' || tier === 'c' ? tier : 'a';
}

/**
 * Columns the course must have: as far as the quickest ball (or the scroll,
 * if that were faster) can get in the longest round, the view's width, and spare.
 */
export const COURSE_COLS =
  Math.ceil((Math.max(scrollDistanceAt(ROUND_CAP_MS), (fastestPace() * ROUND_CAP_MS) / 1000) + STAGE_WIDTH) / TILE) + 8;

/** How many easy and medium pieces follow the start; hard ones fill the rest. */
export const EASY_PIECES = 3;
export const MEDIUM_PIECES = 3;

/** A piece without its upper tier: shelves, the upper ledge and its spawns become empty. */
export function withoutUpper(piece: LevelSource): LevelSource {
  return { ...piece, grid: piece.grid.map((row) => row.replace(UPPER, '.')) };
}

/** The pieces of one round's course, in order, with or without the upper tier. Same seed, same course. */
export function planCourse(seed: number, players: number): LevelSource[] {
  const random = createRandom(seed);
  const shuffled = (tier: Tier): LevelSource[] => random.shuffle(PIECES.filter((p) => tierOf(p) === tier));
  const list: LevelSource[] = [START, ...shuffled('a').slice(0, EASY_PIECES), ...shuffled('b').slice(0, MEDIUM_PIECES)];
  let cols = list.reduce((n, p) => n + p.grid[0]!.length, 0);
  let hard: LevelSource[] = [];
  while (cols < COURSE_COLS) {
    if (hard.length === 0) {
      hard = shuffled('c');
      // Never the same piece twice running when the hard ones come round again.
      if (hard[0] === list.at(-1) && hard.length > 1) hard.push(hard.shift()!);
    }
    const next = hard.shift()!;
    list.push(next);
    cols += next.grid[0]!.length;
  }
  return players >= UPPER_TIER_FROM ? list : list.map(withoutUpper);
}

/** One round's course as one level: open at the bottom (the drop), on the right and above. */
export function courseSource(seed: number, players: number): LevelSource {
  const source = stitchLevels(planCourse(seed, players), 'x', 'Bounce course');
  return { ...source, legend: LEGEND, edges: { left: 'solid', right: 'open', top: 'open', bottom: 'open' } };
}

// ---------------------------------------------------------------------------
// Slabs: runs of one tile type along a row
// ---------------------------------------------------------------------------

export interface Slab {
  /** `r<row>c<col>` of its first cell: stable for a course. */
  id: string;
  kind: SlabKind;
  row: number;
  col: number;
  cols: number;
}

/**
 * Every slab in a grid of cells: touching cells in one row with the same tile
 * and a slab tag. `cellAt(col, row)` gives a cell's tile index and tag.
 * Works on a parsed level (the game) or straight on grid characters (tests).
 */
export function findSlabs(
  cols: number,
  rows: number,
  cellAt: (col: number, row: number) => { tile: number | string; tag: string | undefined },
): Slab[] {
  const slabs: Slab[] = [];
  for (let row = 0; row < rows; row++) {
    let open: Slab | null = null;
    let openTile: number | string | null = null;
    for (let col = 0; col < cols; col++) {
      const { tile, tag } = cellAt(col, row);
      const kind = tag === 'slab' || tag === 'shelf' || tag === 'ledge' ? tag : null;
      if (open && kind === open.kind && tile === openTile) {
        open.cols += 1;
        continue;
      }
      open = null;
      if (kind) {
        open = { id: `r${row}c${col}`, kind, row, col, cols: 1 };
        openTile = tile;
        slabs.push(open);
      }
    }
  }
  return slabs;
}

/** Slabs straight from a piece's characters, with LEGEND: for tests and tools. */
export function slabsOfGrid(grid: readonly string[]): Slab[] {
  const tags: Record<string, SlabKind> = { a: 'slab', b: 'slab', c: 'slab', u: 'shelf', L: 'ledge', K: 'ledge' };
  return findSlabs(grid[0]?.length ?? 0, grid.length, (col, row) => {
    const ch = grid[row]![col]!;
    return { tile: ch, tag: tags[ch] };
  });
}
