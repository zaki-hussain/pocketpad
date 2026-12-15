// One crew's copy of a room: a platform-kit world plus Heavy & Light's rules.
// No ctx here: the host feeds the bodies from the phones and turns the events
// into sounds, phones and points, so the rules can be stepped and tested on
// their own (the scripted runs through every room do exactly that).
//
// The kit runs the bodies, tiles, lift, crate and crumbling. On top of it:
//   - Heavies and Lights: their own sizes, speeds and jumps (`tune`), and
//     Lights can stand on Heavies (the `contact` hook), never the other way
//   - only Heavies push crates (`canPush`)
//   - plates (a Heavy or a crate), switches (anything), lamps and wires
//   - gates and bridges, opened and closed through `solidFor`, never shut on
//     anyone; lifts sent to their far stop while powered; fans that blow only
//     Lights upwards (`forces`)
//   - cracks that break under a heavy thing (its `land` events and the tiles
//     under its feet)
//   - falling out of the room or onto spikes: back at the start after a second
//   - the door, which counts the crew in

import {
  addBody,
  addForce,
  bodiesIn,
  createWorld,
  crumbleTile,
  getBody,
  getPlatform,
  getZone,
  jumpFor,
  makeTileset,
  parseLevel,
  sendPlatform,
  setTile,
  stepWorld,
  teleport,
  thingRect,
  thingsOf,
  tileAt,
  tuned,
  TILE,
} from '../_platform-kit/index.ts';
import type { Body, Level, Thing, Tuning, World, WorldHooks } from '../_platform-kit/index.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Role } from './crews.ts';
import { HL_TILES, ROOMS, levelFor } from './levels.ts';
import type { Stats } from './scoring.ts';
import { power, wiringOf } from './wiring.ts';
import type { PieceKind, SourceKind, Wiring } from './wiring.ts';

// ---------------------------------------------------------------------------
// Tuning: world units (a tile is TILE, 64), units a second, ms.
// ---------------------------------------------------------------------------

/** Too wide and too tall for any one-tile gap. */
export const HEAVY_W = 88;
export const HEAVY_H = 102;
/** Fits a one-tile vent or hole. */
export const LIGHT_W = 46;
export const LIGHT_H = 46;
/** A Heavy: slow, a jump of 1.3 tiles (up one step, never two), quick to land. */
export const HEAVY_TUNE: Partial<Tuning> = { ...jumpFor(1.3 * TILE, 300), runSpeed: 4.5 * TILE };
/** A Light: quick, a jump of 3.4 tiles (a three-tile ledge, never four), floatier. */
export const LIGHT_TUNE: Partial<Tuning> = { ...jumpFor(3.4 * TILE, 420), runSpeed: 6 * TILE };
/** Off the room or on spikes: back at the start after this. */
export const RESPAWN_MS = 1000;
/** A fan carries Lights up at about this speed. */
export const FAN_RISE = 6 * TILE;
/** How hard a fan brings a Light to that speed, per second. */
export const FAN_PULL = 10;
/** Gates and bridges are drawn opening or closing over this long. */
export const PIECE_MS = 250;
/** A Light this far into a Heavy's head still counts as on top of it. */
const STAND_SLACK = 10;
/** Plates and switches: the part of the cell that counts, in from each side and up from the floor. */
const PRESS_INSET = 14;
const PRESS_DEPTH = 20;

export const TILESET = makeTileset(HL_TILES);

export interface Member {
  id: string;
  role: Role;
}

export type RoomEvent =
  | { type: 'jump'; id: string }
  | { type: 'land'; id: string; speed: number }
  | { type: 'press'; source: string; kind: SourceKind; on: boolean }
  | { type: 'piece'; piece: string; kind: PieceKind; on: boolean }
  | { type: 'crack'; by: string | null }
  | { type: 'fall'; id: string }
  | { type: 'back'; id: string }
  | { type: 'door'; id: string; inside: boolean }
  | { type: 'clear' };

export interface CrewRoom {
  /** Which room, 0-based. */
  index: number;
  name: string;
  level: Level;
  world: World;
  members: Member[];
  wiring: Wiring;
  seed: number;
  /** The start door's spots: centre x and the floor under it, in level order. Heavies get the first (see spotOf). */
  spawns: { x: number; floor: number }[];
  sources: Thing[];
  door: Thing;
  /** Gates and bridges by cell (row * cols + col). */
  cellPiece: Map<number, string>;
  pieceArea: Map<string, Rect>;
  pressed: Set<string>;
  lit: Set<string>;
  /** Pieces working now: gates open, bridges out, lifts up, fans blowing. */
  on: Set<string>;
  /** 0..1, how far each gate and bridge is drawn open or out. */
  shown: Map<string, number>;
  /** Members falling, and the ms until they are back at the start. */
  away: Map<string, number>;
  inside: Set<string>;
  /** The first member into the door this room. */
  firstIn: string | null;
  cleared: boolean;
  /** Who stands on each pressed source, for drawing and the awards. */
  holders: Map<string, string[]>;
}

/** A crew's copy of room `index`, for these members in crew order. */
export function buildRoom(index: number, members: readonly Member[], seed: number): CrewRoom {
  const room = ROOMS[index]!;
  const level = parseLevel(levelFor(room.source, members.length), TILESET);
  const wiring = wiringOf(level);
  const cellPiece = new Map<number, string>();
  const pieceArea = new Map<string, Rect>();
  for (const t of level.things) {
    if (t.type !== 'gate' && t.type !== 'bridge') continue;
    pieceArea.set(t.id, thingRect(t));
    for (let r = t.row; r < t.row + t.rows; r++) for (let c = t.col; c < t.col + t.cols; c++) cellPiece.set(r * level.cols + c, t.id);
  }
  const spawns = thingsOf(level, 'spawn').map((s) => ({ x: s.x, floor: s.y + s.h / 2 }));
  const crew: CrewRoom = {
    index,
    name: room.name,
    level,
    world: null as unknown as World,
    members: members.map((m) => ({ ...m })),
    wiring,
    seed,
    spawns,
    sources: level.things.filter((t) => t.type === 'plate' || t.type === 'switch'),
    door: thingsOf(level, 'exit')[0]!,
    cellPiece,
    pieceArea,
    pressed: new Set(),
    lit: new Set(),
    on: new Set(),
    shown: new Map(),
    away: new Map(),
    inside: new Set(),
    firstIn: null,
    cleared: false,
    holders: new Map(),
  };
  fresh(crew);
  return crew;
}

/** Back to the start of the room: a new world, everyone at their spawn, nothing pressed. */
export function resetRoom(room: CrewRoom): void {
  fresh(room);
}

/**
 * A member's spot at the start door. Heavies take the first spots, in crew
 * order, then the Lights: every room is laid out for that, whichever seats
 * the roles fall on (a Heavy on the fourth spot of Crack Down would stand on
 * the crack by the start and break it before the Lights could cross).
 */
export function spotOf(room: CrewRoom, id: string): { x: number; floor: number } {
  const order = [...room.members.filter((m) => m.role === 'heavy'), ...room.members.filter((m) => m.role !== 'heavy')];
  const i = Math.max(0, order.findIndex((m) => m.id === id));
  return room.spawns[i % room.spawns.length]!;
}

function fresh(room: CrewRoom): void {
  room.world = createWorld(room.level, { seed: room.seed, hooks: hooksFor(room) });
  room.members.forEach((m) => {
    const spot = spotOf(room, m.id);
    const heavy = m.role === 'heavy';
    const h = heavy ? HEAVY_H : LIGHT_H;
    addBody(room.world, {
      id: m.id,
      x: spot.x,
      y: spot.floor - h / 2,
      w: heavy ? HEAVY_W : LIGHT_W,
      h,
      tag: m.role,
      mass: heavy ? 3 : 1,
      tune: heavy ? HEAVY_TUNE : LIGHT_TUNE,
      facing: 1,
    });
  });
  room.pressed.clear();
  room.lit.clear();
  room.on.clear();
  room.shown.clear();
  room.away.clear();
  room.inside.clear();
  room.holders.clear();
  room.firstIn = null;
  room.cleared = false;
}

function hooksFor(room: CrewRoom): WorldHooks {
  return {
    solidFor(_body, tile, col, row) {
      if (tile.tag !== 'gate' && tile.tag !== 'bridge') return undefined;
      const piece = room.cellPiece.get(row * room.level.cols + col);
      if (!piece) return undefined;
      const on = room.on.has(piece);
      if (tile.tag === 'gate') return on ? 'empty' : undefined;
      return on ? undefined : 'empty';
    },
    contact(a, b) {
      if (a.kind !== 'player' || b.kind !== 'player' || a.tag === b.tag) return a.kind === 'player' && b.kind === 'player' ? 'none' : undefined;
      const light = a.tag === 'light' ? a : b;
      const heavy = light === a ? b : a;
      return light.y + light.h / 2 <= heavy.y - heavy.h / 2 + STAND_SLACK ? 'stand' : 'none';
    },
    canPush(body) {
      return body.kind === 'box' || body.tag === 'heavy';
    },
    forces(world) {
      for (const [id, piece] of room.wiring.pieces) {
        if (piece.kind !== 'fan' || !room.on.has(id)) continue;
        for (const b of world.state.bodies) {
          if (!b.active || b.tag !== 'light' || !b.zones.includes(id)) continue;
          const g = tuned(world, b, 'gravity') * tuned(world, b, 'fallGravity');
          addForce(b, 0, -g + FAN_PULL * (-FAN_RISE - b.vy));
        }
      }
    },
  };
}

const isHeavyThing = (b: Body): boolean => b.kind === 'box' || b.tag === 'heavy';

/** The part of a plate's or switch's cell that counts as standing on it. */
export function pressRect(t: Thing): Rect {
  const r = thingRect(t);
  return { x: r.x + PRESS_INSET, y: r.y + r.h - PRESS_DEPTH, w: r.w - PRESS_INSET * 2, h: PRESS_DEPTH };
}

function breakCrack(room: CrewRoom, col: number, row: number, by: Body, events: RoomEvent[], stats: Map<string, Stats> | null): void {
  if (tileAt(room.world, col, row).name !== 'crack') return;
  setTile(room.world, col, row, 'crack-going');
  crumbleTile(room.world, col, row);
  const who = by.kind === 'player' ? by.id : null;
  events.push({ type: 'crack', by: who });
  const s = who ? stats?.get(who) : undefined;
  if (s) s.cracks += 1;
}

/**
 * One fixed step. `awake` says whether a member's phone is connected: the door
 * waits only for those. `stats` collects the awards, by player id.
 */
export function stepRoom(room: CrewRoom, dtMs: number, awake: (id: string) => boolean, stats: Map<string, Stats> | null = null): RoomEvent[] {
  const events: RoomEvent[] = [];
  const world = room.world;
  const memberIds = new Set(room.members.map((m) => m.id));

  // Back from a fall.
  for (const [id, left] of room.away) {
    const next = left - dtMs;
    if (next > 0) {
      room.away.set(id, next);
      continue;
    }
    room.away.delete(id);
    const body = getBody(world, id);
    if (!body || !room.members.some((m) => m.id === id)) continue;
    const spot = spotOf(room, id);
    teleport(body, spot.x, spot.floor - body.h / 2);
    body.active = true;
    events.push({ type: 'back', id });
  }

  const boxStarts = new Map(thingsOf(room.level, 'box').map((t) => [t.id, t]));
  for (const e of stepWorld(world, dtMs)) {
    if (e.type === 'jump' && memberIds.has(e.body)) events.push({ type: 'jump', id: e.body });
    else if (e.type === 'land') {
      const body = getBody(world, e.body);
      if (!body) continue;
      if (memberIds.has(e.body)) events.push({ type: 'land', id: e.body, speed: e.speed });
      if (isHeavyThing(body)) for (const c of e.cells) breakCrack(room, c.col, c.row, body, events, stats);
    } else if ((e.type === 'out' && e.side === 'bottom') || e.type === 'hazard') {
      const body = getBody(world, e.body);
      if (!body || !body.active) continue;
      if (memberIds.has(body.id)) {
        body.active = false;
        room.away.set(body.id, RESPAWN_MS);
        room.inside.delete(body.id);
        events.push({ type: 'fall', id: body.id });
      } else if (body.kind === 'box') {
        const start = boxStarts.get(body.id);
        if (start) teleport(body, start.x, start.y);
      }
    }
  }

  // A heavy thing standing on a crack breaks it, even without a landing.
  for (const b of world.state.bodies) {
    if (!b.active || !isHeavyThing(b)) continue;
    for (const t of b.touches) if (t.side === 'bottom' && t.what === 'tile' && t.tile === 'crack') breakCrack(room, t.col, t.row, b, events, stats);
  }

  // Plates and switches.
  room.holders.clear();
  const pressed = new Set<string>();
  for (const s of room.sources) {
    const on = bodiesIn(world, pressRect(s)).filter((b) => (s.type === 'plate' ? isHeavyThing(b) : true));
    if (on.length === 0) continue;
    pressed.add(s.id);
    const people = on.filter((b) => b.kind === 'player').map((b) => b.id);
    room.holders.set(s.id, people);
    for (const id of people) {
      const st = stats?.get(id);
      if (!st) continue;
      if (s.type === 'plate') st.plateMs += dtMs;
      else st.switchMs += dtMs;
    }
  }
  for (const s of room.sources) {
    const was = room.pressed.has(s.id);
    const is = pressed.has(s.id);
    if (was !== is) events.push({ type: 'press', source: s.id, kind: s.type as SourceKind, on: is });
  }
  room.pressed = pressed;

  // What that powers. Gates never shut on anyone, and bridges never appear under anyone.
  const p = power(room.wiring, pressed);
  room.lit = p.lamps;
  for (const [id, piece] of room.wiring.pieces) {
    const want = p.pieces.has(id);
    const was = room.on.has(id);
    let is = want;
    if (want !== was && (piece.kind === 'gate' ? !want : piece.kind === 'bridge' ? want : false)) {
      const area = room.pieceArea.get(id);
      if (area && bodiesIn(world, area).length > 0) is = was;
    }
    if (is === was) continue;
    if (is) room.on.add(id);
    else room.on.delete(id);
    events.push({ type: 'piece', piece: id, kind: piece.kind, on: is });
    if (piece.kind === 'lift') {
      const lift = getPlatform(world, id);
      if (lift) sendPlatform(lift, is ? 1 : 0);
    } else if (piece.kind === 'fan') {
      const zone = getZone(world, id);
      if (zone) zone.look = is ? 'wind' : 'none';
    }
  }
  for (const [id, piece] of room.wiring.pieces) {
    if (piece.kind !== 'gate' && piece.kind !== 'bridge') continue;
    const target = room.on.has(id) ? 1 : 0;
    const now = room.shown.get(id) ?? 0;
    const step = dtMs / PIECE_MS;
    room.shown.set(id, now < target ? Math.min(target, now + step) : Math.max(target, now - step));
  }

  // The door.
  const door = thingRect(room.door);
  for (const m of room.members) {
    const body = getBody(world, m.id);
    const inside = !!body && body.active && body.x > door.x && body.x < door.x + door.w && body.y > door.y && body.y < door.y + door.h;
    if (inside === room.inside.has(m.id)) continue;
    if (inside) {
      room.inside.add(m.id);
      if (!room.firstIn) room.firstIn = m.id;
    } else room.inside.delete(m.id);
    events.push({ type: 'door', id: m.id, inside });
  }
  if (!room.cleared) {
    const waiting = room.members.filter((m) => awake(m.id));
    if (room.inside.size > 0 && waiting.every((m) => room.inside.has(m.id))) {
      room.cleared = true;
      events.push({ type: 'clear' });
    }
  }
  return events;
}
