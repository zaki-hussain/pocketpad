// The platform kit's movers, headless: routes and targets, carrying riders on
// either face, pushing, stopping or crushing, attached bodies, hazard movers.

import { describe, expect, it } from 'vitest';

import {
  BODY_SIZE,
  TILE,
  addBody,
  addBox,
  addPlatform,
  aimPlatform,
  createWorld,
  flipGravity,
  getPlatform,
  makeTileset,
  overlapsSolid,
  parseLevel,
  requestJump,
  saveWorld,
  sendPlatform,
  stepWorld,
} from '../../client/src/games/_platform-kit/index.ts';
import type { Body, Platform, World, WorldEvent } from '../../client/src/games/_platform-kit/index.ts';
import { SAMPLE_LEVEL, SAMPLE_TILES } from '../../client/src/games/_platform-kit/levels/sample.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';

const T = TILE;

const ROOM = [
  '##############################',
  ...Array.from({ length: 12 }, () => '#............................#'),
  '##############################',
];

function worldOf(grid: string[] = ROOM): World {
  return createWorld(parseLevel({ grid }, makeTileset()));
}

function run(world: World, ms: number, each?: (step: number) => void): WorldEvent[] {
  const events: WorldEvent[] = [];
  for (let i = 0; i < Math.round(ms / STEP_MS); i += 1) {
    each?.(i);
    events.push(...stepWorld(world, STEP_MS));
  }
  return events;
}

/** A body standing on a platform's top, at a share of its width. */
function onTop(world: World, id: string, p: Platform, at = 0.5): Body {
  return addBody(world, { id, x: p.x + p.w * at, y: p.y - BODY_SIZE / 2 });
}

describe('platform kit movers', () => {
  it('travels its stops and back, resting at each', () => {
    const world = worldOf();
    const p = addPlatform(world, { id: 'p', x: 4 * T, y: 8 * T, w: 2 * T, h: T / 2, path: [{ x: 4 * T, y: 0 }], speed: 200, waitMs: 500 });
    const xs: number[] = [];
    run(world, 3200, () => xs.push(p.x));
    expect(Math.max(...xs)).toBeCloseTo(8 * T, 6);
    expect(Math.min(...xs)).toBeCloseTo(4 * T, 6);
    // It rests at the far stop for about waitMs.
    const resting = xs.filter((x) => Math.abs(x - 8 * T) < 1e-9).length * STEP_MS;
    expect(resting).toBeGreaterThan(450);
    expect(resting).toBeLessThan(600);
    // It is back at the start, and never went past its stops.
    expect(xs.every((x) => x >= 4 * T - 1e-9 && x <= 8 * T + 1e-9)).toBe(true);
  });

  it('loops round its stops when asked, and goes where it is sent', () => {
    const world = worldOf();
    const p = addPlatform(world, { id: 'p', x: 4 * T, y: 4 * T, w: T, h: T, path: [{ x: 2 * T, y: 0 }, { x: 2 * T, y: 2 * T }], loop: true, waitMs: 0, speed: 400 });
    const seen: number[] = [];
    run(world, 3000, () => {
      if (p.wait === 0 && !seen.includes(p.next)) seen.push(p.next);
      if (p.next === 0 && seen.length === 3 && seen[seen.length - 1] !== 0) seen.push(0);
    });
    expect(seen.slice(0, 3)).toEqual([1, 2, 0]);

    const lift = addPlatform(world, { id: 'lift', x: 20 * T, y: 10 * T, w: 2 * T, h: T / 2, path: [{ x: 0, y: -6 * T }], running: false });
    run(world, 500);
    expect(lift.y).toBe(10 * T);
    sendPlatform(lift, 1);
    run(world, 6000);
    expect(lift.y).toBe(4 * T);
    sendPlatform(lift, 0);
    run(world, 6000);
    expect(lift.y).toBe(10 * T);
    aimPlatform(lift, 22 * T, 9 * T);
    run(world, 2000);
    expect([lift.x, lift.y]).toEqual([22 * T, 9 * T]);
    expect([lift.vx, lift.vy]).toEqual([0, 0]);
    expect(getPlatform(world, 'lift')).toBe(lift);
  });

  it('carries a rider sideways with no jitter, and the rider keeps its speed when it jumps off', () => {
    const world = worldOf();
    const p = addPlatform(world, { id: 'p', x: 4 * T, y: 8 * T, w: 3 * T, h: T / 2, path: [{ x: 10 * T, y: 0 }], speed: 300, waitMs: 0 });
    const b = onTop(world, 'b', p);
    b.tune = { airDecel: 0 };
    run(world, 100);
    const offset = b.x - p.x;
    let ground = 0;
    let steps = 0;
    run(world, 1500, () => {
      steps += 1;
      if (b.ground) ground += 1;
    });
    expect(ground).toBe(steps);
    expect(b.x - p.x).toBeCloseTo(offset, 6);
    expect(b.y + b.h / 2).toBeCloseTo(p.y, 6);
    expect(b.support).toBe('platform');
    expect(b.supportId).toBe('p');
    requestJump(b);
    b.jumpHeld = true;
    run(world, 50);
    expect(b.vx).toBeCloseTo(300, 6);
  });

  it('carries a rider up and down a lift, grounded every step', () => {
    const world = worldOf();
    const p = addPlatform(world, { id: 'lift', x: 10 * T, y: 11 * T, w: 2 * T, h: T / 2, path: [{ x: 0, y: -8 * T }], speed: 250, waitMs: 200 });
    const b = onTop(world, 'b', p);
    run(world, 50);
    let air = 0;
    const events = run(world, 9000, () => {
      if (!b.ground) air += 1;
      expect(b.y + b.h / 2).toBeCloseTo(p.y, 6);
    });
    expect(air).toBe(0);
    expect(events.filter((e) => e.type === 'land')).toEqual([]);
  });

  it('carries an upside-down rider on its underside', () => {
    const world = worldOf();
    const p = addPlatform(world, { id: 'p', x: 8 * T, y: 3 * T, w: 3 * T, h: T / 2, path: [{ x: 0, y: 5 * T }], speed: 200, waitMs: 0 });
    const b = addBody(world, { id: 'b', x: 9.5 * T, y: p.y + p.h + BODY_SIZE / 2 + 20, gravity: 'up' });
    run(world, 200);
    expect(b.ground).toBe(true);
    expect(b.supportId).toBe('p');
    let air = 0;
    run(world, 4000, () => {
      if (!b.ground) air += 1;
    });
    expect(air).toBe(0);
    expect(b.y - b.h / 2).toBeCloseTo(p.y + p.h, 6);
    // Flipped back, it drops off.
    flipGravity(b);
    run(world, 300);
    expect(b.supportId).toBe(null);
  });

  it('pushes a body along the floor, and waits where the body can go no further', () => {
    const world = worldOf();
    const p = addPlatform(world, { id: 'p', x: 3 * T, y: 12 * T, w: T, h: T, path: [{ x: 25 * T, y: 0 }], speed: 600, waitMs: 0 });
    const b = addBody(world, { id: 'b', x: 6 * T, y: 13 * T - BODY_SIZE / 2 });
    run(world, 3000);
    // Pushed to the far wall, where the mover waits for it.
    expect(b.x + b.w / 2).toBeCloseTo(29 * T, 6);
    expect(p.x + p.w).toBeCloseTo(b.x - b.w / 2, 6);
    expect(p.blocked).toBe(true);
    expect(overlapsSolid(world, b)).toBe(false);
  });

  it('stops a lift under a rider pinned against the ceiling, or crushes it', () => {
    const lift = (onBlock: 'stop' | 'crush'): { world: World; p: Platform; b: Body; events: WorldEvent[] } => {
      const world = worldOf(['#######', '#.....#', '#.....#', '#.....#', '#.....#', '#.....#', '#######']);
      const p = addPlatform(world, { id: 'p', x: 2 * T, y: 5 * T, w: 3 * T, h: T / 2, path: [{ x: 0, y: -4 * T }], speed: 200, onBlock });
      const b = onTop(world, 'b', p);
      const events = run(world, 3000);
      return { world, p, b, events };
    };
    const stop = lift('stop');
    expect(stop.b.y - stop.b.h / 2).toBeCloseTo(T, 6);
    expect(stop.p.y).toBeCloseTo(T + BODY_SIZE, 6);
    expect(stop.events.some((e) => e.type === 'crush')).toBe(false);
    const crush = lift('crush');
    expect(crush.events).toContainEqual({ type: 'crush', body: 'b', by: 'p' });
  });

  it('jumps up through a one-way mover, lands on it, rides it, and drops through', () => {
    const world = worldOf();
    const p = addPlatform(world, { id: 'p', x: 9 * T, y: 10.5 * T, w: 3 * T, h: T / 2, path: [{ x: 0, y: -2 * T }], kind: 'oneway', speed: 60, waitMs: 0 });
    const b = addBody(world, { id: 'b', x: 10.5 * T, y: 13 * T - BODY_SIZE / 2 });
    run(world, 100);
    requestJump(b);
    b.jumpHeld = true;
    run(world, 900);
    expect(b.supportId).toBe('p');
    let air = 0;
    run(world, 2000, () => {
      if (!b.ground) air += 1;
    });
    expect(air).toBe(0);
    b.drop = true;
    run(world, 1200);
    expect(b.y + b.h / 2).toBeCloseTo(13 * T, 6);
  });

  it('moves attached bodies with it exactly, and passes through bodies when not solid', () => {
    const world = worldOf();
    const p = addPlatform(world, { id: 'wire', x: 4 * T, y: 3 * T, w: 20, h: 20, path: [{ x: 8 * T, y: 0 }], kind: 'none', look: 'none', speed: 200, waitMs: 0 });
    const hook = addBody(world, { id: 'hook', x: p.x + 10, y: p.y + 10, kind: 'other' });
    hook.pinned = true;
    hook.attachedTo = 'wire';
    const stander = addBody(world, { id: 's', x: 8 * T, y: 3 * T });
    stander.pinned = true;
    run(world, 1500, () => {
      expect(hook.x - p.x).toBeCloseTo(10, 6);
    });
    expect(stander.x).toBe(8 * T);
  });

  it('hurts on touch as a hazard mover', () => {
    const world = worldOf();
    addPlatform(world, { id: 'jelly', x: 2 * T, y: 13 * T - 40, w: 40, h: 40, path: [{ x: 10 * T, y: 0 }], kind: 'none', hazard: true, speed: 300 });
    addBody(world, { id: 'b', x: 8 * T, y: 13 * T - BODY_SIZE / 2 });
    const hits = run(world, 2000).filter((e) => e.type === 'hazard');
    expect(hits[0]).toEqual({ type: 'hazard', body: 'b', cell: null, zone: null, platform: 'jelly' });
  });

  it('builds crushing movers from level data', () => {
    const level = parseLevel({ grid: ['#####', '#.PP#', '#####'], legend: { P: { thing: 'platform', merge: true, props: { onBlock: 'crush', path: '0,0' } } } }, makeTileset());
    expect(createWorld(level).state.platforms[0]!.onBlock).toBe('crush');
  });

  it('lifts a box and a rider standing on the sample level lift, and saves mid-ride', () => {
    const level = parseLevel(SAMPLE_LEVEL, makeTileset(SAMPLE_TILES));
    const world = createWorld(level, { seed: 2 });
    const lift = getPlatform(world, 'platform1')!;
    const box = addBox(world, { id: 'crate', x: lift.x + T / 2, y: lift.y - T / 2 });
    const b = onTop(world, 'p1', lift, 0.8);
    run(world, 2000);
    expect(lift.y).toBeLessThan(10 * T);
    expect(box.y + box.h / 2).toBeCloseTo(lift.y, 6);
    expect(b.y + b.h / 2).toBeCloseTo(lift.y, 6);
    const copy = createWorld(level, { state: saveWorld(world) });
    run(world, 1500);
    run(copy, 1500);
    expect(JSON.stringify(saveWorld(copy))).toBe(JSON.stringify(saveWorld(world)));
  });
});
