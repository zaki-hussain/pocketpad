// The six levels, hand-built for two to four players on a 24 x 12 grid, in the
// kit's level format. Each can be finished by one Light and one Shadow, and
// each needs at least one lever or plate from each side: tests/games/
// light-and-shadow-levels.test.ts solves every one by script and plays it with
// the kit's physics, and light-and-shadow-solo.test.ts searches every one with
// the real physics, each side in turn doing no puzzle work (awake or asleep),
// and finds no way through. Mind ledges above a gap: a jump off a ledge
// carries far further than one off the floor. A side that must never throw a
// lever has nowhere to stand within a tile (64 px) of its reach, and the
// first spot a lever can be thrown from is on stone, so a flip never drops
// its own thrower off a glow block.
//
// Legend (shared by every level):
//   #  stone: solid for everyone, stops light
//   +  glow block: lit holds Light, dark holds Shadow
//   s m  Light's and Shadow's start
//   U M  the sun door (Light's) and the moon door (Shadow's)
//   a-h  levers, wired to lamps by `links`
//   1-4  plates, wired the same way: held, they flip their lamps
//   A-K  lamps (not M or U), given per level with their beam: dir, width, on
//
// A lamp hangs in an empty cell; its beam starts in the next cell. Keep glow
// blocks out of that first cell so the beam's drawn fan matches what it lights.

import type { LegendEntry, LevelSource } from '../_platform-kit/level.ts';
import type { TileType } from '../_platform-kit/tiles.ts';
import { GLOW_TAG } from './light.ts';

/** The one tile type this game adds: glow blocks, drawn by the game. */
export const LIGHT_TILES: readonly TileType[] = [{ name: 'glow', kind: 'solid', look: 'custom', tag: GLOW_TAG }];

/** Thing types a level may hold. */
export const THING_TYPES: readonly string[] = ['sun-start', 'moon-start', 'sun-door', 'moon-door', 'lamp', 'lever', 'plate'];

const BASE_LEGEND: Record<string, LegendEntry> = {
  '+': 'glow',
  s: { thing: 'sun-start', id: 'sun-start' },
  m: { thing: 'moon-start', id: 'moon-start' },
  U: { thing: 'sun-door', id: 'sun-door' },
  M: { thing: 'moon-door', id: 'moon-door' },
};
for (const id of 'abcdefgh') BASE_LEGEND[id] = { thing: 'lever', id };
for (const n of '1234') BASE_LEGEND[n] = { thing: 'plate', id: `p${n}` };

type LampSpec = { dir?: 'down' | 'up' | 'left' | 'right'; width?: number; on?: boolean };

function level(name: string, grid: string[], lamps: Record<string, LampSpec>, links: [string, string][]): LevelSource {
  const legend: Record<string, LegendEntry> = { ...BASE_LEGEND };
  for (const [id, spec] of Object.entries(lamps)) {
    legend[id] = { thing: 'lamp', id, props: { dir: spec.dir ?? 'down', width: spec.width ?? 1, on: spec.on ?? true } };
  }
  return { name, grid, legend, links, edges: { left: 'solid', right: 'solid', top: 'solid', bottom: 'open' }, props: { minPlayers: 2, maxPlayers: 4 } };
}

// Each crosses on their own bridge, then throws the lever that gives the
// other side theirs.
export const FIRST_LIGHT = level(
  'First Light',
  [
    '########################',
    '#......................#',
    '#.......A.......B......#',
    '#......................#',
    '#......................#',
    '#......................#',
    '#......................#',
    '#......................#',
    '#.s.m.......a.......bUM#',
    '######+++++###+++++#####',
    '######.....###.....#####',
    '######.....###.....#####',
  ],
  { A: { width: 5, on: true }, B: { width: 5, on: false } },
  [
    ['a', 'A'],
    ['b', 'B'],
  ],
);

// Plates: standing on one flips its lamp for as long as someone stays. The
// wall stands back from the second gap: off its top, a late running jump
// would carry Shadow across the lit gap with nobody holding plate 2.
export const HOLD_ON = level(
  'Hold On',
  [
    '########################',
    '#......................#',
    '#.......C........E.....#',
    '#......................#',
    '#......................#',
    '#......................#',
    '#......................#',
    '#..........##..........#',
    '#s.m.1.....##.......2UM#',
    '######+++++####+++++####',
    '######.....####.....####',
    '######.....####.....####',
  ],
  { C: { width: 5, on: false }, E: { width: 5, on: true } },
  [
    ['p1', 'C'],
    ['p2', 'E'],
  ],
);

// Walls of glow: lit walls stop Light and let Shadow through, dark ones the
// other way round.
export const LIGHT_WALLS = level(
  'Light Walls',
  [
    '########################',
    '#......A.......B.......#',
    '#......................#',
    '#......................#',
    '#......................#',
    '#......................#',
    '#......................#',
    '#......+.......+.......#',
    '#......+.......+.......#',
    '#......+.......+.......#',
    '#s.m...+...a...+..b.U.M#',
    '########################',
  ],
  { A: { on: true }, B: { on: false } },
  [
    ['a', 'A'],
    ['b', 'B'],
  ],
);

// Starts swapped: each door is behind a wall only the other side can open,
// from a shelf only they can stand on.
export const CROSSING = level(
  'Crossing',
  [
    '########################',
    '#.L..................R.#',
    '#..........A...........#',
    '#......................#',
    '#.................F....#',
    '#......................#',
    '#.+..e............g..+.#',
    '#.+..+............++.+.#',
    '#U+...mc.......d.s...+M#',
    '#########+++++##########',
    '#########.....##########',
    '#########.....##########',
  ],
  { L: { on: true }, R: { on: false }, A: { width: 5, on: true }, F: { width: 2, on: true } },
  [
    ['e', 'L'],
    ['g', 'R'],
    ['c', 'A'],
    ['d', 'A'],
  ],
);

// Two shafts side by side: each side climbs its own, and every lever is for
// the other shaft.
export const CLIMB = level(
  'Climb',
  [
    '########################',
    '#......................#',
    '#....Y..X.....Z...W....#',
    '#..........UM..........#',
    '#..........##..........#',
    '#......++++##++++......#',
    '#....c.....##..........#',
    '#...+++....##....+++...#',
    '#.......a..##..b.......#',
    '#......+++.##.+++......#',
    '#.s........##.......m..#',
    '########################',
  ],
  { X: { width: 4, on: true }, Y: { width: 3, on: false }, Z: { width: 4, on: true }, W: { width: 3, on: true } },
  [
    ['a', 'Z'],
    ['b', 'Y'],
    ['c', 'W'],
  ],
);

// One pair of lamps, two levers, each wired to both: every flip swaps which
// bridge is lit. Each lever sits on a shelf only one side can stand on.
export const SEESAW = level(
  'Seesaw',
  [
    '########################',
    '#......................#',
    '#.C.....A.......B......#',
    '#......................#',
    '#......................#',
    '#......................#',
    '#.a.........b..........#',
    '#.++........+..........#',
    '#..m.s..............UM.#',
    '######+++++###+++++#####',
    '######.....###.....#####',
    '######.....###.....#####',
  ],
  { A: { width: 5, on: true }, B: { width: 5, on: false }, C: { width: 2, on: true } },
  [
    ['a', 'A'],
    ['a', 'B'],
    ['b', 'A'],
    ['b', 'B'],
  ],
);

/** In the order they are played. */
export const LEVELS: readonly LevelSource[] = [FIRST_LIGHT, HOLD_ON, LIGHT_WALLS, CROSSING, CLIMB, SEESAW];
