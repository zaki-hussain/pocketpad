// Twist Maze's levels: every map is well formed, escapable for its team size,
// and its solution plays through the real rules in good time with nobody ever
// inside a wall.
//
// And no level can be finished by one player while the rest watch. Two
// searches over every level, team size and seat, both over-approximating what
// people can do (a presser riding their own plate may walk about on it during
// the wind-up), and both must run out of states with no way out:
//   - Nobody watches: seat s never presses, every other plate is open to
//     anyone (as when its owner sleeps), everyone walks wherever helps. So the
//     rest cannot stand still, idle or sleep while one player turns everything.
//   - Nobody goes alone: only seat s is in the maze (the rest asleep or kicked,
//     so the gate does not wait for them) and every switch is open to it.
// A fuzz on the real rules then plays a lone walker at random (walking about
// on a plate during the wind-up, standing across rims) and checks it never
// reaches a state the search did not.

import { describe, expect, it } from 'vitest';

import { LEVELS } from '../../client/src/games/twist-maze/levels.ts';
import type { TeamSize } from '../../client/src/games/twist-maze/levels.ts';
import { GATE, Maze, layoutFor } from '../../client/src/games/twist-maze/maze.ts';
import type { Layout, Walker } from '../../client/src/games/twist-maze/maze.ts';
import { mazeGraph, overlapsWall, playSolution, search, solve, stateKey } from '../../client/src/games/twist-maze/solver.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';

const SIZES: TeamSize[] = [2, 3, 4];
const report: string[] = [];

describe('Twist Maze levels', () => {
  it('has six levels with clocks of two minutes at most', () => {
    expect(LEVELS).toHaveLength(6);
    for (const level of LEVELS) {
      expect(level.seconds).toBeGreaterThanOrEqual(45);
      expect(level.seconds).toBeLessThanOrEqual(120);
    }
  });

  for (const [li, level] of LEVELS.entries()) {
    for (const size of SIZES) {
      const name = `level ${li + 1} (${level.name}) for ${size}`;

      it(`${name}: a sound map with a start per seat, a gate, and a plate for every seat`, () => {
        const layout = layoutFor(level, size);
        expect(layout.starts).toHaveLength(size);
        expect(layout.cells.some((v) => v === GATE)).toBe(true);
        expect(layout.cols).toBeLessThanOrEqual(15);
        expect(layout.rows).toBeLessThanOrEqual(11);
        for (let seat = 0; seat < size; seat++) expect(layout.plates.some((p) => p.owner === seat)).toBe(true);
        for (const p of layout.plates) {
          expect(p.owner).toBeLessThan(size);
          expect(layout.switches.filter((s) => layout.plates[s.plate] === p).length).toBeGreaterThan(0);
        }
      });

      it(`${name}: escapable, and played through in time`, () => {
        const layout = layoutFor(level, size);
        const solution = solve(layout);
        expect(solution, 'no way out').not.toBeNull();
        const run = playSolution(layout, solution!);
        expect(run.why ?? 'ok').toBe('ok');
        expect(run.inWall).toBe(0);
        // A scripted player knows the answer; people need room to work it out.
        expect(run.ms).toBeLessThan(level.seconds * 1000 * 0.5);
        const turns = solution!.steps.map((s) => `${s.by + 1}${layout.plates[s.plate]!.id}`).join(' ');
        report.push(`${name}: ${solution!.steps.length} turns [${turns}], scripted ${(run.ms / 1000).toFixed(1)} s of ${level.seconds}`);
      });

      it(`${name}: nobody watches: every seat's own plates are needed, even with all the others open to anyone`, () => {
        const layout = layoutFor(level, size);
        for (let seat = 0; seat < size; seat++) {
          const result = search(layout, { full: true, may: (p) => layout.plates[p]!.owner !== seat, maxStates: 2_000_000 });
          const way = result.solution?.steps.map((s) => `${s.by + 1}${layout.plates[s.plate]!.id}`).join(' ');
          expect(result.solution, `escapable while seat ${seat + 1} watches: ${way}`).toBeNull();
          expect(result.exhausted, `gave up on seat ${seat + 1} after ${result.explored} states`).toBe(true);
        }
      });

      it(`${name}: nobody goes alone: one player with every switch cannot get out`, () => {
        const layout = layoutFor(level, size);
        for (let seat = 0; seat < size; seat++) {
          const result = search(layout, { full: true, seats: [seat], may: () => true });
          const way = result.solution?.steps.map((s) => `${layout.plates[s.plate]!.id}`).join(' ');
          expect(result.solution, `seat ${seat + 1} alone gets out: ${way}`).toBeNull();
          expect(result.exhausted).toBe(true);
        }
      });
    }
  }

  it('prints the solutions', () => {
    console.log(report.join('\n'));
  });
});

// ---------------------------------------------------------------------------
// The fuzz: a lone walker on the real rules stays inside what the search found
// ---------------------------------------------------------------------------

const STEP = 1000 / 60;

/** Tiles from the walker's tile to the goal tile, walking round what is wall for it, or null. */
function route(maze: Maze, w: Walker, goal: number): number[] | null {
  const cols = maze.cols;
  const from = Math.floor(w.y) * cols + Math.floor(w.x);
  const prev = new Map<number, number>([[from, -1]]);
  const queue = [from];
  for (let h = 0; h < queue.length; h++) {
    const i = queue[h]!;
    if (i === goal) {
      const path: number[] = [];
      for (let k = i; k !== -1; k = prev.get(k)!) path.unshift(k);
      return path.slice(1);
    }
    const c = i % cols;
    const r = Math.floor(i / cols);
    for (const [dc, dr] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const k = (r + dr) * cols + c + dc;
      if (prev.has(k) || maze.solidFor(w, c + dc, r + dr)) continue;
      prev.set(k, i);
      queue.push(k);
    }
  }
  return null;
}

/** Plays `actions` random goals for one seat alone on the real rules; returns the states it settled in. */
function fuzzAlone(layout: Layout, seat: number, seed: number, actions: number): { states: string[]; inWall: number; gate: boolean } {
  const maze = new Maze(layout);
  maze.walkers.forEach((w) => (w.gone = w.seat !== seat));
  const w = maze.walkers[seat]!;
  const graph = mazeGraph(layout);
  const random = createRandom(seed);
  const cols = maze.cols;
  let now = 0;
  let inWall = 0;
  let gate = false;
  const states: string[] = [];
  const tick = (sx: number, sy: number): void => {
    now += STEP;
    maze.step(now);
    maze.move(w, sx, sy, STEP / 1000);
    if (!(w.riding >= 0 && maze.plates[w.riding]!.state === 'turn') && overlapsWall(maze, w)) inWall += 1;
    if (maze.inGate(w)) gate = true;
  };
  /** Walks along a path, a little off centre so it crosses rims and corners askew. */
  const walk = (path: number[], wobble: number, limit = 600): void => {
    for (let k = 0; k < limit && path.length > 0; k++) {
      const i = path[0]!;
      const dx = (i % cols) + 0.5 + wobble - w.x;
      const dy = Math.floor(i / cols) + 0.5 - wobble - w.y;
      const d = Math.hypot(dx, dy);
      if (d < 0.08) {
        path.shift();
        continue;
      }
      tick(dx / d, dy / d);
    }
  };
  const settle = (): void => {
    for (let k = 0; k < 200 && maze.plates.some((p) => p.state !== 'idle' || p.readyAt > now); k++) tick(0, 0);
  };
  for (let a = 0; a < actions; a++) {
    const rots = maze.plates.map((p) => p.rot);
    const label = graph.rooms(rots);
    const here = label[Math.floor(w.y) * cols + Math.floor(w.x)]!;
    const room = graph.tilesOf(rots, here);
    const pads = layout.switches.map((_, s) => graph.switchAt(s, rots)).filter((i) => label[i] === here);
    const wobble = (random.next() - 0.5) * 0.36;
    if (pads.length > 0 && random.next() < 0.6) {
      const pad = pads[Math.floor(random.next() * pads.length)]!;
      walk(route(maze, w, pad) ?? [], 0);
      const plate = maze.press(w, now);
      if (plate && w.riding === plate.index) {
        // Sealed on the plate it turns: walk somewhere else on it before it moves.
        const on = room.filter((i) => graph.plateOf[i] === plate.index);
        const to = on[Math.floor(random.next() * on.length)]!;
        walk(route(maze, w, to) ?? [], wobble, Math.floor(400 / STEP));
      }
      settle();
    } else {
      // Somewhere in the room, perhaps stopping across a rim.
      const to = room[Math.floor(random.next() * room.length)]!;
      walk(route(maze, w, to) ?? [], wobble);
      if (random.next() < 0.3) for (let k = 0; k < 6; k++) tick(random.next() * 2 - 1, random.next() * 2 - 1);
    }
    const after = maze.plates.map((p) => p.rot);
    states.push(stateKey(after, [graph.rooms(after)[Math.floor(w.y) * cols + Math.floor(w.x)]!]));
  }
  return { states, inWall, gate };
}

describe('Twist Maze levels on the real rules', () => {
  for (const [li, level] of LEVELS.entries()) {
    it(`level ${li + 1} (${level.name}): a lone walker playing at random stays inside the search, and never gets out`, () => {
      for (const size of SIZES) {
        const layout = layoutFor(level, size);
        for (let seat = 0; seat < size; seat++) {
          const known = search(layout, { full: true, seats: [seat], may: () => true, keep: true }).states!;
          const run = fuzzAlone(layout, seat, 1000 * li + 10 * size + seat, 160);
          expect(run.gate, `seat ${seat + 1} of ${size} reached the gate alone`).toBe(false);
          expect(run.inWall).toBe(0);
          for (const state of run.states) expect(known.has(state), `seat ${seat + 1} of ${size} reached ${state}, which the search missed`).toBe(true);
        }
      }
    }, 60_000);
  }
});
