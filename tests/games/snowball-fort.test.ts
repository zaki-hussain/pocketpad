import { afterEach, describe, expect, it } from 'vitest';

import { BLOCK, COLS, CREEK, FIELD, FORTS, MID, ROWS, cellRect, halfOf, spawnSpots } from '../../client/src/games/snowball-fort/field.ts';
import type { Fort, Side } from '../../client/src/games/snowball-fort/field.ts';
import game, { MAX_ROUNDS, ROUND_LIMIT_S, THAW_S, WIN_ROUNDS } from '../../client/src/games/snowball-fort/host.ts';
import type { Saved } from '../../client/src/games/snowball-fort/host.ts';
import { dealSides, edgeFor, evenSides, sideCounts } from '../../client/src/games/snowball-fort/teams.ts';
import {
  BALL_RADIUS,
  CHARGE_MS,
  HAND_HEIGHT,
  HEARTS,
  LAYERS,
  LAYER_HEIGHT,
  MAX_REACH,
  MIN_REACH,
  PLAYER_RADIUS,
  RELOAD_MS,
  SAFE_MS,
  WALK_SPEED,
  World,
  heightAt,
} from '../../client/src/games/snowball-fort/world.ts';
import type { Block, Snowballer, WorldEvents } from '../../client/src/games/snowball-fort/world.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';
import type { GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

const DT = 1 / 60;

// ---------------------------------------------------------------------------
// The field and the forts
// ---------------------------------------------------------------------------

describe('Snowball Fort field', () => {
  it('fits inside the TV-safe area, below the score strip, with the creek in the middle', () => {
    expect(FIELD.x).toBeGreaterThanOrEqual(96);
    expect(FIELD.x + FIELD.w).toBeLessThanOrEqual(1824);
    expect(FIELD.y).toBeGreaterThanOrEqual(200);
    expect(FIELD.y + FIELD.h).toBeLessThanOrEqual(1000);
    expect(FIELD.x + FIELD.w / 2).toBe(MID);
    expect(halfOf(1).x + halfOf(1).w).toBe(MID - CREEK / 2);
    expect(halfOf(2).x).toBe(MID + CREEK / 2);
  });

  it('mirrors every fort left to right, and makes each the same top to bottom', () => {
    for (const fort of FORTS) {
      const key = (c: number, r: number) => `${c},${r}`;
      const cells = new Set(fort.cells.map(([c, r]) => key(c, r)));
      expect(cells.size).toBe(fort.cells.length);
      for (const [c, r] of fort.cells) {
        expect(cells.has(key(c, ROWS - 1 - r))).toBe(true);
        const left = cellRect(1, c, r);
        const right = cellRect(2, c, r);
        expect(right.x + right.w / 2).toBe(2 * MID - (left.x + left.w / 2));
        expect(right.y).toBe(left.y);
      }
    }
  });

  it('keeps blocks inside their half, clear of the spawn column and the creek bank', () => {
    for (const fort of FORTS) {
      for (const [c, r] of fort.cells) {
        expect(c).toBeGreaterThanOrEqual(3);
        expect(c).toBeLessThanOrEqual(COLS - 3);
        expect(r).toBeGreaterThanOrEqual(1);
        expect(r).toBeLessThanOrEqual(ROWS - 2);
      }
      expect(fort.cells.length).toBeGreaterThanOrEqual(8);
    }
  });

  it('spreads a side down its back edge, inside its own half', () => {
    for (const side of [1, 2] as const) {
      const spots = spawnSpots(side, 6);
      const half = halfOf(side);
      for (const s of spots) {
        expect(s.x).toBeGreaterThan(half.x + PLAYER_RADIUS);
        expect(s.x).toBeLessThan(half.x + half.w - PLAYER_RADIUS);
      }
      for (let i = 1; i < spots.length; i++) expect(spots[i]!.y - spots[i - 1]!.y).toBeGreaterThan(2 * PLAYER_RADIUS + 40);
    }
  });
});

// ---------------------------------------------------------------------------
// Sides
// ---------------------------------------------------------------------------

describe('Snowball Fort sides', () => {
  it('deals players into two sides, even or one more on the left', () => {
    for (let n = 2; n <= 12; n++) {
      const counts = sideCounts(dealSides(Array.from({ length: n }, (_, i) => `p${i + 1}`)));
      expect(counts[1] - counts[2]).toBe(n % 2);
    }
  });

  it('evens out sides two or more apart, last seat first', () => {
    const sides = { p1: 1, p2: 1, p3: 1, p4: 1, p5: 2 } as Record<string, Side>;
    const moved = evenSides(sides, ['p1', 'p2', 'p3', 'p4', 'p5']);
    expect(moved).toEqual(['p4']);
    expect(sideCounts(sides)).toEqual({ 1: 3, 2: 2 });
    expect(evenSides({ p1: 1, p2: 2, p3: 1 }, ['p1', 'p2', 'p3'])).toEqual([]);
    const empty = { p1: 2, p2: 2 } as Record<string, Side>;
    expect(evenSides(empty, ['p1', 'p2'])).toEqual(['p2']);
    expect(empty).toEqual({ p1: 2, p2: 1 });
  });

  it('gives the side a player short more hearts and a quicker wind-up and reload', () => {
    expect(edgeFor(2, 2)).toMatchObject({ k: 1, hearts: HEARTS, chargeMs: CHARGE_MS, reloadMs: RELOAD_MS });
    expect(edgeFor(2, 1)).toMatchObject({ k: 1, hearts: HEARTS });
    expect(edgeFor(1, 2)).toMatchObject({ k: 2, hearts: 6, chargeMs: CHARGE_MS / 2, reloadMs: RELOAD_MS / 2 });
    expect(edgeFor(2, 3)).toMatchObject({ k: 1.5, hearts: 5 });
    expect(edgeFor(3, 4).hearts).toBe(4);
    expect(edgeFor(5, 6).hearts).toBe(4);
    expect(edgeFor(1, 3).hearts).toBe(6); // never more than six
  });
});

// ---------------------------------------------------------------------------
// The world, on its own
// ---------------------------------------------------------------------------

const OPEN: Fort = { name: 'Open', cells: [] };

function makeWorld(fort: Fort = OPEN) {
  const hits: { target: string; by: string; out: boolean }[] = [];
  const chips: { block: Block; by: string | null }[] = [];
  const thrown: string[] = [];
  const events: WorldEvents = {
    thrown: (p) => thrown.push(p.id),
    hit: (target, by) => hits.push({ target: target.id, by: by.id, out: target.out }),
    block: (block, by) => chips.push({ block, by: by?.id ?? null }),
  };
  const world = new World(fort, events);
  let now = 10_000;
  const clock = {
    get now() {
      return now;
    },
    run(ms: number, each?: () => void): void {
      for (let t = 0; t < ms; t += 1000 / 60) {
        each?.();
        now += 1000 / 60;
        world.step(DT, now);
      }
    },
  };
  return { world, hits, chips, thrown, clock };
}

/** Faces `p` at (x, y), winds up just enough to land there, and lets go. */
function throwAt(world: World, clock: { now: number; run(ms: number): void }, p: Snowballer, x: number, y: number): void {
  p.facing = Math.atan2(y - p.y, x - p.x);
  const reach = Math.hypot(x - p.x, y - p.y);
  const charge = (reach - MIN_REACH) / (MAX_REACH - MIN_REACH);
  expect(world.press(p, clock.now)).toBe(true);
  p.aimFrom = clock.now - charge * p.chargeMs;
  world.release(p, clock.now);
}

const midY = FIELD.y + FIELD.h / 2;
/** A cell of the right fort with this column and row, as a one-block fort. */
const oneBlock = (col: number, row: number): Fort => ({ name: 'One', cells: [[col, row]] });

describe('Snowball Fort world', () => {
  it('walks where the stick points and keeps each side in its own half', () => {
    const { world, clock } = makeWorld();
    const a = world.addPlayer('a', 1, 600, midY);
    clock.run(2000, () => world.walk(a, 1, 0, DT));
    expect(a.x).toBeCloseTo(MID - CREEK / 2 - PLAYER_RADIUS, 0);
    const b = world.addPlayer('b', 2, 1300, midY);
    clock.run(4000, () => world.walk(b, -1, -1, DT));
    expect(b.x).toBeCloseTo(MID + CREEK / 2 + PLAYER_RADIUS, 0);
    expect(b.y).toBeCloseTo(FIELD.y + PLAYER_RADIUS, 0);
    const c = world.addPlayer('c', 1, 400, midY);
    const x0 = c.x;
    clock.run(500, () => world.walk(c, 1, 0, DT));
    expect(c.x - x0).toBeCloseTo(WALK_SPEED * 0.5, -1);
  });

  it('stops players at standing blocks, but not at a heap', () => {
    const fort: Fort = { name: 'Wall', cells: [[8, 6]] };
    const { world, clock } = makeWorld(fort);
    const block = world.blocks.find((b) => b.side === 1)!;
    const a = world.addPlayer('a', 1, block.x - 100, block.y + BLOCK / 2);
    clock.run(1000, () => world.walk(a, 1, 0, DT));
    expect(a.x).toBeCloseTo(block.x - PLAYER_RADIUS, 0);
    block.layers = 0;
    clock.run(1000, () => world.walk(a, 1, 0, DT));
    expect(a.x).toBeGreaterThan(block.x + BLOCK);
  });

  it('plants the feet while winding up: the stick only aims, and the reach grows with the hold', () => {
    const { world, clock } = makeWorld();
    const a = world.addPlayer('a', 1, 400, midY);
    expect(world.press(a, clock.now)).toBe(true);
    const x0 = a.x;
    clock.run(CHARGE_MS / 2, () => world.walk(a, 0, -1, DT));
    expect(a.x).toBe(x0);
    expect(a.facing).toBeCloseTo(-Math.PI / 2);
    expect(world.charge(a, clock.now)).toBeCloseTo(0.5, 1);
    a.facing = 0;
    expect(world.target(a, 0).reach).toBe(MIN_REACH);
    expect(world.target(a, 1).reach).toBe(MAX_REACH);
    clock.run(CHARGE_MS * 2);
    expect(world.charge(a, clock.now)).toBe(1);
  });

  it('keeps every throw inside the field', () => {
    const { world } = makeWorld();
    const a = world.addPlayer('a', 1, 400, FIELD.y + 100);
    a.facing = -Math.PI / 2;
    const to = world.target(a, 1);
    expect(to.y).toBeCloseTo(FIELD.y + BALL_RADIUS);
    a.facing = Math.PI;
    expect(world.target(a, 1).x).toBeCloseTo(FIELD.x + BALL_RADIUS);
  });

  it('needs the next snowball made before another throw', () => {
    const { world, clock, thrown } = makeWorld();
    const a = world.addPlayer('a', 1, 400, midY);
    world.press(a, clock.now);
    world.release(a, clock.now);
    expect(thrown).toEqual(['a']);
    expect(world.press(a, clock.now + RELOAD_MS - 20)).toBe(false);
    expect(world.press(a, clock.now + RELOAD_MS)).toBe(true);
  });

  it('lands where it was aimed and hits an enemy there: a heart, a shove and a moment of safety', () => {
    const { world, clock, hits } = makeWorld();
    const a = world.addPlayer('a', 1, 500, midY);
    const b = world.addPlayer('b', 2, 1300, midY);
    throwAt(world, clock, a, b.x, b.y);
    clock.run(1000);
    expect(hits).toEqual([{ target: 'b', by: 'a', out: false }]);
    expect(b.hearts).toBe(HEARTS - 1);
    expect(b.x).toBeGreaterThan(1300 + 20);
    // A second snowball in the safe moment passes through.
    b.x = 1300;
    a.reloadUntil = 0;
    b.safeUntil = clock.now + SAFE_MS;
    throwAt(world, clock, a, b.x, b.y);
    clock.run(300);
    expect(hits).toHaveLength(1);
  });

  it('never hits a teammate', () => {
    const { world, clock, hits } = makeWorld();
    const a = world.addPlayer('a', 1, 200, midY);
    const mate = world.addPlayer('m', 1, 700, midY);
    throwAt(world, clock, a, mate.x, mate.y);
    clock.run(1000);
    expect(hits).toEqual([]);
    expect(mate.hearts).toBe(HEARTS);
  });

  it('knocks a player out on the last heart', () => {
    const { world, clock, hits } = makeWorld();
    const a = world.addPlayer('a', 1, 500, midY);
    const b = world.addPlayer('b', 2, 1300, midY);
    for (let i = 0; i < HEARTS; i++) {
      b.x = 1300;
      b.y = midY;
      a.reloadUntil = 0;
      throwAt(world, clock, a, b.x, b.y);
      clock.run(1000 + SAFE_MS);
    }
    expect(b.out).toBe(true);
    expect(hits.at(-1)).toEqual({ target: 'b', by: 'a', out: true });
    expect(world.standing(2)).toEqual([]);
  });

  it('lets a wall shield whoever hugs it: the block takes the hit and loses a layer', () => {
    // A block in the right fort, a player pressed against its back.
    const { world, clock, hits, chips } = makeWorld(oneBlock(8, 6));
    const block = world.blocks.find((b) => b.side === 2)!;
    const b = world.addPlayer('b', 2, block.x + BLOCK + PLAYER_RADIUS, block.y + BLOCK / 2);
    const a = world.addPlayer('a', 1, 400, b.y);
    expect(world.aimPath(a, clock.now)).toBeNull();
    a.facing = 0;
    world.press(a, clock.now);
    a.aimFrom = clock.now - ((b.x - a.x - MIN_REACH) / (MAX_REACH - MIN_REACH)) * a.chargeMs;
    const path = world.aimPath(a, clock.now)!;
    expect(path.end.block).toBe(block);
    world.release(a, clock.now);
    clock.run(1000);
    expect(hits).toEqual([]);
    expect(chips).toEqual([{ block, by: 'a' }]);
    expect(block.layers).toBe(LAYERS - 1);
    expect(b.hearts).toBe(HEARTS);
  });

  it('flies over a wall to a player standing well back from it', () => {
    const { world, clock, hits, chips } = makeWorld(oneBlock(8, 6));
    const block = world.blocks.find((b) => b.side === 2)!;
    const b = world.addPlayer('b', 2, block.x + BLOCK + 150, block.y + BLOCK / 2);
    const a = world.addPlayer('a', 1, 500, b.y);
    throwAt(world, clock, a, b.x, b.y);
    expect(world.balls[0]!.ring.block).toBeNull();
    clock.run(1000);
    expect(chips).toEqual([]);
    expect(hits).toEqual([{ target: 'b', by: 'a', out: false }]);
  });

  it('never lets your own wall stop your throw, even hugging it', () => {
    const { world, clock, chips } = makeWorld(oneBlock(8, 6));
    const block = world.blocks.find((b) => b.side === 1)!;
    const a = world.addPlayer('a', 1, block.x - PLAYER_RADIUS, block.y + BLOCK / 2);
    a.facing = 0;
    world.press(a, clock.now);
    world.release(a, clock.now); // the shortest throw there is, coming down on the far side of the block
    clock.run(1000);
    expect(chips).toEqual([]);
    expect(HAND_HEIGHT).toBeGreaterThan(LAYERS * LAYER_HEIGHT);
  });

  it('reaches an enemy standing right across the creek with a tap', () => {
    const { world, clock, hits } = makeWorld();
    const a = world.addPlayer('a', 1, MID - CREEK / 2 - PLAYER_RADIUS, midY);
    const b = world.addPlayer('b', 2, MID + CREEK / 2 + PLAYER_RADIUS, midY);
    a.facing = 0;
    world.press(a, clock.now);
    world.release(a, clock.now);
    clock.run(1000);
    expect(hits).toEqual([{ target: 'b', by: 'a', out: false }]);
  });

  it('gives a shorter wall a shorter shadow', () => {
    const { world } = makeWorld(oneBlock(8, 6));
    const block = world.blocks.find((b) => b.side === 2)!;
    const from = { x: 500, y: block.y + BLOCK / 2 };
    const shadow = (): number => {
      // The furthest landing spot behind the block that the block still stops.
      let last = 0;
      for (let d = 2; d < 200; d += 2) {
        const tx = block.x + BLOCK + d;
        const reach = tx - from.x;
        const wall = world.wallOnPath(1, from.x, from.y, tx, from.y, World.arcFor(reach).arc, 0, 1);
        if (wall) last = d;
      }
      return last;
    };
    const full = shadow();
    block.layers = 1;
    const low = shadow();
    expect(full).toBeGreaterThan(40);
    expect(low).toBeLessThan(full - 25);
    expect(heightAt(0, 100)).toBe(HAND_HEIGHT);
    expect(heightAt(1, 100)).toBe(0);
  });

  it('knocks a block down in three hits; a heap stops nothing', () => {
    const { world, clock, chips, hits } = makeWorld(oneBlock(8, 6));
    const block = world.blocks.find((b) => b.side === 2)!;
    const a = world.addPlayer('a', 1, 500, block.y + BLOCK / 2);
    for (let i = 0; i < LAYERS; i++) {
      a.reloadUntil = 0;
      throwAt(world, clock, a, block.x + BLOCK / 2, block.y + BLOCK / 2);
      clock.run(1000);
    }
    expect(block.layers).toBe(0);
    expect(chips).toHaveLength(LAYERS);
    const b = world.addPlayer('b', 2, block.x + BLOCK + PLAYER_RADIUS, block.y + BLOCK / 2);
    a.reloadUntil = 0;
    throwAt(world, clock, a, b.x, b.y);
    clock.run(1000);
    expect(hits).toEqual([{ target: 'b', by: 'a', out: false }]);
  });

  it('thaws every block a layer at a time, without crediting anyone', () => {
    const { world, chips } = makeWorld(FORTS[0]!);
    const n = world.blocks.length;
    expect(world.thaw(0)).toBe(n);
    expect(world.blocks.every((b) => b.layers === LAYERS - 1)).toBe(true);
    world.thaw(1);
    world.thaw(2);
    expect(world.thaw(3)).toBe(0);
    expect(chips.every((c) => c.by === null)).toBe(true);
  });

  it('takes a removed player out with their snowballs in the air', () => {
    const { world, clock } = makeWorld();
    const a = world.addPlayer('a', 1, 500, midY);
    world.press(a, clock.now);
    world.release(a, clock.now);
    expect(world.balls).toHaveLength(1);
    world.removePlayer('a');
    expect(world.balls).toHaveLength(0);
    expect(world.players.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The game, on the platform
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
const sideOf = (t: Play, id: string): Side => ((t.saved()?.sides[id] ?? (status(t, id).title === 'Left' ? 1 : 2)) as Side);
const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);

/** Where a player stands (the avatar is drawn above the feet), and whether they are still up. */
function where(t: Play, id: string): { x: number; y: number; up: boolean } | null {
  const a = t.avatarOf(id);
  if (!a) return null;
  const up = a.size === 64;
  return { x: a.x, y: a.y + (up ? 26 : 30), up };
}

/**
 * A scripted thrower: walks to a free lane (the top or bottom row, clear in
 * every fort), along it to the creek bank (also clear), along the bank level
 * with the nearest enemy still up, then winds up just enough to land on them.
 */
class Thrower {
  private phase: 'move' | 'wind' | 'wait' = 'move';
  private left = 0;
  readonly t: Play;
  readonly id: string;
  constructor(t: Play, id: string) {
    this.t = t;
    this.id = id;
  }

  step(): void {
    const t = this.t;
    const me = where(t, this.id);
    if (!me || !me.up) return;
    const side = sideOf(t, this.id);
    const enemies = ids(12)
      .filter((id) => id !== this.id && t.link.players.some((p) => p.id === id) && sideOf(t, id) !== side)
      .map((id) => where(t, id))
      .filter((p): p is NonNullable<typeof p> => !!p && p.up);
    const e = enemies.sort((a, b) => Math.abs(a.y - me.y) - Math.abs(b.y - me.y))[0];
    if (this.phase === 'wait') {
      this.left -= STEP_MS;
      if (this.left <= 0) this.phase = 'move';
      return;
    }
    if (this.phase === 'wind') {
      if (e) this.stick(e.x - me.x, e.y - me.y);
      this.left -= STEP_MS;
      if (this.left <= 0) {
        t.link.event(this.id, 'throw', { n: 'up', ms: 0 });
        this.phase = 'wait';
        this.left = 800;
      }
      return;
    }
    if (!e) return this.stick(0, 0);
    const bank = side === 1 ? MID - CREEK / 2 - 45 : MID + CREEK / 2 + 45;
    const lane = me.y < FIELD.y + FIELD.h / 2 ? FIELD.y + 30 : FIELD.y + FIELD.h - 30;
    if (Math.abs(me.x - bank) > 20) {
      // Not at the bank yet: into a lane first, then along it.
      if (Math.abs(me.y - lane) > 6) return this.stick(0, lane - me.y);
      return this.stick(bank - me.x, 0);
    }
    if (Math.abs(e.y - me.y) > 60) return this.stick(0, e.y - me.y);
    this.stick(e.x - me.x, e.y - me.y);
    const d = Math.hypot(e.x - me.x, e.y - me.y);
    const chargeMs = (status(t, this.id) && (t.screen(this.id) as GamepadScreen).right?.[0]?.chargeMs) || CHARGE_MS;
    this.left = Math.max(0, ((d - MIN_REACH) / (MAX_REACH - MIN_REACH)) * chargeMs);
    t.link.event(this.id, 'throw', { n: 'down' });
    this.phase = 'wind';
  }

  private stick(dx: number, dy: number): void {
    const d = Math.hypot(dx, dy);
    this.t.link.axis(this.id, 'move', d > 0 ? dx / d : 0, d > 0 ? dy / d : 0);
  }
}

describe('Snowball Fort', () => {
  it('gives every phone a stick, Throw with a charge meter and reload, and its side, hearts and round wins', () => {
    const t = start({ players: 4 });
    for (const id of ids(4)) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move' });
      expect(screen.right).toHaveLength(1);
      expect(screen.right[0]).toMatchObject({ id: 'throw', label: 'Throw', icon: 'throw', chargeMs: CHARGE_MS, cooldownMs: RELOAD_MS });
      const side = sideOf(t, id);
      expect(screen.status).toMatchObject({
        icon: side === 1 ? 'arrow-left' : 'arrow-right',
        title: side === 1 ? 'Left' : 'Right',
        hearts: { filled: HEARTS, total: HEARTS },
        pips: { filled: 0, total: WIN_ROUNDS },
      });
    }
    const sides = t.saved()!.sides;
    expect(Object.values(sides).filter((s) => s === 1)).toHaveLength(2);
    // The strip: Left's players first, then Right's, each with hearts.
    const strip = t.hud.scores.at(-1)!;
    const order = strip.map((s) => sides[s.playerId]);
    expect(order).toEqual([1, 1, 2, 2]);
    expect(strip[0]).toMatchObject({ hearts: { filled: HEARTS, total: HEARTS }, out: false });
  });

  it('gives the side a player short more hearts and a quicker wind-up', () => {
    const t = start({ players: 3 });
    const sides = t.saved()!.sides;
    const lone = ids(3).find((id) => sides[id] === 2)!;
    const pair = ids(3).filter((id) => sides[id] === 1);
    expect(pair).toHaveLength(2);
    expect(status(t, lone).hearts).toEqual({ filled: 6, total: 6 });
    expect((t.screen(lone) as GamepadScreen).right[0]).toMatchObject({ chargeMs: CHARGE_MS / 2, cooldownMs: RELOAD_MS / 2 });
    for (const id of pair) expect(status(t, id).hearts).toEqual({ filled: HEARTS, total: HEARTS });
  });

  it('starts each side at its own back edge', () => {
    const t = start({ players: 12 });
    t.run(50);
    for (const id of ids(12)) {
      const p = where(t, id)!;
      const side = sideOf(t, id);
      if (side === 1) expect(p.x).toBeLessThan(FIELD.x + 2 * BLOCK);
      else expect(p.x).toBeGreaterThan(FIELD.x + FIELD.w - 2 * BLOCK);
    }
    // Twelve players' hearts would wrap the strip onto a second row: faces only.
    const strip = t.hud.scores.at(-1)!;
    expect(strip).toHaveLength(12);
    expect(strip.every((s) => s.hearts === undefined)).toBe(true);
  });

  it('throws on a hold and release, and a tap throws too', () => {
    const t = start({ players: 2 });
    t.run(50);
    t.link.event('p1', 'throw', { n: 'down' });
    t.run(500);
    expect(t.sfx).not.toContain('throw');
    t.link.event('p1', 'throw', { n: 'up', ms: 500 });
    t.run(50);
    expect(t.sfx.filter((s) => s === 'throw')).toHaveLength(1);
    t.run(1000);
    t.link.event('p2', 'throw', { n: 'down' });
    t.link.event('p2', 'throw', { n: 'up', ms: 10 });
    t.run(50);
    expect(t.sfx.filter((s) => s === 'throw')).toHaveLength(2);
  });

  it('walks where the stick points', () => {
    const t = start({ players: 2 });
    t.run(50);
    const before = where(t, 'p1')!;
    t.link.axis('p1', 'move', 0, 1);
    t.run(500);
    const after = where(t, 'p1')!;
    expect(after.y - before.y).toBeGreaterThan(100);
  });

  it('plays a 1v1 to two round wins, with hearts on the phone and the strip, and ranks the winner first', async () => {
    const t = start({ players: 2 });
    const bot = new Thrower(t, 'p1');
    await t.runUntil(() => {
      bot.step();
      return status(t, 'p2').hearts?.filled === HEARTS - 1;
    }, 30_000);
    expect(t.sfx).toContain('hit');
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p2')!.hearts).toEqual({ filled: HEARTS - 1, total: HEARTS });
    await t.runUntil(() => {
      bot.step();
      return status(t, 'p2').title === 'Out';
    }, 30_000);
    expect(status(t, 'p2')).toMatchObject({ title: 'Out', text: 'by P1', tone: 'bad' });
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win', icon: 'crown', pips: { filled: 1, total: WIN_ROUNDS } });
    expect(t.hud.banners.at(-1)).toBe(`${sideOf(t, 'p1') === 1 ? 'Left' : 'Right'} wins`);
    await t.runUntil(() => {
      bot.step();
      return t.session.state === 'ended';
    }, 120_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p1'], ['p2']]);
    expect(outcome.result.awards).toContainEqual({ playerId: 'p1', title: 'Most hits', value: String(2 * HEARTS) });
  });

  it('plays a 6v6, the throwing side sharing first place', async () => {
    const t = start({ players: 12 });
    const sides = t.saved()!.sides;
    const left = ids(12).filter((id) => sides[id] === 1);
    const right = ids(12).filter((id) => sides[id] === 2);
    expect(left).toHaveLength(6);
    const bots = left.map((id) => new Thrower(t, id));
    await t.runUntil(() => {
      for (const b of bots) b.step();
      return t.session.state === 'ended';
    }, 300_000);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements.map((g) => [...g].sort())).toEqual([[...left].sort(), [...right].sort()]);
    expect(outcome.result.awards?.[0]).toMatchObject({ title: 'Most hits' });
  });

  it('thaws the walls at a minute, and calls a round with nobody hit at the limit a draw', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => t.hud.banners.includes('Thaw'), (THAW_S + 1) * 1000);
    expect(t.sfx).toContain('crumble');
    await t.runUntil(() => t.hud.banners.includes('Draw'), (ROUND_LIMIT_S - THAW_S + 1) * 1000);
    expect(status(t, 'p1').title).toBe('Draw');
    expect(t.music).toContain('tense');
  });

  it('gives a round at the limit to the side with more of its hearts left', async () => {
    const t = start({ players: 2 });
    const bot = new Thrower(t, 'p1');
    await t.runUntil(() => {
      bot.step();
      return status(t, 'p2').hearts?.filled === HEARTS - 1;
    }, 30_000);
    t.link.axis('p1', 'move', 0, 0);
    await t.runUntil(() => t.hud.banners.some((b) => b.endsWith('wins')), ROUND_LIMIT_S * 1000);
    expect(status(t, 'p1').title).toBe('Round win');
    expect(status(t, 'p2').title).toBe('Round lost');
  });

  it('ends after five drawn rounds with everyone sharing first place', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => t.session.state === 'ended', (MAX_ROUNDS + 1) * (ROUND_LIMIT_S + 10) * 1000);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toHaveLength(1);
    expect([...outcome.result.placements[0]!].sort()).toEqual(['p1', 'p2']);
    expect(outcome.result.awards).toEqual([]);
  });

  it('saves each round with its sides and forts, and a refresh replays it with the wins kept', async () => {
    const t = start({ players: 2 });
    const first = t.saved()!;
    expect(first).toMatchObject({ round: 1, wins: [0, 0] });
    expect([...first.forts].sort()).toEqual([0, 1, 2, 3]);
    const bot = new Thrower(t, 'p1');
    await t.runUntil(() => {
      bot.step();
      return t.saved()?.round === 2;
    }, 60_000);
    const saved = t.saved()!;
    const side = first.sides.p1!;
    expect(saved.wins[side - 1]).toBe(1);
    expect(saved.sides).toEqual(first.sides);
    expect(saved.forts).toEqual(first.forts);
    expect(saved.hits.p1).toBe(HEARTS);

    const back = start({ players: 2, resume: saved });
    expect(back.saved()).toEqual(saved);
    expect(status(back, 'p1').pips).toEqual({ filled: 1, total: WIN_ROUNDS });
    expect(status(back, 'p1').title).toBe(side === 1 ? 'Left' : 'Right');
  });

  it('takes a kicked player out at once; a side left empty loses the round', () => {
    const t = start({ players: 3 });
    t.run(500);
    const sides = t.saved()!.sides;
    const lone = ids(3).find((id) => sides[id] === 2)!;
    const pair = ids(3).filter((id) => sides[id] === 1);
    t.link.remove(pair[0]!);
    t.run(100);
    expect(t.avatarOf(pair[0]!)).toBeUndefined();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual([pair[1], lone]);
    expect(t.session.state).toBe('running');
    t.link.remove(lone);
    t.run(100);
    // Below two players the platform stops the game itself.
    expect(t.session.state).toBe('ended');
  });

  it('moves a player across when kicks leave the sides two apart', async () => {
    const t = start({ players: 6 });
    const sides = t.saved()!.sides;
    const right = ids(6).filter((id) => sides[id] === 2);
    t.link.remove(right[0]!);
    t.link.remove(right[1]!);
    t.run(100);
    // Right's last player is alone against three; a refresh of the sides comes at the next round.
    await t.runUntil(() => t.saved()?.round === 2, (ROUND_LIMIT_S + 10) * 1000);
    const now = t.saved()!.sides;
    expect(sideCounts(now)).toEqual({ 1: 2, 2: 2 });
    const moved = ids(6).find((id) => sides[id] === 1 && now[id] === 2)!;
    expect(status(t, moved)).toMatchObject({ title: 'Right', icon: 'arrow-right' });
  });

  it('shows a player whose phone has gone as asleep, and drops their wind-up', () => {
    const t = start({ players: 2 });
    t.run(50);
    t.link.event('p2', 'throw', { n: 'down' });
    t.run(300);
    t.link.disconnect('p2');
    t.run(500);
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    expect(t.sfx).not.toContain('throw');
  });

  it('runs a busy round with twelve players mashing at random', async () => {
    const t = start({ players: 12 });
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      for (let i = 1; i <= 12; i++) {
        const a = (frame / 40 + i) * 1.3;
        if (frame % 10 === i % 10) t.link.axis(`p${i}`, 'move', Math.cos(a), Math.sin(a));
        if (frame % 50 === i) t.link.event(`p${i}`, 'throw', { n: 'down' });
        if (frame % 50 === (i + 30) % 50) t.link.event(`p${i}`, 'throw', { n: 'up', ms: 500 });
      }
      return t.saved()?.round === 2;
    }, 120_000);
    expect(t.sfx).toContain('throw');
    expect(t.sfx).toContain('round-end');
  });
});
