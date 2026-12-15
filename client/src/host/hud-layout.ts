// Where the HUD along the top of the stage ends (hud.ts), as numbers that need
// no DOM: the HUD falls back to them when it cannot measure, and the game test
// harness answers `ctx.hud.top()` with them.

import type { HudScore } from '../sdk/types.ts';

/** The stage's safe top, where the strip starts: what `top()` says with nothing shown. */
export const SAFE_TOP = 54;
/** The strip and the clock stand on a lip (a hard shadow) below their box. */
export const HUD_LIP = 6;
/** The strip's cell sizes, largest first. It steps down until it fits in two rows. */
export const STRIP_SIZES = ['m', 's', 'xs'] as const;
/** Rows the strip may take. A third would run into the play area. */
export const STRIP_ROWS = 2;
/** The strip's cell height per size (runner.css), and the gap between rows. */
const CELL_HEIGHT = { m: 80, s: 68, xs: 58 } as const;
const ROW_GAP = 12;
/** The bottom of the clock's box, lip included, at the stage's top right (x 1674–1824). */
export const CLOCK_BOTTOM = 214;

/**
 * Roughly where the strip ends for these scores, without measuring: about six
 * cells to a row, two rows at most. The HUD measures the real thing when it can.
 */
export function estimateStripBottom(entries: readonly HudScore[] | null | undefined): number {
  if (!entries || entries.length === 0) return 0;
  const size = entries.length > 8 ? 's' : 'm';
  const rows = Math.min(STRIP_ROWS, Math.ceil(entries.length / 6));
  return SAFE_TOP + rows * CELL_HEIGHT[size] + (rows - 1) * ROW_GAP + HUD_LIP;
}

/** `ctx.hud.top()` without a DOM: below the strip for these scores and the clock if it is up. */
export function estimateHudTop(entries: readonly HudScore[] | null | undefined, clock: boolean): number {
  return Math.max(SAFE_TOP, estimateStripBottom(entries), clock ? CLOCK_BOTTOM : 0);
}
