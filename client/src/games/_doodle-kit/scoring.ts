// Scores from votes, likes and points: counting them up, and turning them into
// the placements `ctx.end` wants (groups, best first, ties sharing a place).
//
// Used by: Copycat (votes for chains), Doodle Telephone (likes on entries),
// Sketch & Guess (points for guesses and drawing).
//
//   // Copycat: who voted for which chain -> votes per chain -> points per player.
//   const votes = tally(ballots, { skip: (voter, chainId) => chainById(chainId).owner === voter });
//   const points = new Map(ctx.players.map((p) => [p.id, votes.get(p.id) ?? 0]));
//   ctx.end({
//     placements: placementsFromPoints(ctx.players.map((p) => p.id), points),
//     awards: leaders(ctx.players.map((p) => p.id), points).map((id) => ({ playerId: id, title: 'Most votes', value: String(points.get(id)) })),
//   });

import type { PlayerId } from '../../../../shared/protocol.ts';

/** Points per player, as a Map or a plain record (a checkpoint's). */
export type Points = ReadonlyMap<PlayerId, number> | Readonly<Record<PlayerId, number>>;

/**
 * Counts picks: for each voter, the option ids they chose (a vote is one id,
 * likes are several). An id a voter lists twice counts once. `skip` drops a pick,
 * e.g. a vote for your own chain. Ids nobody picked are absent from the result.
 */
export function tally(
  picks: Iterable<readonly [PlayerId, readonly string[]]>,
  options: { skip?(voter: PlayerId, id: string): boolean } = {},
): Map<string, number> {
  throw new Error('doodle-kit: not built yet');
}

/**
 * Placements for `ctx.end`: every player in `players` exactly once, grouped by
 * points, most first; equal points share a group. Missing points count as 0.
 * Within a group, players keep the order of `players`.
 */
export function placementsFromPoints(players: readonly PlayerId[], points: Points): PlayerId[][] {
  throw new Error('doodle-kit: not built yet');
}

/** Everyone sharing the most points, for an award; empty when the most is 0. */
export function leaders(players: readonly PlayerId[], points: Points): PlayerId[] {
  throw new Error('doodle-kit: not built yet');
}
