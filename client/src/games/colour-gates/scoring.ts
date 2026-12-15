// Placements and awards. Pure, so the tests can check every tie.
//
//   one crew      everyone still in the game shares first place (it is co-op)
//   several       by levels cleared, then by who cleared their last level first;
//                 crew-mates share their crew's place, equal crews share a place
//   awards        Gatekeeper: most times a crew-mate went through your gate (or
//                 up your lift) while you held it; First home: most levels first
//                 into the exit. Only when earned; a tie goes to the earlier seat.

import type { Award } from '../../../../shared/scoring.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';

export interface CrewStanding {
  /** Members still in the game. */
  members: PlayerId[];
  cleared: number;
  /** Game ms when it cleared its last level; ignored when nothing is cleared. */
  clearedAt: number;
}

export function placements(crews: readonly CrewStanding[]): PlayerId[][] {
  const live = crews.filter((c) => c.members.length > 0);
  if (live.length === 1) return [[...live[0]!.members]];
  const key = (c: CrewStanding): number => (c.cleared > 0 ? c.clearedAt : 0);
  const ranked = live.slice().sort((a, b) => b.cleared - a.cleared || key(a) - key(b));
  const out: PlayerId[][] = [];
  let last: CrewStanding | null = null;
  for (const c of ranked) {
    if (last && last.cleared === c.cleared && key(last) === key(c)) out[out.length - 1]!.push(...c.members);
    else out.push([...c.members]);
    last = c;
  }
  return out;
}

export interface PlayerStats {
  id: PlayerId;
  /** Seat order, for ties. */
  index: number;
  helps: number;
  firstHome: number;
}

export function awards(stats: readonly PlayerStats[]): Award[] {
  const out: Award[] = [];
  const best = (key: 'helps' | 'firstHome'): PlayerStats | undefined =>
    stats
      .slice()
      .sort((a, b) => b[key] - a[key] || a.index - b.index)
      .find((s) => s[key] > 0);
  const keeper = best('helps');
  if (keeper) out.push({ playerId: keeper.id, title: 'Gatekeeper', value: String(keeper.helps) });
  const first = best('firstHome');
  if (first) out.push({ playerId: first.id, title: 'First home', value: String(first.firstHome) });
  return out;
}

/** The crew's place in the race so far, 1-based, for its phones. */
export function placeOf(crews: readonly CrewStanding[], index: number): number {
  const groups = placements(crews);
  const me = crews[index];
  if (!me || me.members.length === 0) return groups.length;
  const at = groups.findIndex((g) => g.includes(me.members[0]!));
  return at < 0 ? groups.length : at + 1;
}
