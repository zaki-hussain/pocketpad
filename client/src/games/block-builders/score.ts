// Block Builders: the end. Crews are ranked by levels cleared, then by who
// cleared their last level first; anything still equal shares the place.
// Members share their crew's place. Awards: Most blocks and Most lifts, each
// only when earned, shared on a tie.

import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Award, Placements } from '../../../../shared/scoring.ts';

export interface CrewTally {
  /** Members still in the game. */
  members: readonly PlayerId[];
  /** Game-clock ms when each level was cleared, in order. */
  cleared: readonly number[];
}

/** Game-clock ms of the crew's last clear; Infinity with none. */
function lastClear(c: CrewTally): number {
  return c.cleared.length > 0 ? c.cleared[c.cleared.length - 1]! : Number.POSITIVE_INFINITY;
}

/** Better first: more levels, then the earlier last clear. 0 means equal. */
export function compareCrews(a: CrewTally, b: CrewTally): number {
  if (a.cleared.length !== b.cleared.length) return b.cleared.length - a.cleared.length;
  const la = lastClear(a);
  const lb = lastClear(b);
  if (la === lb) return 0;
  return la < lb ? -1 : 1;
}

export function placementsOf(crews: readonly CrewTally[]): Placements {
  const ranked = crews.filter((c) => c.members.length > 0).sort(compareCrews);
  const out: Placements = [];
  let prev: CrewTally | null = null;
  for (const c of ranked) {
    if (prev && compareCrews(prev, c) === 0) out[out.length - 1]!.push(...c.members);
    else out.push([...c.members]);
    prev = c;
  }
  return out;
}

export interface PlayerTally {
  id: PlayerId;
  placed: number;
  lifts: number;
}

function topOf(stats: readonly PlayerTally[], pick: (s: PlayerTally) => number, title: string): Award[] {
  const best = Math.max(0, ...stats.map(pick));
  if (best <= 0) return [];
  return stats.filter((s) => pick(s) === best).map((s) => ({ playerId: s.id, title, value: String(best) }));
}

export function awardsOf(stats: readonly PlayerTally[]): Award[] {
  return [...topOf(stats, (s) => s.placed, 'Most blocks'), ...topOf(stats, (s) => s.lifts, 'Most lifts')];
}
