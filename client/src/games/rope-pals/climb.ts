// One crew on one copy of a level: the rules of climbing on top of the
// platform kit's world. No ctx and no drawing, so a crew can be built, stepped
// and tested headlessly. The host turns phones into Pads and ClimbEvents into
// sound, phones and the score.
//
//   const crew = createClimb(parseLevel(LEVELS[0], tiles), ['p1', 'p2'], { seed });
//   const events = stepClimb(crew, pads, STEP_MS);     // pads: Map<id, { x, y, grab }>
//   if (crewIsUp(crew)) ...;  passedCamp(crew) ...;  placeCrew(crew, spotsIn(campRect, 2));
//
// What the kit does: bodies, gravity, hops, tiles, the hook's mover, the ropes
// (pull-only links with a hard stop, pinned bodies left alone). What this adds:
// holding on (pegs, the hook, rock, bracing on the ground), pulling up over a
// lip, pumping a swing, being hauled up by a teammate standing above, brittle
// pegs, and keeping the ropes from ever fighting the world (a hold lets go
// before a rope can tear). Ropes keep their length: nobody climbs them.

import {
  BODY_SIZE,
  addBody,
  addForce,
  addLink,
  createWorld,
  getBody,
  getLink,
  getPlatform,
  launch,
  linkDistance,
  moveBody,
  overlaps,
  overlapsSolid,
  removeBody,
  requestJump,
  stepWorld,
  teleport,
  thingRect,
  thingsOf,
  tileAt,
} from '../_platform-kit/index.ts';
import type { Body, Level, Link, Platform, Thing, World, WorldEvent } from '../_platform-kit/index.ts';
import type { Rect } from '../../sdk/helpers.ts';
import { HOOK_TAG } from './levels.ts';
import {
  AIR_CONTROL,
  ASLEEP_MASS,
  BRITTLE_BACK_MS,
  BRITTLE_MS,
  CATCH_SPEED,
  GRAB_REACH,
  GRAVITY,
  HAUL_FALL,
  HAUL_MIN,
  HAUL_MS,
  HAUL_REACH,
  LEAN_MAX,
  LEAN_RATE,
  LEDGE_AFTER_MS,
  LEDGE_REACH,
  PEG_HANG,
  PEG_REACH,
  PULL_UP_MS,
  PULL_UP_REACH,
  PUMP,
  PUMP_AGAINST,
  PUSH_OFF,
  RETIE_SHRINK,
  ROPE_LIMIT,
  ROPE_REST,
  ROPE_STIFFNESS,
  STICK_PUSH,
  STICK_UP,
  SWING_CEILING,
  TAUT,
  WALK,
  WORLD_TUNING,
} from './tuning.ts';

/** A phone, read once a step: the stick (x right, y down, -1..1) and Grab. */
export interface Pad {
  x: number;
  y: number;
  grab: boolean;
}

export const NO_PAD: Readonly<Pad> = { x: 0, y: 0, grab: false };

/**
 *   peg     a peg (id: the peg's thing id)
 *   hook    the hook on its wire (id: the kit mover's id)
 *   rock    a rock tile beside or above (col, row)
 *   ground  braced on whatever it stands on (id: a mover's id when it stands on one)
 */
export type HoldKind = 'peg' | 'hook' | 'rock' | 'ground';

export interface Hold {
  kind: HoldKind;
  id: string | null;
  col: number;
  row: number;
  /** Which side of the body the rock is on: -1 left, 1 right, 0 above. */
  side: -1 | 0 | 1;
  /** World ms it was taken. */
  at: number;
  /** Where the hand is, world units: drawn as a fist. Null for a brace. */
  hand: { x: number; y: number } | null;
}

export interface PullUp {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  /** Ms gone, of `total`. */
  ms: number;
  total: number;
}

export interface Climber {
  readonly id: string;
  awake: boolean;
  hold: Hold | null;
  pullUp: PullUp | null;
  /** Last step's Grab and stick-up, for presses. */
  grabWas: boolean;
  upWas: boolean;
  /** Stats for the awards: falls caught, ms anchoring, units travelled swinging on a rope. */
  catches: number;
  anchorMs: number;
  swung: number;
}

export interface Peg {
  readonly id: string;
  x: number;
  y: number;
  brittle: boolean;
  /** World ms of the first grab that started it cracking; null while whole. */
  crackedAt: number | null;
  /** Gone until this world ms (0: here). */
  goneUntil: number;
}

/** What the host and the drawing want to know about each rope. */
export interface RopeState {
  /** The link's id in the world. */
  readonly id: string;
  readonly a: string;
  readonly b: string;
  taut: boolean;
  /** At its hard stop now; and the world ms it last got there. */
  atStop: boolean;
  stopAt: number;
  /** Ms it has been far past its stop (stuck on rock): a hold lets go after a moment. */
  overMs: number;
}

export interface Climb {
  readonly world: World;
  readonly level: Level;
  /** Body ids in rope order: each is tied to the next. */
  order: string[];
  climbers: Map<string, Climber>;
  ropes: RopeState[];
  pegs: Peg[];
  /** Camps from the bottom up; the summit area. */
  camps: Thing[];
  summit: Thing | null;
  /** Bodies a pump has pushed this step: each is pushed once, by the highest swinger. */
  pumped: Set<string>;
}

export type ClimbEvent =
  | { type: 'grab'; id: string; kind: HoldKind }
  | { type: 'let-go'; id: string; torn: boolean }
  | { type: 'hop'; id: string }
  | { type: 'pull-up'; id: string }
  /** Swung up to a teammate standing above (`by`): pulled up beside them. */
  | { type: 'haul'; id: string; by: string }
  | { type: 'land'; id: string; speed: number }
  /** A rope stopped a fall: `anchor` is holding, `faller` was falling. */
  | { type: 'catch'; anchor: string; faller: string }
  /** A rope reached its hard stop. */
  | { type: 'stop'; rope: string }
  | { type: 'brittle'; peg: string }
  | { type: 'peg-back'; peg: string }
  /** Spikes, or out of the bottom of the level. */
  | { type: 'pit'; id: string };

export interface ClimbOptions {
  seed?: number;
  /** Start in this area (a camp) instead of on the level's spawns. */
  area?: Rect | null;
}

export const ropeId = (a: string, b: string): string => `rope:${a}:${b}`;

/** A crew on a fresh copy of a level, standing on its spawns (or in `area`), tied in order. */
export function createClimb(level: Level, ids: readonly string[], options: ClimbOptions = {}): Climb {
  const world = createWorld(level, { seed: options.seed ?? 1, tuning: WORLD_TUNING });
  const camps = thingsOf(level, 'camp').sort((p, q) => q.y - p.y);
  const climb: Climb = {
    world,
    level,
    order: [...ids],
    climbers: new Map(),
    ropes: [],
    pegs: thingsOf(level, 'peg').map((t) => ({ id: t.id, x: t.x, y: t.y, brittle: t.props.brittle === true, crackedAt: null, goneUntil: 0 })),
    camps,
    summit: thingsOf(level, 'summit')[0] ?? null,
    pumped: new Set(),
  };
  const spots = options.area ? spotsIn(options.area, ids.length) : spawnSpots(level, ids.length);
  ids.forEach((id, i) => {
    const spot = spots[i]!;
    addBody(world, { id, x: spot.x, y: spot.y, facing: 1 });
    climb.climbers.set(id, { id, awake: true, hold: null, pullUp: null, grabWas: false, upWas: false, catches: 0, anchorMs: 0, swung: 0 });
  });
  for (let i = 0; i + 1 < ids.length; i++) tie(climb, ids[i]!, ids[i + 1]!, ROPE_REST);
  return climb;
}

/**
 * Where a crew starts: spread evenly along the floor under the level's spawn
 * things, as at a camp, so nobody starts hidden behind a teammate.
 */
export function spawnSpots(level: Level, count: number): { x: number; y: number }[] {
  const spawns = thingsOf(level, 'spawn');
  if (spawns.length === 0) return Array.from({ length: count }, () => ({ x: level.width / 2, y: level.height / 2 }));
  const x0 = Math.min(...spawns.map((s) => s.x - s.w / 2));
  const x1 = Math.max(...spawns.map((s) => s.x + s.w / 2));
  const y0 = Math.min(...spawns.map((s) => s.y - s.h / 2));
  const y1 = Math.max(...spawns.map((s) => s.y + s.h / 2));
  return spotsIn({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, count);
}

/** `count` standing spots spread along the floor of an area (a camp). */
export function spotsIn(area: Rect, count: number): { x: number; y: number }[] {
  return Array.from({ length: count }, (_, i) => ({ x: area.x + ((i + 0.5) * area.w) / count, y: area.y + area.h - BODY_SIZE / 2 - 1 }));
}

function tie(climb: Climb, a: string, b: string, length: number): void {
  const id = ropeId(a, b);
  addLink(climb.world, { id, a, b, mode: 'rope', length, stiffness: ROPE_STIFFNESS, limit: Math.max(ROPE_LIMIT, length + climb.level.tile) });
  climb.ropes.push({ id, a, b, taut: false, atStop: false, stopAt: -1e9, overMs: 0 });
}

// ---------------------------------------------------------------------------
// The crew changing
// ---------------------------------------------------------------------------

/** A kicked player: their body goes, and the rope closes the gap between the two either side. */
export function removeClimber(climb: Climb, id: string): void {
  const i = climb.order.indexOf(id);
  if (i < 0) return;
  const prev = climb.order[i - 1];
  const next = climb.order[i + 1];
  removeBody(climb.world, id);
  climb.order.splice(i, 1);
  climb.climbers.delete(id);
  climb.ropes = climb.ropes.filter((r) => r.a !== id && r.b !== id);
  if (prev && next) {
    const pa = getBody(climb.world, prev)!;
    const pb = getBody(climb.world, next)!;
    // Tied at the length it is now (or rest), so nothing jerks; it shrinks back to rest by itself.
    tie(climb, prev, next, Math.max(ROPE_REST, Math.hypot(pa.x - pb.x, pa.y - pb.y)));
  }
}

/** Asleep: lets go, hangs limp at half weight. Awake again: full weight, carries on from where it is. */
export function setAwake(climb: Climb, id: string, awake: boolean): void {
  const c = climb.climbers.get(id);
  const body = getBody(climb.world, id);
  if (!c || !body) return;
  c.awake = awake;
  body.mass = awake ? 1 : ASLEEP_MASS;
  if (!awake) letGo(climb, c, body, NO_PAD);
}

/** Puts the crew down at these spots (a camp, after a reset or a pit), holding nothing, ropes at rest. */
export function placeCrew(climb: Climb, spots: readonly { x: number; y: number }[]): void {
  climb.order.forEach((id, i) => {
    const body = getBody(climb.world, id);
    const c = climb.climbers.get(id);
    const spot = spots[i] ?? spots[spots.length - 1];
    if (!body || !c || !spot) return;
    body.pinned = false;
    body.attachedTo = null;
    c.hold = null;
    c.pullUp = null;
    teleport(body, spot.x, spot.y);
  });
  for (const r of climb.ropes) {
    const link = getLink(climb.world, r.id);
    if (link) {
      link.length = ROPE_REST;
      link.limit = ROPE_LIMIT;
    }
    r.taut = false;
    r.atStop = false;
    r.overMs = 0;
  }
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/** Every awake member is in the summit area (and there is someone awake). */
export function crewIsUp(climb: Climb): boolean {
  if (!climb.summit) return false;
  const area = thingRect(climb.summit);
  let awake = 0;
  for (const id of climb.order) {
    const c = climb.climbers.get(id);
    const body = getBody(climb.world, id);
    if (!c || !body || !c.awake) continue;
    awake += 1;
    if (!overlaps(body, area)) return false;
  }
  return awake > 0;
}

/** The highest camp (index from the bottom) every awake member has climbed past; -1 for none. */
export function passedCamp(climb: Climb): number {
  const bodies = climb.order.map((id) => ({ c: climb.climbers.get(id), b: getBody(climb.world, id) })).filter((e) => e.c?.awake && e.b);
  if (bodies.length === 0) return -1;
  const lowest = Math.max(...bodies.map((e) => e.b!.y));
  let passed = -1;
  climb.camps.forEach((camp, i) => {
    const floor = camp.y + camp.h / 2;
    if (lowest < floor - climb.level.tile * 0.1) passed = i;
  });
  return passed;
}

/** How far up the crew is, 0 (spawn) to 1 (summit), by its lowest awake member: for the race bar. */
export function progress(climb: Climb, bodyY: number): number {
  const start = spawnSpots(climb.level, 1)[0]!.y;
  const top = climb.summit ? climb.summit.y + climb.summit.h / 2 - BODY_SIZE / 2 : 0;
  if (start <= top) return 0;
  return Math.min(1, Math.max(0, (start - bodyY) / (start - top)));
}

/** The rope this body hangs from: towards the highest neighbour above it. */
export function ropeAbove(climb: Climb, body: Body): { rope: RopeState; link: Link; other: Body } | null {
  let best: { rope: RopeState; link: Link; other: Body } | null = null;
  for (const rope of climb.ropes) {
    if (rope.a !== body.id && rope.b !== body.id) continue;
    const other = getBody(climb.world, rope.a === body.id ? rope.b : rope.a);
    const link = getLink(climb.world, rope.id);
    if (!other || !link || other.y > body.y - climb.level.tile * 0.25) continue;
    if (!best || other.y < best.other.y) best = { rope, link, other };
  }
  return best;
}

/** The peg's or hook's centre, or null while a brittle peg is gone. */
export function holdPoint(climb: Climb, hold: Hold): { x: number; y: number } | null {
  if (hold.kind === 'peg') {
    const peg = climb.pegs.find((p) => p.id === hold.id);
    return peg && peg.goneUntil <= climb.world.state.time ? { x: peg.x, y: peg.y } : null;
  }
  if (hold.kind === 'hook') {
    const p = hold.id ? getPlatform(climb.world, hold.id) : undefined;
    return p ? { x: p.x + p.w / 2, y: p.y + p.h / 2 } : null;
  }
  return hold.hand;
}

/** The hook movers in this world. */
export function hooks(climb: Climb): Platform[] {
  return climb.world.state.platforms.filter((p) => p.tag === HOOK_TAG);
}

// ---------------------------------------------------------------------------
// The step
// ---------------------------------------------------------------------------

/** One fixed step: phones into bodies, the kit's world, then the ropes' consequences. */
export function stepClimb(climb: Climb, pads: ReadonlyMap<string, Pad>, dtMs: number): ClimbEvent[] {
  const events: ClimbEvent[] = [];
  const world = climb.world;
  const now = world.state.time;
  const dt = dtMs / 1000;
  const tile = climb.level.tile;

  stepPegs(climb, now, events);
  climb.pumped.clear();

  for (const id of climb.order) {
    const c = climb.climbers.get(id);
    const body = getBody(world, id);
    if (!c || !body) continue;
    const pad = c.awake ? (pads.get(id) ?? NO_PAD) : NO_PAD;
    const up = pad.y < -STICK_UP;
    control(climb, c, body, pad, up, dt, events);
    c.grabWas = pad.grab;
    c.upWas = up;
  }

  // A rope re-tied longer than rest (after a kick) shrinks back slowly.
  for (const r of climb.ropes) {
    const link = getLink(world, r.id);
    if (!link) continue;
    if (link.length > ROPE_REST) link.length = Math.max(ROPE_REST, link.length - RETIE_SHRINK * dt);
    if (link.limit > ROPE_LIMIT) link.limit = Math.max(ROPE_LIMIT, Math.min(link.limit, link.length + tile));
  }

  const fallSpeed = new Map<string, number>();
  for (const id of climb.order) fallSpeed.set(id, getBody(world, id)?.vy ?? 0);

  for (const e of stepWorld(world, dtMs)) worldEvent(climb, e, events);

  afterStep(climb, fallSpeed, dtMs, events);
  return events;
}

function stepPegs(climb: Climb, now: number, events: ClimbEvent[]): void {
  for (const peg of climb.pegs) {
    if (!peg.brittle) continue;
    if (peg.goneUntil > 0 && now >= peg.goneUntil) {
      peg.goneUntil = 0;
      peg.crackedAt = null;
      events.push({ type: 'peg-back', peg: peg.id });
    }
    if (peg.crackedAt !== null && peg.goneUntil === 0 && now - peg.crackedAt >= BRITTLE_MS) {
      peg.goneUntil = now + BRITTLE_BACK_MS;
      events.push({ type: 'brittle', peg: peg.id });
      for (const c of climb.climbers.values()) {
        if (c.hold?.kind !== 'peg' || c.hold.id !== peg.id) continue;
        const body = getBody(climb.world, c.id);
        if (body) letGo(climb, c, body, NO_PAD, events, true);
      }
    }
  }
}

function control(climb: Climb, c: Climber, body: Body, pad: Pad, up: boolean, dt: number, events: ClimbEvent[]): void {
  const world = climb.world;

  // Pulling up over a lip: a short move, held in place, then standing.
  if (c.pullUp) {
    const p = c.pullUp;
    p.ms += dt * 1000;
    const t = Math.min(1, p.ms / p.total);
    // Up first, then over.
    const rise = Math.min(1, t * 1.6);
    const over = Math.max(0, (t - 0.45) / 0.55);
    body.x = p.fromX + (p.toX - p.fromX) * over;
    body.y = p.fromY + (p.toY - p.fromY) * rise;
    if (t >= 1) {
      c.pullUp = null;
      body.pinned = false;
      body.vx = 0;
      body.vy = 0;
    }
    return;
  }

  // A hop from the ground wins over bracing there: Grab held catches whatever is in reach on the way up.
  const hop = up && !c.upWas && body.ground && (!c.hold || c.hold.kind === 'ground');
  if (hop && c.hold) letGo(climb, c, body, NO_PAD, events);
  else if (pad.grab && !c.hold && !hop) takeHold(climb, c, body, events);
  else if (!pad.grab && c.hold) letGo(climb, c, body, pad, events);

  if (c.hold) {
    body.move = 0;
    keepHold(climb, c, body);
    if (up && c.hold.kind === 'rock' && c.hold.side !== 0) tryPullUp(climb, c, body, events);
    return;
  }

  const stick = Math.abs(pad.x) < 0.12 ? 0 : pad.x;
  if (body.ground) {
    body.control = 'run';
    body.move = holdsBack(climb, body, stick) ? 0 : stick;
    body.jumpHeld = true;
    // Never down through a plank: no level needs it, and a stick held a little low while walking would do it.
    body.drop = false;
    if (up && !c.upWas) {
      requestJump(body);
      events.push({ type: 'hop', id: c.id });
    }
    return;
  }

  // In the air: on a taut rope the stick pumps the swing; otherwise it steers a little.
  body.control = 'free';
  body.move = 0;
  const hang = ropeAbove(climb, body);
  const dist = hang ? linkDistance(world, hang.link) : 0;
  if (hang && dist >= hang.link.length * TAUT) {
    const rx = (body.x - hang.other.x) / dist;
    const ry = (body.y - hang.other.y) / dist;
    // Along the swing, positive to the right at the bottom of the arc.
    const along = (body.vx - hang.other.vx) * ry - (body.vy - hang.other.vy) * rx;
    // With the swing (or from still) a full push, up to the ceiling; against it, a little.
    const withIt = stick === 0 || Math.abs(along) < climb.level.tile * 0.5 || Math.sign(stick) === Math.sign(along);
    const reach = hang.other.y - body.y + (along * along) / (2 * GRAVITY);
    const push = withIt ? (reach < SWING_CEILING ? 1 : 0) : PUMP_AGAINST;
    // Everyone hanging under you swings with you, so a chain pumps like one long swing.
    for (const swinger of [body, ...hangingBelow(climb, body, hang.other)]) {
      if (climb.pumped.has(swinger.id)) continue;
      if (stick !== 0) climb.pumped.add(swinger.id);
      addForce(swinger, ry * PUMP * stick * push, -rx * PUMP * stick * push);
    }
    if (c.awake) c.swung += Math.abs(along) * dt;
  } else if ((stick > 0 && body.vx < WALK) || (stick < 0 && body.vx > -WALK)) {
    addForce(body, stick * AIR_CONTROL, 0);
  }

  tryHaul(climb, c, body, events);
}

/** The teammates hanging free below `body` along the chain, away from `above`: in the air, holding nothing. */
function hangingBelow(climb: Climb, body: Body, above: Body): Body[] {
  const out: Body[] = [];
  const i = climb.order.indexOf(body.id);
  const j = climb.order.indexOf(above.id);
  const step = j < i ? 1 : -1;
  for (let k = i + step; k >= 0 && k < climb.order.length; k += step) {
    const next = getBody(climb.world, climb.order[k]!);
    if (!next || next.ground || next.pinned || next.y < body.y) break;
    out.push(next);
  }
  return out;
}

/**
 * Swung (or hopped) up level with a teammate who stands on something: they
 * haul you up beside them. Only rising or at the top of a swing, so a fall past
 * them is caught by the rope instead.
 */
function tryHaul(climb: Climb, c: Climber, body: Body, events: ClimbEvent[]): void {
  const world = climb.world;
  if (body.vy > HAUL_FALL) return;
  for (const rope of climb.ropes) {
    if (rope.a !== c.id && rope.b !== c.id) continue;
    const other = getBody(world, rope.a === c.id ? rope.b : rope.a);
    const mate = other ? climb.climbers.get(other.id) : undefined;
    if (!other || !mate || mate.pullUp) continue;
    const standing = (other.ground && !mate.hold) || mate.hold?.kind === 'ground';
    const below = body.y - other.y;
    if (!standing || below < HAUL_MIN || below > HAUL_REACH) continue;
    if (topOut(climb, c, body, other)) {
      events.push({ type: 'haul', id: c.id, by: other.id });
      return;
    }
  }
}

/** Up and over onto whatever a teammate stands on, beside them (your side first), or right where they are. */
function topOut(climb: Climb, c: Climber, body: Body, other: Body): boolean {
  const world = climb.world;
  const tile = climb.level.tile;
  const feet = other.y + other.h / 2 + 1;
  const side = Math.sign(body.x - other.x) || 1;
  for (const dx of [side * body.w, -side * body.w, 0]) {
    const toX = other.x + dx;
    const toY = other.y;
    const target = { x: toX - body.w / 2, y: toY - body.h / 2, w: body.w, h: body.h };
    if (overlapsSolid(world, body, target)) continue;
    const under = tileAt(world, Math.floor(toX / tile), Math.floor(feet / tile));
    if (under.kind !== 'solid' && under.kind !== 'oneway') continue;
    c.hold = null;
    body.pinned = true;
    body.attachedTo = null;
    c.pullUp = { fromX: body.x, fromY: body.y, toX, toY, ms: 0, total: HAUL_MS };
    return true;
  }
  return false;
}

/** Walking can't haul a teammate up: away from someone hanging below on a taut rope, the walker just leans. */
function holdsBack(climb: Climb, body: Body, move: number): boolean {
  if (move === 0) return false;
  for (const rope of climb.ropes) {
    if (rope.a !== body.id && rope.b !== body.id) continue;
    const other = getBody(climb.world, rope.a === body.id ? rope.b : rope.a);
    if (!other || other.ground || other.pinned || other.y < body.y + climb.level.tile * 0.5) continue;
    if (rope.taut && Math.sign(move) === Math.sign(body.x - other.x)) return true;
  }
  return false;
}

function takeHold(climb: Climb, c: Climber, body: Body, events: ClimbEvent[]): void {
  const world = climb.world;
  const now = world.state.time;

  // A peg or the hook first: they are what you reach for.
  const points: { kind: 'peg' | 'hook'; id: string; x: number; y: number }[] = [
    ...climb.pegs.filter((p) => p.goneUntil <= now).map((p) => ({ kind: 'peg' as const, id: p.id, x: p.x, y: p.y })),
    ...hooks(climb).map((h) => ({ kind: 'hook' as const, id: h.id, x: h.x + h.w / 2, y: h.y + h.h / 2 })),
  ];
  let best: { kind: 'peg' | 'hook'; id: string; x: number; y: number } | null = null;
  let bestD = Infinity;
  for (const p of points) {
    const dx = Math.abs(p.x - body.x);
    const dy = Math.abs(p.y - body.y);
    if (dx > body.w / 2 + PEG_REACH || dy > body.h / 2 + PEG_REACH) continue;
    const d = Math.hypot(dx, dy);
    if (d < bestD) {
      best = p;
      bestD = d;
    }
  }
  if (best) {
    c.hold = { kind: best.kind, id: best.id, col: -1, row: -1, side: 0, at: now, hand: { x: best.x, y: best.y } };
    body.pinned = true;
    body.attachedTo = best.kind === 'hook' ? best.id : null;
    body.vx = 0;
    body.vy = 0;
    const chosen = best;
    const peg = chosen.kind === 'peg' ? climb.pegs.find((p) => p.id === chosen.id) : undefined;
    if (peg?.brittle && peg.crackedAt === null) peg.crackedAt = now;
    events.push({ type: 'grab', id: c.id, kind: best.kind });
    return;
  }

  // Standing: brace on whatever is underfoot.
  if (body.ground) {
    const mover = body.support === 'platform' ? body.supportId : null;
    c.hold = { kind: 'ground', id: mover, col: -1, row: -1, side: 0, at: now, hand: null };
    body.pinned = true;
    body.attachedTo = mover;
    body.vx = 0;
    body.vy = 0;
    events.push({ type: 'grab', id: c.id, kind: 'ground' });
    return;
  }

  // Rock in reach: move into contact with it and hold on.
  const rock = rockInReach(world, body, GRAB_REACH);
  if (rock) {
    moveBody(world, body, rock.dx, rock.dy);
    const hand =
      rock.side !== 0
        ? { x: rock.side < 0 ? body.x - body.w / 2 : body.x + body.w / 2, y: body.y - body.h * 0.25 }
        : { x: body.x, y: body.y - body.h / 2 };
    c.hold = { kind: 'rock', id: null, col: rock.col, row: rock.row, side: rock.side, at: now, hand };
    body.pinned = true;
    body.attachedTo = null;
    body.vx = 0;
    body.vy = 0;
    events.push({ type: 'grab', id: c.id, kind: 'rock' });
    return;
  }

  // A plank or rock top just under your feet as a swing carries you over it: land on it, braced.
  // Not in the first moments of a hop, or a hop with Grab held would stick to the plank it left.
  const ledge = now - body.jumpedAt >= LEDGE_AFTER_MS ? ledgeInReach(world, body) : null;
  if (ledge !== null) {
    body.y = ledge - body.h / 2 - 1;
    c.hold = { kind: 'ground', id: null, col: -1, row: -1, side: 0, at: now, hand: null };
    body.pinned = true;
    body.attachedTo = null;
    body.vx = 0;
    body.vy = 0;
    events.push({ type: 'grab', id: c.id, kind: 'ground' });
  }
}

/** Holding a peg or the hook: ease the body to hang just under it. */
function keepHold(climb: Climb, c: Climber, body: Body): void {
  const hold = c.hold!;
  if (hold.kind !== 'peg' && hold.kind !== 'hook') return;
  const point = holdPoint(climb, hold);
  if (!point) return;
  hold.hand = point;
  const tx = point.x;
  const ty = point.y + PEG_HANG;
  if (hold.kind === 'hook') {
    // The kit carries it with the mover during the step; line it up first.
    body.x = tx;
    body.y = ty;
    return;
  }
  body.x += (tx - body.x) * 0.35;
  body.y += (ty - body.y) * 0.35;
}

function letGo(climb: Climb, c: Climber, body: Body, pad: Pad, events?: ClimbEvent[], torn = false): void {
  const hold = c.hold;
  if (!hold) return;
  c.hold = null;
  body.pinned = false;
  body.attachedTo = null;
  let vx = 0;
  let vy = 0;
  if (hold.kind === 'hook' && hold.id) {
    // Off a moving hook you keep its speed.
    const p = getPlatform(climb.world, hold.id);
    if (p) {
      vx = p.vx;
      vy = p.vy;
    }
  }
  if (Math.hypot(pad.x, pad.y) > STICK_PUSH && !torn) {
    const len = Math.hypot(pad.x, pad.y);
    vx += (pad.x / len) * PUSH_OFF;
    vy += (pad.y / len) * PUSH_OFF;
  }
  body.control = 'free';
  if (vx !== 0 || vy !== 0) launch(body, -vy, vx);
  else {
    body.vx = 0;
    body.vy = 0;
  }
  events?.push({ type: 'let-go', id: c.id, torn });
}

/** Holding rock beside you with its top within reach above your head: up and over onto it. */
function tryPullUp(climb: Climb, c: Climber, body: Body, events: ClimbEvent[]): void {
  const world = climb.world;
  const hold = c.hold!;
  const tile = climb.level.tile;
  const solid = (col: number, row: number): boolean => tileAt(world, col, row).kind === 'solid';
  let top = hold.row;
  while (top > 0 && solid(hold.col, top - 1)) top -= 1;
  const lip = top * tile;
  const head = body.y - body.h / 2;
  if (head - lip > PULL_UP_REACH || lip - head > body.h) return;
  const toX = hold.col * tile + tile / 2;
  const toY = lip - body.h / 2 - 1;
  const target = { x: toX - body.w / 2, y: toY - body.h / 2, w: body.w, h: body.h };
  if (overlapsSolid(world, body, target)) return;
  c.hold = null;
  body.pinned = true;
  body.attachedTo = null;
  c.pullUp = { fromX: body.x, fromY: body.y, toX, toY, ms: 0, total: PULL_UP_MS };
  events.push({ type: 'pull-up', id: c.id });
}

/**
 * The top of a plank or rock under the middle of the body, at most LEDGE_REACH
 * below its feet (never above them), with room to stand on it: its height, or null.
 */
export function ledgeInReach(world: World, body: Body): number | null {
  const t = world.level.tile;
  const feet = body.y + body.h / 2;
  const row = Math.ceil(feet / t);
  const top = row * t;
  if (top - feet > LEDGE_REACH) return null;
  for (let col = Math.floor((body.x - body.w / 4) / t); col <= Math.floor((body.x + body.w / 4) / t); col++) {
    const tile = tileAt(world, col, row);
    const holdable = tile.kind === 'oneway' || (tile.kind === 'solid' && tile.tag === 'rock');
    if (!holdable || tileAt(world, col, row - 1).kind !== 'empty') continue;
    const target = { x: body.x - body.w / 2, y: top - body.h - 1, w: body.w, h: body.h };
    if (!overlapsSolid(world, body, target)) return top;
  }
  return null;
}

interface RockReach {
  col: number;
  row: number;
  side: -1 | 0 | 1;
  above: boolean;
  /** How far to move the body to touch it. */
  dx: number;
  dy: number;
}

/** The nearest rock cell within `reach` of the body's box, if any. */
export function rockInReach(world: World, body: Body, reach: number): RockReach | null {
  const t = world.level.tile;
  const x0 = body.x - body.w / 2;
  const x1 = body.x + body.w / 2;
  const y0 = body.y - body.h / 2;
  const y1 = body.y + body.h / 2;
  let best: (RockReach & { d: number }) | null = null;
  for (let row = Math.floor((y0 - reach) / t); row <= Math.floor((y1 + reach) / t); row++) {
    for (let col = Math.floor((x0 - reach) / t); col <= Math.floor((x1 + reach) / t); col++) {
      const tile = tileAt(world, col, row);
      if (tile.kind !== 'solid' || tile.tag !== 'rock') continue;
      const cx0 = col * t;
      const cy0 = row * t;
      const gapX = Math.max(cx0 - x1, x0 - (cx0 + t), 0);
      const gapY = Math.max(cy0 - y1, y0 - (cy0 + t), 0);
      if (gapX > reach || gapY > reach) continue;
      const d = Math.hypot(gapX, gapY);
      // Beside you (overlapping your height) or straight above. Rock underfoot is
      // not a hold in the air: landing with Grab held braces on the ground.
      const side: -1 | 0 | 1 = gapY === 0 && gapX >= 0 && cx0 >= x1 - 1 ? 1 : gapY === 0 && cx0 + t <= x0 + 1 ? -1 : 0;
      const above = side === 0 && cy0 + t <= y0 + 1;
      if (side === 0 && !above) continue;
      if (!best || d < best.d) {
        best = { col, row, side, above, dx: side * gapX, dy: above ? -gapY : 0, d };
      }
    }
  }
  if (!best) return null;
  const { d: _d, ...reachOut } = best;
  return reachOut;
}

function worldEvent(climb: Climb, e: WorldEvent, events: ClimbEvent[]): void {
  if (e.type === 'land') {
    if (climb.climbers.has(e.body)) events.push({ type: 'land', id: e.body, speed: e.speed });
  } else if (e.type === 'hazard') {
    if (climb.climbers.has(e.body)) events.push({ type: 'pit', id: e.body });
  } else if (e.type === 'out') {
    if (e.side === 'bottom' && climb.climbers.has(e.body)) events.push({ type: 'pit', id: e.body });
  }
}

/** Ropes after the step: taut or not, catches, hard stops, and holds that must let go before a rope tears. */
function afterStep(climb: Climb, fallSpeed: ReadonlyMap<string, number>, dtMs: number, events: ClimbEvent[]): void {
  const world = climb.world;
  const now = world.state.time;
  const tile = climb.level.tile;
  for (const rope of climb.ropes) {
    const link = getLink(world, rope.id);
    const a = getBody(world, rope.a);
    const b = getBody(world, rope.b);
    if (!link || !a || !b) continue;
    const dist = linkDistance(world, link);
    const wasTaut = rope.taut;
    rope.taut = dist >= link.length * TAUT;

    // A fall stopped by a rope with someone holding at the top.
    if (rope.taut && !wasTaut) {
      const [top, low] = a.y < b.y ? [a, b] : [b, a];
      if (top.pinned && (fallSpeed.get(low.id) ?? 0) > CATCH_SPEED) {
        const holder = climb.climbers.get(top.id);
        if (holder) holder.catches += 1;
        events.push({ type: 'catch', anchor: top.id, faller: low.id });
      }
    }

    const atStop = dist >= link.limit * 0.98;
    if (atStop && !rope.atStop && now - rope.stopAt > 400) events.push({ type: 'stop', rope: rope.id });
    if (atStop) rope.stopAt = now;
    rope.atStop = atStop;

    // Two holds a rope can't reach between: a moving hook pulls a fixed hold off.
    if (a.pinned && b.pinned && dist > link.limit + 2) {
      const loser = pickLoser(climb, a, b);
      if (loser) letGo(climb, loser.c, loser.body, NO_PAD, events, true);
    }
    // Far past the stop for a moment (a body stuck on rock): whoever holds lets go.
    rope.overMs = dist > link.limit + tile * 0.3 ? rope.overMs + dtMs : 0;
    if (rope.overMs > 250) {
      const held = [a, b].filter((x) => x.pinned);
      const loser = held.length === 2 ? pickLoser(climb, a, b) : held[0] ? { c: climb.climbers.get(held[0].id)!, body: held[0] } : null;
      if (loser?.c) letGo(climb, loser.c, loser.body, NO_PAD, events, true);
      rope.overMs = 0;
    }
  }

  // Hangers lean along their rope. Drawn only: the kit eases the angle back upright by itself.
  for (const id of climb.order) {
    const c = climb.climbers.get(id);
    const body = getBody(world, id);
    if (!c || !body || body.ground || body.pinned || c.pullUp) continue;
    const hang = ropeAbove(climb, body);
    if (!hang?.rope.taut) continue;
    const lean = Math.max(-LEAN_MAX, Math.min(LEAN_MAX, Math.atan2(hang.other.x - body.x, body.y - hang.other.y)));
    body.angle += (lean - body.angle) * LEAN_RATE;
  }

  // Anchoring: holding fast while a teammate hangs from you.
  for (const id of climb.order) {
    const c = climb.climbers.get(id);
    const body = getBody(world, id);
    if (!c || !body || !c.hold) continue;
    const holding = climb.ropes.some((r) => {
      if (!r.taut || (r.a !== id && r.b !== id)) return false;
      const other = getBody(world, r.a === id ? r.b : r.a);
      return !!other && !other.ground && !other.pinned && other.y > body.y;
    });
    if (holding) c.anchorMs += dtMs;
  }
}

/** Of two holders, the one that lets go: not the one on a hook; else the newer grip. */
function pickLoser(climb: Climb, a: Body, b: Body): { c: Climber; body: Body } | null {
  const ca = climb.climbers.get(a.id);
  const cb = climb.climbers.get(b.id);
  if (!ca?.hold || !cb?.hold) return ca?.hold ? { c: ca, body: a } : cb?.hold ? { c: cb, body: b } : null;
  if (ca.hold.kind === 'hook' && cb.hold.kind !== 'hook') return { c: cb, body: b };
  if (cb.hold.kind === 'hook' && ca.hold.kind !== 'hook') return { c: ca, body: a };
  return ca.hold.at >= cb.hold.at ? { c: ca, body: a } : { c: cb, body: b };
}
