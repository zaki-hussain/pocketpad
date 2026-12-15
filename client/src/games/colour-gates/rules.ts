// The rules of one crew's copy of a level, on the platform kit's world. No ctx:
// the host feeds it the game clock, sets each body's stick and jump (readPad),
// and hears back through events. Tests build and step it directly.
//
//   gates   tiles in a slot's colour: solid for everyone but the slot's owner,
//           open for everyone while one of that slot's plates is pressed, and
//           never closing on someone standing in them
//   plates  pressed by their owner standing on them (by anyone once the owner
//           is gone or long asleep: the slot is then "neutral")
//   lifts   movers tagged with a slot: up while its plate is pressed, back down
//           when let go; once the crew is missing someone (a colour gone
//           neutral), any lift also rises while a member rides it, so whoever
//           is left can always get back up
//   exit    cleared when every member who counts stands in it for EXIT_HOLD_MS
//   reset   a vote: more than half the awake crew within VOTE_MS

import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Rect } from '../../sdk/helpers.ts';
import {
  TILE,
  addBody,
  bodiesIn,
  createWorld,
  getBody,
  jumpFor,
  makeTileset,
  overlaps,
  parseLevel,
  removeBody,
  sendPlatform,
  stepWorld,
  thingRect,
  thingsOf,
} from '../_platform-kit/index.ts';
import type { Body, Level, LevelSource, Platform, Thing, Tileset, Tuning, World, WorldEvent } from '../_platform-kit/index.ts';
import { GATE_TILES, LEVELS } from './levels.ts';
import type { CrewSize } from './levels.ts';

// ---------------------------------------------------------------------------
// Tuning. World units are stage pixels at zoom 1 (a tile is TILE); times in ms.
// ---------------------------------------------------------------------------

/** How high a full jump rises: two-tile steps can be climbed, three cannot. */
export const JUMP_TILES = 2.4;
export const JUMP_APEX_MS = 360;
export const RUN_TILES = 6;

export const TUNING: Partial<Tuning> = {
  ...jumpFor(JUMP_TILES * TILE, JUMP_APEX_MS),
  fallGravity: 1.4,
  runSpeed: RUN_TILES * TILE,
  runAccel: (RUN_TILES * TILE) / 0.08,
  runDecel: (RUN_TILES * TILE) / 0.07,
  airAccel: ((RUN_TILES * TILE) / 0.08) * 0.7,
  airDecel: ((RUN_TILES * TILE) / 0.07) * 0.4,
  coyoteMs: 100,
  jumpBufferMs: 120,
  wallJump: false,
  bodyContact: 'none',
};

/** Lift speeds, units a second. */
export const LIFT_UP = 3 * TILE;
export const LIFT_DOWN = 2 * TILE;
/** A plate lets go this long after the feet leave it, so a hop on it does not flicker the gates. */
export const PLATE_GRACE_MS = 100;
/** Gates open and close over this long (drawing only: collision changes at once). */
export const GATE_ANIM_MS = 200;
/** Everyone in the exit this long clears the level. */
export const EXIT_HOLD_MS = 600;
/** A reset vote stands this long. */
export const VOTE_MS = 10_000;
/** Asleep this long, a member's colour goes neutral until they are back. */
export const ASLEEP_NEUTRAL_MS = 15_000;

export const SLOTS = [1, 2, 3, 4] as const;

const TILES: Tileset = makeTileset(GATE_TILES);

export function tileset(): Tileset {
  return TILES;
}

/** The version of a level for a crew size. */
export function levelSource(levelIndex: number, size: CrewSize): LevelSource {
  const set = LEVELS[levelIndex];
  if (!set) throw new Error(`colour-gates: no level ${levelIndex}`);
  return set.sizes[size];
}

export function buildLevel(levelIndex: number, size: CrewSize): Level {
  return parseLevel(levelSource(levelIndex, size), TILES);
}

/** The crew size whose levels a crew of `n` plays. */
export function crewSize(n: number): CrewSize {
  return n <= 2 ? 2 : n >= 4 ? 4 : 3;
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

export interface Member {
  id: PlayerId;
  /** 1..4: which gates, plates and lifts are theirs. */
  slot: number;
  /** Kicked or left for good: no body, and their slot is neutral. */
  gone: boolean;
  /** Game time they fell asleep (phone locked or dropped); null while awake. */
  asleepAt: number | null;
}

export interface Copy {
  members: Member[];
  /** Which version of each level this crew plays: the size it started with. */
  size: CrewSize;
  levelIndex: number;
  level: Level;
  world: World;
  /** By slot (index 0 unused). */
  open: boolean[];
  /** 0 shut .. 1 open, eased for drawing. */
  openness: number[];
  /** A plate of the slot is pressed now (with the grace). */
  held: boolean[];
  pressedAt: number[];
  neutral: boolean[];
  /** Lifts of the slot are going up. */
  lifting: boolean[];
  /** Gate cells of each slot, as world rectangles. */
  gates: Rect[][];
  plates: Thing[];
  /** Where feet press each plate (plateRect), in the order of `plates`. */
  plateRects: Rect[];
  exit: Thing | null;
  exitRect: Rect | null;
  /** Game time a member last rode each lift (by lift id), for lifts that rise under a rider. */
  riddenAt: Map<string, number>;
  home: Set<PlayerId>;
  homeMs: number;
  cleared: boolean;
  /** Who reached the exit first on this level (for the award); null until someone does. */
  firstHome: PlayerId | null;
  /** Reset votes: player id to the game time the vote runs out. */
  votes: Map<PlayerId, number>;
  /** Help already counted on this level: `${helper}|${helped}|${what}`. */
  helped: Set<string>;
  /** For each body, the slots whose gates it was in last step, as bits (1 << slot). */
  inGates: Map<PlayerId, number>;
  /** Lifts by slot, for the platform list they were found in. */
  liftCache: { from: Platform[]; bySlot: Platform[][] } | null;
}

export type CopyEvent =
  | { type: 'plate'; slot: number; on: boolean }
  | { type: 'gate'; slot: number; open: boolean }
  | { type: 'lift'; slot: number; up: boolean }
  | { type: 'home'; id: PlayerId; first: boolean }
  | { type: 'away'; id: PlayerId }
  /** `helper` held the way open (a gate or a lift) for `helped`. */
  | { type: 'help'; helper: PlayerId; helped: PlayerId }
  | { type: 'jump'; id: PlayerId }
  | { type: 'land'; id: PlayerId; speed: number }
  | { type: 'cleared' };

const perSlot = <T>(value: T): T[] => [value, value, value, value, value];

/** Members whose arrival the exit waits for: neither gone nor long asleep. */
export function counted(copy: Copy, now: number): Member[] {
  return copy.members.filter((m) => !m.gone && !isNeutralMember(m, now));
}

/** Awake members: the ones whose reset votes count. */
export function awake(copy: Copy): Member[] {
  return copy.members.filter((m) => !m.gone && m.asleepAt === null);
}

function isNeutralMember(m: Member, now: number): boolean {
  return m.gone || (m.asleepAt !== null && now - m.asleepAt >= ASLEEP_NEUTRAL_MS);
}

export function memberOf(copy: Copy, id: PlayerId): Member | undefined {
  return copy.members.find((m) => m.id === id);
}

export function memberInSlot(copy: Copy, slot: number): Member | undefined {
  return copy.members.find((m) => m.slot === slot);
}

/** A new copy for a crew, in seat order (slot 1 first), on a level. */
export function createCopy(crew: readonly PlayerId[], levelIndex: number, size: CrewSize = crewSize(crew.length)): Copy {
  const members = crew.map((id, i) => ({ id, slot: i + 1, gone: false, asleepAt: null }));
  const copy = {
    members,
    size,
    levelIndex,
    open: perSlot(false),
    openness: perSlot(0),
    held: perSlot(false),
    pressedAt: perSlot(-Infinity),
    neutral: perSlot(false),
    lifting: perSlot(false),
    home: new Set<PlayerId>(),
    homeMs: 0,
    cleared: false,
    firstHome: null,
    votes: new Map<PlayerId, number>(),
    helped: new Set<string>(),
    inGates: new Map<PlayerId, number>(),
    riddenAt: new Map<string, number>(),
    liftCache: null,
  } as unknown as Copy;
  loadLevel(copy, levelIndex);
  return copy;
}

/** Puts the crew at the start of a level: a fresh world, bodies on their spawns, nothing pressed. */
export function loadLevel(copy: Copy, levelIndex: number): void {
  copy.levelIndex = levelIndex;
  copy.level = buildLevel(levelIndex, copy.size);
  copy.helped = new Set();
  startOver(copy);
}

/** Back to the start of the current level (a reset vote, or a resume). */
export function startOver(copy: Copy): void {
  const level = copy.level;
  copy.world = createWorld(level, {
    tuning: TUNING,
    hooks: {
      solidFor: (body, tile) => {
        if (!tile.tag) return undefined;
        const slot = Number(tile.tag);
        return tile.tag === body.tag || copy.open[slot] ? 'empty' : undefined;
      },
    },
  });
  copy.gates = perSlot<Rect[]>([]).map(() => []);
  for (let row = 0; row < level.rows; row += 1) {
    for (let col = 0; col < level.cols; col += 1) {
      const tile = level.tiles.types[level.cells[row * level.cols + col]!];
      if (tile?.tag) copy.gates[Number(tile.tag)]!.push({ x: col * level.tile, y: row * level.tile, w: level.tile, h: level.tile });
    }
  }
  copy.plates = thingsOf(level, 'plate');
  copy.plateRects = copy.plates.map(plateRect);
  copy.exit = thingsOf(level, 'exit')[0] ?? null;
  copy.exitRect = copy.exit ? thingRect(copy.exit) : null;
  copy.liftCache = null;
  const spawns = thingsOf(level, 'spawn');
  for (const m of copy.members) {
    if (m.gone) continue;
    const spot = spawns.find((s) => s.props['slot'] === m.slot) ?? spawns[0]!;
    addBody(copy.world, { id: m.id, x: spot.x, y: spot.y, tag: String(m.slot) });
  }
  copy.open = perSlot(false);
  copy.held = perSlot(false);
  copy.pressedAt = perSlot(-Infinity);
  copy.lifting = perSlot(false);
  copy.home = new Set();
  copy.homeMs = 0;
  copy.cleared = false;
  copy.firstHome = null;
  copy.votes = new Map();
  copy.inGates = new Map();
  copy.riddenAt = new Map();
  // Slots already neutral stay open from the first step.
  for (const slot of SLOTS) {
    copy.open[slot] = copy.neutral[slot]!;
    copy.openness[slot] = copy.neutral[slot] ? 1 : 0;
  }
}

/** Lifts of a slot. */
export function liftsOf(copy: Copy, slot: number): Platform[] {
  const platforms = copy.world.state.platforms;
  if (copy.liftCache?.from !== platforms) {
    copy.liftCache = { from: platforms, bySlot: perSlot<Platform[]>([]).map((_, s) => platforms.filter((p) => p.tag === String(s))) };
  }
  return copy.liftCache.bySlot[slot] ?? [];
}

/** A member who counts (not gone, not long asleep) stands on the lift. */
function ridden(copy: Copy, lift: Platform, now: number): boolean {
  for (const b of copy.world.state.bodies) {
    if (!b.active || b.support !== 'platform' || b.supportId !== lift.id) continue;
    const m = memberOf(copy, b.id);
    if (m && !isNeutralMember(m, now)) return true;
  }
  return false;
}

function bodyOf(copy: Copy, m: Member): Body | undefined {
  return m.gone ? undefined : getBody(copy.world, m.id);
}

/** The lower half of a plate's cell: feet on the floor there press it. */
export function plateRect(plate: Thing): Rect {
  const r = thingRect(plate);
  return { x: r.x + 6, y: r.y + r.h / 2, w: r.w - 12, h: r.h / 2 };
}

/** The body's centre is inside the exit. */
export function isHome(copy: Copy, body: Body): boolean {
  const r = copy.exitRect;
  if (!r) return false;
  return body.x > r.x && body.x < r.x + r.w && body.y > r.y && body.y < r.y + r.h;
}

// ---------------------------------------------------------------------------
// The step
// ---------------------------------------------------------------------------

/**
 * One fixed step. `now` is the game clock (for plates, votes and sleep). Set
 * each body's controls before calling. Returns what happened, in order.
 */
export function stepCopy(copy: Copy, dtMs: number, now: number): CopyEvent[] {
  const events: CopyEvent[] = [];
  if (copy.cleared) return events;

  // Who is neutral now.
  for (const m of copy.members) copy.neutral[m.slot] = isNeutralMember(m, now);

  // Plates, from where everyone stood after the last step.
  const bodies = copy.world.state.bodies;
  copy.plates.forEach((plate, i) => {
    const slot = Number(plate.props['slot']);
    const rect = copy.plateRects[i]!;
    const pressed = bodies.some((b) => b.active && (b.tag === String(slot) || copy.neutral[slot]) && overlaps(b, rect));
    if (pressed) copy.pressedAt[slot] = now;
  });
  for (const slot of SLOTS) {
    const held = now - copy.pressedAt[slot]! <= PLATE_GRACE_MS;
    if (held !== copy.held[slot]) {
      copy.held[slot] = held;
      if (memberInSlot(copy, slot)) events.push({ type: 'plate', slot, on: held });
    }
  }

  // Gates: open while held or neutral, and never shut on a non-owner inside.
  for (const slot of SLOTS) {
    const want = copy.held[slot]! || copy.neutral[slot]!;
    const open = want || (copy.open[slot]! && someoneIn(copy, slot));
    if (open !== copy.open[slot]) {
      copy.open[slot] = open;
      if (memberInSlot(copy, slot)) events.push({ type: 'gate', slot, open });
    }
  }

  // Lifts follow their slot's plates. Once the crew is missing someone, a
  // lift also rises while a member rides it (and a moment after a hop).
  const selfDriven = copy.members.some((m) => copy.neutral[m.slot]);
  for (const slot of SLOTS) {
    const lifts = liftsOf(copy, slot);
    if (lifts.length === 0) continue;
    let rising = false;
    for (const lift of lifts) {
      if (selfDriven && ridden(copy, lift, now)) copy.riddenAt.set(lift.id, now);
      const up = copy.held[slot]! || (selfDriven && now - (copy.riddenAt.get(lift.id) ?? -Infinity) <= PLATE_GRACE_MS);
      if (up) rising = true;
      lift.speed = up ? LIFT_UP : LIFT_DOWN;
      sendPlatform(lift, up ? 1 : 0);
    }
    if (rising !== copy.lifting[slot]) {
      copy.lifting[slot] = rising;
      events.push({ type: 'lift', slot, up: rising });
    }
  }

  for (const e of stepWorld(copy.world, dtMs)) {
    const ev = fromWorld(e);
    if (ev) events.push(ev);
  }

  // Easing for the drawing.
  for (const slot of SLOTS) {
    const target = copy.open[slot] ? 1 : 0;
    const step = dtMs / GATE_ANIM_MS;
    const o = copy.openness[slot]!;
    copy.openness[slot] = target > o ? Math.min(target, o + step) : Math.max(target, o - step);
  }

  countHelp(copy, events);

  // The exit.
  for (const m of copy.members) {
    const body = bodyOf(copy, m);
    const inside = !!body && body.active && isHome(copy, body);
    if (inside && !copy.home.has(m.id)) {
      copy.home.add(m.id);
      const first = copy.firstHome === null;
      if (first) copy.firstHome = m.id;
      events.push({ type: 'home', id: m.id, first });
    } else if (!inside && copy.home.has(m.id)) {
      copy.home.delete(m.id);
      events.push({ type: 'away', id: m.id });
    }
  }
  const needed = counted(copy, now);
  const allHome = needed.length > 0 && needed.every((m) => copy.home.has(m.id));
  copy.homeMs = allHome ? copy.homeMs + dtMs : 0;
  if (copy.homeMs >= EXIT_HOLD_MS) {
    copy.cleared = true;
    events.push({ type: 'cleared' });
  }
  return events;
}

function fromWorld(e: WorldEvent): CopyEvent | null {
  if (e.type === 'jump') return { type: 'jump', id: e.body };
  if (e.type === 'land') return { type: 'land', id: e.body, speed: e.speed };
  return null;
}

/** A body other than the slot's owner overlaps one of its gate cells. */
function someoneIn(copy: Copy, slot: number): boolean {
  const rects = copy.gates[slot]!;
  if (rects.length === 0) return false;
  return copy.world.state.bodies.some((b) => b.active && b.tag !== String(slot) && rects.some((r) => overlaps(b, r)));
}

/**
 * Help: a crew-mate walks into a gate that its owner is holding open, or rides
 * a lift its owner is sending up. Counted once per helper, helped and gate
 * slot or lift on a level, so going back and forth earns nothing.
 */
function countHelp(copy: Copy, events: CopyEvent[]): void {
  for (const body of copy.world.state.bodies) {
    if (!body.active) continue;
    const was = copy.inGates.get(body.id) ?? 0;
    let now = 0;
    for (const slot of SLOTS) {
      if (String(slot) === body.tag) continue;
      const rects = copy.gates[slot]!;
      if (rects.length === 0 || !rects.some((r) => overlaps(body, r))) continue;
      now |= 1 << slot;
      if (!(was & (1 << slot)) && copy.held[slot] && !copy.neutral[slot]) credit(copy, slot, body.id, `g${slot}`, events);
    }
    if (now !== was) copy.inGates.set(body.id, now);
    if (body.support === 'platform' && body.supportId) {
      const lift = copy.world.state.platforms.find((p) => p.id === body.supportId);
      if (lift && lift.tag && lift.tag !== body.tag && lift.vy < 0) {
        const slot = Number(lift.tag);
        if (copy.held[slot] && !copy.neutral[slot]) credit(copy, slot, body.id, `l${lift.id}`, events);
      }
    }
  }
}

function credit(copy: Copy, slot: number, helped: PlayerId, what: string, events: CopyEvent[]): void {
  const helper = memberInSlot(copy, slot);
  if (!helper || helper.gone || helper.id === helped) return;
  const key = `${helper.id}|${helped}|${what}`;
  if (copy.helped.has(key)) return;
  copy.helped.add(key);
  events.push({ type: 'help', helper: helper.id, helped });
}

// ---------------------------------------------------------------------------
// Votes and people
// ---------------------------------------------------------------------------

/** Votes needed to reset: more than half the awake crew. */
export function votesNeeded(copy: Copy): number {
  return Math.floor(awake(copy).length / 2) + 1;
}

/** Votes standing now, from awake members. */
export function votesNow(copy: Copy, now: number): number {
  let n = 0;
  for (const m of awake(copy)) if ((copy.votes.get(m.id) ?? -1) > now) n += 1;
  return n;
}

/**
 * A member votes to reset. Returns the standing votes and the votes needed;
 * `reset` is true when that was enough and the copy has gone back to the start.
 */
export function castVote(copy: Copy, id: PlayerId, now: number): { votes: number; needed: number; reset: boolean } {
  const m = memberOf(copy, id);
  if (!m || m.gone || copy.cleared) return { votes: votesNow(copy, now), needed: votesNeeded(copy), reset: false };
  copy.votes.set(id, now + VOTE_MS);
  const votes = votesNow(copy, now);
  const needed = votesNeeded(copy);
  if (votes >= needed) {
    startOver(copy);
    return { votes: 0, needed, reset: true };
  }
  return { votes, needed, reset: false };
}

/** A member leaves for good: their body goes and their slot turns neutral. */
export function removeMember(copy: Copy, id: PlayerId): void {
  const m = memberOf(copy, id);
  if (!m || m.gone) return;
  m.gone = true;
  copy.votes.delete(id);
  copy.home.delete(id);
  if (getBody(copy.world, id)) removeBody(copy.world, id);
}

export function setAsleep(copy: Copy, id: PlayerId, asleep: boolean, now: number): void {
  const m = memberOf(copy, id);
  if (!m || m.gone) return;
  m.asleepAt = asleep ? (m.asleepAt ?? now) : null;
  if (asleep) copy.votes.delete(id);
}

/** Bodies standing in the exit, for drawing. */
export function homeBodies(copy: Copy): Body[] {
  return copy.exitRect ? bodiesIn(copy.world, copy.exitRect) : [];
}
