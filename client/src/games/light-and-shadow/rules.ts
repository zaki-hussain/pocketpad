// Light & Shadow's game rules that need no world: the numbers, who plays which
// side, reset votes, and scoring. host.ts runs them; the tests check them
// directly.

import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Role } from './light.ts';

// ---------------------------------------------------------------------------
// Tuning. World units (a tile is 64) and milliseconds.
// ---------------------------------------------------------------------------

/** Each level's clock. */
export const LEVEL_MS = 150_000;
/** Once a team clears, the others have at most this long. */
export const HURRY_MS = 45_000;
/** The music turns tense for the last stretch of a level. */
export const TENSE_MS = 20_000;
/** Hold Reset this long for it to count as a vote. */
export const RESET_HOLD_MS = 1200;
/** Votes this old no longer count. */
export const RESET_WINDOW_MS = 10_000;
/** Members who must vote (fewer if fewer are connected). */
export const RESET_VOTES = 2;
/** A lever ignores flips this long after one. */
export const FLIP_COOLDOWN_MS = 400;
/** A lever is in reach within this far of its centre across, and this far up or down. */
export const REACH_X = 72;
export const REACH_Y = 36;
/** Out of sight after a fall or a squish, then back at the start. */
export const RESPAWN_MS = 800;
/** See-through after coming back. */
export const GHOST_MS = 1000;
/** A body caught in a block that turned solid is lifted out if it is at most this deep; deeper, it goes back to its start. */
export const NUDGE = 32;
/** Between a clear and the next level's card. */
export const BREAK_MS = 2600;
/** Avatars are never drawn smaller than this on the TV, in stage pixels, however small the view. */
export const MIN_AVATAR_PX = 56;
/** Role badges are never smaller than this across, in stage pixels. */
export const MIN_BADGE_PX = 26;

// ---------------------------------------------------------------------------
// Sides
// ---------------------------------------------------------------------------

/**
 * Who plays which side on a level, for a team in its own order. Sides swap
 * every level, so everyone plays both. In a team of three the lone side
 * passes round: a different member each level, on alternating sides.
 */
export function rolesFor(members: readonly PlayerId[], level: number): Map<PlayerId, Role> {
  const roles = new Map<PlayerId, Role>();
  const n = members.length;
  if (n === 3) {
    const lone = level % 3;
    const loneRole: Role = level % 2 === 0 ? 'shadow' : 'light';
    members.forEach((id, i) => roles.set(id, i === lone ? loneRole : loneRole === 'light' ? 'shadow' : 'light'));
    return roles;
  }
  members.forEach((id, i) => roles.set(id, (i + level) % 2 === 0 ? 'light' : 'shadow'));
  return roles;
}

/**
 * After someone leaves: if a team of two or more has nobody left on one side,
 * its last member on the other side switches. Returns who switched, or null.
 */
export function rebalance(members: readonly PlayerId[], roles: Map<PlayerId, Role>): PlayerId | null {
  if (members.length < 2) return null;
  const light = members.filter((id) => roles.get(id) === 'light');
  const shadow = members.filter((id) => roles.get(id) === 'shadow');
  if (light.length > 0 && shadow.length > 0) return null;
  const from = light.length > 0 ? light : shadow;
  const who = from[from.length - 1]!;
  roles.set(who, light.length > 0 ? 'shadow' : 'light');
  return who;
}

/** The side a newcomer to a team takes: whichever it has fewer of, Light on a tie. */
export function sideToJoin(members: readonly PlayerId[], roles: ReadonlyMap<PlayerId, Role>): Role {
  const light = members.filter((id) => roles.get(id) === 'light').length;
  const shadow = members.filter((id) => roles.get(id) === 'shadow').length;
  return shadow < light ? 'shadow' : 'light';
}

// ---------------------------------------------------------------------------
// Reset votes
// ---------------------------------------------------------------------------

/** Votes a team needs to start its copy over: two, or everyone connected if fewer. */
export function votesNeeded(connected: number): number {
  return Math.max(1, Math.min(RESET_VOTES, connected));
}

/** Votes still counting at `now`: each member's last vote, if recent. */
export function liveVotes(votes: ReadonlyMap<PlayerId, number>, members: readonly PlayerId[], now: number): PlayerId[] {
  return members.filter((id) => {
    const at = votes.get(id);
    return at !== undefined && now - at <= RESET_WINDOW_MS;
  });
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

export interface Tally {
  stars: number;
  /** Clear times added up; a level not cleared counts as LEVEL_MS. */
  ms: number;
  flips: number;
  /** Levels where they were the first of their team at their door. */
  firstHome: number;
}

export function emptyTally(): Tally {
  return { stars: 0, ms: 0, flips: 0, firstHome: 0 };
}

/** Stars for each member of a team that clears: one, and one more for the first team when teams race. */
export function clearStars(teams: number, first: boolean): number {
  return 1 + (first && teams > 1 ? 1 : 0);
}

/** Best first: most stars, then the least total time. Equal on both share a place. */
export function placements(order: readonly PlayerId[], tallies: ReadonlyMap<PlayerId, Tally>): PlayerId[][] {
  const ranked = order
    .map((id, seat) => ({ id, seat, t: tallies.get(id) ?? emptyTally() }))
    .sort((a, b) => b.t.stars - a.t.stars || a.t.ms - b.t.ms || a.seat - b.seat);
  const groups: PlayerId[][] = [];
  let last: Tally | null = null;
  for (const r of ranked) {
    if (last && last.stars === r.t.stars && last.ms === r.t.ms) groups[groups.length - 1]!.push(r.id);
    else groups.push([r.id]);
    last = r.t;
  }
  return groups;
}

export interface Award {
  playerId: PlayerId;
  title: string;
  value?: string;
}

/** Most flips and First home, for whoever leads each (everyone tied on top), only if above zero. */
export function awardsFor(order: readonly PlayerId[], tallies: ReadonlyMap<PlayerId, Tally>): Award[] {
  const out: Award[] = [];
  const top = (key: 'flips' | 'firstHome', title: string): void => {
    const best = Math.max(0, ...order.map((id) => tallies.get(id)?.[key] ?? 0));
    if (best <= 0) return;
    for (const id of order) if ((tallies.get(id)?.[key] ?? 0) === best) out.push({ playerId: id, title, value: String(best) });
  };
  top('flips', 'Most flips');
  top('firstHome', 'First home');
  return out;
}
