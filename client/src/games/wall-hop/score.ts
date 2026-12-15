// Wall Hop's sums, with no ctx: how players are dealt to the shaft's copies on
// the TV, what a round is worth, the placements and the awards.

import type { PlayerId } from '../../../../shared/protocol.ts';
import { STAGE_HEIGHT, STAGE_WIDTH } from '../../sdk/helpers.ts';
import type { Rect } from '../../sdk/helpers.ts';
import type { Seat, Slot } from './climb.ts';
import { SHAFT_COLS, TILE_PX } from './pieces.ts';

export const ROUNDS = 3;
/** Points for the last one climbing (shared when the last go together). */
export const WIN_BONUS = 3;
/** The most copies of the shaft side by side: four fill the TV-safe width at zoom 1. */
export const MAX_COPIES = 4;
/** One copy on the TV: the shaft's full width, walls included. */
export const COPY_W = SHAFT_COLS * TILE_PX;

/** Copies of the shaft on the TV: one each up to four players, then four. */
export function copyCount(players: number): number {
  return Math.max(1, Math.min(MAX_COPIES, players));
}

/** Players in seat order, dealt round the copies: two or three share a copy past four players. */
export function deal(ids: readonly PlayerId[]): Seat[] {
  const copies = copyCount(ids.length);
  return ids.map((id, i) => ({ id, copy: i % copies, slot: Math.floor(i / copies) as Slot }));
}

/**
 * Stage rectangles for the copies, side by side and centred, from `top` (under
 * the score strip: the kit's playArea().y) down to the bottom of the stage,
 * where the lava pool covers them.
 */
export function copyViews(copies: number, top = 0): Rect[] {
  const total = copies * COPY_W;
  const x0 = Math.round((STAGE_WIDTH - total) / 2);
  return Array.from({ length: copies }, (_, i) => ({ x: x0 + i * COPY_W, y: top, w: COPY_W, h: STAGE_HEIGHT - top }));
}

/** Groups of ids, best first; equal scores share a place. */
export function placementsBy<T extends { id: PlayerId }>(items: readonly T[], score: (item: T) => number): PlayerId[][] {
  const ranked = [...items].sort((a, b) => score(b) - score(a));
  const placements: PlayerId[][] = [];
  let last = Number.NaN;
  for (const item of ranked) {
    const s = score(item);
    if (s === last) placements[placements.length - 1]!.push(item.id);
    else placements.push([item.id]);
    last = s;
  }
  return placements;
}

/** What the game keeps per player across rounds. */
export interface Tally {
  id: PlayerId;
  /** Banked from finished rounds. */
  points: number;
  /** Best height over the game, metres. */
  bestM: number;
  gems: number;
}

export interface Award {
  playerId: PlayerId;
  title: string;
  value: string;
}

/** Highest climb and most gems, each to one player, only when earned. Ties go to the earlier seat. */
export function awardsFor(tallies: readonly Tally[]): Award[] {
  const awards: Award[] = [];
  const top = (key: 'bestM' | 'gems'): Tally | undefined =>
    tallies.reduce<Tally | undefined>((best, t) => (t[key] > (best?.[key] ?? 0) ? t : best), undefined);
  const climb = top('bestM');
  if (climb) awards.push({ playerId: climb.id, title: 'Highest climb', value: `${climb.bestM} m` });
  const gems = top('gems');
  if (gems) awards.push({ playerId: gems.id, title: 'Most gems', value: String(gems.gems) });
  return awards;
}
