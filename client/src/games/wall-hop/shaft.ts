// One round's shaft: the floor, then pieces picked with the round's seed, easy
// ones at the bottom and harder ones higher up, each maybe mirrored. The same
// seed always gives the same shaft, so a host refresh replays the same climb.

import { createRandom } from '../../sdk/helpers.ts';
import { stitchLevels } from '../_platform-kit/index.ts';
import type { LevelSource } from '../_platform-kit/index.ts';
import { FLOOR, PIECES, PIECE_ROWS, TILE_PX, TILES_PER_M, pieceSource } from './pieces.ts';
import type { Piece, Tier } from './pieces.ts';

/**
 * Pieces above the floor. The lava outruns the best climber well before 100 s,
 * and at top pace that is about 33 pieces, so this is never reached.
 */
export const SHAFT_PIECES = 40;
/** World units between markers: one piece, 10 m. */
export const MARKER_PX = PIECE_ROWS * TILE_PX;
export const PX_PER_M = TILES_PER_M * TILE_PX;

/** Which tiers the piece `index` places above the floor (0 = the first) is drawn from. */
export function tiersAt(index: number): readonly Tier[] {
  if (index < 3) return [1];
  if (index < 8) return [1, 2];
  return [2, 3];
}

export interface ShaftPick {
  piece: Piece;
  mirrored: boolean;
}

/** The pieces for a seed, bottom first. Never the same piece twice in a row. */
export function pickPieces(seed: number, count = SHAFT_PIECES): ShaftPick[] {
  const random = createRandom(seed);
  const picks: ShaftPick[] = [];
  for (let i = 0; i < count; i++) {
    const tiers = tiersAt(i);
    const previous = picks[i - 1]?.piece.id;
    const pool = PIECES.filter((p) => tiers.includes(p.tier) && p.id !== previous);
    picks.push({ piece: random.pick(pool), mirrored: random.chance(0.5) });
  }
  return picks;
}

/** Level data for a list of pieces (bottom first) stood on the floor. */
export function shaftSource(picks: readonly ShaftPick[], name = 'Wall Hop shaft'): LevelSource {
  // The kit stacks with the first part at the top.
  const parts = [...picks].reverse().map((p) => pieceSource(p.piece, p.mirrored));
  parts.push(pieceSource(FLOOR));
  return stitchLevels(parts, 'y', name);
}

/** The round's shaft as level data. */
export function buildShaft(seed: number, count = SHAFT_PIECES): LevelSource {
  return shaftSource(pickPieces(seed, count));
}
