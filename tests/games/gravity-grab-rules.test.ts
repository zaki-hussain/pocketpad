// Gravity Grab's rules and arenas, without the platform kit or the SDK:
// grabs, credit, hearts, saves, points, placements, awards, the crumbling
// ends, spawns, and the shape of every arena.

import { describe, expect, it } from 'vitest';

import { ARENAS, ARENA_ASPECT, ARENA_LEGEND, DRIFT_DECK, GAP_YARD, LARGE_FROM, SPIKE_MILL, arenaFor } from '../../client/src/games/gravity-grab/arenas.ts';
import {
  BACK_MS,
  CRUMBLE_EVERY_MS,
  CRUMBLE_FROM_MS,
  CRUMBLE_KEEP,
  DIZZY_MS,
  DROP_POINTS,
  FLIP_REST_MS,
  HEARTS,
  Match,
  ROUND_MS,
  SAFE_MS,
  WIN_POINTS,
  crumbleColumns,
  crumbleDue,
  crumblePlan,
  crumbleSteps,
  farthestSpot,
  spreadPairs,
  startSpots,
  surfaceSpots,
} from '../../client/src/games/gravity-grab/rules.ts';
import type { Spot, Way } from '../../client/src/games/gravity-grab/rules.ts';

// ---------------------------------------------------------------------------
// Arenas
// ---------------------------------------------------------------------------

const TILE = 64;
const MIRROR: Record<string, string> = { '^': 'v', v: '^', A: 'B', B: 'A', a: 'b', b: 'a' };
const MOVERS = new Set(['A', 'B', 'a', 'b']);
const sources = ARENAS.flatMap((a) => [
  { name: `${a.name} small`, grid: a.small.grid, large: false },
  { name: `${a.name} large`, grid: a.large.grid, large: true },
]);
const at = (grid: readonly string[], col: number, row: number): string => grid[row]![col]!;
/** A cell as the static level has it: movers are things over empty cells. */
const still = (grid: readonly string[], col: number, row: number): string => {
  const ch = at(grid, col, row);
  return MOVERS.has(ch) || ch === 'S' ? '.' : ch;
};
const spawnsOf = (grid: readonly string[]): Spot[] => {
  const spots: Spot[] = [];
  grid.forEach((line, row) => [...line].forEach((ch, col) => ch === 'S' && spots.push({ x: (col + 0.5) * TILE, y: (row + 0.5) * TILE, way: row <= 1 ? 'up' : 'down' })));
  return spots;
};

describe('Gravity Grab arenas', () => {
  it('come in a small and a large size, walled at the sides, floor and ceiling at the ends', () => {
    for (const s of sources) {
      const [cols, rows] = s.large ? [32, 16] : [24, 12];
      expect(cols / rows, s.name).toBe(ARENA_ASPECT);
      expect(s.grid, s.name).toHaveLength(rows);
      for (const line of s.grid) expect(line, s.name).toHaveLength(cols);
      for (let row = 0; row < rows; row++) {
        expect(at(s.grid, 0, row), s.name).toBe('#');
        expect(at(s.grid, cols - 1, row), s.name).toBe('#');
      }
      for (const line of s.grid) for (const ch of line) expect('#.^vSABab', `${s.name}: '${ch}'`).toContain(ch);
    }
  });

  it('are the same turned 180 degrees, so floor and ceiling are equally fair', () => {
    for (const s of sources) {
      const turned = s.grid
        .slice()
        .reverse()
        .map((line) => [...line].reverse().map((ch) => MIRROR[ch] ?? ch).join(''));
      expect(turned, s.name).toEqual([...s.grid]);
    }
  });

  it('have gaps in the floor and ceiling at least two tiles wide', () => {
    for (const s of sources) {
      for (const row of [0, s.grid.length - 1]) {
        const runs = s.grid[row]!.slice(1, -1).match(/\.+/g) ?? [];
        expect(runs.length, s.name).toBeGreaterThan(0);
        for (const run of runs) expect(run.length, s.name).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('have spawns in partner pairs on the floor and the ceiling, enough for the size', () => {
    for (const s of sources) {
      const rows = s.grid.length;
      const spawns = spawnsOf(s.grid);
      const floor = spawns.filter((p) => p.way === 'down');
      const ceiling = spawns.filter((p) => p.way === 'up');
      expect(floor.length, s.name).toBe(ceiling.length);
      expect(floor.length, s.name).toBeGreaterThanOrEqual(s.large ? 6 : 3);
      // Only on the rows next to the floor and the ceiling, standing on ground.
      for (const p of spawns) {
        const row = Math.floor(p.y / TILE);
        const col = Math.floor(p.x / TILE);
        expect([1, rows - 2], s.name).toContain(row);
        expect(at(s.grid, col, row === 1 ? 0 : rows - 1), s.name).toBe('#');
      }
    }
  });

  it('never spawn anyone where one flip, or a step, ends in spikes or the void', () => {
    for (const s of sources) {
      const rows = s.grid.length;
      for (const p of spawnsOf(s.grid)) {
        const col = Math.floor(p.x / TILE);
        const row = Math.floor(p.y / TILE);
        const step = p.way === 'down' ? -1 : 1;
        // Flipping: the first thing across must be solid ground.
        let r = row + step;
        while (r > 0 && r < rows - 1 && still(s.grid, col, r) === '.') r += step;
        expect(still(s.grid, col, r), `${s.name} spawn at ${col},${row}`).toBe('#');
        // Standing: no spikes beside the spawn.
        for (const c of [col - 1, col + 1]) expect('^v', `${s.name} spawn at ${col},${row}`).not.toContain(still(s.grid, c, row));
      }
    }
  });

  it('keep the movers clear of walls and blocks along their whole track', () => {
    for (const s of [DRIFT_DECK.small, DRIFT_DECK.large]) {
      s.grid.forEach((line, row) => {
        [...line].forEach((ch, col) => {
          if (!MOVERS.has(ch)) return;
          const dx = Number((ARENA_LEGEND[ch] as { props: { dx: number } }).props.dx);
          for (let c = Math.min(col, col + dx); c <= Math.max(col, col + dx); c++) {
            expect(c, s.name).toBeGreaterThan(1);
            expect(still(s.grid, c, row), `${s.name} ${ch} at ${col},${row}`).toBe('.');
          }
        });
      });
    }
  });

  it('are played in order, the big one from seven players', () => {
    expect([1, 2, 3].map((r) => arenaFor(r, 4).arena)).toEqual([GAP_YARD, SPIKE_MILL, DRIFT_DECK]);
    expect(arenaFor(1, LARGE_FROM - 1)).toMatchObject({ large: false, source: GAP_YARD.small });
    expect(arenaFor(1, LARGE_FROM)).toMatchObject({ large: true, source: GAP_YARD.large });
    expect(arenaFor(2, 12).source).toBe(SPIKE_MILL.large);
  });

  it('start two players on partner spots, and spread bigger groups along floor and ceiling', () => {
    for (const s of sources) {
      const cols = s.grid[0]!.length;
      const rows = s.grid.length;
      const spawns = spawnsOf(s.grid);
      const floor = spawns.filter((p) => p.way === 'down');
      const ceiling = spawns.filter((p) => p.way === 'up');
      const two = startSpots(2, floor, ceiling);
      expect(two.map((p) => p.way)).toEqual(['down', 'up']);
      expect(two[0]!.x + two[1]!.x, s.name).toBe(cols * TILE);
      expect(two[0]!.y + two[1]!.y, s.name).toBe(rows * TILE);
      const most = s.large ? 12 : LARGE_FROM - 1;
      const spots = startSpots(most, floor, ceiling);
      expect(spots).toHaveLength(most);
      expect(new Set(spots.map((p) => `${p.x},${p.y}`)).size, s.name).toBe(Math.min(most, spawns.length));
    }
  });
});

describe('Gravity Grab spawns', () => {
  it('spread the pairs evenly', () => {
    expect(spreadPairs(2, 4)).toEqual([2]);
    expect(spreadPairs(4, 4)).toEqual([1, 3]);
    expect(spreadPairs(5, 4)).toEqual([0, 2, 3]);
    expect(spreadPairs(12, 6)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(spreadPairs(7, 6)).toEqual([0, 2, 3, 5]);
    expect(spreadPairs(20, 3)).toEqual([0, 1, 2]);
  });

  it('come back on solid ground with room either side, as far from rivals as can be', () => {
    const grid = ['#..####', '#.....#', '#.....#', '#.^...#', '##.####'];
    const nameAt = (col: number, row: number): string => ({ '#': 'ground', '.': 'empty', '^': 'spikes' })[grid[row]![col]!] ?? 'invisible';
    const spots = surfaceSpots(7, 5, TILE, nameAt);
    // Floor: col 4 only (col 2 is a gap, col 3 has spikes beside it). Ceiling: col 4 only (cols 1-2 open).
    expect(spots).toEqual([
      { x: 4.5 * TILE, y: 3.5 * TILE, way: 'down' },
      { x: 4.5 * TILE, y: 1.5 * TILE, way: 'up' },
    ]);
    const choice = [
      { x: 0, y: 0, way: 'down' as Way },
      { x: 500, y: 0, way: 'down' as Way },
      { x: 1000, y: 0, way: 'up' as Way },
    ];
    expect(farthestSpot(choice, [{ x: 100, y: 0 }])).toBe(2);
    expect(farthestSpot(choice, [{ x: 0, y: 0 }, { x: 1000, y: 0 }])).toBe(1);
    expect(farthestSpot([], [])).toBe(-1);
  });
});

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

/** A tiny stand-in for the world: who is which way up, and who touches whom. */
function scene(ids: string[]) {
  const way = new Map<string, Way>(ids.map((id) => [id, 'down']));
  const touching = new Map<string, Set<string>>(ids.map((id) => [id, new Set<string>()]));
  return {
    way,
    wayOf: (id: string): Way => way.get(id)!,
    near: (id: string): string[] => [...(touching.get(id) ?? [])],
    touch(a: string, b: string): void {
      touching.get(a)!.add(b);
      touching.get(b)!.add(a);
    },
    apply(results: { by: string; to: Way; grabbed: string[] }[]): void {
      for (const r of results) for (const id of [r.by, ...r.grabbed]) way.set(id, r.to);
    },
  };
}

describe('Gravity Grab rules', () => {
  it('flips the flipper and everyone touching them, then rests', () => {
    const m = new Match(['a', 'b', 'c']);
    const s = scene(['a', 'b', 'c']);
    s.touch('a', 'b');
    const results = m.flip(['a'], 1000, s.wayOf, s.near);
    expect(results).toEqual([{ by: 'a', to: 'up', grabbed: ['b'] }]);
    s.apply(results);
    expect(m.get('b')!.tag).toMatchObject({ by: 'a' });
    expect(m.canFlip('a', 1000 + FLIP_REST_MS - 1)).toBe(false);
    expect(m.canFlip('a', 1000 + FLIP_REST_MS)).toBe(true);
    // The grabbed rival is dizzy for a moment, then can flip back.
    expect(m.canFlip('b', 1000 + DIZZY_MS - 1)).toBe(false);
    expect(m.canFlip('b', 1000 + DIZZY_MS)).toBe(true);
    expect(m.canFlip('c', 1000)).toBe(true);
  });

  it('locks Flip until the later of a player\'s own rest and their dizziness', () => {
    const m = new Match(['a', 'b']);
    const way = (): Way => 'down';
    m.flip(['b'], 0, way, () => []);
    expect(m.lockedUntil('b')).toBe(FLIP_REST_MS);
    // a grabs b 200 ms into b's rest: b's rest still runs longer than the dizziness.
    m.flip(['a'], 200, way, () => ['b']);
    expect(m.get('b')!.tag?.by).toBe('a');
    expect(m.lockedUntil('b')).toBe(FLIP_REST_MS);
    expect(m.canFlip('b', FLIP_REST_MS - 1)).toBe(false);
    expect(m.canFlip('b', FLIP_REST_MS)).toBe(true);
    // Grabbed when rested: dizziness decides.
    const n = new Match(['a', 'b']);
    n.flip(['a'], 5000, way, () => ['b']);
    expect(n.lockedUntil('b')).toBe(5000 + DIZZY_MS);
  });

  it('ignores presses while resting or dizzy, and repeats in one step', () => {
    const m = new Match(['a', 'b']);
    const s = scene(['a', 'b']);
    expect(m.flip(['a', 'a'], 0, s.wayOf, s.near)).toHaveLength(1);
    expect(m.flip(['a'], 500, s.wayOf, s.near)).toEqual([]);
  });

  it('takes along only rivals falling the other way, not ones already going its way', () => {
    const m = new Match(['a', 'b']);
    const s = scene(['a', 'b']);
    s.touch('a', 'b');
    s.way.set('b', 'up');
    expect(m.flip(['a'], 0, s.wayOf, s.near)).toEqual([{ by: 'a', to: 'up', grabbed: [] }]);
    expect(m.get('b')!.tag).toBeNull();
  });

  it('lets two touching flippers flip only themselves', () => {
    const m = new Match(['a', 'b', 'c']);
    const s = scene(['a', 'b', 'c']);
    s.touch('a', 'b');
    s.touch('b', 'c');
    const results = m.flip(['a', 'b'], 0, s.wayOf, s.near);
    expect(results).toEqual([
      { by: 'a', to: 'up', grabbed: [] },
      { by: 'b', to: 'up', grabbed: ['c'] },
    ]);
  });

  it('gives a rival touching two flippers to the first who pressed', () => {
    const m = new Match(['a', 'b', 'c']);
    const s = scene(['a', 'b', 'c']);
    s.touch('a', 'c');
    s.touch('b', 'c');
    const results = m.flip(['b', 'a'], 0, s.wayOf, s.near);
    expect(results.find((r) => r.by === 'b')!.grabbed).toEqual(['c']);
    expect(results.find((r) => r.by === 'a')!.grabbed).toEqual([]);
  });

  it('cannot grab someone just back in the arena, nor someone waiting to come back', () => {
    const m = new Match(['a', 'b', 'c']);
    const s = scene(['a', 'b', 'c']);
    s.touch('a', 'b');
    s.touch('a', 'c');
    m.drop('b', 0);
    m.drop('c', 0);
    m.back('b', BACK_MS);
    expect(m.flip(['a'], BACK_MS, s.wayOf, s.near)[0]!.grabbed).toEqual([]);
    expect(m.flip(['a'], BACK_MS + SAFE_MS + FLIP_REST_MS, s.wayOf, s.near)[0]!.grabbed).toEqual(['b']);
  });

  it('credits a drop to the grabber until the rival lands, and no one for an own fall', () => {
    const m = new Match(['a', 'b']);
    const s = scene(['a', 'b']);
    s.touch('a', 'b');
    s.apply(m.flip(['a'], 0, s.wayOf, s.near));
    expect(m.drop('b', 600)).toMatchObject({ by: 'a', out: false });
    expect(m.get('a')).toMatchObject({ points: DROP_POINTS, drops: 1 });
    expect(m.get('b')!.hearts).toBe(HEARTS - 1);

    m.back('b', 600 + BACK_MS);
    s.apply(m.flip(['a'], 600 + BACK_MS + SAFE_MS, s.wayOf, s.near));
    expect(m.landed('b')).toBeNull();
    expect(m.drop('b', 5000)).toMatchObject({ by: null });
    expect(m.get('a')!.points).toBe(DROP_POINTS);
  });

  it('counts a save when a grabbed player flips back and lands', () => {
    const m = new Match(['a', 'b']);
    const s = scene(['a', 'b']);
    s.touch('a', 'b');
    s.apply(m.flip(['a'], 0, s.wayOf, s.near));
    expect(m.flip(['b'], DIZZY_MS, s.wayOf, s.near)).toHaveLength(1);
    expect(m.landed('b')).toBe('save');
    expect(m.get('b')!.saves).toBe(1);
    // Grabbed and landing without flipping back is no save.
    s.apply(m.flip(['a'], 2 * FLIP_REST_MS, s.wayOf, s.near));
    expect(m.landed('b')).toBeNull();
    expect(m.get('b')!.saves).toBe(1);
  });

  it('keeps the grabber\'s credit when a save attempt still ends in a drop', () => {
    const m = new Match(['a', 'b']);
    const s = scene(['a', 'b']);
    s.touch('a', 'b');
    s.apply(m.flip(['a'], 0, s.wayOf, s.near));
    m.flip(['b'], DIZZY_MS, s.wayOf, s.near);
    expect(m.drop('b', 900)).toMatchObject({ by: 'a' });
  });

  it('measures the biggest grab as rivals dropped by one flip', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const m = new Match(ids);
    const s = scene(ids);
    for (const id of ['b', 'c', 'd']) s.touch('a', id);
    expect(m.flip(['a'], 0, s.wayOf, s.near)[0]!.grabbed).toEqual(['b', 'c', 'd']);
    m.drop('b', 700);
    m.drop('c', 710);
    m.landed('d');
    expect(m.get('a')).toMatchObject({ drops: 2, bestGrab: 2 });
  });

  it('puts a player out on their last heart, and shares the place with anyone out in the same step', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const m = new Match(ids);
    let now = 0;
    const dropOnce = (id: string) => {
      const r = m.drop(id, now);
      now += 10;
      m.back(id, now);
      return r;
    };
    dropOnce('d');
    dropOnce('d');
    expect(m.drop('d', 100)).toMatchObject({ out: true, place: 4, shared: [] });
    expect(m.drop('d', 200)).toBeNull();
    for (const id of ['b', 'c']) {
      dropOnce(id);
      dropOnce(id);
    }
    expect(m.drop('b', 500)).toMatchObject({ out: true, place: 3 });
    expect(m.drop('c', 500)).toMatchObject({ out: true, place: 2, shared: ['b'] });
    expect(m.get('b')!.place).toBe(2);
    expect(m.roundResult(1000)).toEqual({ winners: ['a'] });
  });

  it('brings dropped players back after a moment, safe for a moment more', () => {
    const m = new Match(['a', 'b']);
    m.drop('b', 1000);
    expect(m.inPlay('b')).toBe(false);
    expect(m.dueBack(1000 + BACK_MS - 1)).toEqual([]);
    expect(m.dueBack(1000 + BACK_MS)).toEqual(['b']);
    m.back('b', 1000 + BACK_MS);
    expect(m.inPlay('b')).toBe(true);
    expect(m.grabbable('b', 1000 + BACK_MS + SAFE_MS - 1)).toBe(false);
    expect(m.grabbable('b', 1000 + BACK_MS + SAFE_MS)).toBe(true);
  });

  it('ends a round on the last one standing, a draw, or the clock', () => {
    const m = new Match(['a', 'b', 'c']);
    expect(m.roundResult(1000)).toBeNull();
    expect(m.roundResult(ROUND_MS)).toEqual({ winners: ['a', 'b', 'c'] });
    for (const f of m.fighters.values()) f.out = true;
    expect(m.roundResult(2000)).toEqual({ winners: [] });
    m.startRound();
    expect(m.standing()).toHaveLength(3);
    expect(m.get('a')).toMatchObject({ hearts: HEARTS, out: false, tag: null });
  });

  it('drops a kicked grabber\'s claim', () => {
    const m = new Match(['a', 'b', 'c']);
    const s = scene(['a', 'b', 'c']);
    s.touch('a', 'b');
    s.apply(m.flip(['a'], 0, s.wayOf, s.near));
    m.remove('a');
    expect(m.get('b')!.tag).toBeNull();
    expect(m.drop('b', 500)).toMatchObject({ by: null });
    expect(m.roundResult(600)).toBeNull();
  });

  it('places by points, then round wins, then drops, sharing full ties', () => {
    const m = new Match(['a', 'b', 'c', 'd', 'e']);
    const set = (id: string, points: number, wins: number, drops: number) => Object.assign(m.get(id)!, { points, wins, drops });
    set('a', 5, 1, 2);
    set('b', 5, 0, 5);
    set('c', 7, 0, 7);
    set('d', 5, 1, 2);
    set('e', 0, 0, 0);
    expect(m.placements()).toEqual([['c'], ['a', 'd'], ['b'], ['e']]);
    m.winRound(['e']);
    expect(m.get('e')).toMatchObject({ points: WIN_POINTS, wins: 1, place: 1 });
  });

  it('gives only earned awards', () => {
    const m = new Match(['a', 'b']);
    expect(m.awards()).toEqual([]);
    Object.assign(m.get('a')!, { drops: 3, bestGrab: 1, saves: 0 });
    Object.assign(m.get('b')!, { drops: 1, bestGrab: 2, saves: 2 });
    expect(m.awards()).toEqual([
      { playerId: 'a', title: 'Most drops', value: '3' },
      { playerId: 'b', title: 'Biggest grab', value: '2' },
      { playerId: 'b', title: 'Most saves', value: '2' },
    ]);
  });

  it('carries the game totals through a checkpoint', () => {
    const m = new Match(['a', 'b']);
    Object.assign(m.get('a')!, { points: 4, wins: 1, drops: 1, saves: 2, bestGrab: 1 });
    const again = new Match(['a', 'b'], m.totals());
    expect(again.get('a')).toMatchObject({ points: 4, wins: 1, drops: 1, saves: 2, bestGrab: 1, hearts: HEARTS });
    expect(again.get('b')!.points).toBe(0);
  });
});

describe('Gravity Grab crumbling ends', () => {
  it('takes one column at each end per step, keeping the middle', () => {
    expect(crumbleSteps(24)).toBe(9);
    expect(crumbleSteps(32)).toBe(13);
    expect(crumbleColumns(0, 24)).toEqual([1, 22]);
    expect(crumbleColumns(8, 24)).toEqual([9, 14]);
    expect(crumbleColumns(9, 24)).toEqual([]);
    for (const cols of [24, 32]) {
      const gone = new Set<number>();
      for (let n = 0; n < crumbleSteps(cols); n++) for (const c of crumbleColumns(n, cols)) gone.add(c);
      expect(cols - 2 - gone.size).toBe(CRUMBLE_KEEP);
    }
  });

  it('starts at 40 seconds and finishes before the round clock runs out', () => {
    const small = crumbleSteps(24);
    const large = crumbleSteps(32);
    expect(crumbleDue(CRUMBLE_FROM_MS - 1, CRUMBLE_EVERY_MS.small, small)).toBe(0);
    expect(crumbleDue(CRUMBLE_FROM_MS, CRUMBLE_EVERY_MS.small, small)).toBe(1);
    expect(crumbleDue(CRUMBLE_FROM_MS + CRUMBLE_EVERY_MS.small, CRUMBLE_EVERY_MS.small, small)).toBe(2);
    expect(crumbleDue(ROUND_MS - 1, CRUMBLE_EVERY_MS.small, small)).toBe(small);
    expect(crumbleDue(ROUND_MS - 1, CRUMBLE_EVERY_MS.large, large)).toBe(large);
    // And not long before it either: the squeeze lasts most of the minute.
    expect(crumbleDue(ROUND_MS - 15_000, CRUMBLE_EVERY_MS.small, small)).toBeLessThan(small);
    expect(crumbleDue(ROUND_MS - 15_000, CRUMBLE_EVERY_MS.large, large)).toBeLessThan(large);
  });

  it('skips steps with nothing to crumble, so the first one always shows', () => {
    for (const source of sources) {
      const cols = source.grid[0]!.length;
      const edges = [source.grid[0]!, source.grid[source.grid.length - 1]!];
      const holds = (col: number): boolean => edges.some((row) => row[col] === '#');
      const plan = crumblePlan(cols, holds);
      expect(plan.length, source.name).toBeGreaterThan(0);
      for (const step of plan) expect(step.some(holds), source.name).toBe(true);
      // Every column that would crumble and holds ground still does.
      const planned = new Set(plan.flat());
      for (let n = 0; n < crumbleSteps(cols); n++) for (const col of crumbleColumns(n, cols)) if (holds(col)) expect(planned.has(col), source.name).toBe(true);
    }
    // Spike Mill's ends are gaps two columns wide: its first step takes the third column in.
    const mill = SPIKE_MILL.small.grid;
    expect(crumblePlan(24, (col) => mill[0]![col] === '#' || mill[11]![col] === '#')[0]).toEqual([3, 20]);
  });
});
