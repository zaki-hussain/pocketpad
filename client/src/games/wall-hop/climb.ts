// Wall Hop's rules on top of the platform kit: clinging, sliding and hopping
// across the shaft, the knock from spikes and sliders, gems, markers, and the
// lava that rises below and chases the leader. No ctx: the host feeds it taps
// and steps it on the game clock, and hears back through the events it returns,
// so the rules can be built, stepped and tested headlessly.
//
// Everyone climbs one world and passes through everyone else (the kit's
// `bodyContact: 'none'`); the TV shows that one shaft in several copies, each
// with its own climbers (host.ts). A climber's `copy` only matters for drawing.

import type { PlayerId } from '../../../../shared/protocol.ts';
import {
  addBody,
  addZone,
  createWorld,
  getBody,
  getZone,
  launch,
  makeTileset,
  overlaps,
  parseLevel,
  removeBody,
  saveWorld,
  stepWorld,
  thingsOf,
} from '../_platform-kit/index.ts';
import type { Body, Level, LevelSource, Tuning, World, Zone } from '../_platform-kit/index.ts';
import { FLOOR_ROWS, TILE_PX, WALL_HOP_TILES } from './pieces.ts';
import { MARKER_PX, PX_PER_M } from './shaft.ts';

// ---------------------------------------------------------------------------
// Tuning. World units (stage pixels at zoom 1), seconds as ms where marked.
// ---------------------------------------------------------------------------

/** The climber's box. The avatar is drawn bigger (BODY_DRAW). */
export const BODY_W = 44;
export const BODY_H = 56;
/** Avatar size as a multiple of the box's larger side (the kit's sizing): about 92 px. */
export const BODY_DRAW = 1.64;
/** The avatar as drawn, in world units (stage pixels at zoom 1). */
export const AVATAR_PX = BODY_DRAW * Math.max(BODY_W, BODY_H);
export const GRAVITY = 2600;
export const MAX_FALL = 1100;
/** A hop: across and up. Across seven tiles it takes about 0.30 s and gains about 130 (2.7 tiles). */
export const HOP_ACROSS = 960;
export const HOP_UP = 900;
/** A climber holds a wall this long after landing before it can hop again. */
export const STICK_MS = 100;
/** A tap this long before landing still hops, as soon as the stick allows. */
export const TAP_BUFFER_MS = 150;
/** How fast a climber slides down rock, and down slick stone. */
export const WALL_SLIDE = 70;
export const SLICK_SLIDE = 420;
/** Spikes or a slider: thrown back across the shaft, dazed (no hops), then safe from spikes for a moment. */
export const KNOCK_ACROSS = 700;
export const KNOCK_UP = 200;
export const DAZED_MS = 400;
export const SAFE_MS = 1000;
/** The lava starts this far below the floor's top (at the bottom of the floor's rock) and waits this long. */
export const LAVA_BELOW = FLOOR_ROWS * TILE_PX;
export const LAVA_WAIT_MS = 2000;
export const LAVA_BASE = 60;
export const LAVA_ACCEL = 3.6;
export const LAVA_MAX = 380;
/** The lava is never further than this below the highest climber's feet (four hops)... */
export const LAVA_REACH = 520;
/** ...closing any extra gap at this many times the gap per second. */
export const SURGE_RATE = 3;
/** The surge is shown (glow, sound) once the gap is this much past the reach. */
export const SURGE_SHOWS = 60;
/** Out once the feet are this far into the lava. */
export const LAVA_GRACE = 14;
/** A gem's pick-up square, half its side. */
export const GEM_REACH = 18;

/** How fast the lava rises on its own, `ms` into the round (units/s). */
export function lavaSpeed(ms: number): number {
  if (ms < LAVA_WAIT_MS) return 0;
  return Math.min(LAVA_MAX, LAVA_BASE + (LAVA_ACCEL * ms) / 1000);
}

/** The lava's speed: its own, or faster while it is more than LAVA_REACH below the leader. Still during the wait, however far ahead the leader is. */
export function lavaRise(ms: number, gap: number): number {
  if (ms < LAVA_WAIT_MS) return 0;
  const own = lavaSpeed(ms);
  return gap > LAVA_REACH ? own + (gap - LAVA_REACH) * SURGE_RATE : own;
}

/** The kit's feel for Wall Hop: wall slides on, every jump full height, the stick sets the speed across at once. */
export const CLIMB_TUNING: Partial<Tuning> = {
  gravity: GRAVITY,
  fallGravity: 1,
  maxFall: MAX_FALL,
  jumpSpeed: HOP_UP,
  jumpCut: 1,
  coyoteMs: 0,
  jumpBufferMs: 0,
  runSpeed: HOP_ACROSS,
  runAccel: 100_000,
  runDecel: 100_000,
  airAccel: 100_000,
  airDecel: 0,
  wallJump: true,
  wallSlide: WALL_SLIDE,
  wallJumpLockMs: 0,
  bodyContact: 'none',
};

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** Where a player stands at the start, in their copy: left wall, right wall, middle. */
export type Slot = 0 | 1 | 2;

export interface Seat {
  id: PlayerId;
  /** Which copy of the shaft the TV shows them in. */
  copy: number;
  slot: Slot;
}

export interface Climber {
  readonly id: PlayerId;
  copy: number;
  slot: Slot;
  out: boolean;
  /** World ms when the lava took them. */
  outAt: number;
  /** Feet above the floor's top, now and at best, world units. */
  height: number;
  best: number;
  /** Markers reached this round (one each 10 m), gems taken, knocks, hops. */
  markers: number;
  gems: number;
  hits: number;
  hops: number;
  /** World ms of a tap still waiting to become a hop; null: none. */
  tapAt: number | null;
  /** World ms it caught the wall or ledge it is on; null in the air. */
  holdAt: number | null;
  /** Which way it is travelling across. */
  dir: 1 | -1;
  dazedUntil: number;
  safeUntil: number;
  /** World ms of its last knock, for drawing. */
  hurtAt: number;
}

export interface Gem {
  id: string;
  x: number;
  y: number;
  takenBy: PlayerId | null;
  takenAt: number;
}

export type ClimbEvent =
  | { type: 'hop'; id: PlayerId }
  | { type: 'hold'; id: PlayerId; on: 'wall' | 'ledge' }
  | { type: 'hurt'; id: PlayerId }
  | { type: 'gem'; id: PlayerId; gem: string }
  | { type: 'marker'; id: PlayerId; markers: number }
  | { type: 'out'; id: PlayerId }
  | { type: 'surge'; on: boolean };

export interface Climb {
  readonly world: World;
  readonly level: Level;
  /** In seat order. */
  readonly climbers: Map<PlayerId, Climber>;
  readonly gems: Gem[];
  /** World y of the floor's top: heights are measured from here. */
  readonly floorTop: number;
  /** The lava is chasing a leader. */
  surging: boolean;
  /** The lava does not move (the tests' piece climbs). */
  lavaOn: boolean;
}

export const LAVA_ID = 'lava';

/** Start spots by slot: against the left wall, against the right wall, the middle. */
function startX(level: Level, slot: Slot): number {
  if (slot === 0) return TILE_PX + BODY_W / 2;
  if (slot === 1) return level.width - TILE_PX - BODY_W / 2;
  return level.width / 2;
}

export function createClimb(source: LevelSource, seats: readonly Seat[], options: { lava?: boolean } = {}): Climb {
  const level = parseLevel(source, makeTileset(WALL_HOP_TILES));
  const world = createWorld(level, { tuning: CLIMB_TUNING, things: true });
  // The start spots stand on the floor: their cells' bottom is its top.
  const spawn = thingsOf(level, 'spawn')[0];
  const floorTop = spawn ? spawn.y + spawn.h / 2 : level.height - TILE_PX;
  const climbers = new Map<PlayerId, Climber>();
  for (const seat of seats) {
    const x = startX(level, seat.slot);
    addBody(world, { id: seat.id, x, y: floorTop - BODY_H / 2, w: BODY_W, h: BODY_H, facing: x < level.width / 2 ? 1 : -1 });
    climbers.set(seat.id, {
      id: seat.id,
      copy: seat.copy,
      slot: seat.slot,
      out: false,
      outAt: 0,
      height: 0,
      best: 0,
      markers: 0,
      gems: 0,
      hits: 0,
      hops: 0,
      tapAt: null,
      // Standing on the floor from the start, so the first tap hops at once.
      holdAt: -STICK_MS,
      dir: x < level.width / 2 ? 1 : -1,
      dazedUntil: 0,
      safeUntil: 0,
      hurtAt: -1e9,
    });
  }
  const gems = thingsOf(level, 'gem').map((t) => ({ id: t.id, x: t.x, y: t.y, takenBy: null, takenAt: 0 }));
  addZone(world, { id: LAVA_ID, x: 0, y: floorTop + LAVA_BELOW, w: level.width, h: 6 * TILE_PX, rise: 0, look: 'none' });
  return { world, level, climbers, gems, floorTop, surging: false, lavaOn: options.lava ?? true };
}

/** An independent copy of a climb as it is now: the tests' search tries several futures from one moment. */
export function cloneClimb(climb: Climb): Climb {
  const world = createWorld(climb.level, { state: saveWorld(climb.world) });
  const climbers = new Map<PlayerId, Climber>();
  for (const [id, c] of climb.climbers) climbers.set(id, { ...c });
  return { ...climb, world, climbers, gems: climb.gems.map((g) => ({ ...g })) };
}

export function bodyOf(climb: Climb, id: PlayerId): Body | undefined {
  return getBody(climb.world, id);
}

export function lavaZone(climb: Climb): Zone {
  return getZone(climb.world, LAVA_ID)!;
}

/** World y of the lava's surface. */
export function lavaTop(climb: Climb): number {
  return lavaZone(climb).y;
}

export function climbing(climb: Climb): Climber[] {
  return [...climb.climbers.values()].filter((c) => !c.out);
}

/** Metres, whole, from world units above the floor. */
export function metres(height: number): number {
  return Math.max(0, Math.floor(height / PX_PER_M));
}

/** A tap from the phone: a hop now, or as soon as one is allowed within TAP_BUFFER_MS. */
export function tap(climb: Climb, id: PlayerId): void {
  const c = climb.climbers.get(id);
  if (!c || c.out) return;
  c.tapAt = climb.world.state.time;
}

/** A kicked player: gone from the shaft at once. */
export function removeClimber(climb: Climb, id: PlayerId): void {
  if (!climb.climbers.has(id)) return;
  climb.climbers.delete(id);
  removeBody(climb.world, id);
}

function touchesSlick(climb: Climb, body: Body): boolean {
  const { types, byName } = climb.world.tiles;
  return body.touches.some((t) => t.what === 'tile' && (t.side === 'left' || t.side === 'right') && types[byName[t.tile] ?? 0]?.tag === 'slick');
}

function hop(climb: Climb, c: Climber, body: Body, events: ClimbEvent[]): void {
  const onWall = !body.ground && body.wall !== 0;
  const dir: 1 | -1 = onWall ? (body.wall === 1 ? -1 : 1) : body.x < climb.level.width / 2 ? 1 : -1;
  body.tune = null;
  launch(body, HOP_UP, dir * HOP_ACROSS);
  body.move = dir;
  body.facing = dir;
  c.dir = dir;
  c.tapAt = null;
  c.holdAt = null;
  c.hops += 1;
  events.push({ type: 'hop', id: c.id });
}

function knock(climb: Climb, c: Climber, body: Body, now: number, events: ClimbEvent[]): void {
  const dir: 1 | -1 = body.x < climb.level.width / 2 ? 1 : -1;
  body.tune = null;
  launch(body, KNOCK_UP, dir * KNOCK_ACROSS);
  body.move = (dir * KNOCK_ACROSS) / HOP_ACROSS;
  body.facing = dir;
  c.dir = dir;
  c.dazedUntil = now + DAZED_MS;
  c.safeUntil = now + SAFE_MS;
  c.hurtAt = now;
  c.hits += 1;
  c.tapAt = null;
  c.holdAt = null;
  events.push({ type: 'hurt', id: c.id });
}

/** One step of the round: taps become hops, the lava rises, the kit moves everything, then the rules. */
export function stepClimb(climb: Climb, dtMs: number): ClimbEvent[] {
  const { world } = climb;
  const events: ClimbEvent[] = [];
  const now = world.state.time;

  // --- Before the kit's step: control ---
  for (const c of climb.climbers.values()) {
    const body = getBody(world, c.id);
    if (!body || c.out) continue;
    const onWall = !body.ground && body.wall !== 0;
    // A tap waits up to TAP_BUFFER_MS in the air; one made that long before a landing hops once the stick allows.
    if (c.tapAt !== null) {
      const holding = (onWall || body.ground) && c.holdAt !== null;
      if (holding ? c.tapAt < c.holdAt! - TAP_BUFFER_MS : now - c.tapAt > TAP_BUFFER_MS) c.tapAt = null;
    }
    if (now < c.dazedUntil) {
      c.tapAt = null;
      body.move = (c.dir * KNOCK_ACROSS) / HOP_ACROSS;
      continue;
    }
    const held = (onWall || body.ground) && c.holdAt !== null && now - c.holdAt >= STICK_MS;
    if (c.tapAt !== null && held) {
      hop(climb, c, body, events);
    } else if (onWall) {
      // Press into the wall so the kit slides the climber down it.
      body.move = body.wall;
      body.tune = { wallSlide: touchesSlick(climb, body) ? SLICK_SLIDE : WALL_SLIDE };
    } else if (body.ground || c.holdAt !== null) {
      // Standing (or at the start, before the kit has found the floor).
      body.move = 0;
    } else {
      body.move = c.dir;
    }
  }

  // --- The lava: its own pace, or chasing the leader ---
  const lava = lavaZone(climb);
  const alive = climbing(climb);
  if (climb.lavaOn && alive.length > 0) {
    const leaderFeet = Math.min(...alive.map((c) => {
      const b = getBody(world, c.id)!;
      return b.y + b.h / 2;
    }));
    const gap = lava.y - leaderFeet;
    lava.rise = lavaRise(now, gap);
    // A little hysteresis, so a leader hovering at the reach does not flicker it on and off. No surge while it waits.
    const surging = now >= LAVA_WAIT_MS && (climb.surging ? gap > LAVA_REACH : gap > LAVA_REACH + SURGE_SHOWS);
    if (surging !== climb.surging) {
      climb.surging = surging;
      events.push({ type: 'surge', on: surging });
    }
  } else {
    lava.rise = 0;
  }

  stepWorld(world, dtMs);
  const after = world.state.time;

  // --- After: holds, knocks, gems, markers, the lava ---
  for (const c of climb.climbers.values()) {
    const body = getBody(world, c.id);
    if (!body || c.out) continue;
    const onWall = !body.ground && body.wall !== 0;
    if ((onWall || body.ground) && c.holdAt === null) {
      c.holdAt = after;
      events.push({ type: 'hold', id: c.id, on: body.ground ? 'ledge' : 'wall' });
    } else if (!onWall && !body.ground) {
      c.holdAt = null;
    }
    if (body.hazard && after >= c.safeUntil) knock(climb, c, body, after, events);

    for (const gem of climb.gems) {
      if (gem.takenBy !== null) continue;
      if (!overlaps(body, { x: gem.x - GEM_REACH, y: gem.y - GEM_REACH, w: GEM_REACH * 2, h: GEM_REACH * 2 })) continue;
      gem.takenBy = c.id;
      gem.takenAt = after;
      c.gems += 1;
      events.push({ type: 'gem', id: c.id, gem: gem.id });
    }

    c.height = climb.floorTop - (body.y + body.h / 2);
    if (c.height > c.best) {
      c.best = c.height;
      const markers = Math.floor(c.best / MARKER_PX);
      if (markers > c.markers) {
        c.markers = markers;
        events.push({ type: 'marker', id: c.id, markers });
      }
    }

    if (body.y + body.h / 2 > lava.y + LAVA_GRACE) {
      c.out = true;
      c.outAt = after;
      c.tapAt = null;
      body.active = false;
      events.push({ type: 'out', id: c.id });
    }
  }
  return events;
}
