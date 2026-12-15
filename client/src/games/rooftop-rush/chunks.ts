// The skyline's pieces: short hand-made stretches of rooftop in the platform
// kit's level format. skyline.ts strings them together, picked with the run's
// seed, into one long level.
//
// A chunk is written bottom-aligned: its last row is carried on down to the
// street, so a chunk lists only the rows that differ. Its first two and last
// two columns are roof. The skyline lines a chunk's first roof up with the
// last chunk's last roof, with a stretch of flat roof between them that grows
// with the speed (JOINT_MS), so chunks always meet in the middle of a
// building. Heights are free inside a chunk; the skyline keeps every roof
// between rows ROOF_TOP and ROOF_BOTTOM.
//
//   .  air          R  roof (the walkable top of a building)    W  wall
//   c  chimney      t  water tank                                s  billboard
//   m  a window-cleaner's cradle that rides up and down (a kit platform)
//
// Tiers say how hard a chunk is; skyline.ts uses tier 1 at the slowest speed
// and harder ones as the camera speeds up (TIER_STEPS).
// tests/games/rooftop-rush-skyline.test.ts checks every chunk's shape, and
// tests/games/rooftop-rush-chunks.test.ts runs each through the kit at the
// speeds it is used at.
//
// The sizes that matter, in tiles (60 px): a hop rises about 1.7 and a leap
// about 3.5. So a chimney (1 high) or a step up of 1 wants a hop; a tank or a
// step up of 2 wants a leap; a billboard 3 rows above a roof lets a hop pass
// under and bonks a leap.

import type { LegendEntry, LevelSource } from '../_platform-kit/index.ts';
import type { TileType } from '../_platform-kit/index.ts';

/** The game's tile types, added to the kit's. All drawn by art.ts. */
export const ROOF_TILES: readonly TileType[] = [
  { name: 'roof', kind: 'solid', look: 'custom', tag: 'roof' },
  { name: 'wall', kind: 'solid', look: 'custom', tag: 'wall' },
  { name: 'chimney', kind: 'solid', look: 'custom', tag: 'chimney' },
  { name: 'tank', kind: 'solid', look: 'custom', tag: 'tank' },
  { name: 'sign', kind: 'solid', look: 'custom', tag: 'sign' },
  /** The street far below, at the foot of a gap: drawn, never stood on. */
  { name: 'street', kind: 'empty', look: 'custom', tag: 'street' },
];

/** Cradle travel: rows up from where it is drawn, speed in px/s, rest at each end in ms. */
export const CRADLE = { dy: -2, speed: 80, wait: 400 } as const;

export const ROOF_LEGEND: Readonly<Record<string, LegendEntry>> = {
  '.': 'empty',
  R: 'roof',
  W: 'wall',
  c: 'chimney',
  t: 'tank',
  s: 'sign',
  _: 'street',
  m: { thing: 'platform', merge: true, props: { dy: CRADLE.dy, speed: CRADLE.speed, wait: CRADLE.wait, kind: 'oneway', look: 'none', tag: 'cradle' } },
};

export type Tier = 1 | 2 | 3 | 4;

export interface Chunk extends LevelSource {
  name: string;
  tier: Tier;
}

const chunk = (name: string, tier: Tier, grid: readonly string[]): Chunk => ({ name, tier, grid, legend: ROOF_LEGEND });

export const CHUNKS: readonly Chunk[] = [
  // --- Tier 1: hops ---------------------------------------------------------
  chunk('hop', 1, [
    'RR..RR',
    'WW..WW',
  ]),
  chunk('long hop', 1, [
    'RR...RR',
    'WW...WW',
  ]),
  chunk('chimneys', 1, [
    '...c.....c...',
    'RRRRRRRRRRRRR',
    'WWWWWWWWWWWWW',
  ]),
  chunk('step down', 1, [
    'RR....',
    'WW..RR',
    'WW..WW',
  ]),
  chunk('step up', 1, [
    '....RR',
    'RR..WW',
    'WW..WW',
  ]),
  chunk('two hops', 1, [
    'RR..RRRR..RR',
    'WW..WWWW..WW',
  ]),
  chunk('drop two', 1, [
    'RR......',
    'WW......',
    'WW...RRR',
    'WW...WWW',
  ]),

  // --- Tier 2: leaps --------------------------------------------------------
  chunk('wide gap', 2, [
    'RR.....RR',
    'WW.....WW',
  ]),
  chunk('tall step', 2, [
    '....RR',
    '....WW',
    'RR..WW',
    'WW..WW',
  ]),
  chunk('tank', 2, [
    '....tt....',
    '....tt....',
    'RRRRRRRRRR',
    'WWWWWWWWWW',
  ]),
  chunk('tall neighbour', 2, [
    '....RRR',
    '....WWW',
    'RRRRWWW',
    'WWWWWWW',
  ]),
  chunk('long drop', 2, [
    'RR.........',
    'WW.........',
    'WW.........',
    'WW.....RRRR',
    'WW.....WWWW',
  ]),
  chunk('chimney gap', 2, [
    '..c...........',
    'RRRRRRRRR...RR',
    'WWWWWWWWW...WW',
  ]),

  // --- Tier 3: choose -------------------------------------------------------
  chunk('billboard', 3, [
    '..ssssss.....',
    '.............',
    '.............',
    '.............',
    'RRRRRRR...RRR',
    'WWWWWWW...WWW',
  ]),
  chunk('short roofs', 3, [
    'RR...RRR...RR',
    'WW...WWW...WW',
  ]),
  chunk('cradle', 3, [
    'RR.........RR',
    'WW...mmm...WW',
    'WW.........WW',
    'WW.........WW',
  ]),
  chunk('tower', 3, [
    '.....RRRR.....',
    '.....WWWW.....',
    'RRR..WWWW..RRR',
    'WWW..WWWW..WWW',
  ]),
  chunk('billboard drop', 3, [
    '..sssss.......',
    '..............',
    '..............',
    '..............',
    'RRRRRRRR......',
    'WWWWWWWW..RRRR',
    'WWWWWWWW..WWWW',
  ]),

  // --- Tier 4: in a row -----------------------------------------------------
  chunk('stairs', 4, [
    '.............RR',
    '.........RRR.WW',
    '.....RRR.WWW.WW',
    'RR...WWW.WWW.WW',
    'WW...WWW.WWW.WW',
  ]),
  chunk('billboard leap', 4, [
    '..sssss.............',
    '....................',
    '....................',
    '....................',
    'RRRRRRRRRRR.....RRRR',
    'WWWWWWWWWWW.....WWWW',
  ]),
  chunk('leap chain', 4, [
    'RR.....RRRR.....RR',
    'WW.....WWWW.....WW',
  ]),
  chunk('tank and hop', 4, [
    '...tt.............',
    '...tt.............',
    'RRRRRRRRRRRRR...RR',
    'WWWWWWWWWWWWW...WW',
  ]),
];
