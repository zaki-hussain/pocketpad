// Copycat's rules (PLAN 6.7), kept apart from the platform and from the doodle
// kit's code so they can be tested on their own: how many steps a game has and
// how long each lasts, what a player is handed at a step, how fast the album
// runs, and how the votes become points, placements and awards.
//
// A game is a few steps. At step 0 everyone draws the prompt they were dealt; at
// every later step everyone copies the drawing they are handed, with less time
// than the step before. Each chain then holds its prompt and a drawing per step,
// from the original to the wreck. Who works on which chain is the doodle kit's
// PassingOrder; what they are handed is the chain's last drawing (`handFor`).
//
// Only types come from the kit, so nothing here waits on its code.

import type { Drawing } from '../../../../shared/controller.ts';
import type { PlayerId } from '../../../../shared/protocol.ts';
import type { PassingState } from '../_doodle-kit/passing.ts';
import type { Chain, DrawingEntry } from '../_doodle-kit/types.ts';

// ---------------------------------------------------------------------------
// Steps and their times
// ---------------------------------------------------------------------------

/** Seconds for each step: the first drawing, then each copy. Past the end the last one repeats. */
export const STEP_SECONDS: readonly number[] = [60, 40, 25, 15, 8];
/** Longest chain: the original and five copies. Fewer players, shorter chains. */
export const MAX_STEPS = 6;
/** No step is shorter than this, whatever the pace. */
export const MIN_STEP_SECONDS = 5;

/** The host's Pace option: every step's time is multiplied by this. */
export const PACES = { relaxed: 1.5, normal: 1, quick: 0.75 } as const;
export type PaceId = keyof typeof PACES;
export const DEFAULT_PACE: PaceId = 'normal';

/** The multiplier for a Pace option value; anything unknown is the normal pace. */
export function paceFactor(value: unknown): number {
  return typeof value === 'string' && Object.hasOwn(PACES, value) ? PACES[value as PaceId] : PACES[DEFAULT_PACE];
}

/** Steps in a game for this many players: one per player, at most MAX_STEPS. */
export function stepCount(players: number): number {
  return Math.max(0, Math.min(Math.floor(players), MAX_STEPS));
}

/** Seconds for step `step` (0 is the first drawing) at this pace, whole seconds. */
export function stepSeconds(step: number, pace = 1): number {
  const i = Math.min(Math.max(0, Math.floor(step)), STEP_SECONDS.length - 1);
  return Math.max(MIN_STEP_SECONDS, Math.round(STEP_SECONDS[i]! * pace));
}

export function stepMs(step: number, pace = 1): number {
  return stepSeconds(step, pace) * 1000;
}

/** The seconds of every step in a game for this many players: the row of pips on the TV. */
export function stepPlan(players: number, pace = 1): number[] {
  return Array.from({ length: stepCount(players) }, (_, step) => stepSeconds(step, pace));
}

/**
 * The chain the player in this seat works on at `step` (PassingOrder's rule:
 * chain c goes to seat c + offset), whether or not they have left since: so a
 * drawing kept from a player who left mid-step still finds its chain, after a
 * host refresh too. Null for someone not seated, or past the last step.
 */
export function chainAt(order: PassingState, player: PlayerId, step: number): number | null {
  const n = order.players.length;
  const seat = order.players.indexOf(player);
  const offset = order.offsets[step];
  if (seat < 0 || offset === undefined) return null;
  return (seat - offset + n) % n;
}

// ---------------------------------------------------------------------------
// Chains
// ---------------------------------------------------------------------------

/** The chain's prompt: its first words. Copycat deals one to every chain. */
export function promptOf(chain: Chain): string {
  for (const entry of chain.entries) if (entry.kind === 'text') return entry.text;
  return '';
}

/** The chain's newest drawing, or null before anyone has drawn on it. */
export function lastDrawing(chain: Chain): DrawingEntry | null {
  for (let i = chain.entries.length - 1; i >= 0; i--) {
    const entry = chain.entries[i]!;
    if (entry.kind === 'drawing') return entry;
  }
  return null;
}

export function drawingsOf(chain: Chain): DrawingEntry[] {
  return chain.entries.filter((entry): entry is DrawingEntry => entry.kind === 'drawing');
}

/**
 * What the player working on `chain` is handed: its newest drawing to copy, or
 * its prompt to draw when nobody has drawn on it yet (its owner left before
 * finishing the first drawing, so the next player starts it). Only ever one of
 * the two, never both. Null for a chain with neither.
 */
export type Hand = { kind: 'draw'; prompt: string } | { kind: 'copy'; drawing: Drawing };

export function handFor(chain: Chain): Hand | null {
  const last = lastDrawing(chain);
  if (last) return { kind: 'copy', drawing: last.drawing };
  const prompt = promptOf(chain);
  return prompt ? { kind: 'draw', prompt } : null;
}

/** The chains worth showing in the album and voting on: those with at least one drawing, in order. */
export function albumChains(chains: readonly Chain[]): Chain[] {
  return chains.filter((chain) => lastDrawing(chain) !== null);
}

/** A new chain for each owner, holding only the prompt they were dealt. */
export function startChains(owners: readonly PlayerId[], prompts: readonly string[]): Chain[] {
  return owners.map((owner, i) => ({ id: owner, owner, entries: [{ kind: 'text', author: null, text: prompts[i] ?? '' }] }));
}

// ---------------------------------------------------------------------------
// The album
// ---------------------------------------------------------------------------

/**
 * The album's pages: each chain's drawings only, first to last. The prompt is
 * not a page: it is written over the pages for the whole chain (a page of
 * words shrinks to a thumbnail too small to read from the sofa).
 */
export function albumPages(chains: readonly Chain[]): Chain[] {
  return chains.map((chain) => ({ ...chain, entries: chain.entries.filter((entry) => entry.kind === 'drawing') }));
}

/** How long the album gives each page, and the whole chain at the end, ms. */
export interface AlbumPace {
  flipMs: number;
  holdMs: number;
}

/** Album pace with few chains, and with twelve: in between it slides from one to the other. */
export const ALBUM_SLOW: AlbumPace = { flipMs: 1100, holdMs: 3400 };
export const ALBUM_FAST: AlbumPace = { flipMs: 850, holdMs: 2200 };

/** Quicker pages when there are many chains, so a full room's album does not drag. */
export function albumPace(chainCount: number): AlbumPace {
  const k = Math.min(1, Math.max(0, (chainCount - 4) / 8));
  const mix = (a: number, b: number): number => Math.round(a + (b - a) * k);
  return {
    flipMs: mix(ALBUM_SLOW.flipMs, ALBUM_FAST.flipMs),
    holdMs: mix(ALBUM_SLOW.holdMs, ALBUM_FAST.holdMs),
  };
}

/** How long the whole album runs at this pace, ms: a flip for every drawing, a hold for every chain. */
export function albumMs(chains: readonly Chain[], pace: AlbumPace): number {
  let total = 0;
  for (const chain of chains) total += drawingsOf(chain).length * pace.flipMs + pace.holdMs;
  return total;
}

/**
 * Where the album was, as saved: the chain, and how far into it. `page` is the
 * number of pages showing (0 before the first), or the page count plus one
 * once the whole chain is laid out for its hold.
 */
export interface AlbumSpot {
  chain: number;
  page: number;
}

/**
 * How long each page of the chain resumed at `spot` gets, so the album picks up
 * on the page it was showing: the pages before it go by at once (0), the rest
 * at the pace. Once the chain was laid out for its hold, every page goes at
 * once and the hold runs again. Pages of other chains: null, the pace.
 */
export function resumedPageMs(spot: AlbumSpot | null, chain: number, page: number): 0 | null {
  if (!spot || chain !== spot.chain) return null;
  return page < spot.page - 1 ? 0 : null;
}

// ---------------------------------------------------------------------------
// Votes and scores
// ---------------------------------------------------------------------------

/** How long everyone has to vote. */
export const VOTE_MS = 20_000;
/** How long the votes stay on the TV before the shared results. */
export const RESULTS_MS = 6_000;

/**
 * Who voted for each chain, by chain id, voters in ballot order. A ballot is
 * the option ids a voter confirmed; one vote each, the first id that names a
 * chain in `chains` the voter does not own. So nobody votes for their own
 * chain, even from a phone that sends a forged pick. Chains with no votes are
 * listed with none.
 */
export function countVotes(ballots: Iterable<readonly [PlayerId, readonly string[]]>, chains: readonly Chain[]): Map<string, PlayerId[]> {
  const votes = new Map<string, PlayerId[]>(chains.map((chain) => [chain.id, []]));
  const owners = new Map(chains.map((chain) => [chain.id, chain.owner]));
  const voted = new Set<PlayerId>();
  for (const [voter, ids] of ballots) {
    if (voted.has(voter)) continue;
    const id = ids.find((candidate) => votes.has(candidate) && owners.get(candidate) !== voter);
    if (id === undefined) continue;
    votes.get(id)!.push(voter);
    voted.add(voter);
  }
  return votes;
}

/** Points per player: one for every vote their chain received. Everyone in `players` is listed. */
export function pointsFor(players: readonly PlayerId[], votes: ReadonlyMap<string, readonly PlayerId[]>, chains: readonly Chain[]): Map<PlayerId, number> {
  const points = new Map<PlayerId, number>(players.map((id) => [id, 0]));
  for (const chain of chains) {
    if (chain.owner === null || !points.has(chain.owner)) continue;
    points.set(chain.owner, points.get(chain.owner)! + (votes.get(chain.id)?.length ?? 0));
  }
  return points;
}

/** Placements for `ctx.end`: everyone once, most points first, equal points sharing a place, seat order within one. */
export function placementsFor(players: readonly PlayerId[], points: ReadonlyMap<PlayerId, number>): PlayerId[][] {
  const score = (id: PlayerId): number => points.get(id) ?? 0;
  const ranked = players.map((id, seat) => ({ id, seat })).sort((a, b) => score(b.id) - score(a.id) || a.seat - b.seat);
  const groups: PlayerId[][] = [];
  let last = Number.NaN;
  for (const { id } of ranked) {
    if (score(id) === last) groups[groups.length - 1]!.push(id);
    else groups.push([id]);
    last = score(id);
  }
  return groups;
}

/** Everyone sharing the highest value, in seat order; empty when the highest is 0 (an award must be earned). */
export function leadersOf(players: readonly PlayerId[], values: ReadonlyMap<PlayerId, number>): PlayerId[] {
  let best = 0;
  for (const id of players) best = Math.max(best, values.get(id) ?? 0);
  return best > 0 ? players.filter((id) => (values.get(id) ?? 0) === best) : [];
}

/** Pen strokes each player put down over the whole game (a dot counts), for the "Most strokes" award. */
export function strokesBy(chains: readonly Chain[]): Map<PlayerId, number> {
  const strokes = new Map<PlayerId, number>();
  for (const chain of chains) {
    for (const entry of chain.entries) {
      if (entry.kind !== 'drawing' || entry.author === null) continue;
      const n = entry.drawing.strokes.filter((stroke) => stroke.p.length >= 2).length;
      strokes.set(entry.author, (strokes.get(entry.author) ?? 0) + n);
    }
  }
  return strokes;
}
