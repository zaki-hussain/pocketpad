// Needs-every-member search over every version of Trapdoors and Tower, and the
// roofed trapdoors' margin.
// The search itself is client/src/games/colour-gates/search.ts; the levels are
// split over two files so two test workers share the load.

import { describe, expect, it } from 'vitest';

import { LEVELS } from '../../client/src/games/colour-gates/levels.ts';
import { HINTS, furthestOver, needs, roofedStretches } from '../../client/src/games/colour-gates/search.ts';
import { TILE } from '../../client/src/games/_platform-kit/index.ts';

const SIZES = [2, 3, 4] as const;
const NAMES = ['Trapdoors', 'Tower'];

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

// A roofed stretch of trapdoor is too wide to cross without dropping, with
// room to spare: a change to the jump that gets near crossing one fails here.
describe('Colour Gates: a roofed trapdoor cannot be jumped', () => {
  const MARGIN = 8;
  LEVELS.forEach((set, levelIndex) => {
    for (const size of SIZES) {
      const stretches = roofedStretches(levelIndex, size);
      if (stretches.length === 0) continue;
      it(`${set.name} for ${size}`, () => {
        for (const st of stretches) {
          const best = furthestOver(levelIndex, size, st);
          const width = (st.to - st.from + 1) * TILE;
          expect(best.px, `p${st.k} over cols ${st.from}-${st.to} got ${best.px.toFixed(1)} of ${width} px (${best.how})`).toBeLessThan(width - MARGIN);
        }
      }, 120_000);
    }
  });
});

