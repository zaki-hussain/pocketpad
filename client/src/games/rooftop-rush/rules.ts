// Rooftop Rush's rules that need no world: the camera's pace, the streak and
// points, the pack's order and slots, placements and awards. Plain functions
// with no ctx and no kit, so they are tested directly.

import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Award, Placements } from '../../../../shared/scoring.ts';
import { STEP_MS } from '../../sdk/helpers.ts';

// ---------------------------------------------------------------------------
// Runs and the camera's pace
// ---------------------------------------------------------------------------

export const RUNS = 3;
export const RUN_MS = 50_000;
/** From the end of a run to its "Run 2" card. */
export const BREAK_MS = 2600;
/** Camera speed at the start of a run, stage pixels a second. */
export const BASE_SPEED = 460;
/** Each step multiplies the speed by this. */
export const SPEED_STEP = 1.12;
export const STEP_EVERY_MS = 10_000;
/** How many steps a run has: at 10, 20, 30 and 40 s. */
export const STEPS = 4;
/** A step eases in over this long instead of jumping. */
export const STEP_EASE_MS = 1000;
/** The last stretch of the last run plays tense music. */
export const TENSE_MS = 10_000;

/** Which speed step a run is on `ms` after its start: 0 to STEPS. */
export function speedStep(ms: number): number {
  return Math.max(0, Math.min(STEPS, Math.floor(ms / STEP_EVERY_MS)));
}

/** The camera's speed `ms` into a run. */
export function cameraSpeed(ms: number): number {
  const step = speedStep(ms);
  const top = BASE_SPEED * SPEED_STEP ** step;
  const into = ms - step * STEP_EVERY_MS;
  if (step === 0 || into >= STEP_EASE_MS) return top;
  const from = BASE_SPEED * SPEED_STEP ** (step - 1);
  return from + (top - from) * (into / STEP_EASE_MS);
}

/** The top speed of a step. */
export function stepSpeed(step: number): number {
  return BASE_SPEED * SPEED_STEP ** Math.max(0, Math.min(STEPS, step));
}

/**
 * How far the camera has gone `ms` into a run, summed one game step at a time
 * exactly as the game moves it (speed set first, then a step of STEP_MS).
 */
export function cameraDistance(ms: number): number {
  let x = 0;
  for (let t = 0; t < ms; t += STEP_MS) x += (cameraSpeed(t) * STEP_MS) / 1000;
  return x;
}

/** When the camera has gone `distance` into a run, in ms; Infinity if not within the run. */
export function timeToReach(distance: number, limitMs = RUN_MS): number {
  let x = 0;
  for (let t = 0; t < limitMs; t += STEP_MS) {
    if (x >= distance) return t;
    x += (cameraSpeed(t) * STEP_MS) / 1000;
  }
  return x >= distance ? limitMs : Infinity;
}

// ---------------------------------------------------------------------------
// Streak and points
// ---------------------------------------------------------------------------

/** Buildings in a row without a fall for x2, and for x3. */
export const STREAK_X2 = 8;
export const STREAK_X3 = 16;

/** The multiplier for a streak of `inRow` buildings. */
export function multiplier(inRow: number): 1 | 2 | 3 {
  return inRow >= STREAK_X3 ? 3 : inRow >= STREAK_X2 ? 2 : 1;
}

/** A runner's scoring state through one run. */
export interface Tally {
  /** Points from every run so far, this one included. */
  points: number;
  /** Buildings landed in a row since the last fall (or the run's start). */
  inRow: number;
  /** The longest streak this game, for its award. */
  best: number;
  /** Leaps that ended on a roof, for their award. */
  leaps: number;
  falls: number;
}

export function newTally(points = 0, best = 0, leaps = 0, falls = 0): Tally {
  return { points, inRow: 0, best, leaps, falls };
}

/** A landing on a new building: the streak grows, then scores at its multiplier. Returns the points scored. */
export function scoreLanding(tally: Tally): number {
  tally.inRow += 1;
  tally.best = Math.max(tally.best, tally.inRow);
  const scored = multiplier(tally.inRow);
  tally.points += scored;
  return scored;
}

/** A fall: the streak goes back to x1. */
export function scoreFall(tally: Tally): void {
  tally.inRow = 0;
  tally.falls += 1;
}

/** The streak as a phone or TV shows it: '' at x1, then 'x2' and 'x3'. */
export function streakLabel(inRow: number): string {
  const m = multiplier(inRow);
  return m === 1 ? '' : `x${m}`;
}

// ---------------------------------------------------------------------------
// The pack: who runs where
// ---------------------------------------------------------------------------

/** The leader's place across the screen, stage pixels. */
export const FRONT_X = 880;
/** The pack never spreads wider than this behind the leader. */
export const PACK_WIDTH = 520;
/** Gap between neighbours in a small pack. */
export const SLOT_GAP = 104;
/** Where a lone runner runs. */
export const SOLO_X = 700;
/** How fast a runner moves to a new slot, stage pixels a second. */
export const SLIDE_SPEED = 90;

/** Screen x of slot `index` (0 = the leader's) in a pack of `count`. */
export function slotX(index: number, count: number): number {
  if (count <= 1) return SOLO_X;
  return FRONT_X - slotGap(count) * index;
}

/** Gap between neighbouring slots in a pack of `count`. */
export function slotGap(count: number): number {
  return count <= 1 ? 0 : Math.min(SLOT_GAP, PACK_WIDTH / (count - 1));
}

/**
 * The pack's new order: most points first. Equal points keep their order
 * from `previous`, so a tie never shuffles anyone. Ids missing from
 * `previous` go after it, in the order given.
 */
export function rankOrder(previous: readonly PlayerId[], points: Readonly<Record<PlayerId, number>>): PlayerId[] {
  const ids = [...previous.filter((id) => id in points), ...Object.keys(points).filter((id) => !previous.includes(id))];
  const at = new Map(ids.map((id, i) => [id, i]));
  return ids.sort((a, b) => points[b]! - points[a]! || at.get(a)! - at.get(b)!);
}

/** The banner after a run, from the names sharing first place: who leads, or a tie at the top. */
export function leadText(leaders: readonly string[]): string {
  if (leaders.length === 1) return `${leaders[0]} leads`;
  if (leaders.length === 2) return `${leaders[0]} and ${leaders[1]} lead`;
  return 'Tied at the top';
}

// ---------------------------------------------------------------------------
// The end
// ---------------------------------------------------------------------------

/** Groups by points, most first; equal points share a place. `order` breaks nothing, it only lists the ids. */
export function placementsByPoints(order: readonly PlayerId[], points: Readonly<Record<PlayerId, number>>): Placements {
  const ranked = order.slice().sort((a, b) => points[b]! - points[a]!);
  const placements: Placements = [];
  let last = Number.NaN;
  for (const id of ranked) {
    if (points[id] === last) placements[placements.length - 1]!.push(id);
    else placements.push([id]);
    last = points[id]!;
  }
  return placements;
}

/** The place (1-based) of a player in a set of placements. */
export function placeOf(placements: Placements, id: PlayerId): number {
  const at = placements.findIndex((group) => group.includes(id));
  return at < 0 ? placements.length + 1 : at + 1;
}

/**
 * Longest streak and Big leaper, each to the best (the first in `order` on a
 * tie), and only when earned.
 */
export function awardsFor(order: readonly PlayerId[], tallies: Readonly<Record<PlayerId, Tally>>): Award[] {
  const awards: Award[] = [];
  const best = (key: 'best' | 'leaps'): PlayerId | undefined => {
    let top: PlayerId | undefined;
    for (const id of order) if (tallies[id] && (top === undefined || tallies[id]![key] > tallies[top]![key])) top = id;
    return top !== undefined && tallies[top]![key] > 0 ? top : undefined;
  };
  const streak = best('best');
  if (streak) awards.push({ playerId: streak, title: 'Longest streak', value: String(tallies[streak]!.best) });
  const leaper = best('leaps');
  if (leaper) awards.push({ playerId: leaper, title: 'Big leaper', value: String(tallies[leaper]!.leaps) });
  return awards;
}
