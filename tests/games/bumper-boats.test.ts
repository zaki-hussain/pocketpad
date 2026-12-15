import { afterEach, describe, expect, it } from 'vitest';

import game, { POOL_X, POOL_Y, ROUNDS, ROUND_LIMIT_S } from '../../client/src/games/bumper-boats/host.ts';
import type { Saved } from '../../client/src/games/bumper-boats/host.ts';
import { manifest } from '../../client/src/games/bumper-boats/manifest.ts';
import {
  BOAT_RADIUS,
  BOOST_COOLDOWN_MS,
  BOOST_SPEED,
  DRAG,
  DUNK_MS,
  ENGINE,
  EYE_GROWTH,
  EYE_START,
  FOAM_START,
  GROW_FROM_S,
  GROW_TO_S,
  HOP_MS,
  KNOCK_GUARD_MS,
  KNOCK_MS,
  POOL_MAX,
  POOL_MIN,
  Pool,
  RAM_BOUNCE,
  REST_SPEED,
  SPAWN_FRACTION,
  SPEED_CAP,
  SPIN_UP_MS,
  TYRE_HOLD_MS,
  TYRE_KICK,
  TYRE_OFFSET,
  foamAt,
  poolRadius,
} from '../../client/src/games/bumper-boats/pool.ts';
import type { Boat, PoolEvents } from '../../client/src/games/bumper-boats/pool.ts';
import { manifestProblems } from '../../client/src/sdk/game.ts';
import type { GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

const DT = 1 / 60;
const STEP = 1000 / 60;
const CX = 960;
const CY = 590;

// ---------------------------------------------------------------------------
// The pool, on its own
// ---------------------------------------------------------------------------

/** A pool and a clock. `warm` starts it with the drain already fully open. */
function makePool(radius = POOL_MAX, warm = true) {
  const sunk: { id: string; by: string | null }[][] = [];
  const bumps: { a: string; b: string; speed: number; rammer: string | null }[] = [];
  const tyres: number[] = [];
  const foam: { id: string; inside: boolean }[] = [];
  const calls: string[] = [];
  const knocks: { id: string; by: string; at: number }[] = [];
  const late: { id: string; at: number }[] = [];
  const events: PoolEvents = {
    sunk: (list) => sunk.push(list.map((s) => ({ id: s.boat.id, by: s.by?.id ?? null }))),
    bump: (a, b, speed, rammer) => bumps.push({ a: a.id, b: b.id, speed, rammer: rammer?.id ?? null }),
    knock: (boat, by) => knocks.push({ id: boat.id, by: by.id, at: now }),
    boost: (boat) => late.push({ id: boat.id, at: now }),
    tyre: (_boat, speed) => tyres.push(speed),
    foam: (boat, inside) => foam.push({ id: boat.id, inside }),
    closeCall: (boat) => calls.push(boat.id),
  };
  const pool = new Pool(CX, CY, radius, events);
  let now = 0;
  pool.begin(warm ? -SPIN_UP_MS : 0);
  const clock = {
    get now() {
      return now;
    },
    /** Steps the pool, calling `each` first in every step. */
    run(ms: number, each?: () => void): void {
      for (let t = 0; t < ms - 1e-6; t += STEP) {
        each?.();
        now += STEP;
        pool.step(DT, now);
      }
    },
  };
  return { pool, sunk, bumps, tyres, foam, calls, knocks, late, clock };
}

const dist = (b: Boat): number => Math.hypot(b.x - CX, b.y - CY);
const speed = (b: Boat): number => Math.hypot(b.vx, b.vy);
/** Holds a boat's stick straight out from the middle (or in, with -1). */
const outward = (pool: Pool, b: Boat, k = 1): void => {
  const d = dist(b) || 1;
  pool.steer(b, ((b.x - CX) / d) * k, ((b.y - CY) / d) * k);
};

describe('Bumper Boats pool', () => {
  it('grows with the player count, and the foam ring grows late in a round', () => {
    expect(poolRadius(2)).toBe(POOL_MIN);
    expect(poolRadius(9)).toBe(POOL_MAX);
    expect(poolRadius(12)).toBe(POOL_MAX);
    expect(poolRadius(5)).toBeGreaterThan(POOL_MIN);
    expect(poolRadius(5)).toBeLessThan(POOL_MAX);
    // The whole pool, tyres included, stays inside the TV's safe area and under the score strip.
    const tyres = POOL_MAX + TYRE_OFFSET + 14;
    expect(POOL_Y - tyres).toBeGreaterThanOrEqual(150);
    expect(POOL_Y + tyres).toBeLessThanOrEqual(1080 * 0.95);
    expect(POOL_X).toBe(960);
    expect(foamAt(0, 400)).toBe(FOAM_START);
    expect(foamAt(GROW_FROM_S, 400)).toBe(FOAM_START);
    expect(foamAt((GROW_FROM_S + GROW_TO_S) / 2, 400)).toBeGreaterThan(FOAM_START);
    // In the end the foam ring reaches the tyres: nowhere is safe.
    expect(foamAt(GROW_TO_S, 400)).toBeCloseTo(400);
    expect(foamAt(200, 400)).toBeCloseTo(400);
  });

  it('pulls as hard as a full engine at the foam ring, and the eye widens as the ring grows', () => {
    const { pool } = makePool();
    expect(pool.pullAt(pool.foam)).toBeCloseTo(ENGINE);
    expect(pool.pullAt(pool.foam * 2)).toBeCloseTo(ENGINE / 4);
    expect(pool.eye).toBeCloseTo(EYE_START);
    pool.foam = 305;
    expect(pool.eye).toBeCloseTo(EYE_START + 200 * EYE_GROWTH);
  });

  it('lets a boat outside the foam ring drive away; inside it, only a boost gets it out', () => {
    const { pool, clock, sunk } = makePool();
    const free = pool.addBoat('free', CX + FOAM_START + 25, CY, 0);
    const caught = pool.addBoat('caught', CX - FOAM_START + 15, CY, Math.PI);
    clock.run(1500, () => {
      outward(pool, free);
      outward(pool, caught);
    });
    expect(free.out).toBe(false);
    expect(dist(free)).toBeGreaterThan(FOAM_START + 100);
    expect(caught.out).toBe(true);
    expect(sunk).toEqual([[{ id: 'caught', by: null }]]);

    const { pool: p2, clock: c2 } = makePool();
    const saved = p2.addBoat('saved', CX - FOAM_START + 15, CY, Math.PI);
    outward(p2, saved);
    expect(p2.boost(saved, c2.now)).toBe(true);
    c2.run(1500, () => outward(p2, saved));
    expect(saved.out).toBe(false);
    expect(dist(saved)).toBeGreaterThan(FOAM_START + 60);
  });

  it('opens the drain over the first two seconds', () => {
    const { pool, clock } = makePool(POOL_MAX, false);
    const b = pool.addBoat('a', CX + 300, CY, 0);
    clock.run(STEP);
    expect(pool.strength).toBeLessThan(0.02);
    clock.run(1000);
    expect(pool.strength).toBeCloseTo(0.5, 1);
    clock.run(1100);
    expect(pool.strength).toBe(1);
    expect(b.out).toBe(false);
  });

  it('carries an idle boat round anticlockwise and slowly in, until the eye takes it', () => {
    const { pool, clock, sunk } = makePool();
    const b = pool.addBoat('a', CX + 300, CY, 0);
    clock.run(500);
    // Right of the middle, anticlockwise on screen is upwards.
    expect(b.y).toBeLessThan(CY - 5);
    expect(dist(b)).toBeLessThan(300);
    clock.run(30_000);
    expect(b.out).toBe(true);
    expect(sunk[0]).toEqual([{ id: 'a', by: null }]);
  });

  it('boosts towards the stick, or ahead at rest, then cools down', () => {
    const { pool, clock } = makePool();
    const b = pool.addBoat('a', CX + 300, CY, Math.PI / 2);
    pool.steer(b, 0, 0);
    expect(pool.boost(b, clock.now)).toBe(true);
    expect(b.vy).toBeCloseTo(BOOST_SPEED);
    expect(pool.boost(b, clock.now + 100)).toBe(false);
    clock.run(BOOST_COOLDOWN_MS + 20);
    pool.steer(b, -1, 0);
    expect(pool.boost(b, clock.now)).toBe(true);
    expect(b.vx).toBeLessThan(-BOOST_SPEED * 0.9);
    expect(speed(b)).toBeLessThanOrEqual(SPEED_CAP + 1e-9);
  });

  it('tops out at the engine over the drag, relative to the water', () => {
    const { pool, clock } = makePool(POOL_MAX, false);
    pool.close();
    pool.strength = 0;
    const b = pool.addBoat('a', CX - 380, CY + 200, 0);
    clock.run(1500, () => pool.steer(b, 1, 0));
    expect(speed(b)).toBeGreaterThan(ENGINE / DRAG - 20);
    expect(speed(b)).toBeLessThan(ENGINE / DRAG);
  });

  it('bounces ramming boats apart losing a little; a boosting boat is heavy and throws the other off hard', () => {
    const { pool, clock, bumps, knocks } = makePool(POOL_MAX, false);
    pool.close();
    pool.strength = 0;
    const a = pool.addBoat('a', CX - 200, CY - 200, 0);
    const b = pool.addBoat('b', CX - 200 + 2 * BOAT_RADIUS + 8, CY - 200, 0);
    a.vx = 260;
    pool.steer(a, 1, 0);
    for (let i = 0; i < 20 && bumps.length === 0; i++) clock.run(STEP);
    expect(bumps).toHaveLength(1);
    const met = bumps[0]!.speed;
    expect(bumps[0]).toMatchObject({ a: 'a', b: 'b', rammer: 'a' });
    // Equal boats: they part a little slower than they met.
    expect(b.vx - a.vx).toBeCloseTo(met * RAM_BOUNCE, -1);
    expect(knocks).toHaveLength(0);
    pool.steer(a, 0, 0);
    clock.run(500);
    expect(bumps).toHaveLength(1);
    expect(b.hitBy).toBe('a');
    expect(a.hitBy).toBe(null);

    const heavy = makePool(POOL_MAX, false);
    heavy.pool.close();
    heavy.pool.strength = 0;
    const c = heavy.pool.addBoat('c', CX - 200, CY - 200, 0);
    const d = heavy.pool.addBoat('d', CX - 200 + 2 * BOAT_RADIUS + 30, CY - 200, 0);
    heavy.pool.boost(c, heavy.clock.now);
    for (let i = 0; i < 20 && heavy.bumps.length === 0; i++) heavy.clock.run(STEP);
    expect(heavy.bumps[0]?.rammer).toBe('c');
    // The heavy rammer keeps going; the one it hit goes as fast as anything can.
    expect(c.vx).toBeGreaterThan(100);
    expect(d.vx).toBeGreaterThan(SPEED_CAP * 0.85);
    expect(speed(d)).toBeLessThanOrEqual(SPEED_CAP + 1e-9);
  });

  it('lets boats that only lean on each other rest, with no bounce', () => {
    const { pool, clock, bumps } = makePool(POOL_MAX, false);
    pool.close();
    pool.strength = 0;
    const a = pool.addBoat('a', CX - 100, CY, 0);
    const b = pool.addBoat('b', CX - 100 + 2 * BOAT_RADIUS - 1, CY, 0);
    clock.run(2000, () => pool.steer(a, 1, 0));
    expect(bumps).toHaveLength(0);
    // They move off together, touching.
    expect(b.x - a.x).toBeCloseTo(2 * BOAT_RADIUS, 0);
    expect(Math.abs(a.vx - b.vx)).toBeLessThan(REST_SPEED);
    // Shoving keeps the ram yours.
    expect(b.hitBy).toBe('a');
  });

  it('springs a boat back in off the tyres', () => {
    const { pool, clock, tyres } = makePool(POOL_MAX, false);
    pool.close();
    pool.strength = 0;
    const b = pool.addBoat('a', CX + POOL_MAX - BOAT_RADIUS - 20, CY, 0);
    b.vx = 500;
    clock.run(150);
    expect(tyres).toHaveLength(1);
    expect(b.vx).toBeLessThan(-250);
    expect(dist(b)).toBeLessThanOrEqual(POOL_MAX - BOAT_RADIUS + 1e-6);
    expect(pool.tyreHits.some((at) => at > 0)).toBe(true);
  });

  it('credits a dunk to the boat that rammed another in, and both go in together as one', () => {
    const { pool, clock, sunk } = makePool();
    const victim = pool.addBoat('v', CX + FOAM_START + 2 * BOAT_RADIUS + 30, CY, Math.PI);
    const rammer = pool.addBoat('r', victim.x + 2 * BOAT_RADIUS + 40, CY, Math.PI);
    // The victim holds out against the pull; the rammer boosts into it from outside.
    pool.steer(rammer, -1, 0);
    clock.run(STEP, () => outward(pool, victim));
    pool.boost(rammer, clock.now);
    clock.run(4000, () => {
      outward(pool, victim);
      outward(pool, rammer);
    });
    expect(victim.out).toBe(true);
    expect(sunk.flat()).toContainEqual({ id: 'v', by: 'r' });

    // Two boats reaching the eye in the same step are reported together.
    const both = makePool();
    const a = both.pool.addBoat('a', CX + 20, CY, 0);
    const b = both.pool.addBoat('b', CX - 20, CY + 30, 0);
    both.clock.run(STEP);
    expect(a.out && b.out).toBe(true);
    expect(both.sunk).toHaveLength(1);
    expect(both.sunk[0]!.map((s) => s.id).sort()).toEqual(['a', 'b']);
  });

  it('counts a close call for getting back out of the foam ring', () => {
    const { pool, clock, foam, calls } = makePool();
    const b = pool.addBoat('a', CX + FOAM_START - 10, CY, 0);
    clock.run(400, () => outward(pool, b, 0.9));
    expect(foam).toEqual([{ id: 'a', inside: true }]);
    pool.boost(b, clock.now);
    clock.run(1000, () => outward(pool, b));
    expect(foam.at(-1)).toEqual({ id: 'a', inside: false });
    expect(calls).toEqual(['a']);
  });

  it('holds an anchored boat still against the pull, but a ram still shoves it', () => {
    const { pool, clock } = makePool();
    const b = pool.addBoat('a', CX + 200, CY, 0);
    b.anchored = true;
    clock.run(5000);
    expect(b.out).toBe(false);
    expect(Math.hypot(b.x - (CX + 200), b.y - CY)).toBeLessThan(1);
    const r = pool.addBoat('r', CX + 200 + 2 * BOAT_RADIUS + 40, CY, Math.PI);
    pool.steer(r, -1, 0);
    pool.boost(r, clock.now);
    clock.run(800);
    expect(b.x).toBeLessThan(CX + 200 - 20);
    expect(b.hitBy).toBe('r');
    expect(pool.boost(b, clock.now + 5000)).toBe(false);
  });

  it('knocks the motor out of a boat it rams hard, and not again straight away', () => {
    const { pool, clock, knocks } = makePool(POOL_MAX, false);
    pool.close();
    pool.strength = 0;
    const r = pool.addBoat('r', CX - 150, CY, 0);
    const v = pool.addBoat('v', CX - 150 + 2 * BOAT_RADIUS + 30, CY, 0);
    pool.steer(r, 1, 0);
    pool.boost(r, clock.now);
    for (let i = 0; i < 20 && knocks.length === 0; i++) clock.run(STEP);
    expect(knocks).toEqual([{ id: 'v', by: 'r', at: clock.now }]);
    expect(v.knockedUntil).toBeCloseTo(clock.now + KNOCK_MS);
    // Knocked out, its stick does nothing.
    clock.run(KNOCK_MS - 100, () => pool.steer(v, 0, 1));
    expect(Math.abs(v.vy)).toBeLessThan(1);
    clock.run(300, () => pool.steer(v, 0, 1));
    expect(v.vy).toBeGreaterThan(100);
    // Rammed hard again at once, it isn't knocked out again.
    v.vx = 0;
    v.vy = 0;
    r.x = v.x - 2 * BOAT_RADIUS - 10;
    r.y = v.y;
    r.vx = 0;
    r.vy = 0;
    r.boostReadyAt = 0;
    pool.steer(r, 1, 0);
    pool.boost(r, clock.now);
    clock.run(100, () => pool.steer(r, 1, 0));
    expect(v.hitAt).toBeGreaterThan(clock.now - 200);
    expect(knocks).toHaveLength(1);
    expect(clock.now).toBeLessThan(knocks[0]!.at + KNOCK_MS + KNOCK_GUARD_MS);
  });

  it('fires a Boost pressed while knocked out the moment the motor is back', () => {
    const { pool, clock, knocks, late } = makePool(POOL_MAX, false);
    pool.close();
    pool.strength = 0;
    const r = pool.addBoat('r', CX - 150, CY, 0);
    const v = pool.addBoat('v', CX - 150 + 2 * BOAT_RADIUS + 30, CY, 0);
    pool.steer(r, 1, 0);
    pool.boost(r, clock.now);
    for (let i = 0; i < 20 && knocks.length === 0; i++) clock.run(STEP);
    pool.steer(v, 0, -1);
    expect(pool.boost(v, clock.now)).toBe(false);
    clock.run(KNOCK_MS - 50);
    expect(late).toEqual([]);
    clock.run(100);
    expect(late).toHaveLength(1);
    expect(late[0]!.at).toBeCloseTo(knocks[0]!.at + Math.ceil(KNOCK_MS / STEP) * STEP);
    expect(v.vy).toBeLessThan(-BOOST_SPEED * 0.8);
    expect(v.boostReadyAt).toBeGreaterThan(clock.now + BOOST_COOLDOWN_MS - 200);
  });

  it('catches a boat rammed into the tyres and flings it back towards the middle, over its rammer', () => {
    const { pool, clock, sunk, knocks, tyres } = makePool(poolRadius(2));
    const edge = pool.radius - BOAT_RADIUS;
    const t = pool.addBoat('t', CX + edge, CY, 0);
    // The worst case: the rammer comes straight out from the middle and keeps pushing.
    const h = pool.addBoat('h', CX + edge - 2 * BOAT_RADIUS - 60, CY, 0);
    pool.steer(h, 1, 0);
    pool.boost(h, clock.now);
    for (let i = 0; i < 30 && knocks.length === 0; i++) clock.run(STEP, () => outward(pool, t));
    expect(knocks).toHaveLength(1);
    clock.run(STEP, () => outward(pool, t));
    expect(t.heldAt).toBeGreaterThan(-1e9);
    expect(tyres.length).toBeGreaterThan(0);
    clock.run(TYRE_HOLD_MS + STEP, () => outward(pool, t));
    // Flung in a hop, at the throw's speed, its motor out.
    expect(t.heldAt).toBe(-1e9);
    expect(pool.hopHeight(t, clock.now)).toBeGreaterThan(0);
    expect(-(t.vx * (t.x - CX) + t.vy * (t.y - CY)) / dist(t)).toBeGreaterThan(TYRE_KICK * (edge - pool.foam) * 0.85);
    expect(t.knockedUntil).toBeGreaterThan(clock.now + KNOCK_MS - 100);
    let passed = false;
    clock.run(HOP_MS, () => {
      outward(pool, t);
      pool.steer(h, (t.x - h.x) / 100, (t.y - h.y) / 100);
      passed ||= dist(t) < dist(h);
    });
    expect(passed).toBe(true);
    // Steering straight out isn't enough: it goes in, dunked by the rammer.
    clock.run(2000, () => outward(pool, t));
    expect(sunk.flat()).toContainEqual({ id: 't', by: 'h' });
  });

  it('lets a flung boat boost back out of the pull', () => {
    const { pool, clock, knocks } = makePool(poolRadius(2));
    const edge = pool.radius - BOAT_RADIUS;
    const t = pool.addBoat('t', CX + edge, CY, 0);
    const h = pool.addBoat('h', CX + edge - 2 * BOAT_RADIUS - 60, CY + 30, 0);
    pool.steer(h, 1, -0.3);
    pool.boost(h, clock.now);
    for (let i = 0; i < 30 && knocks.length === 0; i++) clock.run(STEP, () => outward(pool, t));
    // Mashing Boost while knocked out: it fires as soon as the motor is back.
    clock.run(1600, () => {
      outward(pool, t);
      pool.steer(h, 0, 1);
      pool.boost(t, clock.now);
    });
    expect(t.out).toBe(false);
    clock.run(1500, () => {
      outward(pool, t);
      pool.steer(h, 0, 1);
    });
    expect(t.out).toBe(false);
    expect(dist(t)).toBeGreaterThan(pool.foam + 60);
  });

  /**
   * The blocker the checker found: a boat sitting at the tyres steering away
   * from the drain could never be dunked until the whirlpool reached it. Two
   * boats, a hunter that steers at the other and boosts when close, from eight
   * starts round the pool.
   */
  function hunt(start: number, turtleBoosts: boolean): { at: number; by: string | null; hunterOut: boolean } {
    const { pool, clock, sunk } = makePool(poolRadius(2), false);
    const r = pool.radius;
    const a = start * 0.7;
    const off = Math.PI + (start - 3.5) * 0.45;
    const t = pool.addBoat('t', CX + Math.cos(a) * (r - BOAT_RADIUS), CY + Math.sin(a) * (r - BOAT_RADIUS), a);
    const h = pool.addBoat('h', CX + Math.cos(a + off) * r * SPAWN_FRACTION, CY + Math.sin(a + off) * r * SPAWN_FRACTION, a);
    while (clock.now < GROW_TO_S * 1000 && !t.out && !h.out) {
      clock.run(STEP, () => {
        outward(pool, t);
        if (turtleBoosts && (dist(t) < pool.foam + 15 || clock.now < t.knockedUntil)) pool.boost(t, clock.now);
        if (dist(h) < pool.foam + 45) {
          outward(pool, h);
          if (dist(h) < pool.foam) pool.boost(h, clock.now);
          return;
        }
        const ax = t.x + t.vx * 0.15 - h.x;
        const ay = t.y + t.vy * 0.15 - h.y;
        const gap = Math.hypot(ax, ay) || 1;
        pool.steer(h, ax / gap, ay / gap);
        if (gap < 220) pool.boost(h, clock.now);
      });
    }
    const went = sunk.flat().find((s) => s.id === 't');
    return { at: went ? clock.now / 1000 : -1, by: went?.by ?? null, hunterOut: h.out };
  }

  it('dunks a boat hugging the tyres long before the whirlpool reaches them (two players)', () => {
    const runs = Array.from({ length: 8 }, (_, i) => hunt(i, false));
    for (const run of runs) {
      expect(run.by).toBe('h');
      expect(run.at).toBeLessThan(GROW_FROM_S);
    }
    // One that boosts out whenever it is knocked in still goes in, more often than not.
    const fighters = Array.from({ length: 8 }, (_, i) => hunt(i, true));
    expect(fighters.filter((run) => run.by === 'h').length).toBeGreaterThanOrEqual(4);
  });

  it('credits a dunk only to a real ram: not to a drifting boat, and not after the window', () => {
    // Drifting into a boat with the motor idle is no ram.
    const { pool, clock, bumps } = makePool(POOL_MAX, false);
    pool.close();
    pool.strength = 0;
    const a = pool.addBoat('a', CX - 200, CY - 200, 0);
    const b = pool.addBoat('b', CX - 200 + 2 * BOAT_RADIUS + 8, CY - 200, 0);
    a.vx = 300;
    for (let i = 0; i < 20 && bumps.length === 0; i++) clock.run(STEP);
    expect(bumps[0]).toMatchObject({ rammer: null });
    expect(b.hitBy).toBe(null);
    // Pushing with the stick but carried slower than the water is no ram either.
    pool.steer(a, 1, 0);
    a.vx = 20;
    b.vx = 0;
    clock.run(STEP);
    expect(b.hitBy).toBe(null);

    // A ram counts for DUNK_MS, then the boat goes in by itself.
    const late = makePool();
    const v = late.pool.addBoat('v', CX + 300, CY, 0);
    const r = late.pool.addBoat('r', CX - 300, CY, 0);
    v.hitBy = 'r';
    v.hitAt = late.clock.now - DUNK_MS - 1;
    v.x = CX + 10;
    late.clock.run(STEP);
    expect(late.sunk).toEqual([[{ id: 'v', by: null }]]);
    expect(r.out).toBe(false);
  });

  it('gives no credit to boats going in together, but keeps it for a rammer gone in since', () => {
    const { pool, clock, sunk } = makePool();
    const a = pool.addBoat('a', CX + 20, CY, 0);
    const b = pool.addBoat('b', CX - 20, CY + 30, 0);
    a.hitBy = 'b';
    a.hitAt = clock.now;
    b.hitBy = 'a';
    b.hitAt = clock.now;
    clock.run(STEP);
    expect(sunk).toEqual([
      [
        { id: 'a', by: null },
        { id: 'b', by: null },
      ],
    ]);

    const again = makePool();
    const r = again.pool.addBoat('r', CX + 10, CY, 0);
    const v = again.pool.addBoat('v', CX + 300, CY, 0);
    v.hitBy = 'r';
    v.hitAt = again.clock.now;
    again.clock.run(STEP);
    expect(r.out).toBe(true);
    v.x = CX - 10;
    again.clock.run(STEP);
    expect(again.sunk).toEqual([[{ id: 'r', by: null }], [{ id: 'v', by: 'r' }]]);
  });

  it('stops pulling the moment the round is over', () => {
    const { pool, clock, sunk } = makePool();
    const b = pool.addBoat('a', CX + FOAM_START - 15, CY, 0);
    pool.close();
    clock.run(2000);
    expect(sunk).toEqual([]);
    expect(dist(b)).toBeGreaterThan(FOAM_START - 16);
    expect(speed(b)).toBeLessThan(1);
  });

  it('lets two boats that keep ramming each other part and settle, never faster than the cap', () => {
    const { pool, clock, bumps } = makePool(POOL_MAX, false);
    pool.close();
    pool.strength = 0;
    const a = pool.addBoat('a', CX - 150, CY - 150, 0);
    const b = pool.addBoat('b', CX + 150, CY - 150, Math.PI);
    let fastest = 0;
    const at = (x: { x: number; y: number }, y: { x: number; y: number }): [number, number] => {
      const d = Math.hypot(y.x - x.x, y.y - x.y) || 1;
      return [(y.x - x.x) / d, (y.y - x.y) / d];
    };
    clock.run(8000, () => {
      pool.steer(a, ...at(a, b));
      pool.steer(b, ...at(b, a));
      pool.boost(a, clock.now);
      pool.boost(b, clock.now);
      fastest = Math.max(fastest, speed(a), speed(b));
    });
    expect(fastest).toBeLessThanOrEqual(SPEED_CAP + 1e-9);
    // Without boosts the bumps die away, and they just lean on each other.
    clock.run(3000, () => {
      pool.steer(a, ...at(a, b));
      pool.steer(b, ...at(b, a));
    });
    const before = bumps.length;
    clock.run(2000, () => {
      pool.steer(a, ...at(a, b));
      pool.steer(b, ...at(b, a));
    });
    expect(bumps.length).toBe(before);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeCloseTo(2 * BOAT_RADIUS, 0);
  });

  /**
   * The lead's worry: boats bounce off each other with more energy than they
   * met with, so a crowd pressed together could pump itself up. Contacts slower
   * than REST_SPEED don't bounce, and nothing ever goes faster than SPEED_CAP.
   */
  function settles(pool: Pool, clock: ReturnType<typeof makePool>['clock'], bumps: unknown[], steer: () => void): void {
    clock.run(6000, steer);
    const before = bumps.length;
    let worstChange = 0;
    let jolts = 0;
    let worstOverlap = 0;
    let fastest = 0;
    const last = new Map(pool.boats.map((b) => [b.id, { vx: b.vx, vy: b.vy }]));
    clock.run(2000, () => {
      steer();
      for (const b of pool.boats) {
        const prev = last.get(b.id)!;
        const change = Math.hypot(b.vx - prev.vx, b.vy - prev.vy);
        worstChange = Math.max(worstChange, change);
        if (change > 8) jolts += 1;
        last.set(b.id, { vx: b.vx, vy: b.vy });
        fastest = Math.max(fastest, speed(b));
        expect(dist(b)).toBeLessThanOrEqual(pool.radius - BOAT_RADIUS + 1e-6);
      }
      for (let i = 0; i < pool.boats.length; i++) {
        for (let j = i + 1; j < pool.boats.length; j++) {
          const a = pool.boats[i]!;
          const b = pool.boats[j]!;
          worstOverlap = Math.max(worstOverlap, 2 * BOAT_RADIUS - Math.hypot(a.x - b.x, a.y - b.y));
        }
      }
    });
    expect(pool.boats.every((b) => !b.out)).toBe(true);
    // No real bumps once settled, hardly a nudge as the heap shifts, no squeezing through each other.
    expect(bumps.length - before).toBe(0);
    expect(worstChange).toBeLessThan(REST_SPEED);
    expect(jolts).toBeLessThan(6);
    expect(worstOverlap).toBeLessThan(2);
    expect(fastest).toBeLessThan(SPEED_CAP / 2);
  }

  it('settles a packed ring of 12 boats pressed against the tyres under the pull', () => {
    // Twelve boats exactly fill the rim of this small pool.
    const radius = BOAT_RADIUS + BOAT_RADIUS / Math.sin(Math.PI / 12) + 0.5;
    const { pool, clock, bumps } = makePool(radius);
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      pool.addBoat(`b${k}`, CX + Math.cos(a) * (radius - BOAT_RADIUS - 2), CY + Math.sin(a) * (radius - BOAT_RADIUS - 2), a);
    }
    settles(pool, clock, bumps, () => {
      for (const b of pool.boats) outward(pool, b);
    });
  });

  it('settles twelve boats piled against one spot on the rim of the full pool', () => {
    const { pool, clock, bumps } = makePool();
    // Two rows across the top of the pool, well clear of the drain.
    for (let k = 0; k < 12; k++) {
      const a = -Math.PI / 2 + (Math.floor(k / 2) - 2.5) * 0.3;
      const r = POOL_MAX * (k % 2 === 0 ? 0.55 : 0.75);
      pool.addBoat(`b${k}`, CX + Math.cos(a) * r, CY + Math.sin(a) * r, a);
    }
    const spot = { x: CX, y: CY - POOL_MAX };
    settles(pool, clock, bumps, () => {
      for (const b of pool.boats) {
        const d = Math.hypot(spot.x - b.x, spot.y - b.y) || 1;
        pool.steer(b, (spot.x - b.x) / d, (spot.y - b.y) / d);
      }
    });
  });

  it('never lets anything go faster than the cap in a wild melee', () => {
    const { pool, clock } = makePool();
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      pool.addBoat(`b${k}`, CX + Math.cos(a) * 250, CY + Math.sin(a) * 250, a);
    }
    let frame = 0;
    let fastest = 0;
    clock.run(20_000, () => {
      frame += 1;
      pool.boats.forEach((b, i) => {
        const a = frame / 30 + i * 2.1;
        pool.steer(b, Math.cos(a), Math.sin(a));
        if ((frame + i * 7) % 50 === 0) pool.boost(b, clock.now);
        fastest = Math.max(fastest, speed(b));
      });
    });
    expect(fastest).toBeLessThanOrEqual(SPEED_CAP + 1e-9);
    for (const b of pool.boats) if (!b.out) expect(dist(b)).toBeLessThanOrEqual(pool.radius - BOAT_RADIUS + 1e-6);
  });
});

// ---------------------------------------------------------------------------
// The game
// ---------------------------------------------------------------------------

type Play = ReturnType<typeof playGame<Saved>>;
const active: Play[] = [];

function start(o: Parameters<typeof playGame<Saved>>[1] = {}): Play {
  const t = playGame(game, o);
  active.push(t);
  t.go();
  return t;
}

afterEach(() => {
  for (const t of active.splice(0)) t.session.destroy();
});

const status = (t: Play, id: string): StatusPanelPart => {
  const screen = t.screen(id)!;
  return screen.template === 'gamepad' ? screen.status! : (screen as MessageScreen).status;
};
/** Where a player's boat is: its rider is drawn just above the middle. */
const boatOf = (t: Play, id: string): { x: number; y: number } | undefined => {
  const a = t.avatarOf(id);
  return a ? { x: a.x, y: a.y + 4 } : undefined;
};
/** Steers a boat straight away from the middle, to hold out against the pull. */
function holdOut(t: Play, id: string): void {
  const at = boatOf(t, id);
  if (!at) return;
  const d = Math.hypot(at.x - POOL_X, at.y - POOL_Y) || 1;
  t.link.axis(id, 'steer', (at.x - POOL_X) / d, (at.y - POOL_Y) / d);
}
function steerAt(t: Play, id: string, x: number, y: number): void {
  const at = boatOf(t, id);
  if (!at) return;
  const d = Math.hypot(x - at.x, y - at.y) || 1;
  t.link.axis(id, 'steer', (x - at.x) / d, (y - at.y) / d);
}
const boost = (t: Play, id: string): void => t.link.event(id, 'boost', { n: 'down' });

describe('Bumper Boats', () => {
  it('has a sound manifest', () => {
    expect(manifestProblems(manifest)).toEqual([]);
    expect(manifest).toMatchObject({ id: 'bumper-boats', category: 'battle', minPlayers: 2, maxPlayers: 12 });
  });

  it('gives every phone a stick, Boost with its cooldown, and the points', () => {
    const t = start({ players: 2 });
    for (const id of ['p1', 'p2']) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'steer' });
      expect(screen.right).toEqual([{ type: 'button', id: 'boost', label: 'Boost', icon: 'boost', cooldownMs: BOOST_COOLDOWN_MS }]);
      expect(screen.status).toMatchObject({ id: 'state', score: 0 });
    }
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 0, out: false },
      { playerId: 'p2', value: 0, out: false },
    ]);
  });

  it('starts the boats evenly round a circle, twelve of them too', () => {
    for (const n of [2, 12]) {
      const t = start({ players: n });
      t.run(50);
      const r = poolRadius(n) * SPAWN_FRACTION;
      const spots = Array.from({ length: n }, (_, i) => boatOf(t, `p${i + 1}`)!);
      for (const s of spots) expect(Math.hypot(s.x - POOL_X, s.y - POOL_Y)).toBeCloseTo(r, -1);
      const gap = 2 * r * Math.sin(Math.PI / n);
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) expect(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y)).toBeGreaterThan(gap - 25);
    }
  });

  it('steers where the stick points, and boosts', () => {
    const t = start({ players: 2 });
    t.run(50);
    const before = boatOf(t, 'p1')!;
    t.link.axis('p1', 'steer', 1, 0);
    t.run(500);
    expect(boatOf(t, 'p1')!.x).toBeGreaterThan(before.x + 60);
    boost(t, 'p1');
    t.run(50);
    expect(t.sfx).toContain('boost');
  });

  it('warns the phone inside the foam ring, and a boat that goes in by itself is out', async () => {
    const t = start({ players: 3 });
    await t.runUntil(() => {
      holdOut(t, 'p1');
      holdOut(t, 'p2');
      steerAt(t, 'p3', POOL_X, POOL_Y);
      return status(t, 'p3').title === 'Pull';
    }, 10_000);
    expect(status(t, 'p3')).toMatchObject({ tone: 'warn', icon: 'boost' });
    expect(t.link.to('p3')).toContainEqual(['b', 'turn']);
    await t.runUntil(() => {
      holdOut(t, 'p1');
      holdOut(t, 'p2');
      return status(t, 'p3').title === 'Out';
    }, 10_000);
    expect(status(t, 'p3')).toMatchObject({ title: 'Out', text: 'Sucked in', place: 3, tone: 'bad' });
    expect(t.sfx).toContain('fall');
    expect(t.hud.banners.at(-1)).toMatch(/sunk$/);
    // The two still afloat score one each.
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 1, out: false },
      { playerId: 'p2', value: 1, out: false },
      { playerId: 'p3', value: 0, out: true },
    ]);
    expect(status(t, 'p1').score).toBe(1);
  });

  it('gives a dunk to the boat that rams another in, and the round to the last one afloat', async () => {
    const t = start({ players: 2 });
    let boosted = -1e9;
    await t.runUntil(() => {
      const a = boatOf(t, 'p1');
      const b = boatOf(t, 'p2');
      if (!a || !b) return false;
      // p2 hovers halfway out; p1 gets outside it and boosts into it, then holds out.
      const d = Math.hypot(b.x - POOL_X, b.y - POOL_Y) || 1;
      const ux = (b.x - POOL_X) / d;
      const uy = (b.y - POOL_Y) / d;
      steerAt(t, 'p2', POOL_X + ux * 190, POOL_Y + uy * 190);
      const since = t.link.now - boosted;
      const behind = { x: b.x + ux * 80, y: b.y + uy * 80 };
      // Round the outside of the pool, never across the drain.
      const angleA = Math.atan2(a.y - POOL_Y, a.x - POOL_X);
      const turn = Math.atan2(Math.sin(Math.atan2(uy, ux) - angleA), Math.cos(Math.atan2(uy, ux) - angleA));
      const around = { x: POOL_X + Math.cos(angleA + Math.sign(turn) * 0.5) * 270, y: POOL_Y + Math.sin(angleA + Math.sign(turn) * 0.5) * 270 };
      if (since < 800) holdOut(t, 'p1');
      else if (Math.abs(turn) > 0.35) steerAt(t, 'p1', around.x, around.y);
      else if (Math.hypot(behind.x - a.x, behind.y - a.y) > 30 || since < BOOST_COOLDOWN_MS + 100) steerAt(t, 'p1', behind.x, behind.y);
      else {
        steerAt(t, 'p1', b.x, b.y);
        boost(t, 'p1');
        boosted = t.link.now;
      }
      return t.screen('p2')?.template === 'message';
    }, 60_000);
    expect(status(t, 'p2')).toMatchObject({ title: 'Out', text: 'by P1', place: 2 });
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win', icon: 'crown', tone: 'good', score: 2 });
    expect(t.hud.banners.at(-1)).toBe('P1 wins');
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.value).toBe(2);
  });

  /**
   * p1 hunts p2: it keeps clear of the foam ring, drives at p2 and boosts when
   * close (once only, if `once`), then swerves off along the rim. Returns when it boosted.
   */
  function hunter(t: Play, boostedAt: number, once = false): number {
    const a = boatOf(t, 'p1');
    const b = boatOf(t, 'p2');
    if (!a || !b) return boostedAt;
    const d = Math.hypot(a.x - POOL_X, a.y - POOL_Y) || 1;
    if (d < FOAM_START + 60) holdOut(t, 'p1');
    else if (t.link.now - boostedAt < 500) t.link.axis('p1', 'steer', -(a.y - POOL_Y) / d, (a.x - POOL_X) / d);
    else {
      steerAt(t, 'p1', b.x, b.y);
      if (Math.hypot(b.x - a.x, b.y - a.y) < 200 && t.link.now - boostedAt > BOOST_COOLDOWN_MS + 50 && !(once && boostedAt > 0)) {
        boost(t, 'p1');
        return t.link.now;
      }
    }
    return boostedAt;
  }

  it('knocks out a boat hugging the tyres with a boosted ram, and the tyres fling it in to be dunked', async () => {
    const t = start({ players: 2 });
    let boostedAt = -1e9;
    let mashed = false;
    const took = await t.runUntil(() => {
      holdOut(t, 'p2');
      boostedAt = hunter(t, boostedAt);
      // Knocked out (drawn dizzy, with the hit face), p2's phone buzzes; its Boost waits for the motor.
      if (!mashed && t.sfx.includes('kick')) {
        mashed = true;
        expect(t.avatarOf('p2')!.options.expression).toBe('hit');
        expect(t.link.to('p2')).toContainEqual(['b', 'hit']);
      }
      return t.screen('p2')?.template === 'message';
    }, GROW_FROM_S * 1000);
    expect(took).toBeLessThan(GROW_FROM_S * 1000);
    expect(status(t, 'p2')).toMatchObject({ title: 'Out', text: 'by P1' });
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win', score: 2 });
  });

  it("fires a Boost pressed while knocked out as the motor comes back, and restarts the button's ring", async () => {
    const t = start({ players: 2 });
    let boostedAt = -1e9;
    let pressedAt = -1;
    await t.runUntil(() => {
      holdOut(t, 'p2');
      boostedAt = hunter(t, boostedAt, pressedAt > 0);
      if (pressedAt < 0 && t.sfx.includes('kick')) {
        boost(t, 'p2');
        pressedAt = t.link.now;
      }
      return pressedAt > 0 && t.link.now - pressedAt > 2000;
    }, 20_000);
    // The press was held until the motor came back, and the button's ring starts again from then.
    const patch = t.link.patchesTo('p2').find((p) => p.partId === 'boost');
    expect((patch?.patch as { cooldownUntil?: number } | undefined)?.cooldownUntil).toBeGreaterThan(pressedAt + BOOST_COOLDOWN_MS + 100);
    // It got out of the pull.
    expect(t.screen('p2')!.template).toBe('gamepad');
  });

  it('keeps the sound of a pile-up down to a bump now and then', () => {
    const t = start({ players: 12 });
    const ids = Array.from({ length: 12 }, (_, i) => `p${i + 1}`);
    const drive = (ms: number): void => {
      for (let i = 0; i < ms / STEP; i++) {
        for (const id of ids) steerAt(t, id, POOL_X, POOL_Y - POOL_MAX);
        t.run(STEP);
      }
    };
    drive(6000);
    const before = t.sfx.length;
    drive(3000);
    const bumps = t.sfx.slice(before).filter((s) => s === 'bounce' || s === 'hit');
    expect(bumps.length).toBeLessThanOrEqual(6);
  });

  it('grows the whirlpool until nowhere is safe, so holding out at the rim only lasts so long', async () => {
    const t = start({ players: 3 });
    await t.runUntil(() => {
      for (const id of ['p1', 'p2', 'p3']) holdOut(t, id);
      return t.hud.banners.some((b) => b === 'Draw' || b.endsWith('wins'));
    }, (ROUND_LIMIT_S - 5) * 1000);
    expect(t.hud.banners).toContain('Whirlpool grows');
    expect(t.sfx).toContain('whoosh');
    // Held in the pull as the whirlpool grows, the phones keep buzzing.
    const buzzes = ['p1', 'p2', 'p3'].map((id) => t.link.to(id).filter((d) => d[0] === 'b' && d[1] === 'turn').length);
    expect(Math.max(...buzzes)).toBeGreaterThanOrEqual(3);
  });

  it('calls it a draw when the last boats go in together', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => t.hud.banners.includes('Draw'), 60_000);
    // Both phones say so, sharing first place.
    for (const id of ['p1', 'p2']) expect(status(t, id)).toMatchObject({ title: 'Draw', place: 1, score: 0 });
  });

  it('saves each round, and a refresh replays it with the points kept', async () => {
    const t = start({ players: 2 });
    expect(t.saved()).toEqual({ round: 1, points: { p1: 0, p2: 0 }, dunks: { p1: 0, p2: 0 }, saves: { p1: 0, p2: 0 } });
    await t.runUntil(() => {
      holdOut(t, 'p1');
      return t.saved()?.round === 2;
    }, 60_000);
    const saved = t.saved()!;
    expect(saved.points).toEqual({ p1: 1, p2: 0 });

    const back = start({ players: 2, resume: saved });
    expect(back.saved()).toEqual(saved);
    expect(status(back, 'p1').score).toBe(1);
    expect(back.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.value).toBe(1);
  });

  it('saves at the end of a round too, so a refresh in the break goes on with the next one', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => {
      holdOut(t, 'p1');
      return t.hud.banners.includes('P1 wins');
    }, 60_000);
    expect(t.saved()).toMatchObject({ round: 2, points: { p1: 1, p2: 0 } });

    // After the last round a refresh goes straight to the results, with the points kept.
    const done = start({ players: 3, resume: { round: ROUNDS + 1, points: { p1: 4, p2: 6, p3: 4 }, dunks: { p1: 2, p2: 0, p3: 1 }, saves: { p1: 0, p2: 0, p3: 3 } } });
    await settle();
    expect(done.session.state).toBe('ended');
    const outcome = done.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([['p2'], ['p1'], ['p3']]);
    expect(outcome.result.awards).toEqual([
      { playerId: 'p1', title: 'Most dunks', value: '2' },
      { playerId: 'p3', title: 'Close calls', value: '3' },
    ]);
  });

  it('plays three rounds with the fewest players, then ranks by points', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => {
      holdOut(t, 'p1');
      return t.session.state === 'ended';
    }, 400_000);
    await settle();
    expect(t.hud.interstitials).toEqual(Array.from({ length: ROUNDS - 1 }, (_, i) => `Round ${i + 2}`));
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p1'], ['p2']]);
  });

  it('plays a whole game with twelve boats in a melee, with awards only when earned', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `p${i + 1}`);
    const t = start({ players: 12 });
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      ids.forEach((id, i) => {
        const a = (frame / 50 + i) * 1.7;
        if (frame % 10 === i % 10) t.link.axis(id, 'steer', Math.cos(a), Math.sin(a));
        if (frame % 40 === i) boost(t, id);
      });
      return t.session.state === 'ended';
    }, 500_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements.flat().sort()).toEqual([...ids].sort());
    for (const award of outcome.result.awards ?? []) expect(Number(award.value)).toBeGreaterThan(0);
    expect(t.sfx).toContain('hit');
    expect(t.sfx).toContain('round-end');
  });

  it('takes a kicked player out at once, and the last boat afloat wins', async () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p3');
    t.run(100);
    expect(boatOf(t, 'p3')).toBeUndefined();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p2']);
    expect(t.screen('p1')!.template).toBe('gamepad');
    t.link.remove('p2');
    t.run(100);
    expect(t.session.state).toBe('ended');
  });

  it('ends the round when a kick leaves one boat afloat', async () => {
    const t = start({ players: 3 });
    await t.runUntil(() => {
      holdOut(t, 'p1');
      holdOut(t, 'p2');
      return status(t, 'p3').title === 'Out';
    }, 30_000);
    t.link.remove('p2');
    t.run(100);
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win', score: 1 });
    expect(t.hud.banners.at(-1)).toBe('P1 wins');
    expect(t.session.state).toBe('running');
  });

  it('anchors a boat whose phone has gone, drawn asleep, and lifts the anchor when it is back', () => {
    const t = start({ players: 2 });
    // Both hold out meanwhile, so the round goes on (a phone that has gone reads zero).
    const run = (ms: number): void => {
      for (let i = 0; i < ms / STEP; i++) {
        holdOut(t, 'p1');
        holdOut(t, 'p2');
        t.run(STEP);
      }
    };
    run(2500);
    t.link.disconnect('p2');
    run(1000);
    const at = boatOf(t, 'p2')!;
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    run(5000);
    const later = boatOf(t, 'p2')!;
    expect(Math.hypot(later.x - at.x, later.y - at.y)).toBeLessThan(1);
    t.link.reconnect('p2');
    run(2000);
    const moved = boatOf(t, 'p2')!;
    expect(Math.hypot(moved.x - later.x, moved.y - later.y)).toBeGreaterThan(5);
    expect(t.avatarOf('p2')!.options.expression).not.toBe('asleep');
  });
});
