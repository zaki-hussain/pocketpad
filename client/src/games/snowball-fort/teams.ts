// Snowball Fort's sides: dealing players into two, evening them out after kicks,
// and the edge a side gets when it is a player short. Plain data in and out.

import type { Side } from './field.ts';
import { CHARGE_MS, HEARTS, MAX_HEARTS, RELOAD_MS } from './world.ts';
import type { Edge } from './world.ts';

export type Sides = Record<string, Side>;

/** Deals players into sides in turn, starting with the left: even, or one more on the left. */
export function dealSides(ids: readonly string[]): Sides {
  const sides: Sides = {};
  ids.forEach((id, i) => {
    sides[id] = i % 2 === 0 ? 1 : 2;
  });
  return sides;
}

export function sideCounts(sides: Sides): Record<Side, number> {
  const counts = { 1: 0, 2: 0 };
  for (const side of Object.values(sides)) counts[side] += 1;
  return counts;
}

/**
 * Evens out sides that differ by two or more, moving players from the bigger
 * side to the smaller one until they differ by one at most. `order` is seat
 * order: the last of the bigger side moves first. Changes `sides` in place and
 * returns who moved.
 */
export function evenSides(sides: Sides, order: readonly string[]): string[] {
  const moved: string[] = [];
  const last = [...order.filter((id) => id in sides), ...Object.keys(sides).filter((id) => !order.includes(id))].reverse();
  for (;;) {
    const counts = sideCounts(sides);
    if (Math.abs(counts[1] - counts[2]) < 2) return moved;
    const big: Side = counts[1] > counts[2] ? 1 : 2;
    const who = last.find((id) => sides[id] === big)!;
    sides[who] = big === 1 ? 2 : 1;
    moved.push(who);
  }
}

/**
 * What each player on a side of `own` players gets against `other`: the smaller
 * side's players have k = other ÷ own times the hearts (rounded, at most
 * MAX_HEARTS) and wind up and reload k times faster. Even sides get no edge.
 */
export function edgeFor(own: number, other: number): Edge & { k: number } {
  const k = own > 0 && other > own ? other / own : 1;
  return {
    k,
    hearts: Math.min(MAX_HEARTS, Math.round(HEARTS * k)),
    chargeMs: Math.round(CHARGE_MS / k),
    reloadMs: Math.round(RELOAD_MS / k),
  };
}
