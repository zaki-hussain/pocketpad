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

import type { Drawing, Stroke } from '../../../../shared/controller.ts';
import type { GameTime } from '../../sdk/types.ts';
import { strokeLength } from './drawing.ts';

/** Shortest and longest automatic replay, in ms. */
export const REPLAY_MIN_MS = 1500;
export const REPLAY_MAX_MS = 6000;

/**
 * The pen's travel between strokes, in drawing units: a dot takes a moment to
 * appear, and there is a beat between one stroke and the next.
 */
export const PEN_LIFT = 24;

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
  const min = options.minMs ?? REPLAY_MIN_MS;
  const max = Math.max(min, options.maxMs ?? REPLAY_MAX_MS);
  let ink = 0;
  for (const stroke of drawing.strokes) ink += strokeLength(stroke) + PEN_LIFT;
  // About a second for every 3000 units of ink: a quick doodle stays quick.
  return Math.round(Math.min(max, Math.max(min, min * 0.6 + ink * 0.32)));
}

/**
 * The drawing as it stood when `progress` (0..1) of its ink had been laid down:
 * the whole strokes before that point and the part of the stroke the pen is on.
 * 0 is a blank page with the same paper, 1 the whole picture.
 */
export function partialDrawing(drawing: Drawing, progress: number): Drawing {
  const out: Drawing = { v: 1, aspect: drawing.aspect, bg: drawing.bg, strokes: [] };
  if (!(progress > 0)) return out;
  if (progress >= 1) {
    out.strokes = drawing.strokes.slice();
    return out;
  }
  const lengths = drawing.strokes.map(strokeLength);
  let total = 0;
  for (const length of lengths) total += length + PEN_LIFT;
  let budget = progress * total;
  for (let s = 0; s < drawing.strokes.length; s++) {
    const stroke = drawing.strokes[s]!;
    const length = lengths[s]!;
    budget -= PEN_LIFT;
    if (budget < 0) break;
    if (budget >= length) {
      out.strokes.push(stroke);
      budget -= length;
      continue;
    }
    out.strokes.push(cutStroke(stroke, budget));
    break;
  }
  return out;
}

/** The first `length` units of a stroke, ending part-way along a segment. */
function cutStroke(stroke: Stroke, length: number): Stroke {
  const p = stroke.p;
  const out = [p[0]!, p[1]!];
  let left = length;
  for (let i = 2; i + 1 < p.length; i += 2) {
    const dx = p[i]! - p[i - 2]!;
    const dy = p[i + 1]! - p[i - 1]!;
    const step = Math.hypot(dx, dy);
    if (step <= left) {
      out.push(p[i]!, p[i + 1]!);
      left -= step;
      continue;
    }
    const t = step === 0 ? 0 : left / step;
    out.push(p[i - 2]! + dx * t, p[i - 1]! + dy * t);
    break;
  }
  return { c: stroke.c, w: stroke.w, p: out };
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
    this.durationMs = Math.max(0, options.durationMs ?? replayDuration(drawing));
    this.startsAt = time.now() + Math.max(0, options.delayMs ?? 0);
  }

  /** How far the pen has got, 0..1: pass it to `drawSheet` as `progress`. */
  progress(): number {
    const elapsed = this.time.now() - this.startsAt;
    if (elapsed < 0) return 0;
    if (this.durationMs <= 0) return 1;
    return Math.min(1, elapsed / this.durationMs);
  }

  /** The whole picture is down. */
  done(): boolean {
    return this.progress() >= 1;
  }

  /** Starts again from a blank page, after `delayMs`. */
  restart(delayMs = 0): void {
    this.startsAt = this.time.now() + Math.max(0, delayMs);
  }

  /** Skips to the finished picture. */
  finish(): void {
    this.startsAt = this.time.now() - this.durationMs;
  }
}
