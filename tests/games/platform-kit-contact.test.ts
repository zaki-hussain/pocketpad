// The platform kit's body-to-body contact, headless: the four contact modes,
// the contact hook, standing on and riding other bodies, and pushable boxes.

import { describe, expect, it } from 'vitest';

import {
  BODY_SIZE,
  TILE,
  addBody,
  addBox,
  addPlatform,
  createWorld,
  makeTileset,
  parseLevel,
  requestJump,
  saveWorld,
  stepWorld,
  tuned,
} from '../../client/src/games/_platform-kit/index.ts';
import type { Body, ContactMode, World, WorldEvent, WorldOptions } from '../../client/src/games/_platform-kit/index.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';

const T = TILE;
const FLOOR = 9 * T;

const ROOM = [
  '##############################',
  ...Array.from({ length: 8 }, () => '#............................#'),
  '##############################',
];

function worldOf(options: WorldOptions = {}, grid: string[] = ROOM): World {
  return createWorld(parseLevel({ grid }, makeTileset()), options);
}

function run(world: World, ms: number, each?: (step: number) => void): WorldEvent[] {
  const events: WorldEvent[] = [];
  for (let i = 0; i < Math.round(ms / STEP_MS); i += 1) {
    each?.(i);
    events.push(...stepWorld(world, STEP_MS));
  }
  return events;
}

/** A player standing on the floor at x. */
function player(world: World, id: string, x: number, extra: Partial<Parameters<typeof addBody>[1]> = {}): Body {
  return addBody(world, { id, x, y: FLOOR - BODY_SIZE / 2, ...extra });
}

/** A box standing on the floor at x. */
function box(world: World, id: string, x: number, extra: Partial<Parameters<typeof addBox>[1]> = {}): Body {
  return addBox(world, { id, x, y: FLOOR - T / 2, ...extra });
}

describe('platform kit body contact', () => {
  it('blocks solid bodies from the side', () => {
    const world = worldOf({ tuning: { bodyContact: 'solid' } });
    const a = player(world, 'a', 5 * T);
    const b = player(world, 'b', 10 * T);
    run(world, 2000, () => (a.move = 1));
    expect(a.x + a.w / 2).toBeCloseTo(b.x - b.w / 2, 6);
    expect(a.wall).toBe(1);
    expect(a.touches.some((t) => t.what === 'body' && t.id === 'b' && t.side === 'right')).toBe(true);
    // Players are not pushable: b has not moved.
    expect(b.x).toBe(10 * T);
  });

  for (const mode of ['solid', 'stand'] as ContactMode[]) {
    it(`lets a ${mode} body land on another and ride it, grounded every step`, () => {
      const world = worldOf({ tuning: { bodyContact: mode } });
      const bottom = player(world, 'bottom', 5 * T);
      const top = addBody(world, { id: 'top', x: 5 * T, y: FLOOR - BODY_SIZE * 3 });
      const events = run(world, 800);
      const land = events.find((e) => e.type === 'land' && e.body === 'top');
      expect(land).toMatchObject({ on: 'body', id: 'bottom' });
      expect(top.supportId).toBe('bottom');
      expect(top.y + top.h / 2).toBeCloseTo(bottom.y - bottom.h / 2, 6);
      let air = 0;
      run(world, 1500, () => {
        bottom.move = 1;
        if (!top.ground) air += 1;
      });
      expect(air).toBe(0);
      expect(top.x).toBeCloseTo(bottom.x, 6);
      // The rider jumps off and lands on the floor.
      top.move = 1;
      requestJump(top);
      top.jumpHeld = true;
      run(world, 1500, () => (top.move = 1));
      expect(top.support).toBe('tile');
    });
  }

  it('lets stand bodies through each other sideways, drifting apart', () => {
    const world = worldOf({ tuning: { bodyContact: 'stand' } });
    const a = player(world, 'a', 5 * T);
    const b = player(world, 'b', 5 * T + 10);
    run(world, 1000);
    expect(b.x - a.x).toBeGreaterThanOrEqual(BODY_SIZE - 1e-6);
    expect(a.x).toBeLessThan(5 * T);
    expect(b.x).toBeGreaterThan(5 * T + 10);
  });

  it('pushes soft bodies apart gently, and they never stand on each other', () => {
    const world = worldOf({ tuning: { bodyContact: 'soft' } });
    const a = player(world, 'a', 5 * T);
    const b = player(world, 'b', 5 * T + 4);
    stepWorld(world, STEP_MS);
    const gap = b.x - a.x;
    expect(gap).toBeGreaterThan(4);
    expect(gap).toBeLessThan(4 + tuned(world, a, 'softPush') * (STEP_MS / 1000) * 2 + 1e-6);
    run(world, 1000);
    expect(b.x - a.x).toBeGreaterThanOrEqual(BODY_SIZE - 1e-6);
    const c = addBody(world, { id: 'c', x: a.x, y: FLOOR - BODY_SIZE * 3 });
    run(world, 800);
    expect(c.support).toBe('tile');
  });

  it('asks the contact hook per pair: team-mates solid, rivals pass through', () => {
    const world = worldOf({ hooks: { contact: (a, b) => (a.tag === b.tag ? 'solid' : 'none') } });
    const red1 = player(world, 'r1', 5 * T, { tag: 'red' });
    player(world, 'r2', 10 * T, { tag: 'red' });
    const blue = player(world, 'b1', 12 * T, { tag: 'blue' });
    run(world, 2000, () => (red1.move = 1));
    expect(red1.x + red1.w / 2).toBeCloseTo(10 * T - BODY_SIZE / 2, 6);
    run(world, 2000, () => (blue.move = -1));
    expect(blue.x).toBeLessThan(5 * T);
  });

  it('puts overlapping solid bodies apart at once, the shortest way', () => {
    const world = worldOf({ tuning: { bodyContact: 'solid' } });
    const a = player(world, 'a', 5 * T);
    const b = player(world, 'b', 5 * T + 20);
    stepWorld(world, STEP_MS);
    expect(b.x - a.x).toBeCloseTo(BODY_SIZE, 3);
    expect((a.x + b.x) / 2).toBeCloseTo(5 * T + 10, 3);
  });

  it('carries a stack of riders on a lift', () => {
    const world = worldOf({ tuning: { bodyContact: 'solid' } });
    const lift = addPlatform(world, { id: 'lift', x: 4 * T, y: 8 * T, w: 2 * T, h: T / 2, path: [{ x: 0, y: -4 * T }], speed: 150, waitMs: 0 });
    const low = addBody(world, { id: 'low', x: 5 * T, y: lift.y - BODY_SIZE / 2 });
    const high = addBody(world, { id: 'high', x: 5 * T, y: lift.y - BODY_SIZE * 1.5 });
    run(world, 200);
    let air = 0;
    run(world, 3000, () => {
      if (!low.ground || !high.ground) air += 1;
    });
    expect(air).toBe(0);
    expect(low.y + low.h / 2).toBeCloseTo(lift.y, 6);
    expect(high.y + high.h / 2).toBeCloseTo(low.y - low.h / 2, 6);
  });
});

describe('platform kit boxes', () => {
  it('is pushed along at the push speed, slower when heavier', () => {
    const speedFor = (mass: number): number => {
      const world = worldOf();
      const p = player(world, 'p', 3 * T);
      const b = box(world, 'b', 6 * T, { mass });
      run(world, 1000, () => (p.move = 1));
      const x0 = b.x;
      run(world, 1000, () => (p.move = 1));
      expect(p.x + p.w / 2).toBeCloseTo(b.x - b.w / 2, 6);
      expect(b.ground).toBe(true);
      return b.x - x0;
    };
    const light = speedFor(1);
    expect(light).toBeCloseTo(170, 0);
    expect(speedFor(2)).toBeCloseTo(light / 2, 0);
  });

  it('stops at a wall, and lets canPush say no', () => {
    const world = worldOf();
    const p = player(world, 'p', 20 * T);
    const b = box(world, 'b', 26 * T);
    run(world, 4000, () => (p.move = 1));
    expect(b.x + b.w / 2).toBeCloseTo(29 * T, 6);
    expect(p.x + p.w / 2).toBeCloseTo(28 * T, 6);
    expect(p.vx).toBe(0);

    const picky = worldOf({ hooks: { canPush: (body) => body.tag === 'heavy' } });
    const light = player(picky, 'light', 3 * T, { tag: 'light' });
    const heavy = player(picky, 'heavy', 12 * T, { tag: 'heavy' });
    const crate = box(picky, 'crate', 6 * T);
    run(picky, 1000, () => (light.move = 1));
    expect(crate.x).toBe(6 * T);
    expect(light.x + light.w / 2).toBeCloseTo(5.5 * T, 6);
    light.active = false;
    run(picky, 2000, () => (heavy.move = -1));
    expect(crate.x).toBeLessThan(5 * T);
  });

  it('pushes a row of boxes, and carries what stands on a box', () => {
    const grid = [...ROOM];
    grid[8] = '#...................#........#';
    const world = worldOf({ tuning: { bodyContact: 'solid' } }, grid);
    const p = player(world, 'p', 3 * T);
    const a = box(world, 'a', 6 * T);
    const b = box(world, 'b', 7 * T);
    const rider = addBody(world, { id: 'rider', x: 7 * T, y: FLOOR - T - BODY_SIZE / 2 });
    run(world, 300);
    expect(rider.supportId).toBe('b');
    const r0 = rider.x - b.x;
    run(world, 1500, () => (p.move = 1));
    expect(b.x).toBeGreaterThan(7 * T + 100);
    expect(a.x + a.w / 2).toBeCloseTo(b.x - b.w / 2, 6);
    expect(rider.x - b.x).toBeCloseTo(r0, 6);
    // Up against the block on the floor, the whole row stops.
    run(world, 6000, () => (p.move = 1));
    expect(b.x + b.w / 2).toBeCloseTo(20 * T, 6);
  });

  it('falls off a ledge when pushed over it, and can be stood on and jumped from', () => {
    const grid = [
      '##############################',
      ...Array.from({ length: 5 }, () => '#............................#'),
      '##########...................#',
      '#............................#',
      '#............................#',
      '##############################',
    ];
    const world = worldOf({}, grid);
    const p = addBody(world, { id: 'p', x: 3 * T, y: 6 * T - BODY_SIZE / 2 });
    const b = addBox(world, { id: 'b', x: 8 * T, y: 5.5 * T });
    run(world, 3000, () => (p.move = 1));
    expect(b.y + b.h / 2).toBeCloseTo(FLOOR, 6);
    expect(b.x - b.w / 2).toBeGreaterThanOrEqual(10 * T - 1e-6);
    // Land on it.
    const q = addBody(world, { id: 'q', x: b.x, y: 3 * T });
    run(world, 1000);
    expect(q.supportId).toBe('b');
    requestJump(q);
    q.jumpHeld = true;
    expect(run(world, 100).some((e) => e.type === 'jump' && e.body === 'q')).toBe(true);
  });

  it('is a ceiling to a jump from below, not lifted', () => {
    const world = worldOf();
    const p = player(world, 'p', 5 * T);
    const b = addBox(world, { id: 'b', x: 5 * T, y: 6.5 * T });
    b.pinned = true;
    requestJump(p);
    p.jumpHeld = true;
    const events = run(world, 600);
    expect(b.y).toBe(6.5 * T);
    expect(events.some((e) => e.type === 'bump' && e.body === 'p')).toBe(true);
  });

  it('is pushed by a mover, and stops the mover at a wall', () => {
    const world = worldOf();
    const mover = addPlatform(world, { id: 'm', x: 2 * T, y: 8 * T, w: T, h: T, path: [{ x: 26 * T, y: 0 }], speed: 400, waitMs: 0 });
    const b = box(world, 'b', 6 * T);
    const c = box(world, 'c', 7 * T);
    run(world, 6000);
    expect(c.x + c.w / 2).toBeCloseTo(29 * T, 6);
    expect(b.x + b.w / 2).toBeCloseTo(c.x - c.w / 2, 6);
    expect(mover.x + mover.w).toBeCloseTo(b.x - b.w / 2, 6);
    expect(mover.blocked).toBe(true);
  });

  it('bounces a bouncy ball off a body it lands on', () => {
    const world = worldOf();
    box(world, 'b', 5 * T);
    const ball = addBody(world, { id: 'ball', x: 5 * T, y: 2 * T, tune: { bounce: 0.6 } });
    const events = run(world, 1500);
    const lands = events.filter((e) => e.type === 'land' && e.body === 'ball');
    expect(lands[0]).toMatchObject({ on: 'body', id: 'b' });
    expect(lands.length).toBeGreaterThan(1);
  });

  it('stays deterministic with bodies pushing and riding each other', () => {
    const play = (): string => {
      const world = worldOf({ tuning: { bodyContact: 'solid' }, seed: 4 });
      const a = player(world, 'a', 3 * T);
      const c = player(world, 'c', 15 * T);
      box(world, 'b1', 8 * T);
      box(world, 'b2', 12 * T, { mass: 2 });
      run(world, 5000, (i) => {
        a.move = Math.sin(i * 0.02);
        c.move = -Math.sin(i * 0.013);
        if (i % 47 === 0) requestJump(a);
        if (i % 61 === 0) requestJump(c);
        a.jumpHeld = true;
        c.jumpHeld = i % 61 < 10;
      });
      return JSON.stringify(saveWorld(world));
    };
    expect(play()).toBe(play());
  });
});
