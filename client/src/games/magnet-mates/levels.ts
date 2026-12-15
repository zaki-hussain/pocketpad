// Magnet Mates' six levels (DESIGN.md "Levels"), in the platform kit's level
// format. Each is one 24 x 12 room shown whole, built for two players and
// played the same way by three or four. A scripted test solves each one with
// teams of 2, 3 and 4 (tests/games/magnet-mates-levels.test.ts).
//
// Grid characters, on top of the kit's (# ground, H brick, S spawn):
//   +  a fixed + plate (a solid tile)        -  a fixed - plate
//   p  a + crate (a kit box, two players heavy)   m  a - crate
//   _  a pad (pressed by anyone or a crate standing on it)
//   G  a gate (solid while shut; its pad opens it)
//   E  the exit (2 x 2)       F  a flag (where fallen mates pop back)
//
// Walls a team must climb are 3 or 4 tiles high and gaps 4 or more wide: a hop
// (1.2 tiles high, about 2.6 across) never does it alone.

import type { LevelSource, TileType } from '../_platform-kit/index.ts';
import { makeTileset } from '../_platform-kit/index.ts';
import { CRATE_MASS } from './tuning.ts';

export type Pole = 1 | -1;

/** Tags on plate tiles and crates, read by the magnet rule. */
export const PLUS = 'plus';
export const MINUS = 'minus';

export function poleOfTag(tag: string | undefined): Pole | 0 {
  return tag === PLUS ? 1 : tag === MINUS ? -1 : 0;
}

export const TILE_TYPES: readonly TileType[] = [
  { name: 'plate-plus', kind: 'solid', look: 'custom', tag: PLUS },
  { name: 'plate-minus', kind: 'solid', look: 'custom', tag: MINUS },
  { name: 'gate', kind: 'solid', look: 'gate' },
  { name: 'gate-open', kind: 'empty', look: 'custom', tag: 'open' },
];

export const TILES = makeTileset(TILE_TYPES);

export const LEGEND: LevelSource['legend'] = {
  '+': 'plate-plus',
  '-': 'plate-minus',
  p: { thing: 'box', props: { mass: CRATE_MASS, tag: PLUS } },
  m: { thing: 'box', props: { mass: CRATE_MASS, tag: MINUS } },
  _: { thing: 'pad', merge: true },
  G: { tile: 'gate', thing: 'gate', merge: true },
  E: { thing: 'exit', merge: true },
  F: { thing: 'flag' },
};

/** Thing types a level may hold. */
export const THING_TYPES: readonly string[] = ['spawn', 'exit', 'box', 'pad', 'gate', 'flag'];

const level = (name: string, grid: readonly string[], links: readonly (readonly [string, string])[] = []): LevelSource => ({
  name,
  grid,
  legend: LEGEND,
  links,
  props: { minPlayers: 2, maxPlayers: 4 },
});

/** One wall, 4 high: boost a mate over; they root on top and tow the rest up. */
export const STEP_UP = level('Step Up', [
  '########################',
  '#......................#',
  '#......................#',
  '#......................#',
  '#......................#',
  '#..................EEE.#',
  '#..................EEE.#',
  '#............###########',
  '#............###########',
  '#............###########',
  '#.SSSS.......###########',
  '########################',
]);

/** A 4-wide pit: a rooted mate flings the first one over; they tow the rest across. */
export const WIDE_GAP = level('Wide Gap', [
  '########################',
  '#......................#',
  '#......................#',
  '#......................#',
  '#......................#',
  '#......................#',
  '#......................#',
  '#......................#',
  '#......................#',
  '#..................EEE.#',
  '#.SSSS.............EEE.#',
  '#########....###########',
]);

/** A long pit under - plates: be + to hang and shuffle, - to drop; then a 4-high shelf. */
export const MONKEY_BARS = level('Monkey Bars', [
  '########################',
  '#......................#',
  '#......................#',
  '#......................#',
  '#......................#',
  '#...................EEE#',
  '#...----------......EEE#',
  '#..................#####',
  '#..................#####',
  '#..................#####',
  '#SSSS.........F....#####',
  '#####........###########',
]);

/**
 * The exit gate's pad is up on a shelf, the + crate on the floor below: a
 * crate weighs two, so it takes two mates pulling from up top (both -) to lift
 * it onto the pad, which clamps it there.
 */
export const CRATE_LIFT = level(
  'Crate Lift',
  [
    '########################',
    '#..................H...#',
    '#..................H...#',
    '#..................H...#',
    '#..................H...#',
    '#..................H...#',
    '#..................H...#',
    '#..................GEEE#',
    '#..........__......GEEE#',
    '#..........#############',
    '#SSSS..p...#############',
    '########################',
  ],
  [['pad1', 'gate1']],
);

/**
 * The shelf's face is + plates and the - crate waits at its foot. The face
 * holds a - mate in front of it but lets go at the lip, and a crate never
 * moves a mate, so the first one up needs a mate's boost. Up top (+), the face
 * and that one mate pull together, enough to lift the crate onto the pad;
 * then they tow the rest up.
 */
export const HEAVY_LIFT = level(
  'Heavy Lift',
  [
    '########################',
    '#..................H...#',
    '#..................H...#',
    '#..................H...#',
    '#..................H...#',
    '#..................H...#',
    '#..................GEEE#',
    '#..........__......GEEE#',
    '#..........+############',
    '#..........+############',
    '#SSSS....m.+############',
    '########################',
  ],
  [['pad1', 'gate1']],
);

/**
 * Up and across: a boost and a tow, a hang under + plates over a gap, then a
 * last boost and tow. The plates end six tiles short of the exit shelf's wall,
 * so a push off the end of the run never carries anyone up onto it.
 */
export const TOWER = level('Tower', [
  '########################',
  '#......................#',
  '#........+++++.........#',
  '#...................EEE#',
  '#...................EEE#',
  '#...................####',
  '#...................####',
  '#........F.......F..####',
  '#.....####....##########',
  '#.....####....##########',
  '#SSSS.####....##########',
  '##########....##########',
]);

export const LEVELS: readonly LevelSource[] = [STEP_UP, WIDE_GAP, MONKEY_BARS, CRATE_LIFT, HEAVY_LIFT, TOWER];
export const LEVEL_COUNT = LEVELS.length;
