// Block Builders: the six levels, hand-built for crews of 2 to 4. Each is an
// 18x10 grid in the kit's level format, plus what the game needs: the two kinds
// of block, the crew's stock of each, where the water starts and how long it
// takes to reach the door's sill, and a scripted build the tests play through.
//
// Every level needs both kinds, so no one can finish it alone; on levels 1, 2,
// 3 and 6 a kind also needs more blocks than one of its two holders carries
// (tests/games/block-builders-levels.test.ts checks both with a solver).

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

export const LEVELS: readonly BuildLevel[] = [
  {
    // Three puddles to plank over, then a bank of bricks up to the door.
    source: {
      name: 'Puddles',
      legend: LEGEND,
      grid: [
        '..................',
        '................EE',
        '................##',
        '................##',
        'SSSS............##',
        '####..#..#..######',
        '####..#..#..######',
        '####..#..#..######',
        '####..#..#..######',
        '##################',
      ],
    },
    kinds: ['plank', 'brick'],
    stock: { plank: 3, brick: 4 },
    water: 8,
    floodSec: 80,
    plan: plan('plank@2> plank@5> plank@8> brick@13> brick@14> brick@14>'),
  },
  {
    // A flooded ditch: posts stand in it flush with the banks. Bricks up to the door.
    source: {
      name: 'Ditch',
      legend: LEGEND,
      grid: [
        '..................',
        '................EE',
        '................##',
        '................##',
        'SSSS............##',
        '####.....#########',
        '####.....#########',
        '####.....#########',
        '##################',
        '##################',
      ],
    },
    kinds: ['post', 'brick'],
    stock: { post: 5, brick: 4 },
    water: 7,
    floodSec: 90,
    plan: plan('post@3> post@4> post@5> post@6> brick@13> brick@14> brick@14>'),
  },
  {
    // A low cave: no room for steps, so bricks fill the hole. Then a cliff four high.
    source: {
      name: 'Cave',
      legend: LEGEND,
      grid: [
        '..................',
        '................EE',
        '###########.....##',
        '###########.....##',
        '###########.....##',
        'SSSS............##',
        '######..##########',
        '######..##########',
        '######..##########',
        '##################',
      ],
    },
    kinds: ['steps', 'brick'],
    stock: { steps: 2, brick: 4 },
    water: 8,
    floodSec: 100,
    plan: plan('brick@5> brick@5> brick@5> steps@15< steps@13>'),
  },
  {
    // A wide lake: posts stand on the bottom as stilts and planks rest on them.
    source: {
      name: 'Stilts',
      legend: LEGEND,
      grid: [
        '..................',
        '..................',
        '..................',
        '................EE',
        'SSSS............##',
        '####...........###',
        '####...........###',
        '####...........###',
        '####...........###',
        '##################',
      ],
    },
    kinds: ['plank', 'post'],
    stock: { plank: 5, post: 3 },
    water: 7,
    floodSec: 60,
    plan: plan('plank@2> post@5> plank@5> post@8> plank@8> post@11> plank@11>'),
  },
  {
    // Another flooded ditch, deeper, then the door on a shelf three up.
    source: {
      name: 'Shelf',
      legend: LEGEND,
      grid: [
        '..................',
        '................EE',
        '................##',
        '................##',
        'SSSS............##',
        '####....##########',
        '####....##########',
        '####....##########',
        '####....##########',
        '##################',
      ],
    },
    kinds: ['post', 'steps'],
    stock: { post: 5, steps: 2 },
    water: 7,
    floodSec: 90,
    plan: plan('post@3> post@4> post@5> post@6> steps@13>'),
  },
  {
    // Two gaps to plank, then a cliff four high: every block counts.
    source: {
      name: 'Summit',
      legend: LEGEND,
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
