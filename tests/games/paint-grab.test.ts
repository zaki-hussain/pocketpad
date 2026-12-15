import { afterEach, describe, expect, it } from 'vitest';

import { CLOCK_BOTTOM, DRAWN, FRAME, NAME_TAG_HEIGHT, STRIP, TAG_LIFT, layoutFor, stripRows, tagScale } from '../../client/src/games/paint-grab/art.ts';
import game, { FINAL_MS, ROUNDS, ROUND_MS } from '../../client/src/games/paint-grab/host.ts';
import type { Saved } from '../../client/src/games/paint-grab/host.ts';
import {
  ARENAS,
  BODY,
  BRUSH,
  DASH_COOLDOWN_MS,
  DASH_GRACE_MS,
  DASH_MS,
  FADE_MS,
  GUARD_MS,
  KNOCK,
  KNOCK_MS,
  MAX_SEATS,
  PICKUP_CLEARANCE,
  PICKUP_FIRST_MS,
  PICKUP_LIFE_MS,
  ROUND_POINTS,
  SPEED,
  SPLAT_GROW_MS,
  STUN_MS,
  World,
  arenaSize,
  nearestShares,
  rankGame,
  rankRound,
  spawnSpots,
  splatRadius,
  splatShare,
} from '../../client/src/games/paint-grab/rules.ts';
import type { RuleEvents } from '../../client/src/games/paint-grab/rules.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import type { GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { player } from '../sdk/fakes.ts';
import { nullContext, playGame, settle } from './harness.ts';

// ---------------------------------------------------------------------------
// The floor and the start spots
// ---------------------------------------------------------------------------

describe('Paint Grab floor', () => {
  it('grows with the player count, keeps the shape of the space under the HUD, and fits on the stage', () => {
    let last = 0;
    for (let n = 2; n <= MAX_SEATS; n++) {
      const { cols, rows } = arenaSize(n);
      expect(cols * rows).toBeGreaterThan(last);
      last = cols * rows;
      expect(cols / rows).toBeGreaterThanOrEqual(2);
      expect(cols / rows).toBeLessThanOrEqual(2.4);
      const { view } = layoutFor(cols, rows, n, 1);
      // Inside the TV-safe area (5% each side), wall and all.
      expect(view.x - FRAME).toBeGreaterThanOrEqual(1920 * 0.05);
      expect(view.x + view.w + FRAME).toBeLessThanOrEqual(1920 * 0.95);
      expect(view.y + view.h + FRAME).toBeLessThanOrEqual(1080 * 0.95 + 0.01);
      // Big enough to see a player from across the room: even with twelve, a cell is nearly 20 px.
      expect(view.zoom, `${n}`).toBeGreaterThan(19.5);
    }
    expect(arenaSize(1)).toEqual(arenaSize(2));
    expect(arenaSize(20)).toEqual(arenaSize(12));
    expect(Object.keys(ARENAS)).toHaveLength(11);
  });

  it('keeps the score strip on one row up to ten players, and leaves room for two from eleven or with two-digit scores', () => {
    for (let n = 2; n <= 10; n++) expect(stripRows(n, 1), `${n}`).toBe(1);
    expect(stripRows(11, 1)).toBe(2);
    expect(stripRows(12, 1)).toBe(2);
    expect(stripRows(10, 2)).toBe(2);
    expect(stripRows(2, 2)).toBe(1);
  });

  it('keeps the floor, its wall and the name tags clear of the score strip, the share bar and the clock', () => {
    for (let n = 2; n <= MAX_SEATS; n++) {
      for (const digits of [1, 2]) {
        const { cols, rows } = arenaSize(n);
        const { bar, top, view } = layoutFor(cols, rows, n, digits);
        // The strip as the HUD draws it, measured on the wall: pills 80 px tall, 68 from nine players.
        const lines = stripRows(n, digits);
        const pill = n > 8 ? 68 : 80;
        const stripBottom = STRIP.y + lines * pill + (lines - 1) * STRIP.gap + STRIP.lip;
        expect(bar.y, `${n}`).toBeGreaterThanOrEqual(stripBottom + 6);
        // The bar is as wide as the strip, so it ends before the clock.
        expect(bar.x).toBe(STRIP.x);
        expect(bar.x + bar.w).toBeLessThanOrEqual(1920 - 290);
        expect(top).toBeGreaterThanOrEqual(bar.y + bar.h);
        expect(top).toBeGreaterThanOrEqual(CLOCK_BOTTOM);
        expect(view.y - FRAME).toBeGreaterThanOrEqual(top);
        // A painter against the top wall: their name tag stays under the bar and the clock.
        const z = view.zoom;
        const tag = tagScale(z);
        expect(tag).toBeGreaterThanOrEqual(0.72);
        const tagTop = view.y + BODY * z - DRAWN * TAG_LIFT * z - (NAME_TAG_HEIGHT * tag) / 2;
        expect(tagTop, `${n}`).toBeGreaterThanOrEqual(top);
      }
    }
  });

  it('starts everyone with the same floor nearest to them, for every player count', () => {
    for (let n = 2; n <= MAX_SEATS; n++) {
      const { cols, rows } = arenaSize(n);
      const spots = spawnSpots(cols, rows, n);
      expect(spots).toHaveLength(n);
      const shares = nearestShares(cols, rows, spots);
      const ratio = Math.max(...shares) / Math.min(...shares);
      // Exactly even for most counts; the rest within 1.5%.
      if (n % 2 === 0 || n === 3 || n === 5 || n === 9) expect(ratio, `${n} players`).toBe(1);
      else expect(ratio, `${n} players`).toBeLessThan(1.015);
    }
  });

  it('places start spots symmetrically, inside the floor and well apart', () => {
    for (let n = 2; n <= MAX_SEATS; n++) {
      const { cols, rows } = arenaSize(n);
      const spots = spawnSpots(cols, rows, n);
      for (const s of spots) {
        expect(s.x).toBeGreaterThan(BRUSH + BODY);
        expect(s.y).toBeGreaterThan(BRUSH + BODY);
        expect(s.x).toBeLessThan(cols - BRUSH - BODY);
        expect(s.y).toBeLessThan(rows - BRUSH - BODY);
        // Mirrored left to right: every spot has a twin.
        expect(spots.some((o) => Math.abs(o.x - (cols - s.x)) < 1e-9 && Math.abs(o.y - s.y) < 1e-9)).toBe(true);
      }
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) expect(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y)).toBeGreaterThan(10);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// The rules, on their own
// ---------------------------------------------------------------------------

const DT = 1 / 60;
const clampTo = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const STEP = 1000 / 60;

function makeWorld(cols = 48, rows = 23, players = 2) {
  const log = { dash: [] as string[], stun: [] as { victim: string; by: string }[], recover: [] as string[], shown: 0, taken: [] as string[], splat: [] as { id: string; cells: number }[] };
  const events: RuleEvents = {
    dash: (p) => log.dash.push(p.id),
    stun: (victim, by) => log.stun.push({ victim: victim.id, by: by.id }),
    recover: (p) => log.recover.push(p.id),
    pickupShown: () => (log.shown += 1),
    pickupTaken: (p) => log.taken.push(p.id),
    splat: (p, cells) => log.splat.push({ id: p.id, cells }),
  };
  const world = new World(cols, rows, createRandom(3), events, 0, players);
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

describe('Paint Grab rules', () => {
  it('paints the floor under a painter, standing still too, and keeps the counts straight', () => {
    const { world, clock } = makeWorld();
    const a = world.add('a', 1, 10, 10);
    clock.run(STEP);
    const disc = world.floor.counts[1]!;
    // The brush is a disc of radius BRUSH cells: on a corner between four cells, a 2 by 2 square.
    expect(disc).toBe(4);
    const centred = makeWorld();
    centred.world.add('c', 1, 10.5, 10.5);
    centred.clock.run(STEP);
    expect(centred.world.floor.counts[1]).toBe(9);
    clock.run(500);
    expect(world.floor.counts[1]).toBe(disc);
    // Running right leaves a trail.
    world.steer(a, 1, 0);
    clock.run(1000);
    expect(a.x).toBeCloseTo(10 + SPEED, 0);
    expect(world.floor.counts[1]!).toBeGreaterThan(disc + SPEED * 2);
    expect(world.floor.at(15, 9)).toBe(1);
    expect(world.floor.counts.reduce((sum, n) => sum + n, 0)).toBe(world.floor.size);
  });

  it('steals floor: painting over another colour takes it, and counts as stolen', () => {
    const { world, clock } = makeWorld();
    const a = world.add('a', 1, 5, 10);
    world.steer(a, 1, 0);
    clock.run(2500);
    world.steer(a, 0, 0);
    const aBefore = world.floor.counts[1]!;
    // b crosses a's trail from top to bottom.
    const b = world.add('b', 2, 12, 3);
    world.steer(b, 0, 1);
    clock.run(1500);
    expect(world.floor.at(12, 9)).toBe(2);
    expect(world.floor.counts[1]!).toBeLessThan(aBefore);
    expect(b.stolen).toBe(aBefore - world.floor.counts[1]!);
    expect(a.stolen).toBe(0);
  });

  it('gives a cell under two brushes to the nearer painter, whatever order they are in', () => {
    const owners = (order: 'ab' | 'ba'): number[] => {
      const { world, clock } = makeWorld();
      if (order === 'ab') {
        world.add('a', 1, 10, 10);
        world.add('b', 2, 12.4, 10);
      } else {
        world.add('b', 2, 12.4, 10);
        world.add('a', 1, 10, 10);
      }
      clock.run(STEP);
      return [...world.floor.owner];
    };
    const ab = owners('ab');
    expect(owners('ba')).toEqual(ab);
    const at = (c: number, r: number): number => ab[r * 48 + c]!;
    expect(at(10, 9)).toBe(1);
    expect(at(12, 9)).toBe(2);
  });

  it('keeps painters on the floor and pushes them apart when they bump', () => {
    const { world, clock } = makeWorld();
    const a = world.add('a', 1, 3, 3);
    world.steer(a, -1, -1);
    clock.run(1000);
    expect(a.x).toBeCloseTo(BODY, 5);
    expect(a.y).toBeCloseTo(BODY, 5);
    const b = world.add('b', 2, 20, 10);
    const c = world.add('c', 3, 26, 10);
    world.steer(b, 1, 0);
    world.steer(c, -1, 0);
    clock.run(1000);
    expect(c.x - b.x).toBeGreaterThanOrEqual(BODY * 2 - 0.01);
    expect(b.stunUntil).toBe(0);
    expect(c.stunUntil).toBe(0);
  });

  it('dashes a short way the stick points, then waits for the cooldown', () => {
    const { world, log, clock } = makeWorld();
    const a = world.add('a', 1, 10, 10);
    world.steer(a, 0, 1);
    expect(world.dash(a, clock.now)).toBe(true);
    clock.run(DASH_MS + STEP);
    // A dash covers about three times what running does in the same time.
    expect(a.y - 10).toBeGreaterThan((SPEED * DASH_MS) / 1000 * 2.5);
    expect(a.x).toBeCloseTo(10, 5);
    expect(world.dash(a, clock.now)).toBe(false);
    clock.run(DASH_COOLDOWN_MS - DASH_GRACE_MS - DASH_MS - STEP * 2);
    expect(world.dash(a, clock.now)).toBe(false);
    clock.run(STEP * 2);
    expect(world.dash(a, clock.now)).toBe(true);
    expect(log.dash).toEqual(['a', 'a']);
  });

  it('dashes the way it faces when the stick is let go', () => {
    const { world, clock } = makeWorld();
    const a = world.add('a', 1, 30, 10);
    world.steer(a, -1, 0);
    clock.run(200);
    world.steer(a, 0, 0);
    const x = a.x;
    world.dash(a, clock.now);
    clock.run(DASH_MS);
    expect(a.x).toBeLessThan(x - 4);
  });

  it('stuns whoever a dash runs into: knocked back, no moving or painting, then a moment safe', () => {
    const { world, log, clock } = makeWorld();
    const a = world.add('a', 1, 10, 10);
    const b = world.add('b', 2, 15, 10);
    clock.run(STEP);
    world.steer(a, 1, 0);
    world.dash(a, clock.now);
    clock.run(DASH_MS, () => {
      if (log.stun.length > 0) world.steer(a, 0, 0);
    });
    expect(log.stun).toEqual([{ victim: 'b', by: 'a' }]);
    expect(world.stunned(b, clock.now)).toBe(true);
    // Knocked away from a.
    clock.run(KNOCK_MS);
    expect(b.x).toBeGreaterThan(15 + KNOCK * 0.6);
    const painted = world.floor.counts[2]!;
    const { x, y } = b;
    world.steer(b, 0, 1);
    clock.run(STUN_MS - DASH_MS - KNOCK_MS - 100);
    expect(b.y).toBeCloseTo(y, 5);
    expect(b.x).toBeCloseTo(x, 0);
    expect(world.floor.counts[2]).toBeLessThanOrEqual(painted);
    expect(world.dash(b, clock.now)).toBe(false);
    clock.run(200);
    expect(world.stunned(b, clock.now)).toBe(false);
    expect(log.recover).toEqual(['b']);
    expect(b.y).toBeGreaterThan(y);
    // Safe for a while: a second dash straight away does not stun again.
    world.steer(a, (b.x - a.x) / Math.hypot(b.x - a.x, b.y - a.y), (b.y - a.y) / Math.hypot(b.x - a.x, b.y - a.y));
    world.steer(b, 0, 0);
    a.readyAt = 0;
    world.dash(a, clock.now);
    clock.run(DASH_MS);
    expect(log.stun).toHaveLength(1);
  });

  it('cannot keep one player stunned: after waking they are safe for longer than the dash cooldown', () => {
    expect(GUARD_MS).toBeGreaterThan(DASH_COOLDOWN_MS);
    const { world, log, clock } = makeWorld();
    const a = world.add('a', 1, 10, 10);
    const b = world.add('b', 2, 14, 10);
    // a chases an idle b, dashing at them every time Dash is ready, for half a minute.
    let stunnedFor = 0;
    clock.run(30_000, () => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1;
      world.steer(a, dx / d, dy / d);
      world.dash(a, clock.now);
      if (world.stunned(b, clock.now)) stunnedFor += STEP;
    });
    // Each stun is followed by the whole guard: at most STUN in every STUN + GUARD.
    expect(log.stun.length).toBeGreaterThan(2);
    expect(stunnedFor / 30_000).toBeLessThanOrEqual(STUN_MS / (STUN_MS + GUARD_MS) + 0.02);
  });

  it('stuns both in a head-on dash', () => {
    const { world, log, clock } = makeWorld();
    const a = world.add('a', 1, 10, 10);
    const b = world.add('b', 2, 18, 10);
    world.steer(a, 1, 0);
    world.steer(b, -1, 0);
    world.dash(a, 0);
    world.dash(b, 0);
    clock.run(DASH_MS);
    expect(log.stun.map((s) => s.victim).sort()).toEqual(['a', 'b']);
  });

  it('drops a splat clear of everyone; taking it paints a big circle', () => {
    const { world, log, clock } = makeWorld();
    const a = world.add('a', 1, 6, 6);
    const b = world.add('b', 2, 42, 17);
    clock.run(PICKUP_FIRST_MS - 100);
    expect(world.pickup).toBeNull();
    clock.run(200);
    const pickup = world.pickup!;
    expect(pickup).not.toBeNull();
    expect(log.shown).toBe(1);
    for (const p of [a, b]) expect(Math.hypot(p.x - pickup.x, p.y - pickup.y)).toBeGreaterThanOrEqual(PICKUP_CLEARANCE);
    // Give b's colour a patch under where the splat will go, to be stolen.
    for (let r = Math.floor(pickup.y) - 1; r <= Math.floor(pickup.y) + 1; r++) for (let c = Math.floor(pickup.x) - 1; c <= Math.floor(pickup.x) + 1; c++) world.floor.set(c, r, 2);
    a.x = pickup.x;
    a.y = pickup.y;
    clock.run(600);
    expect(log.taken).toEqual(['a']);
    expect(world.pickup).toBeNull();
    const radius = world.splatRadius;
    expect(radius).toBeCloseTo(splatRadius(48, 23, 2), 5);
    expect(log.splat).toHaveLength(1);
    // It turned most of a circle of that radius to a's colour (a's own brush had the middle already).
    let disc = 0;
    world.floor.disc(pickup.x, pickup.y, radius, () => (disc += 1));
    const cells = log.splat[0]!.cells;
    expect(cells).toBeGreaterThan(disc * 0.75);
    expect(cells).toBeLessThanOrEqual(disc);
    expect(a.stolen).toBeGreaterThanOrEqual(9);
    // Everything within the radius is a's now.
    world.floor.disc(pickup.x, pickup.y, radius - 0.01, (c, r) => expect(world.floor.at(c, r)).toBe(1));
    expect(world.floor.counts[1]).toBeGreaterThanOrEqual(disc);
  });

  it('settles each cell of a splat once, so a rival standing in it neither flickers nor pads the counts', () => {
    for (const rivals of [1, 3]) {
      const { world, log, clock } = makeWorld();
      const a = world.add('a', 1, 4, 4);
      clock.run(PICKUP_FIRST_MS + STEP);
      const pickup = world.pickup!;
      // Rivals standing (and painting) inside where the splat will land.
      const inside = [];
      for (let i = 0; i < rivals; i++) inside.push(world.add(`r${i}`, 2 + i, clampTo(pickup.x + (i - 1) * 2.5, 2, 46), clampTo(pickup.y + 2, 2, 21)));
      clock.run(200);
      a.x = pickup.x;
      a.y = pickup.y;
      let flips = 0;
      const before = [...world.floor.owner];
      let last = before;
      clock.run(SPLAT_GROW_MS + 100, () => {
        const now = [...world.floor.owner];
        // A cell going back to a rival after the splat took it is a flicker.
        for (let i = 0; i < now.length; i++) if (last[i] === 1 && now[i] !== 1 && now[i] !== 0) flips += 1;
        last = now;
      });
      let disc = 0;
      world.floor.disc(pickup.x, pickup.y, world.splatRadius, () => (disc += 1));
      expect(log.splat).toHaveLength(1);
      // Never more than the cells in the circle, and the stealing counted once a cell.
      expect(log.splat[0]!.cells, `${rivals} rivals`).toBeLessThanOrEqual(disc);
      expect(a.stolen, `${rivals} rivals`).toBeLessThanOrEqual(disc);
      // The rivals' own brushes take back what is under them, once: no more than they cover.
      expect(flips, `${rivals} rivals`).toBeLessThanOrEqual(rivals * 9 * 2);
      for (const r of inside) expect(r.stolen).toBeLessThanOrEqual(9 * 2);
    }
  });

  it('counts a stolen cell once a round, however often it changes hands', () => {
    const { world, clock } = makeWorld();
    // Two painters run back and forth past each other on rows close enough that their brushes overlap.
    const a = world.add('a', 1, 5, 10);
    const b = world.add('b', 2, 43, 12.6);
    let t = 0;
    let handovers = 0;
    let last = [...world.floor.owner];
    clock.run(20_000, () => {
      t += STEP;
      const dir = Math.floor(t / 3500) % 2 === 0 ? 1 : -1;
      world.steer(a, dir, 0);
      world.steer(b, -dir, 0);
      const now = [...world.floor.owner];
      for (let i = 0; i < now.length; i++) if (last[i] === 2 && now[i] === 1) handovers += 1;
      last = now;
    });
    // Cells went back and forth many times, but each counts once for a round.
    expect(a.stolen).toBeGreaterThan(4);
    expect(handovers).toBeGreaterThanOrEqual(a.stolen * 2);
    let reachable = 0;
    for (let r = 0; r < 23; r++) for (let c = 0; c < 48; c++) if (r >= 8 && r <= 14) reachable += 1;
    expect(a.stolen).toBeLessThanOrEqual(reachable);
    expect(b.stolen).toBeLessThanOrEqual(reachable);
  });

  it('sizes the splat to the player count: a bigger slice of a fair share with more players, up to a cap', () => {
    for (let n = 2; n <= MAX_SEATS; n++) {
      const { cols, rows } = arenaSize(n);
      const radius = splatRadius(cols, rows, n);
      // About the same size in cells at every count, so it looks the same.
      expect(radius, `${n} players`).toBeGreaterThan(5);
      expect(radius, `${n} players`).toBeLessThan(7);
      // Never more than half a fair share of the floor.
      expect(splatShare(n) * n, `${n} players`).toBeLessThanOrEqual(0.5);
    }
    expect(splatShare(2)).toBeLessThan(splatShare(12) * 6);
  });

  it('takes a splat nobody wants away again, and drops another later', () => {
    const { world, log, clock } = makeWorld();
    world.add('a', 1, 6, 6);
    clock.run(PICKUP_FIRST_MS + STEP);
    expect(world.pickup).not.toBeNull();
    clock.run(PICKUP_LIFE_MS);
    expect(world.pickup).toBeNull();
    clock.run(14_000);
    expect(log.shown).toBe(2);
  });

  it('fades out the paint of a painter who leaves, and nobody steals it from them', () => {
    const { world, clock } = makeWorld();
    const a = world.add('a', 1, 5, 10);
    world.steer(a, 1, 0);
    clock.run(2000);
    expect(world.floor.counts[1]).toBeGreaterThan(40);
    world.remove('a');
    expect(world.painters).toHaveLength(0);
    clock.run(FADE_MS / 2);
    expect(world.floor.counts[1]).toBeGreaterThan(0);
    const b = world.add('b', 2, 5, 10);
    world.steer(b, 1, 0);
    clock.run(FADE_MS / 2 + STEP * 2);
    expect(world.floor.counts[1]).toBe(0);
    expect(b.stolen).toBe(0);
  });

  it('freezes everything when the round is over', () => {
    const { world, clock } = makeWorld();
    const a = world.add('a', 1, 10, 10);
    world.steer(a, 1, 0);
    clock.run(100);
    world.frozen = true;
    const { x } = a;
    const painted = world.floor.counts[1];
    clock.run(500);
    expect(a.x).toBe(x);
    expect(world.floor.counts[1]).toBe(painted);
    expect(world.dash(a, clock.now)).toBe(false);
  });
});

describe('Paint Grab places and points', () => {
  it('gives 3, 2 and 1 by place, shares a place on equal floor, and nothing for no floor', () => {
    expect(ROUND_POINTS).toEqual([3, 2, 1]);
    const r = rankRound([
      { id: 'a', cells: 10 },
      { id: 'b', cells: 40 },
      { id: 'c', cells: 40 },
      { id: 'd', cells: 5 },
      { id: 'e', cells: 0 },
    ]);
    expect(r.map((x) => [x.id, x.place, x.points])).toEqual([
      ['b', 1, 3],
      ['c', 1, 3],
      ['a', 2, 2],
      ['d', 3, 1],
      ['e', 4, 0],
    ]);
    expect(rankRound([{ id: 'a', cells: 0 }, { id: 'b', cells: 0 }]).map((x) => x.points)).toEqual([0, 0]);
  });

  it('ranks the game by points, then by floor held, sharing a place only when both are equal', () => {
    expect(
      rankGame([
        { id: 'a', points: 6, floor: 100 },
        { id: 'b', points: 7, floor: 50 },
        { id: 'c', points: 6, floor: 120 },
        { id: 'd', points: 2, floor: 80 },
        { id: 'e', points: 2, floor: 80 },
      ]),
    ).toEqual([['b'], ['c'], ['a'], ['d', 'e']]);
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
const dash = (t: Play, id: string): void => t.link.event(id, 'dash', { n: 'down' });

/** Steers a player in a slow circle round the floor, frame by frame. */
function wander(t: Play, id: string, frame: number, phase = 0): void {
  const a = frame / 50 + phase;
  t.link.axis(id, 'move', Math.cos(a), Math.sin(a));
}

describe('Paint Grab', () => {
  it('gives every phone a stick, Dash with its cooldown, and their points', () => {
    const t = start({ players: 2 });
    for (const id of ['p1', 'p2']) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move' });
      expect(screen.right).toHaveLength(1);
      expect(screen.right[0]).toMatchObject({ type: 'button', id: 'dash', label: 'Dash', icon: 'dash', cooldownMs: DASH_COOLDOWN_MS });
      expect(screen.status).toMatchObject({ id: 'state', score: 0 });
    }
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 0 },
      { playerId: 'p2', value: 0 },
    ]);
    expect(t.hud.timers.at(-1)).toEqual({ endsAt: ROUND_MS, totalMs: ROUND_MS });
  });

  it('starts everyone on their own spot and moves them with the stick', () => {
    const t = start({ players: 12 });
    t.run(50);
    const spots = Array.from({ length: 12 }, (_, i) => t.avatarOf(`p${i + 1}`)!);
    for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) expect(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y)).toBeGreaterThan(150);
    const before = t.avatarOf('p1')!;
    t.link.axis('p1', 'move', 0, 1);
    t.run(500);
    const after = t.avatarOf('p1')!;
    expect(after.y).toBeGreaterThan(before.y + 50);
  });

  it('dashes on Dash, once per cooldown, with a sound', () => {
    const t = start({ players: 2 });
    t.run(50);
    dash(t, 'p1');
    t.run(50);
    dash(t, 'p1');
    t.run(50);
    expect(t.sfx.filter((s) => s === 'boost')).toHaveLength(1);
    t.run(DASH_COOLDOWN_MS);
    dash(t, 'p1');
    t.run(50);
    expect(t.sfx.filter((s) => s === 'boost')).toHaveLength(2);
  });

  it('stuns a player dashed into: their phone buzzes, Dash locks, and comes back after', async () => {
    const t = start({ players: 2 });
    t.run(50);
    // Run p1 at p2 and dash when close.
    await t.runUntil(() => {
      const a = t.avatarOf('p1')!;
      const b = t.avatarOf('p2')!;
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      t.link.axis('p1', 'move', (b.x - a.x) / d, (b.y - a.y) / d);
      if (d < 250) dash(t, 'p1');
      return status(t, 'p2').title === 'Stunned';
    }, 20_000);
    const screen = t.screen('p2') as GamepadScreen;
    expect(screen.right[0]!.disabled).toBe(true);
    expect(status(t, 'p2').tone).toBe('bad');
    expect(t.sfx).toContain('hit');
    expect(t.avatarOf('p2')!.options.expression).toBe('hit');
    t.run(STUN_MS + 100);
    expect((t.screen('p2') as GamepadScreen).right[0]!.disabled).toBeUndefined();
    expect(status(t, 'p2').title).toBeUndefined();
  });

  it('counts down the last ten seconds, then reveals the round: phones get their place', async () => {
    const t = start({ players: 3 });
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      wander(t, 'p1', frame);
      return t.ctx.time.now() >= ROUND_MS - FINAL_MS - 100;
    }, ROUND_MS);
    expect(t.sfx).not.toContain('tick');
    expect(t.music).not.toContain('tense');
    await t.runUntil(() => {
      frame += 1;
      wander(t, 'p1', frame);
      return t.ctx.time.now() >= ROUND_MS + 50;
    }, 20_000);
    expect(t.sfx.filter((s) => s === 'tick')).toHaveLength(FINAL_MS / 1000);
    expect(t.music).toContain('tense');
    expect(t.sfx).toContain('timer-end');
    expect(t.hud.timers.at(-1)).toBeNull();
    // Nothing given away before the reveal.
    expect(status(t, 'p1')).toMatchObject({ title: 'Time up' });
    await t.runUntil(() => status(t, 'p1').title === 'Round win', 5000);
    expect(t.sfx).toContain('reveal');
    expect(status(t, 'p1')).toMatchObject({ icon: 'crown', tone: 'good', score: 3 });
    expect(status(t, 'p1').text).toMatch(/^\d+%$/);
    // The two who stood still painted the same: they share second.
    expect(status(t, 'p2')).toMatchObject({ place: 2, score: 2 });
    expect(status(t, 'p3')).toMatchObject({ place: 2, score: 2 });
    expect(t.hud.banners.at(-1)).toBe('P1 wins');
    expect(t.hud.scores.at(-1)![0]).toEqual({ playerId: 'p1', value: 3 });
  });

  it('plays three rounds and places by points; the busiest painter wins', async () => {
    const t = start({ players: 2 });
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      wander(t, 'p1', frame);
      return t.session.state === 'ended';
    }, ROUNDS * (ROUND_MS + 10_000));
    await settle();
    expect(t.hud.interstitials).toEqual(['Round 2', 'Round 3']);
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p1'], ['p2']]);
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 9 },
      { playerId: 'p2', value: 6 },
    ]);
  });

  it('shares the win when nobody moves at all', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => t.session.state === 'ended', ROUNDS * (ROUND_MS + 10_000));
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([['p1', 'p2']]);
    expect(t.hud.banners).toContain('Shared win');
  });

  it('runs a full game with twelve, with awards for the floor stolen and the biggest splat', async () => {
    const t = start({ players: 12 });
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      for (let i = 1; i <= 12; i++) {
        if (frame % 12 === i % 12) wander(t, `p${i}`, frame, i * 0.9);
        if (frame % 100 === i * 7) dash(t, `p${i}`);
      }
      return t.session.state === 'ended';
    }, ROUNDS * (ROUND_MS + 10_000));
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements.flat().sort()).toEqual(Array.from({ length: 12 }, (_, i) => `p${i + 1}`).sort());
    const titles = (outcome.result.awards ?? []).map((a) => a.title);
    expect(titles).toContain('Most floor stolen');
    expect(titles).toContain('Biggest splat');
    for (const a of outcome.result.awards ?? []) {
      expect(a.value).toMatch(/^\d+%$/);
      // Shares of the floor: never past the whole of it.
      expect(Number(a.value?.slice(0, -1)), a.title).toBeLessThanOrEqual(100);
    }
    expect(t.sfx).toContain('explode');
  });

  it('shows the scorers only once the bar has filled, in every round, and fades them with the panel', async () => {
    const t = start({ players: 2 });
    const podium = () => t.drawn().filter((d) => d.size === 112);
    let frame = 0;
    for (const r of [1, 2, 3]) {
      await t.runUntil(() => {
        frame += 1;
        wander(t, 'p1', frame);
        return t.saved()?.round === r + 1;
      }, ROUND_MS + 15_000);
      // From the whistle until the phones hear, no scorers on the TV.
      let early = 0;
      await t.runUntil(() => {
        const heard = status(t, 'p1').title === 'Round win';
        if (!heard && podium().length > 0) early += 1;
        return heard;
      }, 5000);
      expect(early, `round ${r}`).toBe(0);
      t.run(800);
      expect(podium().length, `round ${r}`).toBeGreaterThan(0);
      // As the panel goes, the faces go with it.
      if (r < 3) await t.runUntil(() => podium().some((d) => (d.options.alpha ?? 1) < 0.5), 6000);
    }
  });

  it('tells the phone when Dash is really ready, on the server clock, a little after the host would take it', () => {
    const t = start({ players: 2 });
    const button = (id: string) => (t.screen(id) as GamepadScreen).right[0]!;
    t.run(50);
    const pressed = t.link.now;
    dash(t, 'p1');
    t.run(20);
    // Within a step of the press: the ring's end, as the phone's own ring has it.
    expect(Math.abs(button('p1').cooldownUntil! - (pressed + DASH_COOLDOWN_MS))).toBeLessThanOrEqual(40);
    expect(button('p1').disabled).toBeUndefined();
    expect(button('p2').cooldownUntil).toBeUndefined();
  });

  it('keeps Dash in step after a pause: never locked, the cooldown moved on by the pause, and a press when it ends works', () => {
    const t = start({ players: 2 });
    const button = (id: string) => (t.screen(id) as GamepadScreen).right[0]!;
    t.run(50);
    dash(t, 'p1');
    t.run(500);
    t.session.setPaused(true);
    t.run(5000);
    t.session.setPaused(false);
    t.run(20);
    expect(button('p1').disabled).toBeUndefined();
    // The server clock ran on through the pause; the cooldown moved with it.
    const left = button('p1').cooldownUntil! - t.link.now;
    expect(left).toBeGreaterThan(DASH_COOLDOWN_MS - 500 - 100);
    expect(left).toBeLessThanOrEqual(DASH_COOLDOWN_MS - 500 + 20);
    t.run(left);
    dash(t, 'p1');
    t.run(50);
    expect(t.sfx.filter((s) => s === 'boost')).toHaveLength(2);
  });

  it('gives a phone that comes back its Dash cooldown with its screen', () => {
    const t = start({ players: 2 });
    const button = () => (t.screen('p1') as GamepadScreen).right[0]!;
    t.run(50);
    dash(t, 'p1');
    t.run(300);
    t.link.disconnect('p1');
    t.run(300);
    t.link.reconnect('p1');
    t.run(20);
    const left = button().cooldownUntil! - t.link.now;
    expect(left).toBeGreaterThan(DASH_COOLDOWN_MS - 700);
    expect(left).toBeLessThanOrEqual(DASH_COOLDOWN_MS - 600 + 20);
    expect(button().disabled).toBeUndefined();
    // The host takes a press by then, with time to spare for lag.
    t.run(left - DASH_GRACE_MS + 20);
    dash(t, 'p1');
    t.run(50);
    expect(t.sfx.filter((s) => s === 'boost')).toHaveLength(2);
  });

  it('keeps the floor where it is when players leave mid-game', () => {
    const t = start({ players: 12 });
    t.run(100);
    const before = t.avatarOf('p1')!;
    t.link.remove('p12');
    t.link.remove('p11');
    t.link.remove('p10');
    t.run(100);
    const after = t.avatarOf('p1')!;
    expect(after.x).toBeCloseTo(before.x, 5);
    expect(after.y).toBeCloseTo(before.y, 5);
    expect(after.size).toBeCloseTo(before.size, 5);
  });

  it('saves each round, and a refresh replays it with the points kept', async () => {
    const t = start({ players: 3 });
    expect(t.saved()).toMatchObject({ round: 1, size: 3, points: { p1: 0, p2: 0, p3: 0 } });
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      wander(t, 'p2', frame);
      return t.saved()?.round === 2;
    }, ROUND_MS + 5000);
    const saved = t.saved()!;
    // Saved at the whistle, before the reveal: a refresh then goes on to round two.
    expect(saved.points).toEqual({ p1: 2, p2: 3, p3: 2 });
    expect(saved.floor.p2).toBeGreaterThan(saved.floor.p1!);

    const back = start({ players: 3, resume: saved });
    expect(back.saved()).toEqual(saved);
    expect(status(back, 'p2').score).toBe(3);
    expect(back.hud.scores.at(-1)![0]).toEqual({ playerId: 'p2', value: 3 });
    await back.runUntil(() => back.session.state === 'ended', 2 * (ROUND_MS + 10_000));
    expect(back.hud.interstitials).toEqual(['Round 3']);
  });

  it('goes on after a refresh in any break: the next round with the points kept, or the results after the last', async () => {
    const t = start({ players: 3 });
    let frame = 0;
    const play = (until: () => boolean) =>
      t.runUntil(() => {
        frame += 1;
        wander(t, 'p3', frame);
        if (frame % 5 === 0) wander(t, 'p1', frame, 2);
        return until();
      }, 2 * (ROUND_MS + 15_000));
    // On the "Round 3" card: the checkpoint is round 3's, with two rounds' points.
    await play(() => t.hud.interstitials.includes('Round 3'));
    const onCard = t.saved()!;
    expect(onCard.round).toBe(3);
    const twoRounds = Object.values(onCard.points).reduce((a, b) => a + b, 0);
    expect(twoRounds).toBeGreaterThanOrEqual(2 * 3);
    const back = start({ players: 3, resume: onCard });
    expect(back.hud.scores.at(-1)!.map((s) => s.value)).toEqual(Object.values(onCard.points).sort((a, b) => b - a));
    for (const id of ['p1', 'p2', 'p3']) expect(status(back, id).score).toBe(onCard.points[id]);
    expect(back.hud.timers.at(-1)).toEqual({ endsAt: ROUND_MS, totalMs: ROUND_MS });

    // Just after the last whistle: the refresh goes straight to the results, with every round counted.
    await play(() => t.saved()?.round === ROUNDS + 1);
    const last = t.saved()!;
    const final = start({ players: 3, resume: last });
    await settle();
    const outcome = final.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    const expected = rankGame(['p1', 'p2', 'p3'].map((id) => ({ id, points: last.points[id]!, floor: last.floor[id]! })));
    expect(outcome.result.placements).toEqual(expected);
    // And the same as the game would have ended without the refresh.
    await t.runUntil(() => t.session.state === 'ended', 15_000);
    await settle();
    const straight = t.ended[0]!;
    if (straight.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual(straight.result.placements);
    expect(outcome.result.awards).toEqual(straight.result.awards);
  });

  it('keeps the floor it was sized for after a refresh, even if someone has left', () => {
    const t = start({ players: 3, resume: { round: 2, size: 4, points: { p1: 1, p2: 2, p3: 3 }, floor: { p1: 1, p2: 1, p3: 1 }, stolen: {}, splat: {} } as Saved });
    expect(t.saved()).toMatchObject({ round: 2, size: 4 });
  });

  it('ends straight away when refreshed during the last reveal', async () => {
    const t = start({ players: 2, resume: { round: ROUNDS + 1, size: 2, points: { p1: 4, p2: 6 }, floor: { p1: 10, p2: 20 }, stolen: { p1: 3, p2: 0 }, splat: { p1: 0, p2: 0 } } });
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([['p2'], ['p1']]);
    expect(outcome.result.awards).toEqual([{ playerId: 'p1', title: 'Most floor stolen', value: '1%' }]);
  });

  it('takes a kicked player out at once, and plays on', () => {
    const t = start({ players: 3 });
    t.link.axis('p3', 'move', 1, 0);
    t.run(1000);
    t.link.remove('p3');
    t.run(100);
    expect(t.avatarOf('p3')).toBeUndefined();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p2']);
    expect(t.screen('p1')!.template).toBe('gamepad');
    expect(t.session.state).toBe('running');
  });

  it('stops when fewer than two players are left', () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p3');
    t.link.remove('p2');
    t.run(100);
    expect(t.session.state).toBe('ended');
  });

  it('shows a player whose phone has gone as asleep, standing still, and gives the controller back', () => {
    const t = start({ players: 2 });
    t.link.axis('p2', 'move', 1, 0);
    t.run(200);
    t.link.disconnect('p2');
    t.run(100);
    const at = t.avatarOf('p2')!;
    expect(at.options.expression).toBe('asleep');
    t.run(500);
    expect(t.avatarOf('p2')!.x).toBeCloseTo(at.x, 5);
    t.link.reconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).not.toBe('asleep');
    expect(t.screen('p2')!.template).toBe('gamepad');
  });

  it('leaves a late joiner watching', () => {
    const t = start({ players: 2 });
    t.run(100);
    t.link.join(player('p9'));
    t.run(100);
    expect(t.screen('p9')).toBeNull();
    expect(t.avatarOf('p9')).toBeUndefined();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p2']);
  });

  it('draws only with the theme and the players: the canvas never sees a colour of its own', () => {
    const t = start({ players: 4 });
    const colours = new Set<string>();
    const inner = nullContext();
    const recording = new Proxy(inner, {
      set(target, key, value) {
        if ((key === 'fillStyle' || key === 'strokeStyle' || key === 'shadowColor') && typeof value === 'string') colours.add(value);
        return Reflect.set(target, key, value);
      },
    });
    t.stage.begin = () => recording;
    let frame = 0;
    // A round, with a splat taken and a dash or two, then the reveal.
    for (let i = 0; i < 60 * 66; i++) {
      frame += 1;
      wander(t, 'p1', frame);
      if (i % 200 === 0) dash(t, 'p1');
      t.run(1000 / 60);
    }
    expect(colours.size).toBeGreaterThan(1);
    // The test theme gives every colour token as #808080; players bring their own palette colours.
    const palette = new Set(t.ctx.players.flatMap((p) => [p.color.base, p.color.dark, p.color.light, p.color.on]));
    for (const c of colours) expect(c === '#808080' || palette.has(c), c).toBe(true);
  });
});
