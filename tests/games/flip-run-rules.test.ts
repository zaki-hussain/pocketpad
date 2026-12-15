// Flip Run's rules and course data, without the platform kit's world: the
// screen's pace, runners' catch-up, the start line, tiers, scoring, and every
// section's shape. Stepping the sections in a world is in flip-run-sections.test.ts.

import { describe, expect, it } from 'vitest';

import { RUN_UP, columnsOf, gatesOf, mirrorGrid, pickColumns, pickCourse, pickSource } from '../../client/src/games/flip-run/course.ts';
import {
  BREATHER_EVERY,
  CATCH_UP,
  FASTER_AT_S,
  FRONT_X,
  KNOCK_BACK,
  KNOCK_MS,
  OPEN_ROWS,
  ROCK_ROWS,
  ROWS,
  START_GAP,
  START_SPEED,
  SPACER_S,
  START_SPREAD,
  TOP_SPEED,
  awardsFor,
  courseLength,
  frontAt,
  knockSpeed,
  outWord,
  placementsByPoints,
  runSpeed,
  screenDistance,
  screenSpeed,
  spacerAt,
  startOffsets,
  timeAtDistance,
  tiersAt,
} from '../../client/src/games/flip-run/rules.ts';
import { BREATHER, SECTIONS, plainGrid } from '../../client/src/games/flip-run/sections.ts';
import { TILE } from '../../client/src/games/_platform-kit/index.ts';
import { placeTags } from '../../client/src/games/flip-run/tags.ts';

describe('Flip Run: the pace', () => {
  it('speeds up from the start speed to the top speed and stays there', () => {
    expect(screenSpeed(0)).toBe(START_SPEED);
    expect(screenSpeed(10)).toBeGreaterThan(START_SPEED);
    expect(screenSpeed(1000)).toBe(TOP_SPEED);
  });

  it('measures the distance the speed covers', () => {
    let d = 0;
    const dt = 1 / 600;
    for (let t = 0; t < 90; t += dt) d += screenSpeed(t + dt / 2) * dt;
    expect(screenDistance(90)).toBeCloseTo(d, -1);
  });

  it('places the front line at the screen distance plus its stage x', () => {
    expect(frontAt(0)).toBe(FRONT_X);
    expect(frontAt(30)).toBe(FRONT_X + screenDistance(30));
  });

  it('runs a runner behind the front line faster, and one at it at the screen pace', () => {
    expect(runSpeed(500, FRONT_X - 400)).toBe(500 + CATCH_UP);
    expect(runSpeed(500, FRONT_X)).toBe(500);
    expect(runSpeed(500, FRONT_X + 50)).toBe(500);
    const near = runSpeed(500, FRONT_X - 10);
    expect(near).toBeGreaterThan(500);
    expect(near).toBeLessThan(500 + CATCH_UP);
  });

  it('knocks a runner back against the screen by the knock distance', () => {
    const relative = (knockSpeed(600) - 600) * (KNOCK_MS / 1000);
    expect(relative).toBeCloseTo(-KNOCK_BACK);
  });

  it('lines up any number of runners within the spread, spaced no wider than the gap', () => {
    expect(startOffsets(0)).toEqual([]);
    expect(startOffsets(1)).toEqual([0]);
    for (let n = 2; n <= 12; n++) {
      const offsets = startOffsets(n);
      expect(offsets).toHaveLength(n);
      expect(offsets[0]).toBe(0);
      expect(offsets.at(-1)!).toBeLessThanOrEqual(START_SPREAD + 1e-9);
      for (let i = 1; i < n; i++) {
        const gap = offsets[i]! - offsets[i - 1]!;
        expect(gap).toBeGreaterThan(0);
        expect(gap).toBeLessThanOrEqual(START_GAP + 1e-9);
      }
    }
  });

  it('has a word for each way out', () => {
    expect(outWord('fell')).toBe('Fell');
    expect(outWord('edge')).toBe('Left behind');
  });
});

describe('Flip Run: tiers along the course', () => {
  it('starts with tier 1 only, then mixes in harder tiers', () => {
    expect(tiersAt(frontAt(5)).map((t) => t.tier)).toEqual([1]);
    expect(tiersAt(frontAt(FASTER_AT_S[0] + 1)).map((t) => t.tier)).toEqual([1, 2]);
    expect(tiersAt(frontAt(FASTER_AT_S[1] + 1)).map((t) => t.tier)).toEqual([2, 3]);
  });
});

describe('Flip Run: scoring', () => {
  it('places by points, sharing a place on equal points', () => {
    const placements = placementsByPoints([
      { id: 'a', points: 10, seat: 0 },
      { id: 'b', points: 25, seat: 1 },
      { id: 'c', points: 10, seat: 2 },
      { id: 'd', points: 3, seat: 3 },
    ]);
    expect(placements).toEqual([['b'], ['a', 'c'], ['d']]);
  });

  it('gives only earned awards, and most flips only with company', () => {
    expect(awardsFor([{ id: 'a', seat: 0, gates: 0, flips: 0, closeCalls: 0 }])).toEqual([]);
    expect(awardsFor([{ id: 'a', seat: 0, gates: 4, flips: 9, closeCalls: 0 }])).toEqual([{ playerId: 'a', title: 'Most gates', value: '4' }]);
    const awards = awardsFor([
      { id: 'a', seat: 0, gates: 4, flips: 9, closeCalls: 0 },
      { id: 'b', seat: 1, gates: 7, flips: 12, closeCalls: 2 },
    ]);
    expect(awards).toEqual([
      { playerId: 'b', title: 'Most gates', value: '7' },
      { playerId: 'b', title: 'Most flips', value: '12' },
      { playerId: 'b', title: 'Close calls', value: '2' },
    ]);
  });
});

const KNOWN = new Set(['#', 'H', '^', 'v', '.', 'U', 'D']);
const SOLID = new Set(['#', 'H']);
const column = (grid: readonly string[], col: number): string => grid.map((row) => row[col]).join('');
const CLEAN = '#'.repeat(ROCK_ROWS) + '.'.repeat(OPEN_ROWS) + '#'.repeat(ROCK_ROWS);

describe('Flip Run: sections', () => {
  const all = [...SECTIONS, BREATHER, RUN_UP];

  it('has names, and enough sections in every tier', () => {
    const names = new Set(all.map((s) => s.name));
    expect(names.size).toBe(all.length);
    for (const tier of [1, 2, 3] as const) expect(SECTIONS.filter((s) => s.tier === tier).length).toBeGreaterThanOrEqual(5);
  });

  for (const section of all) {
    describe(section.name, () => {
      const { grid } = section;

      it('is the corridor\'s height, every row one length, in known characters', () => {
        expect(grid).toHaveLength(ROWS);
        for (const row of grid) {
          expect(row.length).toBe(grid[0]!.length);
          for (const c of row) expect(KNOWN.has(c), `'${c}' in ${section.name}`).toBe(true);
        }
      });

      it('starts and ends with three columns of plain corridor', () => {
        const cols = grid[0]!.length;
        for (const col of [0, 1, 2, cols - 3, cols - 2, cols - 1]) expect(column(grid, col), `column ${col}`).toBe(CLEAN);
      });

      it('has rock that is whole or gapped right through, and nothing in the rock but rock', () => {
        for (let col = 0; col < grid[0]!.length; col++) {
          const c = column(grid, col);
          const ceiling = c.slice(0, ROCK_ROWS);
          const floor = c.slice(ROCK_ROWS + OPEN_ROWS);
          expect(['###', '...', '##.'], `ceiling at column ${col}`).toContain(ceiling);
          expect(['###', '...', '.##'], `floor at column ${col}`).toContain(floor);
        }
      });

      it('rests every spike on something solid', () => {
        grid.forEach((row, r) => {
          [...row].forEach((c, col) => {
            if (c === '^') expect(SOLID.has(grid[r + 1]?.[col] ?? ''), `spike at ${col},${r}`).toBe(true);
            if (c === 'v') expect(SOLID.has(grid[r - 1]?.[col] ?? ''), `spike at ${col},${r}`).toBe(true);
          });
        });
      });

      it('upside down, swaps floor and ceiling, and back again is itself', () => {
        const flipped = mirrorGrid(grid);
        expect(flipped[0]).toBe(grid[ROWS - 1]!.replace(/\^/g, 'v').replace(/U/g, 'D'));
        expect(mirrorGrid(flipped)).toEqual([...grid]);
      });
    });
  }

  it('makes plain corridor of any length', () => {
    expect(plainGrid(5).map((r) => r.length)).toEqual(Array(ROWS).fill(5));
    expect(column(plainGrid(5), 2)).toBe(CLEAN);
  });
});

describe('Flip Run: the course', () => {
  it('is the same for the same seed, and different for another', () => {
    const names = (seed: number): string => pickCourse(seed).map((p) => `${p.section.name}${p.mirrored ? '~' : ''}`).join(',');
    expect(names(7)).toBe(names(7));
    expect(names(7)).not.toBe(names(8));
  });

  it('opens with the run-up and is long enough for the time limit', () => {
    const picks = pickCourse(3);
    expect(picks[0]!.section).toBe(RUN_UP);
    const width = picks.reduce((sum, p) => sum + pickColumns(p) * TILE, 0);
    expect(width).toBeGreaterThanOrEqual(courseLength());
  });

  it('takes a breather after every few sections, and never one section twice running', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const picks = pickCourse(seed);
      let since = 0;
      for (let i = 1; i < picks.length; i++) {
        const s = picks[i]!.section;
        if (s === BREATHER) {
          expect(since).toBe(BREATHER_EVERY);
          since = 0;
        } else {
          since += 1;
          expect(since).toBeLessThanOrEqual(BREATHER_EVERY);
          expect(s).not.toBe(picks[i - 1]!.section);
        }
      }
    }
  });

  it('picks only tier 1 before the first step up, and uses both ways up', () => {
    const picks = pickCourse(11);
    let x = 0;
    let mirrored = 0;
    for (const p of picks) {
      if (x + pickColumns(p) * TILE < frontAt(FASTER_AT_S[0]) && p.section.tier > 0) expect(p.section.tier).toBe(1);
      if (p.mirrored) mirrored += 1;
      x += pickColumns(p) * TILE;
    }
    expect(mirrored).toBeGreaterThan(5);
  });

  it('puts a gate at the end of every pick', () => {
    const picks = pickCourse(5);
    const gates = gatesOf(picks);
    expect(gates).toHaveLength(picks.length);
    expect(gates[0]).toBe(columnsOf(RUN_UP) * TILE);
    for (let i = 1; i < gates.length; i++) expect(gates[i]! - gates[i - 1]!).toBe(pickColumns(picks[i]!) * TILE);
  });

  it('spreads sections apart as the pace rises', () => {
    expect(spacerAt(frontAt(0))).toBe(Math.round((START_SPEED * SPACER_S) / TILE));
    expect(spacerAt(frontAt(90))).toBe(Math.round((TOP_SPEED * SPACER_S) / TILE));
    const picks = pickCourse(4);
    const pads = picks.slice(1).map((p) => p.pad ?? 0);
    expect(pads[0]).toBeLessThanOrEqual(pads.at(-1)!);
    const padded = pickSource({ section: SECTIONS[0]!, mirrored: false, pad: 2 });
    expect(padded.grid[5]!.slice(0, 2)).toBe('..');
    expect(padded.grid[0]!.length).toBe(columnsOf(SECTIONS[0]!) + 2);
  });

  it('finds the time the screen takes to cover a distance', () => {
    for (const t of [0, 5, 30, 66, 80, 120]) expect(timeAtDistance(screenDistance(t))).toBeCloseTo(t, 6);
  });
});

describe('Flip Run name tags', () => {
  // A corridor from y 192 to 704, as the game's.
  const layout = { reach: 70, step: 36, most: 70 + 4 * 36, height: 34, gapX: 4, gapY: 2, top: 192, bottom: 704 };
  const spot = (x: number, centre: number, side = -1, width = 100) => ({ x, centre, side, width });
  const reaches = (places: { side: number; reach: number }[]): number[] => places.map((p) => p.reach);

  it('puts a lone tag just off the head', () => {
    expect(placeTags([spot(500, 600)], layout)).toEqual([{ side: -1, reach: 70 }]);
  });

  it('stacks tags that would cover each other, nearest first', () => {
    expect(reaches(placeTags([spot(500, 600), spot(520, 600), spot(480, 600)], layout))).toEqual([70, 106, 142]);
    // Ten lower, the third clears the second's slot only one step further on.
    expect(reaches(placeTags([spot(500, 600), spot(520, 600), spot(480, 610)], layout))).toEqual([70, 106, 178]);
  });

  it('leaves tags side by side alone when they clear', () => {
    expect(reaches(placeTags([spot(500, 600), spot(620, 600)], layout))).toEqual([70, 70]);
  });

  it('keeps tags on the two sides apart from each other only where they meet', () => {
    // One runner on the floor, one on the ceiling: their tags point into the corridor.
    expect(placeTags([spot(500, 660, -1), spot(500, 236, 1)], layout)).toEqual([
      { side: -1, reach: 70 },
      { side: 1, reach: 70 },
    ]);
  });

  it('keeps a tag out of the rock: just off the floor after a flip, it stays above until there is room below', () => {
    // Heading for the ceiling (wants its tag below), still close to the floor.
    expect(placeTags([spot(500, 640, 1)], layout)).toEqual([{ side: -1, reach: 70 }]);
    // Higher up there is room below.
    expect(placeTags([spot(500, 560, 1)], layout)).toEqual([{ side: 1, reach: 70 }]);
  });

  const boxesOf = (spots: ReturnType<typeof spot>[]) => {
    const places = placeTags(spots, layout);
    return spots.map((s, i) => ({ x: s.x, y: s.centre + places[i]!.side * places[i]!.reach, w: s.width, reach: places[i]!.reach }));
  };
  const apart = (a: { x: number; y: number; w: number }, b: { x: number; y: number; w: number }): boolean =>
    Math.abs(a.x - b.x) >= (a.w + b.w) / 2 + layout.gapX || Math.abs(a.y - b.y) >= layout.height + layout.gapY;

  it('never lets tags overlap while there is room near their runners', () => {
    // Eight runners mid-flip, all within a tag's width or two of each other.
    const spots = Array.from({ length: 8 }, (_, i) => spot(420 + (i % 4) * 50, 380 + (i % 3) * 60, i % 2 === 0 ? 1 : -1, 90 + (i % 2) * 30));
    const boxes = boxesOf(spots);
    for (let i = 0; i < boxes.length; i++) {
      expect(boxes[i]!.reach).toBeLessThanOrEqual(layout.most);
      for (let j = i + 1; j < boxes.length; j++) expect(apart(boxes[i]!, boxes[j]!), `${i} and ${j}`).toBe(true);
    }
  });

  it('in a bunch too big for that, keeps every tag near its runner and in the corridor, covering as few as it can', () => {
    // Twelve on the floor, all but on top of each other: five places above, so they share.
    const floor = boxesOf(Array.from({ length: 12 }, (_, i) => spot(500 - i * 4, 664)));
    for (const b of floor) {
      expect(b.reach).toBeLessThanOrEqual(layout.most);
      expect(b.y - layout.height / 2).toBeGreaterThanOrEqual(layout.top);
    }
    // The first five are clear of each other; no place has more than three.
    for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) expect(apart(floor[i]!, floor[j]!)).toBe(true);
    const shared = new Map<number, number>();
    for (const b of floor) shared.set(b.reach, (shared.get(b.reach) ?? 0) + 1);
    expect(Math.max(...shared.values())).toBeLessThanOrEqual(3);
    // Twelve strung out down the corridor mid-flip, one above the other: none strays.
    const strung = boxesOf(Array.from({ length: 12 }, (_, i) => spot(500 + (i % 2) * 10, 240 + i * 38, i % 2 === 0 ? -1 : 1)));
    for (const b of strung) expect(b.reach).toBeLessThanOrEqual(layout.most);
  });

  it('keeps an easing tag where it is while that is clear, and moves it to a clear place when not', () => {
    // Clear: it stays at 90, between the steps.
    expect(placeTags([spot(500, 600), { ...spot(700, 600), reach: 90 }], layout)).toEqual([
      { side: -1, reach: 70 },
      { side: -1, reach: 90 },
    ]);
    // Over the first tag: the nearest clear place, one step out.
    expect(placeTags([spot(500, 600), { ...spot(520, 600), reach: 80 }], layout)).toEqual([
      { side: -1, reach: 70 },
      { side: -1, reach: 106 },
    ]);
    // Still above a runner nearing the ceiling, it would be in the rock: below instead.
    expect(placeTags([{ ...spot(500, 250), reach: 70 }], layout)).toEqual([{ side: 1, reach: 70 }]);
    // Never further out than the most a tag may go.
    expect(placeTags([{ ...spot(500, 600), reach: 400 }], layout)).toEqual([{ side: -1, reach: layout.most }]);
  });
});
