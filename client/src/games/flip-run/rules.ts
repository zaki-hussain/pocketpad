// Flip Run's numbers and the rules that need no world: the pace of the screen,
// how fast each runner runs to keep up, where the line starts, which tier of
// sections comes when, and the placements at the end. No ctx and no kit, so
// all of it is tested directly (tests/games/flip-run-rules.test.ts).

import type { PlayerId } from '../../../../shared/protocol.ts';
import { TILE } from '../_platform-kit/index.ts';

// ---------------------------------------------------------------------------
// Tuning. World units are stage pixels (the camera's zoom is 1); seconds,
// except where a name ends in MS.
// ---------------------------------------------------------------------------

export const ROUNDS = 3;
export const WIN_BONUS = 3;
/** No round lasts longer: whoever is still running then shares the win. */
export const ROUND_LIMIT_S = 100;
export const BREAK_MS = 2600;

/** The corridor: rock rows above and below, open rows between. A section is this many rows tall. */
export const ROCK_ROWS = 3;
export const OPEN_ROWS = 8;
export const ROWS = ROCK_ROWS * 2 + OPEN_ROWS;
/** Where the level's top edge sits on the stage, under the score strip. */
export const VIEW_TOP = 168;
/** Ceiling and floor surfaces, in world units (y down from the level's top). */
export const CEILING_Y = ROCK_ROWS * TILE;
export const FLOOR_Y = (ROCK_ROWS + OPEN_ROWS) * TILE;

/** A runner's box (square, as the kit likes it) and its avatar, as a multiple of the box. */
export const RUNNER_SIZE = 56;
export const AVATAR_SCALE = 1.45;

/** Gravity, the fastest fall, and the push towards the new surface on a flip. Across the corridor in about 0.45 s. */
export const GRAVITY = 4200;
export const MAX_FALL = 1500;
export const FLIP_KICK = 240;

/** The screen's pace: units a second at GO, gained each second, and the most. */
export const START_SPEED = 420;
export const SPEED_GAIN = 4.5;
export const TOP_SPEED = 720;
/** Round times (s) where the sections step up a tier, with a "Faster" banner. */
export const FASTER_AT_S = [20, 45] as const;

/** Where runners settle across the screen (stage x), and how much faster they run while behind it. */
export const FRONT_X = 900;
export const CATCH_UP = 120;
/** Within this distance of the front line the catch-up eases off, so runners settle without a jolt. */
export const CATCH_UP_EASE = 60;

/** The left edge (stage x): wholly behind it, a runner is out. Within WARN of it, a runner glows. */
export const EDGE_X = 96;
export const WARN = 240;

/** A spike: knocked back this far against the screen over KNOCK_MS, with a little hop; then safe from spikes. */
export const KNOCK_BACK = 200;
export const KNOCK_MS = 300;
export const KNOCK_HOP = 420;
export const SAFE_MS = 1000;

/** The start line: the longest it gets behind the front line, and the most room between two runners. */
export const START_SPREAD = 420;
export const START_GAP = 56;
/** Open corridor at the start, in tiles: long enough for the line to close up. */
export const RUN_UP_COLS = 40;
/** A flat breather section after this many others. */
export const BREATHER_EVERY = 6;
/**
 * Plain corridor added before each section, as this many seconds of the
 * screen's pace where it comes: as the pace rises, sections spread apart, so
 * the time to see and flip stays about the same.
 */
export const SPACER_S = 0.2;

// ---------------------------------------------------------------------------
// The screen's pace. The camera gains speed on its own (the kit's scroll
// camera with these numbers); these mirror it, to place the tiers along the
// course before the round runs.
// ---------------------------------------------------------------------------

/** Units a second, `t` seconds after GO. */
export function screenSpeed(t: number): number {
  return Math.min(TOP_SPEED, START_SPEED + SPEED_GAIN * Math.max(0, t));
}

/** How far the screen has moved `t` seconds after GO. */
export function screenDistance(t: number): number {
  const s = Math.max(0, t);
  const rampEnd = (TOP_SPEED - START_SPEED) / SPEED_GAIN;
  if (s <= rampEnd) return START_SPEED * s + (SPEED_GAIN * s * s) / 2;
  return START_SPEED * rampEnd + (SPEED_GAIN * rampEnd * rampEnd) / 2 + TOP_SPEED * (s - rampEnd);
}

/**
 * The world x that reaches the front line `t` seconds after GO: the camera
 * starts with the level's left end at the screen's left edge.
 */
export function frontAt(t: number): number {
  return FRONT_X + screenDistance(t);
}

/** Seconds after GO at which the screen has moved `distance`. */
export function timeAtDistance(distance: number): number {
  const d = Math.max(0, distance);
  const rampEnd = (TOP_SPEED - START_SPEED) / SPEED_GAIN;
  const rampDistance = screenDistance(rampEnd);
  if (d <= rampDistance) return (-START_SPEED + Math.sqrt(START_SPEED * START_SPEED + 2 * SPEED_GAIN * d)) / SPEED_GAIN;
  return rampEnd + (d - rampDistance) / TOP_SPEED;
}

/** Plain columns to put before a section starting at world x (see SPACER_S). */
export function spacerAt(x: number): number {
  return Math.round((screenSpeed(timeAtDistance(x - FRONT_X)) * SPACER_S) / TILE);
}

/** World units of course a round needs: the front line at the time limit, a screen ahead, and some spare. */
export function courseLength(): number {
  return frontAt(ROUND_LIMIT_S) + 1920 + 20 * TILE;
}

/**
 * Which tiers of sections may come at a world x, and how likely each is.
 * Tier 1 until the first step up, then a mix of 1 and 2, then of 2 and 3.
 */
export function tiersAt(x: number): readonly { tier: 1 | 2 | 3; weight: number }[] {
  if (x < frontAt(FASTER_AT_S[0])) return [{ tier: 1, weight: 1 }];
  if (x < frontAt(FASTER_AT_S[1])) return [{ tier: 1, weight: 0.4 }, { tier: 2, weight: 0.6 }];
  return [{ tier: 2, weight: 0.4 }, { tier: 3, weight: 0.6 }];
}

// ---------------------------------------------------------------------------
// Runners.
// ---------------------------------------------------------------------------

/**
 * How fast a runner at stage x `screenX` runs, given the screen's speed: a
 * little faster than the screen while behind the front line, easing off as it
 * gets there, and the screen's own pace at or past it.
 */
export function runSpeed(screenSpeedNow: number, screenX: number): number {
  const behind = FRONT_X - screenX;
  if (behind <= 0) return screenSpeedNow;
  return screenSpeedNow + CATCH_UP * Math.min(1, behind / CATCH_UP_EASE);
}

/** A runner's speed while knocked back by a spike: backwards against the screen by KNOCK_BACK over KNOCK_MS. */
export function knockSpeed(screenSpeedNow: number): number {
  return screenSpeedNow - KNOCK_BACK / (KNOCK_MS / 1000);
}

/** How far behind the front line each of `count` runners starts, in seat order. */
export function startOffsets(count: number): number[] {
  if (count <= 1) return count === 1 ? [0] : [];
  const gap = Math.min(START_GAP, START_SPREAD / (count - 1));
  return Array.from({ length: count }, (_, i) => i * gap);
}

/** Why a runner went out: down a gap (out of the corridor), or behind the left edge. */
export type OutWhy = 'fell' | 'edge';

/** The phone's word for it. */
export function outWord(why: OutWhy): string {
  return why === 'fell' ? 'Fell' : 'Left behind';
}

// ---------------------------------------------------------------------------
// Scoring.
// ---------------------------------------------------------------------------

/** Placements, best first: equal points share a place. Ties keep seat order inside a group. */
export function placementsByPoints(entries: readonly { id: PlayerId; points: number; seat: number }[]): PlayerId[][] {
  const ranked = entries.slice().sort((a, b) => b.points - a.points || a.seat - b.seat);
  const placements: PlayerId[][] = [];
  let last = Number.NaN;
  for (const e of ranked) {
    if (e.points === last) placements[placements.length - 1]!.push(e.id);
    else placements.push([e.id]);
    last = e.points;
  }
  return placements;
}

export interface AwardStats {
  id: PlayerId;
  seat: number;
  gates: number;
  flips: number;
  closeCalls: number;
}

export interface Award {
  playerId: PlayerId;
  title: string;
  value: string;
}

/**
 * The awards: most gates, most flips (with company only) and close calls.
 * Only earned ones (above zero); a tie goes to the earlier seat.
 */
export function awardsFor(stats: readonly AwardStats[]): Award[] {
  const best = (key: 'gates' | 'flips' | 'closeCalls'): AwardStats | undefined =>
    stats.slice().sort((a, b) => b[key] - a[key] || a.seat - b.seat)[0];
  const awards: Award[] = [];
  const gates = best('gates');
  if (gates && gates.gates > 0) awards.push({ playerId: gates.id, title: 'Most gates', value: String(gates.gates) });
  const flips = best('flips');
  if (flips && flips.flips > 0 && stats.length > 1) awards.push({ playerId: flips.id, title: 'Most flips', value: String(flips.flips) });
  const close = best('closeCalls');
  if (close && close.closeCalls > 0) awards.push({ playerId: close.id, title: 'Close calls', value: String(close.closeCalls) });
  return awards;
}
