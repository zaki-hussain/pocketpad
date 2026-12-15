// Swing Rush's pure rules and its course data: no kit world needed.

import { describe, expect, it } from 'vitest';

import { makeTileset, parseLevel, playArea, thingsOf, validateLevel } from '../../client/src/games/_platform-kit/index.ts';
import {
  CHUNKS,
  COURSE_MIN_COLS,
  EASY,
  HARD,
  LEGEND,
  MEDIUM,
  RING_TAG,
  START,
  SWING_TILES,
  THING_TYPES,
  courseChunks,
  courseSource,
  startOrder,
} from '../../client/src/games/swing-rush/course.ts';
import {
  ABOVE_MIN,
  BODY_SIZE,
  CURTAIN_WIDTH,
  CAMERA_MAX,
  COURSE_ROWS,
  GREAT_MAX_DEG,
  GREAT_MIN_DEG,
  GREAT_MIN_HOLD_MS,
  GREAT_MIN_SPEED,
  NET_Y,
  REACH,
  ROOF_BOTTOM,
  ROPE_MAX,
  ROUND_LIMIT_MS,
  TILE_SIZE,
  TOP_SPEED,
  bestOf,
  chooseRing,
  isGreatRelease,
  forwardAlong,
  kickOff,
  swingFrom,
  GRAB_KICK,
  KICK_OFF_SPEED,
  PEDESTAL_CLEAR,
  launchAngle,
  metres,
  placementsByPoints,
  roundResult,
  speedUp,
  stripCell,
} from '../../client/src/games/swing-rush/rules.ts';
import { startSpot } from '../../client/src/games/swing-rush/run.ts';

const at = (deg: number, speed: number): { vx: number; vy: number } => ({
  vx: Math.cos((deg * Math.PI) / 180) * speed,
  vy: -Math.sin((deg * Math.PI) / 180) * speed,
});

describe('Swing Rush rules', () => {
  describe('grabbing', () => {
    const rings = [
      { id: 'behind', x: 300, y: 300 },
      { id: 'near', x: 560, y: 320 },
      { id: 'far', x: 760, y: 340 },
      { id: 'low', x: 520, y: 640 },
    ];

    it('takes the nearest ring ahead and above, within reach', () => {
      expect(chooseRing({ x: 500, y: 600 }, rings)?.id).toBe('near');
    });

    it('falls back to a ring behind when none ahead is in reach', () => {
      expect(chooseRing({ x: 420, y: 560 }, [rings[0]!, rings[3]!])?.id).toBe('behind');
    });

    it('never takes a ring below, out of reach, or the one just let go', () => {
      expect(chooseRing({ x: 500, y: 600 }, [rings[3]!])).toBeNull();
      expect(chooseRing({ x: 500, y: 300 + ABOVE_MIN - 1 }, [{ id: 'level', x: 600, y: 300 }])).toBeNull();
      expect(chooseRing({ x: 0, y: 900 }, rings)).toBeNull();
      expect(chooseRing({ x: 500, y: 600 }, rings, 'near')?.id).toBe('far');
    });

    it('kicks off a pedestal forward along the swing, on a rope whose arc clears the feet', () => {
      for (const ring of [
        { x: 700, y: 300 },
        { x: 500, y: 300 },
        { x: 420, y: 340 },
      ]) {
        const body = { x: 500, y: 630 };
        const k = kickOff(body, ring);
        expect(ring.y + k.length).toBeLessThanOrEqual(body.y - PEDESTAL_CLEAR + 1e-9);
        expect(k.vx).toBeGreaterThan(0);
        expect(Math.hypot(k.vx, k.vy)).toBeCloseTo(KICK_OFF_SPEED);
        expect(k.vx * (body.x - ring.x) + k.vy * (body.y - ring.y)).toBeCloseTo(0);
      }
    });

    it('turns all your speed along the swing on a grab in the air, the way you were going', () => {
      const ring = { x: 500, y: 300 };
      // Dropping straight onto a rope below the ring: forward, at full speed.
      const drop = swingFrom({ x: 500, y: 550 }, ring, 0, 900, 1);
      expect(drop.vx).toBeCloseTo(900);
      expect(drop.vy).toBeCloseTo(0);
      // Flying in from behind and below: on along the swing, a little faster for a new ring.
      const body = { x: 300, y: 450 };
      const fly = swingFrom(body, ring, 700, 300, GRAB_KICK);
      expect(Math.hypot(fly.vx, fly.vy)).toBeCloseTo(Math.hypot(700, 300) * GRAB_KICK);
      expect(fly.vx * (body.x - ring.x) + fly.vy * (body.y - ring.y)).toBeCloseTo(0);
      expect(fly.vx).toBeGreaterThan(0);
      // Already swinging back past the ring: it keeps going back.
      const back = swingFrom({ x: 650, y: 500 }, ring, -600, 300, 1);
      expect(back.vx).toBeLessThan(0);
      expect(Math.hypot(back.vx, back.vy)).toBeCloseTo(Math.hypot(600, 300));
      const along = forwardAlong({ x: 500, y: 550 }, ring);
      expect(along.tx).toBeCloseTo(1);
      expect(along.ty).toBeCloseTo(0);
    });

    it('reaches exactly REACH and no further', () => {
      expect(chooseRing({ x: 0, y: REACH }, [{ id: 'r', x: 0, y: 0 }])?.id).toBe('r');
      expect(chooseRing({ x: 0, y: REACH + 1 }, [{ id: 'r', x: 0, y: 0 }])).toBeNull();
    });
  });

  describe('letting go', () => {
    it('is great on the forward upswing, fast enough, after a real hold', () => {
      const good = at((GREAT_MIN_DEG + GREAT_MAX_DEG) / 2, 800);
      expect(isGreatRelease(good.vx, good.vy, 400)).toBe(true);
      const edgeLow = at(GREAT_MIN_DEG + 0.5, 800);
      const edgeHigh = at(GREAT_MAX_DEG - 0.5, 800);
      expect(isGreatRelease(edgeLow.vx, edgeLow.vy, 400)).toBe(true);
      expect(isGreatRelease(edgeHigh.vx, edgeHigh.vy, 400)).toBe(true);
    });

    it('is not great too early, too late, backwards, slow or from a tap', () => {
      const flat = at(5, 900);
      const steep = at(80, 900);
      const back = at(160, 900);
      const slow = at(40, GREAT_MIN_SPEED - 20);
      const good = at(40, 900);
      expect(isGreatRelease(flat.vx, flat.vy, 400)).toBe(false);
      expect(isGreatRelease(steep.vx, steep.vy, 400)).toBe(false);
      expect(isGreatRelease(back.vx, back.vy, 400)).toBe(false);
      expect(isGreatRelease(slow.vx, slow.vy, 400)).toBe(false);
      expect(isGreatRelease(good.vx, good.vy, GREAT_MIN_HOLD_MS - 1)).toBe(false);
    });

    it('measures the launch angle above level, with y pointing down', () => {
      expect(launchAngle(1, 0)).toBeCloseTo(0);
      expect(launchAngle(1, -1)).toBeCloseTo(45);
      expect(launchAngle(1, 1)).toBeCloseTo(-45);
    });

    it('adds speed up to the top speed, and never slows anyone down', () => {
      const v = speedUp(300, -400, 1.1);
      expect(Math.hypot(v.vx, v.vy)).toBeCloseTo(550);
      expect(v.vy / v.vx).toBeCloseTo(-400 / 300);
      const fast = speedUp(TOP_SPEED - 10, 0, 1.5);
      expect(fast.vx).toBeCloseTo(TOP_SPEED);
      const over = speedUp(TOP_SPEED + 100, 0, 1.1);
      expect(over.vx).toBeCloseTo(TOP_SPEED + 100);
      expect(speedUp(0, 0, 2)).toEqual({ vx: 0, vy: 0 });
    });
  });

  describe('rounds and the end', () => {
    const s = (id: string, out: boolean, outAt = 0) => ({ id, out, outAt });

    it('goes on while two or more swing, and the last one in wins', () => {
      expect(roundResult([s('a', false), s('b', false), s('c', true, 5)], 3)).toBeNull();
      expect(roundResult([s('a', false), s('b', true, 9), s('c', true, 5)], 3)).toEqual(['a']);
    });

    it('lets the last ones out together share the win', () => {
      expect(roundResult([s('a', true, 9), s('b', true, 9), s('c', true, 5)], 3)).toEqual(['a', 'b']);
    });

    it('ends a solo round when you are out, with no winner', () => {
      expect(roundResult([s('a', false)], 1)).toBeNull();
      expect(roundResult([s('a', true, 4)], 1)).toEqual([]);
    });

    it('gives the round to the one left when a kick leaves one swinging', () => {
      expect(roundResult([s('a', false)], 2)).toEqual(['a']);
    });

    it('places by points with ties sharing a place', () => {
      expect(
        placementsByPoints([
          { id: 'a', points: 4 },
          { id: 'b', points: 9 },
          { id: 'c', points: 4 },
          { id: 'd', points: 0 },
        ]),
      ).toEqual([['b'], ['a', 'c'], ['d']]);
    });

    it('gives an award only when earned, to the first on a tie', () => {
      expect(bestOf([{ value: 0 }, { value: 0 }])).toBeNull();
      const list = [
        { id: 'a', value: 3 },
        { id: 'b', value: 5 },
        { id: 'c', value: 5 },
      ];
      expect(bestOf(list)?.id).toBe('b');
      expect(metres(TILE_SIZE * 12.4)).toBe(12);
    });
  });
});

describe('Swing Rush course', () => {
  const known = new Set(['.', 'H', '=', ...Object.keys(LEGEND)]);

  it('has chunks of one height, with rows of one length and known characters', () => {
    for (const c of CHUNKS) {
      expect(c.grid, c.name).toHaveLength(COURSE_ROWS);
      const width = c.grid[0]!.length;
      for (const row of c.grid) {
        expect(row.length, c.name).toBe(width);
        for (const ch of row) expect(known.has(ch), `${c.name}: '${ch}'`).toBe(true);
      }
      expect(width, c.name).toBeGreaterThanOrEqual(24);
      expect(width, c.name).toBeLessThanOrEqual(40);
    }
  });

  it('keeps the roof under the score strip, and the net row clear of rings, stars and planks', () => {
    // The strip's second row reaches y 226 at most (guide, section 4). The
    // kit's play area starts 16 below the strip, whatever the player count.
    expect(ROOF_BOTTOM).toBe(4 * TILE_SIZE);
    expect(ROOF_BOTTOM).toBeGreaterThanOrEqual(226);
    for (let players = 1; players <= 12; players++) {
      expect(playArea({ players, cellWidth: stripCell(players) }).y, `${players} players`).toBeLessThanOrEqual(ROOF_BOTTOM + 16);
    }
    expect(playArea({ players: 12, cellWidth: stripCell(12) }).y, 'two rows at 12').toBeGreaterThan(200);
    expect(COURSE_ROWS * TILE_SIZE).toBe(1080);
    for (const c of CHUNKS) {
      for (let r = 0; r < 4; r++) expect(c.grid[r], c.name).toMatch(/^T+$/);
      for (const r of [16, 17]) expect(c.grid[r], c.name).toMatch(/^[.H]+$/);
    }
    expect(NET_Y).toBeGreaterThan(15 * TILE_SIZE);
    expect(NET_Y).toBeLessThan(1026);
  });

  it('starts and ends every chunk but the start open, so any two join', () => {
    for (const c of [...EASY, ...MEDIUM, ...HARD]) {
      for (let r = 4; r < COURSE_ROWS; r++) {
        expect(c.grid[r]![0], `${c.name} row ${r}`).not.toMatch(/[HT=m]/);
        expect(c.grid[r]!.at(-1), `${c.name} row ${r}`).not.toMatch(/[HT=m]/);
      }
    }
  });

  it('lines up to twelve on the start pedestal, apart, each with a ring in reach', () => {
    const level = parseLevel(START, makeTileset(SWING_TILES));
    const rings = thingsOf(level, 'ring');
    for (const count of [1, 2, 6, 12]) {
      const spots = Array.from({ length: count }, (_, i) => startSpot(level, i, count));
      for (const [i, p] of spots.entries()) {
        const below = level.cells[(Math.floor(p.y / TILE_SIZE) + 1) * level.cols + Math.floor(p.x / TILE_SIZE)]!;
        expect(level.tiles.types[below]!.name, 'stands on the pedestal').toBe('brick');
        expect(p.x - BODY_SIZE / 2).toBeGreaterThan(CURTAIN_WIDTH + 20);
        expect(chooseRing(p, rings), `spot ${i} of ${count}`).not.toBeNull();
        if (i > 0) expect(spots[i - 1]!.x - p.x).toBeGreaterThanOrEqual(90);
      }
    }
  });

  it('never leaves a gap between rings wider than a great release can cross', () => {
    for (const c of CHUNKS) {
      const xs: number[] = [];
      c.grid.forEach((row) => [...row].forEach((ch, col) => (ch === 'O' || ch === 's' || ch === 'b' ? xs.push(col) : 0)));
      xs.sort((a, b) => a - b);
      expect(xs.length, c.name).toBeGreaterThanOrEqual(4);
      expect(xs[0]!, `${c.name} first ring`).toBeLessThanOrEqual(6);
      expect(c.grid[0]!.length - 1 - xs.at(-1)!, `${c.name} last ring`).toBeLessThanOrEqual(5);
      for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!, `${c.name} gap`).toBeLessThanOrEqual(10);
    }
  });

  it('keeps every pedestal clear of the swings, and lets you kick off from each one', () => {
    const tiles = makeTileset(SWING_TILES);
    for (const c of CHUNKS) {
      const level = parseLevel(c, tiles);
      // Every place a ring hangs, movers included at each cell of their run.
      const rings: { x: number; y: number }[] = [];
      for (const t of level.things) {
        if (t.type === 'ring') rings.push({ x: t.x, y: t.y });
        if (t.type === 'platform' && t.props.tag === RING_TAG) {
          for (let i = 0; i <= Number(t.props.dx ?? 0); i++) {
            for (let j = 0; j <= Number(t.props.dy ?? 0); j++) rings.push({ x: t.x + i * TILE_SIZE, y: t.y + j * TILE_SIZE });
          }
        }
      }
      // Every solid cell below the roof, and every cell a moving pedestal passes.
      const solid = (col: number, row: number) => {
        const type = level.tiles.types[level.cells[row * level.cols + col]!]!;
        return type.tag !== 'roof' && (type.kind === 'solid' || type.kind === 'oneway');
      };
      const cells: { col: number; row: number }[] = [];
      for (let row = 0; row < level.rows; row++) for (let col = 0; col < level.cols; col++) if (solid(col, row)) cells.push({ col, row });
      for (const t of thingsOf(level, 'platform').filter((p) => p.props.kind === 'solid')) {
        for (let i = 0; i <= Number(t.props.dx ?? 0) + t.cols - 1; i++) cells.push({ col: t.col + i, row: t.row });
      }
      for (const r of rings) {
        for (const cell of cells) {
          const nx = Math.max(cell.col * TILE_SIZE, Math.min(r.x, (cell.col + 1) * TILE_SIZE));
          const ny = Math.max(cell.row * TILE_SIZE, Math.min(r.y, (cell.row + 1) * TILE_SIZE));
          expect(Math.hypot(nx - r.x, ny - r.y), `${c.name}: ring at ${r.x},${r.y} by cell ${cell.col},${cell.row}`).toBeGreaterThan(ROPE_MAX + BODY_SIZE / 2);
        }
      }
      // Each pedestal top (a run of cells with open air above) has a ring in reach from somewhere along it.
      const tops = cells.filter((cell) => !cells.some((o) => o.col === cell.col && o.row === cell.row - 1));
      for (const top of tops) {
        const run = tops.filter((o) => o.row === top.row && Math.abs(o.col - top.col) <= 6);
        const reached = run.some((o) => chooseRing({ x: (o.col + 0.5) * TILE_SIZE, y: o.row * TILE_SIZE - BODY_SIZE / 2 }, rings.map((r, i) => ({ ...r, id: `${i}` }))));
        expect(reached, `${c.name}: top at ${top.col},${top.row}`).toBe(true);
      }
    }
  });

  it('builds the same course from the same seed: the start, every easy, every medium, then hard ones', () => {
    const a = courseChunks(42);
    const b = courseChunks(42);
    expect(a.map((c) => c.name)).toEqual(b.map((c) => c.name));
    expect(a[0]).toBe(START);
    expect(new Set(a.slice(1, 6))).toEqual(new Set(EASY));
    expect(new Set(a.slice(6, 11))).toEqual(new Set(MEDIUM));
    for (const c of a.slice(11)) expect(HARD).toContain(c);
    const cols = a.reduce((n, c) => n + c.grid[0]!.length, 0);
    expect(cols).toBeGreaterThanOrEqual(COURSE_MIN_COLS);
    const orders = new Set([1, 2, 3, 4, 5, 6].map((seed) => courseChunks(seed).map((c) => c.name).join()));
    expect(orders.size).toBeGreaterThan(1);
  });

  it('is far longer than the camera can scroll in a round', () => {
    const camera = CAMERA_MAX * (ROUND_LIMIT_MS / 1000);
    expect(COURSE_MIN_COLS * TILE_SIZE).toBeGreaterThan(camera * 1.5);
  });

  it('passes the kit level checks, chunk by chunk and stitched', () => {
    const tiles = makeTileset(SWING_TILES);
    for (const c of CHUNKS) {
      expect(validateLevel(c, { tiles, types: THING_TYPES, spawns: 0, require: c === START ? ['start'] : [] }), c.name).toEqual([]);
    }
    for (const seed of [1, 2, 3]) {
      const source = courseSource(seed);
      expect(validateLevel(source, { tiles, types: THING_TYPES, spawns: 0, require: ['start', 'ring', 'star'] })).toEqual([]);
      const level = parseLevel(source, tiles);
      expect(level.tile).toBe(TILE_SIZE);
      expect(level.height).toBe(1080);
      expect(thingsOf(level, 'ring').length).toBeGreaterThan(150);
      expect(thingsOf(level, 'platform').filter((p) => p.props.tag === RING_TAG).length).toBeGreaterThan(10);
      // Rings and stars hang in open air, never inside a tile.
      for (const t of [...thingsOf(level, 'ring'), ...thingsOf(level, 'star')]) {
        expect(level.tiles.types[level.cells[t.row * level.cols + t.col]!]!.kind, `${t.id}`).toBe('empty');
      }
    }
  });

  it('lines players up in an order drawn from the seed', () => {
    const ids = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
    expect(startOrder(7, ids)).toEqual(startOrder(7, ids));
    expect([...startOrder(7, ids)].sort()).toEqual(ids);
    const firsts = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((seed) => startOrder(seed, ids)[0]));
    expect(firsts.size).toBeGreaterThan(1);
  });
});
