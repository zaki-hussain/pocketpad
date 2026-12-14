// How a finished game turns into session points (PLAN 3.4).

import type { PlayerId } from './protocol.ts';

/** Points for the 1st, 2nd, 3rd and 4th placement groups. */
export const PLACEMENT_POINTS = [10, 7, 5, 3] as const;

/** Points for every placement group after those. */
export const PARTICIPATION_POINTS = 1;

/**
 * Placements, best first. Each entry is a group of players who share that
 * placement: a tie, or a whole team. A player appears at most once. Players who
 * did not take part (late joiners) are left out and score nothing.
 *
 *   [['a'], ['b', 'c'], ['d']]   a wins, b and c tie for second, d is third
 */
export type Placements = PlayerId[][];

/** A cosmetic prize shown on the results screen. Awards never add points. */
export interface Award {
  playerId: PlayerId;
  /** A few words, e.g. "Most goals". */
  title: string;
  /** Optional short value, e.g. "4". */
  value?: string;
}

/** What a game hands to `ctx.end()`. */
export interface GameResult {
  placements: Placements;
  awards?: Award[];
}

/** One player's change to the session leaderboard. Sent to the server by the host. */
export interface ScoreDelta {
  playerId: PlayerId;
  points: number;
  /** True for everyone in the first placement group. */
  win: boolean;
}

/**
 * Points are awarded by group position, not by how many players are ahead: with
 * two tied for first, the next group is second. Team members therefore all get
 * their team's placement.
 */
export function pointsForPlace(groupIndex: number): number {
  return PLACEMENT_POINTS[groupIndex] ?? PARTICIPATION_POINTS;
}

export function scoreDeltas(placements: Placements): ScoreDelta[] {
  const seen = new Set<PlayerId>();
  const deltas: ScoreDelta[] = [];
  let groupIndex = 0;
  for (const group of placements) {
    const fresh = group.filter((id) => !seen.has(id));
    if (fresh.length === 0) continue;
    for (const playerId of fresh) {
      seen.add(playerId);
      deltas.push({ playerId, points: pointsForPlace(groupIndex), win: groupIndex === 0 });
    }
    groupIndex += 1;
  }
  return deltas;
}
