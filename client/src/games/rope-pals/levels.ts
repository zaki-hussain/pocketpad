// Rope Pals' six climbs, as platform-kit level data. Every level is 12 tiles
// wide (so the copies on the TV line up) and is built for crews of 2 to 4.
//
// Every climb is a stack of the same swing stage, checked by a scripted crew
// in the tests (rope-pals-solve.test.ts). In tiles (a tile is a metre):
//   - The crew stands on a 3-wide plank. A peg hangs 2.5 above its middle: hop
//     under it with Grab held to catch it.
//   - The holder hangs with their middle 2 above the plank. A partner steps off
//     the plank and swings from them, pumping, and comes up through the next
//     plank: 2 rows up, its near end 2.5 across from the peg, on the other side.
//     Planks are one-way, so a swing passes up through them; Grab held catches
//     the plank as the swing carries you over it (or you land on it falling).
//   - Braced on the new plank, the swinger holds. Nobody climbs a rope (ropes
//     keep their length): the holder lets go, level with the swinger, and is
//     hauled up beside them; the rest hop from the plank below (it is 2 rows
//     down, a hop rises 1.5) and are hauled up the same way. Anyone left
//     dangling pumps a swing up level with the one above.
//   - Planks alternate between columns 2-4 and 6-8; nothing solid comes within
//     3.5 of a peg, so a swing is never cut short. Only column 11 is outside
//     every swing, so a cliff can stand there.
//   - Planks are 2 rows apart (a hop is 1.5) and are only caught from above, so
//     nobody climbs alone: being hauled needs a teammate standing up there. A
//     hook on a wire can stand in for a peg: hold it and it carries you over to
//     the next plank, the crew dangling below; they swing up to the rider.
//   - Spikes lie 13 rows below the first hold: a crew of four dangling from the
//     top hold never reaches them; only a crew that all falls does.
//
// Legend (on top of the kit's):
//   #  rock: solid, can be held          |  slick: solid, can't be held
//   =  plank: one-way, can't be held     ^  spikes: back to the last camp
//   o  peg                               x  brittle peg: drops soon after a grab
//   S  spawn (four per level)            C  camp (a merged area on a plank)
//   T  summit (merged area)              K, J  a hook riding a wire right or left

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

/** A hook on a wire: 4 across (dir) and 2 up, there and back, waiting at each end. Passes through everything. */
function hookProps(dir: 1 | -1): Record<string, string | number | boolean> {
  return { dx: 4 * dir, dy: -2, speed: 110, wait: 2500, kind: 'none', look: 'none', tag: HOOK_TAG };
}

const LEGEND: LevelSource['legend'] = {
  '#': 'ground',
  '|': 'slick',
  '=': 'platform',
  '^': 'spikes',
  o: { thing: 'peg' },
  x: { thing: 'peg', props: { brittle: true } },
  C: { thing: 'camp', merge: true },
  T: { thing: 'summit', merge: true },
  K: { thing: 'platform', props: hookProps(1) },
  J: { thing: 'platform', props: hookProps(-1) },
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

/** 1. Two swings to the top: hold, swing, get hauled up, and again. */
export const FOOTHILL = level('Foothill', 30, [
  '............',
  '............',
  '..TTT.......',
  '..TTT..o....',
  '..===.......',
  '...o........',
  '...S..===...',
  '..SSS.......',
  '..===.......',
  '............',
  '............',
  '............',
  '............',
  '............',
  '............',
  '............',
  '............',
  '............',
  '^^^^^^^^^^^^',
  '############',
]);

/** 2. Three swings up beside a slick cliff, with a camp after the first. */
export const BIG_STEP = level('Big Step', 45, [
  '...........|',
  '...........|',
  '......TTT..|',
  '...o..TTT..|',
  '......===..|',
  '.......o...|',
  '..===.CCC..|',
  '...o..CCC..|',
  '...S..===..|',
  '..SSS......|',
  '..===......|',
  '...........|',
  '...........|',
  '...........|',
  '...........|',
  '...........|',
  '...........|',
  '...........|',
  '...........|',
  '...........|',
  '^^^^^^^^^^^^',
  '############',
]);

/** 3. Five swings zig-zagging up, a camp after the second. */
export const PEG_LADDER = level('Peg Ladder', 70, [
  '............',
  '............',
  '......TTT...',
  '...o..TTT...',
  '......===...',
  '.......o....',
  '..===.......',
  '...o........',
  '..CCC.===...',
  '..CCC..o....',
  '..===.......',
  '...o........',
  '...S..===...',
  '..SSS.......',
  '..===.......',
  '............',
  '............',
  '............',
  '............',
  '............',
  '............',
  '............',
  '............',
  '............',
  '^^^^^^^^^^^^',
  '############',
]);

/** 4. Ride the hook over to the first plank, crew dangling below, then three swings. */
export const CABLE_CAR = level('Cable Car', 75, [
  '............',
  '............',
  '..TTT.......',
  '..TTT..o....',
  '..===.......',
  '...o........',
  '......===...',
  '.......o....',
  '..===.CCC...',
  '...K..CCC...',
  '...S..===...',
  '..SSS.......',
  '..===.......',
  '............',
  '............',
  '............',
  '............',
  '............',
  '............',
  '............',
  '............',
  '............',
  '^^^^^^^^^^^^',
  '############',
]);

/** 5. Hook, swing, hook, swing: ride the wires and swing between them. */
export const HIGH_WIRE = level('High Wire', 75, [
  '............',
  '............',
  '..TTT.......',
  '..TTT..o....',
  '..===.......',
  '...K........',
  '..CCC.===...',
  '..CCC..o....',
  '..===.......',
  '...K........',
  '...S..===...',
  '..SSS.......',
  '..===.......',
  '............',
  '............',
  '............',
  '............',
  '............',
  '............',
  '............',
  '............',
  '............',
  '^^^^^^^^^^^^',
  '############',
]);

/** 6. Five swings from brittle pegs that drop soon after a grab: swap fast. A slick cliff on the right, so nobody climbs it alone. */
export const CRUMBLE_PEAK = level('Crumble Peak', 70, [
  '...........|',
  '...........|',
  '......TTT..|',
  '...x..TTT..|',
  '......===..|',
  '.......x...|',
  '..===......|',
  '...x.......|',
  '..CCC.===..|',
  '..CCC..x...|',
  '..===......|',
  '...x.......|',
  '...S..===..|',
  '..SSS......|',
  '..===......|',
  '...........|',
  '...........|',
  '...........|',
  '...........|',
  '...........|',
  '...........|',
  '...........|',
  '...........|',
  '...........|',
  '^^^^^^^^^^^^',
  '############',
]);

/** In the order they are played. The host's Levels option plays the first few. */
export const LEVELS: readonly RopeLevel[] = [FOOTHILL, BIG_STEP, PEG_LADDER, CABLE_CAR, HIGH_WIRE, CRUMBLE_PEAK];

/** Every level is this many tiles wide. */
export const LEVEL_COLS = 12;
