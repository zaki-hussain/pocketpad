// Where name tags go, so a tight pack stays readable and every tag stays by
// its runner. Plain stage-space rectangles, no drawing: the host measures each
// tag and draws it where this says. Tested in tests/games/rooftop-rush.test.ts.

import type { Rect } from '../../sdk/helpers.ts';

/** A tag may move at most this many tag heights from its place to get out of another's way. */
export const TAG_STEPS = 2;

export interface TagIn {
  /** The tag's box at its own place, with a little margin: over a runner's head, or under a floater's feet. */
  rect: Rect;
  /** Which way it moves out of the way: up (over a runner) or down (under a floater). */
  up: boolean;
}

function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * Places tags in the order given (the leader's first). Each stays at its own
 * place unless it would cover one already placed; then it moves away one or
 * two tag heights, to wherever it covers least, and if nowhere is clear it
 * overlaps rather than drift from its runner. Nothing goes above `top` (the
 * score strip): a runner's tag stops at that line; a floater's tag above it is
 * left out (null) until its floater is lower.
 */
export function placeTags(tags: readonly TagIn[], top: number): (Rect | null)[] {
  const placed: Rect[] = [];
  return tags.map(({ rect, up }) => {
    const covered = (r: Rect): number => placed.reduce((sum, b) => sum + overlap(r, b), 0);
    let best = rect;
    let least = covered(rect);
    const step = (up ? -1 : 1) * rect.h;
    for (let i = 1; i <= TAG_STEPS && least > 0; i++) {
      const next = { ...rect, y: rect.y + i * step };
      if (next.y < top) break;
      const amount = covered(next);
      if (amount < least) {
        best = next;
        least = amount;
      }
    }
    if (best.y < top) {
      if (!up) return null;
      best = { ...best, y: top };
    }
    placed.push(best);
    return best;
  });
}
