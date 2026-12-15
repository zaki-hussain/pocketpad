// Crews and roles. A crew is 2 to 4 players on one copy of a room. Roles move
// along the crew every room, so everyone plays both:
//   2 players: 1 Heavy, 1 Light (they swap each room)
//   3 players: 1 Heavy, 2 Lights (the Heavy moves one seat each room)
//   4 players: 2 Heavies, 2 Lights (the pairs swap each room)
// Plus the crew's reset vote: half the crew, at least two, within 10 s.

export type Role = 'heavy' | 'light';

/** A crew is never bigger than this. */
export const MAX_CREW = 4;
/** A reset vote lasts this long. */
export const VOTE_MS = 10_000;
/** Holding Reset this long casts a vote. */
export const RESET_HOLD_MS = 1000;

export function heaviesIn(size: number): number {
  return size >= 4 ? 2 : 1;
}

/** Each member's role in room `room` (0-based), by crew order. */
export function rolesFor<T>(crew: readonly T[], room: number): Map<T, Role> {
  const n = crew.length;
  const h = heaviesIn(n);
  const roles = new Map<T, Role>(crew.map((id) => [id, 'light']));
  if (n < 2) return roles;
  for (let k = 0; k < h; k++) roles.set(crew[(room * h + k) % n]!, 'heavy');
  return roles;
}

/**
 * Crews after people left, before a new room: empty crews go, and a player
 * left alone joins the smallest crew with room for one more. Null when a lone
 * player fits nowhere: then every crew is formed again.
 */
export function mergeLoners<T>(crews: readonly (readonly T[])[]): T[][] | null {
  const out = crews.filter((c) => c.length > 0).map((c) => [...c]);
  for (;;) {
    const lone = out.findIndex((c) => c.length === 1);
    if (lone < 0) return out;
    if (out.length === 1) return out;
    const others = out.map((c, i) => ({ c, i })).filter(({ c, i }) => i !== lone && c.length < MAX_CREW);
    if (others.length === 0) return null;
    others.sort((a, b) => a.c.length - b.c.length || a.i - b.i);
    others[0]!.c.push(out[lone]![0]!);
    out.splice(lone, 1);
  }
}

/** Votes needed to reset a crew's room. */
export function votesNeeded(size: number): number {
  return Math.min(size, Math.max(2, Math.ceil(size / 2)));
}

/** Members whose vote still stands at `now`, from when each was cast. */
export function liveVotes<T>(votes: ReadonlyMap<T, number>, now: number): T[] {
  return [...votes].filter(([, at]) => now - at < VOTE_MS).map(([id]) => id);
}
