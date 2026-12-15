// Rope Pals' scoring, with no ctx and no world: level points for a race,
// stars for a crew on its own, the final placements and awards, and the
// reset vote. All plain functions, tested directly.

import type { PlayerId } from '../../../../shared/protocol.ts';
import { LEVEL_POINTS, STAR_SLACK } from './tuning.ts';

/**
 * Points each crew earns on a level from when it got up (ms into the level,
 * null for not up). First up 3, second 2, third 1, not up 0; crews up at the
 * same moment share the higher.
 */
export function levelPoints(upMs: readonly (number | null)[]): number[] {
  const points = upMs.map(() => 0);
  const order = upMs
    .map((ms, crew) => ({ ms, crew }))
    .filter((e): e is { ms: number; crew: number } => e.ms !== null)
    .sort((a, b) => a.ms - b.ms);
  let place = 0;
  let last = Number.NaN;
  let rank = 0;
  for (const e of order) {
    rank += 1;
    if (e.ms !== last) place = rank;
    last = e.ms;
    points[e.crew] = LEVEL_POINTS[place - 1] ?? 0;
  }
  return points;
}

/** The place each crew took on a level (1-based, ties shared), 0 for not up. */
export function levelPlaces(upMs: readonly (number | null)[]): number[] {
  return upMs.map((ms) => (ms === null ? 0 : 1 + upMs.filter((o) => o !== null && o < ms).length));
}

/** Stars for a crew on its own: 3 at par, 2 within STAR_SLACK times par, 1 for getting up at all. */
export function starsFor(upMs: number | null, parS: number): number {
  if (upMs === null) return 0;
  if (upMs <= parS * 1000) return 3;
  if (upMs <= parS * 1000 * STAR_SLACK) return 2;
  return 1;
}

export interface Tally {
  id: PlayerId;
  /** Level points (races) or stars (one crew). */
  points: number;
  /** Total climb time, ms; a level not finished counts as its whole length. */
  timeMs: number;
  catches: number;
  anchorMs: number;
  /** World units of rope climbed. */
  climbed: number;
}

/**
 * Best first, as groups that share a place. With one crew everyone shares
 * first; otherwise most points, then the lower total time, then shared.
 */
export function placements(tallies: readonly Tally[], oneCrew: boolean): PlayerId[][] {
  if (tallies.length === 0) return [];
  if (oneCrew) return [tallies.map((t) => t.id)];
  const ranked = tallies.slice().sort((a, b) => b.points - a.points || a.timeMs - b.timeMs);
  const groups: PlayerId[][] = [];
  let last: Tally | null = null;
  for (const t of ranked) {
    if (last && last.points === t.points && last.timeMs === t.timeMs) groups[groups.length - 1]!.push(t.id);
    else groups.push([t.id]);
    last = t;
  }
  return groups;
}

export interface Award {
  playerId: PlayerId;
  title: string;
  value: string;
}

/** Safe hands, Top anchor and Rope climber: each to the best, only when earned. Ties go to the earlier seat. */
export function awards(tallies: readonly Tally[], unitsPerMetre: number): Award[] {
  const best = (score: (t: Tally) => number): Tally | null => {
    let top: Tally | null = null;
    for (const t of tallies) if (score(t) > 0 && (!top || score(t) > score(top))) top = t;
    return top;
  };
  const out: Award[] = [];
  const hands = best((t) => t.catches);
  if (hands) out.push({ playerId: hands.id, title: 'Safe hands', value: String(hands.catches) });
  const anchor = best((t) => Math.floor(t.anchorMs / 1000));
  if (anchor) out.push({ playerId: anchor.id, title: 'Top anchor', value: `${Math.floor(anchor.anchorMs / 1000)} s` });
  const climber = best((t) => Math.floor(t.climbed / unitsPerMetre));
  if (climber) out.push({ playerId: climber.id, title: 'Rope climber', value: `${Math.floor(climber.climbed / unitsPerMetre)} m` });
  return out;
}

/** Votes a crew needs to reset: a majority of its awake members, at least two (or the only one awake). */
export function votesNeeded(awake: number): number {
  if (awake <= 1) return 1;
  return Math.max(2, Math.floor(awake / 2) + 1);
}

/**
 * The reset votes still standing at `now`: a vote counts for `windowMs` after it
 * was cast, and only from someone still awake in the crew.
 */
export function liveVotes(votes: ReadonlyMap<PlayerId, number>, awake: readonly PlayerId[], now: number, windowMs: number): PlayerId[] {
  return awake.filter((id) => {
    const at = votes.get(id);
    return at !== undefined && now - at < windowMs;
  });
}
