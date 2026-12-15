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
import { addBox } from './bodies.ts';
import type { Body, ContactMode, Side } from './bodies.ts';
import { parsePath } from './level.ts';
import type { Level, Thing } from './level.ts';
import type { Link } from './links.ts';
import { addPlatform } from './platforms.ts';
import type { Platform, PlatformKind } from './platforms.ts';
import { EPS, MAX_SUBSTEP_MS, moveWithCollision, solidAt, startCrumble, substep, tileTypeAt } from './physics.ts';
import type { TileKind, TileType, Tileset } from './tiles.ts';
import { DEFAULT_TUNING } from './tuning.ts';
import type { Tuning } from './tuning.ts';
import { addZone } from './zones.ts';
import type { Zone, ZoneLook } from './zones.ts';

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
  /**
   * How two bodies meet; undefined means `solid` if either is a box, else
   * `tuning.bodyContact`. Called both ways round: answer the same for (a, b)
   * and (b, a). Called a lot: keep it cheap.
   */
  contact?(a: Body, b: Body): ContactMode | undefined;
  /** Before movement each step: add accelerations with addForce (magnets, thrust, a game's own wind). */
  forces?(world: World, dtMs: number): void;
  /** After the kit's links each step: move bodies to meet constraints of the game's own. */
  constrain?(world: World, dtMs: number): void;
  /** May this body push this pushable body? Default yes (heavy-only crates say no to light players). */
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
  /** Squeezed by a crushing platform (onBlock 'crush') with nowhere to go; again each step it stays squeezed. */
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
  if (options.state) {
    const state = JSON.parse(JSON.stringify(options.state)) as WorldState;
    if (state.cells.length !== level.cols * level.rows) throw new Error('platform-kit: the saved world is for another level');
    // A save from before a tuning field existed gets its default.
    state.tuning = { ...DEFAULT_TUNING, ...state.tuning };
    return { state, level, tiles: level.tiles, hooks: options.hooks ?? {} };
  }
  const state: WorldState = {
    time: 0,
    steps: 0,
    seed: (options.seed ?? 1) >>> 0,
    tuning: { ...DEFAULT_TUNING, ...(options.tuning ?? {}) },
    cells: level.cells.slice(),
    bodies: [],
    platforms: [],
    zones: [],
    links: [],
    crumbling: [],
  };
  const world: World = { state, level, tiles: level.tiles, hooks: options.hooks ?? {} };
  if (options.things !== false) for (const thing of level.things) buildThing(world, thing);
  return world;
}

/**
 * Advances the world by `dtMs` (normally STEP_MS from the SDK, once per
 * update) and returns what happened. Longer steps are split inside, so the
 * result depends only on the sequence of steps asked for.
 */
export function stepWorld(world: World, dtMs: number): WorldEvent[] {
  const events: WorldEvent[] = [];
  if (!(dtMs > 0)) return events;
  const n = Math.max(1, Math.ceil(dtMs / MAX_SUBSTEP_MS));
  const sub = dtMs / n;
  for (const b of world.state.bodies) {
    b.px = b.x;
    b.py = b.y;
  }
  for (const p of world.state.platforms) {
    p.px = p.x;
    p.py = p.y;
  }
  for (let i = 0; i < n; i += 1) substep(world, sub, events);
  world.state.steps += 1;
  return events;
}

/** A deep copy of the state, plain JSON, for ctx.checkpoint. */
export function saveWorld(world: World): WorldState {
  return JSON.parse(JSON.stringify(world.state)) as WorldState;
}

/** The world's own random number in [0, 1), from its saved seed: for anything generated mid-game. */
export function worldRandom(world: World): number {
  // mulberry32, the same generator as the SDK's createRandom, with its state in the world.
  const state = world.state;
  state.seed = (state.seed + 0x6d2b79f5) >>> 0;
  let t = state.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// ---------------------------------------------------------------------------
// Tiles at run time
// ---------------------------------------------------------------------------

/** The tile type at a cell now. Past the grid: the level's edge (`invisible` for solid edges, `empty` for open). */
export function tileAt(world: World, col: number, row: number): TileType {
  return tileTypeAt(world, col, row);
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
  const { cols, rows } = world.level;
  if (col < 0 || row < 0 || col >= cols || row >= rows) return;
  const index = world.tiles.byName[name];
  if (index === undefined) throw new Error(`platform-kit: no tile type '${name}'`);
  world.state.cells[row * cols + col] = index;
  world.state.crumbling = world.state.crumbling.filter((k) => k.col !== col || k.row !== row);
}

/** setTile over an area of cells: a Thing (a gate's area) or any { col, row, cols, rows }. */
export function fillTiles(world: World, area: { col: number; row: number; cols: number; rows: number }, name: string): void {
  for (let r = area.row; r < area.row + area.rows; r += 1) {
    for (let c = area.col; c < area.col + area.cols; c += 1) setTile(world, c, r, name);
  }
}

/** The cell is inside the grid, empty, and no body or platform overlaps it: a block can go there. */
export function canPlace(world: World, col: number, row: number): boolean {
  const { cols, rows } = world.level;
  if (col < 0 || row < 0 || col >= cols || row >= rows) return false;
  if (tileTypeAt(world, col, row).kind !== 'empty') return false;
  const r = shrink(cellRect(world, col, row));
  if (world.state.bodies.some((b) => b.active && overlapsRect(b, r))) return false;
  return !world.state.platforms.some((p) => p.kind !== 'none' && rectsMeet(p, r));
}

/** Puts cells back as the level had them (regrowing slabs, a level reset); no area: every cell. */
export function restoreTiles(world: World, area?: { col: number; row: number; cols: number; rows: number }): void {
  const { cols, rows } = world.level;
  const a = area ?? { col: 0, row: 0, cols, rows };
  for (let r = Math.max(0, a.row); r < Math.min(rows, a.row + a.rows); r += 1) {
    for (let c = Math.max(0, a.col); c < Math.min(cols, a.col + a.cols); c += 1) world.state.cells[r * cols + c] = world.level.cells[r * cols + c]!;
  }
  world.state.crumbling = world.state.crumbling.filter((k) => k.col < a.col || k.col >= a.col + a.cols || k.row < a.row || k.row >= a.row + a.rows);
}

/** Starts a cell crumbling now, as if stood on (it must have a `crumble` tile type). */
export function crumbleTile(world: World, col: number, row: number): void {
  startCrumble(world, col, row);
}

/** Active bodies whose box overlaps a rectangle: who is on a plate, at the exit, in a gate's way. */
export function bodiesIn(world: World, rect: Rect): Body[] {
  const r = shrink(rect);
  return world.state.bodies.filter((b) => b.active && overlapsRect(b, r));
}

/** Other active bodies within `margin` units of this one's box: a grab's reach, who a flip takes along. */
export function bodiesNear(world: World, body: Body, margin = 1): Body[] {
  const r = { x: body.x - body.w / 2 - margin, y: body.y - body.h / 2 - margin, w: body.w + margin * 2, h: body.h + margin * 2 };
  return world.state.bodies.filter((b) => b !== body && b.active && overlapsRect(b, r));
}

/**
 * The body's box (or `rect`, as if the body were there) overlaps a tile or a
 * solid platform that is solid for this body, by its `solidFor`. Squish checks
 * after a lamp flips; checking a spot before moving a body there.
 */
export function overlapsSolid(world: World, body: Body, rect?: Rect): boolean {
  return solidAt(world, body, rect ?? { x: body.x - body.w / 2, y: body.y - body.h / 2, w: body.w, h: body.h });
}

/**
 * Moves a body by (dx, dy) now, stopping at whatever is solid for it, with no
 * tunnelling. Returns how far it went. For games that place bodies themselves
 * (pushed along by a camera's edge, nudged by a game rule).
 */
export function moveBody(world: World, body: Body, dx: number, dy: number): { x: number; y: number } {
  return moveWithCollision(world, body, dx, dy);
}

// ---------------------------------------------------------------------------
// Inside
// ---------------------------------------------------------------------------

function shrink(r: Rect): Rect {
  return { x: r.x + EPS, y: r.y + EPS, w: Math.max(0, r.w - 2 * EPS), h: Math.max(0, r.h - 2 * EPS) };
}

function rectsMeet(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function overlapsRect(b: Body, r: Rect): boolean {
  return rectsMeet({ x: b.x - b.w / 2, y: b.y - b.h / 2, w: b.w, h: b.h }, r);
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** Builds the kit's own things from level data (see level.ts). */
function buildThing(world: World, thing: Thing): void {
  const t = world.level.tile;
  const p = thing.props;
  const tag = typeof p.tag === 'string' ? p.tag : undefined;
  const left = thing.x - thing.w / 2;
  const top = thing.y - thing.h / 2;
  if (thing.type === 'box') {
    addBox(world, { id: thing.id, x: thing.x, y: thing.y, w: thing.w, h: thing.h, mass: num(p.mass, 1), ...(tag ? { tag } : {}) });
  } else if (thing.type === 'platform') {
    let path: { x: number; y: number }[] = [];
    if (typeof p.path === 'string') path = (parsePath(p.path) ?? []).map((v) => ({ x: v.x * t, y: v.y * t }));
    else if (typeof p.dx === 'number' || typeof p.dy === 'number') path = [{ x: num(p.dx, 0) * t, y: num(p.dy, 0) * t }];
    const kind = typeof p.kind === 'string' ? (p.kind as PlatformKind) : 'solid';
    const look = p.look === 'block' || p.look === 'none' || p.look === 'platform' ? p.look : 'platform';
    addPlatform(world, {
      id: thing.id,
      x: left,
      y: top,
      w: thing.w,
      h: thing.h,
      path,
      ...(typeof p.speed === 'number' ? { speed: p.speed } : {}),
      ...(typeof p.wait === 'number' ? { waitMs: p.wait } : {}),
      loop: p.loop === true,
      running: p.running !== false,
      kind,
      hazard: p.hazard === true,
      onBlock: p.onBlock === 'crush' ? 'crush' : 'stop',
      look,
      ...(tag ? { tag } : {}),
    });
  } else if (thing.type === 'zone') {
    addZone(world, {
      id: thing.id,
      x: left,
      y: top,
      w: thing.w,
      h: thing.h,
      flowX: num(p.flowX, 0),
      flowY: num(p.flowY, 0),
      pull: num(p.pull, 0),
      gravity: num(p.gravity, 1),
      drag: num(p.drag, 0),
      liquid: p.liquid === true,
      hazard: p.hazard === true,
      rise: num(p.rise, 0),
      ...(typeof p.riseTo === 'number' ? { riseTo: p.riseTo * t } : {}),
      look: (typeof p.look === 'string' ? p.look : 'none') as ZoneLook,
      ...(tag ? { tag } : {}),
    });
  }
}
