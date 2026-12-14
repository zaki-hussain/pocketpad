// Points, placements and awards.
//
// Each room, crews score 3, 2 and 1 in the order they clear it, and 0 if they
// don't; crews that clear in the same step share the better points. A crew
// playing alone scores 1 per room cleared. Most points wins; equal points go
// to the lower total time (a room not cleared counts as its full time); equal
// on both, the place is shared.
//
// Points and time are kept per player, and every member of a crew gets the
// same, so crewmates always share a place, and a crew re-formed after people
// leave carries everyone's own score.

import type { Award } from '../../../../shared/scoring.ts';

export const CLEAR_POINTS: readonly number[] = [3, 2, 1];

/**
 * Points for a crew that clears a room with `before` crews clearing ahead of
 * it, in a game of `crews` crews.
 */
export function pointsForClear(before: number, crews: number): number {
  if (crews <= 1) return 1;
  return CLEAR_POINTS[before] ?? 1;
}

export interface Tally {
  points: number;
  /** Total time over the rooms played, ms. */
  ms: number;
}

/** Indices in groups, best first; a group shares its place. */
export function rankTallies(tallies: readonly Tally[]): number[][] {
  const order = tallies.map((t, i) => ({ t, i })).sort((a, b) => b.t.points - a.t.points || a.t.ms - b.t.ms || a.i - b.i);
  const groups: number[][] = [];
  let last: Tally | null = null;
  for (const { t, i } of order) {
    if (last && last.points === t.points && last.ms === t.ms) groups[groups.length - 1]!.push(i);
    else groups.push([i]);
    last = t;
  }
  return groups;
}

/** Placements for the platform, from each player's tally. */
export function placementsFor(ids: readonly string[], tally: (id: string) => Tally): string[][] {
  return rankTallies(ids.map(tally)).map((group) => group.map((i) => ids[i]!));
}

export interface Stats {
  /** Time spent holding plates down, ms. */
  plateMs: number;
  /** Time spent holding switches down, ms. */
  switchMs: number;
  /** Cracked tiles broken. */
  cracks: number;
  /** Rooms where this player was first into the door. */
  firstIn: number;
}

export function emptyStats(): Stats {
  return { plateMs: 0, switchMs: 0, cracks: 0, firstIn: 0 };
}

/** The awards earned, one per title; ties go to the earlier seat in `order`. */
export function awardsFrom(stats: ReadonlyMap<string, Stats>, order: readonly string[]): Award[] {
  const best = (key: keyof Stats, min: number): { id: string; value: number } | null => {
    let top: { id: string; value: number } | null = null;
    for (const id of order) {
      const v = stats.get(id)?.[key] ?? 0;
      if (v >= min && (!top || v > top.value)) top = { id, value: v };
    }
    return top;
  };
  const awards: Award[] = [];
  const secs = (ms: number): string => `${Math.round(ms / 1000)} s`;
  const plates = best('plateMs', 1000);
  if (plates) awards.push({ playerId: plates.id, title: 'Plate holder', value: secs(plates.value) });
  const cracks = best('cracks', 1);
  if (cracks) awards.push({ playerId: cracks.id, title: 'Floor breaker', value: String(cracks.value) });
  const switches = best('switchMs', 1000);
  if (switches) awards.push({ playerId: switches.id, title: 'Switch holder', value: secs(switches.value) });
  const first = best('firstIn', 1);
  if (first) awards.push({ playerId: first.id, title: 'First in', value: String(first.value) });
  return awards;
}
