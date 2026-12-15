// Block Builders: the six levels, hand-built for crews of 2 to 4. Each is an
// 18x10 grid in the kit's level format, plus what the game needs: the two kinds
// of block, the crew's stock of each, where the water starts and how long it
// takes to reach the door's sill, and a scripted build the tests play through.
//
// Each level has two of each kind, and two gates for each kind that need one
// block apiece and that the other kind cannot pass: a crew needs both kinds,
// and when a kind is split between two holders, both must place. Low ceilings
// keep the other kind out (a post needs three rows of room, steps two, and a
// plank's step needs head room), deep water keeps posts and bricks from
// standing in for a bridge, and the top edge is a ceiling, so nobody climbs out
// over the grid. tests/games/block-builders-levels.test.ts checks all of this
// with the crew search in levelgrid.ts.

import type { LevelSource } from '../_platform-kit/level.ts';
import type { KindId } from './blocks.ts';
import type { Stock } from './crew.ts';

/** One placement of a scripted build: a holder of `kind` stands in `col` and places facing `facing`. */
export interface PlanStep {
  kind: KindId;
  col: number;
  facing: 1 | -1;
}

export interface BuildLevel {
  source: LevelSource;
  kinds: readonly [KindId, KindId];
  stock: Stock;
  /** The first row under water at the start: the surface is half way down it. */
  water: number;
  /** Seconds the water takes from its start to the door's sill, on a first try. */
  floodSec: number;
  plan: readonly PlanStep[];
}

/** The door: two cells, one thing. Spawns stay the kit's `S`. */
const LEGEND = { E: { thing: 'exit', merge: true } } as const;

const plan = (text: string): PlanStep[] =>
  text
    .trim()
    .split(/\s+/)
    .map((s) => {
      const m = /^(brick|plank|post|steps)@(\d+)([<>])$/.exec(s);
      if (!m) throw new Error(`block-builders: bad plan step '${s}'`);
      return { kind: m[1] as KindId, col: Number(m[2]), facing: m[3] === '>' ? 1 : -1 };
    });

/** Nobody stands above the grid: the top edge is a ceiling. */
const EDGES = { top: 'solid' } as const;

export const LEVELS: readonly BuildLevel[] = [
  {
    // Two flooded gaps to plank over, then a cave where a plank would block the
    // way and the hole takes both bricks.
    source: {
      name: 'Puddles',
      legend: LEGEND,
      edges: EDGES,
      grid: [
        '...........####...',
        '...........####...',
        '...........####...',
        '...........####...',
        'SSSS............EE',
        '####..#..###..####',
        '####..#..###..####',
        '####..#..####.####',
        '####..#..####.####',
        '##################',
      ],
    },
    kinds: ['plank', 'brick'],
    stock: { plank: 2, brick: 2 },
    water: 7,
    floodSec: 80,
    plan: plan('plank@3> plank@6> brick@11> brick@11>'),
  },
  {
    // A cave first, too low for posts: both bricks fill its hole. Then two
    // flooded ditches, a post in each.
    source: {
      name: 'Ditch',
      legend: LEGEND,
      edges: EDGES,
      grid: [
        '########..........',
        '########..........',
        '########..........',
        '########..........',
        'SSSS............EE',
        '#####..##..#..####',
        '#####..##..#..####',
        '######.##..#..####',
        '######.###########',
        '##################',
      ],
    },
    kinds: ['post', 'brick'],
    stock: { post: 2, brick: 2 },
    water: 7,
    floodSec: 90,
    plan: plan('brick@4> brick@4> post@8> post@11>'),
  },
  {
    // A cave too low for steps: both bricks fill its hole. Then down to the
    // floor and up two cliffs, three high each, a flight of steps for each.
    source: {
      name: 'Cave',
      legend: LEGEND,
      edges: EDGES,
      grid: [
        '########..........',
        '########........EE',
        '########.......###',
        'SSSS...........###',
        '#####..#.......###',
        '#####..#....######',
        '######.#....######',
        '######.#....######',
        '######.###########',
        '##################',
      ],
    },
    kinds: ['steps', 'brick'],
    stock: { steps: 2, brick: 2 },
    water: 8,
    floodSec: 100,
    plan: plan('brick@4> brick@4> steps@9> steps@12>'),
  },
  {
    // Two gaps over deep water to plank over (a post would stand under the
    // water), then a low tunnel with two ditches, a post dropped into each
    // through a gap in the roof.
    source: {
      name: 'Stilts',
      legend: LEGEND,
      edges: EDGES,
      grid: [
        '............####..',
        '............####..',
        '............##.#..',
        '............##.#..',
        'SSSS............EE',
        '####..#..##..#..##',
        '####..#..##..#..##',
        '####..#..##..#..##',
        '####..#..#########',
        '##################',
      ],
    },
    kinds: ['plank', 'post'],
    stock: { plank: 2, post: 2 },
    water: 5,
    floodSec: 60,
    plan: plan('plank@3> plank@6> post@10> post@13>'),
  },
  {
    // Two flooded ditches, a post in each, then a wall and the door's shelf,
    // three high each: a flight of steps for each.
    source: {
      name: 'Shelf',
      legend: LEGEND,
      edges: EDGES,
      grid: [
        '..................',
        '................EE',
        '............#...##',
        '............#...##',
        'SSSS........#...##',
        '####..#..#########',
        '####..#..#########',
        '####..#..#########',
        '##################',
        '##################',
      ],
    },
    kinds: ['post', 'steps'],
    stock: { post: 2, steps: 2 },
    water: 7,
    floodSec: 90,
    plan: plan('post@3> post@6> steps@9> steps@13>'),
  },
  {
    // Two gaps to plank, then a cliff four high: two flights of steps, one on
    // the other.
    source: {
      name: 'Summit',
      legend: LEGEND,
      edges: EDGES,
      grid: [
        '..................',
        '................EE',
        '................##',
        '................##',
        '................##',
        'SSSS............##',
        '####..#..#########',
        '####..#..#########',
        '####..#..#########',
        '##################',
      ],
    },
    kinds: ['plank', 'steps'],
    stock: { plank: 2, steps: 2 },
    water: 8,
    floodSec: 100,
    plan: plan('plank@2> plank@5> steps@15< steps@13>'),
  },
];

/** How much longer the water takes on each retry of a level, up to RETRY_STEPS of them. */
export const RETRY_SLOWER = 0.15;
export const RETRY_STEPS = 3;

/** Seconds the water takes to reach the sill on try `tries` (0 the first). */
export function floodSeconds(level: BuildLevel, tries: number): number {
  return level.floodSec * (1 + RETRY_SLOWER * Math.min(tries, RETRY_STEPS));
}
