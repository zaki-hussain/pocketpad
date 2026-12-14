// Rope Pals' six climbs, as platform-kit level data. Every level is 12 tiles
// wide (so the copies on the TV line up) and is built for crews of 2 to 4.
//
// How a level is built, in tiles (a tile is a metre):
//   - A peg hangs 2.5 above a floor or plank: hop under it and Grab.
//   - Hanging from a peg puts your middle 1 below the peg's row. A partner
//     swinging from you lands on a plank whose top is level with your middle,
//     2.5 to 3 across. Planks are one-way, so a swing comes up through them.
//   - Planks are never in hop reach of each other (2 rows apart at least), and
//     planks can't be held, so nobody climbs alone: one holds, one swings.
//   - Pits are deep enough that a crew of four dangling from the top hold
//     never reaches the spikes; only a whole crew falling does.
//
// Legend (on top of the kit's):
//   #  rock: solid, can be held          |  slick: solid, can't be held
//   =  plank: one-way, can't be held     ^  spikes: back to the last camp
//   o  peg                               x  brittle peg: drops soon after a grab
//   S  spawn (four per level)            C  camp (a merged area on a ledge)
//   T  summit (merged area)              K  the hook on a wire (a kit mover)

import type { LevelSource, TileType } from '../_platform-kit/index.ts';

/** Tile types Rope Pals adds to the kit's. Rock is the kit's ground, tagged so the rules know it can be held. */
export const ROPE_TILES: readonly TileType[] = [
  { name: 'ground', kind: 'solid', look: 'ground', tag: 'rock' },
  { name: 'slick', kind: 'solid', look: 'custom', tag: 'slick' },
];

/** Things the levels use: anything else is a typo. */
export const THING_TYPES: readonly string[] = ['spawn', 'peg', 'camp', 'summit', 'platform'];

/** The tag on a kit mover that is a hook to hold, not a ledge. */
export const HOOK_TAG = 'hook';

const LEGEND: LevelSource['legend'] = {
  '#': 'ground',
  '|': 'slick',
  '=': 'platform',
  '^': 'spikes',
  o: { thing: 'peg' },
  x: { thing: 'peg', props: { brittle: true } },
  C: { thing: 'camp', merge: true },
  T: { thing: 'summit', merge: true },
};

export interface RopeLevel extends LevelSource {
  name: string;
  /** Seconds for three stars with one crew. */
  par: number;
}

const level = (name: string, par: number, grid: string[], extra: Partial<LevelSource> = {}): RopeLevel => ({
  name,
  par,
  grid,
  legend: { ...LEGEND, ...(extra.legend ?? {}) },
  edges: { left: 'solid', right: 'solid', top: 'open', bottom: 'open' },
  props: { par },
  ...(extra.things ? { things: extra.things } : {}),
});

/** 1. Steps, then hold a peg and swing over to a plank, twice. */
export const FOOTHILL = level('Foothill', 45, [
  '............',
  '............',
  '............',
  '............',
  '............',
  '.......TTTT.',
  '...o...TTTT.',
  '......======',
  '..CCCC..o...',
  '..====......',
  '............',
  '.SSSS.######',
  '############',
  '############',
  '############',
  '############',
]);

/** 2. A slick tower: planks jut from it and float beside it, up to its top. */
export const BIG_STEP = level('Big Step', 75, [
  '............',
  '............',
  '.......TTTT.',
  '.o.....TTTT.',
  '....========',
  '.....o.|||||',
  '===....|||||',
  '.o.....|||||',
  '....===|||||',
  'CCC..o.|||||',
  '===....|||||',
  '..o....|||||',
  '.....==|||||',
  '.SSSS..|||||',
  '############',
  '############',
]);

/** 3. A slick chimney: pegs zig-zag up it, six holds to the top. */
export const PEG_LADDER = level('Peg Ladder', 90, [
  '|..........|',
  '|..........|',
  '|..........|',
  '|.....TTTT.|',
  '|..o..TTTT.|',
  '|.....=====|',
  '|.CCC..o...|',
  '|.===......|',
  '|..o.......|',
  '|.....===..|',
  '|.CCC..o...|',
  '|.===......|',
  '|..o.......|',
  '|.....===..|',
  '|......o...|',
  '|.===......|',
  '|SSSS......|',
  '############',
  '############',
]);

/** 4. A hook rides a wire up over a canyon; let go over the far ledge, then climb. */
export const CABLE_CAR = level(
  'Cable Car',
  75,
  [
    '............',
    '............',
    'TTTT........',
    'TTTT..o.....',
    '====........',
    '..o.........',
    '.....===....',
    '.CCC..o.....',
    '.===........',
    '..........o.',
    '.....===....',
    '.........CCC',
    '.........###',
    '.........###',
    '.........###',
    '.........###',
    '...K.....###',
    '.........###',
    'SSSS.....###',
    '####.....###',
    '####.....###',
    '####.....###',
    '####.....###',
    '####.....###',
    '####.....###',
    '####.....###',
    '####.....###',
    '####.....###',
    '####.....###',
    '####.....###',
    '####^^^^^###',
    '############',
  ],
  {
    legend: {
      K: { thing: 'platform', props: { dx: 6, dy: -6, speed: 110, wait: 1500, kind: 'none', look: 'none', tag: HOOK_TAG } },
    },
  },
);

/** 5. A roof over a deep drop: peg to peg along its underside, out past its lip, then up through the plank at its end. */
export const OVERHANG = level('Overhang', 75, [
  '............',
  '............',
  'TTTTT.......',
  'TTTTT.....o.',
  '######==....',
  '.o..o..o..CC',
  '..........==',
  'SSSS........',
  '####........',
  '####........',
  '####........',
  '####........',
  '####........',
  '####........',
  '####........',
  '####........',
  '####........',
  '####........',
  '####........',
  '####........',
  '####........',
  '####^^^^^^^^',
  '############',
]);

/** 6. A rock shaft with brittle pegs: hold, swing, swap fast. */
export const CRUMBLE_PEAK = level('Crumble Peak', 90, [
  '#..........#',
  '#..........#',
  '#..........#',
  '#......TTTT#',
  '#...x..TTTT#',
  '#......====#',
  '#.......x..#',
  '#..===.....#',
  '#...x......#',
  '#......===.#',
  '#..CCC..o..#',
  '#..===.....#',
  '#...x......#',
  '#......===.#',
  '#.......o..#',
  '#..===.....#',
  '#SSSS......#',
  '############',
  '############',
]);

/** In the order they are played. The host's Levels option plays the first few. */
export const LEVELS: readonly RopeLevel[] = [FOOTHILL, BIG_STEP, PEG_LADDER, CABLE_CAR, OVERHANG, CRUMBLE_PEAK];

/** Every level is this many tiles wide. */
export const LEVEL_COLS = 12;
