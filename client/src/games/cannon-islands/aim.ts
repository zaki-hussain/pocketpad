// The stick nudges an aim in whole steps, like a d-pad: a flick is one step,
// and holding repeats, faster and faster. Only the stronger axis counts, so a
// diagonal never moves both. Steps make an aim exact and repeatable, and lag
// on the way back to the phone cannot make it overshoot.

/** The stick must pass this to count as a push, and fall under LET_GO to let go. */
export const PUSH = 0.5;
export const LET_GO = 0.3;
/** Held this long, the push starts repeating. */
export const REPEAT_DELAY_MS = 300;
/**
 * Steps a second when repeating starts, and once held for REPEAT_TOP_MS. The
 * start is slow enough to stop on the step you want; the top is slow enough
 * that a hand letting go as the phone shows the number overshoots by a few.
 */
export const REPEAT_START = 8;
export const REPEAT_TOP = 20;
export const REPEAT_TOP_MS = 1500;

export interface Nudge {
  axis: 'x' | 'y' | null;
  dir: 1 | -1;
  heldMs: number;
  /** Fractional steps owed while repeating. */
  owed: number;
}

export function freshNudge(): Nudge {
  return { axis: null, dir: 1, heldMs: 0, owed: 0 };
}

/** Steps along `n.axis` in direction `n.dir` for this reading of the stick, `dtMs` after the last. */
export function nudge(n: Nudge, x: number, y: number, dtMs: number): number {
  if (n.axis) {
    const along = (n.axis === 'x' ? x : y) * n.dir;
    if (along >= LET_GO) {
      const before = n.heldMs;
      n.heldMs += dtMs;
      if (n.heldMs < REPEAT_DELAY_MS) return 0;
      if (before < REPEAT_DELAY_MS) {
        n.owed = 0;
        return 1;
      }
      const ramp = Math.min(1, (n.heldMs - REPEAT_DELAY_MS) / (REPEAT_TOP_MS - REPEAT_DELAY_MS));
      n.owed += ((REPEAT_START + (REPEAT_TOP - REPEAT_START) * ramp) * dtMs) / 1000;
      const steps = Math.floor(n.owed);
      n.owed -= steps;
      return steps;
    }
    n.axis = null;
  }
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  if (Math.max(ax, ay) < PUSH) return 0;
  n.axis = ax >= ay ? 'x' : 'y';
  n.dir = (n.axis === 'x' ? x : y) > 0 ? 1 : -1;
  n.heldMs = 0;
  n.owed = 0;
  return 1;
}
