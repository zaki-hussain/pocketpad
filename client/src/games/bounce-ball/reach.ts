// Where a leap ends up, worked out on its own from tuning.ts, without the kit:
// the course tests use it to check every slab can be reached from the one
// before, and the scripted test runs use aimFor() to pick a charge. The game
// itself never needs it; the kit moves the balls.

import type { Rect } from '../../sdk/helpers.ts';
import { BALL_SIZE, GRAVITY, MAX_FALL, leapFor } from './tuning.ts';

/** A slab to land on or bump into. One-way ones (shelves) only stop a ball falling onto them. */
export interface Block extends Rect {
  oneway?: boolean;
}

export type LeapEnd = { kind: 'land'; block: number; x: number } | { kind: 'blocked'; block: number } | { kind: 'miss' };

const DT = 1 / 480;

/**
 * Follows a leap from a ball standing at `x` with its feet at `feet`, until it
 * lands on a block (by index), hits one's side or underside, or falls below `floor`.
 */
export function followLeap(x: number, feet: number, charge: number, blocks: readonly Block[], floor = 1200): LeapEnd {
  const leap = leapFor(charge);
  const half = BALL_SIZE / 2;
  let cx = x;
  let cy = feet - half - 0.5;
  let vy = -leap.vy;
  for (let i = 0; i < 6000; i++) {
    const before = cy + half;
    cx += leap.vx * DT;
    vy = Math.min(MAX_FALL, vy + GRAVITY * DT);
    cy += vy * DT;
    for (let b = 0; b < blocks.length; b++) {
      const r = blocks[b]!;
      const overlap = cx + half > r.x && cx - half < r.x + r.w && cy + half > r.y && cy - half < r.y + r.h;
      if (!overlap) continue;
      if (vy > 0 && before <= r.y + 0.5) return { kind: 'land', block: b, x: cx };
      if (!r.oneway) return { kind: 'blocked', block: b };
    }
    if (cy - half > floor) return { kind: 'miss' };
  }
  return { kind: 'miss' };
}

/** Every charge (in steps of `step`) that lands a ball at `x` on block `target`. */
export function chargesTo(x: number, feet: number, target: number, blocks: readonly Block[], step = 0.01): number[] {
  const out: number[] = [];
  for (let c = 0; c <= 1 + 1e-9; c += step) {
    const end = followLeap(x, feet, Math.min(1, c), blocks);
    if (end.kind === 'land' && end.block === target) out.push(Math.min(1, c));
  }
  return out;
}

/** The charge landing nearest the middle of block `target` from `x`; null when none lands there. */
export function aimFor(x: number, feet: number, target: number, blocks: readonly Block[]): number | null {
  const goal = blocks[target]!;
  const middle = goal.x + goal.w / 2;
  let best: number | null = null;
  let bestOff = Infinity;
  for (const c of chargesTo(x, feet, target, blocks)) {
    const end = followLeap(x, feet, c, blocks);
    if (end.kind !== 'land') continue;
    const off = Math.abs(end.x - middle);
    if (off < bestOff) {
      bestOff = off;
      best = c;
    }
  }
  return best;
}
