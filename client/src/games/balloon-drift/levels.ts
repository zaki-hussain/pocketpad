// Balloon Drift's shaft, as data in the platform kit's level format. A round's
// shaft is stacked from hand-built sections: the sky on top, then sections
// picked by a seeded random (harder ones higher up, no repeats, some
// mirrored), then the launch pad at the bottom.
//
// A section is 24 cells across (the shaft inside its walls) and 14 tall. Its
// top two and bottom two rows are always clear, so any two sections stack.
// `wrap` adds the three-cell rock walls on each side.
//
// Characters (on top of the kit's legend: '#' rock, '^' 'v' '<' '>' spikes):
//   *    a star
//   b d  a bird heading right (b) or left (d): back and forth between the rock either side of it
//   p q  the same, swooping up and down
//   @    a spike ball, bobbing up two cells and back (a hazard mover)
//   [ ]  a sliding block heading right ([) or left (]) four cells and back (a solid mover)
//   ( )  a gust blowing left (() or right ()) (a wind zone)
// Mirroring a section swaps each pair.

import type { LegendEntry, LevelSource } from '../_platform-kit/index.ts';
import { stitchLevels } from '../_platform-kit/index.ts';
import { createRandom } from '../../sdk/helpers.ts';
import { SECTIONS_PER_ROUND } from './rules.ts';

/** Cells inside the walls, cells of wall each side, and the level's width. */
export const INNER_COLS = 24;
export const WALL_COLS = 3;
export const COLS = INNER_COLS + 2 * WALL_COLS;
export const SECTION_ROWS = 14;
export const PAD_ROWS = 17;
export const SKY_ROWS = 14;
/** The pad's rock floor starts this many rows down the pad. */
export const PAD_FLOOR_ROW = 12;

export type Tier = 1 | 2 | 3;

export interface Section {
  name: string;
  tier: Tier;
  /** INNER_COLS characters each, SECTION_ROWS rows, top first. */
  rows: readonly string[];
}

/** One legend for every part, so stitched parts always agree. */
export const LEGEND: Readonly<Record<string, LegendEntry>> = {
  '*': { thing: 'star' },
  b: { thing: 'bird', props: { dir: 1 } },
  d: { thing: 'bird', props: { dir: -1 } },
  p: { thing: 'bird', props: { dir: 1, swoop: true } },
  q: { thing: 'bird', props: { dir: -1, swoop: true } },
  '@': { thing: 'platform', props: { dy: -2, speed: 80, wait: 250, kind: 'none', hazard: true, look: 'none', tag: 'spikeball' } },
  '[': { thing: 'platform', merge: true, props: { dx: 4, speed: 110, wait: 500, look: 'block', tag: 'slider' } },
  ']': { thing: 'platform', merge: true, props: { dx: -4, speed: 110, wait: 500, look: 'block', tag: 'slider' } },
  '(': { thing: 'zone', merge: true, props: { look: 'wind', flowX: -380, pull: 1.8, tag: 'gust' } },
  ')': { thing: 'zone', merge: true, props: { look: 'wind', flowX: 380, pull: 1.8, tag: 'gust' } },
};

/** Thing types a level may hold: the game's and the kit's it uses. */
export const THING_TYPES: readonly string[] = ['star', 'bird', 'platform', 'zone'];

const MIRROR: Readonly<Record<string, string>> = { '<': '>', '>': '<', '(': ')', ')': '(', '[': ']', ']': '[', b: 'd', d: 'b', p: 'q', q: 'p' };

/** A section flipped left to right. */
export function mirrorRows(rows: readonly string[]): string[] {
  return rows.map((row) => [...row].reverse().map((ch) => MIRROR[ch] ?? ch).join(''));
}

/** Rows of the inside of the shaft, with its rock walls added. */
export function wrap(rows: readonly string[]): string[] {
  const wall = '#'.repeat(WALL_COLS);
  return rows.map((row) => wall + row + wall);
}

// ---------------------------------------------------------------------------
// The sections. Breeze: wide gaps, few spikes. Gusty: gaps of three or more,
// spiked undersides, gusts, sliders. Storm: gaps of two or more, spike balls,
// swooping birds, crosswinds.
// ---------------------------------------------------------------------------

export const SECTIONS: readonly Section[] = [
  // --- Breeze ---
  {
    name: 'Shelves',
    tier: 1,
    rows: [
      '........................',
      '........................',
      '########................',
      'vvvv....................',
      '........................',
      '............*...........',
      '................########',
      '....................vvvv',
      '........................',
      '....*...................',
      '######..........########',
      '........................',
      '........................',
      '........................',
    ],
  },
  {
    name: 'Stairs',
    tier: 1,
    rows: [
      '........................',
      '........................',
      '................########',
      '........................',
      '...*....................',
      '........................',
      '........########........',
      '........................',
      '.....................*..',
      '........................',
      '########................',
      '........................',
      '........................',
      '........................',
    ],
  },
  {
    name: 'Window',
    tier: 1,
    rows: [
      '........................',
      '........................',
      '........................',
      '..........*.............',
      '#########......#########',
      'vvvvvvvvv......vvvvvvvvv',
      '........................',
      '........................',
      '..b.....................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
    ],
  },
  {
    name: 'Comb',
    tier: 1,
    rows: [
      '........................',
      '........................',
      '##....##....##....##....',
      '##..*.##..*.##..*.##....',
      'vv....vv....vv....vv....',
      '........................',
      '........................',
      '........................',
      '....##....##....##....##',
      '....##....##....##....##',
      '....vv....vv....vv....vv',
      '........................',
      '........................',
      '........................',
    ],
  },
  {
    name: 'Hatch',
    tier: 1,
    rows: [
      '........................',
      '........................',
      '........................',
      '....*..............*....',
      '###.....##########.....#',
      '........vvvvvvvvvv......',
      '........................',
      '........................',
      '...........d............',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
    ],
  },
  {
    name: 'Twins',
    tier: 1,
    rows: [
      '........................',
      '........................',
      '....######....######....',
      '....vvvvvv....vvvvvv....',
      '...........*............',
      '........................',
      '........................',
      '*......................*',
      '..######....######......',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
    ],
  },

  // --- Gusty ---
  {
    name: 'Blowhole',
    tier: 2,
    rows: [
      '........................',
      '........................',
      '........*...............',
      '########.....###########',
      'vvvvvvvv.....vvvvvvvvvvv',
      '((((((((((((((((((((((((',
      '........................',
      '........................',
      '................*.......',
      '#############......#####',
      'vvvvvvvvvvvvv......vvvvv',
      '........................',
      '........................',
      '........................',
    ],
  },
  {
    name: 'Shutters',
    tier: 2,
    rows: [
      '........................',
      '........................',
      '..*.....................',
      '#######[[[.......#######',
      'vvvvvvv..........vvvvvvv',
      '........................',
      '........................',
      '...........*............',
      '........................',
      '#####.......]]]....#####',
      'vvvvv..............vvvvv',
      '........................',
      '........................',
      '........................',
    ],
  },
  {
    name: 'Ferry',
    tier: 2,
    rows: [
      '........................',
      '........................',
      '....................*...',
      '..[[[[[[................',
      '........................',
      '........b...............',
      '........................',
      '................]]]]]]..',
      '........................',
      '..*.....................',
      '........................',
      '........................',
      '........................',
      '........................',
    ],
  },
  {
    name: 'Teeth',
    tier: 2,
    rows: [
      '........................',
      '........................',
      '#########...############',
      'vvvvvvvvv...vvvvvvvvvvvv',
      '........................',
      '....*...................',
      '........................',
      '...............*........',
      '######...###############',
      'vvvvvv...vvvvvvvvvvvvvvv',
      '........................',
      '........................',
      '........................',
      '........................',
    ],
  },
  {
    name: 'Draught',
    tier: 2,
    rows: [
      '........................',
      '........................',
      '..........*.............',
      '#######......###########',
      'vvvvvvv......vvvvvvvvvvv',
      '))))))))))))))))))))))))',
      '........................',
      '........................',
      '###########......#######',
      'vvvvvvvvvvv......vvvvvvv',
      '((((((((((((((((((((((((',
      '........................',
      '........................',
      '........................',
    ],
  },
  {
    name: 'Rookery',
    tier: 2,
    rows: [
      '........................',
      '........................',
      '....*...................',
      'b.......................',
      '........................',
      '............############',
      '............vvvvvvvvvvvv',
      '........................',
      '..................*.....',
      '......................d.',
      '########................',
      'vvvvvvvv................',
      '........................',
      '........................',
    ],
  },

  // --- Storm ---
  {
    name: 'Needle',
    tier: 3,
    rows: [
      '........................',
      '........................',
      '>..........*...........<',
      '#######..########..#####',
      'vvvvvvv..vvvvvvvv..vvvvv',
      '>......................<',
      '>......................<',
      '........................',
      '..........@.............',
      '........................',
      '###########....#########',
      'vvvvvvvvvvv....vvvvvvvvv',
      '........................',
      '........................',
    ],
  },
  {
    name: 'Gauntlet',
    tier: 3,
    rows: [
      '........................',
      '........................',
      '........................',
      '..........*.............',
      '....@.......@.......@...',
      '........................',
      'p.......................',
      '........................',
      '........................',
      '########....#####....###',
      'vvvvvvvv....vvvvv....vvv',
      '........................',
      '........................',
      '........................',
    ],
  },
  {
    name: 'Mill',
    tier: 3,
    rows: [
      '........................',
      '........................',
      '######...........#######',
      'vvvvvv[[[[.......vvvvvvv',
      '........................',
      '........*...............',
      '........................',
      '........................',
      '#####..........]]]]#####',
      'vvvvv..............vvvvv',
      '........................',
      '...................*....',
      '........................',
      '........................',
    ],
  },
  {
    name: 'Thorn Garden',
    tier: 3,
    rows: [
      '........................',
      '........................',
      '..###.....###.....###...',
      '..vvv.....vvv..*..vvv...',
      '........................',
      '........................',
      '........................',
      '.......###.....###......',
      '..*....vvv.....vvv....*.',
      '........................',
      '........................',
      '.......@.........@......',
      '........................',
      '........................',
    ],
  },
  {
    name: 'Flock',
    tier: 3,
    rows: [
      '........................',
      '........................',
      '..........*.............',
      '.......................d',
      '........................',
      '#######..........#######',
      'vvvvvvv..........vvvvvvv',
      '........................',
      'p.......................',
      '........................',
      '...........q............',
      '........................',
      '........................',
      '........................',
    ],
  },
  {
    name: 'Crosswind',
    tier: 3,
    rows: [
      '........................',
      '........................',
      '#########...############',
      'vvvvvvvvv...vvvvvvvvvvvv',
      '(((((((((((())))))))))))',
      '(((((((((((())))))))))))',
      '........*...............',
      '........................',
      '...............@........',
      '........................',
      '####.....###############',
      'vvvv.....vvvvvvvvvvvvvvv',
      '........................',
      '........................',
    ],
  },
];

/** The launch pad: open shaft above a rock floor. */
export const PAD_ROWS_DATA: readonly string[] = [
  ...wrap(Array.from({ length: PAD_FLOOR_ROW }, () => '.'.repeat(INNER_COLS))),
  ...Array.from({ length: PAD_ROWS - PAD_FLOOR_ROW }, () => '#'.repeat(COLS)),
];

/** Open sky over the top of the shaft, where the walls end in crags. */
export const SKY_ROWS_DATA: readonly string[] = [
  ...Array.from({ length: SKY_ROWS - 4 }, () => '.'.repeat(COLS)),
  '#' + '.'.repeat(COLS - 2) + '#',
  '##' + '.'.repeat(COLS - 4) + '##',
  ...wrap(['.'.repeat(INNER_COLS), '.'.repeat(INNER_COLS)]),
];

// ---------------------------------------------------------------------------
// A round's shaft
// ---------------------------------------------------------------------------

/** How many sections of each tier a round uses, easiest first. Each round's total is SECTIONS_PER_ROUND. */
export const ROUND_MIX: Readonly<Record<number, readonly [number, number, number]>> = {
  1: [5, 2, 0],
  2: [2, 4, 2],
  3: [0, 3, 6],
};

export interface PlacedSection {
  name: string;
  tier: Tier;
  mirrored: boolean;
  /** World y of its top and bottom edges. */
  top: number;
  bottom: number;
}

export interface ShaftPlan {
  /** Every part, top first: the sky, the sections (hardest at the top), the pad. */
  parts: LevelSource[];
  /** The sections from the bottom up. */
  sections: PlacedSection[];
  /** World y of the finish line: the top of the highest section. */
  finishY: number;
  /** World y of the top of the pad's rock floor. */
  floorY: number;
  /** The whole shaft's height, world units. */
  height: number;
}

/** Sections of a tier in a seeded order. */
function tierOrder(tier: Tier, random: ReturnType<typeof createRandom>): Section[] {
  return random.shuffle(SECTIONS.filter((s) => s.tier === tier));
}

/**
 * The shaft for round `round` (1-based) of a game with seed `seed`: the same
 * seed and round always give the same shaft, so a host refresh replays it.
 */
export function planShaft(round: number, seed: number, tile = 64): ShaftPlan {
  const random = createRandom((seed ^ Math.imul(round, 0x9e3779b1)) >>> 0);
  const mix = ROUND_MIX[round] ?? ROUND_MIX[3]!;
  // Bottom up: easier first.
  const picked: { section: Section; mirrored: boolean }[] = [];
  ([1, 2, 3] as const).forEach((tier, i) => {
    for (const section of tierOrder(tier, random).slice(0, mix[i])) picked.push({ section, mirrored: random.chance(0.5) });
  });
  const expected = SECTIONS_PER_ROUND[Math.min(round, SECTIONS_PER_ROUND.length) - 1]!;
  if (picked.length !== expected) throw new Error(`balloon-drift: round ${round} has ${picked.length} sections, not ${expected}`);
  return assembleShaft(picked, tile);
}

/** A section by name (tests build shafts of chosen sections). */
export function sectionNamed(name: string): Section {
  const section = SECTIONS.find((s) => s.name === name);
  if (!section) throw new Error(`balloon-drift: no section '${name}'`);
  return section;
}

/** A shaft of these sections, bottom up, between the pad and the sky. */
export function assembleShaft(picked: readonly { section: Section; mirrored: boolean }[], tile = 64): ShaftPlan {
  const part = (name: string, rows: readonly string[]): LevelSource => ({ name, tile, grid: rows, legend: LEGEND });
  const topDown = picked.slice().reverse();
  const parts: LevelSource[] = [
    part('Sky', SKY_ROWS_DATA),
    ...topDown.map(({ section, mirrored }) => part(section.name, wrap(mirrored ? mirrorRows(section.rows) : section.rows))),
    part('Pad', PAD_ROWS_DATA),
  ];

  const rows = SKY_ROWS + picked.length * SECTION_ROWS + PAD_ROWS;
  const height = rows * tile;
  const padTop = height - PAD_ROWS * tile;
  const sections: PlacedSection[] = picked.map(({ section, mirrored }, i) => {
    const bottom = padTop - i * SECTION_ROWS * tile;
    return { name: section.name, tier: section.tier, mirrored, top: bottom - SECTION_ROWS * tile, bottom };
  });
  return { parts, sections, finishY: SKY_ROWS * tile, floorY: padTop + PAD_FLOOR_ROW * tile, height };
}

/** The whole shaft as one level source, stitched by the kit. */
export function shaftSource(plan: ShaftPlan, round: number): LevelSource {
  const source = stitchLevels(plan.parts, 'y', `Round ${round}`);
  return { ...source, edges: { left: 'solid', right: 'solid', top: 'open', bottom: 'open' } };
}

/** The tier of whatever is at world y: the section it is in (the pad counts as Breeze, the sky as Storm). */
export function tierAt(plan: ShaftPlan, y: number): Tier {
  const section = plan.sections.find((s) => y >= s.top && y < s.bottom);
  if (section) return section.tier;
  return y < plan.finishY ? 3 : 1;
}
