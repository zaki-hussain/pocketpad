// Levels as hand-writable data: a grid of characters, a legend that says what
// each character is, things with ids and properties, and links between them.
// Parsing gives a `Level`: tile indices, things placed in world units, links.
//
// Used by: every group P game; the puzzle games hand-build theirs, the runners
// and climbers stitch hand-made chunks into one long level.
//
//   export const LEVEL_1: LevelSource = {
//     name: 'Two doors',
//     grid: [
//       '####################',
//       '#..................#',
//       '#.S.S....K.....GG.E#',
//       '#######====####GG###',
//       '#^^^^^^^^^^^^^^^^^^#',
//     ],
//     legend: {
//       K: { thing: 'switch', id: 'lever' },                     // one character, one id
//       G: { tile: 'door', thing: 'gate', merge: true },         // the 2x2 run becomes one thing, 'gate1'
//     },
//     links: [['lever', 'gate1']],
//   };
//   const level = parseLevel(LEVEL_1, makeTileset([{ name: 'door', kind: 'solid', look: 'gate' }]));
//   thingsOf(level, 'spawn');      // two spawns, ids 'spawn1' and 'spawn2', in reading order
//   linksFrom(level, 'lever');     // ['gate1']
//   validateLevel(LEVEL_1, { tiles, spawns: [2, 4], require: ['exit'] });   // [] when fine
//
// Grid characters come from KIT_LEGEND unless the level's legend says otherwise.
// A thing placed in the grid sits on the tile its legend entry names (empty by
// default). Things made from the grid are numbered by type in reading order
// (`spawn1`, `spawn2`, `gate1`), unless the entry gives an `id`, which is then
// allowed on one cell (or one merged area) only.
//
// The world builds some things itself (createWorld, `things: true`):
//   box       a pushable box the size of its area.        props: mass, tag
//   platform  a moving platform the size of its area.     props: dx, dy (tiles to its far stop) or
//             path ("dx,dy dx,dy ..." in tiles, from the start), speed, wait (ms), loop, running,
//             kind ('solid', 'oneway', 'none'), hazard, look, tag
//   zone      water, lava, current or wind over its area. props: look, flowX, flowY, pull, gravity,
//             drag, liquid, hazard, rise, riseTo (row)
// Every other type (spawn, exit, switch, plate, gate, pickup, anchor, lamp, ...) is the game's to use.
//
// Long levels (runners, climbers) are built whole at the start of a round:
// stitchLevels joins chunks the game picked with its seed, a few hundred tiles
// long or tall. The world collides and draws only near the bodies and the view,
// so length costs little.

import type { Tileset } from './tiles.ts';

/** A property value: plain JSON. */
export type Prop = string | number | boolean;
export type Props = Readonly<Record<string, Prop>>;

/**
 * What a grid character stands for: a tile type's name, or a thing (on a tile).
 * `merge` joins touching cells with the same character into one rectangular
 * thing (a 3-wide platform, a pool of water); an area that is not a rectangle
 * becomes several, numbered in reading order. Without it each cell is its own thing.
 */
export type LegendEntry =
  | string
  | {
      tile?: string;
      thing?: string;
      id?: string;
      merge?: boolean;
      props?: Props;
    };

/** A thing given by position instead of in the grid. `at` and `size` are in cells. */
export interface ThingSource {
  id: string;
  type: string;
  at: readonly [col: number, row: number];
  size?: readonly [cols: number, rows: number];
  props?: Props;
}

/** What happens past the grid's edge: `solid` acts as a wall, `open` is empty (a pit, open sky). */
export type EdgeKind = 'solid' | 'open';
export interface Edges {
  left: EdgeKind;
  right: EdgeKind;
  top: EdgeKind;
  bottom: EdgeKind;
}
/** Walls at the sides, open above and below. */
export const DEFAULT_EDGES: Readonly<Edges> = { left: 'solid', right: 'solid', top: 'open', bottom: 'open' };

export interface LevelSource {
  name?: string;
  /** Tile size in world units. Default TILE (tuning.ts). */
  tile?: number;
  /** Rows of characters, top row first, all the same length. */
  grid: readonly string[];
  /** Laid over KIT_LEGEND. */
  legend?: Readonly<Record<string, LegendEntry>>;
  things?: readonly ThingSource[];
  /** `[from, to]` thing ids: a switch and the gate it opens, a plate and its lift. */
  links?: readonly (readonly [string, string])[];
  /** Level-wide settings for the game: players, par time, theme of the backdrop. */
  props?: Props;
  edges?: Partial<Edges>;
}

export interface Thing {
  id: string;
  type: string;
  /** Top-left cell, and size in cells. */
  col: number;
  row: number;
  cols: number;
  rows: number;
  /** Centre of its area, in world units. */
  x: number;
  y: number;
  /** Size of its area, in world units. */
  w: number;
  h: number;
  props: Props;
}

export interface LevelLink {
  from: string;
  to: string;
}

/** A parsed level. Static: what changes at run time is in the world's state. */
export interface Level {
  name: string;
  cols: number;
  rows: number;
  tile: number;
  /** cols * tile and rows * tile. */
  width: number;
  height: number;
  tiles: Tileset;
  /** Tile index per cell, row by row from the top-left. The world starts from a copy. */
  cells: readonly number[];
  /** In reading order of their top-left cell; explicit things after grid things. */
  things: readonly Thing[];
  links: readonly LevelLink[];
  props: Props;
  edges: Edges;
}

/** Characters every level understands; a level's own legend can replace any of them. */
export const KIT_LEGEND: Readonly<Record<string, LegendEntry>> = {
  '.': 'empty',
  ' ': 'empty',
  '#': 'ground',
  H: 'brick',
  '=': 'platform',
  '^': 'spikes',
  v: 'spikes-down',
  '<': 'spikes-left',
  '>': 'spikes-right',
  '%': 'crumble',
  o: 'block',
  S: { thing: 'spawn' },
  E: { thing: 'exit' },
  B: { thing: 'box' },
};

/** Thing types the world builds itself (see the header). */
export const KIT_THING_TYPES: readonly string[] = ['box', 'platform', 'zone'];

/**
 * Builds a level. Throws an Error listing every problem validateLevel finds,
 * so a broken level fails at once; tests call validateLevel to see them.
 */
export function parseLevel(source: LevelSource, tiles: Tileset): Level {
  throw new Error('platform-kit: not built yet');
}

export interface ValidateOptions {
  /** Default: the kit's tiles only. */
  tiles?: Tileset;
  /** How many spawn things there must be: exactly, or [min, max]. */
  spawns?: number | readonly [number, number];
  /** Thing types that must appear at least once, e.g. ['exit']. */
  require?: readonly string[];
  /** If given, any other thing type is a problem (catches typos). */
  types?: readonly string[];
}

/**
 * Every problem with a level, in words; empty when it is fine. Checks: rows of
 * one length, known characters and tile names, unique thing ids, things inside
 * the grid, links between ids that exist, spawns and exits not inside a solid
 * or hazard tile, kit thing props of the right kind, and the options above.
 * It does not check that a level can be finished: the games test that with
 * scripted runs.
 */
export function validateLevel(source: LevelSource, options: ValidateOptions = {}): string[] {
  throw new Error('platform-kit: not built yet');
}

/**
 * One long level from hand-made parts: side by side along x (all the same
 * height), or stacked along y (all the same width, the first part at the top).
 * Legends must agree on shared characters; things given by position move with
 * their part, and their ids get the part's number in front (`3:anchor`).
 */
export function stitchLevels(parts: readonly LevelSource[], axis: 'x' | 'y' = 'x', name?: string): LevelSource {
  throw new Error('platform-kit: not built yet');
}

/** A thing's area, top-left based: for bodiesIn (who is on a plate, at the exit, in a gate's way). */
export function thingRect(thing: Thing): { x: number; y: number; w: number; h: number } {
  return { x: thing.x - thing.w / 2, y: thing.y - thing.h / 2, w: thing.w, h: thing.h };
}

/** Things of one type, in reading order. */
export function thingsOf(level: Level, type: string): Thing[] {
  return level.things.filter((t) => t.type === type);
}

export function thingById(level: Level, id: string): Thing | undefined {
  return level.things.find((t) => t.id === id);
}

/** Ids a thing links to (a switch: its gates). */
export function linksFrom(level: Level, id: string): string[] {
  return level.links.filter((l) => l.from === id).map((l) => l.to);
}

/** Ids that link to a thing (a gate: its switches). */
export function linksTo(level: Level, id: string): string[] {
  return level.links.filter((l) => l.to === id).map((l) => l.from);
}
