// Doodle Telephone's own rules (client/src/games/doodle-telephone/rules.ts),
// tested without the platform or the doodle kit's bodies: steps, who does what,
// timings, likes and points. The game itself is in doodle-telephone.test.ts.

import { describe, expect, it } from 'vitest';

import type { Chain, ChainEntry } from '../../client/src/games/_doodle-kit/types.ts';
import {
  DESCRIBE_MS,
  DRAW_SECONDS,
  DRAW_SECONDS_MAX,
  DRAW_SECONDS_MIN,
  MAX_STEPS,
  MIN_STEPS,
  WRITE_MS,
  albumChains,
  handedEntry,
  jobsFor,
  likeKey,
  likeable,
  likersOf,
  mainTask,
  plannedTask,
  pointsFromLikes,
  selectionOf,
  setLikes,
  stepCount,
  stepMs,
  taskFor,
  taskTimes,
  topEntry,
  unstarted,
} from '../../client/src/games/doodle-telephone/rules.ts';
import type { Job, Likes, Rotation, Task } from '../../client/src/games/doodle-telephone/rules.ts';
import type { Drawing } from '../../shared/controller.ts';

const page = (ink = '#2b2140'): Drawing => ({ v: 1, aspect: 1, bg: '#ffffff', strokes: [{ c: ink, w: 8, p: [100, 100, 400, 400] }] });
const words = (author: string | null, text: string): ChainEntry => ({ kind: 'text', author, text });
const sketch = (author: string | null): ChainEntry => ({ kind: 'drawing', author, drawing: page() });
const chain = (id: string, entries: ChainEntry[]): Chain => ({ id, owner: id, entries });

/**
 * A stand-in for the kit's PassingOrder with the same promise: at step s, chain
 * c goes to player (c + offset[s]) mod n, the offsets all different, and a
 * player who left is given nothing (their chain that step sits it out).
 */
function rotation(players: string[], offsets: number[], left: Set<string> = new Set()): Rotation {
  return {
    assignments(step) {
      const out: { player: string; chain: number }[] = [];
      players.forEach((_, c) => {
        const player = players[(c + offsets[step]!) % players.length]!;
        if (!left.has(player)) out.push({ player, chain: c });
      });
      return out.sort((a, b) => players.indexOf(a.player) - players.indexOf(b.player));
    },
  };
}

/** Plays the steps the way the host does: each job adds one entry to its chain, unless `skip` says it handed in nothing. */
function play(
  players: string[],
  rot: Rotation,
  steps: number,
  skip: (job: Job, step: number) => boolean = () => false,
): { chains: Chain[]; jobs: Job[][]; handed: Map<string, ChainEntry[]> } {
  const chains = players.map((p) => chain(p, []));
  const jobs: Job[][] = [];
  const handed = new Map<string, ChainEntry[]>(players.map((p) => [p, []]));
  for (let s = 0; s < steps; s++) {
    const now = jobsFor(rot, chains, s);
    jobs.push(now);
    const adds: [number, ChainEntry][] = [];
    for (const job of now) {
      const entry = handedEntry(chains, job);
      if (entry) handed.get(job.player)!.push(entry);
      if (skip(job, s)) continue;
      adds.push([job.chain, job.task === 'draw' ? sketch(job.player) : words(job.player, `${job.player}@${s}`)]);
    }
    for (const [c, entry] of adds) chains[c]!.entries.push(entry);
  }
  return { chains, jobs, handed };
}

describe('Doodle Telephone rules: steps', () => {
  it('has one step per player, at most eight, and never fewer than the host can pick', () => {
    expect(stepCount(4)).toBe(4);
    expect(stepCount(6)).toBe(6);
    expect(stepCount(8)).toBe(8);
    expect(stepCount(12)).toBe(MAX_STEPS);
    expect(stepCount(12, 5)).toBe(5);
    expect(stepCount(12, 2)).toBe(MIN_STEPS);
    expect(stepCount(12, 99)).toBe(MAX_STEPS);
    expect(stepCount(5, 8)).toBe(5);
    expect(stepCount(12, Number.NaN)).toBe(MAX_STEPS);
  });

  it('starts with a prompt, then draws and describes in turn', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map(plannedTask)).toEqual(['write', 'draw', 'describe', 'draw', 'describe', 'draw', 'describe', 'draw']);
  });

  it('reads what comes next from the chain, not the step', () => {
    expect(taskFor(chain('a', []))).toBe('write');
    expect(taskFor(chain('a', [words('a', 'a cat')]))).toBe('draw');
    expect(taskFor(chain('a', [words('a', 'a cat'), sketch('b')]))).toBe('describe');
    expect(taskFor(chain('a', [words(null, 'a cat')]))).toBe('draw');
  });

  it('hands each player the last entry of the chain they work on, and nothing when they write', () => {
    const chains = [chain('a', [words('a', 'a cat'), sketch('b')]), chain('b', [words('b', 'a dog')])];
    expect(handedEntry(chains, { player: 'c', chain: 0, task: 'describe' })).toBe(chains[0]!.entries[1]);
    expect(handedEntry(chains, { player: 'c', chain: 1, task: 'draw' })).toBe(chains[1]!.entries[0]);
    expect(handedEntry(chains, { player: 'a', chain: 0, task: 'write' })).toBeNull();
  });

  for (const n of [4, 5, 8, 12]) {
    it(`plays a whole game of ${n}: alternating entries, everyone busy every step, nobody handed their own chain`, () => {
      const players = Array.from({ length: n }, (_, i) => `p${i + 1}`);
      const steps = stepCount(n);
      const offsets = [0, ...Array.from({ length: n - 1 }, (_, i) => n - 1 - i)];
      const { chains, jobs, handed } = play(players, rotation(players, offsets), steps);
      jobs.forEach((step, s) => {
        expect(step).toHaveLength(n);
        expect(new Set(step.map((j) => j.player)).size).toBe(n);
        for (const job of step) expect(job.task).toBe(plannedTask(s));
      });
      for (const c of chains) {
        expect(c.entries).toHaveLength(steps);
        c.entries.forEach((e, i) => expect(e.kind).toBe(i % 2 === 0 ? 'text' : 'drawing'));
        // Every entry on a chain is by someone different.
        expect(new Set(c.entries.map((e) => e.author)).size).toBe(steps);
        expect(c.entries[0]!.author).toBe(c.owner);
      }
      // Each player is handed one entry per step after the first, and never one from their own chain.
      for (const p of players) {
        const own = chains.find((c) => c.owner === p)!;
        expect(handed.get(p)).toHaveLength(steps - 1);
        for (const entry of handed.get(p)!) expect(own.entries).not.toContain(entry);
      }
    });
  }

  it('lets a chain that missed a turn go on from its last entry: the next player draws the same words', () => {
    const players = ['p1', 'p2', 'p3', 'p4'];
    // p2 draws nothing at step 1.
    const { chains, jobs } = play(players, rotation(players, [0, 1, 2, 3]), 4, (job, s) => s === 1 && job.player === 'p2');
    const missed = jobs[1]!.find((j) => j.player === 'p2')!.chain;
    // At step 2 most describe, but whoever has that chain draws its prompt instead.
    const step2 = jobs[2]!;
    expect(step2.find((j) => j.chain === missed)!.task).toBe('draw');
    expect(step2.filter((j) => j.chain !== missed).every((j) => j.task === 'describe')).toBe(true);
    expect(mainTask(step2)).toBe('describe');
    expect(chains[missed]!.entries.map((e) => e.kind)).toEqual(['text', 'drawing', 'text']);
    expect(chains[missed]!.entries[1]!.author).not.toBe('p2');
  });

  it('gives a chain whose player left nothing that step, and the next player picks it up from its last entry', () => {
    const players = ['p1', 'p2', 'p3', 'p4', 'p5'];
    const left = new Set<string>();
    const rot = rotation(players, [0, 1, 2, 3, 4], left);
    const chains = players.map((p) => chain(p, []));
    const step = (s: number): Job[] => {
      const jobs = jobsFor(rot, chains, s);
      for (const job of jobs) chains[job.chain]!.entries.push(job.task === 'draw' ? sketch(job.player) : words(job.player, `${job.player}@${s}`));
      return jobs;
    };
    step(0);
    step(1);
    left.add('p3');
    const third = step(2);
    expect(third).toHaveLength(4);
    expect(third.map((j) => j.player)).not.toContain('p3');
    const idle = [0, 1, 2, 3, 4].find((c) => !third.some((j) => j.chain === c))!;
    expect(chains[idle]!.entries).toHaveLength(2);
    const fourth = step(3);
    // The idle chain ends in a drawing, so its next player describes it while the others draw.
    expect(fourth.find((j) => j.chain === idle)?.task).toBe('describe');
    expect(fourth.filter((j) => j.chain !== idle).every((j) => j.task === 'draw')).toBe(true);
  });

  it('writes at step 0 whatever the chains hold, and deals a prompt only to chains with none', () => {
    const chains = [chain('a', [words('a', 'hi')]), chain('b', []), chain('c', [words(null, 'dealt')])];
    expect(jobsFor(rotation(['a', 'b', 'c'], [0]), chains, 0).every((j) => j.task === 'write')).toBe(true);
    expect(unstarted(chains)).toEqual([1]);
  });

  it('times a step by its longest task, and names it by what most players do', () => {
    const times = taskTimes();
    expect(times).toEqual({ write: WRITE_MS, draw: DRAW_SECONDS * 1000, describe: DESCRIBE_MS });
    const jobs = (...tasks: Task[]): Pick<Job, 'task'>[] => tasks.map((task) => ({ task }));
    expect(stepMs(jobs('write', 'write'), times)).toBe(WRITE_MS);
    expect(stepMs(jobs('describe', 'describe'), times)).toBe(DESCRIBE_MS);
    expect(stepMs(jobs('describe', 'draw', 'describe'), times)).toBe(DRAW_SECONDS * 1000);
    expect(mainTask(jobs('describe', 'draw', 'describe'))).toBe('describe');
    expect(mainTask(jobs('describe', 'draw'))).toBe('draw');
    expect(mainTask(jobs('write', 'write'))).toBe('write');
    expect(taskTimes(10).draw).toBe(DRAW_SECONDS_MIN * 1000);
    expect(taskTimes(999).draw).toBe(DRAW_SECONDS_MAX * 1000);
    expect(taskTimes(Number.NaN).draw).toBe(DRAW_SECONDS * 1000);
    expect(WRITE_MS).toBeLessThan(DRAW_SECONDS_MIN * 1000);
  });

  it('leaves out of the album only the chains no player worked on', () => {
    const chains = [chain('a', [words(null, 'dealt')]), chain('b', [words(null, 'dealt'), sketch('c')]), chain('c', [words('c', 'mine')])];
    expect(albumChains(chains).map((c) => c.id)).toEqual(['b', 'c']);
  });
});

describe('Doodle Telephone rules: likes and points', () => {
  const chains = (): Chain[] => [
    chain('p1', [words('p1', 'a cat'), sketch('p2'), words('p3', 'a fox'), sketch('p4')]),
    chain('p2', [words(null, 'dealt'), sketch('p3'), words('p4', 'a hat'), sketch('p1')]),
  ];

  it('lets a player like only entries other players made', () => {
    const [a, b] = chains();
    expect(likeable(a!, 'p1')).toEqual([1, 2, 3]);
    expect(likeable(a!, 'p9')).toEqual([0, 1, 2, 3]);
    expect(likeable(b!, 'p3')).toEqual([2, 3]);
  });

  it('takes the whole selection each time, and reports which entries changed', () => {
    const [a] = chains();
    const likes: Likes = {};
    expect(setLikes(likes, a!, 'p1', ['1', '3'])).toEqual([1, 3]);
    expect(selectionOf(likes, a!, 'p1')).toEqual(['1', '3']);
    expect(setLikes(likes, a!, 'p1', ['3', '1'])).toEqual([]);
    expect(setLikes(likes, a!, 'p1', ['2'])).toEqual([1, 2, 3]);
    expect(selectionOf(likes, a!, 'p1')).toEqual(['2']);
    expect(setLikes(likes, a!, 'p2', ['2'])).toEqual([2]);
    expect(likersOf(likes, a!, 2)).toEqual(['p1', 'p2']);
    expect(setLikes(likes, a!, 'p1', [])).toEqual([2]);
    expect(likersOf(likes, a!, 2)).toEqual(['p2']);
    // Nobody left liking an entry: the key goes, so the checkpoint stays small.
    setLikes(likes, a!, 'p2', []);
    expect(likes).toEqual({});
  });

  it('ignores likes a phone should never send: own entries, the game\'s, made-up or odd ids', () => {
    const [a, b] = chains();
    const likes: Likes = {};
    expect(setLikes(likes, a!, 'p2', ['1'])).toEqual([]);
    expect(setLikes(likes, b!, 'p1', ['0'])).toEqual([]);
    expect(setLikes(likes, a!, 'p1', ['9', '-1', '1e0', ' 1', '01x', 1, null, {}, '4'])).toEqual([]);
    expect(setLikes(likes, a!, 'p1', ['1', '1', '1'])).toEqual([1]);
    expect(likersOf(likes, a!, 1)).toEqual(['p1']);
  });

  it('gives an entry\'s author a point for each like, and nothing for likes that should not exist', () => {
    const cs = chains();
    const likes: Likes = {};
    setLikes(likes, cs[0]!, 'p1', ['1', '2']);
    setLikes(likes, cs[0]!, 'p3', ['1']);
    setLikes(likes, cs[1]!, 'p2', ['2', '3']);
    // Smuggled in: a self-like, a like for the game's prompt, a doubled liker, an entry that is not there.
    likes[likeKey('p1', 0)] = ['p1'];
    likes[likeKey('p2', 0)] = ['p3'];
    likes[likeKey('p1', 3)] = ['p2', 'p2'];
    likes[likeKey('p1', 9)] = ['p2'];
    const points = pointsFromLikes(cs, likes);
    expect(Object.fromEntries(points)).toEqual({ p2: 2, p3: 1, p4: 2, p1: 1 });
  });

  it('scores ties as ties: equal likes, equal points', () => {
    const cs = chains();
    const likes: Likes = {};
    setLikes(likes, cs[0]!, 'p1', ['1', '2']);
    setLikes(likes, cs[1]!, 'p2', ['2']);
    const points = pointsFromLikes(cs, likes);
    expect(points.get('p2')).toBe(1);
    expect(points.get('p3')).toBe(1);
    expect(points.get('p4')).toBe(1);
    expect(points.has('p1')).toBe(false);
  });

  it('finds the one most-liked drawing or line, and none when the top is shared', () => {
    const cs = chains();
    const likes: Likes = {};
    expect(topEntry(cs, likes, 'drawing')).toBeNull();
    setLikes(likes, cs[0]!, 'p1', ['1', '2']);
    setLikes(likes, cs[0]!, 'p3', ['1']);
    expect(topEntry(cs, likes, 'drawing')).toEqual({ chain: 0, entry: 1, author: 'p2', likes: 2 });
    expect(topEntry(cs, likes, 'text')).toEqual({ chain: 0, entry: 2, author: 'p3', likes: 1 });
    setLikes(likes, cs[1]!, 'p2', ['2']);
    expect(topEntry(cs, likes, 'text')).toBeNull();
  });
});
