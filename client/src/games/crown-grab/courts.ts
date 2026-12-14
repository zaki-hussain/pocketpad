// Crown Grab's courtyards: one hand-built layout per round, mirrored both ways
// so every side is the same. The middle and the start circle are always clear,
// so the race to the crown at GO is fair from every spot.

import type { Vec2 } from '../../sdk/helpers.ts';

/**
 * The floor on the stage: centred across, inside the TV-safe area, and below
 * the score strip even when twelve players wrap it onto a second row.
 */
export const FLOOR = { x: 150, y: 222, w: 1620, h: 780 };
export const CENTRE: Vec2 = { x: FLOOR.x + FLOOR.w / 2, y: FLOOR.y + FLOOR.h / 2 };
/** Players start on this circle round the crown, all the same distance away. */
export const START_RADIUS = 300;

export type Obstacle =
  | { shape: 'circle'; look: 'pillar'; x: number; y: number; r: number }
  | { shape: 'rect'; look: 'hedge' | 'planter'; x: number; y: number; w: number; h: number };

export type CourtId = 'hall' | 'garden' | 'court';

export interface Court {
  id: CourtId;
  obstacles: readonly Obstacle[];
}

/** A shape in the bottom-right quarter, as an offset of its centre from the middle. */
type Quarter = { look: 'pillar'; dx: number; dy: number; r: number } | { look: 'hedge' | 'planter'; dx: number; dy: number; w: number; h: number };

/** The shape in all four quarters. One on an axis is not doubled. */
function mirrored(shapes: readonly Quarter[]): Obstacle[] {
  const out: Obstacle[] = [];
  for (const s of shapes) {
    const seen = new Set<string>();
    for (const sx of [1, -1]) {
      for (const sy of [1, -1]) {
        const dx = s.dx * sx;
        const dy = s.dy * sy;
        const key = `${dx},${dy}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (s.look === 'pillar') out.push({ shape: 'circle', look: 'pillar', x: CENTRE.x + dx, y: CENTRE.y + dy, r: s.r });
        else out.push({ shape: 'rect', look: s.look, x: CENTRE.x + dx - s.w / 2, y: CENTRE.y + dy - s.h / 2, w: s.w, h: s.h });
      }
    }
  }
  return out;
}

export const COURTS: readonly Court[] = [
  // Round 1: a hall of round pillars.
  {
    id: 'hall',
    obstacles: mirrored([
      { look: 'pillar', dx: 430, dy: 220, r: 52 },
      { look: 'pillar', dx: 680, dy: 0, r: 52 },
    ]),
  },
  // Round 2: a garden of hedges with lanes between them.
  {
    id: 'garden',
    obstacles: mirrored([
      { look: 'hedge', dx: 400, dy: 290, w: 280, h: 44 },
      { look: 'hedge', dx: 660, dy: 0, w: 44, h: 260 },
    ]),
  },
  // Round 3: square planters and two posts.
  {
    id: 'court',
    obstacles: mirrored([
      { look: 'planter', dx: 520, dy: 215, w: 130, h: 130 },
      { look: 'pillar', dx: 700, dy: 0, r: 40 },
    ]),
  },
];

/** The courtyard for a round, from 1. */
export function courtFor(round: number): Court {
  return COURTS[(Math.max(1, round) - 1) % COURTS.length]!;
}

/**
 * Where `count` players start: evenly round the start circle, the first on the
 * left, so two players face each other across the crown.
 */
export function startSpots(count: number): Vec2[] {
  return Array.from({ length: count }, (_, i) => {
    const a = Math.PI + (i * Math.PI * 2) / Math.max(1, count);
    return { x: CENTRE.x + Math.cos(a) * START_RADIUS, y: CENTRE.y + Math.sin(a) * START_RADIUS };
  });
}
