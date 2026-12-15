// Doodle Telephone's rules, apart from the platform and the doodle kit's bodies:
// how many steps, what each player does at each step, how long a step lasts,
// and how likes turn into points. Plain data in, plain data out, so it can be
// tested on its own (tests/games/doodle-telephone-rules.test.ts).
//
// A game, in short (PLAN 6.7):
//   step 0      everyone writes a prompt: the start of their own chain;
//   step 1      everyone draws the prompt they were handed;
//   step 2      everyone describes the drawing they were handed;
//   ...         drawing and describing alternate, up to MAX_STEPS steps.
// The kit's PassingOrder says who works on which chain at each step: a
// rotation, so nobody is handed their own chain again, nor any chain twice.
//
// What a player does is read from the chain they are handed, not from the step
// number: words to draw, or a drawing to describe. Usually that is the same for
// everyone in a step. It differs when a chain missed a turn: its player left (the
// kit's PassingOrder lets it sit the step out), or handed in nothing (a blank
// page, or no words). A chain that misses a turn simply goes on from its last
// entry, so it never shows an empty page or a made-up line.
//
// Likes: in the album each player can like any entry written or drawn by
// someone else. Every like is a point for the entry's author.

import type { PlayerId } from '../../../../shared/protocol.ts';
import type { Chain, ChainEntry } from '../_doodle-kit/types.ts';

// ---------------------------------------------------------------------------
// Tuning. Milliseconds of game time unless said otherwise.
// ---------------------------------------------------------------------------

/** Longest game: the first prompt and seven turns after it (PLAN 6.7). */
export const MAX_STEPS = 8;
/** Fewest steps the host can choose: prompt, drawing, description, drawing. */
export const MIN_STEPS = 4;
/** Writing the first prompt. */
export const WRITE_MS = 40_000;
/** Describing a drawing. */
export const DESCRIBE_MS = 35_000;
/** Drawing, in seconds: the host's option, with its range. */
export const DRAW_SECONDS = 75;
export const DRAW_SECONDS_MIN = 45;
export const DRAW_SECONDS_MAX = 120;
export const DRAW_SECONDS_STEP = 15;
/** Liking the entries of one chain in the album, once all of it is showing. */
export const LIKE_MS = 12_000;
/** Once everyone has pressed Done on their likes, the album moves on after this. */
export const LIKES_DONE_MS = 900;
/** Between steps: a beat with the pages passing, then the next step's card. */
export const PASS_MS = 700;
export const CARD_MS = 1600;
/** The draw pad's shape (width / height): a little taller than wide, as a phone is held. */
export const PAD_ASPECT = 4 / 5;

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

/** What a player does at a step. */
export type Task = 'write' | 'draw' | 'describe';

/**
 * How many steps a game has: what the host asked for, within MIN_STEPS and
 * MAX_STEPS, and never more than the players (a chain meets each player once).
 */
export function stepCount(players: number, wanted: number = MAX_STEPS): number {
  const asked = Number.isFinite(wanted) ? Math.round(wanted) : MAX_STEPS;
  return Math.max(0, Math.min(players, MAX_STEPS, Math.max(MIN_STEPS, asked)));
}

/** The task of step `step` when no chain has missed a turn: write, then draw and describe in turn. */
export function plannedTask(step: number): Task {
  if (step <= 0) return 'write';
  return step % 2 === 1 ? 'draw' : 'describe';
}

/** What comes next on a chain, from its last entry: a prompt to start it, words to draw, a drawing to describe. */
export function taskFor(chain: Pick<Chain, 'entries'>): Task {
  const last = chain.entries.at(-1);
  if (!last) return 'write';
  return last.kind === 'text' ? 'draw' : 'describe';
}

/** Who works on which chain at a step: the part of the kit's PassingOrder these rules use. */
export interface Rotation {
  assignments(step: number): readonly { player: PlayerId; chain: number }[];
}

/** One player's work at one step. */
export interface Job {
  player: PlayerId;
  /** Index into the chains: chain c was started by the rotation's players[c]. */
  chain: number;
  task: Task;
}

/** Everyone's work at `step`, in the rotation's order. At step 0 everyone writes, whatever their chain holds. */
export function jobsFor(rotation: Rotation, chains: readonly Pick<Chain, 'entries'>[], step: number): Job[] {
  return rotation.assignments(step).map(({ player, chain }) => ({
    player,
    chain,
    task: step === 0 ? 'write' : taskFor(chains[chain] ?? { entries: [] }),
  }));
}

/** The entry a job works from: the last entry of its chain (none when writing a prompt). */
export function handedEntry(chains: readonly Pick<Chain, 'entries'>[], job: Job): ChainEntry | null {
  if (job.task === 'write') return null;
  return chains[job.chain]?.entries.at(-1) ?? null;
}

/** How long each task gets. */
export interface TaskTimes {
  write: number;
  draw: number;
  describe: number;
}

export function taskTimes(drawSeconds: number = DRAW_SECONDS): TaskTimes {
  const seconds = Number.isFinite(drawSeconds) ? Math.min(DRAW_SECONDS_MAX, Math.max(DRAW_SECONDS_MIN, drawSeconds)) : DRAW_SECONDS;
  return { write: WRITE_MS, draw: Math.round(seconds * 1000), describe: DESCRIBE_MS };
}

/**
 * One clock for the whole step: the longest task in it. A step where some draw
 * and some describe (after a missed turn) gives everyone the drawing time.
 */
export function stepMs(jobs: readonly Pick<Job, 'task'>[], times: TaskTimes): number {
  let ms = 0;
  for (const job of jobs) ms = Math.max(ms, times[job.task]);
  return ms;
}

/** The task most players have this step, for the TV's title (drawing wins a tie, then describing). */
export function mainTask(jobs: readonly Pick<Job, 'task'>[]): Task {
  const count: Record<Task, number> = { write: 0, draw: 0, describe: 0 };
  for (const job of jobs) count[job.task] += 1;
  if (count.write > 0 && count.write >= count.draw && count.write >= count.describe) return 'write';
  return count.draw >= count.describe ? 'draw' : 'describe';
}

/** The chains that never got a prompt: their starter left or wrote nothing. The game deals them one. */
export function unstarted(chains: readonly Pick<Chain, 'entries'>[]): number[] {
  const out: number[] = [];
  chains.forEach((chain, i) => {
    if (!chain.entries.some((entry) => entry.kind === 'text')) out.push(i);
  });
  return out;
}

/** Chains worth showing in the album: those with at least one entry by a player (not only a dealt prompt). */
export function albumChains<C extends Pick<Chain, 'entries'>>(chains: readonly C[]): C[] {
  return chains.filter((chain) => chain.entries.some((entry) => entry.author !== null));
}

// ---------------------------------------------------------------------------
// Likes and points
// ---------------------------------------------------------------------------

/** Who liked what: by `likeKey(chain id, entry index)`, the players who like it, in the order they liked it. Plain JSON. */
export type Likes = Record<string, PlayerId[]>;

export function likeKey(chainId: string, entry: number): string {
  return `${chainId}:${entry}`;
}

/** The entries of a chain `viewer` may like: written or drawn by another player. */
export function likeable(chain: Pick<Chain, 'entries'>, viewer: PlayerId): number[] {
  const out: number[] = [];
  chain.entries.forEach((entry, i) => {
    if (entry.author !== null && entry.author !== viewer) out.push(i);
  });
  return out;
}

/** Who likes entry `entry` of `chain`. */
export function likersOf(likes: Likes, chain: Pick<Chain, 'id'>, entry: number): PlayerId[] {
  return likes[likeKey(chain.id, entry)] ?? [];
}

/** The entries of `chain` that `viewer` likes, as the option ids of the like screen. */
export function selectionOf(likes: Likes, chain: Pick<Chain, 'id' | 'entries'>, viewer: PlayerId): string[] {
  const out: string[] = [];
  for (let i = 0; i < chain.entries.length; i++) if (likersOf(likes, chain, i).includes(viewer)) out.push(String(i));
  return out;
}

/**
 * Sets what `viewer` likes on `chain` to `ids` (the like screen's whole
 * selection: entry indexes as strings). Ids for entries they may not like, or
 * that do not exist, are ignored: phones are not trusted. Changes `likes` in
 * place and returns the entries whose likers changed.
 */
export function setLikes(likes: Likes, chain: Pick<Chain, 'id' | 'entries'>, viewer: PlayerId, ids: readonly unknown[]): number[] {
  const allowed = new Set(likeable(chain, viewer));
  const wanted = new Set<number>();
  for (const id of ids) {
    if (typeof id !== 'string' || !/^\d{1,3}$/.test(id)) continue;
    const n = Number(id);
    if (allowed.has(n)) wanted.add(n);
  }
  const changed: number[] = [];
  for (const i of allowed) {
    const key = likeKey(chain.id, i);
    const list = likes[key] ?? [];
    const has = list.includes(viewer);
    if (wanted.has(i) === has) continue;
    if (has) {
      const rest = list.filter((id) => id !== viewer);
      if (rest.length > 0) likes[key] = rest;
      else delete likes[key];
    } else {
      likes[key] = [...list, viewer];
    }
    changed.push(i);
  }
  return changed.sort((a, b) => a - b);
}

/**
 * Points per author: one for every like on each of their entries. A like that
 * should never have been given (on your own entry, on the game's, on an entry
 * that is not there) counts for nothing. Authors with no likes are absent.
 */
export function pointsFromLikes(chains: readonly Pick<Chain, 'id' | 'entries'>[], likes: Likes): Map<PlayerId, number> {
  const points = new Map<PlayerId, number>();
  for (const chain of chains) {
    chain.entries.forEach((entry, i) => {
      if (entry.author === null) return;
      const n = new Set(likersOf(likes, chain, i).filter((id) => id !== entry.author)).size;
      if (n > 0) points.set(entry.author, (points.get(entry.author) ?? 0) + n);
    });
  }
  return points;
}

export interface TopEntry {
  chain: number;
  entry: number;
  author: PlayerId;
  likes: number;
}

/**
 * The most-liked drawing (or line of words), when one stands alone at the top
 * with at least one like: for an award. Null when nothing was liked or the top
 * is shared, since an award for one of several equal entries would be a coin toss.
 */
export function topEntry(chains: readonly Pick<Chain, 'id' | 'entries'>[], likes: Likes, kind: ChainEntry['kind']): TopEntry | null {
  let best: TopEntry | null = null;
  let shared = false;
  chains.forEach((chain, c) => {
    chain.entries.forEach((entry, i) => {
      if (entry.kind !== kind || entry.author === null) return;
      const n = new Set(likersOf(likes, chain, i).filter((id) => id !== entry.author)).size;
      if (n === 0) return;
      if (!best || n > best.likes) {
        best = { chain: c, entry: i, author: entry.author, likes: n };
        shared = false;
      } else if (n === best.likes) {
        shared = true;
      }
    });
  });
  return shared ? null : best;
}
