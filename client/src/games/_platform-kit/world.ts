// The world: one level being played. Its state is plain data (tiles as they are
// now, bodies, platforms, zones, links, crumbling tiles, tuning, the clock and
// the random seed), so a game can checkpoint it and tests can build and step it
// headlessly. No ctx, no DOM, no Date, no Math.random: the same level, options
// and steps always give the same result.
//
// Used by: every group P game. Puzzle games run one world per team copy.
//
//   const world = createWorld(level, {
//     seed: ctx.random.int(1, 2 ** 31),
//     tuning: { wallJump: true },
//     hooks: {
//       solidFor: (body, tile) => (tile.tag && tile.tag === body.tag ? 'empty' : undefined),   // colour gates
//       forces: (w) => { for (const b of w.state.bodies) if (thrusting(b)) addForce(b, 0, -2400); },
//     },
//   });
//   for (const e of stepWorld(world, STEP_MS)) {
//     if (e.type === 'land' && e.speed > 600) ctx.audio.sfx('bounce');
//     if (e.type === 'hazard') knockOut(e.body);
//   }
//   setTile(world, col, row, 'block');            // block-builders places a block
//   ctx.checkpoint({ world: saveWorld(world) });  // and createWorld(level, { state }) resumes it
//
// One step, in order (each body in order of height along its gravity, lowest
// first, so stacks settle in one step):
//   1. bodies found inside something solid are moved out (`stuck`); platforms
//      move and carry their riders and attached bodies; zones rise;
//      crumbling tiles tick
//   2. accelerations: gravity (per body, scaled in zones), zone flow and drag,
//      the `forces` hook and addForce
//   3. control ('run' bodies): running from `move`, buffered and coyote
//      jumps, wall slides and wall jumps, the jump cut when jump is let go;
//      then drag and speed caps for every body
//   4. movement against tiles (with `solidFor`), platforms and other bodies,
//      axis by axis in slices no longer than half the smallest box, so nothing
//      tunnels; corner slips and step-ups; boxes in the way are pushed
//   5. links, then the `constrain` hook, then a pass that moves anything a
//      link or the hook pushed into a wall back out
//   6. contacts and events: ground, walls, ceilings, support, touches, body
//      contacts, soft separation, zones, hazards, leaving the level
//
// Several worlds can run side by side (one per team copy): the kit keeps no
// state of its own outside them.

import type { Rect } from '../../sdk/helpers.ts';
import type { Body, ContactMode, Side } from './bodies.ts';
import type { Level } from './level.ts';
import type { Link } from './links.ts';
import type { Platform } from './platforms.ts';
import type { TileKind, TileType, Tileset } from './tiles.ts';
import type { Tuning } from './tuning.ts';
import type { Zone } from './zones.ts';

export interface Cell {
  col: number;
  row: number;
}

/** A tile that has been stood on and is shaking, or has fallen and may come back. */
export interface Crumble {
  col: number;
  row: number;
  /** The tile index it was, to put back. */
  tile: number;
  /** World ms when it started shaking. */
  at: number;
  /** False while shaking, true once fallen. */
  gone: boolean;
}

/** Everything that changes as the world runs. Plain JSON: save it, give it back to createWorld. */
export interface WorldState {
  /** Ms simulated so far. */
  time: number;
  steps: number;
  /** The random generator's state (worldRandom). */
  seed: number;
  tuning: Tuning;
  /** Tile index per cell, row by row, as the level is now. */
  cells: number[];
  bodies: Body[];
  platforms: Platform[];
  zones: Zone[];
  links: Link[];
  crumbling: Crumble[];
}

/**
 * The game's rules on top of the kit's. All optional; change them at any time
 * (`world.hooks.solidFor = ...`). They must be deterministic: no Math.random.
 */
export interface WorldHooks {
  /**
   * How a tile collides for this body; undefined means the tile's own kind.
   * Colour gates, light players' gaps, lit and dark floor, ghost boxes.
   * Called a lot: keep it cheap.
   */
  solidFor?(body: Body, tile: TileType, col: number, row: number): TileKind | undefined;
  /** How two bodies meet; undefined means `tuning.bodyContact`. Boxes are always solid. */
  contact?(a: Body, b: Body): ContactMode | undefined;
  /** Before movement each step: add accelerations with addForce (magnets, thrust, a game's own wind). */
  forces?(world: World, dtMs: number): void;
  /** After the kit's links each step: move bodies to meet constraints of the game's own. */
  constrain?(world: World, dtMs: number): void;
  /** May this body push this box? Default yes (heavy-only crates say no to light players). */
  canPush?(body: Body, box: Body): boolean;
}

/** What happened in one step, in order. Ids are body, platform, zone or link ids. */
export type WorldEvent =
  | { type: 'jump'; body: string; wall: boolean }
  /** `speed`: how fast it was falling, units/s. `cells`: the tiles it landed on (none on a platform or body). */
  | { type: 'land'; body: string; speed: number; on: 'tile' | 'platform' | 'body'; id: string | null; cells: Cell[] }
  /** Its head hit tiles from below (relative to its gravity): breakable blocks. */
  | { type: 'bump'; body: string; speed: number; cells: Cell[] }
  /** Touched a hazard: a tile (its cell), a zone or a platform (their ids). Once when it starts touching. */
  | { type: 'hazard'; body: string; cell: Cell | null; zone: string | null; platform: string | null }
  /** Two bodies started touching. */
  | { type: 'touch'; a: string; b: string }
  /** Pushed by a crushing platform (onBlock 'crush') or a box into something solid. */
  | { type: 'crush'; body: string; by: string }
  /** Found inside something solid for it at the start of a step (a tile set on it, a lamp flipped); moved out. */
  | { type: 'stuck'; body: string }
  | { type: 'crumble'; cell: Cell }
  | { type: 'crumbled'; cell: Cell }
  | { type: 'restored'; cell: Cell }
  | { type: 'enter'; body: string; zone: string }
  | { type: 'leave'; body: string; zone: string }
  /** Wholly left the level's grid on this side. */
  | { type: 'out'; body: string; side: Side }
  | { type: 'snap'; link: string };

export interface World {
  /** Everything that changes. Bodies and the rest are read and changed straight on it. */
  state: WorldState;
  /** The level it plays: static. */
  readonly level: Level;
  /** level.tiles. */
  readonly tiles: Tileset;
  hooks: WorldHooks;
}

export interface WorldOptions {
  /** Seeds worldRandom. Draw it from ctx.random. Default 1. */
  seed?: number;
  /** Over DEFAULT_TUNING. */
  tuning?: Partial<Tuning>;
  hooks?: WorldHooks;
  /** A saved state to carry on from (saveWorld); seed, tuning and things are then ignored. */
  state?: WorldState;
  /** Build the level's box, platform and zone things (see level.ts). Default true. */
  things?: boolean;
}

/** A world for a level: its tiles, its kit-built things, no bodies yet. */
export function createWorld(level: Level, options: WorldOptions = {}): World {
  throw new Error('platform-kit: not built yet');
}

/**
 * Advances the world by `dtMs` (normally STEP_MS from the SDK, once per
 * update) and returns what happened. Longer steps are split inside, so the
 * result depends only on the sequence of steps asked for.
 */
export function stepWorld(world: World, dtMs: number): WorldEvent[] {
  throw new Error('platform-kit: not built yet');
}

/** A deep copy of the state, plain JSON, for ctx.checkpoint. */
export function saveWorld(world: World): WorldState {
  throw new Error('platform-kit: not built yet');
}

/** The world's own random number in [0, 1), from its saved seed: for anything generated mid-game. */
export function worldRandom(world: World): number {
  throw new Error('platform-kit: not built yet');
}

// ---------------------------------------------------------------------------
// Tiles at run time
// ---------------------------------------------------------------------------

/** The tile type at a cell now. Past the grid: the level's edge (`invisible` for solid edges, `empty` for open). */
export function tileAt(world: World, col: number, row: number): TileType {
  throw new Error('platform-kit: not built yet');
}

/** The cell under a world point. */
export function cellAt(world: World, x: number, y: number): Cell {
  const t = world.level.tile;
  return { col: Math.floor(x / t), row: Math.floor(y / t) };
}

/** A cell's rectangle in world units. */
export function cellRect(world: World, col: number, row: number): Rect {
  const t = world.level.tile;
  return { x: col * t, y: row * t, w: t, h: t };
}

/**
 * Changes one cell (a placed block, a broken floor, an opened door). A body
 * left inside a cell that became solid is moved out by the shortest way at the
 * next step. Cells past the grid are ignored.
 */
export function setTile(world: World, col: number, row: number, name: string): void {
  throw new Error('platform-kit: not built yet');
}

/** setTile over an area of cells: a Thing (a gate's area) or any { col, row, cols, rows }. */
export function fillTiles(world: World, area: { col: number; row: number; cols: number; rows: number }, name: string): void {
  throw new Error('platform-kit: not built yet');
}

/** The cell is inside the grid, empty, and no body or platform overlaps it: a block can go there. */
export function canPlace(world: World, col: number, row: number): boolean {
  throw new Error('platform-kit: not built yet');
}

/** Puts cells back as the level had them (regrowing slabs, a level reset); no area: every cell. */
export function restoreTiles(world: World, area?: { col: number; row: number; cols: number; rows: number }): void {
  throw new Error('platform-kit: not built yet');
}

/** Starts a cell crumbling now, as if stood on (it must have a `crumble` tile type). */
export function crumbleTile(world: World, col: number, row: number): void {
  throw new Error('platform-kit: not built yet');
}

/** Active bodies whose box overlaps a rectangle: who is on a plate, at the exit, in a gate's way. */
export function bodiesIn(world: World, rect: Rect): Body[] {
  throw new Error('platform-kit: not built yet');
}

/** Other active bodies within `margin` units of this one's box: a grab's reach, who a flip takes along. */
export function bodiesNear(world: World, body: Body, margin = 1): Body[] {
  throw new Error('platform-kit: not built yet');
}

/**
 * The body's box (or `rect`, as if the body were there) overlaps a tile or a
 * solid platform that is solid for this body, by its `solidFor`. Squish checks
 * after a lamp flips; checking a spot before moving a body there.
 */
export function overlapsSolid(world: World, body: Body, rect?: Rect): boolean {
  throw new Error('platform-kit: not built yet');
}

/**
 * Moves a body by (dx, dy) now, stopping at whatever is solid for it, with no
 * tunnelling. Returns how far it went. For games that place bodies themselves
 * (pushed along by a camera's edge, nudged by a game rule).
 */
export function moveBody(world: World, body: Body, dx: number, dy: number): { x: number; y: number } {
  throw new Error('platform-kit: not built yet');
}
