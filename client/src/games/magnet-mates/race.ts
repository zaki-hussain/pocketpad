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

export interface Stats {
  /** Mates this player launched with a push (boosts and flings). */
  launches: number;
  /** Mates this player towed in with a pull. */
  tows: number;
  flips: number;
}

/** The checkpoint: everything a refresh cannot rebuild. Levels restart from their beginning. */
export interface Saved {
  teams: TeamProgress[];
  stats: Record<PlayerId, Stats>;
  /** Game ms played before this checkpoint: the clock starts again from 0 after a refresh. */
  elapsed: number;
  /** When the last call ends, in the same game ms, or null before it starts. */
  lastCallEndsAt: number | null;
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
  /** The index of a team that is now empty and was removed. */
  closed: number | null;
}

/**
 * Someone left for good. Takes them off their team. In a race, a team left
 * with one player joins the smallest other team (the lone player takes up that
 * team's progress); an empty team closes. Mutates `teams`.
 */
export function leaveTeam(teams: TeamProgress[], id: PlayerId): LeaveOutcome {
  const from = teams.findIndex((t) => t.members.includes(id));
  if (from < 0) return { from, moved: null, closed: null };
  const team = teams[from]!;
  team.members = team.members.filter((m) => m !== id);
  let moved: LeaveOutcome['moved'] = null;
  if (team.members.length === 1) {
    const to = smallestOther(teams, from);
    if (to >= 0) {
      const lone = team.members[0]!;
      team.members = [];
      teams[to]!.members.push(lone);
      moved = { id: lone, to };
    }
  }
  let closed: number | null = null;
  if (team.members.length === 0) {
    teams.splice(from, 1);
    closed = from;
    if (moved && moved.to > from) moved.to -= 1;
  }
  return { from, moved, closed };
}

/** The index of the team with fewest members other than `except`; -1 if there is none. */
function smallestOther(teams: readonly TeamProgress[], except: number): number {
  let to = -1;
  teams.forEach((t, i) => {
    if (i === except || t.members.length === 0) return;
    if (to < 0 || t.members.length < teams[to]!.members.length) to = i;
  });
  return to;
}

/**
 * After a refresh, players who left while the host was away are gone from the
 * saved teams: a team down to one joins the smallest other, and empty teams
 * close. Mutates `teams`.
 */
export function mergeLoners(teams: TeamProgress[]): void {
  for (let i = 0; i < teams.length; i++) {
    const team = teams[i]!;
    if (team.members.length !== 1) continue;
    const to = smallestOther(teams, i);
    if (to < 0) continue;
    teams[to]!.members.push(team.members[0]!);
    team.members = [];
  }
  for (let i = teams.length - 1; i >= 0; i--) if (teams[i]!.members.length === 0) teams.splice(i, 1);
}
