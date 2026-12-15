import { describe, expect, it } from 'vitest';

import {
  ALL_SECTIONS,
  CAVE_SECTIONS,
  CAVE_WIDTH,
  JELLY_TILES,
  JOIN_ROWS,
  MOUTH,
  OPENING,
  caveOrder,
  caveSections,
  currentProps,
  currentRects,
  sectionSource,
} from '../../client/src/games/bubble-dive/caves.ts';
import type { Section } from '../../client/src/games/bubble-dive/caves.ts';
import { Dive } from '../../client/src/games/bubble-dive/dive.ts';
import { DIVER_BOX, LEVEL_ROWS, ROCK_TOP_ROWS, SECTION_COLS, TILE_SIZE, WATER_ROWS, caveSeconds, startSlots } from '../../client/src/games/bubble-dive/rules.ts';

const KNOWN = new Set('.#*o23CJKfbudFBUD');
const blocked = (ch: string): boolean => ch === '#' || ch === '*';
const at = (s: Section, row: number, col: number): string => s.rows[row]?.[col] ?? '#';

/** Columns 0..31 can be crossed by a 2 x 2 tile box (a diver with room to spare) that avoids rock and urchins. */
function crossable(s: Section): boolean {
  const fits = (r: number, c: number): boolean => {
    for (let dr = 0; dr < 2; dr++) for (let dc = 0; dc < 2; dc++) if (blocked(at(s, r + dr, c + dc))) return false;
    return true;
  };
  const seen = new Set<string>();
  const queue: [number, number][] = [];
  for (let r = 0; r < WATER_ROWS - 1; r++) if (fits(r, 0)) queue.push([r, 0]);
  while (queue.length > 0) {
    const [r, c] = queue.pop()!;
    const k = `${r},${c}`;
    if (seen.has(k)) continue;
    seen.add(k);
    if (c === SECTION_COLS - 2) return true;
    for (const [dr, dc] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < WATER_ROWS - 1 && nc >= 0 && nc < SECTION_COLS - 1 && fits(nr, nc)) queue.push([nr, nc]);
    }
  }
  return false;
}

const count = (s: Section, chars: string): number => s.rows.join('').split('').filter((ch) => chars.includes(ch)).length;

describe('Bubble Dive caves', () => {
  it('writes every section as 14 rows of 32 known characters', () => {
    for (const s of ALL_SECTIONS) {
      expect(s.rows, s.name).toHaveLength(WATER_ROWS);
      for (const line of s.rows) {
        expect(line.length, `${s.name}: ${line}`).toBe(SECTION_COLS);
        for (const ch of line) expect(KNOWN.has(ch), `${s.name}: '${ch}'`).toBe(true);
      }
    }
  });

  it('opens every section at both edges in the join rows, so any two join', () => {
    for (const s of ALL_SECTIONS) {
      for (let r = JOIN_ROWS[0]; r <= JOIN_ROWS[1]; r++) {
        expect(blocked(at(s, r, 0)), `${s.name} row ${r} left`).toBe(false);
        expect(blocked(at(s, r, SECTION_COLS - 1)), `${s.name} row ${r} right`).toBe(false);
      }
    }
  });

  it('can cross every section with room to spare', () => {
    for (const s of ALL_SECTIONS) expect(crossable(s), s.name).toBe(true);
  });

  it('sits clams on rock and keeps jellies in water', () => {
    for (const s of ALL_SECTIONS) {
      s.rows.forEach((line, r) => {
        [...line].forEach((ch, c) => {
          if (ch === 'C') expect(r === WATER_ROWS - 1 || at(s, r + 1, c) === '#', `${s.name} clam at ${r},${c}`).toBe(true);
          if (ch === 'J' || ch === 'K') {
            const dir = ch === 'J' ? 1 : -1;
            for (let i = 0; i <= JELLY_TILES; i++) {
              const row = r + dir * i;
              expect(row >= 0 && row < WATER_ROWS && at(s, row, c) !== '#', `${s.name} jelly at ${r},${c}`).toBe(true);
            }
          }
        });
      });
    }
  });

  it('gives the divers room to start in the opening', () => {
    for (const n of [1, 6, 7, 12]) {
      for (const slot of startSlots(n)) {
        const col0 = Math.floor((slot.x - DIVER_BOX / 2) / TILE_SIZE);
        const col1 = Math.floor((slot.x + DIVER_BOX / 2 - 1) / TILE_SIZE);
        const row0 = Math.floor((slot.y - DIVER_BOX / 2) / TILE_SIZE) - ROCK_TOP_ROWS;
        const row1 = Math.floor((slot.y + DIVER_BOX / 2 - 1) / TILE_SIZE) - ROCK_TOP_ROWS;
        for (let r = row0; r <= row1; r++) for (let c = col0; c <= col1; c++) expect(blocked(at(OPENING, r, c))).toBe(false);
        // And no pearl right where a diver starts.
        for (let r = row0; r <= row1; r++) for (let c = col0; c <= col1; c++) expect('o23'.includes(at(OPENING, r, c))).toBe(false);
      }
    }
  });

  it('puts a fair handful of pearls in every section, and crowd pearls in every cave', () => {
    for (const s of ALL_SECTIONS) {
      const pearls = count(s, 'oFBUD');
      expect(pearls, s.name).toBeGreaterThanOrEqual(8);
      expect(pearls, s.name).toBeLessThanOrEqual(22);
    }
    for (const set of CAVE_SECTIONS) {
      expect(set.reduce((n, s) => n + count(s, '2'), 0)).toBeGreaterThan(4);
      expect(set.reduce((n, s) => n + count(s, '3'), 0)).toBeGreaterThan(2);
    }
  });

  it('saves the hazards for caves 2 and 3, and the clams too', () => {
    for (const s of CAVE_SECTIONS[0]!) expect(count(s, '*JKC'), s.name).toBe(0);
    expect(CAVE_SECTIONS[1]!.reduce((n, s) => n + count(s, 'C'), 0)).toBeGreaterThan(0);
    expect(CAVE_SECTIONS[2]!.reduce((n, s) => n + count(s, 'JK'), 0)).toBeGreaterThan(0);
  });

  it('merges each current into whole rectangles that cover it exactly once', () => {
    const rows = ['ff..uu', 'ff..uU', 'Ffbbuu', '..bb..'];
    expect(currentRects(rows)).toEqual([
      { kind: 'forward', col: 0, row: 0, cols: 2, rows: 3 },
      { kind: 'vent', col: 4, row: 0, cols: 2, rows: 3 },
      { kind: 'back', col: 2, row: 2, cols: 2, rows: 2 },
    ]);
    for (const s of ALL_SECTIONS) {
      const cover = s.rows.map((line) => [...line].map(() => 0));
      for (const z of currentRects(s.rows)) for (let r = z.row; r < z.row + z.rows; r++) for (let c = z.col; c < z.col + z.cols; c++) cover[r]![c]! += 1;
      s.rows.forEach((line, r) => [...line].forEach((ch, c) => expect(cover[r]![c], `${s.name} ${r},${c}`).toBe('fbudFBUD'.includes(ch) ? 1 : 0)));
    }
  });

  it('turns a section into a kit level: rock above and below, currents as zones, pearls kept', () => {
    const fork = CAVE_SECTIONS[0]!.find((s) => s.name === 'Fork')!;
    const source = sectionSource(fork);
    expect(source.grid).toHaveLength(LEVEL_ROWS);
    expect(source.tile).toBe(TILE_SIZE);
    expect(source.grid[0]).toBe('#'.repeat(SECTION_COLS));
    expect(source.grid.at(-1)).toBe('#'.repeat(SECTION_COLS));
    for (const line of source.grid) expect(line).not.toMatch(/[fbudFBUD]/);
    expect(source.grid.join('').split('o').length - 1).toBe(count(fork, 'oF'));
    const zones = source.things!;
    expect(zones).toHaveLength(1);
    expect(zones[0]).toMatchObject({ type: 'zone', at: [8, 10 + ROCK_TOP_ROWS], size: [18, 3], props: currentProps('forward') });
    expect(new Set(sectionSource(CAVE_SECTIONS[1]![0]!).things!.map((t) => t.id)).size).toBe(3);
  });

  it('shuffles a cave by the seed: the same seed, the same cave', () => {
    for (const cave of [1, 2, 3]) {
      const order = caveOrder(cave, 1234).map((s) => s.name);
      expect(caveOrder(cave, 1234).map((s) => s.name)).toEqual(order);
      expect([...order].sort()).toEqual(CAVE_SECTIONS[cave - 1]!.map((s) => s.name).sort());
    }
    const orders = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((seed) => caveOrder(1, seed).map((s) => s.name).join()));
    expect(orders.size).toBeGreaterThan(3);
    const all = caveSections(2, 99);
    expect(all[0]).toBe(OPENING);
    expect(all.at(-1)).toBe(MOUTH);
    expect(all).toHaveLength(7);
  });

  it('lasts about 48 seconds a cave, a little less each time, at any player count', () => {
    expect(CAVE_WIDTH).toBe(7 * SECTION_COLS * TILE_SIZE);
    for (const n of [1, 8, 12]) {
      const starts = Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, index: i, pearls: 0, clams: 0, thefts: 0 }));
      const travel = new Dive(1, 1, starts).travel;
      // All but the last view, which shows a little more than one section.
      expect(travel).toBeGreaterThan(5.8 * SECTION_COLS * TILE_SIZE);
      expect(travel).toBeLessThan(6 * SECTION_COLS * TILE_SIZE);
      expect(caveSeconds(1, travel)).toBeGreaterThan(46);
      expect(caveSeconds(1, travel)).toBeLessThan(49);
      expect(caveSeconds(3, travel)).toBeLessThan(caveSeconds(1, travel));
      expect(caveSeconds(3, travel)).toBeGreaterThan(38);
    }
  });
});
