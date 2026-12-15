// Copycat's rules on their own (client/src/games/copycat/rules.ts): steps and
// their shrinking times, what a player is handed, the album's pace, and how
// votes become points and placements. No platform and no doodle kit code.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PassingOrder } from '../../client/src/games/_doodle-kit/passing.ts';

import {
  ALBUM_FAST,
  ALBUM_SLOW,
  MAX_STEPS,
  MIN_STEP_SECONDS,
  PACES,
  STEP_SECONDS,
  albumChains,
  albumMs,
  albumPace,
  albumPages,
  chainAt,
  countVotes,
  drawingsOf,
  handFor,
  lastDrawing,
  leadersOf,
  paceFactor,
  placementsFor,
  pointsFor,
  promptOf,
  resumedPageMs,
  startChains,
  stepCount,
  stepMs,
  stepPlan,
  stepSeconds,
  strokesBy,
} from '../../client/src/games/copycat/rules.ts';
import type { Chain } from '../../client/src/games/_doodle-kit/types.ts';
import type { Drawing } from '../../shared/controller.ts';

const drawing = (ink: string, strokes = 1): Drawing => ({
  v: 1,
  aspect: 4 / 3,
  bg: '#ffffff',
  strokes: Array.from({ length: strokes }, (_, i) => ({ c: ink, w: 8, p: [10 * i, 10, 20 * i, 40] })),
});

const chain = (owner: string, prompt: string, ...authors: string[]): Chain => ({
  id: owner,
  owner,
  entries: [{ kind: 'text', author: null, text: prompt }, ...authors.map((a, i) => ({ kind: 'drawing' as const, author: a, drawing: drawing(`#0${i}0${i}0${i}`) }))],
});

describe('Copycat rules: steps and times', () => {
  it('shrinks the time at every pass: 60, 40, 25, 15, 8 seconds, then 8 again', () => {
    expect([0, 1, 2, 3, 4, 5].map((s) => stepSeconds(s))).toEqual([60, 40, 25, 15, 8, 8]);
    expect(STEP_SECONDS).toEqual([60, 40, 25, 15, 8]);
    for (let s = 1; s < 10; s++) expect(stepSeconds(s)).toBeLessThanOrEqual(stepSeconds(s - 1));
    expect(stepMs(2)).toBe(25_000);
  });

  it('makes a chain as long as the player count, up to six drawings', () => {
    expect(stepCount(3)).toBe(3);
    expect(stepCount(5)).toBe(5);
    expect(stepCount(6)).toBe(6);
    expect(stepCount(12)).toBe(MAX_STEPS);
    expect(MAX_STEPS).toBe(6);
    expect(stepPlan(3)).toEqual([60, 40, 25]);
    expect(stepPlan(12)).toEqual([60, 40, 25, 15, 8, 8]);
  });

  it('scales every step by the pace, in whole seconds, never under the floor', () => {
    expect(stepPlan(6, PACES.relaxed)).toEqual([90, 60, 38, 23, 12, 12]);
    expect(stepPlan(6, PACES.quick)).toEqual([45, 30, 19, 11, 6, 6]);
    expect(stepSeconds(4, 0.1)).toBe(MIN_STEP_SECONDS);
    expect(paceFactor('relaxed')).toBe(1.5);
    expect(paceFactor('quick')).toBe(0.75);
    expect(paceFactor('normal')).toBe(1);
    expect(paceFactor('warp')).toBe(1);
    expect(paceFactor(undefined)).toBe(1);
    expect(paceFactor('toString')).toBe(1);
  });
});

describe('Copycat rules: chains', () => {
  it('starts one chain per player, holding only the prompt they were dealt', () => {
    const chains = startChains(['p1', 'p2'], ['a rocket', 'a cat in a hat']);
    expect(chains).toEqual([
      { id: 'p1', owner: 'p1', entries: [{ kind: 'text', author: null, text: 'a rocket' }] },
      { id: 'p2', owner: 'p2', entries: [{ kind: 'text', author: null, text: 'a cat in a hat' }] },
    ]);
  });

  it('hands the first player the prompt to draw, and everyone after only the newest drawing', () => {
    const fresh = chain('p1', 'a rocket');
    expect(handFor(fresh)).toEqual({ kind: 'draw', prompt: 'a rocket' });

    const passed = chain('p1', 'a rocket', 'p1', 'p2');
    const hand = handFor(passed);
    expect(hand?.kind).toBe('copy');
    // The copy, not the original, and nothing of the prompt.
    expect(hand).toEqual({ kind: 'copy', drawing: (passed.entries[2] as { drawing: Drawing }).drawing });
    expect(JSON.stringify(hand)).not.toContain('rocket');
  });

  it('starts a chain whose owner left before drawing with its prompt, and drops empty chains from the album', () => {
    const orphan = chain('p3', 'a dragon eating pizza');
    expect(handFor(orphan)).toEqual({ kind: 'draw', prompt: 'a dragon eating pizza' });
    expect(handFor({ id: 'x', owner: null, entries: [] })).toBeNull();
    const kept = chain('p1', 'a rocket', 'p1');
    expect(albumChains([kept, orphan])).toEqual([kept]);
  });

  it('reads a chain: its prompt, its drawings, its newest drawing', () => {
    const c = chain('p1', 'a rocket', 'p1', 'p2', 'p3');
    expect(promptOf(c)).toBe('a rocket');
    expect(drawingsOf(c).map((e) => e.author)).toEqual(['p1', 'p2', 'p3']);
    expect(lastDrawing(c)?.author).toBe('p3');
    expect(lastDrawing(chain('p1', 'x'))).toBeNull();
    expect(promptOf({ id: 'x', owner: null, entries: [] })).toBe('');
  });
});

describe('Copycat rules: the album', () => {
  it('runs slower with few chains and quicker with a full room', () => {
    expect(albumPace(3)).toEqual(ALBUM_SLOW);
    expect(albumPace(12)).toEqual(ALBUM_FAST);
    const mid = albumPace(8);
    expect(mid.flipMs).toBeLessThan(ALBUM_SLOW.flipMs);
    expect(mid.flipMs).toBeGreaterThan(ALBUM_FAST.flipMs);
  });

  it('adds up to under half a minute at three players and under two minutes at twelve', () => {
    const three = [0, 1, 2].map((i) => chain(`p${i}`, 'x', 'a', 'b', 'c'));
    expect(albumMs(three, albumPace(3))).toBeLessThan(30_000);
    const twelve = Array.from({ length: 12 }, (_, i) => chain(`p${i}`, 'x', 'a', 'b', 'c', 'd', 'e', 'f'));
    expect(albumMs(twelve, albumPace(12))).toBeLessThan(120_000);
    expect(albumMs([chain('p1', 'x', 'a', 'b')], { flipMs: 500, holdMs: 2000 })).toBe(3000);
  });
});

describe('Copycat rules: chains by seat', () => {
  it('finds the chain a seat works on at a step, after the player has left too', () => {
    const order = new PassingOrder(['a', 'b', 'c', 'd'], 4);
    for (let step = 0; step < 4; step++) for (const { player, chain } of order.assignments(step)) expect(chainAt(order.save(), player, step)).toBe(chain);
    const before = order.assignments(2).find((a) => a.player === 'c')!.chain;
    order.remove('c');
    expect(order.assignments(2).some((a) => a.player === 'c')).toBe(false);
    expect(chainAt(order.save(), 'c', 2)).toBe(before);
    expect(chainAt(order.save(), 'z', 0)).toBeNull();
    expect(chainAt(order.save(), 'a', 9)).toBeNull();
  });
});

describe('Copycat rules: the album over a host refresh', () => {
  it('makes pages of the drawings only, the prompt kept on the chain', () => {
    const c = chain('p1', 'a rocket', 'p1', 'p2', 'p3');
    const [pages] = albumPages([c]);
    expect(pages!.entries.map((e) => e.kind)).toEqual(['drawing', 'drawing', 'drawing']);
    expect(pages!.id).toBe(c.id);
    expect(promptOf(c)).toBe('a rocket');
  });

  it('picks up on the page it was showing: the pages before it at once, that page its full time', () => {
    const spot = { chain: 1, page: 3 };
    expect([0, 1, 2, 3].map((k) => resumedPageMs(spot, 1, k))).toEqual([0, 0, null, null]);
    // Other chains, and no refresh: the pace.
    expect(resumedPageMs(spot, 2, 0)).toBeNull();
    expect(resumedPageMs(null, 1, 0)).toBeNull();
    // Laid out for its hold (page count + 1): every page at once, then the hold again.
    expect([0, 1, 2].map((k) => resumedPageMs({ chain: 0, page: 4 }, 0, k))).toEqual([0, 0, 0]);
  });
});

describe('Copycat rules: votes and scores', () => {
  const chains = [chain('p1', 'a'), chain('p2', 'b'), chain('p3', 'c'), chain('p4', 'd')];

  it('never counts a vote for your own chain, even from a forged pick', () => {
    const votes = countVotes(
      [
        ['p1', ['p1']],
        ['p2', ['p2', 'p1']],
        ['p3', ['p1']],
      ],
      chains,
    );
    expect(votes.get('p1')).toEqual(['p2', 'p3']);
    expect(votes.get('p2')).toEqual([]);
    expect([...votes.values()].flat()).not.toContain('p1');
  });

  it('counts one vote per voter, for a chain that exists', () => {
    const votes = countVotes(
      [
        ['p1', ['nope', 'p2', 'p3']],
        ['p1', ['p4']],
        ['p4', []],
      ],
      chains,
    );
    expect(votes.get('p2')).toEqual(['p1']);
    expect(votes.get('p3')).toEqual([]);
    expect(votes.get('p4')).toEqual([]);
    expect(votes.has('nope')).toBe(false);
  });

  it('gives each vote to the player who started the chain, and nothing to someone who left', () => {
    const votes = countVotes(
      [
        ['p1', ['p2']],
        ['p3', ['p2']],
        ['p2', ['p4']],
        ['p4', ['p3']],
      ],
      chains,
    );
    const points = pointsFor(['p1', 'p2', 'p3'], votes, chains);
    expect([...points]).toEqual([
      ['p1', 0],
      ['p2', 2],
      ['p3', 1],
    ]);
  });

  it('places by points, with ties sharing a place and seat order within it', () => {
    const points = new Map([
      ['p1', 1],
      ['p2', 3],
      ['p3', 1],
      ['p4', 0],
      ['p5', 3],
    ]);
    expect(placementsFor(['p1', 'p2', 'p3', 'p4', 'p5'], points)).toEqual([['p2', 'p5'], ['p1', 'p3'], ['p4']]);
    expect(placementsFor(['p1', 'p2', 'p3'], new Map())).toEqual([['p1', 'p2', 'p3']]);
    expect(placementsFor([], new Map())).toEqual([]);
  });

  it('finds the leaders for an award, and none when nobody earned it', () => {
    expect(leadersOf(['p1', 'p2', 'p3'], new Map([['p2', 2], ['p3', 2]]))).toEqual(['p2', 'p3']);
    expect(leadersOf(['p1', 'p2'], new Map([['p1', 0]]))).toEqual([]);
  });

  it('counts the strokes each player put down, dots included, over every chain', () => {
    const a: Chain = {
      id: 'p1',
      owner: 'p1',
      entries: [
        { kind: 'text', author: null, text: 'x' },
        { kind: 'drawing', author: 'p1', drawing: drawing('#111111', 3) },
        { kind: 'drawing', author: 'p2', drawing: { ...drawing('#222222', 1), strokes: [{ c: '#222222', w: 8, p: [5, 5] }, { c: '#222222', w: 8, p: [] }] } },
        { kind: 'drawing', author: null, drawing: drawing('#333333', 9) },
      ],
    };
    expect([...strokesBy([a, chain('p3', 'y', 'p1')])]).toEqual([
      ['p1', 4],
      ['p2', 1],
    ]);
  });
});

describe('Copycat code', () => {
  it('takes every colour from the theme: no hex or rgb values in the game', () => {
    const folder = join(import.meta.dirname, '../../client/src/games/copycat');
    for (const file of readdirSync(folder)) {
      const text = readFileSync(join(folder, file), 'utf8');
      expect(text, file).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    }
  });
});
