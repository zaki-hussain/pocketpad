// Pillow Brawl's rafts: one per round, each a convex outline of lashed logs
// with a few solid things on deck. A raft is built at full size round the middle
// of the stage, under the score strip, and scaled down for smaller groups.

import type { Rect, Vec2 } from '../../sdk/helpers.ts';

/** The middle of every raft: halfway down the space under the score strip. */
export const CENTRE: Readonly<Vec2> = { x: 960, y: 596 };

/** Where swimmers may go: inside the TV-safe area and below the score strip. */
export const WATER: Readonly<Rect> = { x: 96, y: 160, w: 1728, h: 866 };

export type RaftKind = 'square' | 'round' | 'long';
/** The raft for round 1, 2 and 3; a fourth round would start again. */
export const RAFT_ORDER: readonly RaftKind[] = ['square', 'round', 'long'];

/** Something solid on deck: bodies bump off it, pillows swing past it. */
export interface Post {
  kind: 'mast' | 'barrel';
  x: number;
  y: number;
  r: number;
}

export interface Raft {
  kind: RaftKind;
  /** The outline in stage pixels, in order round the edge. Convex. */
  points: Vec2[];
  /** Each edge's outward normal: edge i runs from point i to point i + 1. */
  normals: Vec2[];
  /** Half the width and half the height of its bounding box. */
  hw: number;
  hh: number;
  /** Which way the logs run. */
  logs: 'x' | 'y';
  posts: Post[];
}

/** 0.7 of full size for two players, full size from nine. */
export function raftScale(players: number): number {
  return 0.7 + 0.3 * Math.min(1, Math.max(0, (players - 2) / 7));
}

/**
 * How far the TV zooms in on a smaller raft, so a few players still read from
 * across a room: the raft looks nearly full size, and everyone on it is bigger.
 */
export function viewZoom(players: number): number {
  return Math.min(1.35, 1 / raftScale(players));
}

/** The water swimmers may use at a zoom: what the screen's water area shows of the stage. */
export function waterAt(zoom: number): Rect {
  return {
    x: CENTRE.x + (WATER.x - CENTRE.x) / zoom,
    y: CENTRE.y + (WATER.y - CENTRE.y) / zoom,
    w: WATER.w / zoom,
    h: WATER.h / zoom,
  };
}

/** A rectangle with its corners cut off. */
function chamfered(hw: number, hh: number, cut: number): Vec2[] {
  return [
    { x: -hw + cut, y: -hh },
    { x: hw - cut, y: -hh },
    { x: hw, y: -hh + cut },
    { x: hw, y: hh - cut },
    { x: hw - cut, y: hh },
    { x: -hw + cut, y: hh },
    { x: -hw, y: hh - cut },
    { x: -hw, y: -hh + cut },
  ];
}

function oval(hw: number, hh: number, sides: number): Vec2[] {
  return Array.from({ length: sides }, (_, i) => {
    const a = (i / sides) * Math.PI * 2 + Math.PI / sides;
    return { x: Math.cos(a) * hw, y: Math.sin(a) * hh };
  });
}

export function makeRaft(kind: RaftKind, players: number): Raft {
  const s = raftScale(players);
  let local: Vec2[];
  let posts: Post[] = [];
  let logs: 'x' | 'y' = 'y';
  if (kind === 'square') {
    local = chamfered(480 * s, 320 * s, 72 * s);
  } else if (kind === 'round') {
    local = oval(460 * s, 330 * s, 16);
    logs = 'x';
    posts = [{ kind: 'mast', x: 0, y: 0, r: 36 }];
  } else {
    local = chamfered(680 * s, 225 * s, 60 * s);
    logs = 'x';
    posts = [
      { kind: 'barrel', x: -272 * s, y: 0, r: 34 },
      { kind: 'barrel', x: 272 * s, y: 0, r: 34 },
    ];
  }
  const points = local.map((p) => ({ x: CENTRE.x + p.x, y: CENTRE.y + p.y }));
  const normals = points.map((a, i) => {
    const b = points[(i + 1) % points.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    // `+ 0` keeps a zero from being -0.
    let n = { x: dy / len + 0, y: -dx / len + 0 };
    // Point it away from the middle, whichever way round the outline runs.
    if (((a.x + b.x) / 2 - CENTRE.x) * n.x + ((a.y + b.y) / 2 - CENTRE.y) * n.y < 0) n = { x: -n.x + 0, y: -n.y + 0 };
    return n;
  });
  const hw = Math.max(...local.map((p) => Math.abs(p.x)));
  const hh = Math.max(...local.map((p) => Math.abs(p.y)));
  return { kind, points, normals, hw, hh, logs, posts: posts.map((p) => ({ ...p, x: CENTRE.x + p.x, y: CENTRE.y + p.y })) };
}

/**
 * How far a point is outside the raft's edge: negative inside, positive
 * outside. Exact inside and along the edges; a little short past a corner,
 * which the cut corners keep small.
 */
export function outside(raft: Raft, x: number, y: number): number {
  let most = -Infinity;
  for (let i = 0; i < raft.points.length; i++) {
    const a = raft.points[i]!;
    const n = raft.normals[i]!;
    most = Math.max(most, (x - a.x) * n.x + (y - a.y) * n.y);
  }
  return most;
}

/** The nearest point on the raft's edge, and the outward normal there. */
export function nearestEdge(raft: Raft, x: number, y: number): { x: number; y: number; nx: number; ny: number } {
  let best = { x: 0, y: 0, nx: 0, ny: -1 };
  let bestD = Infinity;
  for (let i = 0; i < raft.points.length; i++) {
    const a = raft.points[i]!;
    const b = raft.points[(i + 1) % raft.points.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    const px = a.x + dx * t;
    const py = a.y + dy * t;
    const d = Math.hypot(x - px, y - py);
    if (d < bestD) {
      bestD = d;
      best = { x: px, y: py, nx: raft.normals[i]!.x, ny: raft.normals[i]!.y };
    }
  }
  return best;
}

/** How far the raft reaches from its middle in a direction (a unit vector). */
export function reach(raft: Raft, dx: number, dy: number): number {
  return Math.max(...raft.points.map((p) => (p.x - CENTRE.x) * dx + (p.y - CENTRE.y) * dy));
}

/**
 * Start spots: evenly spaced (by distance, not angle) round an oval set in from
 * the edge by the same margin everywhere, from the left and on clockwise. So
 * nobody starts nearer the water than anyone else, and two start face to face.
 */
export function spawnSpots(raft: Raft, count: number): Vec2[] {
  const margin = 0.4 * Math.min(raft.hw, raft.hh);
  const rx = raft.hw - margin;
  const ry = raft.hh - margin;
  const steps = 720;
  const along: Vec2[] = [];
  const run: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = Math.PI + (i / steps) * Math.PI * 2;
    along.push({ x: Math.cos(a) * rx, y: Math.sin(a) * ry });
    run.push(i === 0 ? 0 : run[i - 1]! + Math.hypot(along[i]!.x - along[i - 1]!.x, along[i]!.y - along[i - 1]!.y));
  }
  const total = run[steps]!;
  return Array.from({ length: count }, (_, k) => {
    const want = (k / count) * total;
    let i = 1;
    while (i < steps && run[i]! < want) i++;
    const u = (want - run[i - 1]!) / (run[i]! - run[i - 1]! || 1);
    return { x: CENTRE.x + along[i - 1]!.x + (along[i]!.x - along[i - 1]!.x) * u, y: CENTRE.y + along[i - 1]!.y + (along[i]!.y - along[i - 1]!.y) * u };
  });
}
