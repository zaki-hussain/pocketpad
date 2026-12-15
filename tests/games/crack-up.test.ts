import { describe, expect, it } from 'vitest';

import { AREA, CRACKED, HOLE, MAX_TILE, SIZES, WHOLE, geometry, makeFloor, mirrorGroup, sizeFor, spawnSpots } from '../../client/src/games/crack-up/floor.ts';
import type { Floor, FloorSize } from '../../client/src/games/crack-up/floor.ts';
import game, { ROUND_LIMIT_MS, WIN_POINTS } from '../../client/src/games/crack-up/host.ts';
import type { Saved } from '../../client/src/games/crack-up/host.ts';
import {
  CREDIT_MS,
  GIVE_MS,
  LAST_QUAKE,
  QUAKE_EVERY_MS,
  QUAKE_FIRST_MS,
  QUAKE_UNDER_FROM,
  SHOVE_GAP_MS,
  SHUDDER_MS,
  STEP_IN,
  World,
} from '../../client/src/games/crack-up/world.ts';
import type { FallCause, Walker, WorldEvents } from '../../client/src/games/crack-up/world.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import type { GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

const STEP = 1000 / 60;
const SMALL = SIZES[0]!;
const LARGE = SIZES[SIZES.length - 1]!;

// ---------------------------------------------------------------------------
// The floor
// ---------------------------------------------------------------------------

/** Every tile still there can be reached from every other. */
function connected(floor: Floor): boolean {
  const { cols, rows, cells } = floor;
  const start = cells.findIndex((v) => v !== HOLE);
  const seen = new Set([start]);
  const todo = [start];
  while (todo.length > 0) {
    const i = todo.pop()!;
    const c = i % cols;
    const r = Math.floor(i / cols);
    for (const [dc, dr] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nc = c + dc;
      const nr = r + dr;
      const j = nr * cols + nc;
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows || cells[j] === HOLE || seen.has(j)) continue;
      seen.add(j);
      todo.push(j);
    }
  }
  return seen.size === cells.filter((v) => v !== HOLE).length;
}

describe('Crack Up floor', () => {
  it('grows with the player count, about 20 to 35 tiles each, and fits the TV under the score strip', () => {
    for (let n = 2; n <= 12; n++) {
      const size = sizeFor(n);
      const each = (size.cols * size.rows) / n;
      expect(each).toBeGreaterThanOrEqual(19);
      expect(each).toBeLessThanOrEqual(39);
      const geo = geometry(size);
      expect(geo.tile).toBeLessThanOrEqual(MAX_TILE);
      expect(geo.tile).toBeGreaterThanOrEqual(72);
      expect(geo.x).toBeGreaterThanOrEqual(AREA.x);
      expect(geo.y).toBeGreaterThanOrEqual(AREA.y);
      expect(geo.x + geo.cols * geo.tile).toBeLessThanOrEqual(AREA.x + AREA.w);
      expect(geo.y + geo.rows * geo.tile).toBeLessThanOrEqual(AREA.y + AREA.h);
    }
    expect(sizeFor(2)).toEqual({ cols: 11, rows: 7 });
    expect(sizeFor(12)).toEqual({ cols: 21, rows: 11 });
  });

  it('spreads the spawns round the floor, every one at least two tiles from the next', () => {
    for (let n = 2; n <= 12; n++) {
      const size = sizeFor(n);
      const spots = spawnSpots(size, n);
      expect(spots).toHaveLength(n);
      for (const s of spots) {
        expect(s.c).toBeGreaterThanOrEqual(1);
        expect(s.r).toBeGreaterThanOrEqual(1);
        expect(s.c).toBeLessThanOrEqual(size.cols - 2);
        expect(s.r).toBeLessThanOrEqual(size.rows - 2);
      }
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          expect(Math.max(Math.abs(spots[i]!.c - spots[j]!.c), Math.abs(spots[i]!.r - spots[j]!.r))).toBeGreaterThanOrEqual(2);
        }
      }
    }
  });

  it('starts round 1 whole, and later rounds with a few lone holes and cracks, mirrored both ways, clear of the spawns', () => {
    for (const size of SIZES) {
      const first = makeFloor(size, size.upTo, 1, createRandom(5));
      expect(first.cells.every((v) => v === WHOLE)).toBe(true);
      for (let seed = 1; seed <= 40; seed++) {
        const floor = makeFloor(size, size.upTo, 2, createRandom(seed));
        const { cols, rows, cells } = floor;
        const holes = cells.filter((v) => v === HOLE).length;
        const cracked = cells.filter((v) => v === CRACKED).length;
        expect(holes).toBeGreaterThan(0);
        expect(cracked).toBeGreaterThan(0);
        expect(holes).toBeLessThanOrEqual(cells.length * 0.08);
        expect(cracked).toBeLessThanOrEqual(cells.length * 0.12);
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const v = cells[r * cols + c];
            expect(cells[r * cols + (cols - 1 - c)]).toBe(v);
            expect(cells[(rows - 1 - r) * cols + c]).toBe(v);
          }
        }
        for (const s of floor.spawns) {
          for (let r = s.r - 1; r <= s.r + 1; r++) for (let c = s.c - 1; c <= s.c + 1; c++) expect(cells[r * cols + c]).toBe(WHOLE);
        }
        if (!connected(floor)) throw new Error(`seed ${seed} cuts the ${cols}×${rows} floor in two`);
      }
    }
  });

  it('makes the same floor from the same seed', () => {
    const a = makeFloor(LARGE, 12, 3, createRandom(42));
    const b = makeFloor(LARGE, 12, 3, createRandom(42));
    expect(a.cells).toEqual(b.cells);
    expect(a.groups).toEqual(b.groups);
  });

  it('puts every tile in exactly one mirror group for the quakes', () => {
    for (const size of SIZES) {
      const floor = makeFloor(size, 2, 1, createRandom(3));
      const all = floor.groups.flat().sort((a, b) => a - b);
      expect(all).toEqual(Array.from({ length: size.cols * size.rows }, (_, i) => i));
      for (const group of floor.groups) expect(group.slice().sort()).toEqual(mirrorGroup(size, group[0]! % size.cols, Math.floor(group[0]! / size.cols)).sort());
    }
  });
});

// ---------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------

interface Log {
  falls: { id: string; by: string | null; cause: FallCause }[];
  cracks: number[];
  gives: number[];
  shudders: number[];
  quakes: number[];
}

/** A world on a whole floor, with a fake clock. */
function rig(size: FloorSize = SMALL, seed = 1) {
  const log: Log = { falls: [], cracks: [], gives: [], shudders: [], quakes: [] };
  const events: Partial<WorldEvents> = {
    fall: (w, by, cause) => void log.falls.push({ id: w.id, by: by?.id ?? null, cause }),
    crack: (_w, tile) => void log.cracks.push(tile),
    give: (tile) => void log.gives.push(tile),
    shudder: (n) => void log.shudders.push(n),
    quake: (n) => void log.quakes.push(n),
  };
  const floor = makeFloor(size, 2, 1, createRandom(seed));
  const world = new World(floor, events, 0);
  let now = 0;
  const api = {
    world,
    log,
    get now() {
      return now;
    },
    at: (c: number, r: number) => r * size.cols + c,
    /** Moves the clock on, one step at a time. */
    wait(ms: number, each?: () => void): void {
      const steps = Math.round(ms / STEP);
      for (let i = 0; i < steps; i++) {
        each?.();
        now += STEP;
        world.step(1 / 60, now);
      }
    },
    /** Holds the stick until the walker is at (`x`, `y`), in a straight line, then lets go and waits 300 ms. */
    walkTo(w: Walker, x: number, y = w.y, limitMs = 5000): void {
      for (let spent = 0; spent < limitMs && !w.out; spent += STEP) {
        const dx = x - w.x;
        const dy = y - w.y;
        if (Math.abs(dx) < 0.03 && Math.abs(dy) < 0.03) break;
        const d = Math.hypot(dx, dy);
        w.sx = d > 0.15 ? dx / d : dx / 0.15;
        w.sy = d > 0.15 ? dy / d : dy / 0.15;
        now += STEP;
        world.step(1 / 60, now);
      }
      w.sx = 0;
      w.sy = 0;
      api.wait(300);
    },
  };
  return api;
}

describe('Crack Up rules', () => {
  it('cracks the tile a walker starts on, and every whole tile it steps onto', () => {
    const t = rig();
    const w = t.world.addWalker('a', 3, 3, 0);
    expect(t.world.cells[t.at(3, 3)]).toBe(CRACKED);
    t.walkTo(w, 5.5);
    expect(w.out).toBe(false);
    expect(t.world.cells[t.at(4, 3)]).toBe(CRACKED);
    expect(t.world.cells[t.at(5, 3)]).toBe(CRACKED);
    expect(t.world.cells[t.at(6, 3)]).toBe(WHOLE);
    expect(w.cracks).toBe(2);
    expect(t.log.cracks).toEqual([t.at(4, 3), t.at(5, 3)]);
  });

  it('drops a walker who stops on a crack a beat after stepping onto it, and the tile with them', () => {
    const t = rig();
    const w = t.world.addWalker('a', 3, 3, 0);
    t.walkTo(w, 4.5);
    t.walkTo(w, 3.5);
    // Back on its first tile, stopped: it is giving way, not gone yet.
    expect(w.out).toBe(false);
    expect(t.log.gives).toEqual([t.at(3, 3)]);
    expect(t.world.giveAt[t.at(3, 3)]).toBeLessThan(Infinity);
    t.wait(GIVE_MS);
    expect(w.out).toBe(true);
    expect(t.world.cells[t.at(3, 3)]).toBe(HOLE);
    expect(t.log.falls).toEqual([{ id: 'a', by: null, cause: 'crack' }]);
  });

  it('lets a walker who keeps moving cross cracks, straight or corner to corner, and leaves them cracked', () => {
    const t = rig();
    const a = t.world.addWalker('a', 1, 1, 0);
    t.world.cells[t.at(2, 1)] = CRACKED;
    t.world.cells[t.at(3, 1)] = CRACKED;
    t.walkTo(a, 5.5);
    expect(a.out).toBe(false);
    // Corner to corner, the longest way over a tile.
    const b = t.world.addWalker('b', 2, 4, t.now);
    t.world.cells[t.at(3, 5)] = CRACKED;
    t.walkTo(b, 4.5, 6.5);
    t.wait(GIVE_MS);
    expect(a.out || b.out).toBe(false);
    expect(t.log.falls).toEqual([]);
    // Each crack gave way with nobody on it, so it settled back, cracked, for the next one.
    expect(t.log.gives).toEqual(expect.arrayContaining([t.at(2, 1), t.at(3, 1), t.at(3, 5)]));
    for (const [c, r] of [
      [2, 1],
      [3, 1],
      [3, 5],
    ] as const) {
      expect(t.world.cells[t.at(c, r)]).toBe(CRACKED);
      expect(t.world.giveAt[t.at(c, r)]).toBe(Infinity);
    }
    // Their first tiles stay cracked too.
    expect(t.world.cells[t.at(1, 1)]).toBe(CRACKED);
    expect(t.world.cells[t.at(2, 4)]).toBe(CRACKED);
  });

  it('lets feet go a little past a border before the next tile counts', () => {
    const t = rig();
    const w = t.world.addWalker('a', 3, 3, 0);
    w.x = 4 + STEP_IN * 0.5;
    t.wait(STEP);
    expect(w.on).toBe(t.at(3, 3));
    expect(t.world.cells[t.at(4, 3)]).toBe(WHOLE);
    w.x = 3.9;
    t.wait(STEP);
    expect(w.out).toBe(false);
    w.x = 4 + STEP_IN * 1.5;
    t.wait(STEP);
    expect(w.on).toBe(t.at(4, 3));
    expect(t.world.cells[t.at(4, 3)]).toBe(CRACKED);
  });

  it('drops a walker that walks off the floor or into a hole', () => {
    const t = rig();
    const a = t.world.addWalker('a', 0, 3, 0);
    t.walkTo(a, -1);
    expect(t.log.falls).toEqual([{ id: 'a', by: null, cause: 'hole' }]);

    const b = t.world.addWalker('b', 5, 1, 0);
    t.world.cells[t.at(6, 1)] = HOLE;
    t.walkTo(b, 7);
    expect(t.log.falls.at(-1)).toEqual({ id: 'b', by: null, cause: 'hole' });
  });

  it('restarts the beat for each new step: two players over one crack in turn', () => {
    const t = rig();
    const a = t.world.addWalker('a', 1, 2, 0);
    const b = t.world.addWalker('b', 3, 3, 0);
    const crack = t.at(3, 2);
    t.world.cells[crack] = CRACKED;
    // a runs over it and on; b, just below, walks up onto it behind a, and stops in the middle.
    a.sx = 1;
    let aOn = -1;
    let bOn = -1;
    t.wait(3000, () => {
      if (aOn < 0 && a.on === crack) aOn = t.now;
      if (bOn < 0 && b.on === crack) bOn = t.now;
      if (a.x > 5.5) a.sx = 0;
      b.sy = aOn >= 0 && t.now >= aOn + 250 && b.y > 2.5 ? -1 : 0;
      // When a's beat would have ended, b is on it, and it has not broken.
      if (aOn >= 0 && Math.abs(t.now - (aOn + GIVE_MS + STEP)) < STEP / 2) {
        expect(b.on).toBe(crack);
        expect(t.world.cells[crack]).toBe(CRACKED);
      }
    });
    expect(bOn - aOn).toBeGreaterThan(200);
    expect(bOn - aOn).toBeLessThan(GIVE_MS);
    expect(a.out).toBe(false);
    expect(b.out).toBe(true);
    expect(b.outAt - bOn).toBeGreaterThanOrEqual(GIVE_MS - STEP);
    expect(b.outAt - bOn).toBeLessThan(GIVE_MS + STEP * 2);
    expect(t.world.cells[crack]).toBe(HOLE);
    expect(t.log.falls).toEqual([{ id: 'b', by: null, cause: 'crack' }]);
  });

  it('takes everyone on a giving tile down; whoever was on it already was knocked in by the one who stepped on', () => {
    const t = rig();
    const a = t.world.addWalker('a', 3, 3, 0);
    const b = t.world.addWalker('b', 5, 3, 0);
    // a stands at the top of its tile; b walks in along the bottom, without touching, and stops.
    a.y = 3.15;
    b.y = 3.85;
    t.walkTo(b, 3.5);
    expect(a.out || b.out).toBe(false);
    t.wait(GIVE_MS);
    expect(a.out && b.out).toBe(true);
    expect(t.log.falls).toEqual(
      expect.arrayContaining([
        { id: 'b', by: null, cause: 'crack' },
        { id: 'a', by: 'b', cause: 'crack' },
      ]),
    );
  });

  it('shakes both tiles when one walks into another: whoever stays put falls, the one walked into by the walker', () => {
    const t = rig();
    const a = t.world.addWalker('a', 3, 3, 0);
    const b = t.world.addWalker('b', 6, 3, 0);
    // b walks left into a, who stands still on its cracked first tile.
    b.sx = -1;
    t.wait(2500, () => {
      if (t.log.gives.length > 0) b.sx = 0;
    });
    expect(t.log.gives.sort()).toEqual([t.at(3, 3), t.at(4, 3)].sort());
    expect(a.out && b.out).toBe(true);
    expect(t.log.falls).toEqual(
      expect.arrayContaining([
        { id: 'a', by: 'b', cause: 'crack' },
        { id: 'b', by: null, cause: 'crack' },
      ]),
    );

    // The same bump, but both walk off their tiles in time.
    const u = rig();
    const c = u.world.addWalker('c', 3, 3, 0);
    const d = u.world.addWalker('d', 6, 3, 0);
    d.sx = -1;
    u.wait(2500, () => {
      if (u.log.gives.length === 0) return;
      // One tile down, one tile up.
      d.sx = 0;
      c.sy = c.y < 4.5 ? 1 : 0;
      d.sy = d.y > 2.5 ? -1 : 0;
    });
    expect(c.out || d.out).toBe(false);
    expect(u.world.cells[u.at(3, 3)]).toBe(CRACKED);
    expect(u.world.cells[u.at(4, 3)]).toBe(CRACKED);
  });

  it('shoves whoever is in front about a tile and a half, cracking the tiles they slide onto', () => {
    const t = rig();
    const a = t.world.addWalker('a', 3, 3, 0);
    const b = t.world.addWalker('b', 4, 3, 0);
    a.face = 0;
    expect(t.world.shove(a, t.now)).toEqual([b]);
    t.wait(1000);
    expect(b.out).toBe(false);
    expect(b.x - 4.5).toBeGreaterThan(1.4);
    expect(b.x - 4.5).toBeLessThan(1.8);
    expect(t.world.cells[t.at(5, 3)]).toBe(CRACKED);
    expect(b.cracks).toBe(1);
  });

  it('misses anyone behind or out of reach, and rests between shoves', () => {
    const t = rig();
    const a = t.world.addWalker('a', 3, 3, 0);
    t.world.addWalker('b', 1, 3, 0);
    t.world.addWalker('c', 6, 3, 0);
    a.face = 0;
    expect(t.world.shove(a, t.now)).toEqual([]);
    expect(t.world.shove(a, t.now + SHOVE_GAP_MS - 1)).toBeNull();
    expect(t.world.shove(a, t.now + SHOVE_GAP_MS)).toEqual([]);
  });

  it('lets a shove carry a walker over a crack, but not off one it ends on', () => {
    const t = rig();
    const a = t.world.addWalker('a', 3, 3, 0);
    const b = t.world.addWalker('b', 4, 3, 0);
    t.world.cells[t.at(5, 3)] = CRACKED;
    a.face = 0;
    t.world.shove(a, t.now);
    t.wait(1500);
    expect(b.out).toBe(false);
    expect(b.on).toBe(t.at(6, 3));
    expect(t.world.cells[t.at(5, 3)]).toBe(CRACKED);

    // Two cracks in a row: the slide ends on one, and steering does not get the walker off it.
    const u = rig();
    const c = u.world.addWalker('c', 3, 3, 0);
    const d = u.world.addWalker('d', 4, 3, 0);
    u.world.cells[u.at(5, 3)] = CRACKED;
    u.world.cells[u.at(6, 3)] = CRACKED;
    c.face = 0;
    u.world.shove(c, u.now);
    u.wait(1500, () => {
      d.sy = 1;
    });
    expect(d.out).toBe(true);
    expect(u.log.falls).toEqual([{ id: 'd', by: 'c', cause: 'crack' }]);
  });

  it('counts a fall soon after a shove as the shover’s knock-out', () => {
    const t = rig();
    const a = t.world.addWalker('a', 3, 3, 0);
    const b = t.world.addWalker('b', 4, 3, 0);
    t.world.cells[t.at(5, 3)] = HOLE;
    a.face = 0;
    t.world.shove(a, t.now);
    t.wait(1000);
    expect(b.out).toBe(true);
    expect(t.log.falls).toEqual([{ id: 'b', by: 'a', cause: 'hole' }]);

    // Long after the shove, a fall is nobody's.
    const u = rig();
    const c = u.world.addWalker('c', 3, 3, 0);
    const d = u.world.addWalker('d', 4, 3, 0);
    c.face = 0;
    u.world.shove(c, u.now);
    u.wait(CREDIT_MS + 200);
    u.walkTo(d, 4.5);
    u.wait(GIVE_MS);
    expect(u.log.falls).toEqual([{ id: 'd', by: null, cause: 'crack' }]);
  });

  it('shudders, then quakes from 40 s: cracked tiles nobody stands on break, and a tenth of the whole floor cracks', () => {
    const t = rig(SMALL, 9);
    const a = t.world.addWalker('a', 3, 3, 0);
    t.walkTo(a, 5.5);
    t.wait(QUAKE_FIRST_MS - SHUDDER_MS - t.now - STEP);
    expect(t.log.shudders).toEqual([]);
    t.wait(STEP * 2);
    expect(t.log.shudders).toEqual([1]);
    const planned = [...t.world.planned];
    const whole = t.world.cells.filter((v) => v === WHOLE).length;
    expect(planned.length).toBeGreaterThanOrEqual(Math.ceil(whole * 0.1));
    expect(planned.length).toBeLessThanOrEqual(Math.ceil(whole * 0.1) + 3);
    // The coming quake will break the trail, not the tile under the walker.
    expect(t.world.willBreak(t.at(3, 3))).toBe(true);
    expect(t.world.willBreak(t.at(5, 3))).toBe(false);

    t.wait(QUAKE_FIRST_MS - t.now + STEP);
    expect(t.log.quakes).toEqual([1]);
    expect(a.out).toBe(false);
    expect(t.world.cells[t.at(3, 3)]).toBe(HOLE);
    expect(t.world.cells[t.at(4, 3)]).toBe(HOLE);
    expect(t.world.cells[t.at(5, 3)]).toBe(CRACKED);
    for (const i of planned) expect(t.world.cells[i]).toBe(CRACKED);
    // Mirrored: the scatter is the same in every quarter.
    const { cols, rows } = SMALL;
    for (const i of planned) {
      const c = i % cols;
      const r = Math.floor(i / cols);
      expect(planned).toContain(r * cols + (cols - 1 - c));
      expect(planned).toContain((rows - 1 - r) * cols + c);
    }
  });

  it('from the third quake, breaks the tile under a player who stood still, but not one stepped onto in the shudder', () => {
    const t = rig(SMALL, 4);
    const idle = t.world.addWalker('idle', 2, 2, 0);
    const mover = t.world.addWalker('mover', 7, 4, 0);
    // Keep a whole tile next to the mover until the shudder before the third quake.
    t.world.planned.clear();
    const third = t.world.quakeTime(QUAKE_UNDER_FROM);
    t.wait(third - SHUDDER_MS - t.now + STEP * 2, () => {
      for (const i of [t.at(8, 4), t.at(2, 2), t.at(7, 4)]) t.world.planned.delete(i);
    });
    expect(t.world.shuddering).toBe(QUAKE_UNDER_FROM);
    t.world.planned.delete(t.at(8, 4));
    expect(t.world.cells[t.at(8, 4)]).toBe(WHOLE);
    expect(t.world.willBreak(t.at(2, 2))).toBe(true);
    t.walkTo(mover, 8.5);
    expect(t.world.willBreak(t.at(8, 4))).toBe(false);
    t.wait(third - t.now + STEP);
    expect(t.log.quakes).toContain(QUAKE_UNDER_FROM);
    expect(idle.out).toBe(true);
    expect(idle.cause).toBe('quake');
    expect(mover.out).toBe(false);
  });

  for (const size of [SMALL, LARGE]) {
    it(`ends every round by the last quake on a ${size.cols}×${size.rows} floor, even for players who always find a fresh tile`, () => {
      const t = rig(size, 11);
      const spots = spawnSpots(size, size.upTo);
      const walkers = spots.map((s, i) => t.world.addWalker(`w${i}`, s.c, s.r, 0));
      /** During each shudder, step onto the nearest whole tile next door, if there is one. */
      const dance = (): void => {
        for (const w of walkers) {
          w.sx = 0;
          w.sy = 0;
          if (w.out || !t.world.shuddering) continue;
          const c = w.on % size.cols;
          const r = Math.floor(w.on / size.cols);
          if (t.world.crackedAt[w.on]! >= t.world.shudderAt) {
            // Stay in the middle of the fresh tile.
            w.sx = Math.max(-1, Math.min(1, (c + 0.5 - w.x) * 4));
            w.sy = Math.max(-1, Math.min(1, (r + 0.5 - w.y) * 4));
            continue;
          }
          for (const [dc, dr] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ] as const) {
            const nc = c + dc;
            const nr = r + dr;
            if (nc < 0 || nr < 0 || nc >= size.cols || nr >= size.rows) continue;
            if (t.world.cells[nr * size.cols + nc] !== WHOLE) continue;
            w.sx = dc;
            w.sy = dr;
            break;
          }
        }
      };
      const lastQuake = t.world.quakeTime(LAST_QUAKE);
      t.wait(lastQuake + STEP * 2, dance);
      // Some kept going past the third quake, so the dance works...
      expect(Math.max(...walkers.map((w) => w.outAt))).toBeGreaterThan(t.world.quakeTime(QUAKE_UNDER_FROM));
      // ...and still nobody is left once the last quake has struck.
      expect(walkers.every((w) => w.out)).toBe(true);
      expect(Math.max(...walkers.map((w) => w.outAt))).toBeLessThanOrEqual(lastQuake + STEP);
      expect(lastQuake).toBeLessThanOrEqual(QUAKE_FIRST_MS + 6 * QUAKE_EVERY_MS);
      expect(lastQuake).toBeLessThan(ROUND_LIMIT_MS);
    });
  }
});

// ---------------------------------------------------------------------------
// The game
// ---------------------------------------------------------------------------

const status = (t: ReturnType<typeof playGame<Saved>>, id: string): StatusPanelPart => {
  const screen = t.screen(id)!;
  return screen.template === 'message' ? (screen as MessageScreen).status : (screen as GamepadScreen).status!;
};

function start(o: Parameters<typeof playGame<Saved>>[1] = {}) {
  const t = playGame(game, o);
  t.go();
  t.run(50);
  return t;
}

/** Where a player stands, in tiles, from where their avatar was drawn. */
function tileOf(t: ReturnType<typeof playGame<Saved>>, id: string, players: number): { x: number; y: number } {
  const geo = geometry(sizeFor(players));
  const at = t.avatarOf(id)!;
  return { x: (at.x - geo.x) / geo.tile, y: (at.y + geo.tile * 0.28 - geo.y) / geo.tile };
}

describe('Crack Up', () => {
  it('gives every phone a stick, Shove with its rest, and the points; the TV counts down to the first quake', () => {
    const t = start({ players: 2 });
    for (const id of ['p1', 'p2']) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move' });
      expect(screen.right).toEqual([{ type: 'button', id: 'shove', label: 'Shove', icon: 'push', cooldownMs: 900 }]);
      expect(screen.status).toMatchObject({ id: 'state', score: 0 });
    }
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 0, out: false },
      { playerId: 'p2', value: 0, out: false },
    ]);
    expect(t.hud.timers.at(-1)).toEqual({ endsAt: expect.any(Number), totalMs: QUAKE_FIRST_MS });
  });

  it('starts players apart on whole floor, twelve of them too', () => {
    const t = start({ players: 12 });
    const spots = Array.from({ length: 12 }, (_, i) => tileOf(t, `p${i + 1}`, 12));
    for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) expect(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y)).toBeGreaterThanOrEqual(1.9);
  });

  /** Walks a player one tile away from their start and back, and stops there, on their own crack. */
  async function stopOnOwnCrack(t: ReturnType<typeof playGame<Saved>>, id: string, players: number): Promise<void> {
    const from = tileOf(t, id, players);
    const dir = from.x < sizeFor(players).cols / 2 ? 1 : -1;
    t.link.axis(id, 'move', dir, 0);
    t.run(600);
    await t.runUntil(() => {
      const back = Math.abs(tileOf(t, id, players).x - from.x) < 0.25;
      t.link.axis(id, 'move', back ? 0 : -dir, 0);
      return back;
    }, 3000);
  }

  it('drops a player who stops on a crack; the other takes the round and the points', async () => {
    const t = start({ players: 2, options: { rounds: 1 } });
    await stopOnOwnCrack(t, 'p1', 2);
    expect(status(t, 'p1').title).toBeUndefined();
    await t.runUntil(() => status(t, 'p1').title === 'Out', GIVE_MS + 500);
    expect(t.sfx).toContain('tap');
    expect(status(t, 'p1')).toMatchObject({ title: 'Out', text: 'Crack', place: 2, tone: 'bad', score: 0 });
    expect(status(t, 'p2')).toMatchObject({ title: 'Round win', icon: 'crown', score: 1 + WIN_POINTS });
    expect(t.hud.banners.at(-1)).toBe('P2 wins');
    await t.runUntil(() => t.session.state === 'ended', 20_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p2'], ['p1']]);
    expect(outcome.result.awards).toEqual([{ playerId: 'p1', title: 'Heavy feet', value: expect.any(String) }]);
  });

  it('shoves a rival back onto a crack: by whom on their phone, a knock-out point for the shover', async () => {
    const t = start({ players: 2, options: { rounds: 1 } });
    const a = tileOf(t, 'p1', 2);
    const dir = a.x < 5.5 ? 1 : -1;
    // The rival walks two tiles towards p1, who walks up and shoves them back onto their own cracks.
    t.link.axis('p2', 'move', -dir, 0);
    t.run(750);
    t.link.axis('p2', 'move', 0, 0);
    t.run(300);
    const b = tileOf(t, 'p2', 2);
    await t.runUntil(() => {
      const here = tileOf(t, 'p1', 2);
      const gap = Math.abs(b.x - here.x);
      t.link.axis('p1', 'move', gap > 1.1 ? dir : 0, 0);
      return gap <= 1.1;
    }, 6000);
    t.run(200);
    t.link.event('p1', 'shove', { n: 'down' });
    // The rival tries to walk off the crack, but cannot steer in time.
    t.link.axis('p2', 'move', 0, 1);
    await t.runUntil(() => status(t, 'p2').title === 'Out', 3000);
    expect(t.sfx).toContain('push');
    expect(status(t, 'p2')).toMatchObject({ title: 'Out', text: 'by P1', place: 2 });
    expect(t.sfx).toContain('crumble');
    // One for outlasting, one for the knock-out, two for the round.
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win', score: 2 + WIN_POINTS });
    await t.runUntil(() => t.session.state === 'ended', 20_000);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.awards).toContainEqual({ playerId: 'p1', title: 'Most shoves', value: '1' });
  });

  for (const players of [2, 12]) {
    it(`ends every round of idle players at the third quake, well inside 100 s, as a draw (${players} players)`, async () => {
      const t = start({ players });
      const third = QUAKE_FIRST_MS + (QUAKE_UNDER_FROM - 1) * QUAKE_EVERY_MS;
      const lengths: number[] = [];
      for (let round = 1; round <= 3; round++) {
        // Round end saves the next round; wait for that round's clock to start.
        if (round > 1) await t.runUntil(() => t.hud.interstitials.length === round - 1 && t.hud.timers.at(-1) != null, 10_000);
        const spent = await t.runUntil(() => t.hud.banners.filter((b) => b === 'Draw').length === round, ROUND_LIMIT_MS);
        lengths.push(spent);
        for (let i = 1; i <= players; i++) expect(status(t, `p${i}`)).toMatchObject({ title: 'Draw', place: 1 });
      }
      for (const ms of lengths) {
        expect(ms).toBeGreaterThanOrEqual(third - 100);
        expect(ms).toBeLessThan(third + 1000);
      }
      expect(t.hud.banners).toContain('Quake');
      expect(t.sfx).toContain('explode');
      await t.runUntil(() => t.session.state === 'ended', 10_000);
      await settle();
      const outcome = t.ended[0]!;
      if (outcome.type !== 'finished') throw new Error('not finished');
      // Everyone drew every round: one shared place, no awards.
      expect(outcome.result.placements).toEqual([Array.from({ length: players }, (_, i) => `p${i + 1}`)]);
    });
  }

  it('says Quake on the phone of a player a quake takes, and the one who stepped to a fresh tile wins', async () => {
    const t = start({ players: 3 });
    const third = QUAKE_FIRST_MS + (QUAKE_UNDER_FROM - 1) * QUAKE_EVERY_MS;
    // Everyone stands still; in the third shudder p1 steps one tile towards the middle.
    t.run(third - SHUDDER_MS + 200);
    const from = tileOf(t, 'p1', 3);
    t.link.axis('p1', 'move', 0, from.y < 3.5 ? 1 : -1);
    t.run(450);
    t.link.axis('p1', 'move', 0, 0);
    await t.runUntil(() => status(t, 'p2').title === 'Out', 3000);
    for (const id of ['p2', 'p3']) expect(status(t, id)).toMatchObject({ title: 'Out', text: 'Quake', place: 2 });
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win', score: 2 + WIN_POINTS });
  });

  it('saves each round with its floor, and a refresh replays it with the points kept', async () => {
    const t = start({ players: 2 });
    const first = t.saved()!;
    expect(first).toMatchObject({ round: 1, points: { p1: 0, p2: 0 }, knocks: { p1: 0, p2: 0 } });
    await stopOnOwnCrack(t, 'p1', 2);
    await t.runUntil(() => t.saved()?.round === 2, 30_000);
    const saved = t.saved()!;
    expect(saved.points).toEqual({ p1: 0, p2: 1 + WIN_POINTS });
    expect(saved.cracks.p1).toBeGreaterThan(0);
    expect(saved.seed).not.toBe(first.seed);

    const back = start({ players: 2, resume: saved });
    expect(back.saved()).toEqual(saved);
    expect(status(back, 'p2').score).toBe(1 + WIN_POINTS);
    expect(back.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 0, out: false },
      { playerId: 'p2', value: 1 + WIN_POINTS, out: false },
    ]);
  });

  it('saves the next round at round end, and a refresh after the last round goes straight to the results', async () => {
    const t = start({ players: 2, options: { rounds: 2 } });
    await stopOnOwnCrack(t, 'p1', 2);
    await t.runUntil(() => t.saved()?.round === 2, 30_000);
    const between = t.saved()!;
    expect(between.points.p2).toBe(1 + WIN_POINTS);

    // A refresh in the break plays round 2 with round 1's points kept.
    const next = start({ players: 2, options: { rounds: 2 }, resume: between });
    expect(next.saved()).toMatchObject({ round: 2, seed: between.seed, points: between.points });
    expect(next.session.state).toBe('running');

    // A refresh after the last round has nothing left to play.
    const done = playGame(game, { players: 2, options: { rounds: 2 }, resume: { ...between, round: 3 } });
    expect(done.session.state).toBe('ended');
    await settle();
    const outcome = done.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([['p2'], ['p1']]);
  });

  it('plays the number of rounds the host chose', async () => {
    const t = start({ players: 2, options: { rounds: 2 } });
    await t.runUntil(() => t.session.state === 'ended', 300_000);
    expect(t.hud.interstitials).toEqual(['Round 2']);
  });

  it('takes a kicked player out at once, and plays on', () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p3');
    t.run(100);
    expect(t.avatarOf('p3')).toBeUndefined();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p2']);
    expect(t.screen('p1')!.template).toBe('gamepad');
    expect(t.session.state).toBe('running');
  });

  it('gives the round to the last one left when a kick leaves one standing', async () => {
    const t = start({ players: 3 });
    await stopOnOwnCrack(t, 'p3', 3);
    t.run(1500);
    expect(status(t, 'p3').title).toBe('Out');
    t.link.remove('p2');
    t.run(100);
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win' });
  });

  it('shows a player whose phone has gone as asleep, still standing', () => {
    const t = start({ players: 2 });
    t.link.disconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    t.link.reconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).toBe('idle');
    expect(t.screen('p2')!.template).toBe('gamepad');
  });

  it('runs a busy game with twelve players to the end, everyone placed', async () => {
    const t = start({ players: 12 });
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      for (let i = 1; i <= 12; i++) {
        const a = (frame / 50 + i) * 1.7;
        if (frame % 12 === i % 12) t.link.axis(`p${i}`, 'move', Math.cos(a), Math.sin(a));
        if (frame % 30 === i) t.link.event(`p${i}`, 'shove', { n: 'down' });
      }
      return t.session.state === 'ended';
    }, 500_000);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements.flat().sort()).toEqual(Array.from({ length: 12 }, (_, i) => `p${i + 1}`).sort());
    expect(t.sfx).toContain('push');
    expect(t.sfx).toContain('fall');
  });
});
