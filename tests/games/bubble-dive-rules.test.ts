import { describe, expect, it } from 'vitest';

import {
  CLAM_CYCLE_MS,
  CLAM_OPEN_MS,
  PACE_ACCEL,
  PEARL_REACH,
  SAFE_MS,
  SPILL_GRAB_MS,
  STREAM_PULL,
  STREAM_SHIFT,
  TILE_SIZE,
  WATER_BOTTOM,
  WATER_DRAG,
  WATER_TOP,
  awards,
  caveSeconds,
  clamOpen,
  clamOpenness,
  inCrowd,
  mayTake,
  paceAt,
  paceStart,
  placements,
  spillPearls,
  startSlots,
  stepSpill,
  streamFlow,
  swimForce,
  taker,
} from '../../client/src/games/bubble-dive/rules.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';
import type { Clam, Pearl, Reach, Tally } from '../../client/src/games/bubble-dive/rules.ts';

const clam = (phase = 0): Clam => ({ id: 1, x: 0, y: 0, phase, taken: false });
const pearl = (over: Partial<Pearl> = {}): Pearl => ({
  id: 1,
  x: 0,
  y: 0,
  vx: 0,
  vy: 0,
  spilledBy: null,
  spilledAt: 0,
  resting: false,
  taken: false,
  ...over,
});
const diver = (id: string, index: number, x: number, y: number, canTake = true): Reach => ({ id, index, x, y, canTake });
const tally = (id: string, index: number, pearls: number, clams = 0, thefts = 0): Tally => ({ id, index, pearls, clams, thefts });

describe('Bubble Dive rules: pace and currents', () => {
  it('starts each cave faster than the last and speeds up as it goes', () => {
    expect(paceStart(1)).toBeLessThan(paceStart(2));
    expect(paceStart(2)).toBeLessThan(paceStart(3));
    expect(paceAt(1, 10)).toBeCloseTo(paceStart(1) + 10 * PACE_ACCEL);
  });

  it('times a cave by the distance it scrolls', () => {
    const distance = 11_520;
    for (const cave of [1, 2, 3]) {
      const s = caveSeconds(cave, distance);
      // Integrating the pace over that time covers the distance.
      let covered = 0;
      const dt = 0.001;
      for (let t = 0; t < s; t += dt) covered += paceAt(cave, t) * dt;
      expect(covered).toBeCloseTo(distance, -1);
    }
    expect(caveSeconds(1, distance)).toBeGreaterThan(44);
    expect(caveSeconds(1, distance)).toBeLessThan(52);
  });

  it('sets a stream flowing so a swimming diver settles ahead of or behind the pace', () => {
    for (const dir of [1, -1] as const) {
      const pace = 240;
      const flow = streamFlow(pace, dir);
      // One kit step as the dive runs it: the swim force, the stream's pull, then drag.
      let v = pace;
      const dt = STEP_MS / 1000;
      for (let i = 0; i < 600; i++) {
        v += swimForce(pace, v) * dt;
        v += (flow - v) * (1 - Math.exp(-STREAM_PULL * dt));
        v *= Math.exp(-WATER_DRAG * dt);
      }
      expect(v).toBeCloseTo(pace + dir * STREAM_SHIFT, 1);
    }
  });

  it('swims at exactly the pace in still water, so nobody slides back on screen', () => {
    let v = 0;
    const dt = STEP_MS / 1000;
    for (let i = 0; i < 1200; i++) {
      v += swimForce(250, v) * dt;
      v *= Math.exp(-WATER_DRAG * dt);
    }
    expect(v).toBeCloseTo(250, 3);
  });
});

describe('Bubble Dive rules: clams', () => {
  it('opens for a slice of every cycle, and draws wide open the whole time it can be taken', () => {
    const c = clam();
    expect(clamOpen(c, 0)).toBe(true);
    expect(clamOpen(c, CLAM_OPEN_MS - 1)).toBe(true);
    expect(clamOpen(c, CLAM_OPEN_MS + 1)).toBe(false);
    expect(clamOpen(c, CLAM_CYCLE_MS + 10)).toBe(true);
    for (let ms = 0; ms < CLAM_CYCLE_MS * 2; ms += 50) {
      if (clamOpen(c, ms)) expect(clamOpenness(c, ms)).toBe(1);
    }
    expect(clamOpenness(c, CLAM_CYCLE_MS / 2 + CLAM_OPEN_MS / 2)).toBe(0);
  });

  it('staggers clams by their phase', () => {
    expect(clamOpen(clam(0), 2000)).toBe(false);
    expect(clamOpen(clam(2500), 2000)).toBe(true);
  });
});

describe('Bubble Dive rules: pearls', () => {
  it('goes to the nearest diver in reach', () => {
    const got = taker(100, 100, [diver('p1', 0, 130, 100), diver('p2', 1, 110, 100), diver('p3', 2, 300, 100)]);
    expect(got?.id).toBe('p2');
  });

  it('breaks a dead heat by seat, whatever order the divers come in', () => {
    expect(taker(0, 0, [diver('p3', 2, 20, 0), diver('p1', 0, -20, 0)])?.id).toBe('p1');
    expect(taker(0, 0, [diver('p1', 0, -20, 0), diver('p3', 2, 20, 0)])?.id).toBe('p1');
  });

  it('is out of reach past PEARL_REACH, and never goes to a sleeping diver', () => {
    expect(taker(0, 0, [diver('p1', 0, PEARL_REACH + 1, 0)])).toBeNull();
    expect(taker(0, 0, [diver('p1', 0, 5, 0, false)])).toBeNull();
  });

  it('lets others grab a spilled pearl first, and its owner only after the safe time', () => {
    const p = pearl({ spilledBy: 'p1', spilledAt: 1000 });
    expect(mayTake(p, 'p2', 1000 + SPILL_GRAB_MS - 1)).toBe(false);
    expect(mayTake(p, 'p2', 1000 + SPILL_GRAB_MS)).toBe(true);
    expect(mayTake(p, 'p1', 1000 + SAFE_MS - 1)).toBe(false);
    expect(mayTake(p, 'p1', 1000 + SAFE_MS)).toBe(true);
    expect(mayTake(pearl({ taken: true }), 'p2', 0)).toBe(false);
  });

  it('spills pearls in a fan above the diver', () => {
    const spilled = spillPearls(3, 500, 600, 'p1', 2000, 40, 0.5);
    expect(spilled.map((p) => p.id)).toEqual([40, 41, 42]);
    for (const p of spilled) {
      expect(p.vy).toBeLessThan(0);
      expect(p.spilledBy).toBe('p1');
      expect(p.spilledAt).toBe(2000);
    }
    expect(spilled[0]!.vx).toBeLessThan(0);
    expect(spilled[2]!.vx).toBeGreaterThan(0);
  });

  it('slows a spilled pearl, sinks it, and rests it on rock', () => {
    const floor = 800;
    const [p] = spillPearls(1, 500, 600, 'p1', 0, 1);
    const solid = (_x: number, y: number): boolean => y >= floor;
    let highest = p!.y;
    for (let i = 0; i < 60 * 12; i++) {
      stepSpill(p!, 1 / 60, solid);
      highest = Math.min(highest, p!.y);
    }
    expect(highest).toBeLessThan(600);
    expect(p!.resting).toBe(true);
    expect(p!.y).toBeLessThan(floor);
    expect(p!.y).toBeGreaterThan(floor - 40);
  });

  it('keeps crowd pearls for big enough groups', () => {
    expect(inCrowd({}, 1)).toBe(true);
    expect(inCrowd({ crowd: 5 }, 4)).toBe(false);
    expect(inCrowd({ crowd: 5 }, 5)).toBe(true);
    expect(inCrowd({ crowd: 9 }, 8)).toBe(false);
    expect(inCrowd({ crowd: 9 }, 12)).toBe(true);
  });
});

describe('Bubble Dive rules: starting places', () => {
  it('spreads divers over the water, one column up to 6 and two from 7', () => {
    for (let n = 1; n <= 12; n++) {
      const slots = startSlots(n);
      expect(slots).toHaveLength(n);
      for (const s of slots) {
        expect(s.y - TILE_SIZE / 2).toBeGreaterThanOrEqual(WATER_TOP);
        expect(s.y + TILE_SIZE / 2).toBeLessThanOrEqual(WATER_BOTTOM);
      }
      // Nobody starts on top of anybody else.
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) expect(Math.hypot(slots[i]!.x - slots[j]!.x, slots[i]!.y - slots[j]!.y)).toBeGreaterThan(TILE_SIZE);
      }
      expect(new Set(slots.map((s) => s.x)).size).toBe(n === 1 ? 1 : 2);
    }
    expect(Math.min(...startSlots(7).map((s) => s.x))).toBeLessThan(Math.min(...startSlots(6).map((s) => s.x)));
  });
});

describe('Bubble Dive rules: the end', () => {
  it('places by pearls, equal totals sharing a place', () => {
    expect(placements([tally('p1', 0, 4), tally('p2', 1, 9), tally('p3', 2, 4), tally('p4', 3, 0)])).toEqual([['p2'], ['p1', 'p3'], ['p4']]);
    expect(placements([tally('p1', 0, 0)])).toEqual([['p1']]);
  });

  it('gives awards only when they were earned', () => {
    expect(awards([tally('p1', 0, 5), tally('p2', 1, 3)])).toEqual([]);
    expect(awards([tally('p1', 0, 5, 1, 0), tally('p2', 1, 3, 2, 4)])).toEqual([
      { playerId: 'p2', title: 'Most clams', value: '2' },
      { playerId: 'p2', title: 'Pearl thief', value: '4' },
    ]);
    // A tie goes to the lower seat.
    expect(awards([tally('p2', 1, 0, 1), tally('p1', 0, 0, 1)])[0]!.playerId).toBe('p1');
  });
});
