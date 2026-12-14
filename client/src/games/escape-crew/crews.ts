// Crews: how many, who is in which, and how they rank. No ctx, so it is tested directly.

import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Random } from '../../sdk/helpers.ts';

/** Most players in a crew: a lock has at least four clues, one each. */
export const MAX_CREW = 4;
/** Most copies of a room the TV shows at once. */
export const MAX_CREWS = 4;

/** Fewest crews for `n` players: crews of at most four. */
export const fewestCrews = (n: number): number => Math.max(1, Math.ceil(n / MAX_CREW));
/** Most crews for `n` players: at least two in each, at most four copies. */
export const mostCrews = (n: number): number => Math.max(fewestCrews(n), Math.min(MAX_CREWS, Math.floor(n / 2)));

/** The crew count the host asked for, kept inside what `n` players allow. */
export function crewCount(n: number, wanted: unknown): number {
  const asked = typeof wanted === 'number' && Number.isFinite(wanted) ? Math.round(wanted) : fewestCrews(n);
  return Math.max(fewestCrews(n), Math.min(mostCrews(n), asked));
}

/**
 * Deals players into `count` crews at random, sizes within one of each other.
 * Each crew lists its players in seat order (the order of `ids`).
 */
export function formCrews(ids: readonly PlayerId[], count: number, random: Random): PlayerId[][] {
  const crews: PlayerId[][] = Array.from({ length: Math.max(1, count) }, () => []);
  random.shuffle(ids).forEach((id, i) => crews[i % crews.length]!.push(id));
  const seat = new Map(ids.map((id, i) => [id, i]));
  for (const crew of crews) crew.sort((a, b) => seat.get(a)! - seat.get(b)!);
  return crews;
}

export interface CrewResult {
  /** Rooms escaped. */
  escapes: number;
  /** Total time: escape times, the full clock for rooms not escaped, plus hint time. */
  ms: number;
}

/**
 * Crew indices grouped by place, best first: most rooms escaped, then least
 * time. Equal on both (to the second) share a place.
 */
export function rankCrews(results: readonly CrewResult[]): number[][] {
  const order = results.map((r, i) => ({ ...r, i, s: Math.round(r.ms / 1000) }));
  order.sort((a, b) => b.escapes - a.escapes || a.s - b.s || a.i - b.i);
  const groups: number[][] = [];
  let last: (typeof order)[number] | null = null;
  for (const r of order) {
    if (last && last.escapes === r.escapes && last.s === r.s) groups[groups.length - 1]!.push(r.i);
    else groups.push([r.i]);
    last = r;
  }
  return groups;
}

/** m:ss, for times on the phone and the awards. */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
