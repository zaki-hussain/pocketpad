// Block Builders: the levels. Each is checked twice: on the plain grid model
// (its scripted build works; neither kind alone can finish it, so no one player
// can) and in the kit's world, where a crew of 2, 3 and 4 plays the scripted
// build with real walking, stepping and water, and clears it.

import { describe, expect, it } from 'vitest';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';
import { getBody, validateLevel } from '../../client/src/games/_platform-kit/index.ts';
import { KINDS } from '../../client/src/games/block-builders/blocks.ts';
import { TILES, createCopy, ghostOf, placeBlock, stepCopy } from '../../client/src/games/block-builders/copy.ts';
import type { Copy, CopyEvent } from '../../client/src/games/block-builders/copy.ts';
import { LEVELS } from '../../client/src/games/block-builders/levels.ts';
import type { BuildLevel } from '../../client/src/games/block-builders/levels.ts';
import { atDoor, copyGrid, fallFrom, fill, landOn, plainGrid, reachable, soloSolvable } from '../../client/src/games/block-builders/levelgrid.ts';

const T = 64;

describe('level data', () => {
  it.each(LEVELS.map((l, i) => [i + 1, l] as const))('level %i is a valid kit level with four spawns and one door', (_, l) => {
    expect(validateLevel(l.source, { tiles: TILES, spawns: 4, require: ['exit'], types: ['spawn', 'exit'] })).toEqual([]);
    expect(l.source.grid).toHaveLength(10);
    expect(l.source.grid.every((row) => row.length === 18)).toBe(true);
    expect(l.kinds[0]).not.toBe(l.kinds[1]);
    for (const k of l.kinds) expect(l.stock[k]).toBeGreaterThan(0);
  });

  it('every pair of kinds is used once, and every kind three times', () => {
    const pairs = LEVELS.map((l) => [...l.kinds].sort().join('+'));
    expect(new Set(pairs).size).toBe(6);
    for (const k of Object.keys(KINDS)) expect(LEVELS.filter((l) => l.kinds.includes(k as never)).length).toBe(3);
  });
});

/** Plays a level's scripted build on the grid model, one player holding everything. */
function planOnGrid(l: BuildLevel): boolean {
  const grid = copyGrid(plainGrid(l.source, l.water));
  let at = fallFrom(grid, grid.spawns[0]!.col, grid.spawns[0]!.row);
  const left = { ...l.stock };
  for (const step of l.plan) {
    const spots = reachable(grid, [at]);
    const spot = [...spots].map((k) => ({ col: k % grid.cols, row: Math.floor(k / grid.cols) })).find((s) => s.col === step.col);
    if (!spot) return false;
    const land = landOn(grid, step.kind, step.facing, spot.col, spot.row);
    if (!land || (left[step.kind] ?? 0) <= 0) return false;
    left[step.kind] = (left[step.kind] ?? 0) - 1;
    fill(grid, land.cells);
    at = spot;
  }
  return atDoor(grid, reachable(grid, [at]));
}

describe('levels on the grid model', () => {
  it.each(LEVELS.map((l, i) => [i + 1, l] as const))('level %i: the scripted build reaches the door within the stock', (_, l) => {
    expect(planOnGrid(l)).toBe(true);
    for (const k of l.kinds) expect(l.plan.filter((s) => s.kind === k).length).toBeLessThanOrEqual(l.stock[k]!);
  });

  it.each(LEVELS.map((l, i) => [i + 1, l] as const))('level %i: neither kind alone can finish it', (_, l) => {
    for (const k of l.kinds) expect(soloSolvable(l.source, { [k]: l.stock[k] }, l.water)).toBe(false);
  }, 60_000);
  // In a crew of 3 or 4 a kind is split between two holders; here one holder's
  // larger share of either kind, with all of the other, is too few.
  it.each([1, 2, 3, 6].map((n) => [n, LEVELS[n - 1]!] as const))('level %i: one holder\'s share of either kind is too few', (_, l) => {
    for (const k of l.kinds) {
      const other = l.kinds.find((x) => x !== k)!;
      const share = Math.ceil(l.stock[k]! / 2);
      expect(soloSolvable(l.source, { [k]: share, [other]: l.stock[other] }, l.water)).toBe(false);
    }
  }, 120_000);
});

// ---------------------------------------------------------------------------
// In the kit's world
// ---------------------------------------------------------------------------

interface Run {
  copy: Copy;
  now: number;
  events: CopyEvent[];
  moves: Map<string, number>;
}

function step(run: Run): void {
  run.now += STEP_MS;
  run.events.push(...stepCopy(run.copy, (id) => run.moves.get(id) ?? 0, STEP_MS, run.now));
}

/** Walks every member to the middle of `col`; false if they never get there. */
function walkTo(run: Run, col: number): boolean {
  const tx = (col + 0.5) * T;
  for (let i = 0; i < 60 * 10; i += 1) {
    let done = true;
    for (const m of run.copy.members) {
      const b = getBody(run.copy.world, m.id)!;
      const dx = tx - b.x;
      const there = Math.abs(dx) < 6 && b.ground;
      run.moves.set(m.id, there ? 0 : Math.max(-1, Math.min(1, dx / 30)));
      if (!there) done = false;
    }
    if (done) return true;
    step(run);
    if (run.copy.phase !== 'play') return false;
  }
  return false;
}

function idle(run: Run, steps: number): void {
  for (const m of run.copy.members) run.moves.set(m.id, 0);
  for (let i = 0; i < steps; i += 1) step(run);
}

/** Plays a level's scripted build with a crew of `n`, each block placed by a holder of its kind. */
function playPlan(level: number, n: number): Run {
  const ids = Array.from({ length: n }, (_, i) => `p${i + 1}`);
  const copy = createCopy(0, ids, () => true, level, 0);
  const run: Run = { copy, now: 0, events: [], moves: new Map() };
  idle(run, 20);
  for (const s of LEVELS[level]!.plan) {
    // The holder of this kind with the most left, so a split stock is shared out.
    const holder = copy.members
      .map((m) => ({ m, hand: m.hands.findIndex((h) => h.kind === s.kind && h.left > 0) }))
      .filter((x) => x.hand >= 0)
      .sort((a, b) => b.m.hands[b.hand]!.left - a.m.hands[a.hand]!.left)[0];
    expect(holder, `someone holds a ${s.kind}`).toBeDefined();
    expect(walkTo(run, s.col), `walk to column ${s.col}`).toBe(true);
    const b = getBody(copy.world, holder!.m.id)!;
    if (b.facing !== s.facing) {
      run.moves.set(holder!.m.id, s.facing);
      step(run);
      idle(run, 6);
    }
    expect(ghostOf(copy, holder!.m.id, holder!.hand), `room for the ${s.kind} at column ${s.col}`).not.toBeNull();
    run.now += 400;
    const e = placeBlock(copy, holder!.m.id, holder!.hand, run.now);
    expect(e?.type).toBe('placed');
    idle(run, 12);
  }
  const door = Math.floor((copy.exit.x + copy.exit.w / 2) / T);
  walkTo(run, door);
  idle(run, 10);
  return run;
}

describe('levels in the kit world', () => {
  for (const [i] of LEVELS.entries()) {
    for (const n of [2, 3, 4]) {
      it(`level ${i + 1}: a crew of ${n} plays the scripted build and clears it`, () => {
        const run = playPlan(i, n);
        expect(run.events.filter((e) => e.type === 'flooded')).toEqual([]);
        expect(run.copy.phase).toBe('cleared');
      });
    }
  }
});
