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
//   addLink(world, { id: 'p1-p2', a: 'p1', b: 'p2', length: 3 * TILE, stiffness: 0.35, limit: 5 * TILE });
//   getBody(world, 'p1')!.pinned = true;    // p1 anchors: links pull the others, not p1
//
// A rope only pulls along its line, so a swinging body keeps its speed along
// the arc; bodies on links still collide with tiles. Links themselves pass
// through tiles (they are drawn as straight lines).
//
// Anything a link cannot express (magnets snapping together, a game's own
// joint) goes in the world's `constrain` hook, which runs after the links.

import type { World } from './world.ts';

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
   * 0..1: how much of its stretch it takes back each step. 1 (default for
   * rope and rod) never stretches; 0.2 is elastic. Springs default to 0.15.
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
  throw new Error('platform-kit: not built yet');
}

export function removeLink(world: World, id: string): void {
  throw new Error('platform-kit: not built yet');
}

export function getLink(world: World, id: string): Link | undefined {
  return world.state.links.find((l) => l.id === id);
}

/** The distance between a link's two ends now (0 if a body is missing). */
export function linkDistance(world: World, link: Link): number {
  throw new Error('platform-kit: not built yet');
}
