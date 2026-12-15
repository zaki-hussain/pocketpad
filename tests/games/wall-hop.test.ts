// Wall Hop: the pieces as data, the shaft's picks, the copies on the TV, the
// lava's pace and the sums. None of these need the platform kit's world; the
// climbing itself is tested in wall-hop-climb.test.ts and the whole game in
// wall-hop-game.test.ts.

import { describe, expect, it } from 'vitest';

import { LAVA_BASE, LAVA_MAX, LAVA_REACH, LAVA_WAIT_MS, SURGE_RATE, lavaRise, lavaSpeed, metres } from '../../client/src/games/wall-hop/climb.ts';
import { LAVA_STAGE_Y, roundSeed } from '../../client/src/games/wall-hop/host.ts';
import { playArea } from '../../client/src/games/_platform-kit/index.ts';
import { drawMarkerLabel } from '../../client/src/games/wall-hop/art.ts';
import type { ThemeTokens } from '../../shared/theme.ts';
import { TEST_THEME } from './harness.ts';
import { manifest } from '../../client/src/games/wall-hop/manifest.ts';
import { FLOOR, FLOOR_ROWS, LEGEND, PIECES, PIECE_ROWS, SHAFT_COLS, SLIDER_TILES, mirrorGrid, pieceSource } from '../../client/src/games/wall-hop/pieces.ts';
import type { Piece } from '../../client/src/games/wall-hop/pieces.ts';
import { COPY_W, MAX_COPIES, awardsFor, copyCount, copyViews, deal, placementsBy } from '../../client/src/games/wall-hop/score.ts';
import { MARKER_PX, PX_PER_M, SHAFT_PIECES, pickPieces, tiersAt } from '../../client/src/games/wall-hop/shaft.ts';
import { safeArea } from '../../client/src/sdk/helpers.ts';

const PLAIN = '#.......#';
const KNOWN = new Set(['#', '.', '>', '<', '=', 'S', ...Object.keys(LEGEND)]);

/** Every rule a piece's grid must keep, as a list of problems. */
function problems(p: Piece, grid: readonly string[]): string[] {
  const out: string[] = [];
  if (grid.length !== PIECE_ROWS) out.push(`${p.id}: ${grid.length} rows`);
  grid.forEach((row, r) => {
    if (row.length !== SHAFT_COLS) out.push(`${p.id} row ${r}: ${row.length} wide`);
    [...row].forEach((ch, c) => {
      if (!KNOWN.has(ch)) out.push(`${p.id} row ${r}: unknown '${ch}'`);
      const wall = c === 0 || c === SHAFT_COLS - 1;
      if (wall !== (ch === '#' || ch === 'w')) out.push(`${p.id} row ${r} col ${c}: '${ch}' ${wall ? 'in' : 'off'} a wall`);
      // Spikes, ledges and sliders sit against a wall, spikes pointing into the shaft.
      if (ch === '>' && c !== 1) out.push(`${p.id} row ${r}: '>' off the left wall`);
      if (ch === '<' && c !== SHAFT_COLS - 2) out.push(`${p.id} row ${r}: '<' off the right wall`);
      if ((ch === '=' || ch === 'u' || ch === 'd') && c !== 1 && c !== SHAFT_COLS - 2) out.push(`${p.id} row ${r}: '${ch}' off a wall`);
      // A slider's whole run stays inside its piece, clear of the joins.
      if (ch === 'u' && r - SLIDER_TILES < 1) out.push(`${p.id} row ${r}: slider runs off the top`);
      if (ch === 'd' && r + SLIDER_TILES > PIECE_ROWS - 2) out.push(`${p.id} row ${r}: slider runs off the bottom`);
    });
    if (row.includes('>') && row.includes('<')) out.push(`${p.id} row ${r}: spikes on both walls`);
  });
  return out;
}

/** Lengths of the runs of rows whose `col` holds `ch`. */
function runs(grid: readonly string[], col: number, ch: string): number[] {
  const out: number[] = [];
  let n = 0;
  for (const row of [...grid, PLAIN]) {
    if (row[col] === ch) n += 1;
    else if (n > 0) {
      out.push(n);
      n = 0;
    }
  }
  return out;
}

describe('Wall Hop pieces', () => {
  it('are well formed, both ways round', () => {
    for (const p of PIECES) {
      expect(problems(p, p.grid)).toEqual([]);
      expect(problems(p, mirrorGrid(p.grid))).toEqual([]);
    }
  });

  it('start and end on plain rows, so any two join', () => {
    for (const p of PIECES) {
      expect(p.grid[0]).toBe(PLAIN);
      expect(p.grid[PIECE_ROWS - 1]).toBe(PLAIN);
    }
  });

  it('have unique ids and at least four pieces in each tier', () => {
    expect(new Set(PIECES.map((p) => p.id)).size).toBe(PIECES.length);
    for (const tier of [1, 2, 3]) expect(PIECES.filter((p) => p.tier === tier).length).toBeGreaterThanOrEqual(4);
  });

  it('never run spikes longer than two hops can clear', () => {
    for (const p of PIECES) {
      for (const n of [...runs(p.grid, 1, '>'), ...runs(p.grid, SHAFT_COLS - 2, '<')]) expect(n, p.id).toBeLessThanOrEqual(4);
    }
  });

  it('mirror back to themselves, with the spikes turned round', () => {
    for (const p of PIECES) expect(mirrorGrid(mirrorGrid(p.grid))).toEqual([...p.grid]);
    expect(mirrorGrid(['#>.....=#'])).toEqual(['#=.....<#']);
  });

  it('has a floor with three start spots: both walls and the middle', () => {
    // Its last rows are the floor itself; the rest follows the usual rules.
    const above = FLOOR.grid.slice(0, PIECE_ROWS - FLOOR_ROWS);
    expect(problems(FLOOR, [...above, ...Array.from({ length: FLOOR_ROWS }, () => PLAIN)])).toEqual([]);
    expect(FLOOR.grid.slice(PIECE_ROWS - FLOOR_ROWS)).toEqual(Array.from({ length: FLOOR_ROWS }, () => '#########'));
    expect(FLOOR.grid[PIECE_ROWS - FLOOR_ROWS - 1]).toBe('#S..S..S#');
  });

  it('are kit level data at the game’s tile size, walls solid at the sides', () => {
    const source = pieceSource(PIECES[1]!, true);
    expect(source.tile).toBe(48);
    expect(source.grid).toEqual(mirrorGrid(PIECES[1]!.grid));
    expect(source.edges).toMatchObject({ left: 'solid', right: 'solid' });
  });
});

describe('Wall Hop shaft', () => {
  it('picks the same pieces for the same seed, and others for another', () => {
    const a = pickPieces(42);
    expect(pickPieces(42)).toEqual(a);
    expect(pickPieces(43).map((p) => p.piece.id)).not.toEqual(a.map((p) => p.piece.id));
    expect(a).toHaveLength(SHAFT_PIECES);
  });

  it('starts easy, gets harder, never repeats a piece back to back, and mirrors about half', () => {
    let mirrored = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const picks = pickPieces(seed);
      picks.forEach((p, i) => {
        expect(tiersAt(i)).toContain(p.piece.tier);
        if (i > 0) expect(p.piece.id).not.toBe(picks[i - 1]!.piece.id);
        if (p.mirrored) mirrored += 1;
      });
    }
    expect(mirrored / (30 * SHAFT_PIECES)).toBeGreaterThan(0.35);
    expect(mirrored / (30 * SHAFT_PIECES)).toBeLessThan(0.65);
    expect(tiersAt(0)).toEqual([1]);
    expect(tiersAt(20)).toEqual([2, 3]);
  });

  it('is tall enough that nobody reaches the top before the time limit', () => {
    // Top pace is about 320 units/s; 100 s of it.
    expect(SHAFT_PIECES * MARKER_PX).toBeGreaterThan(320 * 100 * 1.15);
  });

  it('marks every 10 m, one piece apart', () => {
    expect(MARKER_PX).toBe(10 * PX_PER_M);
    expect(metres(10 * PX_PER_M - 1)).toBe(9);
    expect(metres(-30)).toBe(0);
  });

  it('builds each round from its own seed, the same after a refresh', () => {
    expect(roundSeed(1234, 2)).toBe(roundSeed(1234, 2));
    expect(roundSeed(1234, 2)).not.toBe(roundSeed(1234, 3));
  });
});

describe('Wall Hop copies on the TV', () => {
  it('gives up to four players a copy each, then shares four copies', () => {
    expect([1, 2, 3, 4, 5, 8, 9, 12].map(copyCount)).toEqual([1, 2, 3, 4, 4, 4, 4, 4]);
    for (let n = 1; n <= 12; n++) {
      const seats = deal(Array.from({ length: n }, (_, i) => `p${i + 1}`));
      const per = new Map<number, number>();
      for (const s of seats) per.set(s.copy, (per.get(s.copy) ?? 0) + 1);
      expect(per.size).toBe(copyCount(n));
      expect(Math.max(...per.values())).toBeLessThanOrEqual(3);
      // Within a copy, each takes a different start spot.
      for (let copy = 0; copy < per.size; copy++) {
        const slots = seats.filter((s) => s.copy === copy).map((s) => s.slot);
        expect(new Set(slots).size).toBe(slots.length);
      }
    }
  });

  it('puts two players in a copy on opposite walls before using the middle', () => {
    const seats = deal(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']);
    expect(seats.filter((s) => s.copy === 0).map((s) => s.slot)).toEqual([0, 1, 2]);
    expect(seats.filter((s) => s.copy === 3).map((s) => s.slot)).toEqual([0, 1]);
  });

  it('lays the copies side by side, centred, inside the TV-safe width', () => {
    const safe = safeArea();
    for (let n = 1; n <= MAX_COPIES; n++) {
      const views = copyViews(n);
      expect(views).toHaveLength(n);
      expect(views[0]!.x).toBeGreaterThanOrEqual(safe.x);
      expect(views.at(-1)!.x + COPY_W).toBeLessThanOrEqual(safe.x + safe.w);
      expect(Math.abs(views[0]!.x + (views.at(-1)!.x + COPY_W) - 1920)).toBeLessThanOrEqual(1);
    }
  });

  it('starts the copies under the score strip and runs them to the bottom, under the lava', () => {
    for (const players of [1, 8, 12]) {
      const top = playArea({ players }).y;
      for (const view of copyViews(copyCount(players), top)) {
        expect(view.y).toBe(top);
        expect(view.y + view.h).toBe(1080);
        expect(LAVA_STAGE_Y).toBeLessThan(view.y + view.h);
      }
    }
    // Twelve players wrap the strip to two rows: the copies start lower.
    expect(playArea({ players: 12 }).y).toBeGreaterThan(playArea({ players: 8 }).y);
  });
});

describe('Wall Hop marker numbers', () => {
  it('draw in whichever of on-bg and bg reads on the pill', () => {
    const textFill = (tokens: Record<string, string>): string => {
      let at = '';
      const g = {
        fillStyle: '',
        measureText: (text: string) => ({ width: text.length * 16 }),
        beginPath() {},
        roundRect() {},
        fill() {},
        fillText() {
          at = this.fillStyle;
        },
      };
      drawMarkerLabel(g as unknown as CanvasRenderingContext2D, { ...TEST_THEME, ...tokens } as ThemeTokens, 100, 100, '10');
      return at;
    };
    // A dark pill: light text, whichever token holds it (Cute's on-bg, Sketchbook's bg).
    expect(textFill({ 'world-wall-edge': '#2b2140', 'on-bg': '#fff7e8', bg: '#2a1f4e' })).toBe('#fff7e8');
    expect(textFill({ 'world-wall-edge': '#2d2a26', 'on-bg': '#2d2a26', bg: '#f4efe3' })).toBe('#f4efe3');
  });
});

describe('Wall Hop lava', () => {
  it('waits, then rises faster and faster, up to its top speed', () => {
    expect(lavaSpeed(0)).toBe(0);
    expect(lavaSpeed(LAVA_WAIT_MS - 1)).toBe(0);
    expect(lavaSpeed(LAVA_WAIT_MS)).toBeGreaterThanOrEqual(LAVA_BASE);
    expect(lavaSpeed(40_000)).toBeGreaterThan(lavaSpeed(20_000));
    expect(lavaSpeed(200_000)).toBe(LAVA_MAX);
  });

  it('outruns the best climber (about 320 units/s) well before the time limit', () => {
    const at = [...Array(100).keys()].find((s) => lavaSpeed(s * 1000) > 330);
    expect(at).toBeDefined();
    expect(at!).toBeLessThan(90);
  });

  it('surges after a leader more than four hops ahead, in proportion to the gap', () => {
    expect(lavaRise(30_000, LAVA_REACH)).toBe(lavaSpeed(30_000));
    expect(lavaRise(30_000, LAVA_REACH + 100)).toBe(lavaSpeed(30_000) + 100 * SURGE_RATE);
  });

  it('stays still for the whole wait, however far ahead a leader races', () => {
    expect(lavaRise(0, LAVA_REACH + 400)).toBe(0);
    expect(lavaRise(LAVA_WAIT_MS - 1, LAVA_REACH + 400)).toBe(0);
    expect(lavaRise(LAVA_WAIT_MS, LAVA_REACH + 100)).toBe(lavaSpeed(LAVA_WAIT_MS) + 100 * SURGE_RATE);
  });
});

describe('Wall Hop sums', () => {
  it('places by points, ties sharing a place', () => {
    const list = [
      { id: 'a', p: 4 },
      { id: 'b', p: 9 },
      { id: 'c', p: 4 },
      { id: 'd', p: 1 },
    ];
    expect(placementsBy(list, (x) => x.p)).toEqual([['b'], ['a', 'c'], ['d']]);
  });

  it('gives the awards only when earned, ties to the earlier seat', () => {
    expect(awardsFor([{ id: 'a', points: 0, bestM: 0, gems: 0 }])).toEqual([]);
    expect(
      awardsFor([
        { id: 'a', points: 5, bestM: 42, gems: 2 },
        { id: 'b', points: 7, bestM: 42, gems: 3 },
      ]),
    ).toEqual([
      { playerId: 'a', title: 'Highest climb', value: '42 m' },
      { playerId: 'b', title: 'Most gems', value: '3' },
    ]);
  });

  it('has a card with a few words each', () => {
    expect(manifest.id).toBe('wall-hop');
    expect(manifest.howTo.length).toBeLessThanOrEqual(3);
    for (const line of manifest.howTo) expect(line.split(' ').length).toBeLessThanOrEqual(4);
    expect([manifest.minPlayers, manifest.maxPlayers]).toEqual([1, 12]);
  });
});
