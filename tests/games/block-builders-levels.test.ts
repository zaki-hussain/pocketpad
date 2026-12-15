// Block Builders: the levels. Each is checked twice: on the plain grid with the
// crew search (levelgrid.ts), which bounds what the kit's physics lets a crew
// do (walking, stepping up, falling and steering, standing over edges, placing
// in mid-air, lifts and pushes), and in the kit's world, where a crew of 2, 3
// and 4 plays the scripted build with real walking, stepping and water, and
// clears it.

import { describe, expect, it } from 'vitest';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';
import { getBody, validateLevel } from '../../client/src/games/_platform-kit/index.ts';
import type { LevelSource } from '../../client/src/games/_platform-kit/level.ts';
import { KINDS } from '../../client/src/games/block-builders/blocks.ts';
import { TILES, createCopy, ghostOf, placeBlock, stepCopy } from '../../client/src/games/block-builders/copy.ts';
import type { Copy, CopyEvent } from '../../client/src/games/block-builders/copy.ts';
import { dealHands } from '../../client/src/games/block-builders/crew.ts';
import type { Stock } from '../../client/src/games/block-builders/crew.ts';
import { LEVELS } from '../../client/src/games/block-builders/levels.ts';
import type { BuildLevel } from '../../client/src/games/block-builders/levels.ts';
import { atDoor, copyGrid, crewSolve, describeRoute, explore, fallFrom, fill, landOn, plainGrid } from '../../client/src/games/block-builders/levelgrid.ts';

const T = 64;
const LEGEND = { E: { thing: 'exit', merge: true } } as const;

describe('level data', () => {
  it.each(LEVELS.map((l, i) => [i + 1, l] as const))('level %i is a valid kit level with four spawns, one door and a ceiling', (_, l) => {
    expect(validateLevel(l.source, { tiles: TILES, spawns: 4, require: ['exit'], types: ['spawn', 'exit'] })).toEqual([]);
    expect(l.source.grid).toHaveLength(10);
    expect(l.source.grid.every((row) => row.length === 18)).toBe(true);
    expect(l.source.edges?.top).toBe('solid');
    expect(l.kinds[0]).not.toBe(l.kinds[1]);
    for (const k of l.kinds) expect(l.stock[k]).toBeGreaterThan(0);
  });

  it('every pair of kinds is used once, and every kind three times', () => {
    const pairs = LEVELS.map((l) => [...l.kinds].sort().join('+'));
    expect(new Set(pairs).size).toBe(6);
    for (const k of Object.keys(KINDS)) expect(LEVELS.filter((l) => l.kinds.includes(k as never)).length).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// The crew search
// ---------------------------------------------------------------------------

const src = (grid: string[], top?: 'solid'): LevelSource => ({ name: 'test', legend: LEGEND, grid, ...(top ? { edges: { top } } : {}) });
/** Cells a body standing at the spawn can stand in, as "col,row". */
function standsFrom(grid: string[]): string[] {
  const g = plainGrid(src(grid));
  const s = fallFrom(g, g.spawns[0]!.col, g.spawns[0]!.row);
  const r = explore(g, [s.row * g.cols + s.col]);
  return [...r.stand.keys()].filter((i) => r.stand[i]).map((i) => `${i % g.cols},${Math.floor(i / g.cols)}`);
}

describe('the crew search', () => {
  it('walks over a one-wide gap and steps up one tile, but not two', () => {
    expect(standsFrom(['......', 'S.....', '##.###'])).toContain('5,1');
    expect(standsFrom(['......', 'S...##', '######'])).toContain('5,0');
    expect(standsFrom(['......', '....##', 'S...##', '######'])).not.toContain('5,0');
  });

  it('cannot cross a two-wide gap on the level, but can from two rows up', () => {
    expect(standsFrom(['.......', 'S......', '##..###', '##..###', '#######'])).not.toContain('6,1');
    expect(standsFrom(['S......', '##.....', '##.....', '##..###', '##..###', '#######'])).toContain('6,2');
  });

  // The checker's shortcut on the first Stilts (open top, five planks, three
  // posts): the plank holder alone built a stair of planks, walked off the top
  // and fell onto the door's ledge. The search finds it.
  it('finds the old Stilts shortcut: the plank holder alone, by a stair of planks and a fall', () => {
    const old = src(['..................', '..................', '..................', '................EE', 'SSSS............##', '####...........###', '####...........###', '####...........###', '####...........###', '##################']);
    const route = crewSolve(old, [{ plank: 5 }], { water: 7 });
    expect(route).not.toBe(false);
    expect(route).not.toBeNull();
  }, 60_000);
});

// ---------------------------------------------------------------------------
// The levels on the grid
// ---------------------------------------------------------------------------

/** Plays a level's scripted build on the grid, one body doing everything. */
function planOnGrid(l: BuildLevel): boolean {
  const grid = copyGrid(plainGrid(l.source, l.water));
  const s = fallFrom(grid, grid.spawns[0]!.col, grid.spawns[0]!.row);
  let at = [s.row * grid.cols + s.col];
  const left = { ...l.stock };
  for (const step of l.plan) {
    const reach = explore(grid, at);
    const spot = [...reach.stand.keys()].find((i) => reach.stand[i] && i % grid.cols === step.col && landOn(grid, step.kind, step.facing, step.col, Math.floor(i / grid.cols)));
    if (spot === undefined || (left[step.kind] ?? 0) <= 0) return false;
    left[step.kind] = (left[step.kind] ?? 0) - 1;
    fill(grid, landOn(grid, step.kind, step.facing, step.col, Math.floor(spot / grid.cols))!.cells);
    at = [spot];
  }
  return atDoor(grid, explore(grid, at));
}

/** The hands a crew of `n` is dealt on level `i`, one per member. */
function handsOf(i: number, n: number): Stock[] {
  const l = LEVELS[i]!;
  const ids = Array.from({ length: n }, (_, k) => `p${k + 1}`);
  const dealt = dealHands(ids, l.kinds, l.stock, i);
  return ids.map((id) => Object.fromEntries((dealt.get(id) ?? []).map((h) => [h.kind, h.left])) as Stock);
}

const solved = new Map<string, string | false | null>();
/** The search's answer for these hands on level `i`: a route as text, false for none, null if it gave up. */
function solve(i: number, hands: readonly Stock[]): string | false | null {
  const key = `${i}:${hands.map((h) => JSON.stringify(Object.entries(h).sort())).sort().join('|')}`;
  if (!solved.has(key)) {
    const l = LEVELS[i]!;
    const r = crewSolve(l.source, hands, { water: l.water, limit: 400_000 });
    solved.set(key, r === null || r === false ? r : describeRoute(r));
  }
  return solved.get(key)!;
}

describe('levels on the grid', () => {
  it.each(LEVELS.map((l, i) => [i + 1, l] as const))('level %i: the scripted build reaches the door within the stock', (_, l) => {
    expect(planOnGrid(l)).toBe(true);
    for (const k of l.kinds) expect(l.plan.filter((s) => s.kind === k).length).toBe(l.stock[k]);
  });

  it('the search finds a way for a full crew (Ditch, Cave)', () => {
    for (const i of [1, 2]) expect(solve(i, handsOf(i, 2))).toEqual(expect.any(String));
  }, 60_000);

  // Every crew size needs every kind: the crew without one kind's holders has no way.
  it.each(LEVELS.map((l, i) => [i + 1, l] as const))('level %i: no crew of 2, 3 or 4 gets there without both kinds', (n, l) => {
    const i = n - 1;
    for (const size of [2, 3, 4]) {
      const hands = handsOf(i, size);
      for (const k of l.kinds) {
        const rest = hands.filter((h) => !h[k]);
        expect(solve(i, rest), `crew of ${size} without ${k}`).toBe(false);
      }
    }
  }, 120_000);

  // When a kind is split between two holders (crews of 3 and 4), both must
  // place: the crew without any one member's blocks has no way. (Without them
  // altogether is the stronger test: a member placing nothing cannot help
  // anyone else, since bodies pass through each other.)
  it.each(LEVELS.map((l, i) => [i + 1, l] as const))('level %i: in a crew of 3 or 4, every holder must place', (n) => {
    const i = n - 1;
    for (const size of [3, 4]) {
      const hands = handsOf(i, size);
      for (let m = 0; m < size; m += 1) {
        expect(solve(i, hands.filter((_, k) => k !== m)), `crew of ${size} without member ${m + 1}'s ${JSON.stringify(hands[m])}`).toBe(false);
      }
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
