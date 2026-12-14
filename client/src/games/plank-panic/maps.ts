// Plank Panic's maps: walkways of planks over a drop, as rectangles.
//
// Each map is written as the pieces in its top-left quarter, in pixels from
// the middle of the arena, and mirrored into the other three quarters, so
// every corner is the same. A piece that sits on a middle line mirrors onto
// itself. Each piece is a section: it flashes and crumbles as one. Sections
// crumble from the outside in, in waves, mirror images together; the `core` in
// the middle never goes.
//
// Spawns are written the same way, as one point per "orbit" that mirrors into
// four places (or two, on a middle line). Seats fill them orbit by orbit, so
// any two players start as mirror images of each other.

import type { Vec2 } from '../../sdk/helpers.ts';

/** The middle of the arena on the stage. */
export const CENTRE: Vec2 = { x: 960, y: 612 };
/** The arena's half-width and half-height: every piece stays inside. */
export const HALF = { x: 800, y: 370 };
/** How many crumble waves a map has, at most. */
export const MAX_WAVES = 8;
/** How many seats a map has spawns for. */
export const SPAWN_COUNT = 12;

export type SectionKind = 'beam' | 'pad' | 'core';

/** A piece of walkway, as written: kind, then its centre and size, relative to the arena's middle. */
export type Piece = readonly [kind: SectionKind, cx: number, cy: number, w: number, h: number];

export interface MapDef {
  name: string;
  /** Pieces in the top-left quarter (cx ≤ 0, cy ≤ 0), mirrored to the rest. */
  pieces: readonly Piece[];
  /** One point per orbit, in the top-left quarter, in the order seats fill them. */
  spawns: readonly (readonly [number, number])[];
}

/** A section of walkway on the stage. */
export interface Section {
  id: number;
  kind: SectionKind;
  /** Top-left corner and size, in stage pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Crumble wave, from 0 (first); -1 never crumbles. */
  wave: number;
}

export interface Layout {
  name: string;
  /** In drawing order: beams, then pads, then the core. */
  sections: Section[];
  /** `SPAWN_COUNT` points, in the order seats are filled. */
  spawns: Vec2[];
  /** Waves in this map: 0 to waves − 1. */
  waves: number;
}

// ---------------------------------------------------------------------------
// The maps
// ---------------------------------------------------------------------------

/** Narrow walkway width. */
const B = 80;

export const MAPS: readonly MapDef[] = [
  {
    // Four corner pads and a pad on every side, joined to the middle.
    name: 'Crossroads',
    pieces: [
      ['core', 0, 0, 180, 140],
      ['pad', 0, 0, 300, 220],
      ['pad', -630, -275, 240, 170],
      ['pad', 0, -300, 240, 140],
      ['pad', -660, 0, 200, 220],
      ['beam', -420, -275, 200, B],
      ['beam', -215, -275, 220, B],
      ['beam', -630, -145, B, 110],
      ['beam', -460, 0, 220, B],
      ['beam', -250, 0, 220, B],
      ['beam', 0, -170, B, 140],
    ],
    spawns: [
      [-650, -285],
      [-660, -60],
      [-60, -300],
    ],
  },
  {
    // A loop of beams round the middle, spokes in, and pads hanging off it.
    name: 'Ring',
    pieces: [
      ['core', 0, 0, 160, 130],
      ['pad', 0, 0, 260, 190],
      ['pad', -420, -220, 140, 140],
      ['pad', -660, -260, 180, 160],
      ['pad', -670, 0, 180, 200],
      ['pad', 0, -305, 200, 120],
      ['beam', -245, -220, 220, B],
      ['beam', 0, -220, 280, B],
      ['beam', -420, 0, B, 310],
      ['beam', -530, -235, 90, B],
      ['beam', -670, -140, B, 90],
      ['beam', -520, 0, 130, B],
      ['beam', 0, -135, B, 100],
      ['beam', -255, 0, 260, B],
    ],
    spawns: [
      [-670, -265],
      [-680, -55],
      [-55, -305],
    ],
  },
  {
    // Three long rails, with rungs between them.
    name: 'Ladder',
    pieces: [
      ['core', 0, 0, 160, 130],
      ['pad', 0, 0, 240, 170],
      ['pad', -690, -260, 180, 150],
      ['pad', -690, 0, 180, 190],
      ['pad', 0, -260, 200, 130],
      ['beam', -500, -260, 210, B],
      ['beam', -300, -260, 210, B],
      ['beam', -145, -260, 110, B],
      ['beam', -500, 0, 210, B],
      ['beam', -300, 0, 210, B],
      ['beam', -160, 0, 90, B],
      ['beam', -690, -135, B, 110],
      ['beam', -380, -130, B, 200],
      ['beam', 0, -140, B, 120],
    ],
    spawns: [
      [-700, -270],
      [-700, -50],
      [-380, -260],
    ],
  },
  {
    // Islands joined by short bridges.
    name: 'Islands',
    pieces: [
      ['core', 0, 0, 170, 130],
      ['pad', 0, 0, 250, 190],
      ['pad', -640, -260, 200, 160],
      ['pad', -320, -260, 180, 150],
      ['pad', -660, 0, 180, 180],
      ['pad', 0, -290, 160, 120],
      ['beam', -475, -260, 140, B],
      ['beam', -155, -275, 160, B],
      ['beam', -650, -135, B, 110],
      ['beam', -460, 0, 230, B],
      ['beam', -240, 0, 240, B],
      ['beam', 0, -165, B, 150],
      ['beam', -320, -110, B, 160],
    ],
    spawns: [
      [-650, -270],
      [-330, -270],
      [-670, -50],
    ],
  },
];

// ---------------------------------------------------------------------------
// Building a layout
// ---------------------------------------------------------------------------

/** The four mirror images of a point, without repeats: itself, through the middle, across, down. */
export function mirrorsOf(cx: number, cy: number): [number, number][] {
  const out: [number, number][] = [];
  for (const [x, y] of [
    [cx, cy],
    [-cx, -cy],
    [-cx, cy],
    [cx, -cy],
  ] as const) {
    // `+ 0` turns -0 into 0, so a point on a middle line is seen as one.
    if (!out.some(([ox, oy]) => ox === x && oy === y)) out.push([x + 0, y + 0]);
  }
  return out;
}

/** How far out a section sits: 0 in the middle, about 1 at the arena's edge. */
export function reachOf(s: Pick<Section, 'x' | 'y' | 'w' | 'h'>): number {
  const dx = s.x + s.w / 2 - CENTRE.x;
  const dy = s.y + s.h / 2 - CENTRE.y;
  return Math.hypot(dx / HALF.x, dy / HALF.y);
}

const ORDER: Record<SectionKind, number> = { beam: 0, pad: 1, core: 2 };

/** A map's sections, spawns and crumble waves on the stage. */
export function buildLayout(def: MapDef): Layout {
  const sections: Section[] = [];
  for (const [kind, cx, cy, w, h] of def.pieces) {
    for (const [mx, my] of mirrorsOf(cx, cy)) {
      sections.push({ id: 0, kind, x: CENTRE.x + mx - w / 2, y: CENTRE.y + my - h / 2, w, h, wave: -1 });
    }
  }
  sections.sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
  sections.forEach((s, i) => (s.id = i));

  // Waves: the furthest out first. Mirror images are exactly as far out, so
  // they always share a wave. Distances are bucketed into at most MAX_WAVES.
  const crumbling = sections.filter((s) => s.kind !== 'core');
  const reaches = [...new Set(crumbling.map((s) => round(reachOf(s))))].sort((a, b) => b - a);
  const waves = Math.min(MAX_WAVES, reaches.length);
  for (const s of crumbling) {
    const i = reaches.indexOf(round(reachOf(s)));
    s.wave = Math.floor((i * waves) / reaches.length);
  }

  const spawns: Vec2[] = [];
  for (const [sx, sy] of def.spawns) for (const [mx, my] of mirrorsOf(sx, sy)) spawns.push({ x: CENTRE.x + mx, y: CENTRE.y + my });
  return { name: def.name, sections, spawns: spawns.slice(0, SPAWN_COUNT), waves };
}

/** Rounds away floating-point noise, so equal distances compare equal. */
function round(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

/** True when two sections touch or overlap, so a player can walk from one to the other. */
export function touching(a: Section, b: Section): boolean {
  const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  // They must share an edge wider than a body, not just a corner.
  return (overlapX >= 0 && overlapY >= 40) || (overlapY >= 0 && overlapX >= 40);
}

/** True when every section can be walked to from every other. */
export function isConnected(sections: readonly Section[]): boolean {
  if (sections.length === 0) return true;
  const seen = new Set<number>([0]);
  const queue = [0];
  while (queue.length > 0) {
    const i = queue.pop()!;
    sections.forEach((s, j) => {
      if (!seen.has(j) && touching(sections[i]!, s)) {
        seen.add(j);
        queue.push(j);
      }
    });
  }
  return seen.size === sections.length;
}
