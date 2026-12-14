// Swing Rush's course: hand-made chunks in the platform kit's level format,
// stitched into one long course at the start of each round, in an order drawn
// from the round's seed (saved in the checkpoint, so a refresh replays the
// same course). The start chunk, then every easy chunk, then every medium one,
// then the hard ones over and over until the course is long enough.
//
// Every chunk is 18 rows high (rows 0–2 the tent roof, under the score strip;
// row 16 the net's line; row 17 below it) and starts and ends open, so any two
// join. Characters, over the kit's own ('H' brick, '=' a one-way plank):
//
//   T  the tent roof; hanging lower, a beam to swing under
//   O  a ring
//   s  a ring that slides 3 tiles forward and back along the roof
//   b  a ring that bobs 2 tiles down and back up
//   m  a pedestal that moves 4 tiles forward and back (merged: one per run)
//   *  a star
//   A  the start line (merged): players line up along it, spread out
//
// The rings on movers are kit platforms that nothing collides with (kind
// 'none', look 'none', tagged 'ring'); the game hangs its rope on them.

import { createRandom } from '../../sdk/helpers.ts';
import type { LevelSource, LegendEntry } from '../_platform-kit/level.ts';
import { stitchLevels } from '../_platform-kit/level.ts';
import type { TileType } from '../_platform-kit/tiles.ts';
import { TILE_SIZE } from './rules.ts';

/** The one tile type Swing Rush adds: the tent roof, drawn by the game. */
export const SWING_TILES: readonly TileType[] = [{ name: 'roof', kind: 'solid', look: 'custom', tag: 'roof' }];

/** Thing types the course uses, for validateLevel. */
export const THING_TYPES: readonly string[] = ['ring', 'star', 'start', 'platform'];
/** The tag on movers that carry a ring. */
export const RING_TAG = 'ring';

export const LEGEND: Readonly<Record<string, LegendEntry>> = {
  T: 'roof',
  O: { thing: 'ring' },
  '*': { thing: 'star' },
  A: { thing: 'start', merge: true },
  s: { thing: 'platform', props: { kind: 'none', look: 'none', dx: 3, speed: 110, wait: 250, tag: RING_TAG } },
  b: { thing: 'platform', props: { kind: 'none', look: 'none', dy: 2, speed: 90, wait: 250, tag: RING_TAG } },
  m: { thing: 'platform', merge: true, props: { kind: 'solid', dx: 4, speed: 120, wait: 400 } },
};

/** The course is at least this many tiles long: far past where the camera can get in a round. */
export const COURSE_MIN_COLS = 1600;

export const START: LevelSource = chunk('start', [
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', // 0
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  '..............................',
  '..............................',
  '......O....O....O.....O....O..', // 5
  '..............................',
  '.........................*....',
  '..............................',
  '..............................',
  '..AAAAAAAAAAAAAAAAAAA.........', // 10
  'HHHHHHHHHHHHHHHHHHHHHH..=====.',
  'HHHHHHHHHHHHHHHHHHHHHH...HH...',
  'HHHHHHHHHHHHHHHHHHHHHH...HH...',
  'HHHHHHHHHHHHHHHHHHHHHH...HH...',
  'HHHHHHHHHHHHHHHHHHHHHH...HH...', // 15
  'HHHHHHHHHHHHHHHHHHHHHH...HH...',
  'HHHHHHHHHHHHHHHHHHHHHH...HH...',
]);

export const EASY_1: LevelSource = chunk('easy 1', [
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', // 0
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  '..............................',
  '..............................',
  '...O.....O.....O.....O.....O..', // 5
  '..............................',
  '......*...........*.....*.....',
  '..............................',
  '..............................',
  '..............................', // 10
  '..............................',
  '.............HHHHH............',
  '.............HHHHH............',
  '.............HHHHH............',
  '.............HHHHH............', // 15
  '.............HHHHH............',
  '.............HHHHH............',
]);

export const EASY_2: LevelSource = chunk('easy 2', [
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', // 0
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  '..............................',
  '..............................',
  '..............................', // 5
  '..O....O....O....O....O....O..',
  '..............................',
  '..........*.........*....*....',
  '..............................',
  '..............................', // 10
  '..............................',
  '..............................',
  '........==============........',
  '........H............H........',
  '........H............H........', // 15
  '........H............H........',
  '........H............H........',
]);

export const EASY_3: LevelSource = chunk('easy 3', [
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', // 0
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  '..............................',
  '..............................',
  '...O...........O...........O..', // 5
  '.........O...........O........',
  '......*...........*...........',
  '............*...........*.....',
  '..............................',
  '..............................', // 10
  '..............................',
  '..............................',
  '................HHHHH.........',
  '................HHHHH.........',
  '................HHHHH.........', // 15
  '................HHHHH.........',
  '................HHHHH.........',
]);

export const EASY_4: LevelSource = chunk('easy 4', [
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', // 0
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  '..............................',
  '..............................',
  '.....O.....O....O.....O.....O.', // 5
  '..............................',
  '.............*.....*..........',
  '..............................',
  '..............................',
  '..............................', // 10
  '..HHHHHH......................',
  '..HHHHHH...........HHHHHH.....',
  '..HHHHHH...........HHHHHH.....',
  '..HHHHHH...........HHHHHH.....',
  '..HHHHHH...........HHHHHH.....', // 15
  '..HHHHHH...........HHHHHH.....',
  '..HHHHHH...........HHHHHH.....',
]);

export const EASY_5: LevelSource = chunk('easy 5', [
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', // 0
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  '..............................',
  '..............................',
  '..O.....O.....O.....O.....O...', // 5
  '..............................',
  '.....*.....*...........*......',
  '..............................',
  '..............................',
  '..............................', // 10
  '..............................',
  '............======............',
  '..............HH..............',
  '..............HH..............',
  '..............HH..............', // 15
  '..............HH..............',
  '..............HH..............',
]);

export const MEDIUM_1: LevelSource = chunk('medium 1', [
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', // 0
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  '................................',
  '...O.............O..............',
  '..............................O.', // 5
  '.......*..O..........*..O.......',
  '................................',
  '................................',
  '................................',
  '................................', // 10
  '................................',
  '.............HH............HH...',
  '.............HH............HH...',
  '.............HH............HH...',
  '.............HH............HH...', // 15
  '.............HH............HH...',
  '.............HH............HH...',
]);

export const MEDIUM_2: LevelSource = chunk('medium 2', [
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', // 0
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  '................................',
  '...........O....................',
  '.........................O......', // 5
  '....O..........*...............O',
  '..................O...*.....*...',
  '................................',
  '................................',
  '................................', // 10
  '................................',
  '................................',
  '..............HHHH..............',
  '..............HHHH..............',
  '..............HHHH..............', // 15
  '..............HHHH..............',
  '..............HHHH..............',
]);

export const MEDIUM_3: LevelSource = chunk('medium 3', [
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', // 0
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  '................................',
  '................................',
  '...O......O..............O.....O', // 5
  '..............**..O.............',
  '.............*..............*...',
  '................................',
  '................................',
  '................................', // 10
  '................................',
  '................................',
  '................................',
  '................................',
  '................................', // 15
  '................................',
  '................................',
]);

export const MEDIUM_4: LevelSource = chunk('medium 4', [
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', // 0
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  '..................................',
  '..O...........O...........O.......',
  '..................................', // 5
  '................................O.',
  '.....*..O........*..O........*....',
  '..................................',
  '..................................',
  '..................................', // 10
  '..................................',
  '..................................',
  '..........HH..........HH..........',
  '..........HH..........HH..........',
  '..........HH..........HH..........', // 15
  '..........HH..........HH..........',
  '..........HH..........HH..........',
]);

export const MEDIUM_5: LevelSource = chunk('medium 5', [
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', // 0
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  '................................',
  '...............O................',
  '...O..................O.........', // 5
  '..........O.................O...',
  '.............*...........*......',
  '................................',
  '................................',
  '................................', // 10
  '..................====..........',
  '......====.........HH...........',
  '.......HH..........HH...........',
  '.......HH..........HH...........',
  '.......HH..........HH...........', // 15
  '.......HH..........HH...........',
  '.......HH..........HH...........',
]);

export const HARD_1: LevelSource = chunk('hard 1', [
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', // 0
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  '..................................',
  '..................................',
  '....s.........s.........s.......O.', // 5
  '..................................',
  '...........*.........*........*...',
  '..................................',
  '..................................',
  '..................................', // 10
  '..................................',
  '..................................',
  '..................................',
  '..................................',
  '..................................', // 15
  '..................................',
  '..................................',
]);

export const HARD_2: LevelSource = chunk('hard 2', [
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', // 0
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  '..................................',
  '...b.......b.......b.......b......',
  '.................................O', // 5
  '..................................',
  '..................................',
  '.......*.......*.......*..........',
  '..................................',
  '..................................', // 10
  '..................................',
  '..................................',
  '..................................',
  '..................................',
  '..................................', // 15
  '..................................',
  '..................................',
]);

export const HARD_3: LevelSource = chunk('hard 3', [
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', // 0
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  '........TTTTTTTT........TTTTTTT.....',
  '........TTTTTTTT........TTTTTTT.....',
  '...O....TTTTTTTT....O...TTTTTTT....O', // 5
  '....................................',
  '.........O....O..*.......O....O..*..',
  '......................*.............',
  '....................................',
  '....................................', // 10
  '....................................',
  '....................................',
  '....................................',
  '....................................',
  '....................................', // 15
  '....................................',
  '....................................',
]);

export const HARD_4: LevelSource = chunk('hard 4', [
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', // 0
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  '....................................',
  '.............O.........O............',
  '...O..............**........*....O..', // 5
  '........**...................*......',
  '....................................',
  '....................................',
  '....................................',
  '....................................', // 10
  '...............mmm..................',
  '....................................',
  '....................................',
  '....................................',
  '....................................', // 15
  '....................................',
  '....................................',
]);

export const HARD_5: LevelSource = chunk('hard 5', [
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', // 0
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
  '.....................TTTTT........',
  '.............b.......TTTTT........',
  '...............................O..', // 5
  '....s...*...........O...s.........',
  '.................*................',
  '............................*.....',
  '..................................',
  '..................................', // 10
  '..................................',
  '.........HH.......................',
  '.........HH.......................',
  '.........HH.......................',
  '.........HH.......................', // 15
  '.........HH.......................',
  '.........HH.......................',
]);


export const EASY: readonly LevelSource[] = [EASY_1, EASY_2, EASY_3, EASY_4, EASY_5];
export const MEDIUM: readonly LevelSource[] = [MEDIUM_1, MEDIUM_2, MEDIUM_3, MEDIUM_4, MEDIUM_5];
export const HARD: readonly LevelSource[] = [HARD_1, HARD_2, HARD_3, HARD_4, HARD_5];
/** Every chunk, for tests. */
export const CHUNKS: readonly LevelSource[] = [START, ...EASY, ...MEDIUM, ...HARD];

/**
 * The chunks of one round's course, in order: the start, every easy chunk and
 * then every medium one (each set shuffled), then shuffled rounds of the hard
 * ones until the course is at least `minCols` tiles long.
 */
export function courseChunks(seed: number, minCols = COURSE_MIN_COLS): LevelSource[] {
  const random = createRandom(seed);
  const parts: LevelSource[] = [START, ...random.shuffle([...EASY]), ...random.shuffle([...MEDIUM])];
  let cols = parts.reduce((n, p) => n + p.grid[0]!.length, 0);
  while (cols < minCols) {
    for (const p of random.shuffle([...HARD])) {
      parts.push(p);
      cols += p.grid[0]!.length;
    }
  }
  return parts;
}

/** One round's whole course, as level data for parseLevel. */
export function courseSource(seed: number, minCols = COURSE_MIN_COLS): LevelSource {
  return { ...stitchLevels(courseChunks(seed, minCols), 'x', 'Swing Rush'), tile: TILE_SIZE, legend: LEGEND };
}

/** The order players line up on the start pedestal this round, front first: drawn from the seed, so nobody always leads. */
export function startOrder<T>(seed: number, seats: readonly T[]): T[] {
  return createRandom(seed ^ 0x5a17).shuffle([...seats]);
}

function chunk(name: string, grid: readonly string[]): LevelSource {
  return { name, tile: TILE_SIZE, grid, legend: LEGEND };
}
