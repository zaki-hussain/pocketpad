import { describe, expect, it } from 'vitest';

import { AREA, BAR, FACE, FACES_Y, FRAME, TRACK, litColor, viewFor } from '../../client/src/games/paint-brawl/art.ts';
import game, { BREAK_MS, MAX_ROUNDS, ROUND_MS, TAG_MIN, WIN_ROUNDS } from '../../client/src/games/paint-brawl/host.ts';
import type { Saved } from '../../client/src/games/paint-brawl/host.ts';
import {
  AMMO,
  ARENAS,
  BASE_1,
  BASE_2,
  BLOB_RANGE,
  BODY,
  BOOST_CAP,
  BRUSH,
  BUCKET_FIRST_MS,
  BUCKET_SHARE,
  FIRE_GAP_MS,
  FLY_MS,
  LAYOUTS,
  MAX_SEATS,
  OPEN,
  REFILL_MS,
  RELOAD_DELAY_MS,
  SAFE_MS,
  SPEED,
  SPEED_POW,
  SPLAT,
  SPLAT_MS,
  World,
  arenaSize,
  boostFor,
  buildArena,
  dealSides,
  evenSides,
  gameWinner,
  homeSpots,
  roundWinner,
  sideCounts,
} from '../../client/src/games/paint-brawl/rules.ts';
import type { Arena, Painter, RuleEvents, Side } from '../../client/src/games/paint-brawl/rules.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import type { ButtonPart, GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import type { ThemeTokens } from '../../shared/theme.ts';
import { playGame, settle } from './harness.ts';

const DT = 1 / 60;
const STEP = 1000 / 60;

// ---------------------------------------------------------------------------
// The floor, the blocks and the bases
// ---------------------------------------------------------------------------

/** Cell kinds as a grid of rows, for comparing shapes. */
function kinds(arena: Arena): number[][] {
  const world = new World(arena, createRandom(1));
  const out: number[][] = [];
  for (let r = 0; r < arena.rows; r++) out.push(Array.from(world.floor.kind.subarray(r * arena.cols, (r + 1) * arena.cols)));
  return out;
}

describe('Paint Brawl floor', () => {
  it('grows with the player count, is twice as wide as tall, and fits under the side bar', () => {
    let last = 0;
    for (let n = 2; n <= MAX_SEATS; n++) {
      const { cols, rows } = arenaSize(n);
      expect(cols * rows).toBeGreaterThan(last);
      last = cols * rows;
      expect(cols).toBe(rows * 2);
      const view = viewFor(cols, rows);
      expect(view.x).toBeGreaterThanOrEqual(AREA.x - 0.01);
      expect(view.y).toBeGreaterThanOrEqual(AREA.y - 0.01);
      expect(view.x + view.w).toBeLessThanOrEqual(AREA.x + AREA.w + 0.01);
      expect(view.y + view.h).toBeLessThanOrEqual(AREA.y + AREA.h + 0.01);
      // A cell is over 20 px even with twelve, so a player is seen from across the room.
      expect(view.zoom).toBeGreaterThan(20);
    }
    expect(arenaSize(1)).toEqual(arenaSize(2));
    expect(arenaSize(20)).toEqual(arenaSize(12));
    expect(Object.keys(ARENAS)).toHaveLength(11);
  });

  it('keeps the side bar, the faces and the floor apart, inside the TV-safe area and clear of the clock', () => {
    expect(BAR.y).toBeGreaterThanOrEqual(1080 * 0.05);
    expect(BAR.x).toBeGreaterThanOrEqual(1920 * 0.05);
    expect(TRACK.y + TRACK.h).toBeLessThan(FACES_Y - FACE / 2);
    expect(FACES_Y + FACE / 2).toBeLessThan(AREA.y - FRAME);
    expect(AREA.y + AREA.h + FRAME).toBeLessThanOrEqual(1080 * 0.95);
    expect(AREA.x - FRAME).toBeGreaterThanOrEqual(1920 * 0.05);
    expect(AREA.x + AREA.w + FRAME).toBeLessThanOrEqual(1920 * 0.95);
    // The HUD clock sits 96 px in from the right and is about 140 px across.
    expect(BAR.x + BAR.w).toBeLessThan(1920 - 96 - 140);
    // Six faces a side fit under the track without reaching the notch.
    expect(6 * (FACE + 8)).toBeLessThan(TRACK.w / 2 - 20);
  });

  it('lights won round pips in whichever of surface and ink stands out from the outline, light theme or dark', () => {
    const cute = { surface: '#fff7e8', ink: '#2b2140', outline: '#2b2140' } as unknown as ThemeTokens;
    const midnight = { surface: '#10131a', ink: '#e7eaf1', outline: '#05070a' } as unknown as ThemeTokens;
    expect(litColor(cute)).toBe('#fff7e8');
    expect(litColor(midnight)).toBe('#e7eaf1');
  });

  it('mirrors every layout left to right, bases included, so neither side has an edge', () => {
    for (let n = 2; n <= MAX_SEATS; n++) {
      for (const layout of LAYOUTS) {
        const arena = buildArena(n, layout);
        const grid = kinds(arena);
        const mirror = (k: number): number => (k === BASE_1 ? BASE_2 : k === BASE_2 ? BASE_1 : k);
        for (let r = 0; r < arena.rows; r++) {
          for (let c = 0; c < arena.cols; c++) expect(grid[r]![c], `${layout} ${n} (${c}, ${r})`).toBe(mirror(grid[r]![arena.cols - 1 - c]!));
        }
      }
    }
  });

  it('gives each round its own blocks, and leaves every bit of open floor reachable from both bases', () => {
    expect(LAYOUTS).toHaveLength(MAX_ROUNDS);
    for (let n = 2; n <= MAX_SEATS; n++) {
      const shapes = new Set<string>();
      for (const layout of LAYOUTS) {
        const arena = buildArena(n, layout);
        shapes.add(JSON.stringify(kinds(arena)));
        const world = new World(arena, createRandom(1));
        const { cols, rows } = arena;
        // Where a body can stand: probe every cell centre, then flood from a home spot.
        const free = (c: number, r: number): boolean => {
          const x = clampTo(c + 0.5, BODY, cols - BODY);
          const y = clampTo(r + 0.5, BODY, rows - BODY);
          return !world.blockedNear(x, y, BODY - 0.05);
        };
        for (const side of [1, 2] as const) {
          const start = homeSpots(arena, side, 1)[0]!;
          const seen = new Uint8Array(cols * rows);
          const queue = [[Math.floor(start.x), Math.floor(start.y)] as [number, number]];
          seen[queue[0]![1] * cols + queue[0]![0]] = 1;
          while (queue.length > 0) {
            const [c, r] = queue.pop()!;
            for (const [dc, dr] of [
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ] as const) {
              const nc = c + dc;
              const nr = r + dr;
              if (nc < 0 || nr < 0 || nc >= cols || nr >= rows || seen[nr * cols + nc] || !free(nc, nr)) continue;
              seen[nr * cols + nc] = 1;
              queue.push([nc, nr]);
            }
          }
          // Every open cell is reached, or lies within a brush of a reached one.
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              if (world.floor.kind[r * cols + c] !== OPEN) continue;
              let near = false;
              for (let dr = -2; dr <= 2 && !near; dr++) for (let dc = -2; dc <= 2 && !near; dc++) near = seen[(r + dr) * cols + c + dc] === 1 && r + dr >= 0 && r + dr < rows && c + dc >= 0 && c + dc < cols;
              expect(near, `${layout} ${n} (${c}, ${r})`).toBe(true);
            }
          }
        }
      }
      expect(shapes.size).toBe(LAYOUTS.length);
    }
  });

  it('stands every side on its own base, a body apart, for one to six players a side and every floor', () => {
    for (let n = 2; n <= MAX_SEATS; n++) {
      const arena = buildArena(n, 'posts');
      const world = new World(arena, createRandom(1));
      for (let k = 1; k <= Math.ceil(n / 2); k++) {
        const left = homeSpots(arena, 1, k);
        const right = homeSpots(arena, 2, k);
        expect(left).toHaveLength(k);
        left.forEach((p, i) => {
          const base = arena.bases[1];
          expect(Math.hypot(p.x - base.x, p.y - base.y), `${n} players, ${k} a side`).toBeLessThanOrEqual(base.r);
          expect(p.x).toBeGreaterThanOrEqual(BODY);
          expect(p.y).toBeGreaterThanOrEqual(BODY);
          expect(p.y).toBeLessThanOrEqual(arena.rows - BODY);
          expect(world.blockedNear(p.x, p.y, BODY)).toBe(false);
          for (let j = i + 1; j < k; j++) expect(Math.hypot(p.x - left[j]!.x, p.y - left[j]!.y)).toBeGreaterThanOrEqual(BODY * 2);
          // The right side's spots are the left's mirrored.
          expect(right.some((q) => Math.abs(q.x - (arena.cols - p.x)) < 1e-9 && Math.abs(q.y - p.y) < 1e-9)).toBe(true);
        });
      }
    }
  });

  it('drops the bucket on the middle line, clear of the blocks, on every layout', () => {
    for (const layout of LAYOUTS) {
      for (const n of [2, 7, 12]) {
        const world = new World(buildArena(n, layout), createRandom(n));
        for (let i = 0; i < 20; i++) {
          const spot = world.bucketSpot();
          expect(spot.x).toBe(world.arena.cols / 2);
          expect(world.blockedNear(spot.x, spot.y, BODY)).toBe(false);
        }
      }
    }
  });
});

function clampTo(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

// ---------------------------------------------------------------------------
// Sides
// ---------------------------------------------------------------------------

describe('Paint Brawl sides', () => {
  it('deals everyone a side, at most one apart, with the odd player on either side', () => {
    const odd = new Set<Side>();
    for (let n = 2; n <= MAX_SEATS; n++) {
      for (let seed = 1; seed <= 12; seed++) {
        const ids = Array.from({ length: n }, (_, i) => `p${i + 1}`);
        const sides = dealSides(ids, createRandom(seed));
        expect(Object.keys(sides).sort()).toEqual(ids.slice().sort());
        const counts = sideCounts(sides);
        expect(Math.abs(counts[1] - counts[2])).toBeLessThanOrEqual(1);
        if (n % 2 === 1) odd.add(counts[1] > counts[2] ? 1 : 2);
      }
    }
    expect([...odd].sort()).toEqual([1, 2]);
  });

  it('evens out sides two apart by moving the last-seated player of the bigger side', () => {
    const sides: Record<string, Side> = { p1: 1, p2: 1, p3: 1, p4: 2, p5: 1 };
    const moved = evenSides(sides, ['p1', 'p2', 'p3', 'p4', 'p5']);
    expect(moved).toEqual(['p5']);
    expect(sideCounts(sides)).toEqual({ 1: 3, 2: 2 });
    expect(evenSides(sides, ['p1', 'p2', 'p3', 'p4', 'p5'])).toEqual([]);
    const lopsided: Record<string, Side> = { a: 2, b: 2, c: 2, d: 2, e: 2 };
    expect(evenSides(lopsided, ['a', 'b', 'c', 'd', 'e'])).toEqual(['e', 'd']);
  });

  it('makes the smaller side paint bigger, by the ratio of the sides, up to a cap', () => {
    expect(boostFor(1, { 1: 3, 2: 3 })).toBe(1);
    expect(boostFor(1, { 1: 1, 2: 2 })).toBe(2);
    expect(boostFor(2, { 1: 1, 2: 2 })).toBe(1);
    expect(boostFor(2, { 1: 3, 2: 2 })).toBe(1.5);
    expect(boostFor(1, { 1: 5, 2: 6 })).toBeCloseTo(1.2);
    expect(boostFor(1, { 1: 1, 2: 4 })).toBe(BOOST_CAP);
    expect(boostFor(1, { 1: 0, 2: 4 })).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// The rules, on their own
// ---------------------------------------------------------------------------

/** An open floor with no blocks: easier to measure on. */
function openArena(players = 2): Arena {
  return { ...buildArena(players, 'posts'), posts: [], walls: [] };
}

function makeWorld(arena: Arena = openArena()) {
  const log = {
    fire: [] as string[],
    hit: [] as { victim: string; by: string | null; how: string }[],
    fly: [] as string[],
    land: [] as string[],
    shielded: [] as string[],
    shown: 0,
    taken: [] as string[],
  };
  const events: RuleEvents = {
    fire: (p) => log.fire.push(p.id),
    ammo: () => {},
    hit: (victim, by, how) => log.hit.push({ victim: victim.id, by: by?.id ?? null, how }),
    fly: (p) => log.fly.push(p.id),
    land: (p) => log.land.push(p.id),
    shielded: (p) => log.shielded.push(p.id),
    bucketShown: () => (log.shown += 1),
    bucketTaken: (p) => log.taken.push(p.id),
  };
  const world = new World(arena, createRandom(3), events, 0);
  let now = 0;
  const clock = {
    get now() {
      return now;
    },
    /** Steps the world, calling `each` first in every step. */
    run(ms: number, each?: () => void): void {
      for (let t = 0; t < ms - 1e-6; t += STEP) {
        each?.();
        now += STEP;
        world.step(DT, now);
      }
    },
  };
  return { world, log, clock };
}

/** Puts a painter somewhere, facing a way, with no stick. */
function place(p: Painter, x: number, y: number, dirX = 1, dirY = 0): void {
  p.x = x;
  p.y = y;
  p.dirX = dirX;
  p.dirY = dirY;
}

/** Open cells a side holds in one column. */
function column(world: World, c: number, side: Side): number {
  let n = 0;
  for (let r = 0; r < world.floor.rows; r++) if (world.floor.owner[r * world.floor.cols + c] === side) n += 1;
  return n;
}

describe('Paint Brawl rules', () => {
  it('paints a trail in the side colour, over the other side, and keeps the counts true', () => {
    const { world, clock } = makeWorld();
    const a = world.add('a', 1, 1, { x: 10, y: 6 });
    const b = world.add('b', 2, 2, { x: 30, y: 16 });
    world.steer(a, 1, 0);
    clock.run(1500);
    expect(world.floor.counts[1]).toBeGreaterThan(40);
    expect(column(world, 18, 1)).toBeGreaterThan(0);
    // Right walks across Left's trail and takes it.
    place(b, 18.5, 2);
    world.steer(a, 0, 0);
    world.steer(b, 0, 1);
    clock.run(1000);
    expect(column(world, 18, 2)).toBeGreaterThan(0);
    const { counts, open } = world.floor;
    expect(counts[0]! + counts[1]! + counts[2]!).toBe(open);
    expect(b.painted).toBeGreaterThan(0);
  });

  it('gives the smaller side a trail as many times wider as the other side is bigger', () => {
    const run = (rights: number): number => {
      const { world, clock } = makeWorld(openArena(4));
      const a = world.add('a', 1, 1, { x: 6, y: 13.25 });
      for (let i = 0; i < rights; i++) world.add(`b${i}`, i + 2, 2, { x: 46, y: 4 + i * 8 });
      world.steer(a, 1, 0);
      clock.run(1500);
      return column(world, 14, 1);
    };
    const even = run(1);
    const outnumbered = run(2);
    // Cells whose centres are within a brush of the path: 3 across, and 6 with a brush twice as wide.
    expect(even).toBe(Math.floor(BRUSH * 2));
    expect(outnumbered).toBe(even * 2);
  });

  it('walks the smaller side faster, by the boost to SPEED_POW, and counts only awake players for it', () => {
    const { world, clock } = makeWorld(openArena(4));
    const a = world.add('a', 1, 1, { x: 6, y: 13 });
    const b1 = world.add('b1', 2, 2, { x: 46, y: 6 });
    world.add('b2', 3, 2, { x: 46, y: 20 });
    expect(world.speed(1)).toBeCloseTo(SPEED * 2 ** SPEED_POW);
    expect(world.speed(2)).toBe(SPEED);
    world.steer(a, 1, 0);
    world.steer(b1, -1, 0);
    clock.run(1000);
    expect(a.x - 6).toBeCloseTo(SPEED * 2 ** SPEED_POW, 0);
    expect(46 - b1.x).toBeCloseTo(SPEED, 0);
    // One of the pair's phones goes: one against one, nobody boosted.
    world.get('b2')!.asleep = true;
    expect(world.sizes()).toEqual({ 1: 1, 2: 1 });
    expect(world.brush(1)).toBe(BRUSH);
    expect(world.speed(1)).toBe(SPEED);
    world.get('b2')!.asleep = false;
    expect(world.brush(1)).toBe(BRUSH * 2);
  });

  it('fires a blob that flies its range and splats a disc, and refills after a pause', () => {
    const { world, log, clock } = makeWorld();
    const a = world.add('a', 1, 1, { x: 8, y: 11 });
    place(a, 8, 11);
    expect(world.fire(a, clock.now)).toBe(true);
    expect(log.fire).toEqual(['a']);
    expect(a.ammo).toBe(AMMO - 1);
    // Too soon for a second.
    expect(world.fire(a, clock.now + FIRE_GAP_MS - 1)).toBe(false);
    clock.run(BLOB_RANGE / 24 * 1000 + 100);
    expect(world.blobs).toHaveLength(0);
    // It leaves from the nozzle and splats a range away: that disc is painted, and beyond it is bare.
    const at = (x: number, y: number): number => world.floor.owner[Math.floor(y) * world.floor.cols + Math.floor(x)]!;
    const end = 8 + BODY + BLOB_RANGE;
    expect(at(end, 11)).toBe(1);
    expect(at(end + SPLAT - 0.3, 11)).toBe(1);
    expect(at(end + SPLAT + 1, 11)).toBe(0);
    expect(at(end - SPLAT - 1, 11)).toBe(0);
    // Nothing comes back until the blaster has held fire a while, then one at a time.
    a.ammo = 0;
    a.reloadAt = clock.now + RELOAD_DELAY_MS;
    clock.run(RELOAD_DELAY_MS - 50);
    expect(a.ammo).toBe(0);
    clock.run(100);
    expect(a.ammo).toBe(1);
    clock.run(REFILL_MS);
    expect(a.ammo).toBe(2);
    clock.run(REFILL_MS * 4);
    expect(a.ammo).toBe(AMMO);
  });

  it('cannot fire with an empty blaster', () => {
    const { world, clock } = makeWorld();
    const a = world.add('a', 1, 1, { x: 8, y: 11 });
    for (let i = 0; i < AMMO; i++) {
      expect(world.fire(a, clock.now)).toBe(true);
      clock.run(FIRE_GAP_MS + 20);
    }
    expect(a.ammo).toBe(0);
    expect(world.fire(a, clock.now)).toBe(false);
  });

  it('sends a rival hit by a blob home: splatted, flung, then landed with a full blaster and a moment of safety', () => {
    const { world, log, clock } = makeWorld();
    const a = world.add('a', 1, 1, { x: 3, y: 11 });
    const b = world.add('b', 2, 2, { x: 41, y: 11 });
    place(a, 14, 11, 1, 0);
    place(b, 19, 11);
    b.ammo = 1;
    world.fire(a, clock.now);
    clock.run(400);
    expect(log.hit).toEqual([{ victim: 'b', by: 'a', how: 'blob' }]);
    expect(a.splats).toBe(1);
    expect(b.phase).toBe('splat');
    // A splat of Left's colour where Right stood.
    expect(world.floor.owner[11 * world.floor.cols + 19]).toBe(1);
    // Down: no firing, no painting, no hits.
    expect(world.fire(b, clock.now)).toBe(false);
    clock.run(SPLAT_MS);
    expect(b.phase).toBe('fly');
    expect(log.fly).toEqual(['b']);
    clock.run(FLY_MS);
    expect(b.phase).toBe('play');
    expect(log.land).toEqual(['b']);
    expect(b.x).toBe(b.home.x);
    expect(b.y).toBe(b.home.y);
    expect(b.ammo).toBe(AMMO);
    expect(world.safe(b, clock.now)).toBe(true);
    clock.run(SAFE_MS);
    expect(world.safe(b, clock.now)).toBe(false);
  });

  it('lets blobs through teammates, and splats them short of a block', () => {
    const arena: Arena = { ...openArena(), walls: [{ x: 20, y: 8, w: 2, h: 6 }] };
    const { world, log, clock } = makeWorld(arena);
    const a = world.add('a', 1, 1, { x: 3, y: 11 });
    const mate = world.add('m', 2, 1, { x: 3, y: 5 });
    place(a, 13, 11, 1, 0);
    place(mate, 16, 11);
    world.fire(a, clock.now);
    clock.run(600);
    expect(log.hit).toEqual([]);
    expect(mate.phase).toBe('play');
    // It stopped at the wall: paint up against its near face, none past it.
    expect(world.floor.owner[11 * world.floor.cols + 19]).toBe(1);
    expect(world.floor.owner[11 * world.floor.cols + 23]).toBe(0);
  });

  it('keeps someone safe just after landing, until they fire', () => {
    const { world, log, clock } = makeWorld();
    const a = world.add('a', 1, 1, { x: 3, y: 11 });
    const b = world.add('b', 2, 2, { x: 41, y: 11 });
    place(a, 14, 11, 1, 0);
    place(b, 19, 11, 1, 0);
    b.safeUntil = clock.now + 5000;
    world.fire(a, clock.now);
    clock.run(400);
    expect(log.shielded).toEqual(['b']);
    expect(b.phase).toBe('play');
    // Firing pops the bubble.
    world.fire(b, clock.now);
    expect(world.safe(b, clock.now)).toBe(false);
    clock.run(FIRE_GAP_MS + 20);
    world.fire(a, clock.now);
    clock.run(400);
    expect(log.hit.map((h) => h.victim)).toEqual(['b']);
  });

  it('drops a bucket on the middle line; its splash paints a big circle and sends rivals in it home', () => {
    const { world, log, clock } = makeWorld(openArena(6));
    const a = world.add('a', 1, 1, { x: 3, y: 15 });
    const mate = world.add('m', 2, 1, { x: 3, y: 10 });
    const b = world.add('b', 3, 2, { x: 57, y: 15 });
    clock.run(BUCKET_FIRST_MS + 50);
    expect(log.shown).toBe(1);
    const bucket = world.bucket!;
    expect(bucket.x).toBe(30);
    place(a, bucket.x - 4, bucket.y);
    place(mate, bucket.x - 3, bucket.y + 3);
    place(b, bucket.x + 3, bucket.y);
    world.steer(a, 1, 0);
    clock.run(600);
    expect(log.taken).toEqual(['a']);
    expect(world.bucket).toBeNull();
    expect(log.hit).toEqual([{ victim: 'b', by: 'a', how: 'bucket' }]);
    expect(mate.phase).toBe('play');
    expect(world.floor.counts[1]! / world.floor.open).toBeGreaterThan(BUCKET_SHARE * 0.8);
  });

  it('freezes at the whistle: nothing moves, paints or flies', () => {
    const { world, clock } = makeWorld();
    const a = world.add('a', 1, 1, { x: 8, y: 11 });
    world.steer(a, 1, 0);
    world.fire(a, clock.now);
    clock.run(100);
    world.freeze();
    const before = Array.from(world.floor.counts);
    const x = a.x;
    clock.run(1000);
    expect(Array.from(world.floor.counts)).toEqual(before);
    expect(a.x).toBe(x);
    expect(world.blobs).toHaveLength(0);
  });

  it('takes a leaver off the floor at once and leaves their paint', () => {
    const { world, clock } = makeWorld();
    const a = world.add('a', 1, 1, { x: 8, y: 11 });
    world.steer(a, 1, 0);
    clock.run(800);
    const painted = world.floor.counts[1];
    world.remove('a');
    clock.run(100);
    expect(world.painters).toHaveLength(0);
    expect(world.floor.counts[1]).toBe(painted);
  });

  it('is fair: mirrored moves give mirrored floors', () => {
    for (const layout of LAYOUTS) {
      const { world, clock } = makeWorld(buildArena(4, layout));
      const homes1 = homeSpots(world.arena, 1, 2);
      const homes2 = homeSpots(world.arena, 2, 2);
      const left = homes1.map((h, i) => world.add(`l${i}`, i + 1, 1, h));
      // The right side's spots in the same top-to-bottom order are the left's mirrored.
      const right = homes2.map((h, i) => world.add(`r${i}`, i + 3, 2, h));
      let frame = 0;
      clock.run(8000, () => {
        frame += 1;
        left.forEach((p, i) => {
          const a = frame / 50 + i;
          world.steer(p, Math.abs(Math.cos(a)), Math.sin(a));
          world.steer(right[i]!, -Math.abs(Math.cos(a)), Math.sin(a));
        });
        if (frame % 40 === 0) {
          left.forEach((p) => world.fire(p, clock.now));
          right.forEach((p) => world.fire(p, clock.now));
        }
      });
      expect(world.floor.counts[1], layout).toBe(world.floor.counts[2]);
    }
  });

  it('calls the round for the side with more floor, a draw when level, and the game on wins then floor', () => {
    expect(roundWinner([0, 10, 4])).toBe(1);
    expect(roundWinner([0, 4, 10])).toBe(2);
    expect(roundWinner([0, 7, 7])).toBe(0);
    expect(gameWinner({ 1: 2, 2: 0 }, { 1: 0.2, 2: 0.9 })).toBe(1);
    expect(gameWinner({ 1: 1, 2: 1 }, { 1: 0.9, 2: 1.1 })).toBe(2);
    expect(gameWinner({ 1: 0, 2: 0 }, { 1: 1, 2: 1 })).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The game, through the platform
// ---------------------------------------------------------------------------

type T = ReturnType<typeof playGame<Saved>>;

function start(o: { players: number; resume?: Saved; seed?: number }): T {
  const t = playGame(game, o);
  t.go();
  return t;
}

function gamepad(t: T, id: string): GamepadScreen {
  const screen = t.screen(id)!;
  expect(screen.template).toBe('gamepad');
  return screen as GamepadScreen;
}

function status(t: T, id: string): StatusPanelPart {
  const screen = t.screen(id)!;
  return (screen as GamepadScreen | MessageScreen).status as StatusPanelPart;
}

function fireButton(t: T, id: string): ButtonPart {
  return gamepad(t, id).right[0] as ButtonPart;
}

function sidesOf(t: T): Record<string, Side> {
  return t.saved()!.sides;
}

/** Walks one side's players round the floor (the other stands still), every step. */
function sweep(t: T, sides: Record<string, Side>, side: Side, frame: number): void {
  for (const [id, s] of Object.entries(sides)) {
    if (s !== side) continue;
    const n = Number(id.slice(1));
    const a = frame / 90 + n * 1.7;
    t.link.axis(id, 'move', Math.cos(a), Math.sin(a));
  }
}

describe('Paint Brawl game', () => {
  it('gives every phone a joystick, Fire with its blobs, and its side in the strip', () => {
    const t = start({ players: 4 });
    const sides = sidesOf(t);
    expect(Object.keys(sides)).toHaveLength(4);
    expect(sideCounts(sides)).toEqual({ 1: 2, 2: 2 });
    for (const id of ['p1', 'p2', 'p3', 'p4']) {
      const screen = gamepad(t, id);
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move' });
      expect(fireButton(t, id)).toMatchObject({ id: 'fire', label: 'Fire', icon: 'fire', pips: { filled: AMMO, total: AMMO } });
      const side = sides[id]!;
      expect(status(t, id)).toMatchObject({ icon: side === 1 ? 'arrow-left' : 'arrow-right', title: side === 1 ? 'Left' : 'Right', pips: { filled: 0, total: WIN_ROUNDS } });
    }
    expect(t.hud.scores.at(-1)).toBeNull();
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: ROUND_MS });
  });

  it('fires on the button, and counts the blobs down on the phone', () => {
    const t = start({ players: 2 });
    t.run(100);
    t.link.event('p1', 'fire', { n: 'down' });
    t.run(50);
    expect(t.sfx).toContain('shoot');
    expect(fireButton(t, 'p1').pips).toEqual({ filled: AMMO - 1, total: AMMO });
  });

  it('tells a splatted phone who hit it, then gives Fire back once home', () => {
    const t = start({ players: 2 });
    const sides = sidesOf(t);
    const [shooter, victim] = sides.p1 === 1 ? ['p1', 'p2'] : ['p2', 'p1'];
    // Walk the two together down the middle row, the shooter firing at the other.
    let hit = false;
    let frame = 0;
    t.run(100);
    while (!hit && frame < 60 * 20) {
      frame += 1;
      t.link.axis(shooter, 'move', 1, 0);
      t.link.axis(victim, 'move', -1, 0);
      if (frame % 20 === 0) t.link.event(shooter, 'fire', { n: 'down' });
      t.run(STEP);
      hit = status(t, victim).title === 'Splat';
    }
    expect(hit).toBe(true);
    expect(status(t, victim)).toMatchObject({ title: 'Splat', text: 'by P' + shooter.slice(1), tone: 'bad' });
    expect(fireButton(t, victim).disabled).toBe(true);
    expect(t.sfx).toContain('hit');
    t.link.axis(victim, 'move', 0, 0);
    t.run(SPLAT_MS + FLY_MS + 100);
    expect(t.sfx).toContain('whoosh');
    expect(status(t, victim).title).toBe(sides[victim] === 1 ? 'Left' : 'Right');
    expect(fireButton(t, victim).disabled).toBeUndefined();
  });

  it('flies a painter splatted along the top wall home without leaving the floor', () => {
    const t = start({ players: 2 });
    const sides = sidesOf(t);
    const [shooter, victim] = sides.p1 === 1 ? ['p1', 'p2'] : ['p2', 'p1'];
    const view = viewFor(arenaSize(2).cols, arenaSize(2).rows);
    t.run(100);
    for (const id of [shooter, victim]) t.link.axis(id, 'move', 0, -1);
    t.run(2500);
    let frame = 0;
    while (status(t, victim).title !== 'Splat' && frame < 60 * 20) {
      frame += 1;
      t.link.axis(shooter, 'move', 1, -0.2);
      t.link.axis(victim, 'move', -1, -0.2);
      if (frame % 20 === 0) t.link.event(shooter, 'fire', { n: 'down' });
      t.run(STEP);
    }
    expect(status(t, victim).title).toBe('Splat');
    t.link.axis(victim, 'move', 0, 0);
    // Standing at the wall the sticker pokes a little over it, as everyone's does; in the air it goes no higher.
    t.run(SPLAT_MS - STEP);
    const before = t.avatarOf(victim)!;
    const ceiling = Math.min(view.y, before.y - before.size / 2);
    let top = Infinity;
    let bottom = -Infinity;
    for (let ms = 0; ms < FLY_MS; ms += STEP) {
      t.run(STEP);
      const a = t.avatarOf(victim)!;
      top = Math.min(top, a.y - a.size / 2);
      bottom = Math.max(bottom, a.y + a.size / 2);
    }
    expect(top).toBeGreaterThanOrEqual(ceiling);
    expect(bottom).toBeLessThanOrEqual(view.y + view.h);
  });

  it('gives a round to the side that paints more, and the game to two round wins', async () => {
    const t = start({ players: 5, seed: 11 });
    const sides = sidesOf(t);
    const counts = sideCounts(sides);
    // The smaller side does the painting, the bigger one stands still.
    const busy: Side = counts[1] < counts[2] ? 1 : 2;
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      sweep(t, sides, busy, frame);
      return t.saved()?.round === 2;
    }, ROUND_MS + 5000);
    expect(t.saved()!.wins[busy]).toBe(1);
    // The phones show the reveal, then the result.
    expect(status(t, 'p1')).toMatchObject({ title: 'Time up' });
    t.run(2600);
    const winner = Object.keys(sides).find((id) => sides[id] === busy)!;
    const loser = Object.keys(sides).find((id) => sides[id] !== busy)!;
    expect(status(t, winner)).toMatchObject({ icon: 'crown', title: 'Round win', tone: 'good' });
    expect(status(t, loser)).toMatchObject({ title: 'Beaten', tone: 'bad' });
    expect(t.hud.banners).toContain(busy === 1 ? 'Left wins' : 'Right wins');

    await t.runUntil(() => {
      frame += 1;
      sweep(t, sides, busy, frame);
      return t.session.state === 'ended';
    }, (ROUND_MS + BREAK_MS) * 2);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    const ids = (side: Side): string[] => Object.keys(sides).filter((id) => sides[id] === side).sort();
    expect(outcome.result.placements.map((g) => g.slice().sort())).toEqual([ids(busy), ids(busy === 1 ? 2 : 1)]);
    expect(t.hud.interstitials).toEqual(['Round 2']);
    const award = outcome.result.awards!.find((a) => a.title === 'Most floor');
    expect(award && sides[award.playerId]).toBe(busy);
  });

  it('calls level rounds draws, and three level rounds a shared win', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => t.session.state === 'ended', (ROUND_MS + BREAK_MS) * 3 + 20_000);
    await settle();
    expect(t.hud.banners.filter((b) => b === 'Draw')).toHaveLength(3);
    expect(t.hud.interstitials).toEqual(['Round 2', 'Round 3']);
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements.map((g) => g.slice().sort())).toEqual([['p1', 'p2']]);
  });

  it('plays a busy game with twelve, everyone moving and firing, to the end', async () => {
    const t = start({ players: 12 });
    const sides = sidesOf(t);
    expect(sideCounts(sides)).toEqual({ 1: 6, 2: 6 });
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      for (let i = 1; i <= 12; i++) {
        // Everyone heads for the other side, weaving, and fires now and then.
        const ahead = sides[`p${i}`] === 1 ? 1 : -1;
        const weave = Math.sin(frame / 40 + i * 1.3);
        if (frame % 10 === i % 10) t.link.axis(`p${i}`, 'move', ahead * 0.8, weave * 0.6);
        if (frame % 23 === i) t.link.event(`p${i}`, 'fire', { n: 'down' });
      }
      return t.saved()?.round === 2;
    }, ROUND_MS + 5000);
    expect(t.sfx).toContain('shoot');
    expect(t.sfx).toContain('hit');
    expect(t.sfx).toContain('timer-end');
    expect(t.sfx.filter((s) => s === 'tick').length).toBeGreaterThanOrEqual(10);
    expect(t.music).toContain('tense');

    // And on to the end: the sides are the placements, or everyone shares first.
    await t.runUntil(() => {
      frame += 1;
      for (let i = 1; i <= 12; i++) {
        const ahead = sides[`p${i}`] === 1 ? 1 : -1;
        if (frame % 10 === i % 10) t.link.axis(`p${i}`, 'move', ahead * 0.8, Math.sin(frame / 40 + i * 1.3) * 0.6);
        if (frame % 23 === i) t.link.event(`p${i}`, 'fire', { n: 'down' });
      }
      return t.session.state === 'ended';
    }, (ROUND_MS + BREAK_MS) * 3);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    const groups = outcome.result.placements.map((g) => g.slice().sort());
    const side = (k: Side): string[] => Object.keys(sides).filter((id) => sides[id] === k).sort();
    if (groups.length === 1) expect(groups[0]).toHaveLength(12);
    else expect([groups, groups.slice().reverse()]).toContainEqual([side(1), side(2)]);
    expect(outcome.result.awards!.map((a) => a.title)).toEqual(['Most splats', 'Most floor']);
  });

  it('saves each round, and a refresh replays it on a fresh floor with the sides and wins kept', async () => {
    const t = start({ players: 3 });
    const first = t.saved()!;
    expect(first).toMatchObject({ round: 1, size: 3, wins: { 1: 0, 2: 0 }, played: 0 });
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      sweep(t, first.sides, 1, frame);
      return t.saved()?.round === 2;
    }, ROUND_MS + 5000);
    const saved = t.saved()!;
    expect(saved.played).toBe(1);
    expect(saved.wins[1] + saved.wins[2]).toBe(1);
    expect(saved.sides).toEqual(first.sides);

    const back = start({ players: 3, resume: saved });
    expect(back.saved()).toMatchObject({ round: 2, sides: saved.sides, wins: saved.wins });
    const winner: Side = saved.wins[1] === 1 ? 1 : 2;
    const id = Object.keys(saved.sides).find((k) => saved.sides[k] === winner)!;
    expect(status(back, id).pips).toEqual({ filled: 1, total: WIN_ROUNDS });
    expect(back.hud.interstitials).toEqual([]);
  });

  it('after a refresh in the last break, keeps the last result up through the countdown and goes to the results at GO', async () => {
    const saved: Saved = {
      round: 3,
      size: 2,
      sides: { p1: 1, p2: 2 },
      wins: { 1: 2, 2: 0 },
      floor: { 1: 0.8, 2: 0.3 },
      played: 2,
      splats: { p1: 3, p2: 1 },
      turned: { p1: 1700, p2: 900 },
      last: { winner: 1, share: { 1: 0.42, 2: 0.31 } },
    };
    const t = playGame(game, { players: 2, resume: saved });
    // The countdown: the phones still show how the round went, and the TV its reveal (each face in the bar and on the panel).
    expect(status(t, 'p1')).toMatchObject({ icon: 'crown', title: 'Round win', text: '42%', pips: { filled: 2, total: WIN_ROUNDS } });
    expect(status(t, 'p2')).toMatchObject({ title: 'Beaten', text: '31%' });
    t.session.renderNow();
    expect(t.drawn()).toHaveLength(4);
    t.go();
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([['p1'], ['p2']]);
    expect(outcome.result.awards).toEqual([
      { playerId: 'p1', title: 'Most splats', value: '3' },
      { playerId: 'p1', title: 'Most floor', value: '1700' },
    ]);
  });

  it('after a refresh in a mid-game break, gives the phones the next round before the countdown', async () => {
    const t = start({ players: 4 });
    const sides = sidesOf(t);
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      sweep(t, sides, 1, frame);
      return t.saved()?.round === 2;
    }, ROUND_MS + 5000);
    expect(status(t, 'p1').title).toBe('Time up');
    const saved = t.saved()!;
    expect(saved.last?.winner).toBe(1);

    const back = playGame(game, { players: 4, resume: saved });
    for (const id of ['p1', 'p2', 'p3', 'p4']) {
      expect(fireButton(back, id)).toMatchObject({ id: 'fire', pips: { filled: AMMO, total: AMMO } });
      expect(status(back, id)).toMatchObject({ title: sides[id] === 1 ? 'Left' : 'Right', pips: { filled: sides[id] === 1 ? 1 : 0, total: WIN_ROUNDS } });
    }
    // And everyone stands on their base for the countdown's frame.
    back.session.renderNow();
    const view = viewFor(arenaSize(4).cols, arenaSize(4).rows);
    for (const id of ['p1', 'p2', 'p3', 'p4']) {
      const a = back.avatarOf(id)!;
      expect(sides[id] === 1 ? a.x < view.x + view.w / 4 : a.x > view.x + (view.w * 3) / 4).toBe(true);
    }
  });

  it('takes a kicked player off the floor at once, and plays on', () => {
    const t = start({ players: 4 });
    t.run(500);
    t.link.remove('p4');
    t.run(100);
    expect(t.avatarOf('p4')).toBeUndefined();
    expect(t.session.state).toBe('running');
    expect(t.screen('p1')!.template).toBe('gamepad');
  });

  it('gives the game to the side left standing when the other empties', async () => {
    const t = start({ players: 3 });
    const sides = sidesOf(t);
    const counts = sideCounts(sides);
    const lone: Side = counts[1] === 1 ? 1 : 2;
    const id = Object.keys(sides).find((k) => sides[k] === lone)!;
    t.run(500);
    t.link.remove(id);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements.map((g) => g.slice().sort())).toEqual([Object.keys(sides).filter((k) => k !== id).sort()]);
  });

  it('evens out the sides between rounds after kicks leave them two apart', async () => {
    const t = start({ players: 6 });
    const sides = sidesOf(t);
    const gone = Object.keys(sides).filter((k) => sides[k] === 2).slice(0, 2);
    t.run(500);
    for (const id of gone) t.link.remove(id);
    await t.runUntil(() => t.hud.banners.some((b) => b.endsWith(' swaps')), ROUND_MS + BREAK_MS + 5000);
    const now = t.saved()!.sides;
    expect(sideCounts(now)).toEqual({ 1: 2, 2: 2 });
    const mover = Object.keys(now).find((k) => now[k] !== sides[k])!;
    expect(status(t, mover)).toMatchObject({ title: 'Right', icon: 'arrow-right' });
  });

  it('stops when fewer than two players are left', () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p3');
    t.link.remove('p2');
    t.run(100);
    expect(t.session.state).toBe('ended');
  });

  it('shows a player whose phone has gone as asleep, still on the floor', () => {
    const t = start({ players: 2 });
    t.link.disconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    t.link.reconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).not.toBe('asleep');
    expect(t.screen('p2')!.template).toBe('gamepad');
  });

  it('counts a sleeping player out of their side for the boost, and back in when they return', () => {
    const t = start({ players: 3 });
    const sides = sidesOf(t);
    const pair = Object.keys(sides).filter((id) => sides[id] === (sideCounts(sides)[1] === 2 ? 1 : 2));
    const lone = Object.keys(sides).find((id) => !pair.includes(id))!;
    t.run(100);
    t.link.disconnect(pair[0]!);
    t.run(100);
    // Same speed both sides now: the lone player and one of the pair walk the same distance.
    const walk = (id: string): number => {
      const from = t.avatarOf(id)!.x;
      t.link.axis(id, 'move', sides[id] === 1 ? 1 : -1, 0);
      t.run(500);
      t.link.axis(id, 'move', 0, 0);
      return Math.abs(t.avatarOf(id)!.x - from);
    };
    const even = walk(lone);
    const mate = walk(pair[1]!);
    expect(even).toBeCloseTo(mate, 0);
    t.link.reconnect(pair[0]!);
    t.run(100);
    expect(walk(lone)).toBeGreaterThan(mate * 1.3);
  });

  it('tags every player at no less than TAG_MIN, about 20 px, even with twelve', () => {
    const t = start({ players: 12 });
    const scales: number[] = [];
    t.ctx.hud.nameTag = (_g, _p, _x, _y, o) => void scales.push(o?.scale ?? 1);
    t.run(100);
    expect(scales.length).toBeGreaterThanOrEqual(12);
    expect(Math.min(...scales)).toBeGreaterThanOrEqual(TAG_MIN);
    expect(28 * TAG_MIN).toBeGreaterThanOrEqual(20);
  });

  it('holds everyone still from the whistle: nobody hit just before it keeps spinning or wobbling through the reveal', () => {
    const t = start({ players: 2 });
    const sides = sidesOf(t);
    const [shooter, victim] = sides.p1 === 1 ? ['p1', 'p2'] : ['p2', 'p1'];
    // Meet in the middle near the end, then a hit just before the whistle.
    t.run(ROUND_MS - 3500);
    t.link.axis(shooter, 'move', 1, 0);
    t.link.axis(victim, 'move', -1, 0);
    t.run(2800);
    t.link.axis(shooter, 'move', 0, 0);
    t.link.axis(victim, 'move', 0, 0);
    t.run(ROUND_MS - 450 - t.ctx.time.now());
    t.link.event(shooter, 'fire', { n: 'down' });
    t.run(100);
    expect(status(t, victim).title).toBe('Splat');
    t.run(800);
    expect(status(t, victim).title).toBe('Time up');
    const a = t.avatarOf(victim)!;
    t.run(450);
    const b = t.avatarOf(victim)!;
    expect(b.options.expression).toBe('hit');
    expect([b.x, b.y, b.options.rotation]).toEqual([a.x, a.y, a.options.rotation]);
  });

  it('draws every player with their sticker ring, and nobody outside the floor', () => {
    const t = start({ players: 12 });
    t.run(200);
    const drawn = t.drawn();
    const view = viewFor(arenaSize(12).cols, arenaSize(12).rows);
    for (let i = 1; i <= 12; i++) {
      const a = t.avatarOf(`p${i}`)!;
      expect(a.options.ring).toBe(true);
      expect(a.x).toBeGreaterThan(view.x);
      expect(a.x).toBeLessThan(view.x + view.w);
    }
    // And each one's face again in the side bar.
    expect(drawn.length).toBeGreaterThanOrEqual(24);
  });
});
