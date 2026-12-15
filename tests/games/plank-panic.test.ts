import { afterEach, describe, expect, it } from 'vitest';

import game, { FEET_K, LIVES_DROP, ROUNDS, ROUND_LIMIT_S, TAG_RISE, TAG_SCALE, WALKER_SIZE, WIN_ROUNDS } from '../../client/src/games/plank-panic/host.ts';
import type { Saved } from '../../client/src/games/plank-panic/host.ts';
import { CENTRE, HALF, MAPS, MAX_WAVES, SPAWN_COUNT, buildLayout, isConnected, mirrorsOf, reachOf, spawnsFor } from '../../client/src/games/plank-panic/maps.ts';
import type { Layout, Section } from '../../client/src/games/plank-panic/maps.ts';
import {
  BODY_RADIUS,
  CREDIT_MS,
  FOOT,
  FRICTION,
  LIVES,
  PUSH_ARC,
  PUSH_COOLDOWN_MS,
  PUSH_GAP_MS,
  PUSH_REACH,
  PUSH_SPEED,
  RESPAWN_MS,
  SAFE_MS,
  SPEED,
  STUN_MS,
  WARN_MS,
  World,
  waveTimes,
} from '../../client/src/games/plank-panic/world.ts';
import type { FallCause, Walker, WorldEvents } from '../../client/src/games/plank-panic/world.ts';
import { safeArea } from '../../client/src/sdk/helpers.ts';
import type { GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { player } from '../sdk/fakes.ts';
import { playGame, settle } from './harness.ts';

const DT = 1 / 60;
const STEP = 1000 / 60;
/** The bottom of the TV's score strip at its deepest: two rows of full cells with hearts (6 to 8 players), measured
 * on the host at 226, and its 7.2 px drop shadow. With 9 to 12 players the cells are smaller (202). */
const STRIP_BOTTOM = 234;

// ---------------------------------------------------------------------------
// The maps
// ---------------------------------------------------------------------------

const layouts = MAPS.map((def) => buildLayout(def));
const mirrorX = (s: Section): Section => ({ ...s, x: 2 * CENTRE.x - s.x - s.w });
const mirrorY = (s: Section): Section => ({ ...s, y: 2 * CENTRE.y - s.y - s.h });
const same = (a: Section, b: Section): boolean => a.kind === b.kind && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

describe('Plank Panic maps', () => {
  it('has a few maps, each fully joined up', () => {
    expect(layouts.length).toBeGreaterThanOrEqual(3);
    for (const layout of layouts) {
      if (!isConnected(layout.sections)) throw new Error(`${layout.name} is cut up`);
    }
  });

  it('mirrors every map both ways, and mirror images crumble together', () => {
    for (const layout of layouts) {
      for (const s of layout.sections) {
        for (const m of [mirrorX(s), mirrorY(s), mirrorX(mirrorY(s))]) {
          const twin = layout.sections.find((o) => same(o, m));
          if (!twin) throw new Error(`${layout.name}: section ${s.id} has no mirror image`);
          expect(twin.wave).toBe(s.wave);
        }
      }
    }
  });

  it('keeps every map inside the TV-safe area, with the name tag of a walker at the top clear of the score strip and clock', () => {
    const safe = safeArea();
    for (const layout of layouts) {
      for (const s of layout.sections) {
        expect(s.x).toBeGreaterThanOrEqual(CENTRE.x - HALF.x);
        expect(s.x + s.w).toBeLessThanOrEqual(CENTRE.x + HALF.x);
        expect(s.y).toBeGreaterThanOrEqual(CENTRE.y - HALF.y);
        expect(s.y + s.h).toBeLessThanOrEqual(CENTRE.y + HALF.y);
      }
    }
    expect(CENTRE.x - HALF.x).toBeGreaterThanOrEqual(safe.x);
    expect(CENTRE.x + HALF.x).toBeLessThanOrEqual(safe.x + safe.w);
    // The highest a walker's feet can be, and its name tag's top edge (the tag is 1.5 of its font, 28 px at scale 1).
    const topFeet = CENTRE.y - HALF.y - FOOT;
    const tagTop = topFeet - WALKER_SIZE * FEET_K - WALKER_SIZE * TAG_RISE - (28 * TAG_SCALE * 1.5) / 2;
    // The strip at its deepest, and the round clock (it ends at 186 with its shadow, measured; 198 in the platform kit).
    // The map is placed once, for any number of players.
    expect(tagTop).toBeGreaterThanOrEqual(STRIP_BOTTOM);
    expect(STRIP_BOTTOM).toBeGreaterThan(198);
    // The lowest a walker's feet can be, and its lives under them.
    const bottomFeet = CENTRE.y + HALF.y + FOOT;
    expect(bottomFeet + LIVES_DROP + 6).toBeLessThanOrEqual(safe.y + safe.h);
    expect(TAG_SCALE).toBeGreaterThanOrEqual(0.72);
  });

  it('crumbles from the outside in, in at most a few waves, and the middle never goes', () => {
    for (const layout of layouts) {
      expect(layout.waves).toBeGreaterThanOrEqual(4);
      expect(layout.waves).toBeLessThanOrEqual(MAX_WAVES);
      const core = layout.sections.filter((s) => s.kind === 'core');
      expect(core.length).toBe(1);
      expect(core[0]!.wave).toBe(-1);
      const rest = layout.sections.filter((s) => s.kind !== 'core');
      for (const a of rest) {
        expect(a.wave).toBeGreaterThanOrEqual(0);
        for (const b of rest) if (reachOf(a) > reachOf(b) + 1e-9) expect(a.wave).toBeLessThanOrEqual(b.wave);
      }
      // The last wave goes well before the round's time limit.
      expect(waveTimes(layout.waves - 1).goneAt).toBeLessThanOrEqual((ROUND_LIMIT_S - 20) * 1000);
    }
  });

  it('gives twelve spawns on solid planks, well apart, filled as mirror images', () => {
    for (const layout of layouts) {
      expect(layout.spawns).toHaveLength(SPAWN_COUNT);
      const world = new World(layout, 0, quietEvents());
      for (const [i, p] of [...layout.spawns, ...layout.trio].entries()) {
        // Room to stand: a body's width of planks all round.
        if (world.margin(p.x, p.y) < BODY_RADIUS) throw new Error(`${layout.name}: spawn ${i} is near an edge`);
        const on = layout.sections.find((s) => p.x >= s.x && p.x <= s.x + s.w && p.y >= s.y && p.y <= s.y + s.h)!;
        // Nobody starts on a section that goes in the first wave.
        expect(on.wave === -1 || on.wave > 0 || waveTimes(on.wave).warnAt >= 15_000).toBe(true);
      }
      // At every count, nobody starts within a push and a step of anyone else.
      for (let n = 2; n <= SPAWN_COUNT; n++) {
        const spots = spawnsFor(layout, n);
        expect(spots).toHaveLength(n);
        for (const [i, p] of spots.entries()) {
          for (const q of spots.slice(i + 1)) {
            const d = Math.hypot(p.x - q.x, p.y - q.y);
            if (d < PUSH_REACH + BODY_RADIUS * 2) throw new Error(`${layout.name} at ${n}: two spawns ${Math.round(d)} px apart`);
          }
        }
      }
      // Two players start as mirror images through the middle; four, at the four mirror images.
      const [a, b, c, d] = layout.spawns;
      expect(a!.x + b!.x).toBe(2 * CENTRE.x);
      expect(a!.y + b!.y).toBe(2 * CENTRE.y);
      const quad = mirrorsOf(a!.x - CENTRE.x, a!.y - CENTRE.y).map(([x, y]) => `${x + CENTRE.x},${y + CENTRE.y}`);
      expect([a, b, c, d].map((p) => `${p!.x},${p!.y}`).sort()).toEqual(quad.sort());
      // Every spawn is as far from the middle as its mirror images.
      const reach = (p: { x: number; y: number }) => Math.hypot(p.x - CENTRE.x, p.y - CENTRE.y);
      expect(reach(a!)).toBe(reach(b!));
      // Three players: the two sides and the bottom, so each one's nearest rival is as far away.
      const trio = spawnsFor(layout, 3);
      const nearest = trio.map((p) => Math.min(...trio.filter((q) => q !== p).map((q) => Math.hypot(p.x - q.x, p.y - q.y))));
      for (const n of nearest) expect(n).toBeCloseTo(nearest[0]!, 0);
      expect(trio[0]!.x + trio[1]!.x).toBe(2 * CENTRE.x);
      expect(trio[2]!.x).toBe(CENTRE.x);
    }
  });

  it('treats mirror-image spots alike: on the planks in one corner is on them in every corner', () => {
    for (const layout of layouts) {
      const world = new World(layout, 0, quietEvents());
      // Every edge of every section, exactly, and just either side of it.
      const xs = new Set<number>();
      const ys = new Set<number>();
      for (const s of layout.sections) {
        for (const x of [s.x, s.x + s.w]) for (const k of [-FOOT - 1, -FOOT, 0, FOOT, FOOT + 1]) xs.add(x + k);
        for (const y of [s.y, s.y + s.h]) for (const k of [-FOOT - 1, -FOOT, 0, FOOT, FOOT + 1]) ys.add(y + k);
      }
      for (const x of xs) {
        for (const y of ys) {
          const here = world.standing(x, y);
          expect(world.standing(2 * CENTRE.x - x, y)).toBe(here);
          expect(world.standing(x, 2 * CENTRE.y - y)).toBe(here);
          expect(world.standing(2 * CENTRE.x - x, 2 * CENTRE.y - y)).toBe(here);
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------
// The world, on its own
// ---------------------------------------------------------------------------

function quietEvents(): WorldEvents {
  return { fell() {}, respawned() {}, safeEnded() {}, pushed() {}, warning() {}, crumbled() {} };
}

/** A test layout: one long beam across the middle, 80 wide, a pad at each end, and a core that never goes. */
function beamLayout(): Layout {
  const sections: Section[] = [
    { id: 0, kind: 'beam', x: 560, y: 560, w: 800, h: 80, wave: 1 },
    { id: 1, kind: 'pad', x: 360, y: 500, w: 200, h: 200, wave: 0 },
    { id: 2, kind: 'pad', x: 1360, y: 500, w: 200, h: 200, wave: 0 },
    { id: 3, kind: 'core', x: 900, y: 540, w: 120, h: 120, wave: -1 },
  ];
  return { name: 'Test', sections, spawns: [], trio: [], waves: 2 };
}

/** A test layout: one big pad, room to walk about without falling. */
function padLayout(): Layout {
  return { name: 'Pad', sections: [{ id: 0, kind: 'core', x: 360, y: 300, w: 1200, h: 600, wave: -1 }], spawns: [], trio: [], waves: 0 };
}

function makeWorld(layout = beamLayout()) {
  const falls: { id: string; cause: FallCause; by: string | null; lives: number }[] = [];
  const pushes: { by: string; hit: string[]; blocked: string[] }[] = [];
  const respawns: string[] = [];
  const safeEnds: string[] = [];
  const warned: number[] = [];
  const crumbled: number[] = [];
  const events: WorldEvents = {
    fell: (w, cause, by) => falls.push({ id: w.id, cause, by: by?.id ?? null, lives: w.lives }),
    respawned: (w) => respawns.push(w.id),
    safeEnded: (w) => safeEnds.push(w.id),
    pushed: (by, hit, blocked) => pushes.push({ by: by.id, hit: hit.map((w) => w.id), blocked: blocked.map((w) => w.id) }),
    warning: (wave) => warned.push(wave),
    crumbled: (wave) => crumbled.push(wave),
  };
  const world = new World(layout, 0, events);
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
  return { world, falls, pushes, respawns, safeEnds, warned, crumbled, clock };
}

/** Points a walker the given way, as a stick held briefly would. */
function face(w: Walker, angle: number): void {
  w.facing = angle;
}

describe('Plank Panic world', () => {
  it('walks where the stick points, at walking speed', () => {
    const { world, clock } = makeWorld();
    const a = world.addWalker('a', 700, 600);
    world.steer(a, 1, 0);
    clock.run(1000);
    expect(a.vx).toBeCloseTo(SPEED, 0);
    expect(a.x).toBeGreaterThan(700 + SPEED * 0.75);
    expect(Math.abs(a.y - 600)).toBeLessThan(1);
    expect(a.facing).toBeCloseTo(0);
  });

  it('slides a little after the stick is let go, then stops', () => {
    const { world, clock } = makeWorld();
    const a = world.addWalker('a', 700, 600);
    world.steer(a, 1, 0);
    clock.run(1000);
    const x = a.x;
    world.steer(a, 0, 0);
    clock.run(1500);
    const slide = a.x - x;
    // About speed / friction: a little, not a skid off the end.
    expect(slide).toBeGreaterThan(SPEED / FRICTION / 2);
    expect(slide).toBeLessThan(SPEED / FRICTION * 1.5);
    expect(Math.abs(a.vx)).toBeLessThan(1);
  });

  it('carries on sideways for a moment when turning: the slide', () => {
    const { world, clock } = makeWorld(padLayout());
    const a = world.addWalker('a', 700, 600);
    world.steer(a, 1, 0);
    clock.run(1000);
    const x = a.x;
    world.steer(a, 0, -1);
    clock.run(400);
    expect(a.x - x).toBeGreaterThan(15);
    expect(a.vy).toBeLessThan(-SPEED * 0.9);
  });

  it('pushes whoever is right in front, away from the pusher', () => {
    const { world, pushes, clock } = makeWorld();
    const a = world.addWalker('a', 800, 600);
    const b = world.addWalker('b', 800 + PUSH_REACH - 10, 600);
    face(a, 0);
    expect(world.push(a, clock.now)).toEqual([b]);
    expect(b.vx).toBeCloseTo(PUSH_SPEED);
    expect(b.pushedBy).toBe('a');
    expect(b.stunUntil).toBe(clock.now + STUN_MS);
    expect(pushes).toEqual([{ by: 'a', hit: ['b'], blocked: [] }]);
  });

  it('misses anyone out of reach, behind, or off to the side', () => {
    const { world, clock } = makeWorld();
    const a = world.addWalker('a', 800, 600);
    const far = world.addWalker('far', 800 + PUSH_REACH + 5, 600);
    const behind = world.addWalker('behind', 740, 600);
    const side = world.addWalker('side', 800 + Math.cos(PUSH_ARC + 0.15) * 80, 600 + Math.sin(PUSH_ARC + 0.15) * 80);
    face(a, 0);
    expect(world.push(a, clock.now)).toEqual([]);
    for (const w of [far, behind, side]) expect(w.pushedBy).toBeNull();
    // A miss steps the pusher forward.
    expect(a.vx).toBeGreaterThan(0);
  });

  it('pushes again only after a short rest', () => {
    const { world, clock } = makeWorld();
    const a = world.addWalker('a', 800, 600);
    world.addWalker('b', 880, 600);
    face(a, 0);
    expect(world.push(a, clock.now)).not.toBeNull();
    clock.run(PUSH_GAP_MS - 50);
    expect(world.push(a, clock.now)).toBeNull();
    clock.run(100);
    expect(world.push(a, clock.now)).not.toBeNull();
    // The phone's button rests a little longer than the game insists on, so lag never eats a press.
    expect(PUSH_COOLDOWN_MS).toBeGreaterThan(PUSH_GAP_MS);
  });

  it('knocks someone off a beam with a push from the side, and counts it for the pusher', () => {
    const { world, falls, clock } = makeWorld();
    const a = world.addWalker('a', 800, 600);
    const b = world.addWalker('b', 800, 600 - 70);
    face(a, -Math.PI / 2);
    world.push(a, clock.now);
    clock.run(600);
    expect(falls).toEqual([{ id: 'b', cause: 'pushed', by: 'a', lives: LIVES - 1 }]);
    expect(b.state).toBe('falling');
  });

  it('sends someone pushed well over a beam width, less if they lean against it', () => {
    const slide = (lean: number): number => {
      const { world, falls, clock } = makeWorld(padLayout());
      const a = world.addWalker('a', 600, 600);
      const b = world.addWalker('b', 660, 600);
      face(a, 0);
      world.push(a, clock.now);
      let furthest = 0;
      clock.run(1500, () => {
        world.steer(b, lean, 0);
        furthest = Math.max(furthest, b.x - 660);
      });
      expect(falls).toEqual([]);
      return furthest;
    };
    const idle = slide(0);
    const leaning = slide(-1);
    // Off any beam (80 wide) from its middle, but not off a big pad from its middle.
    expect(idle).toBeGreaterThan(100);
    expect(idle).toBeLessThan(170);
    expect(leaning).toBeLessThan(idle - 20);
    expect(leaning).toBeGreaterThan(60);
  });

  it('counts walking off the edge as a slip, and a push long ago is forgotten', () => {
    const { world, falls, clock } = makeWorld();
    const a = world.addWalker('a', 800, 600);
    const b = world.addWalker('b', 880, 600);
    face(a, 0);
    world.push(a, clock.now);
    clock.run(CREDIT_MS + 500);
    expect(falls).toEqual([]);
    world.steer(b, 0, 1);
    clock.run(1000);
    expect(falls).toEqual([{ id: 'b', cause: 'slipped', by: null, lives: LIVES - 1 }]);
  });

  it('counts a fall soon after walking hard into someone for the one who walked into it', () => {
    // b stands near the pad's lower edge; a walks into it from above at full speed and knocks it off.
    const { world, falls, clock } = makeWorld(padLayout());
    world.addWalker('b', 900, 885);
    const a = world.addWalker('a', 900, 885 - 240);
    clock.run(1000, () => world.steer(a, 0, 1));
    expect(falls[0]).toEqual({ id: 'b', cause: 'pushed', by: 'a', lives: LIVES - 1 });
    // A credit lasts about as long as a push's slide: well under the old 2.5 s.
    expect(CREDIT_MS).toBeLessThanOrEqual(1200);
    expect(CREDIT_MS).toBeGreaterThan(STUN_MS * 2);
  });

  it('comes back after a fall, safe for a moment, until the lives run out', () => {
    const { world, falls, respawns, safeEnds, clock } = makeWorld();
    const a = world.addWalker('a', 800, 600);
    for (let i = 1; i <= LIVES; i++) {
      world.steer(a, 0, 1);
      clock.run(800, () => world.steer(a, 0, 1));
      expect(falls.length).toBe(i);
      world.steer(a, 0, 0);
      if (i < LIVES) {
        expect(a.state).toBe('falling');
        clock.run(RESPAWN_MS);
        expect(a.state).toBe('standing');
        expect(world.standing(a.x, a.y)).toBe(true);
        expect(world.isSafe(a, clock.now)).toBe(true);
        clock.run(SAFE_MS + 50);
        expect(world.isSafe(a, clock.now)).toBe(false);
        expect(safeEnds.length).toBe(i);
      }
    }
    expect(a.state).toBe('out');
    expect(a.lives).toBe(0);
    clock.run(RESPAWN_MS * 2);
    expect(a.state).toBe('out');
    expect(respawns.length).toBe(LIVES - 1);
  });

  it('while safe, cannot be pushed or walk off an edge; pushing ends the safety', () => {
    const { world, falls, pushes, safeEnds, clock } = makeWorld();
    const a = world.addWalker('a', 800, 600);
    world.steer(a, 0, 1);
    clock.run(800);
    world.steer(a, 0, 0);
    clock.run(RESPAWN_MS);
    expect(world.isSafe(a, clock.now)).toBe(true);
    // A rival right in front pushes: nothing happens to it.
    const b = world.addWalker('b', a.x - 60, a.y);
    face(b, 0);
    world.push(b, clock.now);
    expect(pushes.at(-1)).toEqual({ by: 'b', hit: [], blocked: ['a'] });
    expect(a.pushedBy).toBeNull();
    // It walks at the edge, and the edge holds.
    world.steer(a, 0, 1);
    clock.run(800);
    expect(falls.length).toBe(1);
    expect(world.standing(a.x, a.y)).toBe(true);
    // Its own push ends the safety at once.
    face(a, Math.PI);
    world.push(a, clock.now);
    expect(world.isSafe(a, clock.now)).toBe(false);
    expect(safeEnds).toEqual(['a']);
    clock.run(800, () => world.steer(a, 0, 1));
    expect(falls.length).toBe(2);
  });

  it('comes back away from everyone else, and never on planks about to crumble', () => {
    const layout = buildLayout(MAPS[0]!);
    const { world, clock } = makeWorld(layout);
    // Rivals standing on the core.
    const core = layout.sections.find((s) => s.kind === 'core')!;
    world.addWalker('x', core.x + core.w / 2, core.y + core.h / 2);
    const spot = world.respawnSpot(world.addWalker('a', 0, 0), clock.now);
    expect(Math.hypot(spot.x - (core.x + core.w / 2), spot.y - (core.y + core.h / 2))).toBeGreaterThan(300);
    // Just before the first wave flashes, its planks are no place to come back to.
    const late = waveTimes(0).warnAt - 500;
    const later = world.respawnSpot(world.walkers.get('a')!, late);
    const under = layout.sections.filter((s) => later.x >= s.x - FOOT && later.x <= s.x + s.w + FOOT && later.y >= s.y - FOOT && later.y <= s.y + s.h + FOOT);
    expect(under.some((s) => s.wave !== 0)).toBe(true);
  });

  it('flashes sections, then crumbles them, wave by wave; whoever stands on one falls', () => {
    const { world, falls, warned, crumbled, clock } = makeWorld();
    const a = world.addWalker('a', 400, 600); // on the left pad: wave 0
    const b = world.addWalker('b', 960, 600); // on the core
    const { warnAt, goneAt } = waveTimes(0);
    clock.run(warnAt - STEP);
    expect(warned).toEqual([]);
    clock.run(STEP * 2);
    expect(warned).toEqual([0]);
    expect(world.planks[1]!.state).toBe('warning');
    // Still standing while it flashes.
    expect(world.standing(a.x, a.y)).toBe(true);
    clock.run(goneAt - clock.now + STEP);
    expect(crumbled).toEqual([0]);
    expect(world.planks[1]!.state).toBe('gone');
    expect(falls).toEqual([{ id: 'a', cause: 'crumbled', by: null, lives: LIVES - 1 }]);
    // Everything else goes, but never the core.
    clock.run(waveTimes(1).goneAt - clock.now + STEP);
    expect(crumbled).toEqual([0, 1]);
    expect(world.planks.filter((p) => p.state !== 'gone').map((p) => p.kind)).toEqual(['core']);
    expect(b.state).toBe('standing');
    expect(WARN_MS).toBeGreaterThan(1500);
  });

  it('respawns the walkers of a crumbled map onto what is left', () => {
    const { world, clock } = makeWorld();
    const a = world.addWalker('a', 400, 600);
    clock.run(waveTimes(1).goneAt + RESPAWN_MS + 100);
    expect(a.state).toBe('standing');
    expect(a.x).toBeGreaterThanOrEqual(900);
    expect(a.x).toBeLessThanOrEqual(1020);
  });

  it('bumps walkers apart, and a hard knock passes the push on', () => {
    const { world, falls, clock } = makeWorld();
    // In a row on the right-hand pad: a pushes b into c, out of a's reach, and c goes over the edge.
    const a = world.addWalker('a', 1460, 625);
    const b = world.addWalker('b', 1460, 572);
    const c = world.addWalker('c', 1460, 520);
    expect(Math.hypot(a.x - c.x, a.y - c.y)).toBeGreaterThan(PUSH_REACH);
    face(a, -Math.PI / 2);
    world.push(a, clock.now);
    clock.run(600);
    expect(falls.find((f) => f.id === 'c')).toEqual({ id: 'c', cause: 'pushed', by: 'a', lives: LIVES - 1 });
    // Bodies never end up inside each other.
    const d = world.addWalker('d', 1000, 600);
    const e = world.addWalker('e', 1010, 600);
    clock.run(100);
    expect(Math.hypot(d.x - e.x, d.y - e.y)).toBeGreaterThanOrEqual(BODY_RADIUS * 2 - 0.5);
    void b;
  });

  it('plays the same in every corner: a push in each mirrored corner has the mirrored result', () => {
    const layout = buildLayout(MAPS[0]!);
    const results = [
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ].map(([sx, sy]) => {
      const { world, falls, clock } = makeWorld(layout);
      // On the beam from the corner pad towards the top-middle pad, one pushes the other off its side.
      const at = (x: number, y: number) => ({ x: CENTRE.x + sx! * x, y: CENTRE.y + sy! * y });
      const p = at(-420, -236);
      const q = at(-420, -236 + 60);
      const a = world.addWalker('a', p.x, p.y);
      const b = world.addWalker('b', q.x, q.y);
      face(a, Math.atan2(q.y - p.y, q.x - p.x));
      world.push(a, clock.now);
      clock.run(900);
      return { falls, dx: (b.x - CENTRE.x) * sx!, dy: (b.y - CENTRE.y) * sy! };
    });
    for (const r of results) {
      expect(r.falls).toEqual(results[0]!.falls);
      expect(r.dx).toBeCloseTo(results[0]!.dx, 6);
      expect(r.dy).toBeCloseTo(results[0]!.dy, 6);
    }
    expect(results[0]!.falls).toEqual([{ id: 'b', cause: 'pushed', by: 'a', lives: LIVES - 1 }]);
  });
});

// ---------------------------------------------------------------------------
// The game, on the platform
// ---------------------------------------------------------------------------

type Play = ReturnType<typeof playGame<Saved>>;
const active: Play[] = [];

function start(o: Parameters<typeof playGame<Saved>>[1] = {}, go = true): Play {
  const t = playGame(game, o);
  active.push(t);
  if (go) t.go();
  return t;
}

afterEach(() => {
  for (const t of active.splice(0)) t.session.destroy();
});

const status = (t: Play, id: string): StatusPanelPart => {
  const screen = t.screen(id)!;
  return screen.template === 'gamepad' ? screen.status! : (screen as MessageScreen).status;
};
const push = (t: Play, id: string): void => t.link.event(id, 'push', { n: 'down' });

/** Where a player's feet were drawn in the last frame: its spot on the planks. The avatar stands on it. */
function feetOf(t: Play, id: string): { x: number; y: number } | undefined {
  const a = t.avatarOf(id);
  return a && { x: a.x, y: a.y + a.size * FEET_K };
}

/** Steers a player towards a point, frame by frame; at rest once there. */
function steerTo(t: Play, id: string, x: number, y: number): void {
  const at = feetOf(t, id);
  if (!at) return;
  const dx = x - at.x;
  const dy = y - at.y;
  const d = Math.hypot(dx, dy);
  if (d < 12) t.link.axis(id, 'move', 0, 0);
  else t.link.axis(id, 'move', dx / d, dy / d);
}

/** The middle of the current round's core, where nothing crumbles. */
const middle = { x: CENTRE.x, y: CENTRE.y };

/** Walks a player to the core along the walkways: first along its row to the middle line, then in. */
function headForCore(t: Play, id: string): void {
  const at = feetOf(t, id);
  if (!at) return;
  // Every map has a walkway along the middle row and the middle column: get onto one, then go in.
  if (Math.abs(at.y - middle.y) < 25 || Math.abs(at.x - middle.x) < 25) steerTo(t, id, middle.x, middle.y);
  else if (Math.abs(at.x - middle.x) < Math.abs(at.y - middle.y) * 2 && Math.abs(at.x - middle.x) < 150) steerTo(t, id, middle.x, at.y);
  else steerTo(t, id, at.x, middle.y);
}

describe('Plank Panic', () => {
  it('gives every phone a stick, Push with a rest, its lives and round wins, before GO too', () => {
    const t = start({ players: 2 }, false);
    for (const id of ['p1', 'p2']) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move' });
      expect(screen.right).toEqual([{ type: 'button', id: 'push', label: 'Push', icon: 'push', cooldownMs: PUSH_COOLDOWN_MS }]);
      expect(screen.status).toMatchObject({ hearts: { filled: LIVES, total: LIVES }, pips: { filled: 0, total: WIN_ROUNDS } });
    }
    t.go();
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 0, hearts: { filled: LIVES, total: LIVES }, out: false },
      { playerId: 'p2', value: 0, hearts: { filled: LIVES, total: LIVES }, out: false },
    ]);
    // The round's time limit, on the TV's clock.
    expect(t.hud.timers.at(-1)).toEqual({ endsAt: ROUND_LIMIT_S * 1000, totalMs: ROUND_LIMIT_S * 1000 });
  });

  it('starts two players as mirror images, far apart, and twelve all apart', () => {
    const two = start({ players: 2 });
    two.run(50);
    const a = feetOf(two, 'p1')!;
    const b = feetOf(two, 'p2')!;
    expect(a.x + b.x).toBeCloseTo(2 * CENTRE.x, 0);
    expect(a.y + b.y).toBeCloseTo(2 * CENTRE.y, 0);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(1000);

    const twelve = start({ players: 12 });
    twelve.run(50);
    const spots = Array.from({ length: 12 }, (_, i) => feetOf(twelve, `p${i + 1}`)!);
    for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) expect(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y)).toBeGreaterThan(PUSH_REACH + BODY_RADIUS * 2 - 1);
  });

  it('draws each walker standing on its spot: it falls as its feet pass the edge, not its middle', async () => {
    const t = start({ players: 2 });
    const layout = buildLayout(MAPS[t.saved()!.maps[0]!]!);
    t.run(50);
    const from = feetOf(t, 'p1')!;
    const up = from.y < CENTRE.y ? -1 : 1;
    // The edge it walks off: the far side of the section it starts on, straight up or down.
    const under = layout.sections.find((s) => from.x >= s.x && from.x <= s.x + s.w && from.y >= s.y && from.y <= s.y + s.h)!;
    const edge = up < 0 ? under.y - FOOT : under.y + under.h + FOOT;
    let last = from;
    await t.runUntil(() => {
      t.link.axis('p1', 'move', 0, up);
      const fell = status(t, 'p1').title === 'Fell';
      if (!fell) last = feetOf(t, 'p1') ?? last;
      return fell;
    }, 5000);
    // The last feet drawn standing are at the fall line, give or take a frame's step.
    expect(Math.abs(last.y - edge)).toBeLessThan((2 * SPEED) / 60 + 1);
    // And the avatar is drawn above its feet, with the name tag above that.
    expect(FEET_K * WALKER_SIZE).toBeGreaterThan(20);
  });

  it('walks where the stick points', () => {
    const t = start({ players: 2 });
    t.run(50);
    const before = t.avatarOf('p1')!;
    t.link.axis('p1', 'move', 1, 0);
    t.run(300);
    expect(t.avatarOf('p1')!.x).toBeGreaterThan(before.x + 40);
  });

  it('shoves a rival off and tells both phones; the third fall puts it out', async () => {
    const t = start({ players: 3 });
    // p1 and p2 walk to the core and meet there; p1 pushes p2 off, again and again.
    let falls = 0;
    await t.runUntil(() => {
      headForCore(t, 'p1');
      headForCore(t, 'p2');
      const a = t.avatarOf('p1');
      const b = t.avatarOf('p2');
      if (a && b && Math.hypot(a.x - b.x, a.y - b.y) < 90) push(t, 'p1');
      const now = t.link.patchesTo('p2').filter((p) => p.partId === 'state' && (p.patch as { title?: string }).title === 'Fell').length;
      falls = Math.max(falls, now);
      return status(t, 'p2').title === 'Out' || t.saved()?.round === 2;
    }, 120_000);
    expect(t.sfx).toContain('push');
    expect(t.sfx).toContain('fall');
    expect(falls).toBeGreaterThanOrEqual(1);
  });

  it('shows a phone that is out what happened: Out, its place, and why', async () => {
    const t = start({ players: 3 });
    // Nobody moves: everyone starts on outer planks, which crumble under them.
    await t.runUntil(() => t.screen('p1')!.template === 'message', 120_000);
    const s = status(t, 'p1');
    if (s.title === 'Out') {
      expect(s).toMatchObject({ tone: 'bad', hearts: { filled: 0, total: LIVES } });
      expect(['Crumbled', 'Fell']).toContain(s.text);
      expect(s.place).toBeGreaterThanOrEqual(1);
    } else {
      // Or the round ended with it still standing.
      expect(['Round win', 'Draw', 'Time']).toContain(s.title);
    }
  });

  it('ends every round inside two minutes, standing still on the core makes a draw', async () => {
    const t = start({ players: 2 });
    const took = await t.runUntil(() => {
      headForCore(t, 'p1');
      headForCore(t, 'p2');
      return t.hud.banners.some((b) => b === 'Draw' || b.endsWith('wins'));
    }, 130_000);
    expect(took).toBeLessThanOrEqual(ROUND_LIMIT_S * 1000 + 100);
    expect(took).toBeLessThan(120_000);
    expect(t.hud.banners.at(-1)).toBe('Draw');
    for (const id of ['p1', 'p2']) expect(status(t, id)).toMatchObject({ title: 'Draw', place: 1 });
  });

  it('plays a whole game at two players: the one who stays on wins', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => {
      headForCore(t, 'p1');
      return t.session.state === 'ended';
    }, 400_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p1'], ['p2']]);
    expect(t.hud.interstitials.length).toBeGreaterThanOrEqual(1);
    expect(t.hud.interstitials.length).toBeLessThanOrEqual(ROUNDS - 1);
  });

  it('plays a whole game at twelve, pushing and falling, to placements for all', async () => {
    const t = start({ players: 12 });
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      for (let i = 1; i <= 12; i++) {
        const id = `p${i}`;
        if (i <= 6) headForCore(t, id);
        else if (frame % 20 === i) {
          const a = (frame / 50 + i) * 1.7;
          t.link.axis(id, 'move', Math.cos(a) * 0.6, Math.sin(a) * 0.6);
        }
        if (frame % 30 === i) push(t, id);
      }
      return t.session.state === 'ended';
    }, 400_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements.flat().sort()).toEqual(Array.from({ length: 12 }, (_, i) => `p${i + 1}`).sort());
    expect(t.sfx).toContain('push');
    expect(t.sfx).toContain('crumble');
    expect(t.hud.banners).toContain('Crumbling');
    // "Name is out" waits for the last five (5, 4, 3 and 2 left), so a crowd does not stack banners over the map.
    const outs = t.hud.banners.filter((b) => b.endsWith(' is out')).length;
    expect(outs).toBeLessThanOrEqual(4 * ROUNDS);
  });

  it('saves each round at its start and its end: a refresh mid-round replays it, one in the break goes on to the next', async () => {
    const t = start({ players: 2 });
    const first = t.saved()!;
    expect(first).toMatchObject({ round: 1, wins: { p1: 0, p2: 0 } });
    expect([...first.maps].sort()).toEqual(MAPS.map((_, i) => i));
    // A refresh mid-round plays round 1 again, on its map.
    const again = start({ players: 2, resume: first });
    again.run(50);
    expect(again.saved()).toEqual(first);
    const spawnsOf = (round: number) => buildLayout(MAPS[first.maps[round - 1]!]!).spawns.slice(0, 2).map((p) => `${p.x},${p.y}`).sort();
    const drawnAt = (p: Play) => ['p1', 'p2'].map((id) => feetOf(p, id)!).map((f) => `${Math.round(f.x)},${Math.round(f.y)}`).sort();
    expect(drawnAt(again)).toEqual(spawnsOf(1));

    // p1 stays on; p2 stands still and the planks crumble under it. The moment the round is won it is saved,
    // before the break: as the next round to play, with the win counted.
    await t.runUntil(() => {
      headForCore(t, 'p1');
      return t.saved()?.round === 2;
    }, 130_000);
    expect(t.hud.banners.at(-1)).toBe(`${t.link.players[0]!.name} wins`);
    expect(t.hud.interstitials).toEqual([]);
    const saved = t.saved()!;
    expect(saved.wins).toEqual({ p1: 1, p2: 0 });
    expect(saved.maps).toEqual(first.maps);
    expect(saved.outlasted.p1).toBe(1);

    // A refresh in the break: round 2 on its own map, the win kept.
    const back = start({ players: 2, resume: saved }, false);
    expect(status(back, 'p1').pips).toEqual({ filled: 1, total: WIN_ROUNDS });
    back.go();
    back.run(50);
    expect(back.saved()).toEqual(saved);
    expect(back.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.value).toBe(1);
    expect(drawnAt(back)).toEqual(spawnsOf(2));
    expect(back.session.state).toBe('running');
  });

  it('goes straight to the results after a refresh in the break after the last round', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => {
      headForCore(t, 'p1');
      return t.saved()?.wins.p1 === WIN_ROUNDS;
    }, 400_000);
    const saved = t.saved()!;
    expect(saved.round).toBeGreaterThan(WIN_ROUNDS);
    // The deciding round was saved, so a refresh now has nothing left to play.
    const back = start({ players: 2, resume: saved }, false);
    expect(back.screen('p1')!.template).toBe('message');
    expect(status(back, 'p1')).toMatchObject({ place: 1, icon: 'crown', pips: { filled: WIN_ROUNDS, total: WIN_ROUNDS } });
    expect(status(back, 'p2')).toMatchObject({ place: 2 });
    back.go();
    back.run(50);
    await settle();
    expect(back.session.state).toBe('ended');
    const outcome = back.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p1'], ['p2']]);
    // The same ending the uninterrupted game reaches.
    await t.runUntil(() => t.session.state === 'ended', 10_000);
    await settle();
    const straight = t.ended[0]!;
    if (straight.type !== 'finished') throw new Error('the game did not finish');
    expect(outcome.result).toEqual(straight.result);
    // Three rounds played without a second win also decide it.
    const three = start({ players: 2, resume: { ...saved, round: ROUNDS + 1, wins: { p1: 1, p2: 1 } } });
    three.run(50);
    await settle();
    expect(three.session.state).toBe('ended');
  });

  it('tells both phones Draw when the last two go over in the same moment', async () => {
    const t = start({ players: 2 });
    const probe = new World(buildLayout(MAPS[t.saved()!.maps[0]!]!), 0, quietEvents());
    /** Straight towards the nearest edge. */
    const outward = (f: { x: number; y: number }): [number, number] => {
      let best: [number, number] = [0, -1];
      let least = Infinity;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        let d = 0;
        while (d < 2000 && probe.standing(f.x + dx * d, f.y + dy * d)) d += 2;
        if (d < least) [least, best] = [d, [dx, dy]];
      }
      return best;
    };
    // Both make for the nearest edge. As mirror images they go over together and come back together; then the
    // edges hold them while they are safe, and they go over together again the moment it ends, until both are out.
    await t.runUntil(() => {
      for (const id of ['p1', 'p2']) {
        const f = feetOf(t, id);
        if (f) t.link.axis(id, 'move', ...outward(f));
      }
      return t.hud.banners.includes('Draw') || t.hud.banners.some((b) => b.endsWith(' wins'));
    }, 30_000);
    expect(t.sfx.filter((n) => n === 'fall')).toHaveLength(LIVES * 2);
    expect(t.hud.banners.at(-1)).toBe('Draw');
    for (const id of ['p1', 'p2']) expect(status(t, id)).toMatchObject({ title: 'Draw', place: 1 });
  });

  it('at the time limit, those level on lives share the draw; one with fewer is told Time, with its place', async () => {
    const t = start({ players: 3 });
    let fell = false;
    await t.runUntil(() => {
      headForCore(t, 'p1');
      headForCore(t, 'p2');
      // p3 walks straight off once, then makes for the core too.
      if (!fell) {
        fell = status(t, 'p3').title === 'Fell';
        const f = feetOf(t, 'p3');
        if (f && !fell) t.link.axis('p3', 'move', f.x < CENTRE.x ? -1 : 1, 0);
      } else headForCore(t, 'p3');
      return t.hud.banners.some((b) => b === 'Draw' || b.endsWith(' wins'));
    }, 130_000);
    expect(t.hud.banners.at(-1)).toBe('Draw');
    for (const id of ['p1', 'p2']) expect(status(t, id)).toMatchObject({ title: 'Draw', place: 1 });
    expect(status(t, 'p3')).toMatchObject({ title: 'Time', place: 3, icon: 'clock' });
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

  it('ends the round when a kick leaves one standing', () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p3');
    t.link.remove('p2');
    t.run(100);
    expect(t.session.state).toBe('ended');
  });

  it('shows a player whose phone has gone as asleep, standing still, and back when it returns', () => {
    const t = start({ players: 2 });
    t.link.axis('p2', 'move', 1, 0);
    t.run(100);
    const strips = t.hud.scores.length;
    t.link.disconnect('p2');
    t.run(600);
    // The strip is given the scores again, so it can draw p2 asleep.
    expect(t.hud.scores.length).toBeGreaterThan(strips);
    const asleep = t.avatarOf('p2')!;
    expect(asleep.options.expression).toBe('asleep');
    t.run(300);
    expect(Math.abs(t.avatarOf('p2')!.x - asleep.x)).toBeLessThan(1);
    const before = t.hud.scores.length;
    t.link.reconnect('p2');
    t.run(100);
    expect(t.hud.scores.length).toBeGreaterThan(before);
    expect(t.avatarOf('p2')!.options.expression).not.toBe('asleep');
    expect(t.screen('p2')!.template).toBe('gamepad');
  });

  it('leaves a late joiner out of the game', () => {
    const t = start({ players: 2 });
    t.run(200);
    t.link.join(player('p9', { spectating: true }));
    t.run(200);
    expect(t.screen('p9')).toBeNull();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p2']);
  });

  it('respects the time limit and the clock on the TV', () => {
    expect(ROUND_LIMIT_S).toBeLessThan(120);
    expect(WIN_ROUNDS).toBe(2);
    expect(ROUNDS).toBe(3);
  });
});
