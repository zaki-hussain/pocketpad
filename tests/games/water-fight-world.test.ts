import { describe, expect, it } from 'vitest';

import { BASIN_R, HEDGE, OPEN, PAVING_R, TILE, WALK_ROOM, fountainCount, index, isConnected, makeGarden, sizeFor } from '../../client/src/games/water-fight/garden.ts';
import type { Garden } from '../../client/src/games/water-fight/garden.ts';
import {
  ASSIST,
  DROP_RATE,
  DROP_SPEED,
  HEARTS,
  PIPS,
  PLAYER_R,
  RANGE,
  REFILL_RATE,
  SOAK_OUT,
  SQUIRT_SLOW,
  START_CALM_MS,
  TANK,
  TOWEL_LIFE_MS,
  WALK_SPEED,
  World,
  heartsOf,
  interceptOf,
  pipsOf,
  speedOf,
} from '../../client/src/games/water-fight/world.ts';
import type { SoakedBy, WorldEvents } from '../../client/src/games/water-fight/world.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import type { Vec2 } from '../../client/src/sdk/helpers.ts';

// ---------------------------------------------------------------------------
// Gardens
// ---------------------------------------------------------------------------

describe('Water Fight gardens', () => {
  const counts = [2, 4, 5, 8, 9, 12];
  const gardens = counts.flatMap((players) => Array.from({ length: 60 }, (_, i) => ({ players, seed: i + 1, garden: makeGarden(createRandom(i + 1), players) })));

  it('grows with the player count, with more fountains for bigger groups', () => {
    expect(sizeFor(2)).toEqual({ cols: 18, rows: 9 });
    expect(sizeFor(4)).toEqual({ cols: 18, rows: 9 });
    expect(sizeFor(5)).toEqual({ cols: 22, rows: 11 });
    expect(sizeFor(8)).toEqual({ cols: 22, rows: 11 });
    expect(sizeFor(9)).toEqual({ cols: 26, rows: 13 });
    expect(sizeFor(12)).toEqual({ cols: 26, rows: 13 });
    expect([2, 6, 7, 9, 10, 12].map(fountainCount)).toEqual([2, 2, 3, 3, 4, 4]);
    for (const { players, garden } of gardens) expect(garden.fountains).toHaveLength(fountainCount(players));
  });

  it('makes the same garden from the same seed, and different ones from others', () => {
    expect(makeGarden(createRandom(42), 6).cells).toEqual(makeGarden(createRandom(42), 6).cells);
    for (const players of counts) {
      const distinct = new Set(gardens.filter((g) => g.players === players).map(({ garden }) => garden.cells.join('')));
      expect(distinct.size).toBeGreaterThan(40);
    }
  });

  it('mirrors every garden both ways, fountains and start spots included', () => {
    for (const { garden } of gardens) {
      const { cols, rows, w, h } = garden;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const v = garden.cells[index(cols, c, r)];
          expect(garden.cells[index(cols, cols - 1 - c, r)]).toBe(v);
          expect(garden.cells[index(cols, c, rows - 1 - r)]).toBe(v);
        }
      }
      const has = (list: Vec2[], p: Vec2): boolean => list.some((q) => Math.abs(q.x - p.x) < 1e-6 && Math.abs(q.y - p.y) < 1e-6);
      for (const f of garden.fountains) {
        expect(has(garden.fountains, { x: w - f.x, y: f.y })).toBe(true);
        expect(has(garden.fountains, { x: f.x, y: h - f.y })).toBe(true);
      }
      for (const s of garden.spawns) expect(has(garden.spawns, { x: w - s.x, y: h - s.y })).toBe(true);
    }
  });

  it('keeps every garden connected, with some hedges in it', () => {
    for (const { seed, players, garden } of gardens) {
      if (!isConnected(garden)) throw new Error(`seed ${seed} for ${players} is cut up`);
      expect(garden.cells.filter((v) => v === HEDGE).length).toBeGreaterThanOrEqual(8);
    }
  });

  it('keeps the paving round every fountain and every start spot clear of hedges', () => {
    for (const { garden } of gardens) {
      const world = new World(garden, quietEvents(), createRandom(1));
      for (const f of garden.fountains) {
        for (let r = 0; r < garden.rows; r++) {
          for (let c = 0; c < garden.cols; c++) {
            if (garden.cells[index(garden.cols, c, r)] !== HEDGE) continue;
            const nx = Math.max(c * TILE, Math.min(f.x, (c + 1) * TILE));
            const ny = Math.max(r * TILE, Math.min(f.y, (r + 1) * TILE));
            expect(Math.hypot(f.x - nx, f.y - ny)).toBeGreaterThanOrEqual(PAVING_R + WALK_ROOM);
          }
        }
      }
      for (const s of garden.spawns) expect(world.blockedAt(s.x, s.y, PLAYER_R + 8)).toBe(false);
    }
  });

  it('starts players apart: the first two far across, everyone the garden holds clear of each other', () => {
    for (const players of [4, 8, 12]) {
      const spawns = makeGarden(createRandom(3), players).spawns.slice(0, players);
      expect(Math.hypot(spawns[0]!.x - spawns[1]!.x, spawns[0]!.y - spawns[1]!.y)).toBeGreaterThan(900);
      for (let i = 0; i < spawns.length; i++) {
        for (let j = i + 1; j < spawns.length; j++) expect(Math.hypot(spawns[i]!.x - spawns[j]!.x, spawns[i]!.y - spawns[j]!.y)).toBeGreaterThanOrEqual(3 * TILE);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// The world, on its own
// ---------------------------------------------------------------------------

const DT = 1 / 60;

function quietEvents(): WorldEvents {
  return { hit() {}, soaked() {}, tank() {}, dried() {}, sound() {} };
}

function openGarden(fountains: Vec2[] = [], hedges: [number, number][] = []): Garden {
  const cols = 26;
  const rows = 13;
  const cells = new Uint8Array(cols * rows).fill(OPEN);
  for (const [c, r] of hedges) cells[index(cols, c, r)] = HEDGE;
  return { cols, rows, w: cols * TILE, h: rows * TILE, cells, fountains, spawns: [] };
}

function makeWorld(garden = openGarden()) {
  const hits: { id: string; by: string }[] = [];
  const soaked: { id: string; by: string | null; how: SoakedBy }[] = [];
  const tanks: string[] = [];
  const dried: string[] = [];
  const sounds: string[] = [];
  const events: WorldEvents = {
    hit: (target, by) => hits.push({ id: target.id, by: by.id }),
    soaked: (target, by, how) => soaked.push({ id: target.id, by: by?.id ?? null, how }),
    tank: (s) => tanks.push(s.id),
    dried: (s) => dried.push(s.id),
    sound: (name) => sounds.push(name),
  };
  const world = new World(garden, events, createRandom(5));
  let now = 1000;
  const clock = {
    get now() {
      return now;
    },
    /** Steps the world, calling `each` first in every frame. */
    run(ms: number, each?: () => void, live = true): void {
      for (let t = 0; t < ms - 1e-6; t += 1000 / 60) {
        each?.();
        now += 1000 / 60;
        world.step(DT, now, live);
      }
    },
  };
  return { world, hits, soaked, tanks, dried, sounds, clock };
}

const Y = 6.5 * TILE;

describe('Water Fight world', () => {
  it('turns to the stick and walks there; at rest stays put, still facing that way', () => {
    const { world, clock } = makeWorld();
    const a = world.addSoaker('a', 400, Y, 0);
    clock.run(500, () => world.walk(a, 0, 1, DT));
    expect(a.facing).toBeCloseTo(Math.PI / 2, 2);
    expect(a.y).toBeGreaterThan(Y + 100);
    const at = { x: a.x, y: a.y };
    clock.run(300, () => world.walk(a, 0, 0, DT));
    expect(a).toMatchObject(at);
    expect(a.facing).toBeCloseTo(Math.PI / 2, 2);
  });

  it('turns on the spot first when the stick points behind', () => {
    const { world, clock } = makeWorld();
    const a = world.addSoaker('a', 800, Y, 0);
    clock.run(50, () => world.walk(a, -1, 0, DT));
    expect(Math.abs(a.x - 800)).toBeLessThan(4);
  });

  it('slows the wet, and those squirting', () => {
    const { world, clock } = makeWorld();
    const dry = world.addSoaker('dry', 200, 2 * TILE, 0);
    const wet = world.addSoaker('wet', 200, 10 * TILE, 0);
    wet.soak = SOAK_OUT * 0.75;
    clock.run(1000, () => {
      world.walk(dry, 1, 0, DT);
      world.walk(wet, 1, 0, DT);
    });
    expect((wet.x - 200) / (dry.x - 200)).toBeCloseTo(1 - 0.5 * 0.75, 1);
    expect(speedOf(dry)).toBe(WALK_SPEED);
    dry.squirting = true;
    expect(speedOf(dry)).toBeCloseTo(WALK_SPEED * SQUIRT_SLOW);
  });

  it('keeps players out of hedges and fountains', () => {
    const { world, clock } = makeWorld(openGarden([{ x: 1200, y: Y }], [[8, 6]]));
    const a = world.addSoaker('a', 6 * TILE, Y, 0);
    clock.run(2000, () => world.walk(a, 1, 0, DT));
    expect(a.x).toBeLessThanOrEqual(8 * TILE - PLAYER_R + 0.5);
    const b = world.addSoaker('b', 1000, Y, 0);
    clock.run(2000, () => world.walk(b, 1, 0, DT));
    expect(Math.hypot(b.x - 1200, b.y - Y)).toBeGreaterThanOrEqual(BASIN_R + PLAYER_R - 0.5);
  });

  it('squirts a stream while held: 16 drops a second, a pip on the phone every four', () => {
    const { world, tanks, sounds, clock } = makeWorld();
    const a = world.addSoaker('a', 400, Y, 0);
    world.press(a, clock.now);
    clock.run(1000);
    // One the moment it is pressed, then 16 a second.
    expect(TANK - a.water).toBe(DROP_RATE + 1);
    expect(pipsOf(a)).toBe(4);
    expect(tanks.length).toBe(4);
    expect(sounds.filter((s) => s === 'throw').length).toBeGreaterThanOrEqual(3);
    world.hold(a, false);
    clock.run(500);
    expect(TANK - a.water).toBe(DROP_RATE + 1);
  });

  it('squirts a short burst for a quick tap', () => {
    const { world, clock } = makeWorld();
    const a = world.addSoaker('a', 400, Y, 0);
    world.press(a, clock.now);
    world.hold(a, false);
    clock.run(600);
    expect(TANK - a.water).toBe(3);
  });

  it('runs dry after 32 drops, then only sputters', () => {
    const { world, sounds, clock } = makeWorld();
    const a = world.addSoaker('a', 400, Y, 0);
    world.press(a, clock.now);
    clock.run(3000);
    expect(a.water).toBe(0);
    expect(pipsOf(a)).toBe(0);
    expect(world.drops).toHaveLength(0);
    expect(sounds.filter((s) => s === 'error')).toHaveLength(1);
    world.press(a, clock.now);
    clock.run(300);
    expect(world.drops).toHaveLength(0);
    expect(sounds.filter((s) => s === 'error')).toHaveLength(2);
  });

  it('wets a rival a soak a drop; a full tank landing soaks them through, by its owner', () => {
    const { world, hits, soaked, clock } = makeWorld();
    const a = world.addSoaker('a', 400, Y, 0);
    const b = world.addSoaker('b', 650, Y, 0);
    world.press(a, clock.now);
    clock.run(1000);
    expect(b.soak).toBeGreaterThanOrEqual(DROP_RATE - 3);
    expect(hits.every((h) => h.id === 'b' && h.by === 'a')).toBe(true);
    expect(heartsOf(b)).toBeLessThan(HEARTS);
    clock.run(2000);
    expect(b.out).toBe(true);
    expect(b.soak).toBe(SOAK_OUT);
    expect(soaked).toEqual([{ id: 'b', by: 'a', how: 'drop' }]);
    expect(a.soak).toBe(0);
  });

  it('counts dry hearts and tank pips the way the phone shows them', () => {
    const { world } = makeWorld();
    const a = world.addSoaker('a', 400, Y, 0);
    const hearts = (soak: number): number => {
      a.soak = soak;
      return heartsOf(a);
    };
    expect([0, 6.9, 7, 13.5, 14, 21, 27.5, 28].map(hearts)).toEqual([4, 4, 3, 3, 2, 1, 1, 0]);
    const pips = (water: number): number => {
      a.water = water;
      return pipsOf(a);
    };
    expect([32, 31, 28, 5, 4, 1, 0.6, 0].map(pips)).toEqual([8, 8, 7, 2, 1, 1, 0, 0]);
  });

  it('never wets its owner, and stops at hedges and basins', () => {
    const hedged = makeWorld(openGarden([], [[8, 6]]));
    const a = hedged.world.addSoaker('a', 6 * TILE, Y, 0);
    const b = hedged.world.addSoaker('b', 10 * TILE, Y, 0);
    hedged.world.press(a, hedged.clock.now);
    hedged.clock.run(2500);
    expect(a.water).toBe(0);
    expect(b.soak).toBe(0);
    expect(a.soak).toBe(0);

    const fountain = makeWorld(openGarden([{ x: 8.5 * TILE, y: Y }]));
    const c = fountain.world.addSoaker('c', 6 * TILE, Y, 0);
    const d = fountain.world.addSoaker('d', 11 * TILE, Y, 0);
    fountain.world.press(c, fountain.clock.now);
    fountain.clock.run(2500);
    expect(d.soak).toBe(0);
    expect(fountain.world.splashes.some((s) => s.kind === 'basin')).toBe(true);
  });

  it('reaches about 400 px', () => {
    for (const [gap, reached] of [
      [RANGE, true],
      [RANGE + 130, false],
    ] as const) {
      const { world, clock } = makeWorld();
      const a = world.addSoaker('a', 200, Y, 0);
      const b = world.addSoaker('b', 200 + gap, Y, 0);
      world.press(a, clock.now);
      clock.run(1000);
      expect(b.soak > 0).toBe(reached);
    }
  });

  it('bends drops towards a rival close to the aim, never one well off it or behind a hedge', () => {
    const off = (deg: number) => {
      const { world, clock } = makeWorld();
      const a = world.addSoaker('a', 400, Y, 0);
      const angle = (deg * Math.PI) / 180;
      const b = world.addSoaker('b', 400 + Math.cos(angle) * 300, Y + Math.sin(angle) * 300, 0);
      world.press(a, clock.now);
      clock.run(1000);
      return b.soak;
    };
    expect(off(10)).toBeGreaterThan(10);
    expect(off(-12)).toBeGreaterThan(10);
    expect(off(25)).toBe(0);

    const { world } = makeWorld(openGarden([], [[8, 5]]));
    const a = world.addSoaker('a', 6 * TILE, Y, 0);
    const b = world.addSoaker('b', 11 * TILE, 5.2 * TILE, 0);
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    expect(Math.abs(angle)).toBeLessThan(ASSIST);
    expect(world.aimOf(a)).toBe(0);
    world.removeSoaker('b');
    const c = world.addSoaker('c', 11 * TILE, 7.2 * TILE, 0);
    expect(world.aimOf(a)).toBeCloseTo(Math.atan2(c.y - a.y, c.x - a.x));
  });

  it('bends a drop to meet a rival where they will be, going the way they are going', () => {
    const { world, clock } = makeWorld();
    const a = world.addSoaker('a', 800, 10 * TILE, -Math.PI / 2);
    const b = world.addSoaker('b', 800 - 30, 10 * TILE - 300, 0);
    // b runs right across a's aim: the drop is sent ahead of them, to the right.
    clock.run(100, () => world.walk(b, 1, 0, DT));
    const now = Math.atan2(b.y - a.y, b.x - a.x);
    const meet = interceptOf(a.x, a.y, b);
    expect(b.vx).toBeCloseTo(WALK_SPEED, -1);
    expect(world.aimOf(a)).toBeCloseTo(Math.atan2(meet.y - a.y, meet.x - a.x));
    expect(world.aimOf(a)).toBeGreaterThan(now + 0.2);
    // The drop and b get to the meeting point together.
    const t = Math.hypot(meet.x - a.x, meet.y - a.y) / DROP_SPEED;
    expect(Math.hypot(meet.x - (b.x + b.vx * t), meet.y - (b.y + b.vy * t))).toBeLessThan(1);
    // Standing, they are aimed at where they stand; a shove is not walking.
    clock.run(100);
    expect(b.vx).toBe(0);
    expect(world.aimOf(a)).toBeCloseTo(Math.atan2(b.y - a.y, b.x - a.x));
  });

  it('refills only once Squirt is let go, and chimes when the pips are full again', () => {
    const { world, sounds, clock } = makeWorld(openGarden([{ x: 800, y: Y }]));
    const a = world.addSoaker('a', 800 + PAVING_R - 10, Y, 0);
    world.press(a, clock.now);
    clock.run(4000);
    expect(a.water).toBe(0);
    expect(a.refilling).toBe(false);
    expect(sounds).not.toContain('pickup');
    world.hold(a, false);
    clock.run(1500);
    expect(a.water).toBe(TANK);
    expect(sounds.filter((s) => s === 'pickup')).toHaveLength(1);
  });

  it('squirts nothing during the calm at the start of a round', () => {
    const { world, clock } = makeWorld();
    const a = world.addSoaker('a', 400, Y, 0);
    world.calmUntil = clock.now + START_CALM_MS;
    world.press(a, clock.now);
    clock.run(START_CALM_MS - 50);
    expect(a.water).toBe(TANK);
    expect(world.drops).toHaveLength(0);
    world.hold(a, true);
    clock.run(200);
    expect(a.water).toBeLessThan(TANK);
  });

  it('refills on the paving round a fountain, empty to full in about 1.3 s, and not off it', () => {
    const { world, tanks, sounds, clock } = makeWorld(openGarden([{ x: 800, y: Y }]));
    const on = world.addSoaker('on', 800 + PAVING_R - 10, Y, 0);
    const off = world.addSoaker('off', 800 + PAVING_R + 40, Y, Math.PI);
    on.water = 0;
    off.water = 0;
    clock.run(1000);
    expect(on.water).toBeCloseTo(REFILL_RATE, 0);
    expect(on.refilling).toBe(true);
    expect(off.water).toBe(0);
    clock.run(400);
    expect(on.water).toBe(TANK);
    expect(on.refilling).toBe(false);
    expect(tanks.filter((id) => id === 'on').length).toBe(PIPS + 1);
    expect(sounds).toContain('pickup');
  });

  it('dries a player who takes a towel', () => {
    const { world, dried, clock } = makeWorld();
    const a = world.addSoaker('a', 400, Y, 0);
    a.soak = 20;
    world.addTowel(430, Y, clock.now);
    clock.run(50);
    expect(a.soak).toBe(0);
    expect(dried).toEqual(['a']);
    expect(world.towels).toHaveLength(0);
    world.addTowel(1200, Y, clock.now);
    clock.run(TOWEL_LIFE_MS + 50);
    expect(world.towels).toHaveLength(0);
  });

  it('finds towel spots on open lawn, away from players and fountains', () => {
    const garden = makeGarden(createRandom(9), 6);
    const { world } = makeWorld(garden);
    world.addSoaker('a', garden.spawns[0]!.x, garden.spawns[0]!.y, 0);
    const random = createRandom(4);
    for (let i = 0; i < 40; i++) {
      const spot = world.towelSpot(random);
      if (!spot) continue;
      expect(world.blockedAt(spot.x, spot.y, TILE * 0.9)).toBe(false);
      for (const f of garden.fountains) expect(Math.hypot(f.x - spot.x, f.y - spot.y)).toBeGreaterThan(PAVING_R);
      expect(Math.hypot(garden.spawns[0]!.x - spot.x, garden.spawns[0]!.y - spot.y)).toBeGreaterThan(200);
    }
  });

  it('soaks everyone in the rain, with nobody to blame', () => {
    const { world, soaked, clock } = makeWorld();
    const a = world.addSoaker('a', 400, Y, 0);
    const b = world.addSoaker('b', 900, Y, 0);
    b.soak = 10;
    world.rain = 2;
    clock.run(5000);
    expect(a.soak).toBeCloseTo(10, 0);
    expect(b.out).toBe(false);
    clock.run(4100);
    expect(b.out).toBe(true);
    expect(a.out).toBe(false);
    expect(soaked).toEqual([{ id: 'b', by: null, how: 'rain' }]);
  });

  it('wets nobody between rounds, and a player who leaves takes their drops', () => {
    const { world, clock } = makeWorld();
    const a = world.addSoaker('a', 400, Y, 0);
    const b = world.addSoaker('b', 650, Y, 0);
    world.press(a, clock.now);
    clock.run(500, undefined, false);
    expect(b.soak).toBe(0);
    expect(a.water).toBe(TANK);
    clock.run(150);
    expect(world.drops.length).toBeGreaterThan(0);
    world.removeSoaker('a');
    expect(world.drops).toHaveLength(0);
  });
});
