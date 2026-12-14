// Bounce Ball's course as data: every piece is well formed, every slab can be
// reached from the one before it (inside a piece and across any two pieces),
// and a round's course is long enough, in order, and the same for a seed.
// The leaps are worked out from tuning.ts by reach.ts, not by the kit.

import { describe, expect, it } from 'vitest';

import type { LevelSource } from '../../client/src/games/_platform-kit/index.ts';
import { TILE } from '../../client/src/games/_platform-kit/index.ts';
import type { Slab } from '../../client/src/games/bounce-ball/course.ts';
import {
  COURSE_COLS,
  EASY_PIECES,
  MEDIUM_PIECES,
  PIECES,
  ROWS,
  START,
  planCourse,
  slabsOfGrid,
  tierOf,
  withoutUpper,
} from '../../client/src/games/bounce-ball/course.ts';
import type { Block } from '../../client/src/games/bounce-ball/reach.ts';
import { chargesTo } from '../../client/src/games/bounce-ball/reach.ts';
import { ROUND_CAP_MS, UPPER_TIER_FROM, fastestPace, scrollDistanceAt } from '../../client/src/games/bounce-ball/tuning.ts';

const ALL = [START, ...PIECES];
const KNOWN = /^[.abcuLKST]+$/;

/** A piece's moving slabs as slabs at their first and their far stop. */
function moverStops(piece: LevelSource): { first: Slab; far: Slab }[] {
  return (piece.things ?? [])
    .filter((t) => t.type === 'platform')
    .map((t) => {
      const [col, row] = t.at;
      const cols = t.size?.[0] ?? 1;
      const dy = Number(t.props?.dy ?? 0);
      const dx = Number(t.props?.dx ?? 0);
      return {
        first: { id: t.id, kind: 'slab', row, col, cols },
        far: { id: `${t.id}-far`, kind: 'slab', row: row + dy, col: col + dx, cols },
      };
    });
}

/** The main path of a piece, left to right; each moving slab once, at its first stop. */
function mainPath(piece: LevelSource): Slab[] {
  const fixed = slabsOfGrid(piece.grid).filter((s) => s.kind === 'slab');
  return [...fixed, ...moverStops(piece).map((m) => m.first)].sort((a, b) => a.col - b.col);
}

const block = (s: Slab, dx = 0): Block => ({ x: (s.col + dx) * TILE, y: s.row * TILE, w: s.cols * TILE, h: TILE, oneway: s.kind !== 'slab' });

/** Charges that take a ball from the last cell of `from` onto `to`, with `others` in the way. */
function reach(from: Slab, to: Slab, others: readonly Slab[] = [], toShift = 0): number[] {
  const blocks = [block(to, toShift), ...others.map((s) => block(s)), block(from)];
  const x = (from.col + from.cols - 0.5) * TILE;
  return chargesTo(x, from.row * TILE, 0, blocks);
}

describe('Bounce Ball leap check', () => {
  const at = (col: number, row: number, cols: number): Slab => ({ id: `r${row}c${col}`, kind: 'slab', row, col, cols });

  it('finds no leap over a gap longer than a full one, or up a wall too high', () => {
    expect(reach(at(0, 11, 3), at(13, 11, 3))).toEqual([]);
    expect(reach(at(0, 11, 3), at(4, 6, 3))).toEqual([]);
  });

  it('finds a short hop for a near slab and a long leap for a far one', () => {
    const near = reach(at(0, 11, 3), at(4, 11, 3));
    const far = reach(at(0, 11, 3), at(9, 11, 3));
    expect(near.length).toBeGreaterThan(5);
    expect(far.length).toBeGreaterThan(5);
    expect(Math.max(...near)).toBeLessThan(Math.min(...far));
  });
});

describe('Bounce Ball course pieces', () => {
  it('are well formed: 17 rows of one length, known characters, a tier each', () => {
    for (const piece of ALL) {
      expect(piece.grid, piece.name).toHaveLength(ROWS);
      const width = piece.grid[0]!.length;
      for (const row of piece.grid) {
        expect(row.length, piece.name).toBe(width);
        expect(row, piece.name).toMatch(KNOWN);
      }
      expect(['a', 'b', 'c']).toContain(tierOf(piece));
    }
    // Six of each tier.
    for (const tier of ['a', 'b', 'c'] as const) expect(PIECES.filter((p) => tierOf(p) === tier)).toHaveLength(6);
  });

  it('use only their own tier for main slabs, and keep the drop clear', () => {
    for (const piece of PIECES) {
      const tier = tierOf(piece);
      for (const row of piece.grid) for (const ch of row) if (/[abc]/.test(ch)) expect(ch, piece.name).toBe(tier);
      // Nothing below row 12: that is the drop.
      for (const row of piece.grid.slice(13)) expect(row, piece.name).toMatch(/^\.+$/);
      // Start ledges and spawns only in the start piece.
      expect(piece.grid.join(''), piece.name).not.toMatch(/[LKST]/);
    }
  });

  it('start their main path at column 1 and end it near their right edge, at rows 10 to 12', () => {
    for (const piece of PIECES) {
      const path = mainPath(piece);
      const width = piece.grid[0]!.length;
      const first = path[0]!;
      const last = path.at(-1)!;
      expect(first.col, piece.name).toBe(1);
      expect(width - (last.col + last.cols), piece.name).toBeGreaterThanOrEqual(1);
      expect(width - (last.col + last.cols), piece.name).toBeLessThanOrEqual(2);
      for (const s of [first, last]) {
        expect(s.row, piece.name).toBeGreaterThanOrEqual(10);
        expect(s.row, piece.name).toBeLessThanOrEqual(12);
      }
      for (const s of path) expect(s.cols, piece.name).toBeGreaterThanOrEqual(2);
    }
  });

  it('can be crossed: every main slab is a leap from the one before', () => {
    for (const piece of PIECES) {
      const path = mainPath(piece);
      const stops = moverStops(piece);
      for (let i = 0; i + 1 < path.length; i++) {
        const a = path[i]!;
        const b = path[i + 1]!;
        // A moving slab must work at both of its stops, going on and coming off.
        const froms = [a, ...stops.filter((m) => m.first.id === a.id).map((m) => m.far)];
        const tos = [b, ...stops.filter((m) => m.first.id === b.id).map((m) => m.far)];
        for (const from of froms) {
          for (const to of tos) expect(reach(from, to).length, `${piece.name}: ${from.id} to ${to.id}`).toBeGreaterThan(5);
        }
      }
    }
  });

  it('join up: the last slab of any piece reaches the first of any other', () => {
    for (const a of ALL) {
      const last = mainPath(a).at(-1)!;
      const width = a.grid[0]!.length;
      for (const b of PIECES) {
        const first = mainPath(b)[0]!;
        expect(reach(last, first, [], width).length, `${a.name} to ${b.name}`).toBeGreaterThan(5);
      }
    }
  });

  it('let everyone off the start ledges onto the course', () => {
    const slabs = slabsOfGrid(START.grid);
    const ledges = slabs.filter((s) => s.kind === 'ledge');
    expect(ledges).toHaveLength(2);
    const first = slabs.find((s) => s.kind === 'slab')!;
    for (const ledge of ledges) expect(reach(ledge, first).length, `from row ${ledge.row}`).toBeGreaterThan(5);
    // Six spawns on each ledge, one row above it.
    const count = (ch: string): number => START.grid.join('').split(ch).length - 1;
    expect(count('S')).toBe(6);
    expect(count('T')).toBe(6);
    for (const [ch, ledge] of [
      ['S', ledges.find((l) => l.row === 12)!],
      ['T', ledges.find((l) => l.row === 8)!],
    ] as const) {
      const row = START.grid[ledge.row - 1]!;
      for (let c = 0; c < row.length; c++) {
        if (row[c] !== ch) continue;
        expect(c).toBeGreaterThanOrEqual(ledge.col);
        expect(c).toBeLessThan(ledge.col + ledge.cols);
      }
    }
  });

  it('shelves are one-way and never in the way of the main path', () => {
    for (const piece of PIECES) {
      const path = mainPath(piece);
      const shelves = slabsOfGrid(piece.grid).filter((s) => s.kind === 'shelf');
      expect(shelves.length, piece.name).toBeGreaterThan(0);
      // With every shelf present, the main path can still be crossed.
      for (let i = 0; i + 1 < path.length; i++) expect(reach(path[i]!, path[i + 1]!, shelves).length, piece.name).toBeGreaterThan(5);
      // Shelves sit at least two rows above the main path.
      for (const s of shelves) expect(s.row, piece.name).toBeLessThanOrEqual(9);
    }
  });
});

describe('Bounce Ball course plan', () => {
  const widthOf = (list: readonly LevelSource[]): number => list.reduce((n, p) => n + p.grid[0]!.length, 0);

  it('lines up the start, easy, medium, then hard pieces, longer than any round can take a ball', () => {
    const list = planCourse(1234, 6);
    expect(list[0]).toBe(START);
    const tiers = list.slice(1).map(tierOf);
    expect(tiers.slice(0, EASY_PIECES)).toEqual(Array(EASY_PIECES).fill('a'));
    expect(tiers.slice(EASY_PIECES, EASY_PIECES + MEDIUM_PIECES)).toEqual(Array(MEDIUM_PIECES).fill('b'));
    expect(new Set(tiers.slice(EASY_PIECES + MEDIUM_PIECES))).toEqual(new Set(['c']));
    expect(widthOf(list)).toBeGreaterThanOrEqual(COURSE_COLS);
    expect(COURSE_COLS * TILE).toBeGreaterThan(scrollDistanceAt(ROUND_CAP_MS) + 1920);
    expect(COURSE_COLS * TILE).toBeGreaterThan((fastestPace() * ROUND_CAP_MS) / 1000 + 1920);
  });

  it('is the same for a seed and differs between seeds', () => {
    const names = (seed: number): string[] => planCourse(seed, 3).map((p) => p.name ?? '');
    expect(names(77)).toEqual(names(77));
    const seen = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((s) => names(s).join(',')));
    expect(seen.size).toBeGreaterThan(4);
  });

  it('never repeats a piece back to back', () => {
    for (let seed = 1; seed < 60; seed++) {
      const list = planCourse(seed, 8).map((p) => p.name);
      for (let i = 1; i < list.length; i++) expect(list[i], `seed ${seed}`).not.toBe(list[i - 1]);
    }
  });

  it('keeps the upper tier only for a crowd', () => {
    const small = planCourse(9, UPPER_TIER_FROM - 1);
    const crowd = planCourse(9, UPPER_TIER_FROM);
    for (const piece of small) expect(piece.grid.join(''), piece.name).not.toMatch(/[uKT]/);
    expect(crowd.some((p) => /u/.test(p.grid.join('')))).toBe(true);
    expect(crowd[0]!.grid.join('')).toMatch(/K/);
    // The main path is the same either way.
    const main = (p: LevelSource): string => p.grid.map((r) => r.replace(/[uKT]/g, '.')).join('\n');
    expect(small.map(main)).toEqual(crowd.map(main));
    expect(withoutUpper(START).grid.join('')).toMatch(/S/);
  });
});
