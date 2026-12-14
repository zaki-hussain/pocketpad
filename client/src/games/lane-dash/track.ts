// Lane Dash's track: one straight run of three lanes, built from a seed so every
// runner meets the same crates, mud and boosts, and a host refresh rebuilds the
// same heat. Pure data; nothing here draws or touches the platform.

import type { Random } from '../../sdk/helpers.ts';

export const LANES = 3;
/** Where the front row of the grid stands. */
export const GRID_X = 600;
/** Where the finish line is: about 45 s of running from the grid. */
export const FINISH_X = 21_000;
/** Nothing before this: a clear stretch to sort the grid out. Everyone starts with a boost of their own. */
export const FIRST_ROW_X = 2300;
/** The last crates stop this far before the line, so the finish is a straight dash. */
export const LAST_ROW_GAP = 600;
/** Row spacing at the start and at the end of the track; closer as it goes. */
export const ROW_GAP_START = 640;
export const ROW_GAP_END = 380;
export const ROW_JITTER = 60;
export const CRATE_W = 90;
export const MUD_W = 300;

export interface Crate {
  lane: number;
  /** Front edge, the one runners reach first. */
  x: number;
  w: number;
  /** Smashed by the first runner into it: the lane is open for the rest. */
  broken: boolean;
}

export interface Mud {
  lane: number;
  x: number;
  w: number;
}

export interface BoostPad {
  lane: number;
  x: number;
  taken: boolean;
}

export interface Track {
  finishX: number;
  crates: Crate[];
  mud: Mud[];
  boosts: BoostPad[];
}

/** How often a row of crates fills two lanes instead of one: less often in a crowd. */
export function doubleRowShare(runners: number): number {
  return runners <= 6 ? 1 / 4 : 1 / 8;
}

/**
 * Builds a heat's track. Every row of crates leaves at least one lane open, and
 * two rows that each leave a single lane open are never back to back, so a
 * runner never has to cross from one edge to the other between two rows.
 * Boosts sit just past a row, in a lane the next row leaves open too.
 */
export function makeTrack(random: Random, runners: number): Track {
  const crates: Crate[] = [];
  const mud: Mud[] = [];
  const boosts: BoostPad[] = [];
  const rows: { x: number; open: number[] }[] = [];

  const share = doubleRowShare(runners);
  let x = FIRST_ROW_X;
  let lastDouble = false;
  const end = FINISH_X - LAST_ROW_GAP;
  while (x < end) {
    const progress = (x - FIRST_ROW_X) / (end - FIRST_ROW_X);
    const double: boolean = !lastDouble && random.chance(share);
    const lanes = random.shuffle([0, 1, 2]);
    const blocked = lanes.slice(0, double ? 2 : 1);
    const open = lanes.slice(double ? 2 : 1);
    for (const lane of blocked) crates.push({ lane, x, w: CRATE_W, broken: false });
    // Mud only where there is another open lane to choose, so it is a choice, not a toll.
    if (open.length === 2 && random.chance(0.3)) mud.push({ lane: random.pick(open), x: x - 140, w: MUD_W });
    rows.push({ x, open });
    lastDouble = double;
    const gap = ROW_GAP_START + (ROW_GAP_END - ROW_GAP_START) * progress;
    x += Math.round(gap + random.float(-ROW_JITTER, ROW_JITTER));
  }

  rows.forEach((row, i) => {
    if (!random.chance(0.35)) return;
    const next = rows[i + 1];
    const lanes = next ? row.open.filter((l) => next.open.includes(l)) : row.open;
    if (lanes.length === 0) return;
    boosts.push({ lane: random.pick(lanes), x: row.x + CRATE_W + 170, taken: false });
  });
  return { finishX: FINISH_X, crates, mud, boosts };
}
