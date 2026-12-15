// Bounce Ball's results and phone screens: plain functions, so the tests can
// check them without running a game.

import type { ControllerScreen } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Award, Placements } from '../../../../shared/scoring.ts';
import { HEARTS } from './tuning.ts';

/** One player's game so far, in seat order. */
export interface Tally {
  id: PlayerId;
  points: number;
  /** Slabs landed on, each counted once a round. */
  hops: number;
  /** Longest single leap, in tiles. */
  longest: number;
  boings: number;
}

/** Most points first; equal points share a place. */
export function placementsOf(tallies: readonly Tally[]): Placements {
  const ranked = tallies.slice().sort((a, b) => b.points - a.points);
  const placements: Placements = [];
  let last = Number.NaN;
  for (const t of ranked) {
    if (t.points === last) placements[placements.length - 1]!.push(t.id);
    else placements.push([t.id]);
    last = t.points;
  }
  return placements;
}

/** The first in seat order with the most, when that is more than nothing. */
function best(tallies: readonly Tally[], key: 'hops' | 'longest' | 'boings'): Tally | null {
  let top: Tally | null = null;
  for (const t of tallies) if (t[key] > 0 && (!top || t[key] > top[key])) top = t;
  return top;
}

/** Awards that were earned: most slabs, the longest leap (a tile reads as a metre), most boings. */
export function awardsOf(tallies: readonly Tally[]): Award[] {
  const awards: Award[] = [];
  const hops = best(tallies, 'hops');
  if (hops) awards.push({ playerId: hops.id, title: 'Most hops', value: String(hops.hops) });
  const leap = best(tallies, 'longest');
  if (leap && Math.round(leap.longest) >= 1) awards.push({ playerId: leap.id, title: 'Longest leap', value: `${Math.round(leap.longest)} m` });
  const boings = best(tallies, 'boings');
  if (boings) awards.push({ playerId: boings.id, title: 'Most boings', value: String(boings.boings) });
  return awards;
}

// --- Phones --------------------------------------------------------------------

/** The part ids the game patches. */
export const HOLD_ID = 'hold';
export const STATE_ID = 'state';

/** Playing: the whole screen is one button to hold, with hearts and points along the top. */
export function playScreen(hearts: number, score: number): ControllerScreen {
  return {
    template: 'tap',
    zone: { type: 'tap', id: HOLD_ID, label: 'Hold' },
    status: { type: 'status', id: STATE_ID, hearts: { filled: hearts, total: HEARTS }, score },
  };
}

/** Out of the round: where they came (no place when playing alone), and why. */
export function outScreen(place: number | null, score: number): ControllerScreen {
  return {
    template: 'message',
    status: {
      type: 'status',
      id: STATE_ID,
      title: 'Out',
      ...(place === null ? {} : { place }),
      text: 'Fell',
      hearts: { filled: 0, total: HEARTS },
      score,
      tone: 'bad',
    },
  };
}

/** The game is played (a refresh after the last round): the place so far (none alone) and the points, until the results. */
export function doneScreen(place: number | null, score: number): ControllerScreen {
  return {
    template: 'message',
    status: { type: 'status', id: STATE_ID, ...(place === null ? {} : { place }), ...(place === 1 ? { icon: 'crown' as const } : {}), score },
  };
}

/** Won the round (or shared it). */
export function winScreen(score: number): ControllerScreen {
  return {
    template: 'message',
    status: { type: 'status', id: STATE_ID, icon: 'crown', title: 'Round win', score, tone: 'good' },
  };
}
