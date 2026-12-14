// Movers: kinematic boxes that travel between stops, or towards a point the
// game sets, and carry whatever stands on them (players, boxes, bodies on
// bodies) with no jitter, on either face for bodies whose gravity points up.
// They push bodies out of their way; when a body cannot go, a mover either
// stops and waits (`onBlock: 'stop'`, the default) or crushes it (a `crush`
// event). A mover can be a hazard, and can be not solid at all: a path
// follower for things the game draws (a jelly, a moving anchor point).
// All plain data, inside world.state.platforms.
//
// Used by: lifts and gates on switches (colour-gates, heavy-and-light,
// magnet-mates), the ferry (gravity-grab), sliders (wall-hop, balloon-drift),
// jellies (bubble-dive), moving anchors (swing-rush), hooks on wires (rope-pals).
//
//   addPlatform(world, { id: 'lift', x, y, w: 3 * TILE, h: TILE / 2, path: [{ x: 0, y: -4 * TILE }], running: false });
//   const lift = getPlatform(world, 'lift')!;
//   sendPlatform(lift, 1);      // a plate is pressed: go to the top stop and stay
//   sendPlatform(lift, 0);      // let go: come back down
//   aimPlatform(lift, x, y);    // or any point, changed every step if the game likes
//   lift.running = true;        // or: go round its stops for ever
//   addPlatform(world, { id: 'jelly', x, y, w: 40, h: 40, path, kind: 'none', hazard: true, look: 'none' });
//
// Platforms in level data (type 'platform') are built by createWorld; see level.ts.
// Stops are in world units; `path` in a PlatformDef is offsets from the start.

import type { Vec2 } from '../../sdk/helpers.ts';
import { PLATFORM_SPEED, PLATFORM_WAIT_MS } from './tuning.ts';
import type { World } from './world.ts';

export type PlatformKind = 'solid' | 'oneway' | 'none';

export interface PlatformDef {
  id: string;
  /** Top-left at the first stop, and size. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Further stops, as offsets from the start. None: it stays put until the game moves it. */
  path?: readonly Vec2[];
  /** Units/s. Default PLATFORM_SPEED. */
  speed?: number;
  /** Ms it rests at each stop. Default PLATFORM_WAIT_MS. */
  waitMs?: number;
  /** After the last stop: straight back to the first (true), or back through the stops (false, default). */
  loop?: boolean;
  /** Travels its stops on its own. Default true. */
  running?: boolean;
  /** solid (default) all round; oneway: land on it, jump up through it; none: bodies pass through. */
  kind?: PlatformKind;
  /** Touching it is a `hazard` event (spiked sliders, jellies). Default false. */
  hazard?: boolean;
  /** When a body is in its way and cannot be pushed: wait until it can go on (default), or crush the body. */
  onBlock?: 'stop' | 'crush';
  /** Default 'platform'. */
  look?: 'platform' | 'block' | 'none';
  /** The game's label. The kit never reads it. */
  tag?: string;
}

export interface Platform {
  readonly id: string;
  /** Top-left now, and size. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Top-left at the start of the last step, for drawing and carrying. */
  px: number;
  py: number;
  /** How far it moved in the last step, as units/s: riders that jump off keep it. */
  vx: number;
  vy: number;
  /** Every stop, top-left, in world units; the first is where it started. */
  stops: Vec2[];
  speed: number;
  waitMs: number;
  loop: boolean;
  running: boolean;
  kind: PlatformKind;
  hazard: boolean;
  onBlock: 'stop' | 'crush';
  look: 'platform' | 'block' | 'none';
  tag: string;
  /** The stop it is heading for. */
  next: number;
  /** +1 forwards through the stops, -1 back (ping-pong). */
  dir: 1 | -1;
  /** Ms left resting at a stop. */
  wait: number;
  /** A point (top-left) it was sent to and stays at; null while it goes round its stops. */
  target: Vec2 | null;
  /** It wanted to move this step and something it could not push stopped it. */
  blocked: boolean;
}

export function addPlatform(world: World, def: PlatformDef): Platform {
  if (world.state.platforms.some((p) => p.id === def.id)) throw new Error(`platform-kit: a platform '${def.id}' already exists`);
  const stops: Vec2[] = [{ x: def.x, y: def.y }, ...(def.path ?? []).map((o) => ({ x: def.x + o.x, y: def.y + o.y }))];
  const p: Platform = {
    id: def.id,
    x: def.x,
    y: def.y,
    w: def.w,
    h: def.h,
    px: def.x,
    py: def.y,
    vx: 0,
    vy: 0,
    stops,
    speed: def.speed ?? PLATFORM_SPEED,
    waitMs: def.waitMs ?? PLATFORM_WAIT_MS,
    loop: def.loop ?? false,
    running: def.running ?? true,
    kind: def.kind ?? 'solid',
    hazard: def.hazard ?? false,
    onBlock: def.onBlock ?? 'stop',
    look: def.look ?? 'platform',
    tag: def.tag ?? '',
    next: stops.length > 1 ? 1 : 0,
    dir: 1,
    wait: 0,
    target: null,
    blocked: false,
  };
  world.state.platforms.push(p);
  return p;
}

export function removePlatform(world: World, id: string): void {
  const state = world.state;
  state.platforms = state.platforms.filter((p) => p.id !== id);
  for (const b of state.bodies) {
    if (b.support === 'platform' && b.supportId === id) {
      b.support = null;
      b.supportId = null;
    }
    if (b.attachedTo === id) b.attachedTo = null;
  }
  for (const l of state.links) if (l.on === id) l.on = null;
}

export function getPlatform(world: World, id: string): Platform | undefined {
  return world.state.platforms.find((p) => p.id === id);
}

/** Sends a platform to one of its stops, where it stays (a lift); null sets it going round its stops again. */
export function sendPlatform(platform: Platform, stop: number | null): void {
  if (stop === null) {
    platform.target = null;
    return;
  }
  const at = platform.stops[Math.max(0, Math.min(platform.stops.length - 1, Math.floor(stop)))]!;
  platform.target = { x: at.x, y: at.y };
}

/** Sends a platform towards any point (its top-left) at its speed, where it stays. Fine to call every step. */
export function aimPlatform(platform: Platform, x: number, y: number): void {
  platform.target = { x, y };
}
