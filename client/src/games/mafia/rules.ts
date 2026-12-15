// Mafia's rules (PLAN 6.6), kept apart from the platform so they can be tested
// directly: who gets which role, who the Mafia take at night, how the day's
// vote is counted, and when a side has won. No ctx, no timing, no screens.

import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Random } from '../../sdk/helpers.ts';
import { NARRATION } from './script.ts';
import type { Lines, NarrationStep, ScriptLine } from './script.ts';

export type Role = 'mafia' | 'doctor' | 'detective' | 'villager';
export type Side = 'mafia' | 'town';

export const ROLES: readonly Role[] = ['mafia', 'doctor', 'detective', 'villager'];

export function sideOf(role: Role): Side {
  return role === 'mafia' ? 'mafia' : 'town';
}

/** The host's pre-set Mafia count (PLAN 6.6): 1 for 5–6 players, 2 for 7–9, 3 for 10–12. */
export function defaultMafia(players: number): number {
  return players <= 6 ? 1 : players <= 9 ? 2 : 3;
}

/**
 * The most Mafia a room can have: few enough that one night's kill still leaves
 * them fewer than the town, so no game is over at the first dawn.
 */
export function maxMafia(players: number): number {
  return Math.max(1, Math.floor((players - 2) / 2));
}

export interface Setup {
  mafia: number;
  doctor: boolean;
  detective: boolean;
}

/** Deals a role to every player, in secret. The Mafia count is clamped to what the room allows. */
export function deal(players: readonly PlayerId[], setup: Setup, random: Random): Record<PlayerId, Role> {
  const order = random.shuffle(players);
  const mafia = Math.max(1, Math.min(setup.mafia, maxMafia(players.length)));
  const dealt = new Map<PlayerId, Role>();
  order.forEach((id, i) => {
    let role: Role = 'villager';
    if (i < mafia) role = 'mafia';
    else if (setup.doctor && i === mafia) role = 'doctor';
    else if (setup.detective && i === mafia + (setup.doctor ? 1 : 0)) role = 'detective';
    dealt.set(id, role);
  });
  // Keyed in the players' own order, so not even the order of the keys says who is who.
  const roles: Record<PlayerId, Role> = {};
  for (const id of players) roles[id] = dealt.get(id)!;
  return roles;
}

/** The players with a role, in the order given. */
export function withRole(roles: Record<PlayerId, Role>, role: Role, among: Iterable<PlayerId>): PlayerId[] {
  return [...among].filter((id) => roles[id] === role);
}

/**
 * Who the Mafia take tonight. Each living Mafia player's pick of a living
 * townsperson counts once (never a teammate); the most picked goes, a tie is
 * settled at random. With no pick at all (asleep,
 * distracted, gone) they take someone from the town at random, so a night
 * always does something and the game cannot stall. Null only when nobody is left to take.
 */
export function mafiaTarget(
  picks: Readonly<Record<PlayerId, PlayerId | null | undefined>>,
  roles: Readonly<Record<PlayerId, Role>>,
  living: ReadonlySet<PlayerId>,
  random: Random,
): PlayerId | null {
  const counts = new Map<PlayerId, number>();
  for (const [picker, target] of Object.entries(picks)) {
    if (!target || roles[picker] !== 'mafia' || roles[target] === 'mafia' || !living.has(picker) || !living.has(target)) continue;
    counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  if (counts.size > 0) {
    const top = Math.max(...counts.values());
    const tied = [...counts.keys()].filter((id) => counts.get(id) === top).sort();
    return tied.length === 1 ? tied[0]! : random.pick(tied);
  }
  const town = [...living].filter((id) => roles[id] !== 'mafia').sort();
  return town.length > 0 ? random.pick(town) : null;
}

/** Who is lost in the night: the Mafia's target, unless the Doctor protected them. */
export function nightVictim(target: PlayerId | null, saved: PlayerId | null, living: ReadonlySet<PlayerId>): PlayerId | null {
  if (!target || !living.has(target) || target === saved) return null;
  return target;
}

/** The vote option that keeps everyone in. */
export const NOBODY = 'nobody';

export interface Tally {
  /** Votes per option (a player id or NOBODY), counting living voters only. */
  counts: Map<string, number>;
  /** Who is voted out, or null: a tie at the top, "nobody" on top, or no votes. */
  out: PlayerId | null;
}

/**
 * The day's vote. Only living players' votes count, for a living player or for
 * nobody. The option with the most votes wins; a tie at the top, or nobody on
 * top, sends nobody out.
 */
export function tally(votes: Readonly<Record<PlayerId, string | null | undefined>>, living: ReadonlySet<PlayerId>): Tally {
  const counts = new Map<string, number>();
  for (const [voter, choice] of Object.entries(votes)) {
    if (!choice || !living.has(voter)) continue;
    if (choice !== NOBODY && !living.has(choice)) continue;
    counts.set(choice, (counts.get(choice) ?? 0) + 1);
  }
  if (counts.size === 0) return { counts, out: null };
  const top = Math.max(...counts.values());
  const leaders = [...counts.keys()].filter((id) => counts.get(id) === top);
  const out = leaders.length === 1 && leaders[0] !== NOBODY ? leaders[0]! : null;
  return { counts, out };
}

/** The side that has won, or null while the game goes on. Town wins when no Mafia are left; Mafia when they equal the town. */
export function winner(roles: Readonly<Record<PlayerId, Role>>, living: Iterable<PlayerId>): Side | null {
  let mafia = 0;
  let town = 0;
  for (const id of living) {
    if (roles[id] === undefined) continue;
    if (roles[id] === 'mafia') mafia += 1;
    else town += 1;
  }
  if (mafia === 0) return 'town';
  if (mafia >= town) return 'mafia';
  return null;
}

/** How long the day's discussion lasts with this many players alive. */
export function discussMs(living: number, pacing: { discussBaseMs: number; discussPerPlayerMs: number; discussMaxMs: number }): number {
  return Math.min(pacing.discussMaxMs, pacing.discussBaseMs + pacing.discussPerPlayerMs * living);
}

/** One line of the script, a variant picked at random, with `{name}` and `{n}` filled in. */
export function scriptLine(step: NarrationStep, random: Random, fill: { name?: string; n?: number } = {}): ScriptLine {
  const lines: Lines = NARRATION[step];
  const variant: ScriptLine = random.pick(lines);
  const put = (text: string): string =>
    text.replaceAll('{name}', fill.name ?? '').replaceAll('{n}', fill.n === undefined ? '' : String(fill.n));
  return { say: put(variant.say), show: put(variant.show) };
}
