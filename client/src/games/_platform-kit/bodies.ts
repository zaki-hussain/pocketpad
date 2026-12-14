// Bodies: players, pushable boxes and anything else that moves and collides.
// A body is an axis-aligned box with its own gravity direction, running and
// jumping in that direction's frame, and contact flags the world step fills in.
// All plain data, inside world.state.bodies.
//
// Used by: every group P game.
//
//   const me = addBody(world, { id: player.id, x: spawn.x, y: spawn.y });
//   // each update, before stepWorld (readPad in pad.ts does these three):
//   me.move = stick.x;                  // -1..1 along the ground
//   if (pressedJump) requestJump(me);   // buffered, with coyote time
//   me.jumpHeld = jumpHeld;             // let go early: a lower jump
//   // after stepWorld:
//   me.ground; me.wall; me.touches; me.contacts; me.hazard; me.submerged;
//   me.wall === me.facing                // blocked ahead (an auto-runner stuck on a block)
//
//   flipGravity(me);                    // flip-run: floor <-> ceiling, keeps its speed
//   launch(me, 900, 300);               // bounce-ball's charged jump, swing-rush's fling
//   addForce(me, 0, -1800);             // bubble-dive's thrust, one step's worth
//   addBox(world, { id: 'crate', x, y, mass: 2 });   // weighs two players
//   addBody(world, { id, x, y, control: 'free', tune: { gravity: 0 } });   // balloon-drift: the game sets vx, vy
//
// Directions. Each body's gravity points one of four ways. "Up" for a jump is
// always away from its gravity. The run axis (`move`, `vx` or `vy`, `facing`,
// `wall`) is x for up or down gravity and y for left or right gravity, positive
// to the right or downwards in both cases, so flipping between floor and
// ceiling never reverses which way a runner goes.
//
// Positions: a body's x, y is the centre of its box; w, h its full size in
// world axes (the box does not turn with gravity: keep it square when gravity
// turns sideways).

import type { Rect, Vec2 } from '../../sdk/helpers.ts';
import { AIR_LONG, gravityAngle, opposite } from './physics.ts';
import { BODY_SIZE } from './tuning.ts';
import type { Tuning } from './tuning.ts';
import type { World } from './world.ts';

export type Dir = 'down' | 'up' | 'left' | 'right';
/** A side of a box, in world terms: 'bottom' is the feet only while gravity points down. */
export type Side = 'top' | 'bottom' | 'left' | 'right';

/**
 *   run   the kit runs and jumps it from `move`, `jumpHeld`, requestJump
 *   free  the game owns its velocity (sets vx, vy, or adds forces); the kit
 *         still applies gravity (tune.gravity, 0 for none), zones, drag and
 *         caps, and moves it against tiles, platforms and bodies
 */
export type BodyControl = 'run' | 'free';

/** Something a body pressed against this step: what stopped it, on which of its sides. */
export interface Touch {
  side: Side;
  what: 'tile' | 'platform' | 'body';
  /** A tile's type name, and its cell; '' and -1 otherwise. */
  tile: string;
  col: number;
  row: number;
  /** A platform's or body's id; null for a tile. */
  id: string | null;
}

/**
 *   player  drawn as its player's avatar (the body id is the player id)
 *   box     pushable, stand-on-able, drawn as a crate
 *   other   collides like a player, drawn by the game (a bird, a rolling rock)
 */
export type BodyKind = 'player' | 'box' | 'other';

/**
 * How two bodies meet (the world's `contact` hook, or `tuning.bodyContact`):
 *   none   pass through each other; still listed in `contacts`
 *   soft   overlap allowed, they drift apart sideways (the lobby bump)
 *   stand  soft from the side, but one can land on and ride the other
 *   solid  never overlap: block, carry, and push when pushable
 * A box meets anything as `solid` unless the `contact` hook says otherwise.
 */
export type ContactMode = 'none' | 'soft' | 'stand' | 'solid';

export interface BodyDef {
  id: string;
  /** Centre. */
  x: number;
  y: number;
  /** Default BODY_SIZE, or one tile for a box. */
  w?: number;
  h?: number;
  /** Default 'player'. */
  kind?: BodyKind;
  /** Default 'run'. */
  control?: BodyControl;
  /** The game's label for its hooks: a colour id, a role ('heavy'). The kit never reads it. */
  tag?: string;
  /** Default 'down'. */
  gravity?: Dir;
  /** For pushing, soft contact and links. Default 1. */
  mass?: number;
  /** Others can push it along. Default: boxes yes, the rest no. */
  pushable?: boolean;
  /** Per-body tuning on top of the world's. */
  tune?: Partial<Tuning>;
  facing?: 1 | -1;
}

export interface Body {
  readonly id: string;
  kind: BodyKind;
  tag: string;

  // --- Where it is ---------------------------------------------------------
  /** Centre, world units. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Velocity, units/s. */
  vx: number;
  vy: number;
  /** Position at the start of the last step: render at lerp(prev, now, alpha). */
  px: number;
  py: number;

  // --- What it is ----------------------------------------------------------
  control: BodyControl;
  gravity: Dir;
  mass: number;
  pushable: boolean;
  /**
   * Held where it is (an anchor, a gripping climber): no gravity, no control,
   * links treat it as immovable. Still carried by what it stands on, and by
   * `attachedTo`.
   */
  pinned: boolean;
  /** A platform id: the body moves with that platform whatever else happens (a hook on a wire). Null: none. */
  attachedTo: string | null;
  /** False: the world skips it entirely (knocked out, waiting). It stays in the list. */
  active: boolean;
  tune: Partial<Tuning> | null;

  // --- Control: the game writes these each update --------------------------
  /** -1..1 along the run axis. */
  move: number;
  /** The jump button is down. Let go while rising: the jump is cut short. */
  jumpHeld: boolean;
  /** Drop down through one-way tiles and platforms while true. */
  drop: boolean;
  /** Ms a pressed jump keeps waiting for the ground; -1 just after requestJump, until the next step. */
  jumpBuffer: number;

  // --- Contact: the step writes these --------------------------------------
  /** Standing on something, in its own gravity's direction. */
  ground: boolean;
  /** Its head touched something this step. */
  ceiling: boolean;
  /** A wall against it along the run axis: -1 before it, 1 after it, 0 none. */
  wall: -1 | 0 | 1;
  /** What it stands on: a tile, a platform or another body; null in the air. */
  support: 'tile' | 'platform' | 'body' | null;
  /** The platform's or body's id when `support` is one; else null. */
  supportId: string | null;
  /** Ms since it last stood on something (coyote time); 0 on the ground. */
  airMs: number;
  /** Ms since it last touched a wall, and which side (wall-jump coyote). */
  wallMs: number;
  wallSide: -1 | 0 | 1;
  /** Rising from its own jump, so letting go cuts it. */
  rising: boolean;
  /** Ms left of the wall-jump lock on the stick. */
  lockMs: number;
  /** Everything it pressed against this step: tiles with their names, platforms, bodies; each with the side. */
  touches: Touch[];
  /** Ids of bodies touching or overlapping it this step, whatever their contact mode. */
  contacts: string[];
  /** Ids of zones its centre is in. */
  zones: string[];
  /** Share of its box below the surface of a liquid zone, 0..1. */
  submerged: number;
  /** Touching a hazard tile or zone this step. */
  hazard: boolean;
  /** Wholly outside the level's grid. */
  outside: boolean;
  /**
   * A link holds it: a taut rope, a rod, a spring. In the air it then swings
   * freely: plain gravity (no fallGravity) and no air braking.
   */
  tethered: boolean;
  /** Which way it last ran along the run axis, for drawing. */
  facing: 1 | -1;

  // --- For drawing ---------------------------------------------------------
  /** World time of the last landing and its speed, for squash. */
  landedAt: number;
  landSpeed: number;
  /** World time of the last jump, for stretch. */
  jumpedAt: number;
  /** Radians the avatar is turned, easing towards its gravity's angle (0 down, PI up). */
  angle: number;

  // --- Accumulated for this step ------------------------------------------
  /** Extra acceleration added by addForce, units/s², cleared after each step. */
  ax: number;
  ay: number;
}

/** Adds a body to the world and returns it. Ids are unique across bodies. */
export function addBody(world: World, def: BodyDef): Body {
  if (world.state.bodies.some((b) => b.id === def.id)) throw new Error(`platform-kit: a body '${def.id}' already exists`);
  const kind = def.kind ?? 'player';
  const size = kind === 'box' ? world.level.tile : BODY_SIZE;
  const gravity = def.gravity ?? 'down';
  const b: Body = {
    id: def.id,
    kind,
    tag: def.tag ?? '',
    x: def.x,
    y: def.y,
    w: def.w ?? size,
    h: def.h ?? size,
    vx: 0,
    vy: 0,
    px: def.x,
    py: def.y,
    control: def.control ?? 'run',
    gravity,
    mass: def.mass ?? 1,
    pushable: def.pushable ?? kind === 'box',
    pinned: false,
    attachedTo: null,
    active: true,
    tune: def.tune ? { ...def.tune } : null,
    move: 0,
    jumpHeld: false,
    drop: false,
    jumpBuffer: 0,
    ground: false,
    ceiling: false,
    wall: 0,
    support: null,
    supportId: null,
    airMs: AIR_LONG,
    wallMs: AIR_LONG,
    wallSide: 0,
    rising: false,
    lockMs: 0,
    touches: [],
    contacts: [],
    zones: [],
    submerged: 0,
    hazard: false,
    outside: false,
    tethered: false,
    facing: def.facing ?? 1,
    landedAt: -1e9,
    landSpeed: 0,
    jumpedAt: -1e9,
    angle: gravityAngle(gravity),
    ax: 0,
    ay: 0,
  };
  world.state.bodies.push(b);
  return b;
}

/** A pushable box: addBody with kind 'box', one tile square unless sized. */
export function addBox(world: World, def: Omit<BodyDef, 'kind'>): Body {
  return addBody(world, { ...def, kind: 'box' });
}

/** Removes a body (a kicked player) and every link to it. */
export function removeBody(world: World, id: string): void {
  const state = world.state;
  state.bodies = state.bodies.filter((b) => b.id !== id);
  state.links = state.links.filter((l) => l.a !== id && l.b !== id);
  for (const b of state.bodies) {
    if (b.supportId === id) {
      b.support = null;
      b.supportId = null;
    }
    b.contacts = b.contacts.filter((c) => c !== id);
  }
}

export function getBody(world: World, id: string): Body | undefined {
  return world.state.bodies.find((b) => b.id === id);
}

/** A jump press: jumps now if it can (ground, coyote time, a wall with wall jumps on), or as soon as it can within the buffer. */
export function requestJump(body: Body): void {
  body.jumpBuffer = -1;
}

/**
 * Sets the velocity in the body's own frame: `up` away from its gravity,
 * `along` the run axis. It leaves the ground, and letting go of jump does not
 * cut it. A charged jump, a spring, a fling off a rope.
 */
export function launch(body: Body, up: number, along = 0): void {
  const g = gravityVector(body.gravity);
  // Up is -g; along is +x for up or down gravity, +y for left or right.
  if (g.x === 0) {
    body.vy = -g.y * up;
    body.vx = along;
  } else {
    body.vx = -g.x * up;
    body.vy = along;
  }
  body.ground = false;
  body.support = null;
  body.supportId = null;
  body.rising = false;
  body.airMs = AIR_LONG;
  body.jumpBuffer = 0;
}

/** Points the body's gravity one way. It keeps its speed and leaves the ground. */
export function setGravity(body: Body, dir: Dir): void {
  if (body.gravity === dir) return;
  body.gravity = dir;
  body.ground = false;
  body.support = null;
  body.supportId = null;
  body.rising = false;
  body.airMs = AIR_LONG;
}

/** Turns the body's gravity around: down <-> up, left <-> right. */
export function flipGravity(body: Body): void {
  setGravity(body, opposite(body.gravity));
}

/** Adds an acceleration (units/s², world axes) for the next step only: magnets, thrust, a game's own wind. */
export function addForce(body: Body, ax: number, ay: number): void {
  body.ax += ax;
  body.ay += ay;
}

/** Moves a body at once, stopped, with nothing to interpolate from (a respawn). */
export function teleport(body: Body, x: number, y: number): void {
  body.x = x;
  body.y = y;
  body.px = x;
  body.py = y;
  body.vx = 0;
  body.vy = 0;
  body.ground = false;
  body.support = null;
  body.supportId = null;
  body.rising = false;
  body.airMs = AIR_LONG;
}

/** The body's box, top-left based. */
export function bodyRect(body: Body): Rect {
  return { x: body.x - body.w / 2, y: body.y - body.h / 2, w: body.w, h: body.h };
}

/** The body's box overlaps a rectangle (a pickup, a plate, a bird). */
export function overlaps(body: Body, rect: Rect): boolean {
  return (
    body.x - body.w / 2 < rect.x + rect.w &&
    body.x + body.w / 2 > rect.x &&
    body.y - body.h / 2 < rect.y + rect.h &&
    body.y + body.h / 2 > rect.y
  );
}

/** Unit vector of a gravity direction. */
export function gravityVector(dir: Dir): Vec2 {
  return dir === 'down' ? { x: 0, y: 1 } : dir === 'up' ? { x: 0, y: -1 } : dir === 'left' ? { x: -1, y: 0 } : { x: 1, y: 0 };
}

/** A tuning value for this body: its own `tune` first, then the world's. */
export function tuned<K extends keyof Tuning>(world: World, body: Body, key: K): Tuning[K] {
  const own = body.tune?.[key];
  return own === undefined ? world.state.tuning[key] : (own as Tuning[K]);
}
