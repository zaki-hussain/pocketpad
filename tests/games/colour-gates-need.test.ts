// Needs-every-member search over every version of Leapfrog, Lift and Trapdoors,
// and the left-alone search over every level.
// The search itself is client/src/games/colour-gates/search.ts; the levels are
// split over two files so two test workers share the load.

import { describe, expect, it } from 'vitest';

import { LEVELS } from '../../client/src/games/colour-gates/levels.ts';
import { HINTS, alone, needs } from '../../client/src/games/colour-gates/search.ts';

const SIZES = [2, 3, 4] as const;
const NAMES = ['Leapfrog', 'Lift', 'Trapdoors'];

describe('Colour Gates: every member must hold the way open for someone', () => {
  LEVELS.forEach((set, levelIndex) => {
    if (!NAMES.includes(set.name)) return;
    for (const size of SIZES) {
      it(`${set.name} for ${size}`, () => {
        for (let m = 1; m <= size; m += 1) {
          const need = needs(levelIndex, size, m, HINTS[set.name]?.[size]?.[m]);
          if (process.env['CG_NEED_LOG']) console.log(`${set.name} ${size}, without p${m}:\n  ${need.log.join('\n  ')}`);
          expect(need.needed, `${set.name} for ${size} can be finished without p${m} ever helping:\n  ${need.log.join('\n  ')}`).toBe(true);
        }
      }, 300_000);
    }
  });
});

describe('Colour Gates: a member left alone can still finish', () => {
  LEVELS.forEach((set, levelIndex) => {
    for (const size of SIZES) {
      it(`${set.name} for ${size}`, () => {
        for (let k = 1; k <= size; k += 1) {
          const r = alone(levelIndex, size, k);
          expect(r.found, `p${k} alone in ${set.name} for ${size}: ${r.exhausted ? 'stuck' : 'gave up'} after ${r.nodes} places`).toBe(true);
        }
      }, 120_000);
    }
  });
});
