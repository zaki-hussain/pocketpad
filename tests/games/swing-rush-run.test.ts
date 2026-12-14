// Swing Rush's round on the platform kit, stepped directly: grabbing, swinging,
// letting go, the net, the curtain, stars, and a scripted swinger crossing
// every chunk.

import { describe, expect, it } from 'vitest';

import { getLink, stitchLevels, teleport } from '../../client/src/games/_platform-kit/index.ts';
import type { LevelSource } from '../../client/src/games/_platform-kit/index.ts';
import { CHUNKS, EASY, HARD, LEGEND, MEDIUM, START, startOrder } from '../../client/src/games/swing-rush/course.ts';
import {
  CAMERA_WAIT_MS,
  CURTAIN_FLICK,
  HEARTS,
  NET_Y,
  REGRAB_MS,
  ROUND_LIMIT_MS,
  SAFE_MS,
  TILE_SIZE,
  chooseRing,
  launchAngle,
} from '../../client/src/games/swing-rush/rules.ts';
import { bodyOf, createRun, removeAcrobat, ringById, stepRun, stillIn } from '../../client/src/games/swing-rush/run.ts';
import type { Run, RunEvent } from '../../client/src/games/swing-rush/run.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';

type Holding = (id: string) => boolean;
const nobody: Holding = () => false;

function stepFor(run: Run, ms: number, holding: Holding): RunEvent[] {
  const events: RunEvent[] = [];
  for (let t = 0; t < ms; t += STEP_MS) events.push(...stepRun(run, holding));
  return events;
}

/** A short course for quick tests: the start and a few chunks. */
function course(...parts: LevelSource[]): LevelSource {
  return { ...stitchLevels([START, ...parts], 'x', 'test'), tile: TILE_SIZE, legend: LEGEND };
}

/**
 * A decent swinger: lets go on the forward upswing, or drops from the top of
 * a weak swing to grab again; grabs when standing, when a ring ahead can catch
 * its fall, or anything at all when the net is close. Not a great one: it never
 * aims for stars.
 */
function swinger(run: Run): Holding {
  return (id) => {
    const a = run.acrobats.get(id);
    const b = bodyOf(run, id);
    if (!a || !b) return false;
    const held = run.time - a.heldSince;
    if (a.ring) {
      const ring = ringById(run, a.ring)!;
      const angle = launchAngle(b.vx, b.vy);
      if (b.vx > 0 && angle >= 30 && angle <= 50 && held > 100) return false;
      return !(held > 300 && b.x > ring.x && b.vx < 30);
    }
    if (b.ground) return true;
    const skip = a.letGo && run.time - a.letGo.at < REGRAB_MS ? a.letGo.ring : null;
    const ring = chooseRing(b, run.rings, skip);
    return ring !== null && ((ring.x >= b.x - 60 && b.vy > 0) || b.y > 720);
  };
}

describe('Swing Rush round', () => {
  it('lines everyone up on the start pedestal, front first in the order drawn from the seed', () => {
    const ids = ['p1', 'p2', 'p3', 'p4', 'p5'];
    const run = createRun(5, ids, course(...EASY));
    const order = startOrder(5, ids);
    const xs = order.map((id) => bodyOf(run, id)!.x);
    for (let i = 1; i < xs.length; i++) expect(xs[i]!).toBeLessThan(xs[i - 1]!);
    stepFor(run, 500, nobody);
    for (const id of ids) expect(bodyOf(run, id)!.ground).toBe(true);
  });

  it('stands still until the camera goes or they hold, then runs forward', () => {
    const run = createRun(3, ['p1'], course(...EASY));
    const x0 = bodyOf(run, 'p1')!.x;
    stepFor(run, CAMERA_WAIT_MS - 200, nobody);
    expect(bodyOf(run, 'p1')!.x).toBeCloseTo(x0, 0);
    stepFor(run, 500, nobody);
    expect(bodyOf(run, 'p1')!.x).toBeGreaterThan(x0 + 20);
  });

  it('grabs a ring above and ahead on a hold, and drops the rope on a let-go', () => {
    const run = createRun(3, ['p1'], course(...EASY));
    const events = stepFor(run, 100, () => true);
    const a = run.acrobats.get('p1')!;
    expect(events.some((e) => e.type === 'grab')).toBe(true);
    expect(a.ring).not.toBeNull();
    expect(getLink(run.world, 'rope:p1')).toBeDefined();
    const ring = run.rings.find((r) => r.id === a.ring)!;
    expect(ring.y).toBeLessThan(bodyOf(run, 'p1')!.y);
    stepFor(run, 50, nobody);
    expect(a.ring).toBeNull();
    expect(getLink(run.world, 'rope:p1')).toBeUndefined();
  });

  it('lifts a grab from the pedestal into a swing that carries you past the ring', () => {
    const run = createRun(3, ['p1'], course(...EASY));
    stepFor(run, 50, () => true);
    const a = run.acrobats.get('p1')!;
    const ring = run.rings.find((r) => r.id === a.ring)!;
    stepFor(run, 900, () => true);
    const b = bodyOf(run, 'p1')!;
    expect(b.ground).toBe(false);
    expect(b.x).toBeGreaterThan(ring.x);
  });

  it('costs a heart in the net, bounces you up, then keeps you safe a moment', () => {
    const run = createRun(3, ['p1'], course(...EASY));
    let events: RunEvent[] = [];
    let spent = 0;
    while (!events.some((e) => e.type === 'heart') && spent < 10_000) {
      events = stepRun(run, nobody);
      spent += STEP_MS;
    }
    const a = run.acrobats.get('p1')!;
    expect(a.hearts).toBe(HEARTS - 1);
    expect(events.find((e) => e.type === 'heart')).toMatchObject({ cause: 'net' });
    expect(bodyOf(run, 'p1')!.vy).toBeLessThan(0);
    const during = stepFor(run, SAFE_MS - 100, nobody);
    expect(during.filter((e) => e.type === 'heart')).toHaveLength(0);
    expect(a.hearts).toBe(HEARTS - 1);
    expect(bodyOf(run, 'p1')!.y).toBeLessThan(NET_Y + 40);
  });

  it('flicks anyone the curtain catches forward, for a heart', () => {
    const run = createRun(3, ['p1'], course(...EASY));
    stepFor(run, 200, nobody);
    const b = bodyOf(run, 'p1')!;
    teleport(b, 20, 400);
    const events = stepFor(run, STEP_MS, nobody);
    expect(events.find((e) => e.type === 'heart')).toMatchObject({ cause: 'curtain' });
    expect(b.vx).toBeGreaterThanOrEqual(CURTAIN_FLICK);
  });

  it('puts you out after three hearts, placed behind those still in', () => {
    const run = createRun(3, ['p1', 'p2'], course(...EASY, ...MEDIUM));
    const holding: Holding = (id) => (id === 'p2' ? swinger(run)(id) : false);
    let out: RunEvent | undefined;
    let spent = 0;
    while (!out && spent < 30_000) {
      out = stepRun(run, holding).find((e) => e.type === 'out');
      spent += STEP_MS;
    }
    expect(out).toMatchObject({ id: 'p1', place: 2 });
    expect(run.acrobats.get('p1')!.out).toBe(true);
    expect(bodyOf(run, 'p1')!.active).toBe(false);
    expect(stillIn(run).map((a) => a.id)).toEqual(['p2']);
  });

  it('counts a star once for each player who flies through it', () => {
    const run = createRun(3, ['p1', 'p2'], course(...EASY));
    const star = run.stars[0]!;
    stepFor(run, 100, nobody);
    for (const id of ['p1', 'p2']) teleport(bodyOf(run, id)!, star.x, star.y);
    const events = stepFor(run, STEP_MS, nobody);
    expect(events.filter((e) => e.type === 'star').map((e) => e.id).sort()).toEqual(['p1', 'p2']);
    for (const id of ['p1', 'p2']) teleport(bodyOf(run, id)!, star.x, star.y);
    expect(stepFor(run, STEP_MS, nobody).filter((e) => e.type === 'star')).toHaveLength(0);
    expect(run.acrobats.get('p1')!.roundStars).toBe(1);
  });

  it('slides and bobs the rings on movers, and moves the moving pedestal', () => {
    const run = createRun(3, ['p1'], course(...HARD));
    const movers = run.rings.filter((r) => r.mover);
    expect(movers.length).toBeGreaterThan(5);
    const before = movers.map((r) => ({ x: r.x, y: r.y }));
    stepFor(run, 1500, nobody);
    const moved = movers.filter((r, i) => r.x !== before[i]!.x || r.y !== before[i]!.y);
    expect(moved.length).toBe(movers.length);
    expect(movers.some((r, i) => r.x > before[i]!.x && r.y === before[i]!.y)).toBe(true);
    expect(movers.some((r, i) => r.y > before[i]!.y && r.x === before[i]!.x)).toBe(true);
    const pedestals = run.world.state.platforms.filter((p) => p.kind === 'solid');
    expect(pedestals.length).toBeGreaterThan(0);
    expect(pedestals.every((p) => p.x !== p.stops[0]!.x)).toBe(true);
  });

  it('takes a kicked player out at once, rope and all', () => {
    const run = createRun(3, ['p1', 'p2'], course(...EASY));
    stepFor(run, 100, () => true);
    removeAcrobat(run, 'p1');
    expect(run.acrobats.has('p1')).toBe(false);
    expect(bodyOf(run, 'p1')).toBeUndefined();
    expect(getLink(run.world, 'rope:p1')).toBeUndefined();
    stepFor(run, 100, () => true);
  });

  it('plays the same from the same seed and the same holds', () => {
    const a = createRun(9, ['p1', 'p2'], course(...EASY));
    const b = createRun(9, ['p1', 'p2'], course(...EASY));
    stepFor(a, 6000, swinger(a));
    stepFor(b, 6000, swinger(b));
    for (const id of ['p1', 'p2']) {
      expect(bodyOf(a, id)!.x).toBe(bodyOf(b, id)!.x);
      expect(bodyOf(a, id)!.y).toBe(bodyOf(b, id)!.y);
    }
  });

  it('lets a decent swinger keep up for a whole round on most courses, with great releases and stars', () => {
    let whole = 0;
    for (const seed of [11, 12, 13, 14, 15, 16]) {
      const run = createRun(seed, ['p1']);
      const holding = swinger(run);
      let spent = 0;
      while (spent < ROUND_LIMIT_MS && !run.acrobats.get('p1')!.out) {
        stepRun(run, holding);
        spent += STEP_MS;
      }
      const a = run.acrobats.get('p1')!;
      if (!a.out) whole += 1;
      expect(spent, `seed ${seed}`).toBeGreaterThan(45_000);
      expect(a.greats, `seed ${seed}`).toBeGreaterThan(20);
      expect(a.roundStars, `seed ${seed}`).toBeGreaterThan(10);
    }
    expect(whole).toBeGreaterThanOrEqual(3);
  });

  describe('every chunk can be crossed', () => {
    for (const chunk of CHUNKS.slice(1)) {
      it(chunk.name ?? '?', () => {
        const run = createRun(4, ['p1'], course(chunk, chunk, chunk));
        const end = (START.grid[0]!.length + chunk.grid[0]!.length * 3) * TILE_SIZE;
        const holding = swinger(run);
        let spent = 0;
        while (bodyOf(run, 'p1')!.x < end - 4 * TILE_SIZE && spent < 60_000 && !run.acrobats.get('p1')!.out) {
          stepRun(run, holding);
          spent += STEP_MS;
        }
        expect(run.acrobats.get('p1')!.out).toBe(false);
        expect(bodyOf(run, 'p1')!.x).toBeGreaterThan(end - 4 * TILE_SIZE);
      });
    }
  });
});
