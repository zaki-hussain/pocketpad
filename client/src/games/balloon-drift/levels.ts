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
import { playArea, stitchLevels } from '../_platform-kit/index.ts';
import { MAX_PLAYERS } from '../../../../shared/limits.ts';
import { createRandom } from '../../sdk/helpers.ts';
import { BODY_H, BODY_W, CRUISE_Y, LAST_ONE_PACE, PACE, SECTIONS_PER_ROUND, STEER_RATE, STEER_SPEED } from './rules.ts';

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
      '..................######',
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
      '##......##......##......',
      '##..*...##..*...##..*...',
      'vv......vv......vv......',
      '........................',
      '........................',
      '........................',
      '......##......##......##',
      '......##......##......##',
      '......vv......vv......vv',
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
      '#########.....##########',
      'vvvvvvvvv.....vvvvvvvvvv',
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
      '########...#############',
      'vvvvvvvv...vvvvvvvvvvvvv',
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
      '########.........#######',
      'vvvvvvvv.........vvvvvvv',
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
      '#######...####...#######',
      'vvvvvvv...vvvv...vvvvvvv',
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

// ---------------------------------------------------------------------------
// Joints: where one section's way out meets the next one's way in
// ---------------------------------------------------------------------------

/** Characters a balloon cannot rise through (sliders and spike balls count, wherever they are). */
const BLOCKING = new Set(['#', 'H', '=', '^', 'v', '<', '>', '%', 'o', '@', '[', ']']);
/** A row with at least this many blocking cells is a doorway: a balloon has to line up with a gap in it. */
const DOOR_CELLS = 6;

/** A doorway's gaps, as ranges of inner columns, and how many open rows lie beyond it. */
export interface Door {
  gaps: [number, number][];
  /** Open rows between the doorway and the section's edge (below the lowest, above the highest). */
  clear: number;
  /** Spikes on its underside (or spike balls in it): rising into it pops, so a balloon must line up first. */
  deadly: boolean;
}

/** A doorway inside a section: its rows, top and bottom, and the gaps open through all of them. */
export interface Doorway {
  top: number;
  bottom: number;
  gaps: [number, number][];
  deadly: boolean;
}

/** How many cells a mover in the legend travels (dx or dy). */
function moverReach(ch: string, key: 'dx' | 'dy'): number {
  const entry = LEGEND[ch];
  return typeof entry === 'object' ? Number(entry.props?.[key] ?? 0) : 0;
}

/**
 * Where things block over time: rock and spikes where drawn, spike balls
 * over their whole bob, sliders over their whole slide (or, with `sliders:
 * 'drawn'`, where drawn: a section's own route is timed to them). `deadly`
 * marks the cells that pop: spike balls, and spikes pointing down.
 */
function blockingCells(rows: readonly string[], sliders: Sliders): { blocked: boolean[][]; deadly: boolean[][]; balls: boolean[] } {
  const blocked = rows.map((row) => Array.from(row, (ch) => BLOCKING.has(ch) && ch !== '@' && ch !== '[' && ch !== ']'));
  const deadly = rows.map((row) => Array.from(row, (ch) => ch === 'v'));
  const balls = rows.map(() => false);
  rows.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      const ch = row[c]!;
      if (ch === '[' || ch === ']') {
        const dx = sliders === 'sweep' ? moverReach(ch, 'dx') : 0;
        let end = c;
        while (row[end + 1] === ch) end++;
        if (sliders !== 'away') {
          for (let k = Math.min(c, c + dx); k <= Math.max(end, end + dx); k++) if (k >= 0 && k < row.length) blocked[r]![k] = true;
        }
        c = end;
      } else if (ch === '@') {
        const dy = moverReach(ch, 'dy');
        for (let y = Math.min(r, r + dy); y <= Math.max(r, r + dy); y++) {
          if (y < 0 || y >= rows.length) continue;
          blocked[y]![c] = true;
          deadly[y]![c] = true;
          balls[y] = true;
        }
      }
    }
  });
  return { blocked, deadly, balls };
}

/**
 * Sliders in a doorway: blocking over their whole slide (`sweep`, the gaps
 * always open), where drawn (`drawn`), or out of the way (`away`, every gap
 * they ever leave).
 */
export type Sliders = 'sweep' | 'drawn' | 'away';

/** The gaps open all the way through rows `top` to `bottom`. */
function gapsThrough(blocked: readonly boolean[][], top: number, bottom: number): [number, number][] {
  const width = blocked[top]!.length;
  const open = (c: number): boolean => {
    for (let y = top; y <= bottom; y++) if (blocked[y]![c]) return false;
    return true;
  };
  const gaps: [number, number][] = [];
  for (let c = 0; c < width; c++) {
    if (!open(c)) continue;
    let end = c;
    while (end + 1 < width && open(end + 1)) end++;
    gaps.push([c, end]);
    c = end;
  }
  return gaps;
}

/** A section's doorways, bottom up: runs of door rows, and the gaps open all the way through each. */
export function doorwaysOf(rows: readonly string[], sliders: Sliders = 'sweep'): Doorway[] {
  const { blocked, deadly, balls } = blockingCells(rows, sliders);
  // A doorway row: mostly blocked (sliders over their slide), or with spike balls bobbing through it.
  const sweep = sliders === 'sweep' ? blocked : blockingCells(rows, 'sweep').blocked;
  const isDoor = (r: number): boolean => balls[r]! || sweep[r]!.filter(Boolean).length >= DOOR_CELLS;
  const doorways: Doorway[] = [];
  for (let r = rows.length - 1; r >= 0; r--) {
    if (!isDoor(r)) continue;
    let top = r;
    while (top - 1 >= 0 && isDoor(top - 1)) top--;
    const gaps = gapsThrough(blocked, top, r);
    // Deadly from below: spikes on its underside, or spike balls anywhere in it.
    let isDeadly = deadly[r]!.some(Boolean);
    for (let y = top; y <= r; y++) if (balls[y]) isDeadly = true;
    doorways.push({ top, bottom: r, gaps, deadly: isDeadly });
    r = top;
  }
  return doorways;
}

/**
 * A section's lowest doorway (its way in) and highest (its way out), as
 * placed. Going in, only the gaps sliders always leave count; coming out, a
 * balloon may have slipped through anywhere a slider ever leaves.
 */
export function doorsOf(rows: readonly string[]): { low: Door; high: Door } | null {
  const ins = doorwaysOf(rows, 'sweep');
  const outs = doorwaysOf(rows, 'away');
  if (ins.length === 0) return null;
  const low = ins[0]!;
  const high = outs[outs.length - 1]!;
  return {
    low: { gaps: low.gaps, clear: rows.length - 1 - low.bottom, deadly: low.deadly },
    high: { gaps: high.gaps, clear: high.top, deadly: high.deadly },
  };
}

/**
 * How far sideways a balloon has to travel from one doorway to the other,
 * world units, to the nearest gap above. From `every` gap below (the default:
 * where one section meets the next, the player could not see the way on when
 * choosing a gap), or from the best one (`any`: inside a section, whose
 * route is drawn to be seen whole).
 */
export function doorTravel(from: Door, to: Door, tile = 64, mode: 'every' | 'any' = 'every'): number {
  // Where the balloon's centre can be in a gap.
  const lo = (g0: number) => g0 * tile + BODY_W / 2;
  const hi = (g1: number) => (g1 + 1) * tile - BODY_W / 2;
  // A wall right across (only in tests): nothing to steer for.
  if (from.gaps.length === 0 || to.gaps.length === 0) return 0;
  /** From a point to the nearest place above it can rise through. */
  const toNearest = (x: number): number => {
    let best = Infinity;
    for (const [b0, b1] of to.gaps) best = Math.min(best, Math.max(0, lo(b0) - x, x - hi(b1)));
    return best;
  };
  if (mode === 'any') {
    let best = Infinity;
    for (const [a0, a1] of from.gaps) {
      for (const [b0, b1] of to.gaps) best = Math.min(best, Math.max(0, lo(b0) - hi(a1), lo(a0) - hi(b1)));
    }
    return best;
  }
  // From anywhere in any gap below: the worst is at a gap's end, or halfway between two gaps above.
  let worst = 0;
  for (const [a0, a1] of from.gaps) {
    const ends = [lo(a0), Math.max(lo(a0), hi(a1))];
    const points = [...ends];
    for (let i = 0; i + 1 < to.gaps.length; i++) {
      const mid = (hi(to.gaps[i]![1]) + lo(to.gaps[i + 1]![0])) / 2;
      if (mid > ends[0]! && mid < ends[1]!) points.push(mid);
    }
    for (const x of points) worst = Math.max(worst, toNearest(x));
  }
  return worst;
}

/** Seconds a balloon needs to steer `distance` sideways from still, at full stick. */
export function crossingTime(distance: number): number {
  // It speeds up towards STEER_SPEED at STEER_RATE: x(t) = V (t - (1 - e^(-kt)) / k).
  const covered = (t: number) => STEER_SPEED * (t - (1 - Math.exp(-STEER_RATE * t)) / STEER_RATE);
  let lo = 0;
  let hi = distance / STEER_SPEED + 1 / STEER_RATE;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (covered(mid) < distance) lo = mid;
    else hi = mid;
  }
  return hi;
}

/**
 * Open rows to add between two doorways so a balloon at full steer gets from
 * one to the other while rising at `pace`: it clears the lower doorway with
 * its basket, crosses, and must not reach the upper one with its envelope
 * first. Only a deadly upper doorway counts: a plain ledge just holds it back.
 */
export function jointFill(from: Door, to: Door, pace: number, tile = 64, mode: 'every' | 'any' = 'every'): number {
  if (!to.deadly) return 0;
  const travel = doorTravel(from, to, tile, mode);
  if (travel === 0) return 0;
  const seconds = crossingTime(travel);
  const room = (from.clear + to.clear) * tile - BODY_H;
  const need = seconds * pace + tile / 2;
  return Math.max(0, Math.ceil((need - room) / tile));
}

/**
 * Where the view starts to show the shaft, stage y: under the TV-safe margin
 * and the score strip at its tallest (two rows, at 11 or 12 players), with
 * the kit's own air under it. A doorway higher up the screen is not seen yet.
 */
export const SIGHT_TOP = playArea({ players: MAX_PLAYERS }).y;
/** How far above a cruising balloon's envelope a player can see, less a margin: the most warning a doorway gives. */
export const SIGHT = CRUISE_Y - BODY_H / 2 - SIGHT_TOP - 16;
/** Seconds a player takes to see a doorway and start steering for it. */
export const REACTION_S = 0.3;

/**
 * Can a player steer from anywhere in `from` to a gap in `to` once `to`
 * comes into sight at the top of the screen, rising at `pace`? Rows can be
 * added under a doorway to make room, but not to show it sooner.
 */
export function inSight(from: Door, to: Door | undefined, pace: number, tile = 64): boolean {
  if (!to || !to.deadly) return true;
  return (crossingTime(doorTravel(from, to, tile)) + REACTION_S) * pace <= SIGHT;
}

/** The pad's way out: balloons start spread right across it, above its open rows. */
export const PAD_DOOR: Door = { gaps: [[0, INNER_COLS - 1]], clear: Math.floor((CRUISE_Y - BODY_H / 2) / 64), deadly: false };

/** The steepest pace a shaft of round `round` is climbed at: one balloon left. */
export function worstPace(round: number): number {
  return PACE[Math.min(round, PACE.length) - 1]! * LAST_ONE_PACE;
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
  const pace = worstPace(round);
  const rowsOf = (section: Section, mirrored: boolean) => (mirrored ? mirrorRows(section.rows) : section.rows);
  // Each slot's tier, bottom up (easier first), its tier's sections in a seeded order, and a coin for turning it round.
  const slots = ([1, 2, 3] as const).flatMap((tier, i) => Array.from({ length: mix[i] }, () => tier));
  const pools = new Map(([1, 2, 3] as const).map((tier) => [tier, tierOrder(tier, random)]));
  const coins = slots.map(() => random.chance(0.5));

  // The first order, in the shuffle, where every way in comes into sight in
  // time from the way out below; each section turned whichever way needs
  // fewer rows added. A search with a budget, then the best effort.
  const picked: { section: Section; mirrored: boolean }[] = [];
  const used = new Set<Section>();
  let budget = 4000;
  const options = (slot: number, out: Door) =>
    pools
      .get(slots[slot]!)!
      .filter((section) => !used.has(section))
      .flatMap((section) =>
        [coins[slot]!, !coins[slot]!]
          .map((mirrored) => ({ section, mirrored, way: doorsOf(rowsOf(section, mirrored)) }))
          .sort((a, b) => (a.way ? jointFill(out, a.way.low, pace, tile) : 0) - (b.way ? jointFill(out, b.way.low, pace, tile) : 0)),
      );
  const search = (slot: number, out: Door): boolean => {
    if (slot === slots.length) return true;
    for (const option of options(slot, out)) {
      if (budget-- <= 0) return false;
      if (!inSight(out, option.way?.low, pace, tile)) continue;
      used.add(option.section);
      picked.push({ section: option.section, mirrored: option.mirrored });
      if (search(slot + 1, option.way?.high ?? PAD_DOOR)) return true;
      picked.pop();
      used.delete(option.section);
    }
    return false;
  };
  if (!search(0, PAD_DOOR)) {
    picked.length = 0;
    used.clear();
    let out = PAD_DOOR;
    for (let slot = 0; slot < slots.length; slot++) {
      const all = options(slot, out);
      const option = all.find((o) => inSight(out, o.way?.low, pace, tile)) ?? all[0]!;
      used.add(option.section);
      picked.push({ section: option.section, mirrored: option.mirrored });
      out = option.way?.high ?? PAD_DOOR;
    }
  }
  const expected = SECTIONS_PER_ROUND[Math.min(round, SECTIONS_PER_ROUND.length) - 1]!;
  if (picked.length !== expected) throw new Error(`balloon-drift: round ${round} has ${picked.length} sections, not ${expected}`);
  return assembleShaft(picked, tile, pace);
}

/** A section by name (tests build shafts of chosen sections). */
export function sectionNamed(name: string): Section {
  const section = SECTIONS.find((s) => s.name === name);
  if (!section) throw new Error(`balloon-drift: no section '${name}'`);
  return section;
}

/**
 * A shaft of these sections, bottom up, between the pad and the sky. Where
 * one section's way out is too far from the next one's way in to steer
 * across at `pace`, open rows go in under the upper section (they count as
 * part of it).
 */
export function assembleShaft(
  picked: readonly { section: Section; mirrored: boolean }[],
  tile = 64,
  pace = worstPace(SECTIONS_PER_ROUND.length),
): ShaftPlan {
  const part = (name: string, rows: readonly string[]): LevelSource => ({ name, tile, grid: rows, legend: LEGEND });
  const placed = picked.map(({ section, mirrored }) => (mirrored ? mirrorRows(section.rows) : section.rows));
  const filled = placed.map((rows, i) => {
    const below = i > 0 ? (doorsOf(placed[i - 1]!)?.high ?? PAD_DOOR) : PAD_DOOR;
    const here = doorsOf(rows)?.low;
    const fill = here ? jointFill(below, here, pace, tile) : 0;
    return [...rows, ...Array.from({ length: fill }, () => '.'.repeat(INNER_COLS))];
  });
  const parts: LevelSource[] = [
    part('Sky', SKY_ROWS_DATA),
    ...filled.map((rows, i) => part(picked[i]!.section.name, wrap(rows))).reverse(),
    part('Pad', PAD_ROWS_DATA),
  ];

  const rows = SKY_ROWS + filled.reduce((n, r) => n + r.length, 0) + PAD_ROWS;
  const height = rows * tile;
  const padTop = height - PAD_ROWS * tile;
  let bottom = padTop;
  const sections: PlacedSection[] = picked.map(({ section, mirrored }, i) => {
    const top = bottom - filled[i]!.length * tile;
    const placedSection = { name: section.name, tier: section.tier, mirrored, top, bottom };
    bottom = top;
    return placedSection;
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
