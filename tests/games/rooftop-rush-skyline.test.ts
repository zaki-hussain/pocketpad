// Rooftop Rush's skyline as data: every chunk's shape, and how a run's
// skyline is put together. (rooftop-rush-chunks.test.ts plays them on the kit.)

import { describe, expect, it } from 'vitest';
import { CHUNKS, ROOF_LEGEND } from '../../client/src/games/rooftop-rush/chunks.ts';
import {
  FEATURE_TOP,
  RESPAWN_AHEAD,
  ROOF_BOTTOM,
  ROOF_TOP,
  ROWS,
  STAND_TOP,
  START_COLS,
  START_ROW,
  TIER_STEPS,
  TILE,
  buildSkyline,
  chunkShape,
  chunksForStep,
  fits,
  landingSpot,
  placeChunk,
  roofRow,
  runColumns,
  standRow,
  stepAtColumn,
} from '../../client/src/games/rooftop-rush/skyline.ts';
import { STEPS } from '../../client/src/games/rooftop-rush/rules.ts';

describe('rooftop rush: chunks', () => {
  it('have unique names and rows of one length, in known characters', () => {
    expect(new Set(CHUNKS.map((c) => c.name)).size).toBe(CHUNKS.length);
    for (const c of CHUNKS) {
      const width = c.grid[0]!.length;
      for (const row of c.grid) {
        expect(row.length, c.name).toBe(width);
        for (const ch of row) expect(Object.keys(ROOF_LEGEND), `${c.name}: '${ch}'`).toContain(ch);
      }
    }
  });

  it('start and end on two columns of roof, so they join mid-building', () => {
    for (const c of CHUNKS) {
      const s = chunkShape(c);
      expect(s.entry, c.name).toBeGreaterThanOrEqual(0);
      expect(roofRow(c.grid, 1), c.name).toBe(s.entry);
      expect(s.exit, c.name).toBeGreaterThanOrEqual(0);
      expect(roofRow(c.grid, s.cols - 2), c.name).toBe(s.exit);
    }
  });

  it('build every roof on walls and stand everything on something', () => {
    for (const c of CHUNKS) {
      for (let col = 0; col < c.grid[0]!.length; col++) {
        const r = roofRow(c.grid, col);
        const column = c.grid.map((row) => row[col]!);
        if (r < 0) {
          // A gap: air, cradles, and billboards reaching out over it.
          expect(column.every((ch) => ch === '.' || ch === 'm' || ch === 's'), `${c.name} col ${col}`).toBe(true);
          continue;
        }
        // Below the roof: walls to the bottom.
        for (let y = r + 1; y < column.length; y++) expect(column[y], `${c.name} col ${col} row ${y}`).toBe('W');
        // Above it: chimneys and tanks stand on the roof, billboards float three clear rows up.
        const above = column.slice(0, r).join('');
        expect(above, `${c.name} col ${col}`).toMatch(/^\.*(s\.{3})?\.*[ct]*$/);
        const sign = above.lastIndexOf('s');
        if (sign >= 0) expect(r - sign, `${c.name} col ${col}: billboard height`).toBe(4);
      }
    }
  });

  it('cover every speed step with more than one choice', () => {
    for (let step = 0; step <= STEPS; step++) expect(chunksForStep(step).length, `step ${step}`).toBeGreaterThan(3);
    for (const tier of [1, 2, 3, 4] as const) expect(CHUNKS.some((c) => c.tier === tier)).toBe(true);
    expect(TIER_STEPS[1][0]).toBe(0);
  });

  it('fit somewhere between the top and bottom roof rows', () => {
    for (const c of CHUNKS) {
      let any = false;
      for (let row = ROOF_TOP; row <= ROOF_BOTTOM; row++) any ||= fits(c, row);
      expect(any, c.name).toBe(true);
    }
  });
});

describe('rooftop rush: placing a chunk', () => {
  const tall = CHUNKS.find((c) => c.name === 'tall step')!;

  it('puts its first roof at the row asked, walls down to the bottom and the street in gaps', () => {
    const rows = placeChunk(tall, 12);
    expect(rows).toHaveLength(ROWS);
    expect(roofRow(rows, 0)).toBe(12);
    expect(roofRow(rows, rows[0]!.length - 1)).toBe(10);
    expect(rows[17]![0]).toBe('W');
    expect(rows[17]![2]).toBe('_');
    expect(rows[14]![2]).toBe('.');
    expect(rows[0]).toBe('.'.repeat(rows[0]!.length));
  });

  it('refuses a height that would push it off the top', () => {
    const sign = CHUNKS.find((c) => c.name === 'billboard')!;
    expect(fits(sign, ROOF_TOP)).toBe(true);
    expect(() => placeChunk(sign, 3)).toThrow();
  });
});

describe('rooftop rush: a run\'s skyline', () => {
  const sky = buildSkyline(1234);

  it('is long enough for a run, ROWS tall, and the same for the same seed', () => {
    expect(sky.rows).toHaveLength(ROWS);
    expect(sky.cols).toBeGreaterThanOrEqual(runColumns());
    for (const row of sky.rows) expect(row.length).toBe(sky.cols);
    expect(buildSkyline(1234).rows).toEqual(sky.rows);
    expect(buildSkyline(99).rows).not.toEqual(sky.rows);
  });

  it('starts on a long flat roof and keeps every roof and feature in range', () => {
    for (let c = 0; c < START_COLS; c++) expect(sky.roof[c]).toBe(START_ROW);
    for (const r of sky.roof) if (r >= 0) expect(r >= ROOF_TOP && r <= ROOF_BOTTOM).toBe(true);
    for (let r = 0; r < FEATURE_TOP; r++) expect(sky.rows[r]).toBe('.'.repeat(sky.cols));
  });

  it('never stands a tank, chimney or cradle so high that a leap from it reaches the score strip', () => {
    // Over many skylines; rooftop-rush-chunks.test.ts checks a leap from STAND_TOP stays under the strip.
    let tanks = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const s = buildSkyline(seed * 7919);
      for (let c = 0; c < s.cols; c++) {
        const r = standRow(s.rows, c);
        if (r !== Infinity) expect(r, `seed ${seed * 7919}, column ${c}`).toBeGreaterThanOrEqual(STAND_TOP);
        if (s.rows[r]?.[c] === 't') tanks++;
      }
    }
    expect(tanks).toBeGreaterThan(0);
    // Cradles too: a cradle ride's top is checked by the chunk's shape.
    const cradle = CHUNKS.find((c) => c.name === 'cradle')!;
    for (let row = ROOF_TOP; row <= ROOF_BOTTOM; row++) if (fits(cradle, row)) expect(row - 1).toBeGreaterThanOrEqual(STAND_TOP);
  });

  it('uses each part at a step its tier allows, and only easy ones at first', () => {
    for (const p of sky.parts) {
      if (p.tier === 0) continue;
      const [from, to] = TIER_STEPS[p.tier as 1 | 2 | 3 | 4];
      expect(p.step >= from && p.step <= to, `${p.name} at step ${p.step}`).toBe(true);
    }
    expect(stepAtColumn(START_COLS)).toBe(0);
    expect(sky.parts.some((p) => p.tier >= 3)).toBe(true);
  });

  it('numbers buildings left to right, one per roof between gaps or steps', () => {
    let last = -1;
    for (let c = 0; c < sky.cols; c++) {
      const b = sky.building[c]!;
      if (sky.roof[c]! < 0) {
        expect(b).toBe(-1);
        continue;
      }
      expect(b).toBeGreaterThanOrEqual(last);
      if (c > 0 && sky.roof[c - 1] === sky.roof[c]) expect(b).toBe(sky.building[c - 1]);
      last = b;
    }
    expect(sky.building[0]).toBe(0);
    // About one building every second and a half.
    expect(last).toBeGreaterThan(30);
  });

  it('sets a fallen runner down only on open roof with room ahead', () => {
    expect(landingSpot(sky, 10 * TILE + 30)).toEqual({ col: 10, y: START_ROW * TILE });
    for (let x = 0; x < sky.cols * TILE; x += 37) {
      const spot = landingSpot(sky, x);
      if (!spot) continue;
      for (let c = spot.col - 1; c <= spot.col + RESPAWN_AHEAD; c++) {
        expect(sky.roof[c]).toBe(spot.y / TILE);
        expect(sky.open[c]).toBe(true);
      }
    }
    const gap = sky.roof.findIndex((r) => r < 0);
    expect(landingSpot(sky, gap * TILE + 5)).toBeNull();
  });
});
