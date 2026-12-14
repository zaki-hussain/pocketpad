import { describe, expect, it } from 'vitest';

import { CLOSE_COLOURS, MARKS, areClose, clashes, formCrews, markOf, spreadColours } from '../../client/src/games/colour-gates/crews.ts';
import { AVATAR_SCALE, COPY_ZOOM, LEVEL_W, MIN_AVATAR_PX, avatarPx, layoutFor } from '../../client/src/games/colour-gates/layout.ts';
import { COLS, CREW_SIZES, LEVELS, ROWS, THING_TYPES } from '../../client/src/games/colour-gates/levels.ts';
import { tileset } from '../../client/src/games/colour-gates/rules.ts';
import { awards, placeOf, placements } from '../../client/src/games/colour-gates/scoring.ts';
import { BODY_SIZE, PLAY_AREA, parseLevel, thingsOf, validateLevel } from '../../client/src/games/_platform-kit/index.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import { COLOR_IDS } from '../../shared/palette.ts';
import type { ColorId } from '../../shared/palette.ts';
import { ICON_IDS } from '../../shared/controller.ts';

// ---------------------------------------------------------------------------
// Levels as data
// ---------------------------------------------------------------------------

const versions = LEVELS.flatMap((set, index) => CREW_SIZES.map((size) => ({ name: `${set.name} ${size}`, index, size, source: set.sizes[size] })));

describe('Colour Gates levels', () => {
  it('has five levels, each built for crews of 2, 3 and 4', () => {
    expect(LEVELS).toHaveLength(5);
    expect(versions).toHaveLength(15);
  });

  it('passes the kit validator: shape, characters, things, spawns and an exit', () => {
    for (const v of versions) {
      const problems = validateLevel(v.source, { tiles: tileset(), spawns: v.size, require: ['exit', 'plate'], types: THING_TYPES });
      expect(problems, v.name).toEqual([]);
    }
  });

  it('is 24 x 12 and walled all round', () => {
    for (const v of versions) {
      expect(v.source.grid, v.name).toHaveLength(ROWS);
      for (const row of v.source.grid) expect(row, v.name).toHaveLength(COLS);
      expect(v.source.grid[0], v.name).toMatch(/^#+$/);
      expect(v.source.grid[ROWS - 1], v.name).toMatch(/^#+$/);
      for (const row of v.source.grid) expect(row[0] === '#' && row[COLS - 1] === '#', v.name).toBe(true);
    }
  });

  it('gives every member a start, a plate, and a gate or a lift of their own, and nothing for slots it does not have', () => {
    for (const v of versions) {
      const level = parseLevel(v.source, tileset());
      const spawns = thingsOf(level, 'spawn').map((s) => s.props['slot']);
      expect(spawns.sort(), v.name).toEqual(Array.from({ length: v.size }, (_, i) => i + 1));
      const plateSlots = new Set(thingsOf(level, 'plate').map((p) => Number(p.props['slot'])));
      const gateSlots = new Set(level.cells.map((c) => level.tiles.types[c]!.tag).filter((tag): tag is string => !!tag).map(Number));
      const liftSlots = new Set(thingsOf(level, 'platform').map((p) => Number(p.props['tag'])));
      for (let slot = 1; slot <= 4; slot += 1) {
        const used = plateSlots.has(slot) || gateSlots.has(slot) || liftSlots.has(slot);
        if (slot > v.size) {
          expect(used, `${v.name}: slot ${slot} is not in this crew`).toBe(false);
        } else {
          expect(plateSlots.has(slot), `${v.name}: slot ${slot} has a plate`).toBe(true);
          expect(gateSlots.has(slot) || liftSlots.has(slot), `${v.name}: slot ${slot} has gates or lifts`).toBe(true);
        }
      }
    }
  });

  it('has one exit, at least 2 x 2', () => {
    for (const v of versions) {
      const exits = thingsOf(parseLevel(v.source, tileset()), 'exit');
      expect(exits, v.name).toHaveLength(1);
      expect(exits[0]!.cols >= 2 && exits[0]!.rows >= 2, v.name).toBe(true);
    }
  });

  it('puts every plate on solid floor, and every lift on its slot', () => {
    for (const v of versions) {
      const level = parseLevel(v.source, tileset());
      for (const plate of thingsOf(level, 'plate')) {
        const below = level.tiles.types[level.cells[(plate.row + 1) * level.cols + plate.col]!]!;
        expect(below.kind === 'solid' && !below.tag, `${v.name}: plate at ${plate.col},${plate.row}`).toBe(true);
      }
      for (const lift of thingsOf(level, 'platform')) {
        expect(lift.props['running'], v.name).toBe(false);
        expect(Number(lift.props['dy']) < 0, v.name).toBe(true);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Crews and marks
// ---------------------------------------------------------------------------

describe('Colour Gates crews', () => {
  it('has four marks that the phone can show', () => {
    expect(MARKS).toEqual(['star', 'heart', 'moon', 'bolt']);
    for (const m of MARKS) expect(ICON_IDS).toContain(m);
    expect([1, 2, 3, 4].map(markOf)).toEqual(['star', 'heart', 'moon', 'bolt']);
  });

  it('knows which colours are close, both ways round', () => {
    for (const [a, b] of CLOSE_COLOURS) {
      expect(COLOR_IDS).toContain(a);
      expect(COLOR_IDS).toContain(b);
      expect(areClose(a, b) && areClose(b, a)).toBe(true);
    }
    expect(areClose('cherry', 'sky')).toBe(false);
  });

  it('spreads close colours across crews without changing their sizes', () => {
    const colour = (id: string): ColorId => id as ColorId;
    const crews = [
      ['grape', 'orchid', 'lime'],
      ['sky', 'cobalt', 'cherry'],
    ];
    expect(clashes(crews[0]!, colour) + clashes(crews[1]!, colour)).toBe(2);
    const out = spreadColours(crews, colour);
    expect(out.map((c) => c.length)).toEqual([3, 3]);
    expect(out.flat().sort()).toEqual(crews.flat().sort());
    expect(clashes(out[0]!, colour) + clashes(out[1]!, colour)).toBe(0);
    expect(spreadColours(crews, colour)).toEqual(out);
  });

  it('forms crews of two to four, as few as fit, in seat order', () => {
    for (let n = 2; n <= 12; n += 1) {
      const players = COLOR_IDS.slice(0, n).map((color, index) => ({ id: `p${index + 1}`, index, color: { id: color } }));
      const crews = formCrews(players, createRandom(n));
      expect(crews.length, `${n} players`).toBe(Math.ceil(n / 4));
      for (const crew of crews) {
        expect(crew.length >= 2 && crew.length <= 4, `${n} players`).toBe(true);
        const seats = crew.map((id) => Number(id.slice(1)));
        expect(seats, 'seat order').toEqual(seats.slice().sort((a, b) => a - b));
      }
      const sizes = crews.map((c) => c.length);
      expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
      expect(crews.flat().sort()).toEqual(players.map((p) => p.id).sort());
    }
  });

  it('never leaves more close pairs together than the crews it was dealt', () => {
    const players = COLOR_IDS.slice(0, 12).map((color, index) => ({ id: `p${index + 1}`, index, color: { id: color } }));
    const colour = (id: string): ColorId => players.find((p) => p.id === id)!.color.id;
    for (let seed = 1; seed <= 20; seed += 1) {
      const crews = formCrews(players, createRandom(seed));
      const together = crews.reduce((s, c) => s + clashes(c, colour), 0);
      expect(together, `seed ${seed}`).toBeLessThanOrEqual(3);
    }
  });
});

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

describe('Colour Gates scoring', () => {
  it('gives a lone crew a shared first place', () => {
    expect(placements([{ members: ['a', 'b', 'c'], cleared: 2, clearedAt: 1000 }])).toEqual([['a', 'b', 'c']]);
  });

  it('ranks crews by levels cleared, then by the earlier last clear, and shares ties', () => {
    const crews = [
      { members: ['a', 'b'], cleared: 3, clearedAt: 90_000 },
      { members: ['c', 'd'], cleared: 4, clearedAt: 200_000 },
      { members: ['e', 'f'], cleared: 3, clearedAt: 80_000 },
      { members: ['g', 'h'], cleared: 3, clearedAt: 80_000 },
    ];
    expect(placements(crews)).toEqual([['c', 'd'], ['e', 'f', 'g', 'h'], ['a', 'b']]);
    expect(placeOf(crews, 1)).toBe(1);
    expect(placeOf(crews, 2)).toBe(2);
    expect(placeOf(crews, 0)).toBe(3);
  });

  it('shares a place between crews that cleared nothing, whatever their times', () => {
    expect(
      placements([
        { members: ['a', 'b'], cleared: 0, clearedAt: -1 },
        { members: ['c', 'd'], cleared: 0, clearedAt: 5 },
        { members: ['e'], cleared: 1, clearedAt: 40_000 },
      ]),
    ).toEqual([['e'], ['a', 'b', 'c', 'd']]);
  });

  it('leaves out crews with nobody left', () => {
    expect(
      placements([
        { members: [], cleared: 5, clearedAt: 1 },
        { members: ['c', 'd'], cleared: 1, clearedAt: 5 },
        { members: ['e', 'f'], cleared: 2, clearedAt: 5 },
      ]),
    ).toEqual([['e', 'f'], ['c', 'd']]);
  });

  it('gives Gatekeeper and First home only when earned, ties to the earlier seat', () => {
    expect(awards([{ id: 'a', index: 0, helps: 0, firstHome: 0 }])).toEqual([]);
    expect(
      awards([
        { id: 'a', index: 0, helps: 2, firstHome: 1 },
        { id: 'b', index: 1, helps: 5, firstHome: 3 },
        { id: 'c', index: 2, helps: 5, firstHome: 0 },
      ]),
    ).toEqual([
      { playerId: 'b', title: 'Gatekeeper', value: '5' },
      { playerId: 'b', title: 'First home', value: '3' },
    ]);
  });
});

// ---------------------------------------------------------------------------
// The TV layout
// ---------------------------------------------------------------------------

describe('Colour Gates layout', () => {
  const inside = (r: { x: number; y: number; w: number; h: number }): boolean =>
    r.x >= PLAY_AREA.x - 0.5 && r.y >= PLAY_AREA.y - 0.5 && r.x + r.w <= PLAY_AREA.x + PLAY_AREA.w + 0.5 && r.y + r.h <= PLAY_AREA.y + PLAY_AREA.h + 0.5;

  it('draws every avatar at 56 px or more, in one, two and three copies', () => {
    expect(avatarPx(COPY_ZOOM)).toBeGreaterThanOrEqual(MIN_AVATAR_PX);
    for (const n of [1, 2, 3]) {
      const l = layoutFor(n);
      expect(l.copies).toHaveLength(n);
      for (const c of l.copies) {
        expect(BODY_SIZE * AVATAR_SCALE * c.zoom, `${n} copies`).toBeGreaterThanOrEqual(MIN_AVATAR_PX);
        expect(inside(c.view), `${n} copies`).toBe(true);
        if (c.panel) expect(inside(c.panel)).toBe(true);
      }
      if (l.board) expect(inside(l.board)).toBe(true);
    }
  });

  it('shows one crew the whole level, and two crews the whole width each', () => {
    const one = layoutFor(1).copies[0]!;
    expect(one.mode).toBe('fit');
    expect(one.zoom).toBeGreaterThan(1.1);
    for (const c of layoutFor(2).copies) {
      expect(c.mode).toBe('follow');
      expect(c.view.w).toBeGreaterThanOrEqual(Math.floor(LEVEL_W * c.zoom) - 1);
    }
    expect(layoutFor(3).board).not.toBeNull();
  });
});
