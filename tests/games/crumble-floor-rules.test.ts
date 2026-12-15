// Crumble Floor's boards and rules, on their own: no platform, a fake clock.

import { describe, expect, it } from 'vitest';

import { FLOOR_KINDS, boardSize, makeFloor, ringCount, ringOf } from '../../client/src/games/crumble-floor/floors.ts';
import type { Floor } from '../../client/src/games/crumble-floor/floors.ts';
import {
  BODY_RADIUS,
  CREDIT_MS,
  CRUMBLE_MS,
  CRUMBLING,
  GONE,
  SHOVE_COOLDOWN_MS,
  STUN_MS,
  WHOLE,
  World,
} from '../../client/src/games/crumble-floor/world.ts';
import type { Fall, Runner } from '../../client/src/games/crumble-floor/world.ts';

// ---------------------------------------------------------------------------
// The boards
// ---------------------------------------------------------------------------

const COUNTS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

function connected(f: Floor): boolean {
  const start = f.tiles.findIndex((v) => v === 1);
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    const k = queue.pop()!;
    const c = k % f.cols;
    const r = Math.floor(k / f.cols);
    for (const [dc, dr] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nc >= f.cols || nr < 0 || nr >= f.rows) continue;
      const n = nr * f.cols + nc;
      if (f.tiles[n] && !seen.has(n)) {
        seen.add(n);
        queue.push(n);
      }
    }
  }
  return seen.size === f.tiles.filter((v) => v === 1).length;
}

describe('Crumble Floor boards', () => {
  it('grows the board with the player count', () => {
    expect(boardSize(2)).toEqual({ cols: 13, rows: 7 });
    expect(boardSize(3)).toEqual({ cols: 13, rows: 7 });
    expect(boardSize(4)).toEqual({ cols: 17, rows: 9 });
    expect(boardSize(7)).toEqual({ cols: 21, rows: 11 });
    expect(boardSize(12)).toEqual({ cols: 25, rows: 13 });
  });

  it('counts rings from the edge in, until nothing is left', () => {
    expect(ringOf(0, 3, 13, 7)).toBe(0);
    expect(ringOf(12, 3, 13, 7)).toBe(0);
    expect(ringOf(6, 3, 13, 7)).toBe(3);
    expect(ringCount(13, 7)).toBe(4);
    expect(ringCount(25, 13)).toBe(7);
  });

  it('mirrors every floor both ways, and keeps it in one piece', () => {
    for (const kind of FLOOR_KINDS) {
      for (const n of COUNTS) {
        const f = makeFloor(kind, n);
        for (let r = 0; r < f.rows; r++) {
          for (let c = 0; c < f.cols; c++) {
            const v = f.tiles[r * f.cols + c];
            expect(f.tiles[r * f.cols + (f.cols - 1 - c)]).toBe(v);
            expect(f.tiles[(f.rows - 1 - r) * f.cols + c]).toBe(v);
          }
        }
        if (!connected(f)) throw new Error(`${kind} for ${n} is in pieces`);
      }
    }
  });

  it('makes three different floors: a slab, islands with bridges, and one with holes', () => {
    for (const n of [2, 5, 8, 12]) {
      const slab = makeFloor('slab', n);
      const isles = makeFloor('isles', n);
      const pocked = makeFloor('pocked', n);
      const holes = (f: Floor): number => f.tiles.filter((v) => v === 0).length;
      expect(holes(slab)).toBe(4);
      expect(holes(pocked)).toBeGreaterThan(4);
      expect(holes(isles)).toBeGreaterThan(holes(pocked));
      // Isles: the middle row is a channel, crossed only by bridges.
      const cy = (isles.rows - 1) / 2;
      const middle = Array.from({ length: isles.cols }, (_, c) => isles.tiles[cy * isles.cols + c]);
      expect(middle.filter((v) => v === 0).length).toBeGreaterThan(isles.cols / 3);
      // Pocked: no holes on the edge.
      for (let r = 0; r < pocked.rows; r++) {
        for (let c = 0; c < pocked.cols; c++) {
          if (ringOf(c, r, pocked.cols, pocked.rows) === 0) expect(pocked.tiles[r * pocked.cols + c]).toBe(1);
        }
      }
    }
  });

  it('starts everyone on a tile of their own, spread out and off the edge', () => {
    for (const kind of FLOOR_KINDS) {
      for (const n of COUNTS) {
        const f = makeFloor(kind, n);
        expect(f.spawns).toHaveLength(n);
        const keys = new Set<number>();
        for (const s of f.spawns) {
          const k = Math.floor(s.y) * f.cols + Math.floor(s.x);
          expect(f.tiles[k]).toBe(1);
          keys.add(k);
          expect(ringOf(Math.floor(s.x), Math.floor(s.y), f.cols, f.rows)).toBeGreaterThanOrEqual(1);
        }
        expect(keys.size).toBe(n);
        for (let i = 0; i < n; i++) {
          for (let j = i + 1; j < n; j++) {
            const a = f.spawns[i]!;
            const b = f.spawns[j]!;
            expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeGreaterThanOrEqual(2);
          }
        }
      }
    }
  });

  it('never starts anyone next to a hole', () => {
    const misses: string[] = [];
    for (const kind of FLOOR_KINDS) {
      for (const n of COUNTS) {
        const f = makeFloor(kind, n);
        for (const s of f.spawns) {
          const c = Math.floor(s.x);
          const r = Math.floor(s.y);
          for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (f.tiles[(r + dr) * f.cols + c + dc] !== 1) misses.push(`${kind} ${n} (${c},${r})`);
        }
      }
    }
    expect(misses).toEqual([]);
  });

  it('starts two players as mirror images', () => {
    for (const kind of FLOOR_KINDS) {
      const [a, b] = makeFloor(kind, 2).spawns;
      expect(a!.x + b!.x).toBe(13);
      expect(a!.y).toBe(b!.y);
    }
  });

  it('starts a duel at least two tiles in from the side edges', () => {
    for (const kind of FLOOR_KINDS) {
      for (const s of makeFloor(kind, 2).spawns) expect(Math.min(Math.floor(s.x), 12 - Math.floor(s.x))).toBeGreaterThanOrEqual(kind === 'isles' ? 1 : 2);
    }
    // On the open slab, two in from every edge.
    for (const s of makeFloor('slab', 2).spawns) expect(ringOf(Math.floor(s.x), Math.floor(s.y), 13, 7)).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------

const DT = 1 / 60;
const STEP_MS = 1000 / 60;

/** An open floor, with holes where asked. */
function floor(cols = 9, rows = 5, holes: [number, number][] = []): Floor {
  const tiles = new Uint8Array(cols * rows).fill(1);
  for (const [c, r] of holes) tiles[r * cols + c] = 0;
  return { kind: 'slab', cols, rows, tiles, spawns: [] };
}

function makeWorld(f = floor()) {
  const falls: Fall[] = [];
  const shoves: [string, string][] = [];
  const sounds: string[] = [];
  const world = new World(f, {
    fall: (fall) => void falls.push(fall),
    shoved: (victim, by) => void shoves.push([victim.id, by.id]),
    sound: (name) => void sounds.push(name),
  });
  const clock = { now: 1000 };
  /** Runs `ms` with these sticks held. */
  const run = (ms: number, sticks: Record<string, [number, number]> = {}): void => {
    for (let i = 0; i < Math.round(ms / STEP_MS); i++) {
      // Like the host: everyone's stick every step, at rest unless held.
      for (const r of world.runners.values()) {
        const [x, y] = sticks[r.id] ?? [0, 0];
        world.walk(r, x, y, DT, clock.now);
      }
      world.step(DT, clock.now);
      clock.now += STEP_MS;
    }
  };
  /** Steps until `done`, at most `ms`. */
  const until = (done: () => boolean, sticks: Record<string, [number, number]> = {}, ms = 5000): void => {
    for (let spent = 0; spent < ms && !done(); spent += STEP_MS) run(STEP_MS, sticks);
    if (!done()) throw new Error('never happened');
  };
  const tile = (c: number, r: number): number => world.state[r * f.cols + c]!;
  return { world, falls, shoves, sounds, clock, run, until, tile };
}

const fallOf = (falls: Fall[], id: string) => {
  const f = falls.find((x) => x.runner.id === id);
  return f ? { cause: f.cause, by: f.by } : undefined;
};

describe('Crumble Floor rules', () => {
  it('drops nothing while everyone stands still', () => {
    const { world, run, falls } = makeWorld();
    world.addRunner('a', 2.5, 2.5);
    world.addRunner('b', 6.5, 2.5);
    run(10_000);
    expect([...world.state].every((s) => s === WHOLE)).toBe(true);
    expect(falls).toEqual([]);
  });

  it('drops a tile a moment after you step off it', () => {
    const { world, run, until, tile, clock } = makeWorld();
    const a = world.addRunner('a', 2.5, 2.5);
    until(() => tile(2, 2) === CRUMBLING, { a: [1, 0] });
    expect(a.x).toBeGreaterThan(3.1);
    const left = clock.now;
    run(400);
    expect(tile(2, 2)).toBe(CRUMBLING);
    run(CRUMBLE_MS - (clock.now - left) + STEP_MS * 2);
    expect(tile(2, 2)).toBe(GONE);
    expect(a.eaten).toBe(1);
  });

  it('lets you shuffle about on your tile, and over its border a little, for free', () => {
    const { world, run, tile } = makeWorld();
    const a = world.addRunner('a', 2.5, 2.5);
    for (const x of [2.1, 2.9, 3.05, 2.95, 3.08, 2.5]) {
      a.x = x;
      run(STEP_MS);
    }
    expect(tile(2, 2)).toBe(WHOLE);
    expect(tile(3, 2)).toBe(WHOLE);
    a.x = 3.15;
    run(STEP_MS);
    expect(tile(2, 2)).toBe(CRUMBLING);
    expect(a.tile).toBe(2 * 9 + 3);
  });

  it('does not save a tile you step back onto: it drops with you', () => {
    const { world, run, falls, tile } = makeWorld();
    const a = world.addRunner('a', 2.5, 2.5);
    a.x = 3.5;
    run(STEP_MS);
    expect(tile(2, 2)).toBe(CRUMBLING);
    a.x = 2.5;
    run(STEP_MS);
    expect(tile(3, 2)).toBe(CRUMBLING);
    run(CRUMBLE_MS);
    expect(a.out).toBe(true);
    expect(fallOf(falls, 'a')).toEqual({ cause: 'fell', by: null });
  });

  it('drops you into a hole, or off the board', () => {
    const { world, until, falls } = makeWorld(floor(9, 5, [[4, 2]]));
    world.addRunner('a', 2.5, 2.5);
    world.addRunner('b', 1.5, 0.5);
    until(() => falls.length === 2, { a: [1, 0], b: [0, -1] });
    expect(fallOf(falls, 'a')).toEqual({ cause: 'fell', by: null });
    expect(fallOf(falls, 'b')).toEqual({ cause: 'fell', by: null });
  });

  it('takes the tile you stood on when you fall', () => {
    const { world, until, run, tile } = makeWorld(floor(9, 5, [[4, 2]]));
    const a = world.addRunner('a', 3.5, 2.5);
    until(() => a.out, { a: [1, 0] });
    run(CRUMBLE_MS + 50);
    expect(tile(3, 2)).toBe(GONE);
  });

  it('flings a shoved rival about two and a half tiles, and they cannot steer for a moment', () => {
    const { world, run, shoves, sounds, clock } = makeWorld(floor(13, 5));
    const a = world.addRunner('a', 2.5, 2.5);
    const b = world.addRunner('b', 3.5, 2.5);
    expect(world.shove(a, 1, 0, clock.now)).toBe(true);
    const at = clock.now;
    run(100);
    expect(shoves).toEqual([['b', 'a']]);
    expect(b.stunUntil - at).toBeGreaterThan(STUN_MS - 100);
    // Pulling the other way does nothing while stunned.
    run(150, { b: [-1, 0] });
    expect(b.x).toBeGreaterThan(4.5);
    run(800);
    expect(b.x - 3.5).toBeGreaterThan(2);
    expect(b.x - 3.5).toBeLessThan(3.2);
    expect(sounds).toContain('push');
    expect(sounds).toContain('hit');
    // The shover stopped where they hit.
    expect(a.x).toBeLessThan(3.5);
  });

  it('counts a fall soon after a shove as the shover’s knock-out', () => {
    const { world, until, falls, clock } = makeWorld(floor(9, 5, [[5, 1], [5, 2], [5, 3]]));
    const a = world.addRunner('a', 2.6, 2.5);
    world.addRunner('b', 3.6, 2.5);
    world.shove(a, 1, 0, clock.now);
    until(() => falls.length > 0);
    expect(fallOf(falls, 'b')).toEqual({ cause: 'shove', by: 'a' });
  });

  it('forgets the shove after a while', () => {
    const { world, run, until, falls, clock } = makeWorld(floor(13, 5, [[11, 2]]));
    const a = world.addRunner('a', 2.5, 2.5);
    const b = world.addRunner('b', 3.4, 2.5);
    world.shove(a, 1, 0, clock.now);
    run(CREDIT_MS + 200);
    expect(b.out).toBe(false);
    until(() => b.out, { b: [1, 0] });
    expect(fallOf(falls, 'b')).toEqual({ cause: 'fell', by: null });
  });

  it('holds a player who stands still firm when someone walks into them', () => {
    const { world, run, tile } = makeWorld();
    const a = world.addRunner('a', 2.5, 2.5);
    const b = world.addRunner('b', 3.3, 2.5);
    run(1000, { b: [-1, 0] });
    expect(a.x).toBeCloseTo(2.5, 5);
    expect(b.x - a.x).toBeGreaterThan(BODY_RADIUS * 2 - 0.02);
    expect(tile(2, 2)).toBe(WHOLE);
  });

  it('bounces two lunges that meet back off each other, a short way', () => {
    const { world, run, until, sounds, clock } = makeWorld(floor(13, 5));
    const a = world.addRunner('a', 3.5, 2.5);
    const b = world.addRunner('b', 5.5, 2.5);
    world.shove(a, 1, 0, clock.now);
    world.shove(b, -1, 0, clock.now);
    until(() => sounds.includes('bounce'), {}, 300);
    expect(a.stunUntil).toBeGreaterThan(clock.now);
    const hitA = a.x;
    const hitB = b.x;
    run(600);
    // Back about half a tile at most, and still on the tile each lunged onto.
    expect(hitA - a.x).toBeGreaterThan(0);
    expect(hitA - a.x).toBeLessThan(0.55);
    expect(b.x - hitB).toBeGreaterThan(0);
    expect(b.x - hitB).toBeLessThan(0.55);
    // Here they met in the middle tile, which neither has left: both stand on it, whole.
    expect(world.tileAt(a.x, a.y)).toBe(2 * 13 + 4);
    expect(world.tileAt(b.x, b.y)).toBe(2 * 13 + 4);
    expect(world.state[2 * 13 + 4]).toBe(WHOLE);
    run(CRUMBLE_MS + 400);
    expect(a.out || b.out).toBe(false);
  });

  it('leaves both standing after a head-on clash on a whole floor, from any distance', () => {
    for (let gap = 0.8; gap <= 2.3; gap += 0.05) {
      for (const lean of [0, 0.15, 0.3]) {
        const { world, run, clock } = makeWorld(floor(13, 5));
        const a = world.addRunner('a', 4.5, 2.5);
        const b = world.addRunner('b', 4.5 + gap, 2.5 + lean);
        world.shove(a, 1, 0, clock.now);
        world.shove(b, -1, 0, clock.now);
        run(3000);
        if (a.out || b.out) throw new Error(`a clash ${gap.toFixed(2)} apart, ${lean} off line, knocked someone out`);
      }
    }
  });

  it('credits nobody for a clash', () => {
    const { world, until, sounds, clock } = makeWorld(floor(13, 5));
    const a = world.addRunner('a', 3.5, 2.5);
    const b = world.addRunner('b', 5.5, 2.5);
    world.shove(a, 1, 0, clock.now);
    world.shove(b, -1, 0, clock.now);
    until(() => sounds.includes('bounce'), {}, 300);
    expect(a.shovedBy).toBeNull();
    expect(b.shovedBy).toBeNull();
  });

  it('ends a lunge at the near edge of the victim’s tile, so the shover is not on it when it goes', () => {
    const { world, run, until, falls, tile, shoves, clock } = makeWorld(floor(13, 5));
    const a = world.addRunner('a', 2.5, 2.5);
    // b near the far side of their tile: the lunge reaches into it before it lands.
    const b = world.addRunner('b', 3.95, 2.5);
    world.shove(a, 1, 0, clock.now);
    until(() => shoves.length > 0, {}, 300);
    expect(a.x).toBeLessThan(3);
    expect(a.x).toBeGreaterThan(2.9);
    expect(a.tile).toBe(2 * 13 + 2);
    // The tile a lunged over the border of is a's again, whole.
    expect(tile(2, 2)).toBe(WHOLE);
    run(CRUMBLE_MS + 400);
    expect(tile(3, 2)).toBe(GONE);
    expect(a.out).toBe(false);
    expect(b.out).toBe(false);
    expect(falls).toEqual([]);
  });

  it('gives no knock-out for a tile its owner was flung off, nor for one left by falling', () => {
    // b is flung off the board; c, who had walked onto b's tile, stays on it as it goes.
    const { world, run, until, falls, clock } = makeWorld(floor(13, 5));
    const a = world.addRunner('a', 3.4, 2.5);
    const b = world.addRunner('b', 2.35, 2.5);
    const c = world.addRunner('c', 2.05, 2.02);
    expect(c.tile).toBe(b.tile);
    world.shove(a, -1, 0, clock.now);
    until(() => b.out, {}, 1000);
    run(CRUMBLE_MS + 100);
    expect(c.out).toBe(true);
    expect(fallOf(falls, 'b')).toEqual({ cause: 'shove', by: 'a' });
    expect(fallOf(falls, 'c')).toEqual({ cause: 'fell', by: null });
    expect(b.eaten).toBe(0);
  });

  it('lets Shove go once every 1.2 s, and not while stunned', () => {
    const { world, clock } = makeWorld();
    const a = world.addRunner('a', 2.5, 2.5);
    expect(world.shove(a, 1, 0, clock.now)).toBe(true);
    expect(world.shove(a, 1, 0, clock.now + SHOVE_COOLDOWN_MS - 100)).toBe(false);
    expect(world.shove(a, 1, 0, clock.now + SHOVE_COOLDOWN_MS)).toBe(true);
    a.stunUntil = clock.now + SHOVE_COOLDOWN_MS * 3;
    expect(world.shove(a, 1, 0, clock.now + SHOVE_COOLDOWN_MS * 2.5)).toBe(false);
  });

  it('lunges where the player faces when the stick is still', () => {
    const { world, run, clock } = makeWorld();
    const a = world.addRunner('a', 4.5, 2.5, Math.PI);
    world.shove(a, 0, 0, clock.now);
    run(200);
    expect(a.x).toBeLessThan(3.6);
  });

  it('drops a shared tile when one of the two leaves, taking the other: the leaver’s knock-out', () => {
    const { world, until, run, falls, tile } = makeWorld();
    const a = world.addRunner('a', 2.25, 2.3);
    const b = world.addRunner('b', 2.75, 2.7);
    expect(a.tile).toBe(b.tile);
    until(() => tile(2, 2) === CRUMBLING, { a: [0, -1] });
    expect(world.leaver[2 * 9 + 2]).toBe('a');
    run(CRUMBLE_MS + 50);
    expect(b.out).toBe(true);
    expect(a.out).toBe(false);
    expect(fallOf(falls, 'b')).toEqual({ cause: 'trap', by: 'a' });
    expect(a.eaten).toBe(1);
  });

  it('leaves the tile of someone standing still whole when a rival walks across it', () => {
    for (const off of [-0.45, -0.3, -0.15, -0.05, 0.05, 0.15, 0.3, 0.45]) {
      const { world, run, until, falls, tile } = makeWorld(floor(13, 5));
      const b = world.addRunner('b', 6.5, 2.5);
      const a = world.addRunner('a', 2.5, 2.5 + off);
      // Right across b's tile, bumping round b, and on to the far side.
      until(() => a.x > 9.5, { a: [1, 0] });
      run(CRUMBLE_MS + 300);
      expect(tile(6, 2)).toBe(WHOLE);
      expect(b.out).toBe(false);
      expect(falls).toEqual([]);
      // a's own trail went as usual.
      expect(tile(3, 2)).toBe(GONE);
    }
  });

  it('lets the one who came second step off a shared tile for free; the first one leaving takes them', () => {
    const { world, until, run, falls, tile } = makeWorld(floor(13, 5));
    const a = world.addRunner('a', 6.25, 2.6);
    const b = world.addRunner('b', 8.5, 2.2);
    // b walks onto a's tile and stops there: a's ring stays a's.
    until(() => b.tile === a.tile, { b: [-1, 0] });
    run(200);
    expect(world.owns(a)).toBe(true);
    expect(world.owns(b)).toBe(false);
    // b steps off it (up, onto whole floor): nothing happens to a's tile.
    until(() => b.tile !== a.tile, { b: [0, -1] });
    run(CRUMBLE_MS + 100);
    expect(tile(6, 2)).toBe(WHOLE);
    expect(b.out).toBe(false);
    // b comes back and stays; a steps off: the tile goes, with b on it.
    until(() => b.tile === a.tile, { b: [0, 1] });
    run(200);
    until(() => tile(6, 2) === CRUMBLING, { a: [0, 1] });
    run(CRUMBLE_MS + 50);
    expect(b.out).toBe(true);
    expect(fallOf(falls, 'b')).toEqual({ cause: 'trap', by: 'a' });
  });

  it('lets the one left behind get off in time', () => {
    const { world, until, run, tile } = makeWorld();
    const a = world.addRunner('a', 2.25, 2.3);
    const b = world.addRunner('b', 2.75, 2.7);
    until(() => tile(2, 2) === CRUMBLING, { a: [0, -1] });
    run(CRUMBLE_MS + 100, { b: [1, 0] });
    expect(b.out).toBe(false);
    expect(a.out).toBe(false);
  });

  it('gives the knock-out to whoever left a tile that a rival then walked onto', () => {
    const { world, until, run, falls, tile } = makeWorld(floor(13, 5));
    world.addRunner('a', 2.5, 2.5);
    const b = world.addRunner('b', 1.5, 2.5);
    until(() => tile(2, 2) === CRUMBLING, { a: [1, 0] });
    run(250, { a: [1, 0], b: [1, 0] });
    run(CRUMBLE_MS, { a: [0, 0], b: [0, 0] });
    expect(b.out).toBe(true);
    expect(fallOf(falls, 'b')).toEqual({ cause: 'trap', by: 'a' });
  });

  it('puts a shove before a trap', () => {
    const { world, until, run, falls, tile, clock } = makeWorld();
    world.addRunner('a', 2.25, 2.3);
    const b = world.addRunner('b', 2.75, 2.7);
    world.addRunner('c', 6.5, 2.5);
    until(() => tile(2, 2) === CRUMBLING, { a: [0, -1] });
    // c's shove has just landed b back on the tile as it goes.
    b.shovedBy = 'c';
    b.shovedAt = clock.now;
    run(CRUMBLE_MS + 50);
    expect(fallOf(falls, 'b')).toEqual({ cause: 'shove', by: 'c' });
  });

  it('closes the edge one ring at a time, with anyone on it', () => {
    const { world, falls, clock } = makeWorld();
    world.addRunner('a', 0.5, 2.5);
    world.addRunner('b', 8.5, 0.5);
    const c = world.addRunner('c', 1.5, 2.5);
    world.closeRing(clock.now);
    expect(world.closed).toBe(1);
    expect(world.state[0]).toBe(GONE);
    expect(world.state[1 * 9 + 1]).toBe(WHOLE);
    expect(falls.map((f) => [f.runner.id, f.cause])).toEqual([
      ['a', 'edge'],
      ['b', 'edge'],
    ]);
    expect(c.out).toBe(false);
    world.closeRing(clock.now);
    expect(c.out).toBe(true);
  });

  it('lets nothing fall with a kicked player', () => {
    const { world, run, tile } = makeWorld();
    world.addRunner('a', 2.5, 2.5);
    world.removeRunner('a');
    run(2000);
    expect(tile(2, 2)).toBe(WHOLE);
  });

  it('keeps dropping tiles between rounds, but not from under anyone, and nobody moves or falls', () => {
    const { world, tile, clock } = makeWorld();
    const a: Runner = world.addRunner('a', 2.5, 2.5);
    a.x = 3.5;
    world.step(DT, clock.now);
    a.x = 2.5;
    world.step(DT, clock.now);
    world.step(DT, clock.now + CRUMBLE_MS + 100, false);
    expect(tile(3, 2)).toBe(GONE);
    expect(tile(2, 2)).toBe(CRUMBLING);
    expect(a.out).toBe(false);
  });
});
