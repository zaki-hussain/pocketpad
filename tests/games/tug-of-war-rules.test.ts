// Tug of War's rules on their own (client/src/games/tug-of-war/rules.ts): rhythm
// judging, fatigue, the teams and the rope, stepped with a fake clock.

import { describe, expect, it } from 'vitest';

import {
  CHAIN_BREAK,
  GOOD_QUALITY,
  MAX_ROUNDS,
  Puller,
  RHYTHM_AWARD_MIN,
  ROPE_SPEED,
  Rope,
  TIRED_BELOW,
  WINS_NEEDED,
  awards,
  balanceTeams,
  judge,
  matchOver,
  matchWinner,
  placements,
  rebalance,
  teamBoost,
  teamSizes,
  tempoFor,
} from '../../client/src/games/tug-of-war/rules.ts';
import type { Team } from '../../client/src/games/tug-of-war/rules.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';

const P = 600;
const STEP = 1000 / 60;

/**
 * Taps a puller for `ms` with gaps from `gap(i)` (ms), stepping it at 60 Hz,
 * and returns its average pull after the first few seconds. `lag` delays every
 * tap by the same amount; `jitter(i)` adds a different delay to each.
 */
function pullFor(gap: (i: number) => number, o: { ms?: number; lag?: number; jitter?: (i: number) => number; puller?: Puller } = {}) {
  const p = o.puller ?? new Puller('a', 1);
  const ms = o.ms ?? 20_000;
  const arrivals: number[] = [];
  let sent = 0;
  for (let at = 0, i = 0; at < ms + 2000; at += gap(i), i++) arrivals.push(at + (o.lag ?? 0) + (o.jitter?.(i) ?? 0));
  arrivals.sort((a, b) => a - b);
  let sum = 0;
  let n = 0;
  const forces: number[] = [];
  // Averaged over whole beats after the first four seconds, so the rise and fall after each tap evens out.
  const from = 4000;
  const to = from + Math.floor((ms - from) / P) * P;
  for (let t = 0; t < ms; t += STEP) {
    while (sent < arrivals.length && arrivals[sent]! <= t) {
      p.tap(t, P);
      sent += 1;
    }
    p.step(STEP / 1000);
    forces.push(p.force);
    if (t >= from && t < to) {
      sum += p.force;
      n += 1;
    }
  }
  return { puller: p, mean: sum / n, forces };
}

describe('Tug of War rules: judging a tap', () => {
  it('scores steady taps on the beat as perfect', () => {
    const j = judge([P, P, P, P], P);
    expect(j.quality).toBeCloseTo(1, 5);
    expect(j.feel).toBe('beat');
  });

  it('forgives a little wobble, from the hand or the network', () => {
    expect(judge([P - 40, P + 35, P - 20, P + 30], P).quality).toBeGreaterThan(0.95);
    expect(judge([0.9 * P, 0.9 * P, 0.9 * P], P).feel).toBe('beat');
    expect(judge([1.1 * P, 1.1 * P, 1.1 * P], P).feel).toBe('beat');
  });

  it('calls taps much faster than the beat too fast, and slower ones too slow', () => {
    const fast = judge([0.5 * P, 0.5 * P, 0.5 * P, 0.5 * P], P);
    expect(fast.feel).toBe('fast');
    expect(fast.quality).toBeLessThan(0.15);
    const slow = judge([1.6 * P, 1.6 * P, 1.6 * P], P);
    expect(slow.feel).toBe('slow');
    expect(slow.quality).toBeLessThan(0.4);
  });

  it('calls taps that average the beat but swing about uneven', () => {
    const j = judge([0.6 * P, 1.4 * P, 0.6 * P, 1.4 * P], P);
    expect(j.feel).toBe('uneven');
    expect(j.quality).toBeLessThan(GOOD_QUALITY);
  });

  it('has nothing to judge on the first tap of a run', () => {
    expect(judge([], P).feel).toBe('start');
    const p = new Puller('a', 1);
    p.tap(0, P);
    p.tap(CHAIN_BREAK * P + 1, P);
    expect(p.last?.feel).toBe('start');
    expect(p.judged).toBe(0);
  });
});

describe('Tug of War rules: pulling', () => {
  it('pulls hardest tapping steadily on the beat', () => {
    expect(pullFor(() => P).mean).toBeGreaterThan(0.95);
    expect(pullFor(() => P).mean).toBeLessThan(1.05);
  });

  it('never pulls harder by tapping faster', () => {
    const onBeat = pullFor(() => P).mean;
    for (const ratio of [0.2, 0.3, 0.5, 0.7, 0.8]) expect(pullFor(() => ratio * P).mean).toBeLessThan(onBeat);
    // Mashing hardly pulls at all.
    expect(pullFor(() => 120).mean).toBeLessThan(0.1);
  });

  it('pulls weakly when slower than the beat', () => {
    const onBeat = pullFor(() => P).mean;
    expect(pullFor(() => 1.3 * P).mean).toBeLessThan(onBeat * 0.85);
    expect(pullFor(() => 1.6 * P).mean).toBeLessThan(0.4);
    expect(pullFor(() => 2 * P).mean).toBeLessThan(0.15);
  });

  it('tires out a masher, who gets their strength back after a rest', () => {
    const { puller } = pullFor(() => 120, { ms: 4000 });
    expect(puller.tired).toBe(true);
    expect(puller.stamina).toBeLessThan(TIRED_BELOW);
    expect(puller.mood(4000, P)).toBe('tired');
    for (let t = 0; t < 4000; t += STEP) puller.step(STEP / 1000);
    expect(puller.tired).toBe(false);
    expect(puller.stamina).toBeGreaterThan(0.95);
  });

  it('keeps a tired player weak for a while after they find the beat', () => {
    const p = pullFor(() => 120, { ms: 3000 }).puller;
    const fresh = pullFor(() => P, { ms: 6000 }).forces;
    const recovering = pullFor(() => P, { ms: 6000, puller: p }).forces;
    // Two seconds in, the rested player pulls clearly harder.
    const at = Math.round(2000 / STEP);
    const window = (f: number[]): number => f.slice(at - 30, at + 30).reduce((s, x) => s + x, 0);
    expect(window(recovering)).toBeLessThan(window(fresh) * 0.85);
  });

  it('pays no attention to a steady lag: only the gaps count', () => {
    const onTime = pullFor(() => P);
    const late = pullFor(() => P, { lag: 180 });
    expect(late.mean).toBeCloseTo(onTime.mean, 2);
    expect(late.puller.rhythm).toBeCloseTo(onTime.puller.rhythm, 5);
    const veryLate = pullFor(() => 0.5 * P, { lag: 420 });
    expect(veryLate.mean).toBeCloseTo(pullFor(() => 0.5 * P).mean, 2);
  });

  it('copes with network jitter on a steady tapper', () => {
    const random = createRandom(3);
    const shaky = pullFor(() => P, { jitter: () => random.float(-40, 40) });
    expect(shaky.mean).toBeGreaterThan(0.9);
  });

  it('pulls less for random tapping, even when its average is the beat', () => {
    const random = createRandom(5);
    const scatter = pullFor(() => random.float(0.5 * P, 1.45 * P));
    expect(scatter.mean).toBeLessThan(0.75);
    expect(scatter.mean).toBeLessThan(pullFor(() => P).mean - 0.25);
  });

  it('counts taps and rhythm for the awards', () => {
    const { puller } = pullFor(() => P, { ms: 10_000 });
    expect(puller.taps).toBeGreaterThan(14);
    expect(puller.judged).toBe(puller.taps - 1);
    expect(puller.rhythm).toBeGreaterThan(0.95);
  });
});

describe('Tug of War rules: teams', () => {
  it('splits any number of players into teams no more than one apart', () => {
    for (let n = 0; n <= 12; n++) {
      const ids = Array.from({ length: n }, (_, i) => `p${i + 1}`);
      const teams = balanceTeams(ids, createRandom(n + 1));
      expect(teams.size).toBe(n);
      const sizes = teamSizes(teams);
      expect(Math.abs(sizes[1] - sizes[2])).toBeLessThanOrEqual(1);
    }
  });

  it('draws teams at random but the same for the same seed', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const one = [...balanceTeams(ids, createRandom(9)).entries()];
    expect([...balanceTeams(ids, createRandom(9)).entries()]).toEqual(one);
    const seen = new Set<string>();
    for (let seed = 1; seed < 30; seed++) seen.add(JSON.stringify([...balanceTeams(ids, createRandom(seed)).entries()].sort()));
    expect(seen.size).toBeGreaterThan(5);
  });

  it('evens the teams up after people leave, moving the last seat of the bigger team', () => {
    const teams = new Map<string, Team>([
      ['a', 1],
      ['b', 1],
      ['c', 1],
      ['d', 2],
    ]);
    // 3 against 1: one moves over.
    expect(rebalance(teams, ['a', 'b', 'c', 'd'])).toEqual(['c']);
    expect(teamSizes(teams)).toEqual({ 1: 2, 2: 2 });
    // Already fair: nobody moves.
    expect(rebalance(teams, ['a', 'b', 'c', 'd'])).toEqual([]);
    const lopsided = new Map<string, Team>(['a', 'b', 'c', 'd', 'e'].map((id) => [id, 1] as const));
    expect(rebalance(lopsided, ['a', 'b', 'c', 'd', 'e'])).toEqual(['e', 'd']);
    expect(teamSizes(lopsided)).toEqual({ 1: 3, 2: 2 });
  });

  it('gives the smaller team a boost per player that cancels the numbers out', () => {
    expect(teamBoost(3, 3)).toBe(1);
    expect(teamBoost(3, 2)).toBe(1);
    expect(teamBoost(0, 2)).toBe(1);
    // Equal effort from every player: both teams pull alike (the sim in tug-of-war-fair.test.ts plays it out).
    const edge = (small: number, big: number): number => big / (small * teamBoost(small, big));
    for (const [small, big] of [
      [1, 2],
      [2, 3],
      [3, 4],
      [5, 6],
    ] as const) {
      expect(edge(small, big)).toBeCloseTo(1, 9);
    }
  });
});

/** A rope with these teams; `pull` makes a puller tap steadily on the beat. */
function ropeWith(teams: Record<string, Team>): Rope {
  const rope = new Rope(P);
  for (const [id, team] of Object.entries(teams)) rope.add(id, team);
  return rope;
}

/** Steps the rope for up to `ms`, with the named players tapping every `gap` ms. Returns the winner and when. */
function race(rope: Rope, gaps: Record<string, number>, ms = 45_000): { winner: Team | null; at: number } {
  const next: Record<string, number> = {};
  for (let t = 0; t < ms; t += STEP) {
    for (const [id, gap] of Object.entries(gaps)) {
      next[id] ??= t;
      if (t >= next[id]!) {
        rope.tap(id, t);
        next[id]! += gap;
      }
    }
    const winner = rope.step(STEP / 1000);
    if (winner !== null) return { winner, at: t };
  }
  return { winner: null, at: ms };
}

describe('Tug of War rules: the rope', () => {
  it('lets a team that pulls alone drag the marker over its own line', () => {
    const left = race(ropeWith({ a: 1, b: 2 }), { a: P });
    expect(left.winner).toBe(1);
    expect(left.at).toBeGreaterThan(0.8 * (1000 / ROPE_SPEED));
    expect(left.at).toBeLessThan(1.8 * (1000 / ROPE_SPEED));
    expect(race(ropeWith({ a: 1, b: 2 }), { b: P }).winner).toBe(2);
  });

  it('moves a six-a-side rope as fast as a one-a-side one', () => {
    const big = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`p${i}`, (i % 2 === 0 ? 1 : 2) as Team]));
    const pulling = Object.fromEntries(Object.entries(big).filter(([, team]) => team === 1).map(([id]) => [id, P]));
    const six = race(ropeWith(big), pulling);
    const one = race(ropeWith({ a: 1, b: 2 }), { a: P });
    expect(six.winner).toBe(1);
    expect(Math.abs(six.at - one.at)).toBeLessThan(300);
  });

  it('lets rhythm beat speed: a steady puller beats a masher', () => {
    expect(race(ropeWith({ a: 1, b: 2 }), { a: P, b: 110 }).winner).toBe(1);
    expect(race(ropeWith({ a: 1, b: 2 }), { a: 110, b: P }).winner).toBe(2);
    expect(race(ropeWith({ a: 1, b: 2 }), { a: 1.7 * P, b: P }).winner).toBe(2);
  });

  it('holds still when both sides pull alike', () => {
    const rope = ropeWith({ a: 1, b: 2 });
    const result = race(rope, { a: P, b: P }, 20_000);
    expect(result.winner).toBeNull();
    expect(Math.abs(rope.marker)).toBeLessThan(0.05);
  });

  it('makes two against one a contest: a steady solo beats a pair with a slacker, and holds a steady pair', () => {
    expect(race(ropeWith({ solo: 1, a: 2, b: 2 }), { solo: P, a: P }).winner).toBe(1);
    // With all three steady, nobody gets anywhere.
    const rope = ropeWith({ solo: 1, a: 2, b: 2 });
    expect(race(rope, { solo: P, a: P, b: P }, 20_000).winner).toBeNull();
    expect(Math.abs(rope.marker)).toBeLessThan(0.05);
  });

  it('counts a sleeping phone in its team, so locking a phone never helps', () => {
    const rope = ropeWith({ solo: 1, a: 2, b: 2 });
    rope.setActive('b', false);
    expect(rope.sizes()).toEqual({ 1: 1, 2: 2 });
    expect(rope.tap('b', 0)).toBeNull();
    // The solo keeps the boost for two; the pair pulls with one.
    expect(race(rope, { solo: P, a: P }).winner).toBe(1);
    // A sleeper on the smaller team does not hand its pull to the others either.
    const small = ropeWith({ x: 1, y: 1, a: 2, b: 2, c: 2 });
    small.setActive('y', false);
    expect(race(small, { x: P, a: P, b: P, c: P }).winner).toBe(2);
    // Gone for good (kicked), they no longer count.
    const kicked = ropeWith({ solo: 1, a: 2, b: 2 });
    kicked.remove('b');
    expect(kicked.sizes()).toEqual({ 1: 1, 2: 1 });
    expect(race(kicked, { solo: P, a: P }, 15_000).winner).toBeNull();
  });

  it('says which team is ahead', () => {
    const rope = ropeWith({ a: 1, b: 2 });
    expect(rope.leader()).toBe(0);
    rope.marker = -0.2;
    expect(rope.leader()).toBe(1);
    rope.marker = 0.01;
    expect(rope.leader()).toBe(2);
  });

  it('starts each round from the middle with the new tempo, keeping the match stats', () => {
    const rope = ropeWith({ a: 1, b: 2 });
    race(rope, { a: P }, 3000);
    const taps = rope.pullers.get('a')!.taps;
    rope.resetRound(tempoFor(2));
    expect(rope.marker).toBe(0);
    expect(rope.periodMs).toBe(tempoFor(2));
    expect(rope.pullers.get('a')!.force).toBe(0);
    expect(rope.pullers.get('a')!.taps).toBe(taps);
  });
});

describe('Tug of War rules: the match', () => {
  it('speeds the beat up each round, then holds it', () => {
    expect([1, 2, 3, 4, 5].map(tempoFor)).toEqual([600, 545, 500, 500, 500]);
  });

  it('is best of three, with a backstop for drawn rounds', () => {
    expect(WINS_NEEDED).toBe(2);
    expect(matchOver({ 1: 1, 2: 1 }, 2)).toBe(false);
    expect(matchOver({ 1: 2, 2: 1 }, 3)).toBe(true);
    expect(matchOver({ 1: 2, 2: 0 }, 2)).toBe(true);
    expect(matchOver({ 1: 1, 2: 0 }, MAX_ROUNDS)).toBe(true);
    expect(matchWinner({ 1: 1, 2: 0 })).toBe(1);
    expect(matchWinner({ 1: 1, 2: 1 })).toBe(0);
  });

  it('puts the winning team first together and the other team second', () => {
    const teams = new Map<string, Team>([
      ['a', 1],
      ['b', 2],
      ['c', 1],
      ['d', 2],
    ]);
    expect(placements(teams, { 1: 1, 2: 2 }, ['a', 'b', 'c', 'd'])).toEqual([
      ['b', 'd'],
      ['a', 'c'],
    ]);
    expect(placements(teams, { 1: 1, 2: 1 }, ['a', 'b', 'c', 'd'])).toEqual([['a', 'b', 'c', 'd']]);
  });

  it('gives best rhythm and most pulls, only when earned', () => {
    expect(awards([{ id: 'a', taps: 0, judged: 0, qualitySum: 0 }])).toEqual([]);
    const result = awards([
      { id: 'steady', taps: 40, judged: 39, qualitySum: 38 },
      { id: 'masher', taps: 300, judged: 299, qualitySum: 25 },
      { id: 'brief', taps: RHYTHM_AWARD_MIN - 1, judged: RHYTHM_AWARD_MIN - 2, qualitySum: RHYTHM_AWARD_MIN - 2 },
    ]);
    expect(result).toEqual([
      { playerId: 'steady', title: 'Best rhythm', value: '97%' },
      { playerId: 'masher', title: 'Most pulls', value: '300' },
    ]);
  });
});
