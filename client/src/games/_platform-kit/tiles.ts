// Tile types: what a cell of the level grid is. Four ways to collide (empty,
// solid, one-way, hazard), a look for drawing, an optional tag for the game's
// hooks, and optional crumbling.
//
// Used by: every group P game. The kit's own types cover plain levels; a game
// adds its own by name, then uses them in its legend:
//
//   const tiles = makeTileset([
//     { name: 'gate-red', kind: 'solid', look: 'gate', tag: 'red' },   // colour-gates: solidFor opens it for red
//     { name: 'lit', kind: 'solid', look: 'panel', tag: 'lit' },        // light-and-shadow
//     { name: 'weak', kind: 'solid', look: 'crumble' },                 // heavy-and-light breaks it on a 'land' event
//     { name: 'plank', kind: 'oneway', look: 'platform', crumble: { ms: 300 } },  // bounce-ball
//     { name: 'brick-block', kind: 'solid', look: 'custom' },          // block-builders draws it (drawTile)
//     { name: 'slick', kind: 'solid', look: 'brick', tag: 'slick' },   // wall-hop reads it in body.touches
//   ]);
//   tileIndex(tiles, 'gate-red');   // 9: what world.state.cells holds for that tile
//
// Per-body solidity is not a tile property: the world's `solidFor` hook decides
// it (world.ts), so the same tile can be solid for one player and open for another.

import type { Dir } from './bodies.ts';
import { CRUMBLE_MS } from './tuning.ts';

/**
 *   empty    nothing: bodies pass
 *   solid    blocks from every side
 *   oneway   blocks only a body moving along its own gravity onto it from
 *            outside: land on it, jump up through it, drop through with `drop`
 *   hazard   no collision; a body overlapping it (inset by `hazardInset`)
 *            gets a `hazard` event and `body.hazard` true
 */
export type TileKind = 'empty' | 'solid' | 'oneway' | 'hazard';

/**
 * How drawTiles draws a tile, from world-* tokens only.
 *   none      not drawn (empty cells, invisible walls)
 *   ground    earth or rock, with a surface on every open side
 *   brick     built walls and rooftops
 *   platform  a thin plank along the top of the cell
 *   spikes    points the way of the type's `facing` (up by default)
 *   crumble   a cracked block; shakes before it goes
 *   block     a crate-like block: placed blocks, weak floors
 *   gate      bars: doors and colour gates (colour it with the `tileColors` draw option)
 *   panel     a flat block meant to be coloured by `tileColors`: lit and dark floor
 *   custom    drawn by the game, through the `drawTile` draw option (placed blocks, glow blocks)
 */
export type TileLook = 'none' | 'ground' | 'brick' | 'platform' | 'spikes' | 'crumble' | 'block' | 'gate' | 'panel' | 'custom';

export interface TileType {
  /** Unique in its tileset. Legends and setTile use it. */
  name: string;
  kind: TileKind;
  look: TileLook;
  /** The game's own label, for its hooks and draw options: a colour, a role, 'slick'. The kit never reads it. */
  tag?: string;
  /** Which way spikes point. Default 'up'. */
  facing?: Dir;
  /**
   * Stood on, it shakes for `ms`, then turns empty (`crumble`, `crumbled`
   * events). With `backMs` it comes back that long after (`restored`), once no
   * body is in the way.
   */
  crumble?: { ms: number; backMs?: number };
}

/** The kit's tile types. `empty` is always index 0. */
export const KIT_TILES: readonly TileType[] = [
  { name: 'empty', kind: 'empty', look: 'none' },
  { name: 'ground', kind: 'solid', look: 'ground' },
  { name: 'brick', kind: 'solid', look: 'brick' },
  { name: 'platform', kind: 'oneway', look: 'platform' },
  { name: 'spikes', kind: 'hazard', look: 'spikes', facing: 'up' },
  { name: 'spikes-down', kind: 'hazard', look: 'spikes', facing: 'down' },
  { name: 'spikes-left', kind: 'hazard', look: 'spikes', facing: 'left' },
  { name: 'spikes-right', kind: 'hazard', look: 'spikes', facing: 'right' },
  { name: 'crumble', kind: 'solid', look: 'crumble', crumble: { ms: CRUMBLE_MS } },
  { name: 'block', kind: 'solid', look: 'block' },
  { name: 'invisible', kind: 'solid', look: 'none' },
];

/** A list of tile types and their indices. The world's cells hold indices into `types`. */
export interface Tileset {
  readonly types: readonly TileType[];
  readonly byName: Readonly<Record<string, number>>;
}

/**
 * The kit's types followed by the game's. A game type with a kit type's name
 * replaces it in place (same index), so a game can restyle `ground`.
 */
export function makeTileset(extra: readonly TileType[] = []): Tileset {
  const types: TileType[] = KIT_TILES.map((t) => ({ ...t }));
  const byName: Record<string, number> = {};
  types.forEach((t, i) => {
    byName[t.name] = i;
  });
  for (const t of extra) {
    const at = byName[t.name];
    if (at === undefined) {
      byName[t.name] = types.length;
      types.push({ ...t });
    } else {
      types[at] = { ...t };
    }
  }
  return { types, byName };
}

/** The index of a tile type by name. Throws on a name the tileset does not have. */
export function tileIndex(tiles: Tileset, name: string): number {
  const at = tiles.byName[name];
  if (at === undefined) throw new Error(`platform-kit: no tile type '${name}'`);
  return at;
}
