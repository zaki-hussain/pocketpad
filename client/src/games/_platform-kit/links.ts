// Links: distance constraints between a body and a fixed point, or between two
// bodies. Ropes (slack until taut), rods (hold their length) and springs
// (stretchy both ways). Solved after the bodies move, over several passes, by
// mass, so a chain of players pulling at once settles instead of shaking; then
// a clean-up pass so a link never drags a body into a wall. All plain data,
// inside world.state.links.
//
// Used by: swing-rush (a rope to an anchor, fixed or riding a mover), rope-pals
// (stretchy ropes between players up to a hard stop, an anchoring player
// pinned in place), and anything that needs a tether.
//
//   const rope = addLink(world, { id: 'swing', a: me.id, x: anchor.x, y: anchor.y });   // length: as it is now
//   addLink(world, { id: 'swing', a: me.id, on: 'mover3', x: 20, y: 0 });              // a point riding a mover
//   rope.length -= 120 * dt;                // reel in; any length, any step
//   removeLink(world, 'swing');             // let go: the body flies on with its speed
//   addLink(world, { id: 'p1-p2', a: 'p1', b: 'p2', length: 3 * TILE, stiffness: 0.02, limit: 5 * TILE });
//   getBody(world, 'p1')!.pinned = true;    // p1 anchors: links pull the others, not p1
//
// A rope only pulls along its line, so a swinging body keeps its speed along
// the arc: a body a link holds (`tethered`) falls with plain gravity and has
// no air braking while it swings. Bodies on links still collide with tiles. Links themselves pass
// through tiles (they are drawn as straight lines).
//
// Anything a link cannot express (magnets snapping together, a game's own
// joint) goes in the world's `constrain` hook, which runs after the links.

import type { World } from './world.ts';

/** A spring's stiffness unless given: about 26 units of stretch under one body's weight. */
export const SPRING_STIFFNESS = 0.03;

/**
 *   rope    pulls when longer than `length`; slack when shorter
 *   rod     holds `length` exactly, pushing and pulling
 *   spring  pulls and pushes towards `length`, softly
 */
export type LinkMode = 'rope' | 'rod' | 'spring';

export interface LinkDef {
  id: string;
  /** A body id. */
  a: string;
  /** Another body id, or null (default) for the point (x, y). */
  b?: string | null;
  x?: number;
  y?: number;
  /** A platform id: the point (x, y) is then an offset from that mover's top-left, and rides it. */
  on?: string | null;
  /** Default: the distance between its ends now. */
  length?: number;
  /** Default 'rope'. */
  mode?: LinkMode;
  /**
   * 0..1: how much of its stretch it takes back each step, as a spring. 1
   * (default for rope and rod) never stretches. Under one body's weight, 0.1
   * stretches about 7 units, 0.03 (the default for springs) about 26, 0.01
   * about 80 (a bungee).
   */
  stiffness?: number;
  /** A hard stop for a stretchy link: never longer than this, whatever the stiffness. 0 (default): none. */
  limit?: number;
  /** It snaps (a `snap` event, then it is gone) when stretched past this length. 0 (default) never. */
  breakAt?: number;
  tag?: string;
}

export interface Link {
  readonly id: string;
  a: string;
  b: string | null;
  x: number;
  y: number;
  on: string | null;
  length: number;
  mode: LinkMode;
  stiffness: number;
  limit: number;
  breakAt: number;
  tag: string;
}

export function addLink(world: World, def: LinkDef): Link {
  if (world.state.links.some((l) => l.id === def.id)) throw new Error(`platform-kit: a link '${def.id}' already exists`);
  const mode = def.mode ?? 'rope';
  const link: Link = {
    id: def.id,
    a: def.a,
    b: def.b ?? null,
    x: def.x ?? 0,
    y: def.y ?? 0,
    on: def.on ?? null,
    length: 0,
    mode,
    stiffness: def.stiffness ?? (mode === 'spring' ? SPRING_STIFFNESS : 1),
    limit: def.limit ?? 0,
    breakAt: def.breakAt ?? 0,
    tag: def.tag ?? '',
  };
  link.length = def.length ?? linkDistance(world, link);
  world.state.links.push(link);
  return link;
}

export function removeLink(world: World, id: string): void {
  world.state.links = world.state.links.filter((l) => l.id !== id);
}

export function getLink(world: World, id: string): Link | undefined {
  return world.state.links.find((l) => l.id === id);
}

/** The distance between a link's two ends now (0 if a body is missing). */
export function linkDistance(world: World, link: Link): number {
  const a = world.state.bodies.find((b) => b.id === link.a);
  const end = linkEnd(world, link);
  if (!a || !end) return 0;
  return Math.hypot(a.x - end.x, a.y - end.y);
}

/** The far end of a link now: the other body's centre, or the point (riding its mover if `on`). Null if a body is missing. */
export function linkEnd(world: World, link: Link): { x: number; y: number } | null {
  if (link.b !== null) {
    const b = world.state.bodies.find((o) => o.id === link.b);
    return b ? { x: b.x, y: b.y } : null;
  }
  if (link.on !== null) {
    const p = world.state.platforms.find((pl) => pl.id === link.on);
    if (p) return { x: p.x + link.x, y: p.y + link.y };
  }
  return { x: link.x, y: link.y };
}
