// One team's copy of a level, as it plays: the kit world with lit and dark
// floor through its solidFor hook, levers, plates, the squish after a flip,
// falls and comeback, and who is home. No ctx: host.ts reads the phones into
// the bodies (readPad), calls stepPlay once per update and turns the events
// into sound, phones and pictures; the level tests drive bodies by script.
//
//   const play = createPlay(level, seed, [{ id: 'p1', role: 'light' }, { id: 'p2', role: 'shadow' }]);
//   readPad(ctx.input, player, bodyOf(play, player.id)!);
//   for (const e of stepPlay(play, flips, STEP_MS)) { ... 'flip', 'lamp', 'fall', 'back', 'home', 'jump' ... }
//   memberOf(play, id)!.asleep = !connected(id);   // a sleeping phone is out of play
//   if (everyoneHome(play)) clear();
//
// Times are the world's clock (ms since the level began), which stops with
// the game.

import type { Level } from '../_platform-kit/level.ts';
import { thingRect } from '../_platform-kit/level.ts';
import type { World } from '../_platform-kit/world.ts';
import { bodiesIn, createWorld, overlapsSolid, stepWorld } from '../_platform-kit/world.ts';
import type { Body } from '../_platform-kit/bodies.ts';
import { addBody, bodyRect, getBody, overlaps, removeBody, teleport } from '../_platform-kit/bodies.ts';
import { BODY_SIZE, TILE, jumpFor } from '../_platform-kit/tuning.ts';
import type { Rig, Role } from './light.ts';
import { ROLES, buildRig, glowSolid, isGlow, lampsOn, litCells } from './light.ts';
import { FLIP_COOLDOWN_MS, GHOST_MS, NUDGE, REACH_X, REACH_Y, RESPAWN_MS } from './rules.ts';

/** A full jump rises this many tiles: two-tile steps yes, three no. */
export const JUMP_TILES = 2.35;
export const JUMP_APEX_MS = 330;
export const RUN_SPEED = 384;
export const WORLD_TUNING = { ...jumpFor(JUMP_TILES * TILE, JUMP_APEX_MS), runSpeed: RUN_SPEED };

export interface Member {
  id: string;
  role: Role;
  /** World time to come back at, after a fall or a squish; null while in play. */
  respawnAt: number | null;
  /** See-through and safe from a squish until then, after coming back. */
  ghostUntil: number;
  /** Caught in a block that turned solid while see-through: checked again once that wears off. */
  caught: boolean;
  /** World time they reached their door; null while away from it. */
  homeSince: number | null;
  /**
   * Their phone is asleep: out of play. Their body stays where it is, but it
   * holds no plate down, throws no lever, and does not count at a door.
   */
  asleep: boolean;
}

export interface Play {
  level: Level;
  rig: Rig;
  world: World;
  /** In team order. */
  members: Member[];
  levers: boolean[];
  /** World time each lever was last thrown, for its cooldown and its swing. */
  leverAt: number[];
  pressed: boolean[];
  on: boolean[];
  lit: Uint8Array;
  /** World time each lamp, and each cell, last changed: for the flash and the pop. */
  lampAt: number[];
  cellAt: Float64Array;
}

export type PlayEvent =
  | { type: 'flip'; id: string; lever: number }
  | { type: 'lamp'; lamp: number; on: boolean }
  /** Fell out of the level or was caught in a block: gone for RESPAWN_MS. */
  | { type: 'fall'; id: string; x: number; y: number; squish: boolean }
  /** Lifted out of a block that turned solid around them. */
  | { type: 'lift'; id: string }
  | { type: 'back'; id: string; x: number; y: number }
  | { type: 'home'; id: string; home: boolean }
  | { type: 'jump'; id: string };

export function now(play: Play): number {
  return play.world.state.time;
}

export function bodyOf(play: Play, id: string): Body | undefined {
  return getBody(play.world, id);
}

export function memberOf(play: Play, id: string): Member | undefined {
  return play.members.find((m) => m.id === id);
}

export function createPlay(level: Level, seed: number, members: readonly { id: string; role: Role }[]): Play {
  const rig = buildRig(level);
  const levers = rig.levers.map(() => false);
  const pressed = rig.plates.map(() => false);
  const on = lampsOn(rig, levers, pressed);
  const play: Play = {
    level,
    rig,
    world: null as unknown as World,
    members: [],
    levers,
    leverAt: rig.levers.map(() => -1e9),
    pressed,
    on,
    lit: litCells(rig, on),
    lampAt: rig.lamps.map(() => -1e9),
    cellAt: new Float64Array(rig.cols * rig.rows).fill(-1e9),
  };
  play.world = createWorld(level, {
    seed,
    tuning: WORLD_TUNING,
    hooks: {
      solidFor: (body, tile, col, row) => {
        if (!isGlow(tile)) return undefined;
        return glowSolid(body.tag as Role, play.lit[row * rig.cols + col] === 1) ? 'solid' : 'empty';
      },
    },
  });
  for (const m of members) addMember(play, m.id, m.role);
  return play;
}

/** Where a member of this side stands at the start: side by side when there are several. */
export function startSpot(play: Play, role: Role, id: string): { x: number; y: number } {
  const start = play.rig.starts[role];
  const same = play.members.filter((m) => m.role === role).map((m) => m.id);
  const k = Math.max(0, same.indexOf(id));
  const spread = (k - (same.length - 1) / 2) * 16;
  return { x: start.x + spread, y: start.y + start.h / 2 - BODY_SIZE / 2 - 1 };
}

/** Puts a member's body at their side's start, in play. */
export function placeAtStart(play: Play, id: string): Body | undefined {
  const m = memberOf(play, id);
  if (!m) return undefined;
  const spot = startSpot(play, m.role, id);
  let body = getBody(play.world, id);
  if (!body) body = addBody(play.world, { id, x: spot.x, y: spot.y, tag: m.role });
  else teleport(body, spot.x, spot.y);
  body.tag = m.role;
  body.active = true;
  m.respawnAt = null;
  m.homeSince = null;
  m.caught = false;
  return body;
}

export function addMember(play: Play, id: string, role: Role): Member {
  const m: Member = { id, role, respawnAt: null, ghostUntil: now(play) + GHOST_MS, caught: false, homeSince: null, asleep: false };
  play.members.push(m);
  placeAtStart(play, id);
  return m;
}

export function removeMember(play: Play, id: string): void {
  play.members = play.members.filter((m) => m.id !== id);
  if (getBody(play.world, id)) removeBody(play.world, id);
}

/** Moves a member to the other side: back to that side's start. */
export function setRole(play: Play, id: string, role: Role): void {
  const m = memberOf(play, id);
  if (!m) return;
  m.role = role;
  m.ghostUntil = now(play) + GHOST_MS;
  placeAtStart(play, id);
}

/** The lever this body could throw now (standing within reach), or -1. */
export function leverInReach(play: Play, body: Body): number {
  if (!body.active || !body.ground) return -1;
  let best = -1;
  let bestD = Infinity;
  play.rig.levers.forEach((lever, i) => {
    const dx = Math.abs(body.x - lever.thing.x);
    const dy = Math.abs(body.y - lever.thing.y);
    if (dx <= REACH_X && dy <= REACH_Y && dx < bestD) {
      best = i;
      bestD = dx;
    }
  });
  return best;
}

/**
 * The rule for a clear: every awake member is at their own door, and each
 * side has at least one awake member there. A sleeper is not needed, but a
 * side whose members are all asleep is waited for (or kicked).
 */
export function clears(members: readonly { role: Role; awake: boolean; home: boolean }[]): boolean {
  const awake = members.filter((m) => m.awake);
  return awake.every((m) => m.home) && ROLES.every((role) => awake.some((m) => m.role === role && m.home));
}

/** The team's copy clears now (see `clears`). */
export function everyoneHome(play: Play): boolean {
  return clears(play.members.map((m) => ({ role: m.role, awake: !m.asleep, home: m.homeSince !== null })));
}

/** Levers back, plates up, everyone at the start. */
export function resetPlay(play: Play): PlayEvent[] {
  const events: PlayEvent[] = [];
  play.levers = play.levers.map(() => false);
  play.pressed = play.pressed.map(() => false);
  relight(play, events);
  for (const m of play.members) {
    m.ghostUntil = now(play) + GHOST_MS;
    const body = placeAtStart(play, m.id);
    if (body) events.push({ type: 'back', id: m.id, x: body.x, y: body.y });
  }
  return events;
}

function relight(play: Play, events: PlayEvent[]): boolean {
  const on = lampsOn(play.rig, play.levers, play.pressed);
  if (on.every((v, i) => v === play.on[i])) return false;
  const t = now(play);
  const lit = litCells(play.rig, on);
  for (let i = 0; i < lit.length; i += 1) if (lit[i] !== play.lit[i]) play.cellAt[i] = t;
  on.forEach((v, i) => {
    if (v !== play.on[i]) {
      play.lampAt[i] = t;
      events.push({ type: 'lamp', lamp: i, on: v });
    }
  });
  play.on = on;
  play.lit = lit;
  return true;
}

function knock(play: Play, m: Member, events: PlayEvent[], squish: boolean): void {
  const body = getBody(play.world, m.id);
  if (!body || m.respawnAt !== null) return;
  body.active = false;
  m.respawnAt = now(play) + RESPAWN_MS;
  if (m.homeSince !== null) {
    m.homeSince = null;
    events.push({ type: 'home', id: m.id, home: false });
  }
  events.push({ type: 'fall', id: m.id, x: body.x, y: Math.min(body.y, play.level.height - play.level.tile / 2), squish });
}

/**
 * After the lights change: lift anyone caught a little way into a block, send
 * home anyone caught deeper. Someone still see-through after coming back is
 * spared until it wears off (`only`: just them, then).
 */
function squish(play: Play, events: PlayEvent[], only?: Member): void {
  const t = now(play);
  for (const m of only ? [only] : play.members) {
    const body = getBody(play.world, m.id);
    if (!body || !body.active || !overlapsSolid(play.world, body)) continue;
    if (t < m.ghostUntil) {
      m.caught = true;
      continue;
    }
    let lifted = false;
    for (let d = 4; d <= NUDGE; d += 4) {
      const r = bodyRect(body);
      if (!overlapsSolid(play.world, body, { ...r, y: r.y - d })) {
        teleport(body, body.x, body.y - d);
        events.push({ type: 'lift', id: m.id });
        lifted = true;
        break;
      }
    }
    if (!lifted) knock(play, m, events, true);
  }
}

/**
 * One step: comebacks, the levers thrown (`flips`, by member id), plates,
 * the lights and the squish they cause, the world itself, falls, and doors.
 * Bodies' controls (move, jump) must already be set.
 */
export function stepPlay(play: Play, flips: readonly string[], dtMs: number): PlayEvent[] {
  const events: PlayEvent[] = [];
  const t = now(play);
  for (const m of play.members) {
    if (m.respawnAt !== null && t >= m.respawnAt) {
      m.ghostUntil = t + GHOST_MS;
      const body = placeAtStart(play, m.id);
      if (body) events.push({ type: 'back', id: m.id, x: body.x, y: body.y });
    }
  }
  for (const id of flips) {
    const m = memberOf(play, id);
    const body = getBody(play.world, id);
    if (!m || !body || m.respawnAt !== null || m.asleep) continue;
    const i = leverInReach(play, body);
    if (i < 0 || t - play.leverAt[i]! < FLIP_COOLDOWN_MS) continue;
    play.levers[i] = !play.levers[i];
    play.leverAt[i] = t;
    events.push({ type: 'flip', id, lever: i });
  }
  // Only an awake player holds a plate down.
  play.pressed = play.rig.plates.map((plate) =>
    bodiesIn(play.world, thingRect(plate.thing)).some((b) => b.kind === 'player' && b.ground && memberOf(play, b.id)?.asleep === false),
  );
  if (relight(play, events)) squish(play, events);
  for (const m of play.members) {
    if (!m.caught || t < m.ghostUntil) continue;
    m.caught = false;
    squish(play, events, m);
  }

  for (const e of stepWorld(play.world, dtMs)) {
    if (e.type === 'out' && e.side === 'bottom') {
      const m = memberOf(play, e.body);
      if (m) knock(play, m, events, false);
    } else if (e.type === 'jump') {
      events.push({ type: 'jump', id: e.body });
    }
  }

  for (const m of play.members) {
    const body = getBody(play.world, m.id);
    if (!body) continue;
    const home = m.respawnAt === null && body.active && body.ground && overlaps(body, thingRect(play.rig.doors[m.role]));
    if (home && m.homeSince === null) {
      m.homeSince = now(play);
      events.push({ type: 'home', id: m.id, home: true });
    } else if (!home && m.homeSince !== null) {
      m.homeSince = null;
      events.push({ type: 'home', id: m.id, home: false });
    }
  }
  return events;
}
