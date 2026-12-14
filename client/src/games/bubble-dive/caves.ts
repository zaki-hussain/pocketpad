// Bubble Dive's caves, as data. A cave is seven screen-wide sections side by
// side: the opening, five sections from that cave's set in an order drawn from
// the game's seed, and the cave mouth.
//
// A section is written as its 14 rows of water, 32 columns each. Rock above
// and below is added when it becomes a kit level (sectionSource), and its
// currents become the kit's zone things. One character per cell:
//
//   .  water          #  rock          *  urchin (stings)
//   o  pearl          2  crowd pearl, there with 5+ divers     3  with 9+
//   C  clam, on the floor (a big pearl while open)
//   J  jelly bobbing 3 tiles down and back     K  bobbing 3 tiles up and back
//   f  stream forward  b  stream back  u  vent (lifts)  d  down-draft (presses down)
//   F B U D  the same current with a pearl in it
//
// Every section is open in water rows 4 to 9 at both its edges, so any two
// sections join. tests/games/bubble-dive-caves.test.ts checks that, and the rest.

import { createRandom } from '../../sdk/helpers.ts';
import { stitchLevels } from '../_platform-kit/level.ts';
import type { LegendEntry, LevelSource, ThingSource } from '../_platform-kit/level.ts';
import { makeTileset } from '../_platform-kit/tiles.ts';
import type { TileType, Tileset } from '../_platform-kit/tiles.ts';
import {
  CROWD_MANY,
  CROWD_SOME,
  DRAFT_GRAVITY,
  ROCK_BOTTOM_ROWS,
  ROCK_TOP_ROWS,
  SECTION_COLS,
  STREAM_PULL,
  TILE_SIZE,
  VENT_GRAVITY,
  WATER_ROWS,
  paceStart,
  streamFlow,
} from './rules.ts';

export interface Section {
  name: string;
  /** WATER_ROWS rows of SECTION_COLS characters, top first. */
  rows: readonly string[];
}

/** Water rows that are open at both edges of every section. */
export const JOIN_ROWS: readonly [number, number] = [4, 9];

/** Jellies: how far they bob, how fast, and their rest at each end. */
export const JELLY_TILES = 3;
export const JELLY_SPEED = 90;
export const JELLY_WAIT_MS = 400;

// ---------------------------------------------------------------------------
// The sections
// ---------------------------------------------------------------------------

// Where every dive starts: open water on the left for the divers, pearls ahead.
export const OPENING: Section = {
  name: 'Opening',
  rows: [
    '................................',
    '................................',
    '............o.......o.......o...',
    '................2...............',
    '..............o.......o.......o.',
    '................................',
    '............o.....3.....o.......',
    '................................',
    '..............o.......o.......o.',
    '................2...............',
    '............o.......o.......o...',
    '................................',
    '.......................##.......',
    '..........###.......######...###',
  ],
};

// The end of every cave: calm water and a last few pearls.
export const MOUTH: Section = {
  name: 'Mouth',
  rows: [
    '##..............................',
    '###.............................',
    '###......o.........o............',
    '##.....o...o.....o...o..........',
    '................................',
    '.........2.........2............',
    '................................',
    '.......o...o.....o...o..........',
    '.........o.........o............',
    '................................',
    '...............3................',
    '................................',
    '#.......................##......',
    '###.....##........####.####.....',
  ],
};

// --- Cave 1: gentle. Open water, a fork, a fast lane. -----------------------

const ARCHES: Section = {
  name: 'Arches',
  rows: [
    '#######.........#######.........',
    '.#####...........#####..........',
    '..###......o......###......o....',
    '...#......o.o......#......o.o...',
    '................................',
    '........o.....o.........o.....o.',
    '...2...........2...............2',
    '................................',
    '......o.....3........o..........',
    '................................',
    '....o...o....#....o...o....#....',
    '............###...........###...',
    '...........#####.........#####..',
    '..........#######.......#######.',
  ],
};

// A rock in the middle: pearls over the top, a fast stream underneath.
const FORK: Section = {
  name: 'Fork',
  rows: [
    '................................',
    '...........o...o...o...o........',
    '.........o...............o......',
    '........2.................2.....',
    '................................',
    '.........###############........',
    '........#################.......',
    '........#################.......',
    '.........###############........',
    '................................',
    '........ffffffffffffffffff......',
    '........ffFfffFfffFfffFfff......',
    '........ffffffffffffffffff......',
    '..........3.............3.......',
  ],
};

// A forward stream right across; pearls in a back stream above it, at a price.
const FAST_LANE: Section = {
  name: 'Fast lane',
  rows: [
    '................................',
    '..bbbbbbbbbbbbbbbbbbbbbbbbbbbb..',
    '..bbBbbbBbbbBbbbBbbbBbbbBbbbbb..',
    '................................',
    '....o.......o.......o.......o...',
    '................................',
    'ffffffffffffffffffffffffffffffff',
    'ffFfffFfffFfffFfffFfffFfffFfffff',
    'ffffffffffffffffffffffffffffffff',
    '................................',
    '........2.......3.......2.......',
    '................................',
    '......##.........##.........##..',
    '....######.....######.....######',
  ],
};

// One long wave of pearls: smooth rising and sinking takes them all.
const RIBBON: Section = {
  name: 'Ribbon',
  rows: [
    '................................',
    '...............3................',
    '......o.................o.......',
    '....o...o.............o...o.....',
    '................................',
    '..o.......o.........o.......o...',
    '................................',
    'o...........o.....o...........o.',
    '................................',
    '..............o.o...............',
    '................................',
    '................................',
    '......2.................2.......',
    '###.....####......####.....#####',
  ],
};

// The floor climbs in steps and drops away: rise in time, then sink after it.
const STEPS: Section = {
  name: 'Steps',
  rows: [
    '................................',
    '................................',
    '..........2...........2.........',
    '................................',
    '...............3................',
    '................................',
    '............o..o..o.............',
    '..........o.########.o..........',
    '........o.##########..o.........',
    '......o.############....o.......',
    '....o.##############......o.....',
    '..o.################........o...',
    '..##################..........o.',
    '####################............',
  ],
};

// --- Cave 2: vents, clam beds, urchins. -------------------------------------

// Vents lift divers to pearls at the top; more pearls wait low between them.
const VENT_FIELD: Section = {
  name: 'Vent field',
  rows: [
    '................................',
    '...o..o.......o..o.......o..o...',
    '....uu.........uu.........uu....',
    '....uu.........uu.........uu....',
    '....uu.........uu.........uu....',
    '....uu.........uu.........uu....',
    '....uu....2....uu....2....uu....',
    '....uu.........uu.........uu....',
    '....uu.........uu.........uu....',
    '....uu..o...o..uu..o...o..uu....',
    '....uu...3.....uu.....3...uu....',
    '....uu..o...o..uu..o...o..uu....',
    '##..uu..#####..uu..#####..uu..##',
    '################################',
  ],
};

// Three clams on the floor; the middle one sits under a down-draft between urchins.
const CLAM_BED: Section = {
  name: 'Clam bed',
  rows: [
    '................................',
    '.....o.......o.......o.......o..',
    '................................',
    '.............ddddd..............',
    '...2.........ddddd.........2....',
    '.............ddDdd..............',
    '.......o.....ddddd.....o........',
    '.............ddDdd..............',
    '.............ddddd..............',
    '.......o.....ddddd.....o........',
    '.............ddddd..............',
    '..........*..ddddd..*...........',
    '.....C........3C...........C....',
    '################################',
  ],
};

// Urchins all over, and a pearl beside each.
const URCHIN_GARDEN: Section = {
  name: 'Urchin garden',
  rows: [
    '................................',
    '......*.........o.........*.....',
    '................................',
    '...o......*..........*.....o....',
    '..........o..........o..........',
    '.....*..........*..........*....',
    '.....o..........o..........o....',
    '..........*..........*..........',
    '...o......o..........o.....o....',
    '......*.........*.........*.....',
    '......o.........o.........o.....',
    '..2.......3..........3.......2..',
    '................................',
    '###########....######....#######',
  ],
};

// Pillars from the roof and the floor; vents lift divers out of the pits between, clear of the pillar tops.
const CHIMNEYS: Section = {
  name: 'Chimneys',
  rows: [
    '.........####.........####......',
    '.........####.........####......',
    '.........####.........####......',
    '.....o...####....o....####...o..',
    '..........##...........##.......',
    '................3...............',
    '..o.....o.uu....o.....Uu.....o..',
    '.......2..uu..........uu.2......',
    '....##....uu....##....uu........',
    '...####...uu...####...uu........',
    '...####...uu...####...uu...####.',
    '...####..oUUo..####..oUUo..####.',
    '...####...uu...####...uu...####.',
    '################################',
  ],
};

// A back stream through the middle, a forward stream along the floor.
const BACK_EDDY: Section = {
  name: 'Back eddy',
  rows: [
    '................................',
    '...o.....o.....o.....o.....o....',
    '................................',
    '......*...........*.............',
    '.........2.............2........',
    '....bbbbbbbbbbbbbbbbbbbbbbbb....',
    '....bbBbbbbbBbbbbbBbbbbbBbbb....',
    '....bbbbbbbbbbbbbbbbbbbbbbbb....',
    '..............3.................',
    '..........*...........*.........',
    'ffffffffffffffffffffffffffffffff',
    'fffFfffffffFfffffffFfffffffFffff',
    'ffffffffffffffffffffffffffffffff',
    '################################',
  ],
};

// --- Cave 3: tight bends, down-drafts, jellies. ------------------------------

// Up through a channel along the roof, down past a jelly, along the floor.
const S_BEND: Section = {
  name: 'S-bend',
  rows: [
    '.....................#######....',
    '.....................#######....',
    '....o..o..o..o.......#######....',
    '.....................#######....',
    '.........2.......J...#######....',
    '..o..................#######....',
    '......########.......#######.o..',
    '......########..................',
    '......########...............o..',
    '......########..................',
    '......########.......o..o..o....',
    '......########...3..............',
    '......########...........2......',
    '......########..................',
  ],
};

// Jellies bob above and below; the middle stays clear.
const JELLY_DRIFT: Section = {
  name: 'Jelly drift',
  rows: [
    '................................',
    '....J...................J.......',
    '.........o.........o.........o..',
    '................................',
    '....o.........K.........o.......',
    '................................',
    '..2....o....2....o....2....o....',
    '.........J......................',
    '................................',
    '................................',
    '.........o.........K.........3..',
    '................................',
    '....o.....3....o.........o......',
    '#####.......######.......#######',
  ],
};

// Down-drafts pour from gaps in the roof over urchins; their pearls take a hard hold.
const DOWN_POUR: Section = {
  name: 'Down pour',
  rows: [
    '#####ddd#######ddd#######ddd####',
    '.....ddd.......ddd.......ddd....',
    '.....dDd.......dDd.......dDd....',
    '..o..ddd...o...ddd...o...ddd..o.',
    '.....dDd.......dDd.......dDd....',
    '.....ddd...2...ddd...2...ddd....',
    '.....ddd.......ddd.......ddd....',
    '.....ddd.......ddd.......ddd....',
    '.....ddd.......ddd.......ddd....',
    '................................',
    '..o.......o.........o.......o...',
    '................................',
    '.....***...3...***...3...***....',
    '################################',
  ],
};

// Walls with one gap each, edged with urchins.
const NEEDLE: Section = {
  name: 'Needle',
  rows: [
    '......##........##........##....',
    '......**........##........##....',
    '......o.........##........##....',
    '...2............##........**....',
    '.......o........##.....o........',
    '..........o.....##..........o...',
    '......**........##.....o..o.....',
    '......##.....o..**..........3...',
    '......##..........o.......**....',
    '......##.......o.o.o......##....',
    '......##...2............2.##....',
    '......##........o.........##....',
    '......##........**........##....',
    '......##........##........##....',
  ],
};

// A down-draft pushes divers into a pit with a clam; a vent lifts them out.
const DEEP_CLAM: Section = {
  name: 'Deep clam',
  rows: [
    '................................',
    '...o.......o.........o.......o..',
    '.............ddd................',
    '......2......ddd......2.........',
    '.............dDd................',
    '...o.......J.ddd.........o......',
    '.............dDd................',
    '.............ddd..uu............',
    '........o....ddd..uuK...o.......',
    '.............ddd..uu..3.........',
    '############......uu############',
    '############......uu############',
    '############......uu############',
    '############.o.C.oUU############',
  ],
};

/** Each cave's own five sections: gentle, then vents and clams, then tight. */
export const CAVE_SECTIONS: readonly (readonly Section[])[] = [
  [ARCHES, FORK, FAST_LANE, RIBBON, STEPS],
  [VENT_FIELD, CLAM_BED, URCHIN_GARDEN, CHIMNEYS, BACK_EDDY],
  [S_BEND, JELLY_DRIFT, DOWN_POUR, NEEDLE, DEEP_CLAM],
];

/** Every section, for tests. */
export const ALL_SECTIONS: readonly Section[] = [OPENING, ...CAVE_SECTIONS.flat(), MOUTH];

// ---------------------------------------------------------------------------
// Into the kit's level format
// ---------------------------------------------------------------------------

/** The game's one tile type on top of the kit's: urchins, drawn by the game. */
export const CAVE_TILES: readonly TileType[] = [{ name: 'urchin', kind: 'hazard', look: 'custom' }];

export function caveTileset(): Tileset {
  return makeTileset(CAVE_TILES);
}

export type CurrentKind = 'forward' | 'back' | 'vent' | 'draft';

const CURRENT_OF: Readonly<Record<string, CurrentKind>> = {
  f: 'forward',
  F: 'forward',
  b: 'back',
  B: 'back',
  u: 'vent',
  U: 'vent',
  d: 'draft',
  D: 'draft',
};

/** A stream's water flows at a speed the game sets each step, from the pace; this is where it starts. */
export function currentProps(kind: CurrentKind): Record<string, string | number> {
  switch (kind) {
    case 'forward':
      return { look: 'current', tag: kind, flowX: streamFlow(paceStart(1), 1), pull: STREAM_PULL };
    case 'back':
      return { look: 'current', tag: kind, flowX: streamFlow(paceStart(1), -1), pull: STREAM_PULL };
    case 'vent':
      // flowY with no pull only says which way it is drawn; gravity does the lifting.
      return { look: 'current', tag: kind, flowY: -300, pull: 0, gravity: VENT_GRAVITY };
    case 'draft':
      return { look: 'current', tag: kind, flowY: 300, pull: 0, gravity: DRAFT_GRAVITY };
  }
}

const jelly = (dy: number): LegendEntry => ({
  thing: 'platform',
  props: { dx: 0, dy, speed: JELLY_SPEED, wait: JELLY_WAIT_MS, kind: 'none', hazard: true, look: 'none', tag: 'jelly' },
});

/** What each character of the kit grid is. */
export const CAVE_LEGEND: Readonly<Record<string, LegendEntry>> = {
  '.': 'empty',
  '#': 'ground',
  '*': 'urchin',
  o: { thing: 'pearl' },
  '2': { thing: 'pearl', props: { crowd: CROWD_SOME } },
  '3': { thing: 'pearl', props: { crowd: CROWD_MANY } },
  C: { thing: 'clam' },
  J: jelly(JELLY_TILES),
  K: jelly(-JELLY_TILES),
};

/** Thing types a cave may hold. */
export const CAVE_THING_TYPES: readonly string[] = ['pearl', 'clam', 'platform', 'zone'];

/** Rectangles of one current kind, merged greedily: runs along a row, stacked while they match. */
export function currentRects(rows: readonly string[]): { kind: CurrentKind; col: number; row: number; cols: number; rows: number }[] {
  const done: { kind: CurrentKind; col: number; row: number; cols: number; rows: number }[] = [];
  let open: typeof done = [];
  rows.forEach((line, r) => {
    const runs: { kind: CurrentKind; col: number; cols: number }[] = [];
    for (let c = 0; c < line.length; ) {
      const kind = CURRENT_OF[line[c]!];
      if (!kind) {
        c += 1;
        continue;
      }
      let end = c + 1;
      while (end < line.length && CURRENT_OF[line[end]!] === kind) end += 1;
      runs.push({ kind, col: c, cols: end - c });
      c = end;
    }
    const next: typeof done = [];
    for (const run of runs) {
      const above = open.find((o) => o.kind === run.kind && o.col === run.col && o.cols === run.cols && o.row + o.rows === r);
      if (above) {
        above.rows += 1;
        next.push(above);
      } else next.push({ kind: run.kind, col: run.col, row: r, cols: run.cols, rows: 1 });
    }
    for (const o of open) if (!next.includes(o)) done.push(o);
    open = next;
  });
  done.push(...open);
  return done.sort((a, b) => a.row - b.row || a.col - b.col);
}

/** One section as a kit level: rock above and below, currents as zone things, pearls left in the grid. */
export function sectionSource(section: Section): LevelSource {
  const rock = '#'.repeat(SECTION_COLS);
  const water = section.rows.map((line) =>
    [...line].map((ch) => (CURRENT_OF[ch] ? (ch === ch.toUpperCase() ? 'o' : '.') : ch)).join(''),
  );
  const things: ThingSource[] = currentRects(section.rows).map((z, i) => ({
    id: `${z.kind}${i + 1}`,
    type: 'zone',
    at: [z.col, z.row + ROCK_TOP_ROWS] as const,
    size: [z.cols, z.rows] as const,
    props: currentProps(z.kind),
  }));
  return {
    name: section.name,
    tile: TILE_SIZE,
    grid: [...Array<string>(ROCK_TOP_ROWS).fill(rock), ...water, ...Array<string>(ROCK_BOTTOM_ROWS).fill(rock)],
    legend: CAVE_LEGEND,
    things,
    edges: { left: 'solid', right: 'solid', top: 'solid', bottom: 'solid' },
  };
}

/** The five sections of a cave, in the order this game's seed gives them. */
export function caveOrder(cave: number, seed: number): Section[] {
  const set = CAVE_SECTIONS[Math.min(CAVE_SECTIONS.length, Math.max(1, cave)) - 1]!;
  return createRandom((seed >>> 0) ^ Math.imul(cave, 0x9e3779b1)).shuffle(set.slice());
}

/** Every section of a cave, opening to mouth. */
export function caveSections(cave: number, seed: number): Section[] {
  return [OPENING, ...caveOrder(cave, seed), MOUTH];
}

/** A whole cave as one kit level. */
export function caveSource(cave: number, seed: number): LevelSource {
  return stitchLevels(caveSections(cave, seed).map(sectionSource), 'x', `Cave ${cave}`);
}

/** Cave length in world units, and how far the camera scrolls (all but the last screen). */
export const CAVE_WIDTH = (CAVE_SECTIONS[0]!.length + 2) * SECTION_COLS * TILE_SIZE;
export const CAVE_TRAVEL = CAVE_WIDTH - SECTION_COLS * TILE_SIZE;

/** Rows of every section, for the tests: WATER_ROWS. */
export const SECTION_ROWS = WATER_ROWS;
