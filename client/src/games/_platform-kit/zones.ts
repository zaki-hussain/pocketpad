// Zones: rectangles that change how bodies move inside them. Water (floaty,
// with drag), lava (a hazard), currents and wind (a flow that pulls bodies
// along), and any of them can rise. All plain data, inside world.state.zones.
//
// Used by: bubble-dive (the cave's water and its currents), balloon-drift
// (gusts), block-builders (rising water), wall-hop (rising lava).
//
//   addZone(world, { id: 'sea', x: 0, y: 0, w: level.width, h: level.height, look: 'water', liquid: true, gravity: 0.25, drag: 2 });
//   addZone(world, { id: 'jet', x, y, w, h, look: 'current', flowX: 420, pull: 3 });
//   addZone(world, { id: 'lava', x: 0, y: level.height, w: level.width, h: 2 * TILE, look: 'lava', liquid: true, hazard: true, rise: 45 });
//   // speeding up the lava: getZone(world, 'lava')!.rise = 60
//
// A body is in a zone when its centre is. Liquid zones also set `submerged`
// (how much of the body is under the surface) and give `enter` and `leave`
// events. Zones in level data (type 'zone') are built by createWorld; see level.ts.

import type { World } from './world.ts';

/** How drawZones draws it: tokens only. `none` is not drawn. */
export type ZoneLook = 'none' | 'water' | 'lava' | 'current' | 'wind';

export interface ZoneDef {
  id: string;
  /** Top-left and size, world units. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** The velocity bodies inside are pulled towards, units/s; and how hard, per second (0 none). */
  flowX?: number;
  flowY?: number;
  pull?: number;
  /** Gravity multiplier inside: 1 unchanged, 0.25 floaty, below 0 lifts. Default 1. */
  gravity?: number;
  /** Speed lost per second inside, as a rate (2: about 86% gone in a second). Default 0. */
  drag?: number;
  /** A liquid: sets `submerged`, gives `enter` and `leave` events. Default false. */
  liquid?: boolean;
  /** Touching it is a `hazard` event. Default false. */
  hazard?: boolean;
  /** Units/s its top edge moves up (its bottom stays). Default 0. */
  rise?: number;
  /** Highest y its top edge rises to. Default: the top of the level. */
  riseTo?: number;
  /** Default 'none'. */
  look?: ZoneLook;
  tag?: string;
}

export interface Zone {
  readonly id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  flowX: number;
  flowY: number;
  pull: number;
  gravity: number;
  drag: number;
  liquid: boolean;
  hazard: boolean;
  rise: number;
  riseTo: number;
  look: ZoneLook;
  tag: string;
}

export function addZone(world: World, def: ZoneDef): Zone {
  if (world.state.zones.some((z) => z.id === def.id)) throw new Error(`platform-kit: a zone '${def.id}' already exists`);
  const z: Zone = {
    id: def.id,
    x: def.x,
    y: def.y,
    w: def.w,
    h: def.h,
    flowX: def.flowX ?? 0,
    flowY: def.flowY ?? 0,
    pull: def.pull ?? 0,
    gravity: def.gravity ?? 1,
    drag: def.drag ?? 0,
    liquid: def.liquid ?? false,
    hazard: def.hazard ?? false,
    rise: def.rise ?? 0,
    riseTo: def.riseTo ?? 0,
    look: def.look ?? 'none',
    tag: def.tag ?? '',
  };
  world.state.zones.push(z);
  return z;
}

export function removeZone(world: World, id: string): void {
  world.state.zones = world.state.zones.filter((z) => z.id !== id);
  for (const b of world.state.bodies) b.zones = b.zones.filter((zid) => zid !== id);
}

export function getZone(world: World, id: string): Zone | undefined {
  return world.state.zones.find((z) => z.id === id);
}
