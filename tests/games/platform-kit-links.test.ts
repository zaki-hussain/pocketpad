// The platform kit's links, headless: ropes, rods and springs, limits and
// snapping, pinned anchors, points riding movers, and many bodies pulling.

import { describe, expect, it } from 'vitest';

import {
  BODY_SIZE,
  TILE,
  addBody,
  addForce,
  addLink,
  addPlatform,
  createWorld,
  getLink,
  linkDistance,
  linkEnd,
  makeTileset,
  overlapsSolid,
  parseLevel,
  removeBody,
  removeLink,
  saveWorld,
  stepWorld,
} from '../../client/src/games/_platform-kit/index.ts';
import type { Body, Link, World, WorldEvent, WorldOptions } from '../../client/src/games/_platform-kit/index.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';

const T = TILE;

const HALL = [
  '##############################',
  ...Array.from({ length: 18 }, () => '#............................#'),
  '##############################',
];

function worldOf(options: WorldOptions = {}, grid: string[] = HALL): World {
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

const finite = (b: Body): boolean => [b.x, b.y, b.vx, b.vy].every(Number.isFinite);

describe('platform kit links', () => {
  it('swings on a rope: never longer than the rope, and back up nearly as high', () => {
    const world = worldOf();
    const ax = 15 * T;
    const ay = 3 * T;
    const b = addBody(world, { id: 'b', x: ax - 5 * T, y: ay, tune: { airDecel: 0 } });
    const rope = addLink(world, { id: 'rope', a: 'b', x: ax, y: ay });
    expect(rope.length).toBeCloseTo(5 * T, 9);
    let longest = 0;
    let lowest = 0;
    let rightTop = Infinity;
    run(world, 2600, () => {
      longest = Math.max(longest, linkDistance(world, rope));
      lowest = Math.max(lowest, b.y);
      if (b.x > ax) rightTop = Math.min(rightTop, b.y);
    });
    expect(longest).toBeLessThan(5 * T + 1);
    expect(lowest).toBeGreaterThan(ay + 5 * T - 1);
    // It swings up the far side to within a twentieth of the drop.
    expect(rightTop).toBeLessThan(ay + 0.05 * 5 * T);
    expect(finite(b)).toBe(true);
    expect(b.tethered).toBe(true);
  });

  it('keeps swinging swing after swing, with no air braking while tethered', () => {
    const world = worldOf();
    const b = addBody(world, { id: 'b', x: 11 * T, y: 3 * T });
    addLink(world, { id: 'rope', a: 'b', x: 15 * T, y: 3 * T });
    run(world, 8000);
    let top = Infinity;
    run(world, 3000, () => (top = Math.min(top, b.y)));
    expect(top).toBeLessThan(3 * T + 0.1 * 4 * T);
  });

  it('reels a body in as its length shortens', () => {
    const world = worldOf();
    const b = addBody(world, { id: 'b', x: 15 * T, y: 9 * T });
    const rope = addLink(world, { id: 'rope', a: 'b', x: 15 * T, y: 2 * T });
    run(world, 500);
    run(world, 1500, () => (rope.length = Math.max(2 * T, rope.length - 300 * (STEP_MS / 1000))));
    run(world, 500);
    expect(b.y).toBeCloseTo(4 * T, 0);
    expect(Math.abs(b.x - 15 * T)).toBeLessThan(1e-6);
  });

  it('lets a rope go slack, and a body let go flies on with its speed', () => {
    const world = worldOf();
    const b = addBody(world, { id: 'b', x: 15 * T, y: 4 * T });
    addLink(world, { id: 'rope', a: 'b', x: 15 * T, y: 2 * T, length: 4 * T });
    run(world, 200);
    // Slack: it falls freely at first.
    expect(b.vy).toBeGreaterThan(400);
    run(world, 1000);
    expect(b.y).toBeCloseTo(6 * T, 0);
    expect(Math.abs(b.vy)).toBeLessThan(1);
    // A sideways shove, then let go mid-swing.
    b.vx = 600;
    run(world, 100);
    const vx = b.vx;
    removeLink(world, 'rope');
    expect(getLink(world, 'rope')).toBeUndefined();
    run(world, 50);
    expect(Math.abs(b.vx - vx)).toBeLessThan(80);
  });

  it('holds a rod at its length both ways', () => {
    const world = worldOf({ tuning: { gravity: 0 } });
    const b = addBody(world, { id: 'b', x: 10 * T, y: 8 * T, control: 'free' });
    const rod = addLink(world, { id: 'rod', a: 'b', x: 13 * T, y: 8 * T, mode: 'rod' });
    run(world, 500, () => addForce(b, 3000, 0));
    expect(linkDistance(world, rod)).toBeCloseTo(3 * T, 0);
    run(world, 500, () => addForce(b, -3000, 0));
    expect(linkDistance(world, rod)).toBeCloseTo(3 * T, 0);
  });

  it('stretches a spring under a load as documented, settles, and bounces back', () => {
    for (const [stiffness, about] of [
      [undefined, 26],
      [0.1, 7],
      [0.01, 80],
    ] as const) {
      const world = worldOf();
      const b = addBody(world, { id: 'b', x: 15 * T, y: 5 * T });
      const spring = addLink(world, { id: 's', a: 'b', x: 15 * T, y: 2 * T, mode: 'spring', ...(stiffness ? { stiffness } : {}) });
      let deepest = 0;
      run(world, 4000, () => (deepest = Math.max(deepest, linkDistance(world, spring) - 3 * T)));
      const stretch = linkDistance(world, spring) - 3 * T;
      expect(stretch).toBeGreaterThan(about * 0.8);
      expect(stretch).toBeLessThan(about * 1.2);
      // It overshot on the way: springy, not stiff.
      expect(deepest).toBeGreaterThan(stretch * 1.15);
      expect(Math.abs(b.vy)).toBeLessThan(2);
      expect(Math.abs(b.y - 5 * T - stretch)).toBeLessThan(1);
    }

    const soft = worldOf();
    const c = addBody(soft, { id: 'c', x: 15 * T, y: 5 * T });
    const limited = addLink(soft, { id: 'r', a: 'c', x: 15 * T, y: 2 * T, stiffness: 0.05, limit: 3.5 * T });
    let longest = 0;
    run(soft, 3000, (i) => {
      if (i < 60) addForce(c, 0, 20000);
      longest = Math.max(longest, linkDistance(soft, limited));
    });
    expect(longest).toBeLessThan(3.5 * T + 1);
    expect(longest).toBeGreaterThan(3.4 * T);
  });

  it('snaps past breakAt', () => {
    const world = worldOf();
    const b = addBody(world, { id: 'b', x: 15 * T, y: 5 * T });
    addLink(world, { id: 'thread', a: 'b', x: 15 * T, y: 2 * T, stiffness: 0.01, breakAt: 3.5 * T });
    const events = run(world, 2000);
    expect(events).toContainEqual({ type: 'snap', link: 'thread' });
    expect(world.state.links).toEqual([]);
    expect(b.y + b.h / 2).toBeCloseTo(19 * T, 6);
  });

  it('holds a chain of four hanging from a pinned player, settled and straight', () => {
    const world = worldOf();
    const top = addBody(world, { id: 'p0', x: 15 * T, y: 2 * T });
    top.pinned = true;
    const chain: Body[] = [top];
    const links: Link[] = [];
    for (let i = 1; i <= 4; i += 1) {
      chain.push(addBody(world, { id: `p${i}`, x: 15 * T, y: 2 * T + i * T }));
      links.push(addLink(world, { id: `l${i}`, a: `p${i - 1}`, b: `p${i}`, length: 1.5 * T }));
    }
    run(world, 3000);
    const settled = chain.map((b) => b.y);
    run(world, 1000);
    for (const b of chain) expect(finite(b)).toBe(true);
    chain.forEach((b, i) => expect(Math.abs(b.y - settled[i]!)).toBeLessThan(0.5));
    for (const l of links) expect(linkDistance(world, l)).toBeLessThan(1.5 * T + 2);
    for (const b of chain) expect(Math.abs(b.x - 15 * T)).toBeLessThan(0.5);
    expect(chain[4]!.y).toBeCloseTo(2 * T + 4 * 1.5 * T, -1);
    expect(top.x).toBe(15 * T);
    expect(top.y).toBe(2 * T);
  });

  it('stays stable with four bodies pulling hard on one anchor at once', () => {
    const world = worldOf({ tuning: { gravity: 0 } });
    const anchor = addBody(world, { id: 'anchor', x: 15 * T, y: 9 * T, control: 'free', mass: 4 });
    const pulls = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0.6, -0.8],
    ] as const;
    const pullers = pulls.map(([px, py], i) => {
      const b = addBody(world, { id: `p${i}`, x: 15 * T + px * 2 * T, y: 9 * T + py * 2 * T, control: 'free' });
      addLink(world, { id: `l${i}`, a: `p${i}`, b: 'anchor', length: 2.5 * T, stiffness: 0.4, limit: 3 * T });
      return b;
    });
    let worst = 0;
    run(world, 5000, (i) => {
      pullers.forEach((b, k) => {
        const [px, py] = pulls[k]!;
        const wobble = 1 + 0.5 * Math.sin(i * 0.1 + k);
        addForce(b, px * 4000 * wobble, py * 4000 * wobble);
      });
      for (const l of world.state.links) worst = Math.max(worst, linkDistance(world, l));
    });
    expect(worst).toBeLessThan(3 * T + 1);
    for (const b of [anchor, ...pullers]) expect(finite(b)).toBe(true);
    expect(Math.hypot(anchor.vx, anchor.vy)).toBeLessThan(400);
  });

  it('ties to a point riding a mover', () => {
    const world = worldOf();
    const p = addPlatform(world, { id: 'trolley', x: 5 * T, y: 2 * T, w: T, h: 20, path: [{ x: 15 * T, y: 0 }], speed: 200, waitMs: 0, kind: 'none' });
    const b = addBody(world, { id: 'b', x: 5.5 * T, y: 5 * T });
    const rope = addLink(world, { id: 'rope', a: 'b', on: 'trolley', x: T / 2, y: 10, length: 3 * T });
    run(world, 3000);
    const end = linkEnd(world, rope)!;
    expect(end.x).toBeCloseTo(p.x + T / 2, 9);
    expect(linkDistance(world, rope)).toBeLessThan(3 * T + 1);
    expect(b.x).toBeGreaterThan(10 * T);
  });

  it('never drags a body into a wall', () => {
    const grid = [...HALL];
    for (let r = 1; r < 19; r += 1) grid[r] = '#' + '.'.repeat(12) + '#' + '.'.repeat(15) + '#';
    const world = worldOf({}, grid);
    const b = addBody(world, { id: 'b', x: 10 * T, y: 10 * T });
    addLink(world, { id: 'rope', a: 'b', x: 20 * T, y: 10 * T, length: T });
    run(world, 2000);
    expect(overlapsSolid(world, b)).toBe(false);
    expect(b.x + b.w / 2).toBeLessThanOrEqual(13 * T + 1e-6);
    expect(finite(b)).toBe(true);
  });

  it('lets a pinned player on a ledge hold a team-mate hanging below it', () => {
    const grid = [...HALL];
    for (let r = 10; r < 19; r += 1) grid[r] = '#' + '#'.repeat(10) + '.'.repeat(18) + '#';
    const world = worldOf({}, grid);
    const holder = addBody(world, { id: 'holder', x: 10.5 * T, y: 10 * T - BODY_SIZE / 2 });
    const hanger = addBody(world, { id: 'hanger', x: 12 * T, y: 10 * T - BODY_SIZE / 2 });
    addLink(world, { id: 'rope', a: 'holder', b: 'hanger', length: 3 * T });
    run(world, 200);
    holder.pinned = true;
    run(world, 600, () => (hanger.move = 1));
    run(world, 3000, () => (hanger.move = 0));
    expect(holder.x).toBe(10.5 * T);
    expect(hanger.tethered).toBe(true);
    expect(hanger.y).toBeGreaterThan(11 * T);
    expect(Math.hypot(hanger.x - holder.x, hanger.y - holder.y)).toBeLessThan(3 * T + 1);
    // Let go of the ledge: both fall.
    holder.pinned = false;
    run(world, 300, () => (hanger.move = 0));
    expect(holder.x).toBeGreaterThan(10.5 * T);
  });

  it('drops a body’s links when the body goes, and is deterministic', () => {
    const play = (): string => {
      const world = worldOf({ seed: 3 });
      addBody(world, { id: 'a', x: 10 * T, y: 3 * T });
      addBody(world, { id: 'b', x: 12 * T, y: 3 * T });
      addLink(world, { id: 'ab', a: 'a', b: 'b', length: 2 * T, stiffness: 0.3 });
      addLink(world, { id: 'top', a: 'a', x: 10 * T, y: 1.5 * T });
      run(world, 3000, (i) => addForce(world.state.bodies[1]!, Math.sin(i * 0.05) * 3000, 0));
      return JSON.stringify(saveWorld(world));
    };
    expect(play()).toBe(play());
    const world = worldOf();
    addBody(world, { id: 'a', x: 10 * T, y: 3 * T });
    addBody(world, { id: 'b', x: 12 * T, y: 3 * T });
    addLink(world, { id: 'ab', a: 'a', b: 'b' });
    removeBody(world, 'b');
    expect(world.state.links).toEqual([]);
  });
});
