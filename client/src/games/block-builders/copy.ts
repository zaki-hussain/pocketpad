// Block Builders: one crew's copy of a level, on a kit world. A try starts with
// the crew at the spawns, a fresh stock and the water low; it ends cleared
// (every awake member standing in the door) or flooded (the water touched an awake
// member, reached the sill, or the crew voted to reset). No ctx: the host feeds
// it sticks and presses and the game clock, and hears back through events, so
// the tests can play it directly.

import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Rect } from '../../sdk/helpers.ts';
import {
  BODY_SIZE,
  TILE,
  addBody,
  addZone,
  createWorld,
  getBody,
  getZone,
  makeTileset,
  overlapsSolid,
  parseLevel,
  removeBody,
  setTile,
  stepWorld,
  teleport,
  thingRect,
  thingsOf,
  tileAt,
} from '../_platform-kit/index.ts';
import type { Body, Level, Tuning, World } from '../_platform-kit/index.ts';
import { landing } from './blocks.ts';
import type { GridCell, KindId, Landing } from './blocks.ts';
import { blocksLeft, dealHands, heirOf, kindFor, receive, votesNeeded } from './crew.ts';
import type { Hand } from './crew.ts';
import { LEVELS, floodSeconds } from './levels.ts';
import { PLACE_COOLDOWN_MS } from './phone.ts';

/** The tile a placed block's cells become. Drawn by the game (art.ts), solid to the kit. */
export const PLACED = 'placed';
export const TILES = makeTileset([{ name: PLACED, kind: 'solid', look: 'custom' }]);

/** Walking speed: 4.5 tiles a second. No jump: a one-tile step is climbed by walking into it. */
export const WALK_SPEED = 4.5 * TILE;
/** Crewmates pass through each other: blocks are the only way up. */
export const TUNING: Partial<Tuning> = { runSpeed: WALK_SPEED, stepUp: TILE, bodyContact: 'none' };

/** The rising water's zone id. */
export const FLOOD = 'flood';
/** A reset vote lasts this long (game ms). */
export const VOTE_MS = 10_000;

const parsed: Level[] = [];
/** A level, parsed once. */
export function levelOf(index: number): Level {
  let level = parsed[index];
  if (!level) {
    level = parseLevel(LEVELS[index]!.source, TILES);
    parsed[index] = level;
  }
  return level;
}

export interface Member {
  id: PlayerId;
  /** Their kind this try, for the button's label when they hold nothing. */
  kind: KindId;
  hands: Hand[];
  awake: boolean;
  /** Caught by the water while asleep: floating, out of the try until woken beside a crewmate. */
  bubble: boolean;
  /** Game ms of their last reset vote. */
  voteAt: number;
  /** Game ms of their last block. */
  placedAt: number;
}

export interface Block {
  id: number;
  kind: KindId;
  owner: PlayerId;
  facing: 1 | -1;
  cells: GridCell[];
  /** World ms it was placed, and rows it fell: for the drop. */
  at: number;
  fell: number;
}

export type Phase = 'play' | 'cleared' | 'flooded' | 'won' | 'gone';
export type FloodCause = 'water' | 'sill' | 'reset';

export interface Copy {
  /** 0-based crew number. */
  crew: number;
  members: Member[];
  level: number;
  /** Tries that ended in a flood or reset on this level. */
  tries: number;
  /** Game ms of each level cleared. */
  cleared: number[];
  world: World;
  phase: Phase;
  /** Game ms the phase began. */
  phaseAt: number;
  cause: FloodCause | null;
  blocks: Block[];
  nextBlock: number;
  /** The door's area, and the sill the water must not reach (world units). */
  exit: Rect;
  sillY: number;
  /** Where the water started this try. */
  waterY0: number;
}

export type CopyEvent =
  | { type: 'placed'; by: PlayerId; kind: KindId; block: Block; lifted: PlayerId[] }
  | { type: 'noRoom'; by: PlayerId }
  | { type: 'vote'; by: PlayerId; votes: number; needed: number }
  | { type: 'bubble'; who: PlayerId }
  | { type: 'flooded'; cause: FloodCause }
  | { type: 'cleared' };

// ---------------------------------------------------------------------------
// Building
// ---------------------------------------------------------------------------

export function createCopy(crew: number, ids: readonly PlayerId[], isAwake: (id: PlayerId) => boolean, level: number, now: number): Copy {
  const members: Member[] = ids.map((id) => ({ id, kind: 'brick', hands: [], awake: isAwake(id), bubble: false, voteAt: -Infinity, placedAt: -Infinity }));
  const copy: Copy = {
    crew,
    members,
    level,
    tries: 0,
    cleared: [],
    world: createWorld(levelOf(level), { tuning: TUNING }),
    phase: 'play',
    phaseAt: now,
    cause: null,
    blocks: [],
    nextBlock: 1,
    exit: { x: 0, y: 0, w: 0, h: 0 },
    sillY: 0,
    waterY0: 0,
  };
  startTry(copy, now);
  return copy;
}

/** A fresh try at the copy's level: new world, crew at the spawns, stock dealt, water low. */
export function startTry(copy: Copy, now: number): void {
  const def = LEVELS[copy.level]!;
  const level = levelOf(copy.level);
  const world = createWorld(level, { tuning: TUNING });
  const spawns = thingsOf(level, 'spawn');
  const exit = thingsOf(level, 'exit')[0]!;
  copy.members.forEach((m, i) => {
    const s = spawns[i % spawns.length]!;
    // Feet on the floor of the spawn's cell.
    addBody(world, { id: m.id, x: s.x, y: s.y + s.h / 2 - BODY_SIZE / 2, facing: 1 });
    m.bubble = false;
    m.voteAt = -Infinity;
    m.placedAt = -Infinity;
  });
  copy.world = world;
  copy.exit = thingRect(exit);
  copy.sillY = exit.y + exit.h / 2;
  copy.waterY0 = (def.water + 0.5) * level.tile;
  const rise = (copy.waterY0 - copy.sillY) / floodSeconds(def, copy.tries);
  addZone(world, {
    id: FLOOD,
    x: 0,
    y: copy.waterY0,
    w: level.width,
    h: level.height + level.tile - copy.waterY0,
    look: 'water',
    liquid: true,
    hazard: true,
    rise,
    riseTo: copy.sillY,
  });
  copy.blocks = [];
  copy.cause = null;
  copy.phase = 'play';
  copy.phaseAt = now;
  deal(copy);
}

/** Deals the level's stock to the awake members; sleepers keep a kind to show. */
function deal(copy: Copy): void {
  const def = LEVELS[copy.level]!;
  const awake = copy.members.filter((m) => m.awake).map((m) => m.id);
  const hands = dealHands(awake, def.kinds, def.stock, copy.level);
  copy.members.forEach((m, i) => {
    m.hands = hands.get(m.id) ?? [];
    m.kind = m.hands[0]?.kind ?? kindFor(i, copy.level, def.kinds);
  });
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export function member(copy: Copy, id: PlayerId): Member | undefined {
  return copy.members.find((m) => m.id === id);
}

/** Members who count: awake and not floating in a bubble. */
export function active(copy: Copy): Member[] {
  return copy.members.filter((m) => m.awake && !m.bubble);
}

/** The water's surface now, world y. */
export function waterTop(copy: Copy): number {
  return getZone(copy.world, FLOOD)?.y ?? copy.waterY0;
}

/** 0 when the water starts, 1 at the sill. */
export function floodShare(copy: Copy): number {
  const span = copy.waterY0 - copy.sillY;
  return span > 0 ? Math.min(1, Math.max(0, (copy.waterY0 - waterTop(copy)) / span)) : 1;
}

/** The column a body stands in and the row its feet are in. */
export function cellOfBody(world: World, b: Body): GridCell {
  const t = world.level.tile;
  return { col: Math.floor(b.x / t), row: Math.floor((b.y + b.h / 2 - 1) / t) };
}

function reserved(copy: Copy, col: number, row: number): boolean {
  const t = copy.world.level.tile;
  const x = (col + 0.5) * t;
  const y = (row + 0.5) * t;
  const e = copy.exit;
  // The door's cells and the row above them stay clear.
  return x > e.x && x < e.x + e.w && y > e.y - t && y < e.y + e.h;
}

/** A block may take this cell: inside the grid, empty, not the door's. */
export function blockFree(copy: Copy, col: number, row: number): boolean {
  const { cols, rows } = copy.world.level;
  if (col < 0 || row < 0 || col >= cols || row >= rows) return false;
  return tileAt(copy.world, col, row).kind === 'empty' && !reserved(copy, col, row);
}

/** Where this member's next block of `hand` would land now; null when there is no room or nothing to place. */
export function ghostOf(copy: Copy, id: PlayerId, hand = 0): Landing | null {
  const m = member(copy, id);
  const b = getBody(copy.world, id);
  const h = m?.hands[hand];
  if (!m || !b || !b.active || !h || h.left <= 0) return null;
  const at = cellOfBody(copy.world, b);
  return landing(h.kind, b.facing, at.col, at.row, (c, r) => blockFree(copy, c, r));
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** Places a block from this member's hand. Null when it does nothing at all (not playing, cooling down). */
export function placeBlock(copy: Copy, id: PlayerId, hand: number, now: number): CopyEvent | null {
  if (copy.phase !== 'play') return null;
  const m = member(copy, id);
  const b = getBody(copy.world, id);
  if (!m || !b || !m.awake || m.bubble || !b.active) return null;
  const h = m.hands[hand];
  if (!h || h.left <= 0) return null;
  if (now - m.placedAt < PLACE_COOLDOWN_MS) return null;
  const land = ghostOf(copy, id, hand);
  if (!land) return { type: 'noRoom', by: id };
  m.placedAt = now;
  h.left -= 1;
  for (const c of land.cells) setTile(copy.world, c.col, c.row, PLACED);
  const block: Block = { id: copy.nextBlock, kind: h.kind, owner: id, facing: b.facing, cells: land.cells, at: copy.world.state.time, fell: land.fell };
  copy.nextBlock += 1;
  copy.blocks.push(block);
  const lifted = settleBodies(copy, block, b);
  return { type: 'placed', by: id, kind: h.kind, block, lifted };
}

/**
 * After a block lands: crewmates inside it are lifted onto it; the placer, if
 * their own block clips them, steps back out of its way. Returns who was lifted.
 */
function settleBodies(copy: Copy, block: Block, placer: Body): PlayerId[] {
  const world = copy.world;
  const t = world.level.tile;
  const lifted: PlayerId[] = [];
  const cellRects = block.cells.map((c) => ({ c, r: { x: c.col * t + 1, y: c.row * t + 1, w: t - 2, h: t - 2 } }));
  for (const body of world.state.bodies) {
    if (!body.active) continue;
    const hit = cellRects.filter(({ r }) => boxMeets(body, r));
    if (hit.length === 0) continue;
    if (body === placer) {
      const front = Math.min(...block.cells.map((c) => (placer.facing > 0 ? c.col : -c.col))) * placer.facing;
      const x = placer.facing > 0 ? front * t - placer.w / 2 - 0.5 : (front + 1) * t + placer.w / 2 + 0.5;
      if (!overlapsSolid(world, placer, { x: x - placer.w / 2, y: placer.y - placer.h / 2, w: placer.w, h: placer.h })) teleport(placer, x, placer.y);
      continue;
    }
    // On top of the block's highest cell in the columns it is in.
    const cols = new Set(hit.map(({ c }) => c.col));
    const top = Math.min(...block.cells.filter((c) => cols.has(c.col)).map((c) => c.row));
    const y = top * t - body.h / 2 - 0.5;
    const rect = { x: body.x - body.w / 2, y: y - body.h / 2, w: body.w, h: body.h };
    if (!overlapsSolid(world, body, rect)) {
      teleport(body, body.x, y);
      lifted.push(body.id);
    }
  }
  return lifted;
}

function boxMeets(b: Body, r: Rect): boolean {
  return b.x - b.w / 2 < r.x + r.w && b.x + b.w / 2 > r.x && b.y - b.h / 2 < r.y + r.h && b.y + b.h / 2 > r.y;
}

/** A held Reset: this member votes. More than half the active crew within VOTE_MS resets the try. */
export function voteReset(copy: Copy, id: PlayerId, now: number): CopyEvent[] {
  if (copy.phase !== 'play') return [];
  const m = member(copy, id);
  if (!m || !m.awake || m.bubble) return [];
  m.voteAt = now;
  const crew = active(copy);
  const votes = crew.filter((x) => now - x.voteAt < VOTE_MS).length;
  const needed = votesNeeded(crew.length);
  const out: CopyEvent[] = [{ type: 'vote', by: id, votes, needed }];
  if (votes >= needed) out.push(flood(copy, 'reset', now));
  return out;
}

/** Votes the copy needs to reset now. */
export function votesNeededFor(copy: Copy): number {
  return votesNeeded(active(copy).length);
}

/** Live votes: who has voted within VOTE_MS. */
export function voters(copy: Copy, now: number): PlayerId[] {
  return active(copy)
    .filter((m) => now - m.voteAt < VOTE_MS)
    .map((m) => m.id);
}

function flood(copy: Copy, cause: FloodCause, now: number): CopyEvent {
  copy.phase = 'flooded';
  copy.phaseAt = now;
  copy.cause = cause;
  copy.tries += 1;
  return { type: 'flooded', cause };
}

// ---------------------------------------------------------------------------
// The step
// ---------------------------------------------------------------------------

/** One fixed step of a copy in play: walking, the water, the door. `move` reads a member's stick (-1..1). */
export function stepCopy(copy: Copy, move: (id: PlayerId) => number, dtMs: number, now: number): CopyEvent[] {
  if (copy.phase !== 'play') return [];
  const out: CopyEvent[] = [];
  const world = copy.world;
  for (const m of copy.members) {
    const b = getBody(world, m.id);
    if (!b) continue;
    b.move = m.awake && !m.bubble ? Math.max(-1, Math.min(1, move(m.id))) : 0;
  }
  for (const e of stepWorld(world, dtMs)) {
    if (e.type !== 'hazard' || e.zone !== FLOOD) continue;
    const m = member(copy, e.body);
    if (!m || m.bubble) continue;
    if (m.awake) {
      out.push(flood(copy, 'water', now));
      return out;
    }
    toBubble(copy, m);
    out.push({ type: 'bubble', who: m.id });
  }
  // A sleeper already standing in water (asleep before it got there, or the water just rose).
  for (const m of copy.members) {
    if (m.awake || m.bubble) continue;
    const b = getBody(world, m.id);
    if (b?.hazard) {
      toBubble(copy, m);
      out.push({ type: 'bubble', who: m.id });
    }
  }
  // Bubbles float on the water.
  const top = waterTop(copy);
  for (const m of copy.members) {
    const b = m.bubble ? getBody(world, m.id) : undefined;
    if (b) teleport(b, b.x, Math.min(b.y, top - b.h * 0.3));
  }
  if (top <= copy.sillY + 0.5) {
    out.push(flood(copy, 'sill', now));
    return out;
  }
  const crew = active(copy);
  if (crew.length > 0 && crew.every((m) => standingInDoor(copy, getBody(world, m.id)))) {
    copy.phase = 'cleared';
    copy.phaseAt = now;
    copy.cleared.push(now);
    out.push({ type: 'cleared' });
  }
  return out;
}

/** On the door's floor, centre inside the doorway: a body just brushing it, or falling past, does not count. */
export function standingInDoor(copy: Copy, b: Body | undefined): boolean {
  if (!b || !b.active || !b.ground) return false;
  const e = copy.exit;
  return b.x >= e.x && b.x <= e.x + e.w && Math.abs(b.y + b.h / 2 - (e.y + e.h)) < 2;
}

function toBubble(copy: Copy, m: Member): void {
  m.bubble = true;
  const b = getBody(copy.world, m.id);
  if (b) {
    b.active = false;
    b.move = 0;
  }
}

/** Moves on after a clear: the next level, or 'won' after the last. */
export function nextLevel(copy: Copy, now: number): void {
  if (copy.level + 1 >= LEVELS.length) {
    copy.phase = 'won';
    copy.phaseAt = now;
    return;
  }
  copy.level += 1;
  copy.tries = 0;
  startTry(copy, now);
}

// ---------------------------------------------------------------------------
// Joining and leaving
// ---------------------------------------------------------------------------

/** Passes a member's blocks to the active crewmate holding the fewest. */
function passOn(copy: Copy, m: Member): PlayerId | null {
  if (blocksLeft(m.hands) <= 0) return null;
  const candidates = active(copy)
    .filter((x) => x.id !== m.id)
    .map((x) => x.id);
  const heir = heirOf(candidates, new Map(copy.members.map((x) => [x.id, x.hands])));
  if (!heir) return null;
  receive(member(copy, heir)!.hands, m.hands);
  m.hands = [];
  return heir;
}

/** A phone dropped: the member idles, counts for nothing, and their blocks pass on. Returns who got them. */
export function sleep(copy: Copy, id: PlayerId): PlayerId | null {
  const m = member(copy, id);
  if (!m || !m.awake) return null;
  m.awake = false;
  m.voteAt = -Infinity;
  const b = getBody(copy.world, id);
  if (b) b.move = 0;
  return copy.phase === 'play' ? passOn(copy, m) : null;
}

/** Back: they carry on where they are, or beside a crewmate if the water had them. Blocks again from the next try. */
export function wake(copy: Copy, id: PlayerId): void {
  const m = member(copy, id);
  if (!m || m.awake) return;
  m.awake = true;
  if (!m.bubble) return;
  const b = getBody(copy.world, id);
  const mates = active(copy).filter((x) => x.id !== id);
  const doorX = copy.exit.x + copy.exit.w / 2;
  let best: Body | null = null;
  for (const x of mates) {
    const mb = getBody(copy.world, x.id);
    if (mb && (!best || Math.abs(mb.x - doorX) < Math.abs(best.x - doorX))) best = mb;
  }
  if (!b || !best) return;
  teleport(b, best.x, best.y);
  b.active = true;
  b.hazard = false;
  m.bubble = false;
}

/** Kicked or gone: out of the copy at once. Their blocks pass on. */
export function removeMember(copy: Copy, id: PlayerId): void {
  const m = member(copy, id);
  if (!m) return;
  if (copy.phase === 'play') passOn(copy, m);
  copy.members = copy.members.filter((x) => x.id !== id);
  removeBody(copy.world, id);
  if (copy.members.length === 0) copy.phase = 'gone';
}
