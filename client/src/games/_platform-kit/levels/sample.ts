// A sample level that uses every kit feature: spawns, an exit, ground, brick,
// a one-way ledge, a crumbling bridge over spikes, a pushable box, a lift, a
// pool of water, and a switch linked to a gate. The kit's tests parse,
// validate and play it; game builders can copy its shape.
//
//   const level = parseLevel(SAMPLE_LEVEL, makeTileset(SAMPLE_TILES));
//   validateLevel(SAMPLE_LEVEL, { tiles: makeTileset(SAMPLE_TILES), spawns: [2, 4], require: ['exit'] });  // []

import type { LevelSource } from '../level.ts';
import type { TileType } from '../tiles.ts';

/** The one tile type the sample adds to the kit's: the gate's bars. */
export const SAMPLE_TILES: readonly TileType[] = [{ name: 'door', kind: 'solid', look: 'gate' }];

export const SAMPLE_LEVEL: LevelSource = {
  name: 'Sample',
  grid: [
    '##############################',
    '#............................#',
    '#............................#',
    '#..................K.........#',
    '#...............########.....#',
    '#.......====.................#',
    '#.......................HHHHH#',
    '#.......................H....#',
    '#.......................G....#',
    '#.......................G....#',
    '#.SSSS..B...PPP.........G..E.#',
    '#######%%%%#####...###########',
    '#######....#####www###########',
    '#######^^^^#####www###########',
    '##############################',
  ],
  legend: {
    K: { thing: 'switch', id: 'lever' },
    G: { tile: 'door', thing: 'gate', merge: true },
    P: { thing: 'platform', merge: true, props: { dy: -6, speed: 140, wait: 900 } },
    w: { thing: 'zone', merge: true, props: { look: 'water', liquid: true, gravity: 0.35, drag: 2.5 } },
  },
  things: [{ id: 'hook', type: 'anchor', at: [5, 1] }],
  links: [['lever', 'gate1']],
  props: { minPlayers: 2, maxPlayers: 4 },
};
