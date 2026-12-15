// Light & Shadow's own rules on top of the platform kit: lamps, the beams they
// throw, which glow blocks are lit, and who can stand where. No ctx and no
// world here, only the parsed level and plain state, so the rules (and the
// level solver in solve.ts) can be tested exactly.
//
//   const rig = buildRig(level);
//   const on = lampsOn(rig, leverOn, pressed);   // levers toggle, plates invert while held
//   const lit = litCells(rig, on);                // 1 where a beam falls
//   glowSolid('light', lit[cell] === 1);          // lit blocks hold Light, dark ones hold Shadow
//
// A lamp shines a straight beam `width` cells wide, down (or sideways for wall
// lamps) from the cell after its own, until it meets a solid tile that is not
// glow: stone stops light, glow blocks let it through.

import type { Level, Thing } from '../_platform-kit/level.ts';
import { linksFrom, thingsOf } from '../_platform-kit/level.ts';
import type { TileType } from '../_platform-kit/tiles.ts';

export type Role = 'light' | 'shadow';
export const ROLES: readonly Role[] = ['light', 'shadow'];

/** The tag on the glow tile type: the blocks lamps light. */
export const GLOW_TAG = 'glow';

export type BeamDir = 'down' | 'up' | 'left' | 'right';

export interface Lamp {
  id: string;
  thing: Thing;
  dir: BeamDir;
  width: number;
  /** Its state with every lever at rest and no plate held. */
  startOn: boolean;
  /** No lever or plate is wired to it: it always shines as it starts. */
  fixed: boolean;
  /** Cell indices its beam covers, in order away from the lamp, column (or row) by column. */
  cells: number[];
  /** Each beam lane (a column for a down lamp) as its first and last cell, for drawing. */
  lanes: { from: number; to: number }[];
}

export interface Switch {
  id: string;
  thing: Thing;
  /** Indices into rig.lamps. */
  lamps: number[];
}

export interface Rig {
  cols: number;
  rows: number;
  tile: number;
  /** 1 where the level has a glow block. */
  glow: Uint8Array;
  lamps: Lamp[];
  levers: Switch[];
  plates: Switch[];
  doors: Record<Role, Thing>;
  starts: Record<Role, Thing>;
}

export function isGlow(tile: TileType): boolean {
  return tile.tag === GLOW_TAG;
}

/** Stone (any solid tile but glow) stops a beam. */
export function stopsLight(tile: TileType): boolean {
  return tile.kind === 'solid' && !isGlow(tile);
}

/** Lit glow holds Light players and lets Shadow through; dark glow the other way round. */
export function glowSolid(role: Role, lit: boolean): boolean {
  return role === 'light' ? lit : !lit;
}

export function other(role: Role): Role {
  return role === 'light' ? 'shadow' : 'light';
}

const DIRS: readonly BeamDir[] = ['down', 'up', 'left', 'right'];

function beamOf(level: Level, thing: Thing, dir: BeamDir, width: number): { cells: number[]; lanes: { from: number; to: number }[] } {
  const { cols, rows } = level;
  const cells: number[] = [];
  const lanes: { from: number; to: number }[] = [];
  const first = -Math.floor((width - 1) / 2);
  const step = dir === 'down' ? [0, 1] : dir === 'up' ? [0, -1] : dir === 'left' ? [-1, 0] : [1, 0];
  const [dc, dr] = step as [number, number];
  for (let k = first; k < first + width; k += 1) {
    // A lane runs along the beam; lanes sit side by side across it.
    let c = thing.col + (dc === 0 ? k : dc);
    let r = thing.row + (dr === 0 ? k : dr);
    let from = -1;
    let to = -1;
    while (c >= 0 && c < cols && r >= 0 && r < rows) {
      const cell = r * cols + c;
      if (stopsLight(level.tiles.types[level.cells[cell]!]!)) break;
      cells.push(cell);
      if (from < 0) from = cell;
      to = cell;
      c += dc;
      r += dr;
    }
    if (from >= 0) lanes.push({ from, to });
  }
  return { cells, lanes };
}

/** Everything about a level's lights that never changes while it is played. */
export function buildRig(level: Level): Rig {
  const glow = new Uint8Array(level.cols * level.rows);
  level.cells.forEach((t, i) => {
    if (isGlow(level.tiles.types[t]!)) glow[i] = 1;
  });
  const lampThings = thingsOf(level, 'lamp');
  const index = new Map(lampThings.map((t, i) => [t.id, i]));
  const wired = new Set<number>();
  const switches = (type: string): Switch[] =>
    thingsOf(level, type).map((thing) => {
      const lamps = linksFrom(level, thing.id)
        .map((id) => index.get(id))
        .filter((i): i is number => i !== undefined);
      lamps.forEach((i) => wired.add(i));
      return { id: thing.id, thing, lamps };
    });
  const levers = switches('lever');
  const plates = switches('plate');
  const lamps = lampThings.map((thing, i): Lamp => {
    const rawDir = thing.props.dir;
    const dir = DIRS.includes(rawDir as BeamDir) ? (rawDir as BeamDir) : 'down';
    const width = Math.max(1, Math.round(Number(thing.props.width ?? 1)));
    const beam = beamOf(level, thing, dir, width);
    return { id: thing.id, thing, dir, width, startOn: thing.props.on !== false, fixed: !wired.has(i), cells: beam.cells, lanes: beam.lanes };
  });
  const one = (type: string): Thing => {
    const found = thingsOf(level, type)[0];
    if (!found) throw new Error(`light-and-shadow: level '${level.name}' has no ${type}`);
    return found;
  };
  return {
    cols: level.cols,
    rows: level.rows,
    tile: level.tile,
    glow,
    lamps,
    levers,
    plates,
    doors: { light: one('sun-door'), shadow: one('moon-door') },
    starts: { light: one('sun-start'), shadow: one('moon-start') },
  };
}

/**
 * Which lamps shine: each starts as the level says, every thrown lever wired
 * to it flips it, and so does every held plate.
 */
export function lampsOn(rig: Rig, leverOn: readonly boolean[], pressed: readonly boolean[]): boolean[] {
  const on = rig.lamps.map((l) => l.startOn);
  const flip = (list: readonly Switch[], active: readonly boolean[]): void => {
    list.forEach((s, i) => {
      if (active[i]) for (const lamp of s.lamps) on[lamp] = !on[lamp];
    });
  };
  flip(rig.levers, leverOn);
  flip(rig.plates, pressed);
  return on;
}

/** 1 for every cell inside a shining beam. */
export function litCells(rig: Rig, on: readonly boolean[]): Uint8Array {
  const lit = new Uint8Array(rig.cols * rig.rows);
  rig.lamps.forEach((lamp, i) => {
    if (on[i]) for (const cell of lamp.cells) lit[cell] = 1;
  });
  return lit;
}

/** The lamp states as one number (bit i: lamp i shines), for caching. */
export function lampKey(on: readonly boolean[]): number {
  let key = 0;
  on.forEach((v, i) => {
    if (v) key |= 1 << i;
  });
  return key;
}
