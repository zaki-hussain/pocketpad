// Teams for the puzzle games: levels are built for 2 to 4 players, so bigger
// groups split into teams, each on its own copy of the level, racing side by
// side (splitViews in camera.ts gives the viewports).
//
// Used by: colour-gates, heavy-and-light, magnet-mates, rope-pals,
// light-and-shadow, block-builders.
//
//   const teams = formTeams(ctx.players.map((p) => p.id), { random: ctx.random });
//   //  4 players -> [[a, b, c, d]]
//   //  5 -> two teams of 3 and 2;  9 -> 3, 3, 3;  12 -> 4, 4, 4
//   const worlds = teams.map(() => createWorld(level, { seed }));

import type { Random } from '../../sdk/helpers.ts';

export interface TeamOptions {
  /** Most players on one copy of a level. Default 4. */
  max?: number;
  /** Shuffles who goes with whom; without it, seat order is dealt round the teams. */
  random?: Random;
}

/**
 * As few teams as fit `max` each, sizes differing by one at most, bigger teams
 * first. Seat order is dealt round the teams (first to team 1, second to team
 * 2, ...) so neighbours on the sofa are split, unless `random` shuffles them.
 */
export function formTeams<T>(ids: readonly T[], options: TeamOptions = {}): T[][] {
  const max = Math.max(1, Math.floor(options.max ?? 4));
  const order = options.random ? options.random.shuffle(ids) : ids.slice();
  const count = Math.max(1, Math.ceil(order.length / max));
  const teams: T[][] = Array.from({ length: count }, () => []);
  order.forEach((id, i) => teams[i % count]!.push(id));
  return order.length === 0 ? [] : teams;
}
