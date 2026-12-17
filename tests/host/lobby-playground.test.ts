// @vitest-environment happy-dom
//
// The lobby playground (PLAN 5.4): the world on its own (motion, bumping, the
// ball, joining and leaving), the floor and the lobby around it (stopping and
// starting), and the host screen routing the phones' lobby sticks to it.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { COLOR_IDS } from '../../shared/palette.ts';
import type { ColorId } from '../../shared/palette.ts';
import { LOBBY_STICK_ID } from '../../shared/protocol.ts';
import type { PhoneToHost, PlayerId, PlayerPublic, RoomSnapshot } from '../../shared/protocol.ts';
import { Store } from '../../client/src/net/clients.ts';
import type { ConnectionState, HostOpened, RosterChange } from '../../client/src/net/clients.ts';
import { createRegistry } from '../../client/src/sdk/game.ts';
import type { GameManifest } from '../../client/src/sdk/types.ts';
import { mountHost } from '../../client/src/host/index.ts';
import type { HostAudioLike, HostClientLike, HostShell } from '../../client/src/host/index.ts';
import { createFloor, spreadTags } from '../../client/src/host/floor.ts';
import type { FrameClock } from '../../client/src/host/floor.ts';
import { createLobby } from '../../client/src/host/lobby.ts';
import type { Lobby } from '../../client/src/host/lobby.ts';
import { BALL_RADIUS, BODY_RADIUS, MAX_SPEED, Playground, TAG_HEIGHT } from '../../client/src/host/playground.ts';
import { Bot } from '../../client/src/dev/wall-bots.ts';
import type { BotClient } from '../../client/src/dev/wall-bots.ts';
import type { PlaygroundEvent } from '../../client/src/host/playground.ts';

const STEP = 1 / 60;
const W = 1212;
const H = 866;
/** Where the floor draws an avatar's feet, below its centre (AVATAR_SIZE × 0.34). */
const AVATAR_FEET = 51;

function run(world: Playground, seconds: number, each?: () => void): PlaygroundEvent[] {
  const events: PlaygroundEvent[] = [];
  for (let t = 0; t < seconds; t += STEP) {
    each?.();
    events.push(...world.step(STEP));
  }
  return events;
}

/** Where the ball's centre can go: inside its walls by its radius (the corners round off inside this). */
function ballBox(world: Playground): { left: number; top: number; right: number; bottom: number } {
  const w = world.ballWalls();
  return { left: w.left + BALL_RADIUS, top: w.top + BALL_RADIUS, right: w.right - BALL_RADIUS, bottom: w.bottom - BALL_RADIUS };
}

function roster(count: number, connected = true): Array<{ id: PlayerId; connected: boolean }> {
  return Array.from({ length: count }, (_, i) => ({ id: `p${i}`, connected }));
}

function at(world: Playground, id: PlayerId): { x: number; y: number } {
  const body = world.body(id)!;
  return { x: body.x, y: body.y };
}

function closestPair(world: Playground): number {
  let best = Infinity;
  const list = world.bodies;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) best = Math.min(best, Math.hypot(list[i]!.x - list[j]!.x, list[i]!.y - list[j]!.y));
  }
  return best;
}

/** A player going for the ball the way people do: round to the side away from `goal`, then into it. */
function chase(world: Playground, body: { id: PlayerId; x: number; y: number }, goal: { x: number; y: number }): void {
  const ball = world.ball;
  let ax = ball.x - goal.x;
  let ay = ball.y - goal.y;
  const al = Math.hypot(ax, ay) || 1;
  ax /= al;
  ay /= al;
  const behindX = ball.x + ax * 90;
  const behindY = ball.y + ay * 90;
  let hx = ball.x - body.x;
  let hy = ball.y - body.y;
  if (Math.hypot(behindX - body.x, behindY - body.y) > 40) {
    hx = behindX - body.x;
    hy = behindY - body.y;
    const toBall = Math.hypot(ball.x - body.x, ball.y - body.y);
    if (toBall < 110) {
      // Step round it rather than into it.
      const sx = (ball.x - body.x) / toBall;
      const sy = (ball.y - body.y) / toBall;
      hx += -sy * 120 - sx * 60;
      hy += sx * 120 - sy * 60;
    }
  }
  const l = Math.hypot(hx, hy) || 1;
  world.setStick(body.id, hx / l, hy / l);
}

function inside(world: Playground): boolean {
  const walk = world.walk();
  return world.bodies.every((b) => b.x >= walk.left - 1e-6 && b.x <= walk.right + 1e-6 && b.y >= walk.top - 1e-6 && b.y <= walk.bottom + 1e-6);
}

// ---------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------

describe('the playground world', () => {
  it('puts everyone on their own spot, in join order, the middle first', () => {
    const world = new Playground(W, H);
    const { joined } = world.sync(roster(12));
    expect(joined).toEqual(roster(12).map((p) => p.id));
    expect(world.bodies.map((b) => b.spot)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    // The first two stand either side of the middle, on the top row.
    expect(at(world, 'p0').x).toBeLessThan(W / 2);
    expect(at(world, 'p1').x).toBeGreaterThan(W / 2);
    expect(at(world, 'p0').y).toBe(at(world, 'p1').y);
    expect(closestPair(world)).toBeGreaterThan(BODY_RADIUS * 2);
    expect(inside(world)).toBe(true);
  });

  it('leaves a player who never touches the stick exactly where they appeared', () => {
    const world = new Playground(W, H);
    world.sync(roster(5));
    const before = world.bodies.map((b) => [b.x, b.y]);
    const events = run(world, 10);
    expect(world.bodies.map((b) => [b.x, b.y])).toEqual(before);
    expect(events).toEqual([]);
  });

  it('walks with the stick, up to full speed, and stops where it is let go', () => {
    const world = new Playground(W, H);
    world.sync(roster(1));
    const start = at(world, 'p0');
    world.setStick('p0', 1, 0);
    run(world, 0.6);
    const body = world.body('p0')!;
    expect(body.vx).toBeGreaterThan(MAX_SPEED * 0.95);
    expect(body.vx).toBeLessThanOrEqual(MAX_SPEED + 1e-6);
    expect(body.facing).toBe(1);
    expect(body.y).toBeCloseTo(start.y, 6);
    world.setStick('p0', 0, 0);
    run(world, 1);
    const stopped = at(world, 'p0');
    expect(world.body('p0')!.driven).toBe(false);
    expect(stopped.x).toBeGreaterThan(start.x + 150);
    // That is home now: it stays there.
    run(world, 3);
    expect(at(world, 'p0')).toEqual(stopped);
  });

  it('keeps everyone on the floor, and a stick longer than 1 counts as 1', () => {
    const world = new Playground(W, H);
    world.sync(roster(3));
    world.setStick('p0', -5, -5);
    world.setStick('p1', 1, 1);
    world.setStick('p2', Number.NaN, 2);
    run(world, 6);
    expect(inside(world)).toBe(true);
    const walk = world.walk();
    expect(at(world, 'p0')).toEqual({ x: walk.left, y: walk.top });
    expect(Math.hypot(world.body('p0')!.stickX, world.body('p0')!.stickY)).toBeCloseTo(1, 6);
    expect(world.body('p2')!.stickX).toBe(0);
    expect(world.body('p2')!.stickY).toBe(0);
  });

  it('bumps two walkers apart softly, with one bump each time they meet', () => {
    const world = new Playground(W, H);
    world.sync(roster(2));
    world.body('p1')!.y = world.body('p0')!.y;
    world.body('p1')!.homeY = world.body('p0')!.y;
    const events = run(world, 2, () => {
      world.setStick('p0', 1, 0);
      world.setStick('p1', -1, 0);
    });
    const bumps = events.filter((e) => e.type === 'bump');
    expect(bumps).toHaveLength(1);
    expect(bumps[0]).toMatchObject({ type: 'bump', a: 'p0', b: 'p1' });
    expect((bumps[0] as { speed: number }).speed).toBeGreaterThan(300);
    // Pushing on never pushes through.
    expect(closestPair(world)).toBeGreaterThan(BODY_RADIUS * 2 - 1);
    expect(at(world, 'p0').x).toBeLessThan(at(world, 'p1').x);
    expect(world.body('p0')!.sinceBump).toBeGreaterThan(1);
  });

  it('springs a bumped bystander back to its spot', () => {
    const world = new Playground(W, H);
    world.sync(roster(2));
    const home = at(world, 'p1');
    // p0 walks straight through where p1 stands, then lets go.
    world.body('p0')!.y = home.y;
    world.body('p0')!.homeY = home.y;
    let moved = 0;
    run(world, 1.2, () => {
      world.setStick('p0', 1, 0);
      moved = Math.max(moved, Math.hypot(at(world, 'p1').x - home.x, at(world, 'p1').y - home.y));
    });
    world.setStick('p0', 0, 0);
    expect(moved).toBeGreaterThan(3);
    // p0 is still leaning on it; walk p0 away, then let p1 settle.
    run(world, 0.8, () => world.setStick('p0', 0, 1));
    world.setStick('p0', 0, 0);
    run(world, 3);
    expect(at(world, 'p1').x).toBeCloseTo(home.x, 0);
    expect(at(world, 'p1').y).toBeCloseTo(home.y, 0);
  });

  it('knocks the ball when walked into, and the ball rolls to a stop inside the floor', () => {
    const world = new Playground(W, H);
    world.sync(roster(1));
    const body = world.body('p0')!;
    // Line up level with the ball, a little to its left.
    body.x = world.ball.x - 200;
    body.y = world.ball.y;
    body.homeX = body.x;
    body.homeY = body.y;
    const ballStart = world.ball.x;
    const events = run(world, 1, () => world.setStick('p0', 1, 0));
    const kicks = events.filter((e) => e.type === 'kick');
    expect(kicks.length).toBeGreaterThanOrEqual(1);
    expect(kicks[0]).toMatchObject({ type: 'kick', id: 'p0' });
    expect(world.ball.x).toBeGreaterThan(ballStart + 150);
    world.setStick('p0', 0, 0);
    run(world, 12);
    expect(world.ball.vx).toBe(0);
    expect(world.ball.vy).toBe(0);
    const room = ballBox(world);
    expect(world.ball.x).toBeGreaterThanOrEqual(room.left);
    expect(world.ball.x).toBeLessThanOrEqual(room.right);
    expect(world.ball.y).toBeGreaterThanOrEqual(room.top);
    expect(world.ball.y).toBeLessThanOrEqual(room.bottom);
  });

  it('lets the ball roll right up to the edge of the floor, and never past it', () => {
    const world = new Playground(W, H);
    const walk = world.walk();
    const room = ballBox(world);
    // At least as far out as an avatar's body reaches, on every side.
    expect(room.left - BALL_RADIUS).toBeLessThanOrEqual(walk.left - BODY_RADIUS);
    expect(room.right + BALL_RADIUS).toBeGreaterThanOrEqual(walk.right + BODY_RADIUS);
    expect(room.top - BALL_RADIUS).toBeLessThanOrEqual(walk.top - BODY_RADIUS);
    expect(room.bottom + BALL_RADIUS).toBeGreaterThanOrEqual(walk.bottom + BODY_RADIUS);
    const reached = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    // Hard knocks every way: it never leaves its room.
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2;
      world.ball.vx = Math.cos(angle) * 1150;
      world.ball.vy = Math.sin(angle) * 1150;
      for (let t = 0; t < 3; t += STEP) {
        world.step(STEP);
        expect(world.ball.x).toBeGreaterThanOrEqual(room.left);
        expect(world.ball.x).toBeLessThanOrEqual(room.right);
        expect(world.ball.y).toBeGreaterThanOrEqual(room.top);
        expect(world.ball.y).toBeLessThanOrEqual(room.bottom);
        reached.left = Math.min(reached.left, world.ball.x);
        reached.right = Math.max(reached.right, world.ball.x);
        reached.top = Math.min(reached.top, world.ball.y);
        reached.bottom = Math.max(reached.bottom, world.ball.y);
      }
    }
    // And it gets there: right up to each wall.
    expect(reached.left).toBeCloseTo(room.left, 0);
    expect(reached.right).toBeCloseTo(room.right, 0);
    expect(reached.top).toBeCloseTo(room.top, 0);
    expect(reached.bottom).toBeCloseTo(room.bottom, 0);
  });

  it('lets a ball left against a wall drift back out onto the open floor', () => {
    const world = new Playground(W, H);
    const room = ballBox(world);
    const corners = [
      [room.left, room.top],
      [room.right, room.top],
      [room.left, room.bottom],
      [room.right, room.bottom],
      [W / 2, room.top],
      [room.left, (room.top + room.bottom) / 2],
    ] as const;
    for (const [x, y] of corners) {
      Object.assign(world.ball, { x, y, vx: 0, vy: 0 });
      run(world, 3);
      const fromWall = Math.min(world.ball.x - room.left, room.right - world.ball.x, world.ball.y - room.top, room.bottom - world.ball.y);
      expect(fromWall).toBeGreaterThanOrEqual(40);
      // And it settles there.
      run(world, 3);
      expect(world.ball.vx).toBe(0);
      expect(world.ball.vy).toBe(0);
    }
  });

  it('lets one player knock the ball out of any corner', () => {
    const world = new Playground(W, H);
    world.sync(roster(1));
    const room = ballBox(world);
    const middle = { x: W / 2, y: (room.top + room.bottom) / 2 };
    for (const [x, y] of [
      [room.left, room.top],
      [room.right, room.top],
      [room.left, room.bottom],
      [room.right, room.bottom],
    ] as const) {
      Object.assign(world.ball, { x, y, vx: 0, vy: 0 });
      const body = world.body('p0')!;
      Object.assign(body, { x: middle.x, y: middle.y, homeX: middle.x, homeY: middle.y, vx: 0, vy: 0 });
      let freed = false;
      for (let t = 0; t < 6 && !freed; t += STEP) {
        chase(world, body, middle);
        world.step(STEP);
        freed = Math.hypot(world.ball.x - x, world.ball.y - y) > 200;
      }
      expect(freed).toBe(true);
    }
  });

  it('never leaves the ball stuck at a wall in twenty minutes of play', () => {
    // The checker's long game: twelve players strolling, half their strolls straight at the ball.
    let seed = 1;
    const random = (): number => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const world = new Playground(W, H);
    world.sync(roster(12));
    const room = ballBox(world);
    const plans = world.bodies.map(() => ({ until: 0, strolling: false, heading: Number.NaN }));
    let still = 0;
    let stillAlone = 0;
    let worst = 0;
    let worstAlone = 0;
    let kicks = 0;
    for (let i = 0; i < 20 * 60 * 60; i++) {
      const t = i / 60;
      world.bodies.forEach((body, k) => {
        const plan = plans[k]!;
        if (t < plan.until) return;
        plan.strolling = !plan.strolling && random() < 0.75;
        plan.until = t + (plan.strolling ? 0.7 + random() * 1.3 : 0.6 + random() * 3.6);
        if (!plan.strolling) return world.setStick(body.id, 0, 0);
        if (random() < 0.5) plan.heading = Math.atan2(world.ball.y - body.y, world.ball.x - body.x);
        else plan.heading = Number.isNaN(plan.heading) ? random() * Math.PI * 2 : plan.heading + Math.PI + (random() * 2.6 - 1.3);
        const strength = 0.55 + random() * 0.45;
        world.setStick(body.id, Math.cos(plan.heading) * strength, Math.sin(plan.heading) * strength);
      });
      for (const event of world.step(STEP)) if (event.type === 'kick') kicks++;
      const ball = world.ball;
      expect(ball.x >= room.left && ball.x <= room.right && ball.y >= room.top && ball.y <= room.bottom).toBe(true);
      const atWall = Math.min(ball.x - room.left, room.right - ball.x, ball.y - room.top, room.bottom - ball.y) < 40;
      const resting = atWall && Math.hypot(ball.vx, ball.vy) < 5;
      const touched = world.bodies.some((b) => Math.hypot(b.x - ball.x, b.y - ball.y) < BODY_RADIUS + BALL_RADIUS + 1);
      still = resting ? still + 1 : 0;
      stillAlone = resting && !touched ? stillAlone + 1 : 0;
      worst = Math.max(worst, still);
      worstAlone = Math.max(worstAlone, stillAlone);
    }
    // Held only while someone stands on it (a stroller pauses up to 4.2 s); alone it drifts off at once.
    expect(worst / 60).toBeLessThan(5);
    expect(worstAlone / 60).toBeLessThan(1);
    expect(kicks).toBeGreaterThan(200);
  });

  it('plays no kick while someone leans the ball into a wall', () => {
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, -1],
      [0, 1],
      [Math.SQRT1_2, Math.SQRT1_2],
    ] as const) {
      const world = new Playground(W, H);
      world.sync(roster(1));
      const room = ballBox(world);
      const bx = dx > 0 ? room.right : dx < 0 ? room.left : W / 2;
      const by = dy > 0 ? room.bottom : dy < 0 ? room.top : (room.top + room.bottom) / 2;
      Object.assign(world.ball, { x: bx, y: by, vx: 0, vy: 0 });
      Object.assign(world.body('p0')!, { x: bx - dx * 150, y: by - dy * 150, homeX: bx - dx * 150, homeY: by - dy * 150 });
      const events = run(world, 4, () => world.setStick('p0', dx, dy));
      expect(events.filter((e) => e.type === 'kick')).toEqual([]);
      // Pressed together, not through each other.
      expect(Math.hypot(world.ball.x - world.body('p0')!.x, world.ball.y - world.body('p0')!.y)).toBeGreaterThan(BODY_RADIUS + BALL_RADIUS - 1);
      const moved = Math.hypot(world.ball.x - bx, world.ball.y - by);
      // Straight into a wall it stays put; into a corner it rolls out round the curve, never pinned there.
      if (dx === 0 || dy === 0) expect(moved).toBeLessThan(1);
      else expect(moved).toBeGreaterThan(BODY_RADIUS * 2);
    }
  });

  it('squeezes the ball out along a wall someone pushes it into at an angle', () => {
    for (const [wall, dx, dy] of [
      ['bottom', 1, 1],
      ['bottom', -1, 1],
      ['top', 1, -1],
      ['left', -1, 1],
      ['right', 1, -1],
    ] as const) {
      const world = new Playground(W, H);
      world.sync(roster(1));
      const room = ballBox(world);
      // On the wall, halfway along it.
      const bx = wall === 'left' ? room.left : wall === 'right' ? room.right : W / 2;
      const by = wall === 'top' ? room.top : wall === 'bottom' ? room.bottom : (room.top + room.bottom) / 2;
      Object.assign(world.ball, { x: bx, y: by, vx: 0, vy: 0 });
      const body = world.body('p0')!;
      const sx = bx - dx * 90;
      const sy = by - dy * 90;
      Object.assign(body, { x: sx, y: sy, homeX: sx, homeY: sy, vx: 0, vy: 0 });
      run(world, 1, () => world.setStick('p0', dx * Math.SQRT1_2, dy * Math.SQRT1_2));
      // Off along the wall the way it was pushed.
      const along = wall === 'top' || wall === 'bottom' ? (world.ball.x - bx) * dx : (world.ball.y - by) * dy;
      expect(along).toBeGreaterThan(100);
    }
  });

    it('bounces the ball off the walls', () => {
    const world = new Playground(W, H);
    world.ball.vx = 900;
    run(world, 1.5);
    expect(world.ball.vx).toBeLessThan(0);
    expect(world.ball.x).toBeLessThan(W - BALL_RADIUS);
  });

  it('drops a late joiner on a free spot, never on someone standing there', () => {
    const world = new Playground(W, H);
    world.sync(roster(1));
    // p0 wanders off its spot; p1 then gets the next spot, and p2 the first one, now free.
    world.setStick('p0', 0, 1);
    run(world, 1.5);
    world.setStick('p0', 0, 0);
    run(world, 0.5);
    const { joined } = world.sync(roster(3));
    expect(joined).toEqual(['p1', 'p2']);
    expect(world.body('p1')!.spot).toBe(0);
    expect(world.body('p2')!.spot).toBe(1);
    expect(world.body('p1')!.age).toBe(0);
    expect(closestPair(world)).toBeGreaterThan(BODY_RADIUS * 2);
    // Someone standing on a spot keeps it from a newcomer.
    const crowd = new Playground(W, H);
    crowd.sync(roster(2));
    const spot2 = crowd.spot(2);
    Object.assign(crowd.body('p0')!, { x: spot2.x, y: spot2.y, homeX: spot2.x, homeY: spot2.y });
    crowd.sync(roster(3));
    expect(crowd.body('p2')!.spot).toBe(0);
  });

  it('finds room for more when the two rows are full, and the clearest place when nothing is free', () => {
    const world = new Playground(W, H);
    world.sync(roster(12));
    // More than twelve cannot happen in a real room, but the floor must still cope with a crowd.
    world.sync([...roster(12), { id: 'extra', connected: true }]);
    expect(world.body('extra')!.spot).toBeGreaterThanOrEqual(12);
    world.sync(roster(24));
    expect(world.bodies.some((b) => b.spot === -1)).toBe(true);
    expect(inside(world)).toBe(true);
    run(world, 2);
    expect(inside(world)).toBe(true);
  });

  it('spaces newcomers so their name tags can be read side by side', () => {
    for (const wide of [200, 260, 340]) {
      const world = new Playground(W, H);
      for (let i = 0; i < 12; i++) world.sync(Array.from({ length: i + 1 }, (_, k) => ({ id: `p${k}`, connected: true, tag: wide })));
      expect(inside(world)).toBe(true);
      // Those placed on a spot have room for their tags beside each other.
      const clean = world.bodies.filter((b) => b.spot >= 0);
      expect(clean.length).toBeGreaterThanOrEqual(6);
      for (const a of clean) {
        for (const b of clean) {
          if (a === b || Math.abs(a.y - b.y) >= TAG_HEIGHT) continue;
          expect(Math.abs(world.tagCentre(a.x, wide) - world.tagCentre(b.x, wide))).toBeGreaterThanOrEqual(wide);
        }
      }
      // The rest are squeezed in; standing, their tags part up and down until all can be read.
      const tags = world.bodies.map((b) => ({ x: world.tagCentre(b.x, wide), y: b.y + AVATAR_FEET + 26, half: wide / 2, still: true }));
      const shifts = spreadTags(tags, TAG_HEIGHT / 2 + 4, H - 8 - TAG_HEIGHT / 2 - 4);
      for (let i = 0; i < tags.length; i++) {
        for (let j = i + 1; j < tags.length; j++) {
          const covered = Math.abs(tags[i]!.x - tags[j]!.x) < wide && Math.abs(tags[i]!.y + shifts[i]! - (tags[j]!.y + shifts[j]!)) < TAG_HEIGHT;
          expect(covered, `${wide}: tags ${i} and ${j}`).toBe(false);
        }
      }
    }
    // Short names keep the two rows of six.
    const short = new Playground(W, H);
    short.sync(roster(12).map((p) => ({ ...p, tag: 90 })));
    expect(short.bodies.map((b) => b.spot)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it('takes a player who left off the floor at once, and hands back where they were', () => {
    const world = new Playground(W, H);
    world.sync(roster(3));
    const where = at(world, 'p1');
    const { joined, left } = world.sync([{ id: 'p0', connected: true }, { id: 'p2', connected: true }]);
    expect(joined).toEqual([]);
    expect(left.map((b) => [b.id, b.x, b.y])).toEqual([['p1', where.x, where.y]]);
    expect(world.body('p1')).toBeUndefined();
    expect(world.bodies.map((b) => b.id)).toEqual(['p0', 'p2']);
    world.setStick('p1', 1, 0);
    expect(run(world, 1)).toEqual([]);
  });

  it('lets a player who is away stand still, and keeps their place for their return', () => {
    const world = new Playground(W, H);
    world.sync(roster(2));
    world.setStick('p0', 1, 0);
    run(world, 0.5);
    world.sync([{ id: 'p0', connected: false }, { id: 'p1', connected: true }]);
    expect(world.body('p0')!.connected).toBe(false);
    expect(world.body('p0')!.stickX).toBe(0);
    world.setStick('p0', 0, 1);
    expect(world.body('p0')!.stickY).toBe(0);
    run(world, 1);
    const parked = at(world, 'p0');
    run(world, 2);
    expect(at(world, 'p0')).toEqual(parked);
    world.sync(roster(2));
    expect(world.body('p0')!.connected).toBe(true);
    expect(at(world, 'p0')).toEqual(parked);
  });

  it('finds the avatar under a point, the front one when they overlap', () => {
    const world = new Playground(W, H);
    world.sync(roster(2));
    const p0 = at(world, 'p0');
    expect(world.hit(p0.x, p0.y)?.id).toBe('p0');
    expect(world.hit(p0.x, p0.y - 70)?.id).toBe('p0');
    expect(world.hit(5, 5)).toBeUndefined();
    Object.assign(world.body('p1')!, { x: p0.x + 20, y: p0.y + 10 });
    expect(world.hit(p0.x + 10, p0.y)?.id).toBe('p1');
  });

  it('keeps everyone on a floor that changes size', () => {
    const world = new Playground(W, H);
    world.sync(roster(12));
    world.resize(W / 2, H / 2);
    expect(inside(world)).toBe(true);
    world.resize(W, H);
    expect(inside(world)).toBe(true);
  });

  it('stays calm and inside with twelve players all steering at once', () => {
    const world = new Playground(W, H);
    world.sync(roster(12));
    let t = 0;
    const events = run(world, 20, () => {
      t += STEP;
      world.bodies.forEach((b, i) => world.setStick(b.id, Math.cos(t * 0.7 + i), Math.sin(t * 1.1 + i * 2)));
    });
    expect(inside(world)).toBe(true);
    expect(closestPair(world)).toBeGreaterThan(BODY_RADIUS * 1.6);
    for (const body of world.bodies) expect(Math.hypot(body.vx, body.vy)).toBeLessThan(MAX_SPEED * 2.5);
    expect(events.some((e) => e.type === 'bump')).toBe(true);
    // Bumps are few enough to be heard one by one.
    expect(events.filter((e) => e.type === 'bump').length).toBeLessThan(20 * 12);
  });
});

// ---------------------------------------------------------------------------
// The floor and the lobby
// ---------------------------------------------------------------------------

function player(id: string, name: string, color: ColorId, extra: Partial<PlayerPublic> = {}): PlayerPublic {
  return {
    id,
    name,
    avatar: { color, body: 'round', face: 'dots', extra: 'none' },
    connected: true,
    session: 1,
    score: 0,
    wins: 0,
    joinOrder: Number(id.slice(1)),
    ready: false,
    spectating: false,
    ...extra,
  };
}

function room(extra: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return {
    code: '482913',
    phase: 'lobby',
    game: null,
    goAt: null,
    paused: false,
    locked: false,
    theme: 'cute',
    hostConnected: true,
    players: [player('p0', 'Sam', 'cherry'), player('p1', 'Priya', 'teal')],
    now: 0,
    ...extra,
  };
}

function manifest(id: string, minPlayers = 1, maxPlayers = 12): GameManifest {
  return { id, name: id, pitch: 'A game', category: 'arcade', minPlayers, maxPlayers, parts: ['joystick'], howTo: [] };
}

/** Animation frames that only run when the test says so. */
function manualClock(): FrameClock & { pending: number; tick(ms?: number): void } {
  let next = 1;
  let time = 0;
  const waiting = new Map<number, (time: number) => void>();
  return {
    get pending() {
      return waiting.size;
    },
    request(callback) {
      const id = next++;
      waiting.set(id, callback);
      return id;
    },
    cancel(id) {
      waiting.delete(id);
    },
    tick(ms = 1000 / 60) {
      time += ms;
      const due = [...waiting.values()];
      waiting.clear();
      for (const callback of due) callback(time);
    },
  };
}

afterEach(() => {
  document.body.textContent = '';
  vi.useRealTimers();
});

describe('the floor', () => {
  it('runs only between start and stop, and keeps a stick heard while stopped', () => {
    const clock = manualClock();
    const sfx = vi.fn();
    const floor = createFloor({ clock, sfx });
    document.body.append(floor.el);
    floor.sync(room());
    expect(floor.running).toBe(false);
    expect(clock.pending).toBe(0);
    floor.input('p0', 0, 1);
    const start = floor.playground.body('p0')!.y;
    floor.start();
    expect(floor.el.dataset.running).toBe('true');
    expect(clock.pending).toBe(1);
    for (let i = 0; i < 30; i++) clock.tick();
    expect(floor.playground.body('p0')!.y).toBeGreaterThan(start + 50);
    floor.stop();
    expect(floor.el.dataset.running).toBe('false');
    expect(clock.pending).toBe(0);
    // Stopped at once: no glide, and nothing moves while it is away.
    const parked = floor.playground.body('p0')!.y;
    expect(floor.playground.body('p0')!.vy).toBe(0);
    clock.tick();
    expect(floor.playground.body('p0')!.y).toBe(parked);
    floor.input('p0', 0, 0);
    floor.start();
    for (let i = 0; i < 30; i++) clock.tick();
    expect(floor.playground.body('p0')!.y).toBe(parked);
    floor.dispose();
    expect(clock.pending).toBe(0);
  });

  it('plays a soft bump and a soft kick', () => {
    const sfx = vi.fn();
    const floor = createFloor({ clock: manualClock(), sfx });
    floor.sync(room());
    const world = floor.playground;
    world.body('p1')!.y = world.body('p0')!.y;
    world.body('p1')!.homeY = world.body('p0')!.y;
    floor.input('p0', 1, 0);
    floor.input('p1', -1, 0);
    floor.start();
    // The loop hands its events to the sound; advance() returns them for tests.
    const events = floor.advance(2);
    expect(events.some((e) => e.type === 'bump')).toBe(true);
    floor.stop();
    const clock = manualClock();
    const loud = createFloor({ clock, sfx });
    document.body.append(loud.el);
    loud.sync(room());
    const ball = loud.playground.ball;
    Object.assign(loud.playground.body('p0')!, { x: ball.x - 150, y: ball.y, homeX: ball.x - 150, homeY: ball.y });
    loud.input('p0', 1, 0);
    loud.start();
    for (let i = 0; i < 60; i++) clock.tick();
    const names = sfx.mock.calls.map((call) => call[0]);
    expect(names).toContain('kick');
    for (const call of sfx.mock.calls) expect(call[1].gain).toBeLessThanOrEqual(0.45);
  });

  it('drops a player who left the room, and lets go of a phone that went away', () => {
    const floor = createFloor({ clock: manualClock() });
    floor.sync(room());
    floor.input('p1', 1, 0);
    floor.sync(room({ players: [player('p0', 'Sam', 'cherry'), player('p1', 'Priya', 'teal', { connected: false })] }));
    expect(floor.playground.body('p1')!.stickX).toBe(0);
    floor.sync(room({ players: [player('p0', 'Sam', 'cherry')] }));
    expect(floor.playground.body('p1')).toBeUndefined();
    expect(floor.playground.bodies).toHaveLength(1);
  });

  it('slides the tags of avatars standing side by side apart, up and down, inside the mat', () => {
    const tags = [
      { x: 500, y: 300, half: 150, still: true },
      { x: 600, y: 310, half: 150, still: true },
      { x: 1000, y: 300, half: 60, still: true },
      { x: 560, y: 305, half: 60, still: false },
    ];
    const shifts = spreadTags(tags, 30, 840);
    const a = tags[0]!.y + shifts[0]!;
    const b = tags[1]!.y + shifts[1]!;
    expect(Math.abs(a - b)).toBeGreaterThanOrEqual(TAG_HEIGHT);
    // The lower one went down, the upper one up, by the same amount.
    expect(shifts[0]!).toBeLessThan(0);
    expect(shifts[1]!).toBeGreaterThan(0);
    expect(shifts[0]! + shifts[1]!).toBeCloseTo(0, 6);
    // One with room to spare, and one passing by, stay where they are.
    expect(shifts[2]).toBe(0);
    expect(shifts[3]).toBe(0);
    // At the bottom of the mat the upper one moves up instead.
    const low = spreadTags(
      [
        { x: 500, y: 830, half: 150, still: true },
        { x: 600, y: 832, half: 150, still: true },
      ],
      30,
      840,
    );
    expect(830 + low[0]!).toBeLessThanOrEqual(840);
    expect(832 + low[1]!).toBeLessThanOrEqual(840);
    expect(Math.abs(830 + low[0]! - (832 + low[1]!))).toBeGreaterThanOrEqual(TAG_HEIGHT);
  });

  it('stops by itself when taken off the page', () => {
    const clock = manualClock();
    const floor = createFloor({ clock });
    document.body.append(floor.el);
    floor.start();
    floor.el.remove();
    clock.tick();
    expect(clock.pending).toBe(0);
  });
});

describe('the lobby with its floor', () => {
  function setup(entries: GameManifest[] = [manifest('solo')]): { lobby: Lobby; parent: HTMLElement; clock: ReturnType<typeof manualClock>; onKick: ReturnType<typeof vi.fn> } {
    const parent = document.createElement('div');
    document.body.append(parent);
    const clock = manualClock();
    const onKick = vi.fn();
    const lobby = createLobby({ overlayParent: parent, entries, origin: 'https://play.example.com', onKick, onPick: vi.fn(), onSettings: vi.fn(), onFullscreen: vi.fn(), clock });
    parent.append(lobby.el);
    lobby.render(room());
    return { lobby, parent, clock, onKick };
  }

  const buttonNamed = (scope: ParentNode, label: string): HTMLElement => {
    const found = [...scope.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent?.trim() === label);
    if (!found) throw new Error(`no button "${label}"`);
    return found;
  };

  it('shows the floor beside the join card, and runs it only while the lobby is on screen', () => {
    const { lobby } = setup();
    expect(lobby.view).toBe('floor');
    expect(lobby.el.dataset.view).toBe('floor');
    expect(lobby.el.querySelector('.host-join .host-join__code')?.textContent).toBe('482 913');
    expect(lobby.el.querySelector('.host-floor canvas')).not.toBeNull();
    expect(lobby.floor.playground.bodies.map((b) => b.id)).toEqual(['p0', 'p1']);
    expect(lobby.floor.running).toBe(false);
    lobby.setActive(true);
    expect(lobby.floor.running).toBe(true);
    lobby.setActive(false);
    expect(lobby.floor.running).toBe(false);
  });

  it('stops the floor the moment the library opens, and starts it again on Back or Escape', () => {
    const { lobby } = setup();
    lobby.setActive(true);
    buttonNamed(lobby.el, 'Games').click();
    expect(lobby.view).toBe('library');
    expect(lobby.el.dataset.view).toBe('library');
    expect(lobby.floor.running).toBe(false);
    buttonNamed(lobby.el, 'Back').click();
    expect(lobby.view).toBe('floor');
    expect(lobby.floor.running).toBe(true);
    lobby.setView('library');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(lobby.view).toBe('floor');
    expect(lobby.floor.running).toBe(true);
  });

  it('keeps the floor when there are no games to open', () => {
    const { lobby } = setup([]);
    lobby.setActive(true);
    expect(lobby.el.dataset.library).toBe('no');
    lobby.setView('library');
    expect(lobby.view).toBe('floor');
    expect(lobby.floor.running).toBe(true);
  });

  it('opens the kick confirm for an avatar clicked on the floor', () => {
    vi.useFakeTimers();
    const { lobby, parent, onKick } = setup();
    lobby.setActive(true);
    const canvas = lobby.el.querySelector<HTMLCanvasElement>('.host-floor canvas')!;
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: W, height: H, right: W, bottom: H, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    const priya = lobby.floor.playground.body('p1')!;
    canvas.dispatchEvent(new MouseEvent('click', { clientX: priya.x, clientY: priya.y, bubbles: true }));
    expect(parent.querySelector('.pp-modal')?.textContent).toContain('Priya');
    buttonNamed(parent, 'Kick').click();
    expect(onKick).toHaveBeenCalledWith('p1');
    vi.advanceTimersByTime(2000);
    // An empty patch of floor opens nothing.
    canvas.dispatchEvent(new MouseEvent('click', { clientX: 4, clientY: 4, bubbles: true }));
    expect(parent.querySelectorAll('.pp-modal')).toHaveLength(0);
  });

  it('takes a kicked player off the floor and drops a late joiner in', () => {
    const { lobby } = setup();
    lobby.setActive(true);
    lobby.render(room({ players: [player('p0', 'Sam', 'cherry'), player('p2', 'Jo', COLOR_IDS[2]!)] }));
    expect(lobby.floor.playground.bodies.map((b) => b.id)).toEqual(['p0', 'p2']);
    expect(lobby.floor.playground.body('p2')!.age).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The host screen
// ---------------------------------------------------------------------------

describe('the host screen and the lobby sticks', () => {
  function mount() {
    const root = document.createElement('div');
    document.body.append(root);
    const rooms = new Store<RoomSnapshot | null>(null);
    const connection = new Store<ConnectionState>({ status: 'idle' });
    const messages = new Set<(from: PlayerId, payload: PhoneToHost) => void>();
    let settle: ((result: HostOpened) => void) | null = null;
    const off = () => () => {};
    const client = {
      room: rooms,
      connection,
      code: null,
      open: vi.fn(
        () =>
          new Promise<HostOpened>((resolve) => {
            settle = resolve;
          }),
      ),
      kick: vi.fn(),
      setLocked: vi.fn(),
      setPhase: vi.fn(),
      setPaused: vi.fn(),
      setTheme: vi.fn(),
      addScores: vi.fn(),
      end: vi.fn(),
      send: vi.fn(),
      onPlayerMessage: (listener: (from: PlayerId, payload: PhoneToHost) => void) => {
        messages.add(listener);
        return () => messages.delete(listener);
      },
      onRoster: (_listener: (change: RosterChange) => void) => () => {},
      onPlayerSession: off,
      onReconnected: off,
      onError: off,
      serverNow: () => 0,
      savedSession: null,
      dispose: vi.fn(),
    } as unknown as HostClientLike;
    const audio = {
      unlock: vi.fn(() => Promise.resolve(true)),
      unlockOnGesture: vi.fn(() => () => {}),
      sfx: vi.fn(),
      music: vi.fn(),
      setTheme: vi.fn(),
      setSfxVolume: vi.fn(),
      setMusicVolume: vi.fn(),
      setMuted: vi.fn(),
      dispose: vi.fn(),
    } as unknown as HostAudioLike;
    let shell: HostShell | null = null;
    const startGame = vi.fn((_entry: GameManifest, given: HostShell) => {
      shell = given;
      given.leaveLobby();
    });
    const registry = createRegistry([{ manifest: manifest('solo'), load: () => Promise.reject(new Error('unused')) }]);
    const mounted = mountHost(root, { client, audio, registry, origin: 'https://play.example.com', demo: false, startGame, resumeGame: vi.fn(() => false), storage: null });
    const lobby = (): Lobby => (window as unknown as { __pocketpadLobby: Lobby }).__pocketpadLobby;
    return {
      root,
      rooms,
      connection,
      client,
      startGame,
      shell: () => shell!,
      lobby,
      send(from: PlayerId, payload: PhoneToHost) {
        for (const listener of [...messages]) listener(from, payload);
      },
      async opened() {
        const snapshot = room();
        rooms.set(snapshot);
        connection.set({ status: 'open' });
        settle?.({ code: snapshot.code, resumed: false, resumeFailed: false, room: snapshot });
        await Promise.resolve();
        await Promise.resolve();
      },
      dispose: () => mounted.dispose(),
    };
  }

  it('moves an avatar on its phone’s lobby stick, and ignores every other input', async () => {
    const host = mount();
    await host.opened();
    const floor = host.lobby().floor;
    expect(floor.running).toBe(true);
    host.send('p0', ['a', LOBBY_STICK_ID, 60, -80]);
    expect(floor.playground.body('p0')!.stickX).toBeCloseTo(0.6, 6);
    expect(floor.playground.body('p0')!.stickY).toBeCloseTo(-0.8, 6);
    host.send('p1', ['a', 'move', 100, 0]);
    host.send('p1', ['e', LOBBY_STICK_ID, { n: 'down' }, 1]);
    host.send('p1', ['a', LOBBY_STICK_ID, Number.NaN, 0] as PhoneToHost);
    expect(floor.playground.body('p1')!.stickX).toBe(0);
    // The big screen lost its link: nobody can let go, so every stick is centred.
    host.connection.set({ status: 'reconnecting' });
    expect(floor.playground.body('p0')!.stickX).toBe(0);
    host.dispose();
  });

  it('stops for a game, and comes back on the library when the host asked for it', async () => {
    const host = mount();
    await host.opened();
    const lobby = host.lobby();
    lobby.setView('library');
    expect(lobby.floor.running).toBe(false);
    host.root.querySelector<HTMLElement>('.host-game[data-game="solo"]')!.click();
    expect(host.startGame).toHaveBeenCalledTimes(1);
    expect(lobby.floor.running).toBe(false);
    host.rooms.set(room({ phase: 'intro', game: { id: 'solo', name: 'solo' } }));
    expect(lobby.floor.running).toBe(false);
    // Library on the leaderboard, Back on how to play, Quit: the library, floor stopped.
    host.shell().backToLobby('library');
    expect(lobby.view).toBe('library');
    expect(lobby.floor.running).toBe(false);
    lobby.setView('floor');
    expect(lobby.floor.running).toBe(true);
  });

  it('tells the phones when the floor stops and starts, and each phone that joins or comes back', async () => {
    const host = mount();
    await host.opened();
    const send = host.client.send as unknown as ReturnType<typeof vi.fn>;
    const stickNews = (): unknown[][] => send.mock.calls.filter((c) => (c[1] as unknown[])[0] === 'p' && (c[1] as unknown[])[1] === LOBBY_STICK_ID);
    // On the floor: everyone hears it runs.
    expect(stickNews().at(-1)).toEqual(['*', ['p', LOBBY_STICK_ID, { disabled: false }, 0]]);
    const lobby = host.lobby();
    lobby.setView('library');
    expect(stickNews().at(-1)).toEqual(['*', ['p', LOBBY_STICK_ID, { disabled: true }, 0]]);
    const before = stickNews().length;
    // The same view again says nothing; a phone that joins (or reloads) hears where the floor is.
    lobby.setView('library');
    host.rooms.set(room({ players: [player('p0', 'Sam', 'cherry'), player('p1', 'Priya', 'teal'), player('p2', 'Jo', COLOR_IDS[2]!)] }));
    expect(stickNews().slice(before)).toEqual([['p2', ['p', LOBBY_STICK_ID, { disabled: true }, 0]]]);
    host.rooms.set(room({ players: [player('p0', 'Sam', 'cherry', { session: 2 }), player('p1', 'Priya', 'teal'), player('p2', 'Jo', COLOR_IDS[2]!)] }));
    expect(stickNews().at(-1)).toEqual(['p0', ['p', LOBBY_STICK_ID, { disabled: true }, 0]]);
    // Back on the floor: running.
    lobby.setView('floor');
    expect(stickNews().at(-1)).toEqual(['*', ['p', LOBBY_STICK_ID, { disabled: false }, 0]]);
    // The big screen's own link comes back: said again, in case it was missed.
    host.connection.set({ status: 'reconnecting' });
    const count = stickNews().length;
    host.connection.set({ status: 'open' });
    expect(stickNews().length).toBe(count + 1);
    host.dispose();
  });

  it('comes back on the floor when a game ended by itself', async () => {
    const host = mount();
    await host.opened();
    const lobby = host.lobby();
    lobby.setView('library');
    host.root.querySelector<HTMLElement>('.host-game[data-game="solo"]')!.click();
    host.rooms.set(room({ phase: 'playing', game: { id: 'solo', name: 'solo' } }));
    host.shell().backToLobby();
    expect(lobby.view).toBe('floor');
    expect(lobby.floor.running).toBe(true);
    host.dispose();
  });
});

// ---------------------------------------------------------------------------
// The dev wall's bots
// ---------------------------------------------------------------------------

describe('a wall bot in the lobby', () => {
  function botIn(snapshot: RoomSnapshot) {
    const axes: Array<[string, number, number]> = [];
    let releases = 0;
    let state = 9;
    const client: BotClient = {
      room: { get: () => snapshot },
      inputs: {
        set: (id, x, y) => void axes.push([id, x, y]),
        releaseAll: () => void releases++,
      },
      me: () => snapshot.players[0] ?? null,
      setReady: vi.fn(),
      sendEvent: vi.fn(() => true),
      onHostMessage: () => () => {},
    };
    const bot = new Bot(client, {
      random: () => {
        state = (state * 1103515245 + 12345) & 0x7fffffff;
        return state / 0x7fffffff;
      },
    });
    return { bot, axes, releases: () => releases };
  }

  it('strolls on the lobby stick, with pauses, and only while the big screen is there', () => {
    const snapshot = room();
    const { bot, axes, releases } = botIn(snapshot);
    for (let now = 0; now <= 30000; now += 80) bot.tick(now);
    expect(axes.length).toBeGreaterThan(50);
    expect(axes.every(([id, x, y]) => id === LOBBY_STICK_ID && Math.hypot(x, y) <= 1.0001)).toBe(true);
    expect(releases()).toBeGreaterThan(2);
    const sent = axes.length;
    snapshot.hostConnected = false;
    for (let now = 30000; now <= 40000; now += 80) bot.tick(now);
    expect(axes.length).toBe(sent);
  });
});
