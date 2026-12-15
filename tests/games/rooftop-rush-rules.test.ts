// Rooftop Rush's rules without a world: pace, streak, points, the pack, the end.

import { describe, expect, it } from 'vitest';
import {
  BASE_SPEED,
  FRONT_X,
  PACK_WIDTH,
  SLOT_GAP,
  RUN_MS,
  SOLO_X,
  STEPS,
  STREAK_X2,
  STREAK_X3,
  awardsFor,
  cameraDistance,
  cameraSpeed,
  leadText,
  multiplier,
  newTally,
  placeOf,
  placementsByPoints,
  rankOrder,
  scoreFall,
  scoreLanding,
  slotX,
  speedStep,
  stepSpeed,
  streakLabel,
  timeToReach,
} from '../../client/src/games/rooftop-rush/rules.ts';

describe('rooftop rush: the camera', () => {
  it('starts at the base speed and steps up 12% every 10 s, four times', () => {
    expect(cameraSpeed(0)).toBe(BASE_SPEED);
    expect(cameraSpeed(9_999)).toBe(BASE_SPEED);
    expect(cameraSpeed(11_000)).toBeCloseTo(BASE_SPEED * 1.12);
    expect(cameraSpeed(49_000)).toBeCloseTo(BASE_SPEED * 1.12 ** 4);
    expect(speedStep(RUN_MS)).toBe(STEPS);
    expect(stepSpeed(STEPS)).toBeCloseTo(723.8, 0);
  });

  it('eases into each step instead of jumping', () => {
    expect(cameraSpeed(10_500)).toBeGreaterThan(BASE_SPEED);
    expect(cameraSpeed(10_500)).toBeLessThan(BASE_SPEED * 1.12);
    let last = 0;
    for (let t = 0; t < RUN_MS; t += 100) {
      expect(cameraSpeed(t)).toBeGreaterThanOrEqual(last);
      last = cameraSpeed(t);
    }
  });

  it('covers about 29,000 px in a run, and timeToReach inverts it', () => {
    const d = cameraDistance(RUN_MS);
    expect(d).toBeGreaterThan(28_000);
    expect(d).toBeLessThan(30_500);
    expect(timeToReach(0)).toBe(0);
    const t = timeToReach(12_000);
    expect(cameraDistance(t)).toBeGreaterThanOrEqual(12_000);
    expect(cameraDistance(t - 20)).toBeLessThan(12_000);
    expect(timeToReach(d + 5_000)).toBe(Infinity);
  });
});

describe('rooftop rush: streak and points', () => {
  it('x2 from the 8th building in a row, x3 from the 16th', () => {
    expect(multiplier(0)).toBe(1);
    expect(multiplier(STREAK_X2 - 1)).toBe(1);
    expect(multiplier(STREAK_X2)).toBe(2);
    expect(multiplier(STREAK_X3)).toBe(3);
    expect(multiplier(99)).toBe(3);
    expect(streakLabel(3)).toBe('');
    expect(streakLabel(8)).toBe('x2');
    expect(streakLabel(20)).toBe('x3');
  });

  it('scores each landing at the streak it makes', () => {
    const t = newTally();
    const scored: number[] = [];
    for (let i = 0; i < 18; i++) scored.push(scoreLanding(t));
    // 7 at x1, 8 at x2 (the 8th to the 15th), then x3.
    expect(scored).toEqual([1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3]);
    expect(t.points).toBe(7 + 16 + 9);
    expect(t.best).toBe(18);
  });

  it('a fall resets the streak but keeps points and the best streak', () => {
    const t = newTally(10);
    for (let i = 0; i < 9; i++) scoreLanding(t);
    const before = t.points;
    scoreFall(t);
    expect(t.inRow).toBe(0);
    expect(t.falls).toBe(1);
    expect(t.points).toBe(before);
    expect(t.best).toBe(9);
    expect(scoreLanding(t)).toBe(1);
  });
});

describe('rooftop rush: the pack', () => {
  it('puts the leader at the front, spreads small packs evenly and squeezes big ones', () => {
    expect(slotX(0, 1)).toBe(SOLO_X);
    expect(slotX(0, 4)).toBe(FRONT_X);
    expect(slotX(1, 4) - slotX(2, 4)).toBe(SLOT_GAP);
    expect(slotX(11, 12)).toBeCloseTo(FRONT_X - PACK_WIDTH);
    for (let n = 2; n <= 12; n++) {
      for (let i = 1; i < n; i++) expect(slotX(i, n)).toBeLessThan(slotX(i - 1, n));
      expect(slotX(n - 1, n)).toBeGreaterThanOrEqual(FRONT_X - PACK_WIDTH - 1e-9);
    }
  });

  it('orders by points, and keeps the old order for ties', () => {
    expect(rankOrder(['a', 'b', 'c'], { a: 3, b: 3, c: 3 })).toEqual(['a', 'b', 'c']);
    expect(rankOrder(['a', 'b', 'c'], { a: 1, b: 5, c: 3 })).toEqual(['b', 'c', 'a']);
    expect(rankOrder(['b', 'a', 'c'], { a: 4, b: 4, c: 9 })).toEqual(['c', 'b', 'a']);
  });

  it('drops players who left and adds new ids at the back', () => {
    expect(rankOrder(['a', 'gone', 'b'], { a: 1, b: 1, c: 1 })).toEqual(['a', 'b', 'c']);
  });
});

describe('rooftop rush: the lead', () => {
  it('names the leader, two who share the lead, or a tie at the top', () => {
    expect(leadText(['Sam'])).toBe('Sam leads');
    expect(leadText(['Sam', 'Jo'])).toBe('Sam and Jo lead');
    expect(leadText(['Sam', 'Jo', 'Kai'])).toBe('Tied at the top');
  });
});

describe('rooftop rush: the end', () => {
  it('places by points, with ties sharing', () => {
    const p = placementsByPoints(['a', 'b', 'c', 'd'], { a: 10, b: 30, c: 10, d: 5 });
    expect(p).toEqual([['b'], ['a', 'c'], ['d']]);
    expect(placeOf(p, 'c')).toBe(2);
    expect(placeOf(p, 'd')).toBe(3);
  });

  it('gives each award to the best, only when earned', () => {
    const t = { a: newTally(), b: newTally() };
    t.a.best = 12;
    t.b.best = 20;
    t.a.leaps = 3;
    expect(awardsFor(['a', 'b'], t)).toEqual([
      { playerId: 'b', title: 'Longest streak', value: '20' },
      { playerId: 'a', title: 'Big leaper', value: '3' },
    ]);
    expect(awardsFor(['a', 'b'], { a: newTally(), b: newTally() })).toEqual([]);
  });
});
