// One round of Swing Rush on the platform kit: the course, the acrobats'
// bodies, their ropes, the camera and its curtain, the net and the stars. No
// ctx: the host feeds it who is holding, steps it once per update, and hears
// back through the events it returns. Tested directly.
//
// The kit does the physics (gravity, tiles, the rope, movers, the scrolling
// camera and its edges). This file adds Swing Rush's own rules on top: which
// ring a hold grabs, the speed a grab and a great let-go add, running on a
// pedestal, the net's bounce, the curtain's flick, hearts, and stars.

import type { PlayerId } from '../../../../shared/protocol.ts';
import { STEP_MS, approach } from '../../sdk/helpers.ts';
import {
  addBody,
  addLink,
  cameraBounds,
  createCamera,
  createWorld,
  getBody,
  getLink,
  getPlatform,
  holdInView,
  makeTileset,
  moveBody,
  overlaps,
  parseLevel,
  removeBody,
  removeLink,
  stepWorld,
  thingsOf,
  tileAt,
  updateCamera,
} from '../_platform-kit/index.ts';
import type { Body, CameraState, Level, LevelSource, World } from '../_platform-kit/index.ts';
import { RING_TAG, SWING_TILES, courseSource, startOrder } from './course.ts';
import {
  BODY_SIZE,
  CAMERA_ACCEL,
  CAMERA_LEAD,
  CAMERA_MAX,
  CAMERA_START,
  CAMERA_WAIT_MS,
  CATCH_MS,
  CLIMB_SPEED,
  CURTAIN_CHASE,
  CURTAIN_CLEAR,
  CURTAIN_DOWN_ABOVE,
  CURTAIN_FLICK,
  CURTAIN_LIFT,
  CURTAIN_WIDTH,
  GRAB_KICK,
  GRAVITY,
  GREAT_BOOST,
  HEARTS,
  MAX_FALL,
  NET_BOUNCE,
  NET_PUSH,
  NET_Y,
  REEL_SPEED,
  REGRAB_MS,
  ROPE_MAX,
  ROPE_MIN,
  RUN_EASE,
  RUN_SPEED,
  SAFE_MS,
  STAR_SIZE,
  TOP_SPEED,
  chooseRing,
  kickOff,
  isGreatRelease,
  speedUp,
  swingFrom,
} from './rules.ts';

/** Players line up this far apart on the start line, or closer to fit. */
export const START_GAP = 100;

/** How long a flyer's streak lasts behind it. */
export const TRAIL_MS = 420;

export interface Ring {
  id: string;
  /** Where it hangs now (movers carry theirs). */
  x: number;
  y: number;
  /** The mover it rides, or null for a fixed ring. */
  mover: string | null;
}

export interface Star {
  id: string;
  x: number;
  y: number;
}

export type Cause = 'net' | 'curtain';

export interface Acrobat {
  readonly id: PlayerId;
  hearts: number;
  out: boolean;
  /** Run time it went out, and where and how fast, for its tumble. */
  outAt: number;
  outX: number;
  outY: number;
  outVx: number;
  /** Place in this round, given when out (the survivors' is set by the host). */
  place: number;
  cause: Cause | null;
  /** Safe until this run time after a lost heart. */
  safeUntil: number;
  hitAt: number;
  /** The last step the curtain held it. */
  caughtAt: number;
  /** The ring it holds, and since when; null when holding none. */
  ring: string | null;
  heldSince: number;
  /** The last ring it grabbed: only a new ring adds speed. */
  lastRing: string | null;
  /** Its last let-go, until it grabs again, lands, or the net or the curtain sends it on: for regrabs and the flight's length. */
  letGo: { ring: string; at: number; x: number } | null;
  /** Has moved: it stands still on the start pedestal until it holds or the camera goes. */
  started: boolean;
  /** Stars it has flown through this round. */
  stars: Set<string>;
  roundStars: number;
  greats: number;
  /** Longest flight this round, world units. */
  longest: number;
  greatAt: number;
  /** Where it has been while flying, newest first. */
  trail: { x: number; y: number; at: number }[];
}

export interface Run {
  readonly seed: number;
  readonly level: Level;
  readonly world: World;
  readonly camera: CameraState;
  readonly acrobats: Map<PlayerId, Acrobat>;
  readonly rings: Ring[];
  readonly stars: Star[];
  /** Ms since the round began. */
  time: number;
  cameraGoing: boolean;
  /** The curtain's leading edge in the world, now and a step ago (for drawing between steps). */
  curtain: number;
  curtainWas: number;
  /** After the round: nothing costs a heart or scores; everyone just plays on. */
  calm: boolean;
}

export type RunEvent =
  | { type: 'grab'; id: PlayerId; ring: string }
  | { type: 'letgo'; id: PlayerId; great: boolean }
  | { type: 'star'; id: PlayerId; star: string }
  /** Lost a heart and is still in. */
  | { type: 'heart'; id: PlayerId; cause: Cause }
  /** Hit the net or the curtain while safe: no cost. */
  | { type: 'bounce'; id: PlayerId; cause: Cause }
  | { type: 'out'; id: PlayerId; cause: Cause; place: number };

const ropeId = (id: PlayerId): string => `rope:${id}`;

/**
 * Builds a round: the course from `seed` (or one given, for tests), and the
 * players lined up on the start pedestal in an order drawn from the seed.
 */
export function createRun(seed: number, players: readonly PlayerId[], course: LevelSource = courseSource(seed)): Run {
  const level = parseLevel(course, makeTileset(SWING_TILES));
  const world = createWorld(level, {
    seed,
    tuning: { gravity: GRAVITY, fallGravity: 1, maxFall: MAX_FALL, maxSpeed: TOP_SPEED, bodyContact: 'none' },
  });
  const rings: Ring[] = thingsOf(level, 'ring').map((t) => ({ id: t.id, x: t.x, y: t.y, mover: null }));
  for (const p of world.state.platforms) {
    if (p.tag === RING_TAG) rings.push({ id: p.id, x: p.x + p.w / 2, y: p.y + p.h / 2, mover: p.id });
  }
  const stars: Star[] = thingsOf(level, 'star').map((t) => ({ id: t.id, x: t.x, y: t.y }));
  const acrobats = new Map<PlayerId, Acrobat>();
  startOrder(seed, players).forEach((id, i) => {
    const spot = startSpot(level, i, players.length);
    addBody(world, { id, x: spot.x, y: spot.y, w: BODY_SIZE, h: BODY_SIZE, control: 'free', facing: 1 });
    acrobats.set(id, newAcrobat(id));
  });
  const camera = createCamera(world, { mode: 'scroll', axis: 'x', dir: 1, speed: 0, accel: 0, maxSpeed: CAMERA_MAX, lead: CAMERA_LEAD });
  const curtain = cameraBounds(camera).x + CURTAIN_WIDTH;
  return { seed, level, world, camera, acrobats, rings, stars, time: 0, cameraGoing: false, curtain, curtainWas: curtain, calm: false };
}

/**
 * Where the `i`th in line stands, front first: spread along the start line,
 * START_GAP apart (closer when it can't fit everyone), so name tags don't overlap.
 */
export function startSpot(level: Level, i: number, count: number): { x: number; y: number } {
  const line = thingsOf(level, 'start')[0]!;
  const room = line.w - BODY_SIZE;
  const gap = count > 1 ? Math.min(START_GAP, room / (count - 1)) : 0;
  return { x: line.x + line.w / 2 - BODY_SIZE / 2 - i * gap, y: line.y };
}

function newAcrobat(id: PlayerId): Acrobat {
  return {
    id,
    hearts: HEARTS,
    out: false,
    outAt: 0,
    outX: 0,
    outY: 0,
    outVx: 0,
    place: 0,
    cause: null,
    safeUntil: 0,
    hitAt: -1e9,
    caughtAt: -1e9,
    ring: null,
    heldSince: 0,
    lastRing: null,
    letGo: null,
    started: false,
    stars: new Set(),
    roundStars: 0,
    greats: 0,
    longest: 0,
    greatAt: -1e9,
    trail: [],
  };
}

export function ringById(run: Run, id: string): Ring | undefined {
  return run.rings.find((r) => r.id === id);
}

export function bodyOf(run: Run, id: PlayerId): Body | undefined {
  return getBody(run.world, id);
}

export function stillIn(run: Run): Acrobat[] {
  return [...run.acrobats.values()].filter((a) => !a.out);
}

/** A kicked player: gone from the round at once, rope and all. */
export function removeAcrobat(run: Run, id: PlayerId): void {
  if (!run.acrobats.delete(id)) return;
  removeBody(run.world, id);
}

/**
 * One step. `holding(id)` says whether that player holds Grab now (a sleeping
 * player counts as holding, so they hang on). Returns what happened, in order.
 */
export function stepRun(run: Run, holding: (id: PlayerId) => boolean, dtMs = STEP_MS): RunEvent[] {
  const events: RunEvent[] = [];
  const { world, camera } = run;
  run.time += dtMs;
  const now = run.time;
  const dt = dtMs / 1000;

  if (!run.cameraGoing && now >= CAMERA_WAIT_MS) {
    run.cameraGoing = true;
    camera.speed = CAMERA_START;
    camera.accel = CAMERA_ACCEL;
  }
  for (const ring of run.rings) {
    if (!ring.mover) continue;
    const p = getPlatform(world, ring.mover);
    if (!p) continue;
    ring.x = p.x + p.w / 2;
    ring.y = p.y + p.h / 2;
  }

  // Hands first: let go, grab, reel in, run.
  for (const a of run.acrobats.values()) {
    if (a.out) continue;
    const body = getBody(world, a.id);
    if (!body) continue;
    const hold = holding(a.id);
    if (hold) a.started = true;
    // A curtain's flick may outrun the top speed for its safe moment.
    if (body.tune && now >= a.safeUntil) body.tune = null;
    if (a.ring && !hold) letGo(run, a, body, events);
    else if (!a.ring && hold) grab(run, a, body, events);
    else if (a.ring && onFeet(world, body)) kick(run, a, body);
    if (a.ring) reel(run, a, body, dt);
    if (!a.ring && body.ground) {
      a.letGo = null;
      body.vx = a.started || run.cameraGoing ? approach(body.vx, RUN_SPEED, RUN_EASE * dt) : 0;
    }
  }

  stepWorld(world, dtMs);
  const bodies = world.state.bodies.filter((b) => b.active);
  updateCamera(camera, world, bodies, dtMs);

  // The curtain stays put while the camera waits, then sweeps after the view
  // until it is on its left edge, going by how fast the camera really moved
  // this step (its own speed, or the leader's push). It flicks anyone it
  // touches forward, faster than it sweeps; the net bounces them up.
  const pace = Math.max(camera.speed, (camera.x - camera.px) / dt);
  const onView = cameraBounds(camera).x + CURTAIN_WIDTH;
  run.curtainWas = run.curtain;
  run.curtain = Math.min(onView, run.cameraGoing ? run.curtain + (pace + CURTAIN_CHASE) * dt : run.curtain);
  const edge = run.curtain;
  const sweep = (run.curtain - run.curtainWas) / dt;
  const goingOut: Acrobat[] = [];
  for (const a of run.acrobats.values()) {
    if (a.out) continue;
    const body = getBody(world, a.id);
    if (!body) continue;
    if (body.x - body.w / 2 < edge) {
      flick(run, a, body, edge, sweep, events, goingOut);
    } else if (body.y > NET_Y && body.vy > 0) {
      dropRope(run, a);
      body.vy = -NET_BOUNCE;
      body.vx = Math.max(body.vx, pace + NET_PUSH);
      hurt(run, a, body, 'net', events, goingOut);
    }
  }
  // Stragglers are pushed along where the curtain will be, inside a TV's cropped edge, not under it.
  holdInView(camera, world, world.state.bodies.filter((b) => b.active), { push: true, hold: true, margin: CURTAIN_WIDTH });

  // Stars and streaks.
  for (const a of run.acrobats.values()) {
    if (a.out) continue;
    const body = getBody(world, a.id);
    if (!body) continue;
    if (!run.calm) {
      for (const star of run.stars) {
        if (Math.abs(star.x - body.x) > STAR_SIZE || a.stars.has(star.id)) continue;
        if (!overlaps(body, { x: star.x - STAR_SIZE / 2, y: star.y - STAR_SIZE / 2, w: STAR_SIZE, h: STAR_SIZE })) continue;
        a.stars.add(star.id);
        a.roundStars += 1;
        events.push({ type: 'star', id: a.id, star: star.id });
      }
    }
    if (!a.ring && !body.ground) a.trail.unshift({ x: body.x, y: body.y, at: now });
    while (a.trail.length > 0 && now - a.trail[a.trail.length - 1]!.at > TRAIL_MS) a.trail.pop();
  }

  // Everyone out in the same step shares the place.
  if (goingOut.length > 0) {
    const place = stillIn(run).length + 1;
    for (const a of goingOut) {
      a.place = place;
      events.push({ type: 'out', id: a.id, cause: a.cause!, place });
    }
  }
  return events;
}

function grab(run: Run, a: Acrobat, body: Body, events: RunEvent[]): void {
  const skip = a.letGo && run.time - a.letGo.at < REGRAB_MS ? a.letGo.ring : null;
  const ring = chooseRing(body, run.rings, skip);
  if (!ring) return;
  // From a pedestal you kick off along the swing; in the air your speed turns along it.
  const kick = onFeet(run.world, body) ? kickOff(body, ring) : null;
  const length = kick ? kick.length : Math.max(ROPE_MIN, Math.hypot(ring.x - body.x, ring.y - body.y));
  if (ring.mover) {
    const p = getPlatform(run.world, ring.mover)!;
    addLink(run.world, { id: ropeId(a.id), a: a.id, on: p.id, x: p.w / 2, y: p.h / 2, length });
  } else {
    addLink(run.world, { id: ropeId(a.id), a: a.id, x: ring.x, y: ring.y, length });
  }
  const v = kick ?? swingFrom(body, ring, body.vx, body.vy, ring.id !== a.lastRing ? GRAB_KICK : 1);
  body.vx = v.vx;
  body.vy = v.vy;
  if (a.letGo) a.longest = Math.max(a.longest, body.x - a.letGo.x);
  a.letGo = null;
  a.ring = ring.id;
  a.lastRing = ring.id;
  a.heldSince = run.time;
  events.push({ type: 'grab', id: a.id, ring: ring.id });
}

/** How far above a pedestal still counts as standing on it: a rope can hold you a hair above. */
const FEET_GAP = 8;

/** On a pedestal, a plank or a moving pedestal, or a hair above one. */
function onFeet(world: World, body: Body): boolean {
  if (body.ground) return true;
  const feet = body.y + body.h / 2;
  const tile = world.level.tile;
  const row = Math.floor((feet + FEET_GAP) / tile);
  if (feet + FEET_GAP >= row * tile && feet <= row * tile) {
    for (const x of [body.x - body.w / 2 + 1, body.x + body.w / 2 - 1]) {
      const kind = tileAt(world, Math.floor(x / tile), row).kind;
      if (kind === 'solid' || kind === 'oneway') return true;
    }
  }
  return world.state.platforms.some(
    (p) => p.kind === 'solid' && feet <= p.y && feet + FEET_GAP >= p.y && body.x + body.w / 2 > p.x && body.x - body.w / 2 < p.x + p.w,
  );
}

/** Feet on a pedestal while holding on: kick off again, along the swing. */
function kick(run: Run, a: Acrobat, body: Body): void {
  const ring = ringById(run, a.ring!);
  const rope = getLink(run.world, ropeId(a.id));
  if (!ring || !rope) return;
  const k = kickOff(body, ring);
  rope.length = k.length;
  body.vx = k.vx;
  body.vy = k.vy;
}

/** On the rope: reel a long one in to swinging length, or climb it when pressed against a wall, up and over. */
function reel(run: Run, a: Acrobat, body: Body, dt: number): void {
  const rope = getLink(run.world, ropeId(a.id));
  if (!rope) return;
  if (body.wall !== 0) rope.length = Math.max(ROPE_MIN, rope.length - CLIMB_SPEED * dt);
  else if (rope.length > ROPE_MAX) rope.length = Math.max(ROPE_MAX, rope.length - REEL_SPEED * dt);
}

function letGo(run: Run, a: Acrobat, body: Body, events: RunEvent[]): void {
  const ring = a.ring!;
  removeLink(run.world, ropeId(a.id));
  a.ring = null;
  const great = !body.ground && !run.calm && isGreatRelease(body.vx, body.vy, run.time - a.heldSince);
  if (great) {
    const v = speedUp(body.vx, body.vy, GREAT_BOOST);
    body.vx = v.vx;
    body.vy = v.vy;
    a.greats += 1;
    a.greatAt = run.time;
  }
  a.letGo = { ring, at: run.time, x: body.x };
  events.push({ type: 'letgo', id: a.id, great });
}

/** Lets go without a let-go: the net or the curtain tore it off. A flight in progress ends there too. */
function dropRope(run: Run, a: Acrobat): void {
  a.letGo = null;
  if (!a.ring) return;
  removeLink(run.world, ropeId(a.id));
  a.ring = null;
}

/**
 * The curtain caught it: out past the cloth at once (as far as rock allows),
 * and faster than the curtain sweeps (`sweep`, per second), past the top speed
 * while it is safe, so it really gets clear. Touches in a row are one catch:
 * one heart or bounce, one lift.
 */
function flick(run: Run, a: Acrobat, body: Body, edge: number, sweep: number, events: RunEvent[], goingOut: Acrobat[]): void {
  const fresh = run.time - a.caughtAt > CATCH_MS;
  a.caughtAt = run.time;
  dropRope(run, a);
  const need = edge + CURTAIN_CLEAR - (body.x - body.w / 2);
  const blocked = moveBody(run.world, body, need, 0).x < need - 0.5;
  const forward = Math.max(sweep, run.camera.speed) + CURTAIN_FLICK;
  body.vx = Math.max(body.vx, forward);
  body.tune = { maxSpeed: Math.max(TOP_SPEED, Math.hypot(forward, CURTAIN_LIFT)) };
  // Up and over what blocks you, or under it if it hangs from the roof.
  if (fresh || blocked) body.vy = blocked && body.y < CURTAIN_DOWN_ABOVE ? CURTAIN_LIFT : -CURTAIN_LIFT;
  if (fresh) hurt(run, a, body, 'curtain', events, goingOut);
}

function hurt(run: Run, a: Acrobat, body: Body, cause: Cause, events: RunEvent[], goingOut: Acrobat[]): void {
  if (run.calm || run.time < a.safeUntil) {
    events.push({ type: 'bounce', id: a.id, cause });
    return;
  }
  a.hearts -= 1;
  a.hitAt = run.time;
  a.safeUntil = run.time + SAFE_MS;
  if (a.hearts > 0) {
    events.push({ type: 'heart', id: a.id, cause });
    return;
  }
  a.out = true;
  a.outAt = run.time;
  a.cause = cause;
  a.outX = body.x;
  a.outY = body.y;
  a.outVx = Math.min(body.vx, 300);
  a.trail = [];
  body.active = false;
  goingOut.push(a);
}
