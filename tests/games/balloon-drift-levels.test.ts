// Balloon Drift's sections as data: their shape, their characters, that every
// one can be climbed by steering alone from wherever a balloon comes in, and
// how a round's shaft is put together.

import { describe, expect, it } from 'vitest';
import { KIT_LEGEND, playArea } from '../../client/src/games/_platform-kit/index.ts';
import {
  COLS,
  INNER_COLS,
  LEGEND,
  PAD_ROWS,
  PAD_ROWS_DATA,
  ROUND_MIX,
  SECTIONS,
  SECTION_ROWS,
  SKY_ROWS,
  SKY_ROWS_DATA,
  PAD_DOOR,
  SIGHT,
  SIGHT_TOP,
  WALL_COLS,
  assembleShaft,
  crossingTime,
  doorTravel,
  doorsOf,
  doorwaysOf,
  inSight,
  jointFill,
  mirrorRows,
  planShaft,
  sectionNamed,
  tierAt,
  worstPace,
  wrap,
} from '../../client/src/games/balloon-drift/levels.ts';
import type { Section } from '../../client/src/games/balloon-drift/levels.ts';
import { BODY_H, BODY_W, CRUISE_Y, SECTIONS_PER_ROUND, STEER_SPEED } from '../../client/src/games/balloon-drift/rules.ts';

const EMPTY = '.'.repeat(INNER_COLS);

const KNOWN = new Set([...Object.keys(KIT_LEGEND), ...Object.keys(LEGEND)]);
const SOLID = new Set(['#', '^', 'v', '<', '>']);

/**
 * Cells a balloon can never be in: rock and spikes, the whole sweep of a
 * sliding block, and the whole bob of a spike ball. Birds and gusts move or
 * push, so they are left out: dodging them is the game.
 */
function blockedGrid(rows: readonly string[]): boolean[][] {
  const blocked = rows.map((row) => [...row].map((ch) => SOLID.has(ch)));
  rows.forEach((row, r) => {
    for (const [ch, dx] of [['[', 4], [']', -4]] as const) {
      for (let c = 0; c < row.length; c++) {
        if (row[c] !== ch || row[c - 1] === ch) continue;
        let end = c;
        while (row[end + 1] === ch) end++;
        const from = Math.min(c, c + dx);
        const to = Math.max(end, end + dx);
        for (let k = from; k <= to; k++) blocked[r]![k] = true;
      }
    }
    for (let c = 0; c < row.length; c++) {
      if (row[c] !== '@') continue;
      for (let k = r - 2; k <= r; k++) if (blocked[k]) blocked[k]![c] = true;
    }
  });
  return blocked;
}

/** Columns a balloon can drift sideways while rising one row, and rows it can be held back in a section. */
const REACH = 2;
const SLACK = 4;
/** The balloon's footprint, in cells: a little over its 72 by 150 box. */
const FOOT_W = 2;
const FOOT_H = 3;

/**
 * Can a balloon entering at the bottom in column `start` steer out of the top?
 * Rows outside the section are clear (the next sections' clear rows). Each
 * step it drifts up to REACH columns, then rises a row, or is held back a row
 * (at most SLACK times: a ledge pushing it towards the thorns).
 */
function canClimb(rows: readonly string[], start: number): boolean {
  const blocked = blockedGrid(rows);
  const cols = rows[0]!.length;
  const clear = (r: number, c: number): boolean => {
    if (c < 0 || c + FOOT_W > cols) return false;
    for (let y = r; y < r + FOOT_H; y++) for (let x = c; x < c + FOOT_W; x++) if (blocked[y]?.[x]) return false;
    return true;
  };
  const seen = new Set<string>();
  const queue: [number, number, number][] = [[rows.length + 1, start, 0]];
  while (queue.length > 0) {
    const [r, c, s] = queue.shift()!;
    if (r <= -1) return true;
    const key = `${r},${c},${s}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const dir of [-1, 1]) {
      for (let k = 0; k <= REACH; k++) {
        const to = c + dir * k;
        if (!clear(r, to)) break;
        if (clear(r - 1, to)) queue.push([r - 1, to, s]);
        if (s < SLACK) queue.push([r, to, s + 1]);
      }
    }
  }
  return false;
}

describe('balloon drift sections', () => {
  it('has six sections in each tier, with distinct names', () => {
    for (const tier of [1, 2, 3]) expect(SECTIONS.filter((s) => s.tier === tier)).toHaveLength(6);
    expect(new Set(SECTIONS.map((s) => s.name)).size).toBe(SECTIONS.length);
  });

  for (const section of SECTIONS) {
    describe(section.name, () => {
      it('is 24 by 14 and uses only known characters', () => {
        expect(section.rows).toHaveLength(SECTION_ROWS);
        for (const row of section.rows) {
          expect(row).toHaveLength(INNER_COLS);
          for (const ch of row) expect(KNOWN.has(ch), `'${ch}' in ${section.name}`).toBe(true);
        }
      });

      it('starts and ends with two clear rows, so any two sections stack', () => {
        for (const r of [0, 1, SECTION_ROWS - 2, SECTION_ROWS - 1]) expect(section.rows[r]).toBe('.'.repeat(INNER_COLS));
      });

      it('can be climbed by steering alone from any column, as drawn and mirrored', () => {
        for (const rows of [section.rows, mirrorRows(section.rows)]) {
          for (let c = 0; c <= INNER_COLS - FOOT_W; c++) expect(canClimb(rows, c), `${section.name} from column ${c}`).toBe(true);
        }
      });

      it('gives its movers room: sliders and spike balls never run into rock', () => {
        section.rows.forEach((row, r) => {
          for (let c = 0; c < row.length; c++) {
            const ch = row[c]!;
            if (ch === '@') {
              expect(r).toBeGreaterThanOrEqual(4);
              for (let k = r - 2; k < r; k++) expect(SOLID.has(section.rows[k]![c]!)).toBe(false);
            }
            if ((ch === '[' || ch === ']') && row[c - 1] !== ch) {
              let end = c;
              while (row[end + 1] === ch) end++;
              const dx = ch === '[' ? 4 : -4;
              for (let k = Math.min(c, c + dx); k <= Math.max(end, end + dx); k++) {
                expect(k).toBeGreaterThanOrEqual(0);
                expect(k).toBeLessThan(INNER_COLS);
                expect(row[k] === '#', `${section.name} slider at row ${r}`).toBe(false);
              }
            }
            if ('bdpq'.includes(ch)) {
              // Room to fly: at least three open cells in its row either side together.
              let left = c;
              while (left > 0 && !SOLID.has(row[left - 1]!)) left--;
              let right = c;
              while (right < row.length - 1 && !SOLID.has(row[right + 1]!)) right++;
              expect(right - left).toBeGreaterThanOrEqual(3);
            }
          }
        });
      });
    });
  }

  it('has a way through each spiked doorway that can be steered to in time from the one below', () => {
    for (const section of SECTIONS) {
      for (const rows of [section.rows, mirrorRows(section.rows)]) {
        // Sliders where drawn: the section's own route is timed to them.
        const ways = doorwaysOf(rows, 'drawn');
        for (let i = 0; i + 1 < ways.length; i++) {
          const below = ways[i]!;
          const above = ways[i + 1]!;
          const fill = jointFill(
            { gaps: below.gaps, clear: below.top - above.bottom - 1, deadly: below.deadly },
            { gaps: above.gaps, clear: 0, deadly: above.deadly },
            worstPace(3),
            64,
            'any',
          );
          expect(fill, `${section.name}, rows ${below.top} to ${above.bottom}`).toBe(0);
        }
      }
    }
  });

  it('shows each spiked doorway inside a section under the score strip in time to steer to it from the one below', () => {
    // A row a spike ball bobs through is open almost all the way across: a balloon comes through it from the doorway under it.
    const open = (w: { gaps: [number, number][] }): boolean => w.gaps.reduce((n, [a, b]) => n + b - a + 1, 0) >= INNER_COLS - 4;
    for (const section of SECTIONS) {
      for (const rows of [section.rows, mirrorRows(section.rows)]) {
        const ways = doorwaysOf(rows, 'drawn');
        for (let i = 1; i < ways.length; i++) {
          const above = ways[i]!;
          let j = i - 1;
          while (j > 0 && open(ways[j]!)) j--;
          const below = ways[j]!;
          const from = { gaps: below.gaps, clear: 0, deadly: below.deadly };
          const to = { gaps: above.gaps, clear: 0, deadly: above.deadly };
          expect(inSight(from, to, worstPace(3)), `${section.name}, rows ${below.top} to ${above.bottom}`).toBe(true);
        }
      }
    }
  });

  it('counts sight from under the score strip at its tallest, not the top of the screen', () => {
    expect(SIGHT_TOP).toBe(playArea({ players: 12 }).y);
    expect(SIGHT_TOP).toBeGreaterThan(200);
    expect(SIGHT).toBeLessThanOrEqual(CRUISE_Y - BODY_H / 2 - SIGHT_TOP);
  });

  it('finds doorways and how far apart their gaps are', () => {
    const doors = doorsOf(sectionNamed('Teeth').rows)!;
    expect(doors.low).toEqual({ gaps: [[6, 8]], clear: 4, deadly: true });
    expect(doors.high).toEqual({ gaps: [[8, 10]], clear: 2, deadly: true });
    const door = (gaps: [number, number][]) => ({ gaps, clear: 2, deadly: true });
    // From the best place below, overlapping gaps need no travel; apart, the balloon's centre crosses the difference.
    expect(doorTravel(door([[0, 5]]), door([[3, 8]]), 64, 'any')).toBe(0);
    expect(doorTravel(door([[0, 1]]), door([[10, 12]]), 64, 'any')).toBe(10 * 64 + BODY_W / 2 - (2 * 64 - BODY_W / 2));
    // From anywhere below: the far end of a gap, to the nearest gap above.
    expect(doorTravel(door([[0, 5]]), door([[3, 8]]))).toBe(3 * 64);
    expect(doorTravel(door([[0, 1], [10, 12]]), door([[10, 12]]))).toBe(10 * 64);
    // Halfway between two gaps above is as far as it gets.
    expect(doorTravel(door([[0, 23]]), door([[0, 1], [22, 23]]))).toBe((22 * 64 + BODY_W / 2 - (2 * 64 - BODY_W / 2)) / 2);
    expect(crossingTime(STEER_SPEED)).toBeGreaterThan(1);
    expect(crossingTime(STEER_SPEED)).toBeLessThan(1.5);
  });

  it('mirrors left to right, swapping the paired characters, and back again', () => {
    expect(mirrorRows(['b..(..[[.>'])).toEqual(['<.]]..)..d']);
    for (const section of SECTIONS) expect(mirrorRows(mirrorRows(section.rows))).toEqual([...section.rows]);
  });

  it('wraps sections in rock walls to the level width', () => {
    for (const row of wrap(SECTIONS[0]!.rows)) {
      expect(row).toHaveLength(COLS);
      expect(row.startsWith('###') && row.endsWith('###')).toBe(true);
    }
    expect(PAD_ROWS_DATA).toHaveLength(PAD_ROWS);
    expect(SKY_ROWS_DATA).toHaveLength(SKY_ROWS);
    for (const row of [...PAD_ROWS_DATA, ...SKY_ROWS_DATA]) expect(row).toHaveLength(COLS);
  });
});

describe('a round shaft', () => {
  it('uses 7, 8 and 9 sections, harder higher up, with no repeats', () => {
    for (const round of [1, 2, 3]) {
      const mix = ROUND_MIX[round]!;
      expect(mix[0] + mix[1] + mix[2]).toBe(SECTIONS_PER_ROUND[round - 1]);
      for (const seed of [1, 2, 99, 123456]) {
        const plan = planShaft(round, seed);
        expect(plan.sections).toHaveLength(SECTIONS_PER_ROUND[round - 1]!);
        expect(new Set(plan.sections.map((s) => s.name)).size).toBe(plan.sections.length);
        const tiers = plan.sections.map((s) => s.tier);
        expect(tiers).toEqual(tiers.slice().sort());
        expect(plan.parts).toHaveLength(plan.sections.length + 2);
        expect(plan.parts[0]!.name).toBe('Sky');
        expect(plan.parts.at(-1)!.name).toBe('Pad');
      }
    }
  });

  it('is the same for the same seed and round, and differs between rounds', () => {
    expect(planShaft(2, 77)).toEqual(planShaft(2, 77));
    const names = (round: number): string => planShaft(round, 77).sections.map((s) => s.name).join();
    expect(names(1)).not.toBe(names(2));
  });

  it('opens rows under a section whose spiked way in is too far from the way out below', () => {
    const exitRight: Section = { name: 'Right', tier: 1, rows: [...Array(2).fill(EMPTY), '####################....', ...Array(11).fill(EMPTY)] };
    const height = (mirrored: boolean) => {
      const plan = assembleShaft([
        { section: exitRight, mirrored: false },
        { section: sectionNamed('Crosswind'), mirrored },
      ]);
      return (plan.sections[1]!.bottom - plan.sections[1]!.top) / 64;
    };
    // Crosswind's way in is on the left behind spikes; turned round, it is on the right.
    expect(height(false)).toBeGreaterThan(SECTION_ROWS);
    expect(height(true)).toBeLessThan(height(false));
  });

  it('brings every way in into sight in time, from anywhere in the way out below, at the last one’s pace', () => {
    for (const round of [1, 2, 3]) {
      for (let seed = 1; seed <= 30; seed++) {
        const plan = planShaft(round, seed);
        let out = PAD_DOOR;
        plan.sections.forEach((s, i) => {
          const rows = plan.parts[plan.sections.length - i]!.grid.map((r) => r.slice(WALL_COLS, -WALL_COLS));
          const doors = doorsOf(rows)!;
          expect(inSight(out, doors.low, worstPace(round)), `round ${round}, seed ${seed}, ${s.name}`).toBe(true);
          expect(jointFill(out, doors.low, worstPace(round))).toBe(0);
          out = doors.high;
        });
      }
    }
  });

  it('places sections edge to edge from the pad up to the finish line', () => {
    const plan = planShaft(3, 5);
    const rows = plan.parts.reduce((n, p) => n + p.grid.length, 0);
    expect(plan.height).toBe(rows * 64);
    expect(plan.sections[0]!.bottom).toBe(plan.height - PAD_ROWS * 64);
    for (let i = 1; i < plan.sections.length; i++) expect(plan.sections[i]!.bottom).toBe(plan.sections[i - 1]!.top);
    expect(plan.sections.at(-1)!.top).toBe(plan.finishY);
    expect(plan.finishY).toBe(SKY_ROWS * 64);
    expect(plan.floorY).toBeGreaterThan(plan.sections[0]!.bottom);
    expect(tierAt(plan, plan.sections.at(-1)!.top + 10)).toBe(plan.sections.at(-1)!.tier);
    // Mirrored sections are the mirrored rows, walls added, over any open rows the joint needs.
    plan.sections.forEach((s, i) => {
      const part = plan.parts[plan.sections.length - i]!;
      const source = SECTIONS.find((x) => x.name === s.name)!;
      const rows = wrap(s.mirrored ? mirrorRows(source.rows) : source.rows);
      expect(part.grid.slice(0, SECTION_ROWS)).toEqual(rows);
      for (const row of part.grid.slice(SECTION_ROWS)) expect(row).toBe(wrap(['.'.repeat(INNER_COLS)])[0]);
      expect(s.bottom - s.top).toBe(part.grid.length * 64);
    });
  });
});
