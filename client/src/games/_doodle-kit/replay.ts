// Replay: a finished picture redrawn on the TV stroke by stroke, as if the
// player were drawing it again, over a set time. It runs on the game clock
// (`ctx.time`), so it stops while the game is paused and carries on after.
//
// Used by: Doodle Telephone and Copycat (through the album, which replays
// drawings as they appear), Sketch & Guess if it shows the picture again at the
// end of a turn, and the demo.
//
// The pen moves at an even speed along the ink, so a long line takes longer
// than a dot, and each stroke starts where the last left off in drawing order.
// `replayDuration` picks a time from how much ink there is.
//
//   const replay = new Replay(ctx.time, drawing, { durationMs: replayDuration(drawing) });
//   ...
//   render(g) {
//     drawSheet(g, ctx.theme, replay.drawing, area, { progress: replay.progress() });
//   }
//   update() {
//     if (replay.done() && !moved) { moved = true; nextPicture(); }
//   }
//
//   // The pure parts, for anything custom:
//   partialDrawing(drawing, 0.5);   // the first half of the ink, as a Drawing

import type { Drawing } from '../../../../shared/controller.ts';
import type { GameTime } from '../../sdk/types.ts';

/** Shortest and longest automatic replay, in ms. */
export const REPLAY_MIN_MS = 1500;
export const REPLAY_MAX_MS = 6000;

export interface ReplayOptions {
  /** How long the drawing takes to appear, ms. Default `replayDuration(drawing)`. */
  durationMs?: number;
  /** Game-clock ms to wait before the pen starts. Default 0. */
  delayMs?: number;
}

/**
 * A replay time for this drawing, from how much ink it has: a few lines take
 * `minMs`, a busy picture up to `maxMs`. A blank drawing takes `minMs`.
 */
export function replayDuration(drawing: Drawing, options: { minMs?: number; maxMs?: number } = {}): number {
  throw new Error('doodle-kit: not built yet');
}

/**
 * The drawing as it stood when `progress` (0..1) of its ink had been laid down:
 * the whole strokes before that point and the part of the stroke the pen is on.
 * 0 is a blank page with the same paper, 1 the whole picture.
 */
export function partialDrawing(drawing: Drawing, progress: number): Drawing {
  throw new Error('doodle-kit: not built yet');
}

/** One picture being redrawn on the game clock. Make a new one (or `restart`) for each showing. */
export class Replay {
  readonly drawing: Drawing;
  readonly durationMs: number;
  private readonly time: Pick<GameTime, 'now'>;
  /** Game-clock time when the pen starts. */
  private startsAt: number;

  /** Starts now (plus `delayMs`) on `time`, which is `ctx.time`. */
  constructor(time: Pick<GameTime, 'now'>, drawing: Drawing, options: ReplayOptions = {}) {
    this.time = time;
    this.drawing = drawing;
    this.durationMs = options.durationMs ?? REPLAY_MIN_MS;
    this.startsAt = 0;
    throw new Error('doodle-kit: not built yet');
  }

  /** How far the pen has got, 0..1: pass it to `drawSheet` as `progress`. */
  progress(): number {
    throw new Error('doodle-kit: not built yet');
  }

  /** The whole picture is down. */
  done(): boolean {
    throw new Error('doodle-kit: not built yet');
  }

  /** Starts again from a blank page, after `delayMs`. */
  restart(delayMs = 0): void {
    throw new Error('doodle-kit: not built yet');
  }

  /** Skips to the finished picture. */
  finish(): void {
    throw new Error('doodle-kit: not built yet');
  }
}
