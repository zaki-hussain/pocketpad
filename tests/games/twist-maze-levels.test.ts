// Twist Maze's levels: every map is well formed, escapable for its team size,
// never escapable without every seat's turns, and its solution plays through the
// real rules in good time with nobody ever inside a wall.

import { describe, expect, it } from 'vitest';

import { LEVELS } from '../../client/src/games/twist-maze/levels.ts';
import type { TeamSize } from '../../client/src/games/twist-maze/levels.ts';
import { GATE, layoutFor } from '../../client/src/games/twist-maze/maze.ts';
import { playSolution, solve } from '../../client/src/games/twist-maze/solver.ts';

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

      it(`${name}: escapable, never without every seat, and played through in time`, () => {
        const layout = layoutFor(level, size);
        const solution = solve(layout);
        expect(solution, 'no way out').not.toBeNull();
        for (let seat = 0; seat < size; seat++) {
          expect(solve(layout, { banned: seat }), `escapable without seat ${seat + 1} turning`).toBeNull();
        }
        const run = playSolution(layout, solution!);
        expect(run.why ?? 'ok').toBe('ok');
        expect(run.inWall).toBe(0);
        // A scripted player knows the answer; people need room to work it out.
        expect(run.ms).toBeLessThan(level.seconds * 1000 * 0.5);
        const turns = solution!.steps.map((s) => `${s.by + 1}${layout.plates[s.plate]!.id}`).join(' ');
        report.push(`${name}: ${solution!.steps.length} turns [${turns}], scripted ${(run.ms / 1000).toFixed(1)} s of ${level.seconds}`);
      });
    }
  }

  it('prints the solutions', () => {
    console.log(report.join('\n'));
  });
});
