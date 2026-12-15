// Gravity Grab's three arenas, one per round, each in two sizes: 24 x 12
// tiles for 2-6 players and 32 x 16 for 7-12. Plain level data in the
// platform kit's format.
//
// Every arena is point-symmetric: turned 180 degrees it is the same, with
// spikes pointing the other way and the two movers swapped. A spot on the
// floor is then exactly as good as its partner on the ceiling, so floor and
// ceiling spawns are equally fair. Spawns sit on row 1 (ceiling) and the row
// above the floor, in partner pairs (tests/games/gravity-grab-rules.test.ts
// checks the symmetry, the pairs and that no spawn flips into danger).
//
//   #  ground: floor, ceiling, walls, floating slabs
//   ^ v  spikes on a floor, spikes under a ceiling (kit legend)
//   S  a spawn
//   A B  a mover sliding right from its start, its partner sliding left
//   a b  the spiked cap on a mover's outer end (moves with it, hurts on touch)
//
// The edges are the kit's default: walls at the sides, open above and below,
// so leaving through a gap in the floor or the ceiling is a drop.

import type { LegendEntry, LevelSource } from '../_platform-kit/level.ts';
import type { TileType } from '../_platform-kit/tiles.ts';

/** A floor or ceiling tile on its way out: shakes this long (flashing), then falls away. */
export const CRACK_MS = 1500;

/**
 * The tiles a crumbling floor or ceiling cell becomes before it goes (host.ts
 * starts them with crumbleTile): the ground, and any spikes standing on it,
 * which go with it.
 */
export const ARENA_TILES: readonly TileType[] = [
  { name: 'crack', kind: 'solid', look: 'crumble', crumble: { ms: CRACK_MS } },
  { name: 'spikes-crack', kind: 'hazard', look: 'spikes', facing: 'up', crumble: { ms: CRACK_MS } },
  { name: 'spikes-down-crack', kind: 'hazard', look: 'spikes', facing: 'down', crumble: { ms: CRACK_MS } },
];

/** The spikes a floor or ceiling cell holds, by the tile they become when it cracks. */
export const HELD_SPIKES: Readonly<Record<string, string>> = { spikes: 'spikes-crack', 'spikes-down': 'spikes-down-crack' };

/** Movers: tiles from one stop to the other, units/s, ms resting at each stop. */
export const MOVER_TILES = 3;
export const MOVER_SPEED = 110;
export const MOVER_WAIT_MS = 800;

const mover = (dx: number): LegendEntry => ({
  thing: 'platform',
  merge: true,
  // A block, not a plank: it is stood on from above and from below. It never waits for a body in its way
  // (its track is clear, so none should be), which keeps it in step with its spiked cap.
  props: { dx, speed: MOVER_SPEED, wait: MOVER_WAIT_MS, look: 'block', onBlock: 'crush' },
});
const cap = (dx: number, facing: 'left' | 'right'): LegendEntry => ({
  thing: 'platform',
  props: { dx, speed: MOVER_SPEED, wait: MOVER_WAIT_MS, kind: 'none', hazard: true, look: 'none', tag: `cap-${facing}` },
});

/** Laid over the kit's legend for every arena. */
export const ARENA_LEGEND: Readonly<Record<string, LegendEntry>> = {
  A: mover(MOVER_TILES),
  B: mover(-MOVER_TILES),
  a: cap(MOVER_TILES, 'left'),
  b: cap(-MOVER_TILES, 'right'),
};

export interface Arena {
  name: string;
  small: LevelSource;
  large: LevelSource;
}

const level = (name: string, grid: readonly string[]): LevelSource => ({ name, grid, legend: ARENA_LEGEND });

/** Two offset gaps in floor and ceiling, one long slab in the middle, safe on both faces. */
export const GAP_YARD: Arena = {
  name: 'Gap Yard',
  small: level('Gap Yard', [
    '#######..########..#####',
    '#..S......S...S......S.#',
    '#......................#',
    '#......................#',
    '#......................#',
    '#.......########.......#',
    '#.......########.......#',
    '#......................#',
    '#......................#',
    '#......................#',
    '#.S......S...S......S..#',
    '#####..########..#######',
  ]),
  large: level('Gap Yard', [
    '##########..############..######',
    '#..S....S.....S..S....S.....S..#',
    '#..............................#',
    '#..............................#',
    '#..###.........................#',
    '#..............................#',
    '#..............................#',
    '#.........############.........#',
    '#.........############.........#',
    '#..............................#',
    '#..............................#',
    '#.........................###..#',
    '#..............................#',
    '#..............................#',
    '#..S.....S....S..S.....S....S..#',
    '######..############..##########',
  ]),
};

/** Short gaps at both ends, staggered spike strips, two floating blocks with one spiky face each. */
export const SPIKE_MILL: Arena = {
  name: 'Spike Mill',
  small: level('Spike Mill', [
    '#..##################..#',
    '#..S......S..S.vv.S....#',
    '#......................#',
    '#......................#',
    '#...^^^................#',
    '#...###................#',
    '#................###...#',
    '#................vvv...#',
    '#......................#',
    '#......................#',
    '#....S.^^.S..S......S..#',
    '#..##################..#',
  ]),
  large: level('Spike Mill', [
    '#..##########################..#',
    '#..S.......vv.S.S.S...vv.S.S...#',
    '#..............................#',
    '#..............................#',
    '#..............................#',
    '#..............................#',
    '#...^^^^.......................#',
    '#...####.......................#',
    '#.......................####...#',
    '#.......................vvvv...#',
    '#..............................#',
    '#..............................#',
    '#..............................#',
    '#..............................#',
    '#...S.S.^^...S.S.S.^^.......S..#',
    '#..##########################..#',
  ]),
};

/** Wide gaps, crossed by two movers sliding to and fro, spikes on their outer ends. */
export const DRIFT_DECK: Arena = {
  name: 'Drift Deck',
  small: level('Drift Deck', [
    '#############......#####',
    '#.S........S.........S.#',
    '#......................#',
    '#...............BBBb...#',
    '#......................#',
    '#......................#',
    '#......................#',
    '#......................#',
    '#...aAAA...............#',
    '#......................#',
    '#.S.........S........S.#',
    '#####......#############',
  ]),
  large: level('Drift Deck', [
    '##################.......#######',
    '#.S..S........S.S.........S..S.#',
    '#..............................#',
    '#..............................#',
    '#....................BBBb......#',
    '#..............................#',
    '#..............................#',
    '#..............##..............#',
    '#..............##..............#',
    '#..............................#',
    '#..............................#',
    '#......aAAA....................#',
    '#..............................#',
    '#..............................#',
    '#.S..S.........S.S........S..S.#',
    '#######.......##################',
  ]),
};

/** Every arena, small or large, is twice as wide as it is tall: the TV frames them all alike. */
export const ARENA_ASPECT = 2;

/** In round order. */
export const ARENAS: readonly Arena[] = [GAP_YARD, SPIKE_MILL, DRIFT_DECK];

/** The big arena from this many players. */
export const LARGE_FROM = 7;

/** The arena for a round (from 1) and a player count. */
export function arenaFor(round: number, players: number): { arena: Arena; source: LevelSource; large: boolean } {
  const arena = ARENAS[(Math.max(1, round) - 1) % ARENAS.length]!;
  const large = players >= LARGE_FROM;
  return { arena, source: large ? arena.large : arena.small, large };
}
