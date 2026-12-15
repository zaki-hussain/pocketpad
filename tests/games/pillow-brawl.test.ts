import { afterEach, describe, expect, it } from 'vitest';

import game, { ROUND_MS, ROUNDS, STORM_MS, placementsOf, spreadTags } from '../../client/src/games/pillow-brawl/host.ts';
import type { Saved } from '../../client/src/games/pillow-brawl/host.ts';
import { CENTRE, RAFT_ORDER, WATER, makeRaft, nearestEdge, outside, spawnSpots, viewZoom, waterAt } from '../../client/src/games/pillow-brawl/rafts.ts';
import type { RaftKind } from '../../client/src/games/pillow-brawl/rafts.ts';
import {
  BODY_RADIUS,
  BOP,
  CALM_MS,
  CLIMB_AFTER_MS,
  CLIMB_MS,
  CREDIT_MS,
  DASH_GAP_MS,
  LIFT_AFTER_MS,
  SAFE_MS,
  SWELL_PUSH_MS,
  SWELL_WARN_MS,
  SWING_GAP_MS,
  WALLOP,
  World,
} from '../../client/src/games/pillow-brawl/world.ts';
import type { Brawler, HitKind, WorldEvents } from '../../client/src/games/pillow-brawl/world.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import type { Rect } from '../../client/src/sdk/helpers.ts';
import type { ButtonPart, GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

const KINDS: readonly RaftKind[] = ['square', 'round', 'long'];

// ---------------------------------------------------------------------------
// The rafts
// ---------------------------------------------------------------------------

describe('Pillow Brawl rafts', () => {
  it('plays the three rafts in order, one per round', () => {
    expect(RAFT_ORDER).toEqual(['square', 'round', 'long']);
  });

  it('makes every raft convex, with its edge normals pointing out', () => {
    for (const kind of KINDS) {
      for (const n of [2, 6, 12]) {
        const raft = makeRaft(kind, n);
        expect(outside(raft, CENTRE.x, CENTRE.y)).toBeLessThan(-100);
        raft.points.forEach((a, i) => {
          const b = raft.points[(i + 1) % raft.points.length]!;
          const c = raft.points[(i + 2) % raft.points.length]!;
          // Every other corner lies on the inside of each edge.
          for (const p of raft.points) {
            if (p === a || p === b) continue;
            expect((p.x - a.x) * raft.normals[i]!.x + (p.y - a.y) * raft.normals[i]!.y).toBeLessThan(1e-6);
          }
          // Corners all turn the same way.
          const turn = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
          const first = (raft.points[1]!.x - raft.points[0]!.x) * (raft.points[2]!.y - raft.points[1]!.y) - (raft.points[1]!.y - raft.points[0]!.y) * (raft.points[2]!.x - raft.points[1]!.x);
          expect(Math.sign(turn)).toBe(Math.sign(first));
        });
      }
    }
  });

  it('grows with the player count, from 0.7 of full size to full size at nine', () => {
    for (const kind of KINDS) {
      expect(makeRaft(kind, 2).hw / makeRaft(kind, 9).hw).toBeCloseTo(0.7, 5);
      expect(makeRaft(kind, 12).hw).toBeCloseTo(makeRaft(kind, 9).hw, 5);
      expect(makeRaft(kind, 5).hw).toBeGreaterThan(makeRaft(kind, 3).hw);
    }
  });

  it('leaves water all round every raft for swimmers, inside the TV-safe area and under the score strip', () => {
    expect(WATER.y).toBeGreaterThanOrEqual(150);
    expect(WATER.x).toBeGreaterThanOrEqual(96);
    expect(WATER.x + WATER.w).toBeLessThanOrEqual(1824);
    expect(WATER.y + WATER.h).toBeLessThanOrEqual(1026);
    for (const kind of KINDS) {
      const raft = makeRaft(kind, 12);
      for (const p of raft.points) {
        expect(p.x - WATER.x).toBeGreaterThan(BODY_RADIUS * 3);
        expect(WATER.x + WATER.w - p.x).toBeGreaterThan(BODY_RADIUS * 3);
        expect(p.y - WATER.y).toBeGreaterThan(BODY_RADIUS * 3);
        expect(WATER.y + WATER.h - p.y).toBeGreaterThan(BODY_RADIUS * 3);
      }
    }
  });

  it('keeps every start spot the same distance from the water, give or take', () => {
    for (const kind of KINDS) {
      for (let n = 2; n <= 12; n++) {
        const raft = makeRaft(kind, n);
        const margins = spawnSpots(raft, n).map((s) => -outside(raft, s.x, s.y));
        expect(Math.max(...margins) / Math.min(...margins)).toBeLessThan(1.8);
      }
    }
  });

  it('spreads start spots well inside the edge, apart, and clear of the mast and barrels, for 2 to 12', () => {
    for (const kind of KINDS) {
      for (let n = 2; n <= 12; n++) {
        const raft = makeRaft(kind, n);
        const spots = spawnSpots(raft, n);
        expect(spots).toHaveLength(n);
        for (const s of spots) {
          expect(outside(raft, s.x, s.y)).toBeLessThan(-60);
          for (const post of raft.posts) expect(Math.hypot(s.x - post.x, s.y - post.y)).toBeGreaterThan(post.r + BODY_RADIUS + 20);
        }
        for (let i = 0; i < n; i++) {
          for (let j = i + 1; j < n; j++) expect(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y)).toBeGreaterThan(BODY_RADIUS * 3);
        }
      }
    }
  });

  it('starts a duel on opposite sides, the same distance from the middle', () => {
    for (const kind of KINDS) {
      const [a, b] = spawnSpots(makeRaft(kind, 2), 2);
      expect(a!.y).toBeCloseTo(CENTRE.y, 0);
      expect(b!.y).toBeCloseTo(CENTRE.y, 0);
      expect(CENTRE.x - a!.x).toBeCloseTo(b!.x - CENTRE.x, 5);
    }
  });

  it('measures how far outside the edge a point is', () => {
    const raft = makeRaft('square', 9);
    const right = CENTRE.x + raft.hw;
    expect(outside(raft, right - 10, CENTRE.y)).toBeCloseTo(-10, 5);
    expect(outside(raft, right + 25, CENTRE.y)).toBeCloseTo(25, 5);
    const edge = nearestEdge(raft, right + 25, CENTRE.y);
    expect(edge).toMatchObject({ nx: 1, ny: 0 });
    expect(edge.x).toBeCloseTo(right, 5);
  });
});

// ---------------------------------------------------------------------------
// The world, on its own
// ---------------------------------------------------------------------------

const DT = 1 / 60;
const STEP = 1000 / 60;

function makeWorld(kind: RaftKind = 'square', players = 9, water?: Rect) {
  const raft = makeRaft(kind, players);
  const hits: { by: string; target: string; kind: HitKind; full: boolean }[] = [];
  const splashes: { id: string; by: string | null }[] = [];
  const aboard: string[] = [];
  const sounds: string[] = [];
  const events: WorldEvents = {
    hit: (by, target, kind, full) => hits.push({ by: by.id, target: target.id, kind, full }),
    splash: (b, by) => splashes.push({ id: b.id, by: by?.id ?? null }),
    aboard: (b) => aboard.push(b.id),
    sound: (name) => sounds.push(name),
  };
  const world = new World(raft, events, createRandom(3), water);
  let now = 0;
  const clock = {
    get now() {
      return now;
    },
    /** Steps the world, calling `each` first in every frame. */
    run(ms: number, each?: () => void): void {
      for (let t = 0; t < ms - 1e-6; t += STEP) {
        each?.();
        now += STEP;
        world.step(DT, now);
      }
    },
  };
  /** A tap of Swing, or a hold of `ms`. */
  const swing = (b: Brawler, ms = 80): number => {
    world.windUp(b, now);
    if (ms > 0) clock.run(ms);
    return world.release(b, ms, now);
  };
  return { world, raft, hits, splashes, aboard, sounds, clock, swing };
}

/** How far a brawler glides once knocked, until it stops (stick at rest). */
function glide(b: Brawler, run: (ms: number) => void): number {
  const x = b.x;
  run(2500);
  return b.x - x;
}

describe('Pillow Brawl world', () => {
  it('walks where the stick points and stops when it is let go', () => {
    const { world, clock } = makeWorld();
    const a = world.add('a', CENTRE.x, CENTRE.y, 0);
    world.steer(a, 0, -1);
    clock.run(500);
    expect(a.y).toBeLessThan(CENTRE.y - 100);
    expect(a.facing).toBeCloseTo(-Math.PI / 2, 2);
    world.steer(a, 0, 0);
    clock.run(400);
    expect(Math.hypot(a.wx, a.wy)).toBeLessThan(5);
    // Only the raft's gentle tip moves it now.
    const y = a.y;
    clock.run(500);
    expect(Math.abs(a.y - y)).toBeLessThan(5);
  });

  it('bops whoever is just in front: knocked back, stunned, one star', () => {
    const { world, hits, clock, swing } = makeWorld();
    const a = world.add('a', CENTRE.x - 200, CENTRE.y, 0);
    const b = world.add('b', CENTRE.x - 200 + 90, CENTRE.y, Math.PI);
    expect(swing(a)).toBe(1);
    expect(hits).toEqual([{ by: 'a', target: 'b', kind: 'bop', full: false }]);
    expect(b.stars).toBe(1);
    expect(b.kx).toBeCloseTo(BOP.knock, 0);
    expect(clock.now < b.stunUntil).toBe(true);
    const moved = glide(b, clock.run);
    expect(moved).toBeGreaterThan(80);
    expect(moved).toBeLessThan(160);
  });

  it('misses whoever is behind or out of reach', () => {
    const { world, hits, sounds, swing } = makeWorld();
    const a = world.add('a', CENTRE.x, CENTRE.y, 0);
    world.add('behind', CENTRE.x - 90, CENTRE.y, 0);
    world.add('far', CENTRE.x + BOP.reach + 20, CENTRE.y, 0);
    expect(swing(a)).toBe(0);
    expect(hits).toEqual([]);
    expect(sounds).toContain('whoosh');
  });

  it('holds for a wallop: wider and harder, and fully wound it gives two stars', () => {
    const { world, hits, clock, swing } = makeWorld();
    const a = world.add('a', CENTRE.x - 300, CENTRE.y, 0);
    // Off to the side, outside a bop's arc but inside a wallop's.
    const side = 1.25;
    const b = world.add('b', a.x + Math.cos(side) * 110, a.y + Math.sin(side) * 110, 0);
    expect(swing(a)).toBe(0);
    clock.run(SWING_GAP_MS + 20);
    expect(swing(a, 950)).toBe(1);
    expect(hits.at(-1)).toEqual({ by: 'a', target: 'b', kind: 'wallop', full: true });
    expect(b.stars).toBe(2);
    expect(Math.hypot(b.kx, b.ky)).toBeCloseTo(WALLOP.knockTo, -1);
    // A short hold is a weak wallop, one star.
    const c = world.add('c', CENTRE.x + 200, CENTRE.y, Math.PI);
    world.add('d', CENTRE.x + 200 - 100, CENTRE.y, 0);
    expect(swing(c, 300)).toBe(1);
    expect(hits.at(-1)).toMatchObject({ by: 'c', target: 'd', kind: 'wallop', full: false });
  });

  it('throws a dizzier brawler further', () => {
    const fresh = makeWorld();
    const a1 = fresh.world.add('a', CENTRE.x - 250, CENTRE.y, 0);
    const b1 = fresh.world.add('b', CENTRE.x - 160, CENTRE.y, 0);
    fresh.swing(a1);
    const plain = glide(b1, fresh.clock.run);

    const dizzy = makeWorld();
    const a2 = dizzy.world.add('a', CENTRE.x - 250, CENTRE.y, 0);
    const b2 = dizzy.world.add('b', CENTRE.x - 160, CENTRE.y, 0);
    b2.stars = 3;
    dizzy.swing(a2);
    expect(glide(b2, dizzy.clock.run)).toBeGreaterThan(plain * 1.7);
  });

  it('fades stars one at a time while unhit', () => {
    const { world, clock } = makeWorld();
    const a = world.add('a', CENTRE.x, CENTRE.y, 0);
    a.stars = 3;
    a.calmAt = 0;
    clock.run(CALM_MS + 50);
    expect(a.stars).toBe(2);
    clock.run(CALM_MS * 2);
    expect(a.stars).toBe(0);
  });

  it('knocks a wind-up out with a hit, and rests between swings', () => {
    const { world, clock, swing } = makeWorld();
    const a = world.add('a', CENTRE.x - 200, CENTRE.y, 0);
    const b = world.add('b', CENTRE.x - 110, CENTRE.y, Math.PI);
    expect(world.windUp(b, clock.now)).toBe(true);
    clock.run(300);
    swing(a);
    expect(b.windAt).toBeNull();
    expect(world.release(b, 500, clock.now)).toBe(-1);
    // Straight away again: too soon.
    expect(world.windUp(a, clock.now)).toBe(false);
    clock.run(SWING_GAP_MS + 20);
    expect(world.windUp(a, clock.now)).toBe(true);
  });

  it('walking off the edge splashes in, and scores for nobody', () => {
    const { world, raft, splashes, clock } = makeWorld();
    const a = world.add('a', CENTRE.x + raft.hw - 60, CENTRE.y, 0);
    a.stars = 2;
    clock.run(2000, () => world.steer(a, 1, 0));
    expect(splashes).toEqual([{ id: 'a', by: null }]);
    expect(a.state === 'splash' || a.state === 'swim').toBe(true);
    expect(a.stars).toBe(0);
    expect(outside(raft, a.x, a.y)).toBeGreaterThan(0);
  });

  it('knocked in within three seconds of a hit, the hitter scores it; later, nobody does', () => {
    const first = makeWorld();
    const a = first.world.add('a', CENTRE.x + first.raft.hw - 150, CENTRE.y, 0);
    const b = first.world.add('b', a.x + 90, CENTRE.y, 0);
    b.stars = 5;
    first.swing(a);
    first.clock.run(1500);
    expect(first.splashes).toEqual([{ id: 'b', by: 'a' }]);

    const late = makeWorld();
    const c = late.world.add('c', CENTRE.x, CENTRE.y, 0);
    const d = late.world.add('d', c.x + 90, CENTRE.y, 0);
    late.swing(c);
    late.clock.run(CREDIT_MS + 500);
    late.clock.run(3000, () => late.world.steer(d, 1, 0));
    expect(late.splashes).toEqual([{ id: 'd', by: null }]);
  });

  it('climbs a swimmer back on after a moment, safe until its own swing', () => {
    const { world, raft, aboard, hits, clock, swing } = makeWorld();
    const a = world.add('a', CENTRE.x + raft.hw - 40, CENTRE.y, 0);
    clock.run(600, () => world.steer(a, 1, 0));
    expect(a.state).not.toBe('aboard');
    world.steer(a, 0, 0);
    clock.run(CLIMB_AFTER_MS - 700);
    expect(a.state).toBe('swim');
    clock.run(300 + CLIMB_MS + 50);
    expect(a.state).toBe('aboard');
    expect(aboard).toEqual(['a']);
    expect(outside(raft, a.x, a.y)).toBeLessThan(-BODY_RADIUS);

    // Safe: a swing passes through.
    const b = world.add('b', a.x - 90, a.y, 0);
    swing(b);
    expect(hits).toEqual([]);
    expect(a.stars).toBe(0);
    // Its own swing (away from b) ends it.
    a.facing = 0;
    swing(a);
    expect(a.safeUntil).toBe(0);
    clock.run(SWING_GAP_MS + 20);
    swing(b);
    expect(hits.at(-1)).toMatchObject({ by: 'b', target: 'a' });
  });

  it('lifts a swimmer that stays away back aboard after six seconds', () => {
    const { world, raft, clock } = makeWorld();
    const a = world.add('a', CENTRE.x + raft.hw - 40, CENTRE.y, 0);
    world.steer(a, 1, 0);
    while (a.state === 'aboard') clock.run(STEP);
    clock.run(LIFT_AFTER_MS - 200, () => world.steer(a, 1, 0));
    expect(a.state).toBe('swim');
    clock.run(250 + CLIMB_MS, () => world.steer(a, 1, 0));
    expect(a.state).toBe('aboard');
    expect(clock.now < a.safeUntil).toBe(true);
    expect(a.safeUntil - clock.now).toBeGreaterThan(SAFE_MS - 600);
  });

  it('dashes a short way, and dashing into someone bumps them with no star but the credit', () => {
    const { world, hits, clock } = makeWorld();
    const a = world.add('a', CENTRE.x - 300, CENTRE.y - 150, 0);
    world.steer(a, 1, 0);
    expect(world.dash(a, clock.now)).toBe(true);
    world.steer(a, 0, 0);
    const x = a.x;
    clock.run(400);
    expect(a.x - x).toBeGreaterThan(130);
    expect(world.dash(a, clock.now)).toBe(false);
    clock.run(DASH_GAP_MS);

    const b = world.add('b', a.x + 100, a.y, 0);
    world.steer(a, 1, 0);
    world.dash(a, clock.now);
    world.steer(a, 0, 0);
    clock.run(200);
    expect(hits).toEqual([{ by: 'a', target: 'b', kind: 'bump', full: false }]);
    expect(b.stars).toBe(0);
    expect(b.hitBy).toBe('a');
  });

  it('passes a throw on: a brawler knocked into another sends it on, and its fall counts for the thrower', () => {
    const { world, raft, splashes, clock, swing } = makeWorld();
    const a = world.add('a', CENTRE.x + raft.hw - 330, CENTRE.y, 0);
    const b = world.add('b', a.x + 80, CENTRE.y, 0);
    const c = world.add('c', b.x + 70, CENTRE.y, 0);
    b.stars = 5;
    swing(a, 950);
    clock.run(2500);
    expect(splashes.find((s) => s.id === 'c')).toEqual({ id: 'c', by: 'a' });
  });

  it('tips towards a crowd on one side, and those standing there slide downhill', () => {
    const { world, raft, clock } = makeWorld('square', 4);
    const crowd = [0, 1, 2, 3].map((i) => world.add(`p${i}`, CENTRE.x + raft.hw * 0.7, CENTRE.y - 120 + i * 80, 0));
    clock.run(2000);
    expect(world.tilt.x).toBeGreaterThan(0.5);
    expect(Math.abs(world.tilt.y)).toBeLessThan(0.1);
    expect(crowd[0]!.x).toBeGreaterThan(CENTRE.x + raft.hw * 0.7 + 20);
  });

  it('a swell shoves everyone aboard its way, and a fall from it scores for nobody', () => {
    const { world, raft, splashes, clock } = makeWorld();
    const a = world.add('a', CENTRE.x + raft.hw - 70, CENTRE.y, 0);
    const b = world.add('b', CENTRE.x - raft.hw + 120, CENTRE.y, 0);
    const bx = b.x;
    world.startSwell(0, clock.now);
    clock.run(SWELL_WARN_MS - 50);
    // Only the raft's gentle tip has moved it yet.
    expect(Math.abs(b.x - bx)).toBeLessThan(5);
    expect(world.crest(clock.now)!).toBeLessThan(-raft.hw + 40);
    clock.run(SWELL_PUSH_MS + 600);
    expect(b.x - bx).toBeGreaterThan(60);
    expect(splashes).toEqual([{ id: 'a', by: null }]);
  });

  it('floats a brawler whose phone has gone off in a ring, out of reach, and climbs it back on when it returns', () => {
    const { world, raft, hits, aboard, clock, swing } = makeWorld();
    const a = world.add('a', CENTRE.x, CENTRE.y, 0);
    const b = world.add('b', CENTRE.x + 90, CENTRE.y, 0);
    world.sleep(b, clock.now);
    expect(b.state).toBe('asleep');
    expect(outside(raft, b.x, b.y)).toBeGreaterThan(BODY_RADIUS);
    swing(a);
    expect(hits).toEqual([]);
    clock.run(8000);
    expect(b.state).toBe('asleep');
    world.wake(b, clock.now);
    clock.run(CLIMB_MS + 50);
    expect(b.state).toBe('aboard');
    expect(aboard).toEqual(['b']);
  });

  it('forgets a player who left: a fall after their hit scores for nobody', () => {
    const { world, raft, splashes, clock, swing } = makeWorld();
    const a = world.add('a', CENTRE.x + raft.hw - 150, CENTRE.y, 0);
    const b = world.add('b', a.x + 90, CENTRE.y, 0);
    b.stars = 5;
    swing(a);
    world.remove('a', clock.now);
    clock.run(1500);
    expect(splashes).toEqual([{ id: 'b', by: null }]);
  });

  it('zooms in on a small raft so it still nearly fills the view, and maps its water onto the screen\'s', () => {
    expect(viewZoom(2)).toBeCloseTo(1.35);
    expect(viewZoom(9)).toBe(1);
    expect(viewZoom(12)).toBe(1);
    for (let n = 2; n < 12; n++) expect(viewZoom(n + 1)).toBeLessThanOrEqual(viewZoom(n));
    for (let n = 2; n <= 12; n++) expect(makeRaft('square', n).hw * viewZoom(n)).toBeGreaterThan(makeRaft('square', 12).hw * 0.94);
    expect(waterAt(1)).toEqual(WATER);
    const w = waterAt(1.35);
    expect(CENTRE.x + (w.x - CENTRE.x) * 1.35).toBeCloseTo(WATER.x);
    expect(CENTRE.y + (w.y + w.h - CENTRE.y) * 1.35).toBeCloseTo(WATER.y + WATER.h);
  });

  it('keeps a swimmer flung far off inside the water the screen shows', () => {
    const water = waterAt(viewZoom(2));
    const { world, raft, clock } = makeWorld('square', 2, water);
    const b = world.add('b', CENTRE.x + raft.hw - 40, CENTRE.y, 0);
    b.kx = 2500;
    let far = 0;
    clock.run(3000, () => (far = Math.max(far, b.x)));
    expect(b.state).toBe('swim');
    expect(far).toBeLessThanOrEqual(water.x + water.w - BODY_RADIUS + 1e-6);
    expect(far).toBeGreaterThan(water.x + water.w - BODY_RADIUS - 1);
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
const button = (t: Play, id: string, part: string): ButtonPart => (t.screen(id) as GamepadScreen).right.find((b) => b.id === part)!;
/** Feet, from where the avatar was drawn (it is drawn a little above them). */
const feet = (t: Play, id: string): { x: number; y: number } => {
  const a = t.avatarOf(id)!;
  return { x: a.x, y: a.y + 10 };
};

/** p1 walks up to p2 and bops it until p2 goes in. */
async function bopUntilSplash(t: Play): Promise<void> {
  let frame = 0;
  await t.runUntil(() => {
    frame += 1;
    const a = feet(t, 'p1');
    const b = feet(t, 'p2');
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.hypot(dx, dy) || 1;
    if (d > 90) t.link.axis('p1', 'move', dx / d, dy / d);
    else {
      t.link.axis('p1', 'move', (dx / d) * 0.25, (dy / d) * 0.25);
      if (frame % 25 === 0) {
        t.link.event('p1', 'swing', { n: 'down' });
        t.link.event('p1', 'swing', { n: 'up', ms: 60 });
      }
    }
    return status(t, 'p2').title === 'Splash';
  }, 40_000);
}

/** p1 walks up to p2 and swings, held `ms`, until one lands (heard as `sound`). */
async function landSwing(t: Play, ms: number, sound: 'push' | 'hit'): Promise<void> {
  const count = (): number => t.sfx.filter((s) => s === sound).length;
  const before = count();
  let frame = 0;
  await t.runUntil(() => {
    frame += 1;
    const a = feet(t, 'p1');
    const b = feet(t, 'p2');
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.hypot(dx, dy) || 1;
    if (d > 90) t.link.axis('p1', 'move', dx / d, dy / d);
    else {
      t.link.axis('p1', 'move', (dx / d) * 0.25, (dy / d) * 0.25);
      if (frame % 25 === 0) {
        t.link.event('p1', 'swing', { n: 'down' });
        t.link.event('p1', 'swing', { n: 'up', ms });
      }
    }
    return count() > before;
  }, 30_000);
}

describe('Pillow Brawl', () => {
  it('gives every phone a stick, Swing (tap or hold) and Dash, and its splashes', () => {
    const t = start({ players: 2 });
    for (const id of ['p1', 'p2']) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move' });
      expect(screen.right).toEqual([
        { type: 'button', id: 'swing', label: 'Swing', icon: 'throw', chargeMs: 900, cooldownMs: 380 },
        { type: 'button', id: 'dash', label: 'Dash', icon: 'dash', variant: 'secondary', cooldownMs: 1400 },
      ]);
      expect(screen.status).toEqual({ type: 'status', id: 'state', score: 0 });
    }
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 0 },
      { playerId: 'p2', value: 0 },
    ]);
    expect(t.hud.timers.at(-1)).toEqual({ endsAt: ROUND_MS, totalMs: ROUND_MS });
  });

  it('starts everyone on the raft and apart, twelve of them too', () => {
    for (const n of [2, 12]) {
      const t = start({ players: n });
      t.run(50);
      const raft = makeRaft('square', n);
      const spots = Array.from({ length: n }, (_, i) => feet(t, `p${i + 1}`));
      for (const s of spots) expect(outside(raft, s.x, s.y)).toBeLessThan(-60);
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) expect(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y)).toBeGreaterThan(BODY_RADIUS * 3);
    }
  });

  it('bops a rival overboard: a splash for the bopper, the swimmer told who did it, then back aboard', async () => {
    const t = start({ players: 2 });
    await bopUntilSplash(t);
    expect(t.sfx).toContain('push');
    expect(t.sfx).toContain('fall');
    expect(t.sfx).toContain('score');
    expect(status(t, 'p1').score).toBe(1);
    expect(status(t, 'p2')).toMatchObject({ title: 'Splash', text: 'by P1', tone: 'warn' });
    expect(button(t, 'p2', 'swing').disabled).toBe(true);
    expect(button(t, 'p2', 'dash')).toMatchObject({ label: 'Paddle', variant: 'primary' });
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 1 },
      { playerId: 'p2', value: 0 },
    ]);
    // It swims back and climbs on.
    t.link.axis('p1', 'move', 0, 0);
    await t.runUntil(() => status(t, 'p2').title === undefined, 8000);
    expect(button(t, 'p2', 'swing').disabled).toBeUndefined();
    expect(button(t, 'p2', 'dash')).toEqual({ type: 'button', id: 'dash', label: 'Dash', icon: 'dash', variant: 'secondary', cooldownMs: 1400 });
    expect(status(t, 'p2')).toEqual({ type: 'status', id: 'state', score: 0 });
  });

  it('brings a storm for the last fifteen seconds, with swells all round', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => t.hud.banners.includes('Storm'), ROUND_MS);
    expect(t.link.now).toBeGreaterThanOrEqual(ROUND_MS - STORM_MS - 100);
    expect(t.music).toContain('tense');
    expect(t.sfx.filter((s) => s === 'whoosh').length).toBeGreaterThanOrEqual(3);
  });

  it('ends a round on time: every phone shows Time with its splashes and place, and the next round is saved at once', async () => {
    const t = start({ players: 3 });
    expect(t.saved()).toEqual({ round: 1, splashes: { p1: 0, p2: 0, p3: 0 }, falls: { p1: 0, p2: 0, p3: 0 }, bops: { p1: 0, p2: 0, p3: 0 }, wallops: { p1: 0, p2: 0, p3: 0 } });
    await bopUntilSplash(t);
    await t.runUntil(() => t.screen('p1')!.template === 'message', ROUND_MS);
    expect(status(t, 'p1')).toMatchObject({ title: 'Time', score: 1, place: 1 });
    expect(status(t, 'p2')).toMatchObject({ title: 'Time', score: 0 });
    expect(t.hud.banners).toContain('P1 leads');
    // Saved before the break, so a refresh in it goes on to round 2.
    expect(t.saved()!.round).toBe(2);
    expect(t.saved()!.splashes).toEqual({ p1: 1, p2: 0, p3: 0 });
    expect(t.saved()!.falls.p2).toBeGreaterThanOrEqual(1);
    expect(t.saved()!.bops.p1).toBeGreaterThanOrEqual(1);
    await t.runUntil(() => t.screen('p1')!.template === 'gamepad', 10_000);
    expect(t.hud.interstitials).toContain('Round 2');
  });

  it('after a refresh in the last break, goes straight to the results', async () => {
    const saved: Saved = { round: ROUNDS + 1, splashes: { p1: 1, p2: 3 }, falls: { p1: 3, p2: 1 }, bops: { p1: 0, p2: 2 }, wallops: { p1: 0, p2: 0 } };
    const t = start({ players: 2, resume: saved });
    t.run(100);
    await settle();
    expect(t.session.state).toBe('ended');
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([['p2'], ['p1']]);
    expect(outcome.result.awards).toEqual([{ playerId: 'p2', title: 'Most bops', value: '2' }]);
  });

  it('resumes after a host refresh in the saved round, with the splashes kept', async () => {
    const saved: Saved = { round: 3, splashes: { p1: 4, p2: 6 }, falls: { p1: 2, p2: 1 }, bops: { p1: 9, p2: 7 }, wallops: { p1: 1, p2: 0 } };
    const t = start({ players: 2, resume: saved });
    expect(t.saved()).toEqual(saved);
    expect(status(t, 'p2').score).toBe(6);
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 4 },
      { playerId: 'p2', value: 6 },
    ]);
    // The third raft is the long one, and a duel starts at its two ends, turned two places by round 3.
    t.run(50);
    const [left, right] = spawnSpots(makeRaft('long', 2), 2);
    expect(feet(t, 'p1').x).toBeCloseTo(left!.x, 0);
    expect(feet(t, 'p2').x).toBeCloseTo(right!.x, 0);
    // The last round: when it ends, so does the game, ranked by splashes.
    await t.runUntil(() => t.session.state === 'ended', ROUND_MS + 10_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p2'], ['p1']]);
    expect(outcome.result.awards).toEqual([
      { playerId: 'p1', title: 'Most bops', value: '9' },
      { playerId: 'p1', title: 'Wallops', value: '1' },
    ]);
    expect(t.hud.banners).toContain('P2 wins');
  });

  it('breaks a tie on splashes by fewer falls, and shares the place when that ties too', () => {
    expect(
      placementsOf([
        { id: 'p1', splashes: 3, falls: 2 },
        { id: 'p2', splashes: 3, falls: 1 },
        { id: 'p3', splashes: 3, falls: 2 },
        { id: 'p4', splashes: 1, falls: 0 },
        { id: 'p5', splashes: 5, falls: 9 },
      ]),
    ).toEqual([['p5'], ['p2'], ['p1', 'p3'], ['p4']]);
  });

  it('calls a round level on splashes a tie, though falls still split the results, and gives no awards nobody earned', async () => {
    const saved: Saved = { round: 3, splashes: { p1: 2, p2: 2 }, falls: { p1: 0, p2: 3 }, bops: {}, wallops: {} };
    const t = start({ players: 2, resume: saved });
    // Nobody swings, so a swell may wash someone in, but nobody scores.
    await t.runUntil(() => t.session.state === 'ended', ROUND_MS + 10_000);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(t.hud.banners.at(-1)).toBe('Tied');
    expect(outcome.result.placements.flat().sort()).toEqual(['p1', 'p2']);
    expect(outcome.result.awards).toEqual([]);
  });

  it('counts quick bops and full wallops apart for the awards', async () => {
    // Round 1's raft has nothing on deck between the two of them.
    const t = start({ players: 2 });
    await landSwing(t, 60, 'push');
    await landSwing(t, 60, 'push');
    await landSwing(t, 950, 'hit');
    t.link.axis('p1', 'move', 0, 0);
    await t.runUntil(() => t.saved()?.round === 2, ROUND_MS + 10_000);
    expect(t.saved()!.bops).toEqual({ p1: 2, p2: 0 });
    expect(t.saved()!.wallops).toEqual({ p1: 1, p2: 0 });
  });

  for (const n of [2, 12]) {
    it(`plays three whole rounds with ${n} players, then ranks everyone`, async () => {
      const t = start({ players: n });
      let frame = 0;
      await t.runUntil(() => {
        frame += 1;
        for (let i = 1; i <= n; i++) {
          const id = `p${i}`;
          const a = (frame / 50 + i * 1.7) * 1.3;
          if (frame % 12 === i % 12) t.link.axis(id, 'move', Math.cos(a) * 0.8, Math.sin(a) * 0.8);
          if (frame % 30 === i) t.link.event(id, 'swing', { n: 'down' });
          if (frame % 30 === (i + 4 + (i % 3) * 20) % 30) t.link.event(id, 'swing', { n: 'up', ms: ((i * 97) % 9) * 120 });
          if (frame % 90 === i * 7) t.link.event(id, 'dash', { n: 'down' });
        }
        return t.session.state === 'ended';
      }, ROUNDS * (ROUND_MS + 10_000));
      await settle();
      const outcome = t.ended[0]!;
      expect(outcome.type).toBe('finished');
      if (outcome.type !== 'finished') return;
      expect(outcome.result.placements.flat().sort()).toEqual(Array.from({ length: n }, (_, i) => `p${i + 1}`).sort());
      expect(t.hud.interstitials).toEqual(['Round 2', 'Round 3']);
      expect(t.sfx).toContain('fall');
      expect(t.sfx).toContain('round-end');
    });
  }

  it('spreads name tags that would overlap, and leaves the rest alone', () => {
    const tags = [
      { x: 1290, y: 630, w: 230, h: 48 },
      { x: 1400, y: 636, w: 230, h: 48 },
      { x: 1320, y: 640, w: 120, h: 48 },
      { x: 400, y: 640, w: 200, h: 48 },
    ];
    const shifts = spreadTags(tags);
    expect(shifts[3]).toBe(0);
    const moved = tags.map((t, i) => ({ ...t, y: t.y + shifts[i]! }));
    for (let i = 0; i < moved.length; i++) {
      for (let j = i + 1; j < moved.length; j++) {
        const a = moved[i]!;
        const b = moved[j]!;
        const apart = Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2;
        expect(apart).toBe(true);
      }
    }
    // The one that was higher stays higher.
    expect(moved[0]!.y).toBeLessThan(moved[1]!.y);
  });

  it('keeps spread tags on screen: two side by side at the bottom edge stack upwards', () => {
    const bottom = 1074;
    const tags = [
      { x: 700, y: 1080, w: 120, h: 36 },
      { x: 760, y: 1070, w: 120, h: 36 },
      { x: 300, y: 100, w: 120, h: 36 },
    ];
    const shifts = spreadTags(tags, 150, bottom);
    const moved = tags.map((t, i) => ({ ...t, y: t.y + shifts[i]! }));
    for (const t of moved) {
      expect(t.y - t.h / 2).toBeGreaterThanOrEqual(150 - 1e-6);
      expect(t.y + t.h / 2).toBeLessThanOrEqual(bottom + 1e-6);
    }
    expect(Math.abs(moved[0]!.y - moved[1]!.y)).toBeGreaterThanOrEqual(36);
    expect(moved[1]!.y).toBeLessThan(moved[0]!.y);
  });

  it('takes a kicked player out at once, and plays on', () => {
    const t = start({ players: 3 });
    t.run(500);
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

  it('floats a player whose phone has gone off the raft, asleep, and climbs them back on when it returns', () => {
    const t = start({ players: 2 });
    t.run(200);
    // The strip is drawn again at each change, so it shows who is away.
    let strips = t.hud.scores.length;
    t.link.disconnect('p2');
    t.run(200);
    expect(t.hud.scores.length).toBeGreaterThan(strips);
    const raft = makeRaft('square', 2);
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    expect(outside(raft, feet(t, 'p2').x, feet(t, 'p2').y)).toBeGreaterThan(BODY_RADIUS);
    expect(button(t, 'p2', 'swing').disabled).toBe(true);
    expect(button(t, 'p2', 'dash').label).toBe('Paddle');
    expect(status(t, 'p2').title).toBeUndefined();
    t.run(8000);
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    strips = t.hud.scores.length;
    t.link.reconnect('p2');
    t.run(CLIMB_MS + 300);
    expect(t.hud.scores.length).toBeGreaterThan(strips + 1);
    expect(t.avatarOf('p2')!.options.expression).not.toBe('asleep');
    expect(outside(raft, feet(t, 'p2').x, feet(t, 'p2').y)).toBeLessThan(0);
    expect(button(t, 'p2', 'swing').disabled).toBeUndefined();
    expect(button(t, 'p2', 'dash').label).toBe('Dash');
  });
});
