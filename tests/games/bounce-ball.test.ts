import { describe, expect, it } from 'vitest';

import { manifest } from '../../client/src/games/bounce-ball/manifest.ts';
import { spreadSpawns } from '../../client/src/games/bounce-ball/round.ts';
import type { Tally } from '../../client/src/games/bounce-ball/scoring.ts';
import { HOLD_ID, STATE_ID, awardsOf, doneScreen, outScreen, placementsOf, playScreen, winScreen } from '../../client/src/games/bounce-ball/scoring.ts';
import {
  FULL_CHARGE_MS,
  GRAVITY,
  HEARTS,
  LEAP_MAX,
  LEAP_MIN,
  PEAK_MAX,
  PEAK_MIN,
  ROUND_CAP_MS,
  SCROLL_MAX,
  SCROLL_START,
  arcAt,
  chargeOf,
  leapFor,
  scrollDistanceAt,
  scrollSpeedAt,
} from '../../client/src/games/bounce-ball/tuning.ts';
import { manifestProblems } from '../../client/src/sdk/game.ts';
import type { StatusPanelPart, TapScreen } from '../../shared/controller.ts';
import { screenProblems } from '../../shared/controller.ts';

describe('Bounce Ball manifest', () => {
  it('is a valid arcade card for 1 to 12', () => {
    expect(manifestProblems(manifest)).toEqual([]);
    expect(manifest).toMatchObject({ id: 'bounce-ball', name: 'Bounce Ball', category: 'arcade', minPlayers: 1, maxPlayers: 12 });
    expect(manifest.parts).toContain('tap');
    for (const line of manifest.howTo) expect(line.split(' ').length).toBeLessThanOrEqual(4);
  });
});

describe('Bounce Ball leaps', () => {
  it('turns a hold into a charge that is full at FULL_CHARGE_MS and stays full', () => {
    expect(chargeOf(0)).toBe(0);
    expect(chargeOf(-5)).toBe(0);
    expect(chargeOf(Number.NaN)).toBe(0);
    expect(chargeOf(FULL_CHARGE_MS / 2)).toBeCloseTo(0.5);
    expect(chargeOf(FULL_CHARGE_MS)).toBe(1);
    expect(chargeOf(FULL_CHARGE_MS * 3)).toBe(1);
  });

  it('goes from a small hop to a long leap, growing evenly with the charge', () => {
    const tap = leapFor(0);
    const full = leapFor(1);
    expect(tap.range).toBeCloseTo(LEAP_MIN);
    expect(full.range).toBeCloseTo(LEAP_MAX);
    expect(tap.peak).toBeCloseTo(PEAK_MIN);
    expect(full.peak).toBeCloseTo(PEAK_MAX);
    expect(leapFor(0.5).range).toBeCloseTo((LEAP_MIN + LEAP_MAX) / 2);
    // The take-off speeds really give that arc.
    for (const c of [0, 0.3, 0.7, 1]) {
      const leap = leapFor(c);
      expect((leap.vy * leap.vy) / (2 * GRAVITY)).toBeCloseTo(leap.peak);
      const end = arcAt(leap, leap.airMs);
      expect(end.x).toBeCloseTo(leap.range);
      expect(end.y).toBeCloseTo(0);
      expect(arcAt(leap, leap.airMs / 2).y).toBeCloseTo(-leap.peak);
    }
    // A full leap heads out at about 60 degrees.
    expect((Math.atan2(full.vy, full.vx) * 180) / Math.PI).toBeGreaterThan(55);
    expect((Math.atan2(full.vy, full.vx) * 180) / Math.PI).toBeLessThan(65);
  });

  it('scrolls from SCROLL_START up to SCROLL_MAX', () => {
    expect(scrollSpeedAt(0)).toBe(SCROLL_START);
    expect(scrollSpeedAt(ROUND_CAP_MS)).toBe(SCROLL_MAX);
    expect(scrollDistanceAt(0)).toBe(0);
    // The distance is the speed added up.
    let d = 0;
    for (let ms = 0; ms < ROUND_CAP_MS; ms += 10) d += scrollSpeedAt(ms + 5) * 0.01;
    expect(scrollDistanceAt(ROUND_CAP_MS)).toBeCloseTo(d, -1);
  });

  it('spreads spawns evenly, and the middle one for a single ball', () => {
    expect(spreadSpawns(1, 6)).toEqual([2]);
    expect(spreadSpawns(2, 6)).toEqual([0, 5]);
    expect(spreadSpawns(4, 6)).toEqual([0, 2, 3, 5]);
    expect(spreadSpawns(6, 6)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(spreadSpawns(0, 6)).toEqual([]);
  });
});

describe('Bounce Ball results', () => {
  const tally = (id: string, points: number, hops = 0, longest = 0, boings = 0): Tally => ({ id, points, hops, longest, boings });

  it('places by points, sharing a place on equal points', () => {
    expect(placementsOf([tally('a', 5), tally('b', 9), tally('c', 5), tally('d', 1)])).toEqual([['b'], ['a', 'c'], ['d']]);
    expect(placementsOf([tally('a', 0)])).toEqual([['a']]);
  });

  it('gives only awards that were earned, to the first in seat order on a tie', () => {
    expect(awardsOf([tally('a', 3), tally('b', 2)])).toEqual([]);
    const awards = awardsOf([tally('a', 3, 4, 5.6, 0), tally('b', 2, 7, 3.2, 2), tally('c', 1, 7, 0.2, 2)]);
    expect(awards).toEqual([
      { playerId: 'b', title: 'Most hops', value: '7' },
      { playerId: 'a', title: 'Longest leap', value: '6 m' },
      { playerId: 'b', title: 'Most boings', value: '2' },
    ]);
    // A leap under half a tile is not a leap worth a prize.
    expect(awardsOf([tally('a', 1, 1, 0.4)]).map((a) => a.title)).toEqual(['Most hops']);
  });
});

describe('Bounce Ball phones', () => {
  it('playing: one zone to hold, hearts and points', () => {
    const screen = playScreen(2, 7) as TapScreen;
    expect(screenProblems(screen)).toEqual([]);
    expect(screen.template).toBe('tap');
    expect(screen.zone).toMatchObject({ type: 'tap', id: HOLD_ID, label: 'Hold' });
    expect(screen.status).toMatchObject({ id: STATE_ID, hearts: { filled: 2, total: HEARTS }, score: 7 });
  });

  it('out: the place and why, in a word', () => {
    const screen = outScreen(3, 4);
    expect(screen.template).toBe('message');
    const status = (screen as { status: StatusPanelPart }).status;
    expect(status).toMatchObject({ title: 'Out', place: 3, text: 'Fell', tone: 'bad', score: 4 });
    expect(screenProblems(screen)).toEqual([]);
    // Alone: no place.
    const alone = (outScreen(null, 4) as { status: StatusPanelPart }).status;
    expect(alone.place).toBeUndefined();
    expect(alone).toMatchObject({ title: 'Out', text: 'Fell' });
  });

  it('after the last round (a refresh before the results): the place and points, a crown for first', () => {
    const first = (doneScreen(1, 20) as { status: StatusPanelPart }).status;
    expect(first).toMatchObject({ place: 1, icon: 'crown', score: 20 });
    expect((doneScreen(null, 9) as { status: StatusPanelPart }).status.place).toBeUndefined();
    expect(screenProblems(doneScreen(2, 3))).toEqual([]);
  });

  it('round win: a crown', () => {
    const status = (winScreen(12) as { status: StatusPanelPart }).status;
    expect(status).toMatchObject({ icon: 'crown', title: 'Round win', tone: 'good', score: 12 });
  });
});
