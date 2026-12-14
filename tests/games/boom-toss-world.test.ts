// Boom Toss's rules on their own: the arena generator and the world, stepped
// with a fake clock. The game on the platform is in boom-toss.test.ts.

import { describe, expect, it } from 'vitest';

import { ARENA, COLS, CRATE, MAX_SPAWNS, OPEN, ROWS, SPAWN_TILES, TILE, VOID, WALL, centreOf, index, isConnected, makeLayout, mirrorsOf, ringOf, tileOf } from '../../client/src/games/boom-toss/arena.ts';
import type { Layout } from '../../client/src/games/boom-toss/arena.ts';
import {
  BIG_BLAST_RADIUS,
  BLAST_RADIUS,
  BODY_RADIUS,
  CHAIN_MS,
  CHARGE_MS,
  FUSE_MS,
  HEARTS,
  MAX_THROW,
  MIN_FLIGHT_MS,
  MIN_THROW,
  POWER_MS,
  RAYS,
  SAFE_MS,
  SPEED,
  THROW_GAP_MS,
  TIMED_POWERS,
  World,
  throwDistance,
} from '../../client/src/games/boom-toss/world.ts';
import type { HitHow, PowerKind, WorldEvents } from '../../client/src/games/boom-toss/world.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import type { Random } from '../../client/src/sdk/helpers.ts';

// ---------------------------------------------------------------------------
// The arena
// ---------------------------------------------------------------------------

describe('Boom Toss arenas', () => {
  const layouts = Array.from({ length: 120 }, (_, i) => ({ seed: i + 1, layout: makeLayout(createRandom(i + 1)) }));

  it('makes the same arena from the same seed, and different ones from others', () => {
    expect(makeLayout(createRandom(42)).cells).toEqual(makeLayout(createRandom(42)).cells);
    const distinct = new Set(layouts.map(({ layout }) => layout.cells.join('')));
    expect(distinct.size).toBeGreaterThan(110);
  });

  it('mirrors every arena both ways, so every corner is the same', () => {
    for (const { layout } of layouts) {
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const v = layout.cells[index(c, r)];
          expect(layout.cells[index(COLS - 1 - c, r)]).toBe(v);
          expect(layout.cells[index(c, ROWS - 1 - r)]).toBe(v);
        }
      }
    }
  });

  it('keeps every arena fully connected with crates counted as solid, and gives it walls and plenty of crates', () => {
    for (const { seed, layout } of layouts) {
      if (!isConnected(layout.cells)) throw new Error(`seed ${seed} is cut up`);
      const walls = layout.cells.filter((v) => v === WALL).length;
      const crates = layout.cells.filter((v) => v === CRATE).length;
      expect(walls).toBeGreaterThanOrEqual(8);
      expect(crates).toBeGreaterThanOrEqual(16);
    }
  });

  it('leaves the spawn tile and the eight round it open', () => {
    for (const { layout } of layouts) {
      expect(layout.spawns).toHaveLength(MAX_SPAWNS);
      for (const spot of layout.spawns) {
        const { c, r } = tileOf(spot.x, spot.y);
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) expect(layout.cells[index(c + dc, r + dr)]).toBe(OPEN);
      }
    }
  });

  it('places twelve spawns fairly: a mirrored set, all one tile from the edge, well apart, opposite corners first', () => {
    expect(MAX_SPAWNS).toBe(12);
    const key = (c: number, r: number) => `${c},${r}`;
    const all = new Set(SPAWN_TILES.map(([c, r]) => key(c, r)));
    expect(all.size).toBe(12);
    for (const [c, r] of SPAWN_TILES) {
      // Every mirror image of a spawn is a spawn too.
      for (const [mc, mr] of mirrorsOf(c, r)) expect(all.has(key(mc, mr))).toBe(true);
      // The same distance from the closing arena, so nobody is caught sooner.
      expect(ringOf(c, r)).toBe(1);
    }
    const spots = SPAWN_TILES.map(([c, r]) => centreOf(c, r));
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) expect(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y)).toBeGreaterThanOrEqual(5 * TILE);
    }
    // Two players start in opposite corners, point for point.
    const [a, b] = SPAWN_TILES;
    expect([COLS - 1 - a![0], ROWS - 1 - a![1]]).toEqual(b);
  });

  it('counts rings from the edge in', () => {
    expect(ringOf(0, 5)).toBe(0);
    expect(ringOf(COLS - 1, 5)).toBe(0);
    expect(ringOf(3, 3)).toBe(3);
    expect(ringOf((COLS - 1) / 2, (ROWS - 1) / 2)).toBe((ROWS - 1) / 2);
  });

  it('keeps the arena inside the TV-safe area and clear of the score strip', () => {
    expect(ARENA.x).toBeGreaterThanOrEqual(96);
    expect(ARENA.x + ARENA.w).toBeLessThanOrEqual(1920 - 96);
    expect(ARENA.y).toBeGreaterThanOrEqual(240);
    // The hearts drawn under a bomber on the bottom row stay inside too.
    expect(ARENA.y + ARENA.h + 30).toBeLessThanOrEqual(1080 - 54);
  });
});

// ---------------------------------------------------------------------------
// The world, on its own
// ---------------------------------------------------------------------------

const DT = 1 / 60;
const STEP = 1000 / 60;

function openArena(): Layout {
  return { cells: new Uint8Array(COLS * ROWS), spawns: [] };
}

/** A seeded random whose crate drops can be forced. */
function dropping(drop: boolean, kind: PowerKind = 'blast'): Random {
  const base = createRandom(3);
  return { ...base, chance: () => drop, pick: <T>(items: readonly T[]) => (items.includes(kind as T) ? (kind as T) : items[0]!) };
}

function makeWorld(layout = openArena(), random: Random = createRandom(1)) {
  const hits: { id: string; by: string | null; how: HitHow; hearts: number; out: boolean }[] = [];
  const sounds: string[] = [];
  const bombs: string[] = [];
  const power: string[] = [];
  const crates: (string | null)[] = [];
  const events: WorldEvents = {
    hit: (b, by, how) => hits.push({ id: b.id, by: by?.id ?? null, how, hearts: b.hearts, out: b.out }),
    bombs: (b) => bombs.push(b.id),
    power: (b) => power.push(b.id),
    crate: (by) => crates.push(by?.id ?? null),
    sound: (name) => sounds.push(name),
  };
  const world = new World(layout, events, random);
  let now = 0;
  const clock = {
    get now() {
      return now;
    },
    /** Steps the world, calling `each` first in every frame. */
    run(ms: number, each?: () => void): void {
      const end = now + ms - 1e-6;
      while (now < end) {
        each?.();
        now += STEP;
        world.step(DT, now);
      }
    },
  };
  return { world, hits, sounds, bombs, power, crates, clock };
}

/** The middle of a tile on the middle row. */
const at = (c: number, r = (ROWS - 1) / 2) => centreOf(c, r);
const midY = at(0).y;

describe('Boom Toss world: walking', () => {
  it('walks where the stick points, faces that way, and keeps facing it at rest', () => {
    const { world, clock } = makeWorld();
    const a = world.addBomber('a', 600, midY, 0);
    clock.run(1000, () => world.move(a, 0, -1, DT, clock.now));
    expect(a.y).toBeCloseTo(midY - SPEED, -1);
    expect(a.facing).toBeCloseTo(-Math.PI / 2);
    const { x, y } = a;
    clock.run(500, () => world.move(a, 0, 0, DT, clock.now));
    expect(a).toMatchObject({ x, y });
    expect(a.facing).toBeCloseTo(-Math.PI / 2);
  });

  it('stops at walls, crates and the edge', () => {
    const layout = openArena();
    layout.cells[index(10, 6)] = WALL;
    layout.cells[index(4, 2)] = CRATE;
    const { world, clock } = makeWorld(layout);
    const a = world.addBomber('a', at(6).x, midY, 0);
    clock.run(3000, () => world.move(a, 1, 0, DT, clock.now));
    expect(a.x).toBeCloseTo(ARENA.x + 10 * TILE - BODY_RADIUS, 0);
    clock.run(4000, () => world.move(a, 0, 1, DT, clock.now));
    expect(a.y).toBeCloseTo(ARENA.y + ARENA.h - BODY_RADIUS, 0);
    const b = world.addBomber('b', at(4, 5).x, at(4, 5).y, 0);
    clock.run(3000, () => world.move(b, 0, -1, DT, clock.now));
    expect(b.y).toBeCloseTo(ARENA.y + 3 * TILE + BODY_RADIUS, 0);
  });

  it('walks slower while winding up a throw', () => {
    const { world, clock } = makeWorld();
    const a = world.addBomber('a', 400, midY, 0);
    clock.run(500, () => world.move(a, 1, 0, DT, clock.now));
    const free = a.x - 400;
    world.aim(a, clock.now);
    const from = a.x;
    clock.run(500, () => world.move(a, 1, 0, DT, clock.now));
    expect(a.x - from).toBeLessThan(free * 0.7);
  });
});

describe('Boom Toss world: throwing', () => {
  it('throws further the longer Throw was held: a tap to a full charge, and no further', () => {
    expect(throwDistance(0)).toBe(MIN_THROW);
    expect(throwDistance(0.5)).toBe((MIN_THROW + MAX_THROW) / 2);
    expect(throwDistance(1)).toBe(MAX_THROW);
    expect(throwDistance(3)).toBe(MAX_THROW);
    // A tap lands outside its own blast.
    expect(MIN_THROW).toBeGreaterThan(BLAST_RADIUS + BODY_RADIUS * 0.4);

    for (const [held, distance] of [
      [0, MIN_THROW],
      [CHARGE_MS / 2, (MIN_THROW + MAX_THROW) / 2],
      [CHARGE_MS, MAX_THROW],
      [CHARGE_MS * 4, MAX_THROW],
    ] as const) {
      const { world, clock } = makeWorld();
      const a = world.addBomber('a', ARENA.x + 100, midY, 0);
      const bomb = world.throw(a, held, clock.now)!;
      expect(bomb.toX - a.x).toBeCloseTo(distance);
      expect(bomb.flying).toBe(true);
      clock.run(Math.max(MIN_FLIGHT_MS, (distance / 950) * 1000) + STEP);
      expect(bomb.flying).toBe(false);
      // It skids on a little after landing, and no more.
      clock.run(400);
      expect(bomb.x - (ARENA.x + 100)).toBeGreaterThanOrEqual(distance - 1);
      expect(bomb.x - (ARENA.x + 100)).toBeLessThan(distance + 40);
      expect(bomb.y).toBeCloseTo(midY);
    }
  });

  it('throws the way the bomber faces, arcing up and back down', () => {
    const { world, clock } = makeWorld();
    const a = world.addBomber('a', 900, midY, 0);
    a.facing = Math.PI / 2;
    const bomb = world.throw(a, CHARGE_MS / 2, clock.now)!;
    expect(bomb.toX).toBeCloseTo(900);
    expect(bomb.toY).toBeGreaterThan(midY + 300);
    clock.run(bomb.flightMs / 2);
    expect(world.heightOf(bomb, clock.now)).toBeGreaterThan(40);
    clock.run(bomb.flightMs / 2 + STEP);
    expect(world.heightOf(bomb, clock.now)).toBe(0);
  });

  it('lobs over walls and crates', () => {
    const layout = openArena();
    for (let r = 0; r < ROWS; r++) layout.cells[index(8, r)] = r % 2 ? WALL : CRATE;
    const { world, clock } = makeWorld(layout);
    const a = world.addBomber('a', at(5).x, midY, 0);
    const bomb = world.throw(a, CHARGE_MS / 2, clock.now)!;
    clock.run(bomb.flightMs + 400);
    expect(bomb.x).toBeGreaterThan(ARENA.x + 9 * TILE);
  });

  it('never flies out over the edge: thrown at the edge, it drops at the thrower\'s feet', () => {
    const { world, clock } = makeWorld();
    const right = ARENA.x + ARENA.w;
    const a = world.addBomber('a', right - 30, midY, 0);
    const bomb = world.throw(a, CHARGE_MS, clock.now)!;
    for (let ms = 0; ms < bomb.flightMs + 400; ms += STEP) {
      expect(bomb.x).toBeLessThanOrEqual(right - 14 + 0.5);
      clock.run(STEP);
    }
    expect(bomb.flying).toBe(false);
    expect(Math.abs(bomb.x - a.x)).toBeLessThan(20);
  });

  it('drops a bomb that comes down on a wall off the near side', () => {
    const layout = openArena();
    layout.cells[index(9, 6)] = WALL;
    const { world, clock } = makeWorld(layout);
    const a = world.addBomber('a', at(9).x - MIN_THROW, midY, 0);
    const bomb = world.throw(a, 0, clock.now)!;
    clock.run(bomb.flightMs + 400);
    expect(bomb.x).toBeLessThanOrEqual(ARENA.x + 9 * TILE - 14 + 0.5);
    expect(bomb.x).toBeGreaterThan(ARENA.x + 9 * TILE - 40);
  });

  it('holds one bomb at a time: the next is ready once the first has burst', () => {
    const { world, bombs, clock } = makeWorld();
    const a = world.addBomber('a', ARENA.x + 100, midY, 0);
    expect(world.ready(a, clock.now)).toBe(1);
    expect(world.throw(a, 0, clock.now)).not.toBeNull();
    expect(world.ready(a, clock.now)).toBe(0);
    clock.run(THROW_GAP_MS + 50);
    expect(world.throw(a, 0, clock.now)).toBeNull();
    clock.run(MIN_FLIGHT_MS + FUSE_MS);
    expect(world.ready(a, clock.now)).toBe(1);
    expect(bombs).toEqual(['a', 'a']);
  });

  it('lights the fuse on landing and bursts a second later', () => {
    const { world, sounds, clock } = makeWorld();
    const a = world.addBomber('a', ARENA.x + 100, midY, 0);
    const bomb = world.throw(a, 0, clock.now)!;
    clock.run(MIN_FLIGHT_MS + STEP);
    expect(bomb.burstAt - bomb.landedAt).toBe(FUSE_MS);
    clock.run(FUSE_MS - 3 * STEP);
    expect(world.bombs).toContain(bomb);
    expect(sounds).not.toContain('explode');
    clock.run(3 * STEP);
    expect(world.bombs).not.toContain(bomb);
    expect(sounds).toContain('explode');
    expect(world.blasts).toHaveLength(1);
  });
});

describe('Boom Toss world: blasts and hearts', () => {
  it('costs a heart to everyone the blast reaches, and nobody further off', () => {
    const { world, hits, clock } = makeWorld();
    const a = world.addBomber('a', at(2).x, midY, 0);
    const near = world.addBomber('near', at(8).x + BLAST_RADIUS - 10, midY, 0);
    const far = world.addBomber('far', at(8).x, midY + BLAST_RADIUS + BODY_RADIUS + 10, 0);
    world.plant(a, at(8).x, midY, clock.now);
    clock.run(FUSE_MS + STEP);
    expect(near.hearts).toBe(HEARTS - 1);
    expect(far.hearts).toBe(HEARTS);
    expect(a.hearts).toBe(HEARTS);
    expect(hits).toEqual([{ id: 'near', by: 'a', how: 'bomb', hearts: HEARTS - 1, out: false }]);
  });

  it('hurts the thrower too, as their own bomb', () => {
    const { world, hits, clock } = makeWorld();
    const a = world.addBomber('a', at(8).x, midY, 0);
    world.plant(a, at(8).x + 40, midY, clock.now);
    clock.run(FUSE_MS + STEP);
    expect(hits).toEqual([{ id: 'a', by: null, how: 'own', hearts: HEARTS - 1, out: false }]);
  });

  it('stops at walls: whoever is behind one is safe', () => {
    const layout = openArena();
    layout.cells[index(9, 6)] = WALL;
    const { world, hits, clock } = makeWorld(layout);
    const a = world.addBomber('a', at(2).x, midY, 0);
    const hidden = world.addBomber('hidden', at(10).x, midY, 0);
    const open = world.addBomber('open', at(8).x, midY + 100, 0);
    expect(at(10).x - at(8).x).toBeLessThan(BLAST_RADIUS);
    world.plant(a, at(8).x, midY, clock.now);
    clock.run(FUSE_MS + STEP);
    expect(hidden.hearts).toBe(HEARTS);
    expect(open.hearts).toBe(HEARTS - 1);
    expect(hits.map((h) => h.id)).toEqual(['open']);
  });

  it('takes three hearts to knock a bomber out, with a moment of safety after each', () => {
    const { world, hits, clock } = makeWorld();
    const a = world.addBomber('a', at(2).x, midY, 0);
    const b = world.addBomber('b', at(8).x, midY, 0);
    // Two blasts at once cost one heart.
    world.plant(a, at(8).x + 30, midY, clock.now);
    world.plant(a, at(8).x - 30, midY, clock.now);
    clock.run(FUSE_MS + STEP);
    expect(b.hearts).toBe(HEARTS - 1);
    // Another inside the safe moment costs nothing.
    world.plant(a, at(8).x + 30, midY, clock.now, 200);
    clock.run(200 + STEP);
    expect(b.hearts).toBe(HEARTS - 1);
    clock.run(SAFE_MS);
    for (let i = 0; i < 2; i++) {
      world.plant(a, at(8).x + 30, midY, clock.now, 100);
      clock.run(100 + SAFE_MS);
    }
    expect(b.hearts).toBe(0);
    expect(b.out).toBe(true);
    expect(hits.map((h) => [h.hearts, h.out])).toEqual([
      [2, false],
      [1, false],
      [0, true],
    ]);
    // Out: no more throwing.
    expect(world.throw(b, 0, clock.now)).toBeNull();
  });

  it('breaks crates in reach, which may leave a power-up; a crate behind a wall stays', () => {
    const layout = openArena();
    layout.cells[index(9, 6)] = CRATE;
    layout.cells[index(8, 4)] = WALL;
    layout.cells[index(8, 3)] = CRATE;
    const { world, crates, sounds, clock } = makeWorld(layout, dropping(true, 'shield'));
    const a = world.addBomber('a', at(2).x, midY, 0);
    const behind = world.addBomber('behind', at(10).x, midY, 0);
    world.plant(a, at(8).x, at(8, 5).y, clock.now);
    clock.run(FUSE_MS + STEP);
    expect(world.cell(9, 6)).toBe(OPEN);
    expect(world.cell(8, 3)).toBe(CRATE);
    expect(crates).toEqual(['a']);
    expect(sounds).toContain('crumble');
    expect(world.pickups).toEqual([{ kind: 'shield', x: at(9).x, y: midY, born: clock.now }]);
    // The crate took the blast for whoever was behind it.
    expect(behind.hearts).toBe(HEARTS);

    const none = makeWorld(layout, dropping(false));
    const b = none.world.addBomber('b', at(2).x, midY, 0);
    none.world.plant(b, at(8).x, at(8, 5).y, none.clock.now);
    none.clock.run(FUSE_MS + STEP);
    expect(none.world.cell(9, 6)).toBe(OPEN);
    expect(none.world.pickups).toEqual([]);
  });

  it('sets off bombs on the ground in its reach, straight after', () => {
    const { world, sounds, clock } = makeWorld();
    const a = world.addBomber('a', at(2).x, midY, 0);
    const first = world.plant(a, at(8).x, midY, clock.now);
    const second = world.plant(a, at(8).x + 100, midY, clock.now, 5000);
    const apart = world.plant(a, at(8).x + 400, midY, clock.now, 5000);
    clock.run(FUSE_MS + STEP);
    expect(world.bombs).not.toContain(first);
    expect(world.bombs).toContain(second);
    clock.run(CHAIN_MS + STEP);
    expect(world.bombs).not.toContain(second);
    expect(world.bombs).toContain(apart);
    expect(sounds.filter((s) => s === 'explode')).toHaveLength(2);
  });

  it('treats every corner the same: a blast traced at mirrored spots is the mirror image', () => {
    for (const seed of [5, 17, 99]) {
      const { world } = makeWorld(makeLayout(createRandom(seed)));
      const x = ARENA.x + 4.37 * TILE;
      const y = ARENA.y + 2.61 * TILE;
      const mx = ARENA.x + ARENA.w - (x - ARENA.x);
      const my = ARENA.y + ARENA.h - (y - ARENA.y);
      const base = world.trace(x, y, BIG_BLAST_RADIUS);
      const flipX = world.trace(mx, y, BIG_BLAST_RADIUS);
      const flipY = world.trace(x, my, BIG_BLAST_RADIUS);
      const both = world.trace(mx, my, BIG_BLAST_RADIUS);
      for (let i = 0; i < RAYS; i++) {
        expect(Math.abs(flipX.rays[(RAYS / 2 - i + RAYS) % RAYS]! - base.rays[i]!)).toBeLessThanOrEqual(5);
        expect(Math.abs(flipY.rays[(RAYS - i) % RAYS]! - base.rays[i]!)).toBeLessThanOrEqual(5);
        expect(Math.abs(both.rays[(RAYS / 2 + i) % RAYS]! - base.rays[i]!)).toBeLessThanOrEqual(5);
      }
      expect(flipX.crates.length).toBe(base.crates.length);
      expect(both.crates.length).toBe(base.crates.length);
    }
  });
});

describe('Boom Toss world: power-ups', () => {
  /** A bomber standing on a pickup of `kind`, collected. */
  function holding(kind: PowerKind) {
    const w = makeWorld();
    const a = w.world.addBomber('a', at(4).x, midY, 0);
    w.world.addPickup(kind, a.x + 10, a.y, w.clock.now);
    w.clock.run(STEP);
    expect(w.world.pickups).toHaveLength(0);
    return { ...w, a };
  }

  it('bigger blast: bombs reach further while it lasts', () => {
    const { world, a, clock } = holding('blast');
    expect(world.blastRadius(a, clock.now)).toBe(BIG_BLAST_RADIUS);
    const target = world.addBomber('t', at(12).x + (BLAST_RADIUS + BIG_BLAST_RADIUS) / 2, midY, 0);
    world.plant(a, at(12).x, midY, clock.now);
    clock.run(FUSE_MS + STEP);
    expect(target.hearts).toBe(HEARTS - 1);

    const plain = makeWorld();
    const b = plain.world.addBomber('b', at(4).x, midY, 0);
    const missed = plain.world.addBomber('t', at(12).x + (BLAST_RADIUS + BIG_BLAST_RADIUS) / 2, midY, 0);
    plain.world.plant(b, at(12).x, midY, plain.clock.now);
    plain.clock.run(FUSE_MS + STEP);
    expect(missed.hearts).toBe(HEARTS);
  });

  it('carry two: two bombs out at once, and the phone hears the change', () => {
    const { world, a, bombs, clock } = holding('double');
    expect(bombs).toEqual(['a']);
    expect(world.capacity(a, clock.now)).toBe(2);
    expect(world.throw(a, 0, clock.now)).not.toBeNull();
    clock.run(THROW_GAP_MS + STEP);
    expect(world.throw(a, 0, clock.now)).not.toBeNull();
    clock.run(THROW_GAP_MS + STEP);
    expect(world.throw(a, 0, clock.now)).toBeNull();
  });

  it('speed: walks faster while it lasts', () => {
    const { world, a, clock } = holding('speed');
    const from = a.x;
    clock.run(500, () => world.move(a, 1, 0, DT, clock.now));
    expect(a.x - from).toBeGreaterThan(SPEED * 0.5 * 1.3);
  });

  it('shield: stops one blast, then is gone', () => {
    const { world, a, hits, power, clock } = holding('shield');
    expect(a.shield).toBe(true);
    const b = world.addBomber('b', at(20).x, midY, 0);
    world.plant(b, a.x + 40, a.y, clock.now);
    clock.run(FUSE_MS + STEP);
    expect(a.hearts).toBe(HEARTS);
    expect(a.shield).toBe(false);
    expect(hits).toEqual([]);
    expect(power).toEqual(['a', 'a']);
  });

  it('bouncy: a bomb rolls on after landing and rebounds off walls; a plain one stops dead', () => {
    const layout = openArena();
    for (let r = 0; r < ROWS; r++) layout.cells[index(14, r)] = WALL;
    const w = makeWorld(layout);
    const a = w.world.addBomber('a', at(4).x, midY, 0);
    w.world.addPickup('bouncy', a.x + 10, a.y, w.clock.now);
    w.clock.run(STEP);
    const bomb = w.world.throw(a, CHARGE_MS / 2, w.clock.now)!;
    expect(bomb.bouncy).toBe(true);
    w.clock.run(bomb.flightMs + 600);
    // It hit the wall and came back.
    expect(bomb.vx).toBeLessThan(0);
    expect(w.sounds.filter((s) => s === 'bounce').length).toBeGreaterThanOrEqual(2);

    const p = makeWorld(layout);
    const b = p.world.addBomber('b', at(4).x, midY, 0);
    const plain = p.world.throw(b, CHARGE_MS / 2, p.clock.now)!;
    p.clock.run(plain.flightMs + 600);
    expect(plain.bouncy).toBe(false);
    expect(plain.x).toBeLessThanOrEqual(ARENA.x + 14 * TILE - 13);
    expect(Math.abs(plain.vx)).toBeLessThan(5);
  });

  it('runs out after its time; picking it again starts the time over', () => {
    for (const kind of TIMED_POWERS) {
      const { world, a, power, clock } = holding(kind);
      expect(world.has(a, kind, clock.now)).toBe(true);
      clock.run(POWER_MS[kind] / 2);
      world.addPickup(kind, a.x, a.y, clock.now);
      clock.run(STEP);
      clock.run(POWER_MS[kind] - 100);
      expect(world.has(a, kind, clock.now)).toBe(true);
      clock.run(200);
      expect(world.has(a, kind, clock.now)).toBe(false);
      expect(a.until[kind]).toBe(0);
      expect(power).toEqual(['a', 'a', 'a']);
    }
  });
});

describe('Boom Toss world: the shrinking arena', () => {
  it('closes ring by ring: a bomber caught is out at once, shield or not', () => {
    const { world, hits, clock } = makeWorld();
    const a = world.addBomber('a', ARENA.x + TILE / 2, at(0, 3).y, 0);
    a.shield = true;
    const b = world.addBomber('b', ARENA.x + ARENA.w / 2, midY, 0);
    world.closeRing(clock.now);
    expect(world.closed).toBe(1);
    expect(world.cell(0, 0)).toBe(VOID);
    expect(world.cell(1, 1)).toBe(OPEN);
    expect(hits).toEqual([{ id: 'a', by: null, how: 'ring', hearts: 0, out: true }]);
    expect(b.out).toBe(false);
  });

  it('measures "caught" the same in every corner', () => {
    for (const inset of [-0.5, 0.5]) {
      const { world } = makeWorld();
      const edge = TILE + inset;
      const spots = [
        [ARENA.x + edge, ARENA.y + edge],
        [ARENA.x + ARENA.w - edge, ARENA.y + edge],
        [ARENA.x + edge, ARENA.y + ARENA.h - edge],
        [ARENA.x + ARENA.w - edge, ARENA.y + ARENA.h - edge],
      ];
      const bombers = spots.map(([x, y], i) => world.addBomber(`b${i}`, x!, y!, 0));
      world.closeRing(0);
      expect(bombers.map((b) => b.out)).toEqual(Array(4).fill(inset < 0));
    }
  });

  it('takes away bombs and power-ups on closed ground, and gives the bombs back', () => {
    const { world, bombs, clock } = makeWorld();
    const a = world.addBomber('a', ARENA.x + ARENA.w / 2, midY, 0);
    world.plant(a, ARENA.x + 20, midY, clock.now);
    world.addPickup('speed', ARENA.x + ARENA.w - 20, midY, clock.now);
    expect(world.ready(a, clock.now)).toBe(0);
    world.closeRing(clock.now);
    expect(world.bombs).toEqual([]);
    expect(world.pickups).toEqual([]);
    expect(world.ready(a, clock.now)).toBe(1);
    expect(bombs).toEqual(['a']);
  });

  it('starts every spawn the same way: open ground all round, and a path to the middle', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const layout = makeLayout(createRandom(seed));
      for (const spot of layout.spawns) {
        const { c, r } = tileOf(spot.x, spot.y);
        expect(layout.cells[index(c, r)]).toBe(OPEN);
      }
      expect(isConnected(layout.cells)).toBe(true);
    }
  });
});
