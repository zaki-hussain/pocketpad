// Teams, their progress through the levels, and the results (DESIGN.md
// "Players", "Rules", "Results"). Pure: the host keeps one of these and saves
// it in every checkpoint.

import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Award } from '../../../../shared/scoring.ts';
import { LEVEL_COUNT } from './levels.ts';

export interface TeamProgress {
  members: PlayerId[];
  /** The level being played, from 0; LEVEL_COUNT once the team is through. */
  level: number;
  /** One per level: cleared, or moved on when its clock ran out. */
  cleared: boolean[];
  /** Game ms (across refreshes) of the team's last clear; -1 before any. */
  lastClearAt: number;
}

/** Teams hold two to four: the levels are built for that many. */
export const TEAM_MAX = 4;

export interface Stats {
  /** Mates this player launched with a push (boosts and flings). */
  launches: number;
  /** Mates this player towed in with a pull. */
  tows: number;
  flips: number;
  /**
   * Levels cleared while on a team, and the game ms of the last: the player's
   * own record, so one who changes team keeps theirs and takes no one else's.
   * Each level counts once: one merged into a team behind them replays levels
   * for nothing, so nobody passes LEVEL_COUNT.
   */
  levels: number;
  lastClearAt: number;
  /** Which levels (by index) they have cleared. Absent in saves from before it was kept. */
  done?: number[];
}

/** A player left alone in a race with no team to join: they wait for one. */
export interface Waiting {
  id: PlayerId;
  /** The level their team had reached. */
  level: number;
}

/** The checkpoint: everything a refresh cannot rebuild. Levels restart from their beginning. */
export interface Saved {
  teams: TeamProgress[];
  stats: Record<PlayerId, Stats>;
  /** Game ms played before this checkpoint: the clock starts again from 0 after a refresh. */
  elapsed: number;
  /** When the last call ends, in the same game ms, or null before it starts. */
  lastCallEndsAt: number | null;
  /** Players waiting for a team (absent in saves from before there were any). */
  waiting?: Waiting[];
}

export function newStats(): Stats {
  return { launches: 0, tows: 0, flips: 0, levels: 0, lastClearAt: -1 };
}

/** Every member of a team that clears its level is credited with it, once: a level they had already cleared counts for nothing. */
export function creditClear(stats: Record<PlayerId, Stats>, team: TeamProgress, at: number): void {
  const level = team.level;
  if (level < 0 || level >= LEVEL_COUNT) return;
  for (const id of team.members) {
    const s = (stats[id] ??= newStats());
    // A record from before levels were kept by index: levels go in order, so take the first ones.
    const done = (s.done ??= Array.from({ length: Math.min(s.levels, LEVEL_COUNT) }, (_v, i) => i));
    if (done.includes(level) || s.levels >= LEVEL_COUNT) continue;
    done.push(level);
    s.levels = Math.min(LEVEL_COUNT, s.levels + 1);
    s.lastClearAt = at;
  }
}

export function newTeam(members: readonly PlayerId[]): TeamProgress {
  return { members: [...members], level: 0, cleared: Array.from({ length: LEVEL_COUNT }, () => false), lastClearAt: -1 };
}

export function clearedCount(team: TeamProgress): number {
  return team.cleared.filter(Boolean).length;
}

export function isThrough(team: TeamProgress): boolean {
  return team.level >= LEVEL_COUNT;
}

/** The team leaves its level: cleared (at game ms `at`) or timed out. Returns true when it is through all six. */
export function finishLevel(team: TeamProgress, cleared: boolean, at: number): boolean {
  if (isThrough(team)) return true;
  if (cleared) {
    team.cleared[team.level] = true;
    team.lastClearAt = at;
  }
  team.level += 1;
  return isThrough(team);
}

/** Votes a reset needs: more than half the awake team (2 of 2, 2 of 3, 3 of 4). */
export function votesNeeded(awake: number): number {
  return Math.floor(Math.max(awake, 1) / 2) + 1;
}

/**
 * Placements, best first. One team shares first place. Several: most levels
 * cleared, then the earliest last clear; teams equal on both share a place.
 */
export function placements(teams: readonly TeamProgress[]): PlayerId[][] {
  const live = teams.filter((t) => t.members.length > 0);
  if (live.length <= 1) return live.length === 1 ? [[...live[0]!.members]] : [];
  const key = (t: TeamProgress): [number, number] => {
    const n = clearedCount(t);
    return [n, n > 0 ? t.lastClearAt : 0];
  };
  const ranked = live.slice().sort((a, b) => {
    const [na, ta] = key(a);
    const [nb, tb] = key(b);
    return nb - na || ta - tb;
  });
  const out: PlayerId[][] = [];
  let last: [number, number] | null = null;
  for (const t of ranked) {
    const k = key(t);
    if (last && last[0] === k[0] && last[1] === k[1]) out[out.length - 1]!.push(...t.members);
    else out.push([...t.members]);
    last = k;
  }
  return out;
}

/**
 * The game's result, player by player: most levels cleared (their own record,
 * whichever team they were on), then the earliest last clear; equal players
 * share a place. Team-mates all game long are always equal, so they share
 * their team's place; one team shares first.
 */
export function standings(ids: readonly PlayerId[], stats: Readonly<Record<PlayerId, Stats>>): PlayerId[][] {
  const key = (id: PlayerId): [number, number] => {
    const n = stats[id]?.levels ?? 0;
    return [n, n > 0 ? (stats[id]?.lastClearAt ?? 0) : 0];
  };
  const ranked = ids.slice().sort((a, b) => {
    const [na, ta] = key(a);
    const [nb, tb] = key(b);
    return nb - na || ta - tb;
  });
  const out: PlayerId[][] = [];
  let last: [number, number] | null = null;
  for (const id of ranked) {
    const k = key(id);
    if (last && last[0] === k[0] && last[1] === k[1]) out[out.length - 1]!.push(id);
    else out.push([id]);
    last = k;
  }
  return out;
}

/** A team's place among the teams, 1-based, as `placements` gives it. */
export function placeOf(teams: readonly TeamProgress[], team: TeamProgress): number {
  const groups = placements(teams);
  const first = team.members[0];
  let place = 1;
  for (const g of groups) {
    if (first !== undefined && g.includes(first)) return place;
    place += 1;
  }
  return place;
}

/** Launcher and Anchor, only when earned. `order` breaks ties (seat order). */
export function awards(stats: Readonly<Record<PlayerId, Stats>>, order: readonly PlayerId[]): Award[] {
  const out: Award[] = [];
  const best = (key: 'launches' | 'tows'): PlayerId | null => {
    let who: PlayerId | null = null;
    let most = 0;
    for (const id of order) {
      const n = stats[id]?.[key] ?? 0;
      if (n > most) {
        most = n;
        who = id;
      }
    }
    return who;
  };
  const launcher = best('launches');
  if (launcher) out.push({ playerId: launcher, title: 'Launcher', value: String(stats[launcher]!.launches) });
  const anchor = best('tows');
  if (anchor) out.push({ playerId: anchor, title: 'Anchor', value: String(stats[anchor]!.tows) });
  return out;
}

export interface LeaveOutcome {
  /** The team the player was on, by index before any change; -1 if none. */
  from: number;
  /** A lone team-mate left behind who moves to another team: who, and the index of their new team (after `closed` is removed). */
  moved: { id: PlayerId; to: number } | null;
  /** A lone team-mate left behind with no team to join: they wait. */
  waiting: Waiting | null;
  /** The index of a team that is now empty and was removed. */
  closed: number | null;
}

/**
 * Someone left for good. Takes them off their team. In a race, a team still
 * playing that is left with one player breaks up: that player joins the
 * smallest other team with room (under four, not through) at once, or waits
 * for one when there is none. An empty team closes. Mutates `teams`.
 */
export function leaveTeam(teams: TeamProgress[], id: PlayerId): LeaveOutcome {
  const from = teams.findIndex((t) => t.members.includes(id));
  if (from < 0) return { from, moved: null, waiting: null, closed: null };
  const team = teams[from]!;
  team.members = team.members.filter((m) => m !== id);
  let moved: LeaveOutcome['moved'] = null;
  let waiting: Waiting | null = null;
  if (team.members.length === 1 && !isThrough(team) && teams.some((t, i) => i !== from && t.members.length > 0)) {
    const lone = team.members[0]!;
    team.members = [];
    const to = teamWithRoom(teams, from);
    if (to >= 0) {
      teams[to]!.members.push(lone);
      moved = { id: lone, to };
    } else {
      waiting = { id: lone, level: team.level };
    }
  }
  let closed: number | null = null;
  if (team.members.length === 0) {
    teams.splice(from, 1);
    closed = from;
    if (moved && moved.to > from) moved.to -= 1;
  }
  return { from, moved, waiting, closed };
}

/** The smallest team other than `except` that a player may join (under four, still playing); -1 if none. */
export function teamWithRoom(teams: readonly TeamProgress[], except = -1): number {
  let to = -1;
  teams.forEach((t, i) => {
    if (i === except || t.members.length === 0 || t.members.length >= TEAM_MAX || isThrough(t)) return;
    if (to < 0 || t.members.length < teams[to]!.members.length) to = i;
  });
  return to;
}

/**
 * After a refresh, players who left while the host was away are gone from the
 * saved teams: a team still playing that is down to one breaks up as in
 * `leaveTeam`, and empty teams close. Mutates `teams`; returns who must wait.
 */
export function mergeLoners(teams: TeamProgress[]): Waiting[] {
  const waiting: Waiting[] = [];
  for (let i = 0; i < teams.length; i++) {
    const team = teams[i]!;
    if (team.members.length !== 1 || isThrough(team)) continue;
    if (!teams.some((t, j) => j !== i && t.members.length > 0)) continue;
    const lone = team.members[0]!;
    team.members = [];
    const to = teamWithRoom(teams, i);
    if (to >= 0) teams[to]!.members.push(lone);
    else waiting.push({ id: lone, level: team.level });
  }
  for (let i = teams.length - 1; i >= 0; i--) if (teams[i]!.members.length === 0) teams.splice(i, 1);
  return waiting;
}

/**
 * Waiting players join `team` as it starts a level, while it has room.
 * Mutates both; returns who joined.
 */
export function dealInto(team: TeamProgress, waiting: Waiting[]): PlayerId[] {
  const joined: PlayerId[] = [];
  while (waiting.length > 0 && team.members.length < TEAM_MAX && !isThrough(team)) {
    const w = waiting.shift()!;
    team.members.push(w.id);
    joined.push(w.id);
  }
  return joined;
}

/**
 * Two or more waiting and no team to take them: they make a new team (up to
 * four), at the furthest level any of them had reached, so nobody plays a
 * level twice. Mutates `waiting`; null when fewer than two wait.
 */
export function teamFromWaiting(waiting: Waiting[]): TeamProgress | null {
  if (waiting.length < 2) return null;
  const group = waiting.splice(0, TEAM_MAX);
  const team = newTeam(group.map((w) => w.id));
  team.level = Math.max(...group.map((w) => w.level));
  return team;
}
