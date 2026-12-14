import { afterEach, describe, expect, it } from 'vitest';

import { LET_GO, PUSH, REPEAT_DELAY_MS, REPEAT_TOP, freshNudge, nudge } from '../../client/src/games/cannon-islands/aim.ts';
import game, { AIM_MS, FIRST_AIM_MS, READY_GRACE_MS, ROUNDS } from '../../client/src/games/cannon-islands/host.ts';
import type { Saved } from '../../client/src/games/cannon-islands/host.ts';
import {
  ARM_S,
  BLAST_R,
  BODY_H,
  COLS,
  CRUMBLE_FROM,
  CRUMBLE_SLICES,
  FOOT,
  GRAVITY,
  HEARTS,
  HEIGHT_RANGE,
  LAST_VOLLEY,
  MAX_WIND,
  SEA_Y,
  STAGE_W,
  TOP_SPEED,
  WIND_STEP,
  World,
  aimDir,
  aimLabel,
  avatarSize,
  colOf,
  colX,
  makeLayout,
  nextWind,
  startAim,
} from '../../client/src/games/cannon-islands/world.ts';
import type { Island, Layout, OutHow, WorldEvents } from '../../client/src/games/cannon-islands/world.ts';
import { STEP_MS, createRandom, safeArea } from '../../client/src/sdk/helpers.ts';
import type { GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

const DT = 1 / 60;

// ---------------------------------------------------------------------------
// The islands
// ---------------------------------------------------------------------------

describe('Cannon Islands layout', () => {
  it('makes the same row from the same seed', () => {
    expect(makeLayout(8, createRandom(5))).toEqual(makeLayout(8, createRandom(5)));
    expect(makeLayout(8, createRandom(5)).top).not.toEqual(makeLayout(8, createRandom(6)).top);
  });

  it('puts one island per player, evenly spaced, apart, inside the safe area, flat where the cannon stands', () => {
    const safe = safeArea();
    for (let n = 2; n <= 12; n++) {
      for (let seed = 1; seed <= 20; seed++) {
        const layout = makeLayout(n, createRandom(seed));
        expect(layout.islands).toHaveLength(n);
        const gaps = new Set<number>();
        layout.islands.forEach((island, i) => {
          expect(island.cx - island.half).toBeGreaterThanOrEqual(safe.x);
          expect(island.cx + island.half).toBeLessThanOrEqual(safe.x + safe.w);
          expect(island.height).toBeGreaterThanOrEqual(HEIGHT_RANGE[0]);
          expect(island.height).toBeLessThanOrEqual(HEIGHT_RANGE[1]);
          const next = layout.islands[i + 1];
          if (next) {
            expect(next.cx - next.half).toBeGreaterThan(island.cx + island.half);
            gaps.add(Math.round(next.cx - island.cx));
          }
          // The cannon's footing is level ground at the island's full height.
          for (let x = island.cx - FOOT * layout.k; x <= island.cx + FOOT * layout.k; x += 2) {
            expect(layout.top[colOf(x)]).toBe(SEA_Y - island.height);
          }
        });
        expect(gaps.size).toBeLessThanOrEqual(1);
        // Symmetric about the middle of the stage.
        expect(layout.islands[0]!.cx + layout.islands[n - 1]!.cx).toBeCloseTo(STAGE_W, 6);
      }
    }
  });

  it('makes avatars smaller as the row fills', () => {
    expect(avatarSize(2)).toBe(96);
    expect(avatarSize(4)).toBe(96);
    expect(avatarSize(12)).toBe(64);
    for (let n = 3; n <= 12; n++) expect(avatarSize(n)).toBeLessThanOrEqual(avatarSize(n - 1));
  });
});

// ---------------------------------------------------------------------------
// The world, on its own
// ---------------------------------------------------------------------------

/** Flat-topped islands of a given height, scale 1. */
function flatLayout(islands: { cx: number; half: number; height: number }[]): Layout {
  const top = new Array<number>(COLS).fill(SEA_Y);
  for (const it of islands) for (let i = colOf(it.cx - it.half); i <= colOf(it.cx + it.half); i++) if (Math.abs(colX(i) - it.cx) < it.half) top[i] = SEA_Y - it.height;
  return { islands: islands as Island[], avatar: 64, k: 1, top };
}

function makeWorld(layout: Layout) {
  const log = {
    bursts: [] as { owner: string; x: number; y: number }[],
    splashes: [] as { owner: string; x: number }[],
    hits: [] as { id: string; by: string }[],
    outs: [] as { id: string; how: OutHow | null; by: string | null }[],
    fell: 0,
  };
  const events: WorldEvents = {
    burst: (shot, x, y) => log.bursts.push({ owner: shot.owner, x, y }),
    splash: (shot, x) => log.splashes.push({ owner: shot.owner, x }),
    hit: (c, by) => log.hits.push({ id: c.id, by }),
    out: (c) => log.outs.push({ id: c.id, how: c.how, by: c.by }),
    fell: () => void (log.fell += 1),
  };
  const world = new World(layout, events);
  const fly = (seconds = 8): void => {
    for (let i = 0; i < seconds * 60 && world.shots.length > 0; i++) world.step(DT);
  };
  return { world, log, fly };
}

describe('Cannon Islands world', () => {
  it('flies a shot along its arc, landing where the sums say in calm air', () => {
    const { world, log, fly } = makeWorld(flatLayout([{ cx: 300, half: 60, height: 150 }]));
    const a = world.addCannon('a', 0, 45, 70);
    world.fire(['a']);
    const m = world.muzzle(a);
    fly();
    const v = (TOP_SPEED * 70) / 100;
    const d = aimDir(45);
    const vy = -d.y * v;
    const t = (vy + Math.sqrt(vy * vy + 2 * GRAVITY * (SEA_Y - m.y))) / GRAVITY;
    expect(log.splashes).toHaveLength(1);
    expect(log.splashes[0]!.x).toBeCloseTo(m.x + d.x * v * t, -1.3);
  });

  it('reaches across the whole row at full power', () => {
    const { world, log, fly } = makeWorld(flatLayout([{ cx: 120, half: 20, height: 150 }]));
    world.addCannon('a', 0, 45, 100);
    world.fire(['a']);
    fly();
    // Gone off the far side, or splashed near it.
    expect(log.splashes.every((s) => s.x > 1700)).toBe(true);
  });

  it('blows shots downwind', () => {
    const land = (wind: number): number => {
      const { world, log, fly } = makeWorld(flatLayout([{ cx: 960, half: 40, height: 150 }]));
      world.wind = wind;
      world.addCannon('a', 0, 60, 45);
      world.fire(['a']);
      fly();
      return log.splashes[0]!.x;
    };
    const calm = land(0);
    expect(land(MAX_WIND)).toBeGreaterThan(calm + 150);
    expect(land(-MAX_WIND)).toBeLessThan(calm - 150);
    expect(land(1)).toBeGreaterThan(calm + 30);
    // Strong wind against a shot is strong: worth reading.
    expect(WIND_STEP * MAX_WIND).toBeGreaterThan(GRAVITY / 5);
  });

  it('gives mirrored shots on mirrored islands mirrored landings', () => {
    const { world, log, fly } = makeWorld(
      flatLayout([
        { cx: 400, half: 60, height: 160 },
        { cx: STAGE_W - 400, half: 60, height: 160 },
      ]),
    );
    world.addCannon('a', 0, 37, 55);
    world.addCannon('b', 1, 180 - 37, 55);
    world.fire(['a', 'b']);
    fly();
    expect(log.splashes).toHaveLength(2);
    const [s1, s2] = log.splashes;
    expect(s1!.x + s2!.x).toBeCloseTo(STAGE_W, 0);
  });

  it('lets shots pass through each other', () => {
    const { world, log, fly } = makeWorld(
      flatLayout([
        { cx: 500, half: 60, height: 160 },
        { cx: STAGE_W - 500, half: 60, height: 160 },
      ]),
    );
    world.addCannon('a', 0, 30, 45);
    world.addCannon('b', 1, 150, 45);
    world.fire(['a', 'b']);
    fly();
    // Each flew on past the middle, where they met.
    const ends = [...log.splashes.map((s) => ({ owner: s.owner, x: s.x })), ...log.bursts.map((b) => ({ owner: b.owner, x: b.x }))];
    expect(ends).toHaveLength(2);
    expect(ends.find((e) => e.owner === 'a')!.x).toBeGreaterThan(STAGE_W / 2 + 60);
    expect(ends.find((e) => e.owner === 'b')!.x).toBeLessThan(STAGE_W / 2 - 60);
  });

  it('costs a heart to every cannon in the blast, and none outside it', () => {
    const { world, log } = makeWorld(
      flatLayout([
        { cx: 400, half: 150, height: 150 },
        { cx: 1400, half: 150, height: 150 },
      ]),
    );
    const near = world.addCannon('near', 0, 90, 50);
    const far = world.addCannon('far', 1, 90, 50);
    const body = world.body(near);
    const reach = Math.sqrt((BLAST_R - 1) ** 2 - (near.ground - body.y) ** 2);
    // A shot dropped on the ground just inside the blast of `near`, and one just outside that of `far`.
    world.shots.push({ owner: 'far', x: near.x + reach, y: near.ground - 2, vx: 0, vy: 30, age: 1, path: [] });
    world.shots.push({ owner: 'near', x: far.x + reach + 4, y: far.ground - 2, vx: 0, vy: 30, age: 1, path: [] });
    for (let i = 0; i < 30 && world.shots.length > 0; i++) world.step(DT);
    expect(log.bursts).toHaveLength(2);
    expect(log.hits).toEqual([{ id: 'near', by: 'far' }]);
    expect(near.hearts).toBe(HEARTS - 1);
    expect(far.hearts).toBe(HEARTS);
  });

  it('carves a crater where a shot bursts, and a cannon rests on what is left', () => {
    const { world } = makeWorld(flatLayout([{ cx: 600, half: 150, height: 150 }]));
    const c = world.addCannon('c', 0, 90, 50);
    const before = world.top[colOf(640)]!;
    const drop = (x: number, y: number): void => {
      world.shots.push({ owner: 'x', x, y, vx: 0, vy: 30, age: 1, path: [] });
      for (let i = 0; i < 60 && world.shots.length > 0; i++) world.step(DT);
    };
    drop(640, before - 2);
    expect(world.top[colOf(640)]!).toBeGreaterThan(before + 25);
    expect(world.top[colOf(560)]!).toBe(before);
    expect(c.ground).toBe(before);
    // A burst right under it: the ground under the whole footing goes, and it drops into the crater.
    drop(c.x, c.ground + 1);
    expect(c.ground).toBeGreaterThan(before + 10);
    expect(c.out).toBe(false);
  });

  it('wrecks a cannon on its third heart, and sinks one with no ground left', () => {
    const { world, log } = makeWorld(flatLayout([{ cx: 600, half: 150, height: 40 }]));
    const c = world.addCannon('c', 0, 90, 50);
    // Three shots dropped on it from above.
    for (let i = 0; i < 3; i++) {
      world.shots.push({ owner: 'x', x: c.x, y: c.ground - 120, vx: 0, vy: 30, age: 1, path: [] });
      for (let s = 0; s < 120 && world.shots.length > 0; s++) world.step(DT);
      expect(c.hearts).toBe(HEARTS - 1 - i);
    }
    expect(log.outs).toEqual([{ id: 'c', how: 'wrecked', by: 'x' }]);

    const other = makeWorld(flatLayout([{ cx: 600, half: 150, height: 30 }]));
    const d = other.world.addCannon('d', 0, 90, 50);
    // A crater under its feet that reaches the sea.
    other.world.carve(d.x, d.ground, 40);
    other.world.settle();
    expect(other.log.outs.map((o) => [o.id, o.how])).toEqual([['d', 'sunk']]);
  });

  it("counts a cannon's own shot: straight up in calm air comes back down on it", () => {
    const { world, log, fly } = makeWorld(flatLayout([{ cx: 600, half: 150, height: 150 }]));
    world.addCannon('a', 0, 90, 60);
    world.fire(['a']);
    fly();
    expect(log.hits).toEqual([{ id: 'a', by: 'a' }]);
  });

  it('never hits its own cannon on the way out, even fired level', () => {
    for (const angle of [0, 10, 45, 135, 170, 180]) {
      const { world, log, fly } = makeWorld(flatLayout([{ cx: 960, half: 300, height: 150 }]));
      world.addCannon('a', 0, angle, 100);
      world.fire(['a']);
      for (let i = 0; i < ARM_S * 60 + 2; i++) world.step(DT);
      expect(log.hits).toEqual([]);
      fly();
    }
  });

  it('removes a shot that leaves the sides, and a kicked cannon takes its shot with it', () => {
    const { world, log, fly } = makeWorld(flatLayout([{ cx: 1800, half: 20, height: 300 }]));
    world.addCannon('a', 0, 10, 100);
    world.fire(['a']);
    fly();
    expect(world.shots).toHaveLength(0);
    expect(log.splashes).toHaveLength(0);
    world.fire(['a']);
    world.removeCannon('a');
    expect(world.shots).toHaveLength(0);
  });

  it('crumbles a slice off both edges after each volley, until nothing is left and every cannon has sunk', () => {
    const layout = makeLayout(4, createRandom(3));
    const { world, log } = makeWorld(layout);
    layout.islands.forEach((_, i) => world.addCannon(`c${i}`, i, 90, 50));
    let land = layout.islands.map((_, i) => world.landOf(i));
    for (let k = 1; k <= CRUMBLE_SLICES; k++) {
      const slices = world.nextSlices();
      expect(slices).toHaveLength(layout.islands.length * 2);
      world.crumble();
      const now = layout.islands.map((_, i) => world.landOf(i));
      now.forEach((n, i) => expect(n).toBeLessThan(land[i]!));
      // Both edges go: the land left stays centred on the island.
      layout.islands.forEach((island) => {
        const cols = [];
        for (let c = 0; c < COLS; c++) if (world.top[c]! < SEA_Y && Math.abs(colX(c) - island.cx) < island.half) cols.push(colX(c));
        if (cols.length > 0) expect((cols[0]! + cols[cols.length - 1]!) / 2).toBeCloseTo(island.cx, -1);
      });
      if (k < CRUMBLE_SLICES) expect(world.standing()).toHaveLength(4);
      land = now;
    }
    expect(land.every((n) => n === 0)).toBe(true);
    expect(world.standing()).toHaveLength(0);
    expect(log.outs.every((o) => o.how === 'sunk')).toBe(true);
    expect(log.fell).toBeGreaterThan(0);
    expect(world.nextSlices()).toEqual([]);
    expect(LAST_VOLLEY).toBe(CRUMBLE_FROM + CRUMBLE_SLICES - 1);
  });

  it('shows aims as the side the barrel leans and its height above level', () => {
    expect(aimLabel(45)).toEqual({ side: 'right', elevation: 45 });
    expect(aimLabel(135)).toEqual({ side: 'left', elevation: 45 });
    expect(aimLabel(90)).toEqual({ side: null, elevation: 90 });
    expect(aimLabel(0)).toEqual({ side: 'right', elevation: 0 });
    expect(aimLabel(180)).toEqual({ side: 'left', elevation: 0 });
    expect(startAim(300)).toEqual({ angle: 45, power: 60 });
    expect(startAim(1600)).toEqual({ angle: 135, power: 60 });
  });

  it('turns the wind every volley, through every level', () => {
    const random = createRandom(9);
    let last: number | null = null;
    const seen = new Set<number>();
    for (let i = 0; i < 300; i++) {
      const w = nextWind(random, last);
      expect(w).not.toBe(last);
      expect(Math.abs(w)).toBeLessThanOrEqual(MAX_WIND);
      seen.add(w);
      last = w;
    }
    expect(seen.size).toBe(MAX_WIND * 2 + 1);
  });
});

// ---------------------------------------------------------------------------
// The stick, nudging an aim
// ---------------------------------------------------------------------------

describe('Cannon Islands aim nudges', () => {
  /** Holds the stick at (x, y) for `ms`, one 60 Hz step at a time, and adds up the steps. */
  const hold = (n: ReturnType<typeof freshNudge>, x: number, y: number, ms: number): number => {
    let steps = 0;
    for (let t = 0; t < ms; t += STEP_MS) steps += nudge(n, x, y, STEP_MS);
    return steps;
  };

  it('moves one step for a flick, and one more for the next flick', () => {
    const n = freshNudge();
    expect(hold(n, 0.9, 0, 100)).toBe(1);
    expect(n.axis).toBe('x');
    expect(n.dir).toBe(1);
    expect(hold(n, 0, 0, 50)).toBe(0);
    expect(hold(n, -0.8, 0, 100)).toBe(1);
    expect(n.dir).toBe(-1);
  });

  it('repeats when held, faster and faster', () => {
    const n = freshNudge();
    expect(hold(n, 0, -1, REPEAT_DELAY_MS - 20)).toBe(1);
    const firstSecond = hold(n, 0, -1, 1000);
    const nextSecond = hold(n, 0, -1, 1000);
    expect(firstSecond).toBeGreaterThan(10);
    expect(nextSecond).toBeGreaterThan(firstSecond);
    expect(nextSecond).toBeLessThanOrEqual(REPEAT_TOP + 1);
  });

  it('only counts the stronger axis, and a push must pass the threshold', () => {
    const n = freshNudge();
    expect(hold(n, PUSH - 0.05, 0, 200)).toBe(0);
    expect(hold(n, 0.6, -0.7, 50)).toBe(1);
    expect(n.axis).toBe('y');
    // Easing off, but not under LET_GO, still holds the same push.
    expect(hold(n, 0, -(LET_GO + 0.05), 100)).toBe(0);
    expect(n.axis).toBe('y');
    hold(n, 0, 0, 20);
    expect(n.axis).toBeNull();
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
const fireButton = (t: Play, id: string) => (t.screen(id) as GamepadScreen).right[0]!;
const fire = (t: Play, id: string): void => t.link.event(id, 'fire', { n: 'down' });
/** One flick of the stick: pushed for a step, then let go for a step. */
const flick = (t: Play, id: string, x: number, y: number): void => {
  t.link.axis(id, 'aim', x, y);
  t.run(STEP_MS);
  t.link.axis(id, 'aim', 0, 0);
  t.run(STEP_MS);
};
const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);

/** The world as a checkpoint left it, to work out aims in tests. */
function worldFrom(saved: Saved) {
  const layout = makeLayout(saved.count, createRandom(saved.seed));
  layout.top = saved.top.slice();
  const made = makeWorld(layout);
  made.world.wind = saved.wind;
  made.world.crumbled = saved.crumbled;
  for (const [id, c] of Object.entries(saved.cannons)) {
    const cannon = made.world.addCannon(id, c.island, c.angle, c.power, c.hearts);
    if (c.out) cannon.out = true;
  }
  return made;
}

/** Hearts each cannon loses when `shooter` fires this aim alone. */
function trial(saved: Saved, shooter: string, angle: number, power: number): Record<string, number> {
  const { world, fly } = worldFrom(saved);
  const c = world.cannons.get(shooter)!;
  c.angle = angle;
  c.power = power;
  world.fire([shooter]);
  fly();
  const lost: Record<string, number> = {};
  for (const [id, cannon] of world.cannons) lost[id] = (saved.cannons[id]?.hearts ?? HEARTS) - cannon.hearts;
  return lost;
}

/** An aim for `shooter` whose shot does what `want` asks. */
function findAim(saved: Saved, shooter: string, want: (lost: Record<string, number>) => boolean): { angle: number; power: number } {
  const me = saved.cannons[shooter]!;
  const right = makeLayout(saved.count, createRandom(saved.seed)).islands[me.island]!.cx < STAGE_W / 2;
  for (const elevation of [45, 35, 55, 25, 65, 15, 75]) {
    for (const side of [right, !right]) {
      const angle = side ? elevation : 180 - elevation;
      for (let power = 10; power <= 100; power++) if (want(trial(saved, shooter, angle, power))) return { angle, power };
    }
  }
  throw new Error(`no aim for ${shooter}`);
}

/** A checkpoint for the first aim of a game of `n`, calm, to change and resume from. */
function firstAim(n: number, seed = 7): Saved {
  const t = start({ players: n, seed });
  const saved = structuredClone(t.saved()!);
  t.session.destroy();
  saved.wind = 0;
  return saved;
}

describe('Cannon Islands', () => {
  it('gives every phone a stick, Fire, and its aim and hearts in the strip', () => {
    const t = start({ players: 4 });
    for (const id of ids(4)) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'aim' });
      expect(screen.right).toEqual([{ type: 'button', id: 'fire', label: 'Fire', icon: 'fire' }]);
      expect(screen.status).toMatchObject({ title: '45°', text: '60%', hearts: { filled: HEARTS, total: HEARTS } });
    }
    // Everyone starts leaning towards the middle of the row.
    const saved = t.saved()!;
    const layout = makeLayout(saved.count, createRandom(saved.seed));
    for (const id of ids(4)) {
      const x = layout.islands[saved.cannons[id]!.island]!.cx;
      expect(status(t, id).icon).toBe(x < STAGE_W / 2 ? 'arrow-right' : 'arrow-left');
    }
    expect(t.hud.scores.at(-1)).toEqual(ids(4).map((id) => ({ playerId: id, value: 0, out: false })));
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: FIRST_AIM_MS });
  });

  it('nudges the aim a step per flick: left and right tilt the barrel, up and down change power', () => {
    const t = start({ players: 2 });
    const facing = status(t, 'p1').icon;
    flick(t, 'p1', 0, -1);
    flick(t, 'p1', 0, -1);
    flick(t, 'p1', 0, 1);
    t.run(200);
    expect(status(t, 'p1')).toMatchObject({ title: '45°', text: '61%' });
    // Pushing towards where the barrel leans lowers it; pushing away raises it, over the top.
    const towards = facing === 'arrow-right' ? 1 : -1;
    flick(t, 'p1', towards, 0);
    t.run(200);
    expect(status(t, 'p1').title).toBe('44°');
    for (let i = 0; i < 50; i++) flick(t, 'p1', -towards, 0);
    t.run(200);
    expect(status(t, 'p1')).toMatchObject({ title: '86°', icon: facing === 'arrow-right' ? 'arrow-left' : 'arrow-right' });
    // The other phone never moved.
    expect(status(t, 'p2')).toMatchObject({ title: '45°', text: '60%' });
  });

  it('turns Fire into Ready, and back to Fire when the stick moves again', () => {
    const t = start({ players: 3 });
    fire(t, 'p1');
    t.run(50);
    expect(fireButton(t, 'p1')).toMatchObject({ label: 'Ready', icon: 'check', variant: 'secondary' });
    expect(t.sfx).toContain('ready');
    flick(t, 'p1', 0, -1);
    t.run(50);
    expect(fireButton(t, 'p1')).toMatchObject({ label: 'Fire', icon: 'fire' });
    expect(fireButton(t, 'p1').variant).toBeUndefined();
  });

  it('fires everyone together soon after all are ready, without waiting for the timer', () => {
    const t = start({ players: 4 });
    t.run(1000);
    for (const id of ids(4)) fire(t, id);
    t.run(READY_GRACE_MS - 100);
    expect(t.sfx).not.toContain('shoot');
    t.run(800);
    expect(t.sfx.filter((s) => s === 'shoot').length).toBeGreaterThanOrEqual(1);
    t.run(200);
    expect(t.sfx.filter((s) => s === 'shoot')).toHaveLength(4);
    for (const id of ids(4)) expect(fireButton(t, id).disabled).toBe(true);
    expect(t.hud.timers.at(-1)).toBeNull();
  });

  it('fires whatever is set when the timer runs out, with a warning first to those not ready', () => {
    const t = start({ players: 3 });
    fire(t, 'p1');
    t.run(FIRST_AIM_MS - 2500);
    expect(status(t, 'p2').tone).toBe('warn');
    expect(status(t, 'p1').tone).toBeUndefined();
    expect(t.sfx).not.toContain('shoot');
    t.run(3000);
    expect(t.sfx.filter((s) => s === 'shoot')).toHaveLength(3);
    expect(status(t, 'p2').tone).toBeUndefined();
  });

  it('keeps every aim secret: the TV and the other phones see the same whatever p1 aims, until the volley', () => {
    const play = (variant: 'angle' | 'power') => {
      const t = start({ players: 4 });
      const tv: string[] = [];
      const begin = t.stage.begin.bind(t.stage);
      t.stage.begin = () => {
        begin();
        tv.push('frame');
        return recorder(tv);
      };
      const steps = Math.floor((FIRST_AIM_MS - 100) / STEP_MS);
      for (let i = 0; i < steps; i++) {
        // p1 nudges a different way in each run; p2 the same way in both.
        if (i < 160 && i % 4 === 0) t.link.axis('p1', 'aim', variant === 'angle' ? -1 : 0, variant === 'angle' ? 0 : 1);
        if (i < 160 && i % 4 === 2) t.link.axis('p1', 'aim', 0, 0);
        if (i < 100 && i % 6 === 0) t.link.axis('p2', 'aim', 0, -1);
        if (i < 100 && i % 6 === 3) t.link.axis('p2', 'aim', 0, 0);
        if (i === 200) fire(t, 'p1');
        t.run(STEP_MS);
        tv.push(JSON.stringify(t.drawn()));
      }
      const notP1 = t.link.sent.filter((m) => m.to !== 'p1').map((m) => JSON.stringify(m));
      const toP1 = t.link.sent.filter((m) => m.to === 'p1').map((m) => JSON.stringify(m));
      const before = { tv: tv.join('\n'), notP1, toP1, hud: JSON.stringify(t.hud), sfx: t.sfx.join() };
      tv.length = 0;
      t.run(1500);
      return { before, after: tv.join('\n'), p1: status(t, 'p1') };
    };
    const a = play('angle');
    const b = play('power');
    // The aims really differ, and p1's phone shows it.
    expect(a.p1.title).not.toBe(b.p1.title);
    expect(a.p1.text).not.toBe(b.p1.text);
    expect(a.before.toP1).not.toEqual(b.before.toP1);
    // Nothing anyone else can see differs.
    expect(a.before.notP1).toEqual(b.before.notP1);
    expect(a.before.hud).toBe(b.before.hud);
    expect(a.before.sfx).toBe(b.before.sfx);
    expect(a.before.tv.length).toBeGreaterThan(10_000);
    expect(a.before.tv === b.before.tv).toBe(true);
    // Once the volley goes, it shows.
    expect(a.after === b.after).toBe(false);
  });

  it('hits score a point each, and every cannon standing scores when another goes out', async () => {
    const saved = firstAim(3);
    saved.cannons.p2!.hearts = 1;
    const p1 = findAim(saved, 'p1', (lost) => lost.p2 === 1 && lost.p1 === 0 && lost.p3 === 0);
    const p3 = findAim(saved, 'p3', (lost) => lost.p1 === 0 && lost.p2 === 0 && lost.p3 === 0);
    const p2 = findAim(saved, 'p2', (lost) => lost.p1 === 0 && lost.p2 === 0 && lost.p3 === 0);
    Object.assign(saved.cannons.p1!, p1);
    Object.assign(saved.cannons.p2!, p2);
    Object.assign(saved.cannons.p3!, p3);
    const t = start({ players: 3, resume: saved });
    for (const id of ids(3)) fire(t, id);
    await t.runUntil(() => t.saved()!.volley === 2, 30_000);
    expect(status(t, 'p2')).toMatchObject({ title: 'Out', place: 3, text: 'by P1', tone: 'bad' });
    const after = t.saved()!;
    expect(after.points).toEqual({ p1: 2, p2: 0, p3: 1 });
    expect(after.hits).toEqual({ p1: 1, p2: 0, p3: 0 });
    expect(t.hud.banners).toContain('P2 sunk');
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p2')!.out).toBe(true);
  });

  it('gives cannons out in the same volley a shared place', async () => {
    const saved = firstAim(4);
    saved.cannons.p2!.hearts = 1;
    saved.cannons.p3!.hearts = 1;
    const none = (lost: Record<string, number>): boolean => Object.values(lost).every((n) => n === 0);
    Object.assign(saved.cannons.p1!, findAim(saved, 'p1', (lost) => lost.p2 === 1 && lost.p1 === 0 && lost.p3 === 0 && lost.p4 === 0));
    Object.assign(saved.cannons.p4!, findAim(saved, 'p4', (lost) => lost.p3 === 1 && lost.p1 === 0 && lost.p2 === 0 && lost.p4 === 0));
    Object.assign(saved.cannons.p2!, findAim(saved, 'p2', none));
    Object.assign(saved.cannons.p3!, findAim(saved, 'p3', none));
    const t = start({ players: 4, resume: saved });
    for (const id of ids(4)) fire(t, id);
    await t.runUntil(() => t.saved()!.volley === 2, 30_000);
    expect(status(t, 'p2')).toMatchObject({ title: 'Out', place: 3 });
    expect(status(t, 'p3')).toMatchObject({ title: 'Out', place: 3 });
    expect(t.saved()!.points).toEqual({ p1: 3, p2: 0, p3: 0, p4: 3 });
    expect(t.hud.banners).toContain('2 sunk');
  });

  it('counts a heart lost to your own shot, and gives no point for it', async () => {
    const saved = firstAim(2);
    Object.assign(saved.cannons.p1!, { angle: 90, power: 50 });
    Object.assign(saved.cannons.p2!, findAim(saved, 'p2', (lost) => lost.p1 === 0 && lost.p2 === 0));
    const t = start({ players: 2, resume: saved });
    fire(t, 'p1');
    fire(t, 'p2');
    await t.runUntil(() => t.saved()!.volley === 2, 30_000);
    expect(t.saved()!.oops).toEqual({ p1: 1, p2: 0 });
    expect(t.saved()!.points).toEqual({ p1: 0, p2: 0 });
    expect(status(t, 'p1').hearts).toEqual({ filled: HEARTS - 1, total: HEARTS });
  });

  it('ends a round when one cannon is left, and names the winner', async () => {
    const saved = firstAim(2);
    saved.cannons.p2!.hearts = 1;
    Object.assign(saved.cannons.p1!, findAim(saved, 'p1', (lost) => lost.p2 === 1 && lost.p1 === 0));
    Object.assign(saved.cannons.p2!, findAim(saved, 'p2', (lost) => lost.p1 === 0 && lost.p2 === 0));
    const t = start({ players: 2, resume: saved });
    fire(t, 'p1');
    fire(t, 'p2');
    await t.runUntil(() => t.hud.banners.includes('P1 wins'), 30_000);
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win', icon: 'crown', tone: 'good' });
    expect(status(t, 'p2')).toMatchObject({ title: 'Out', place: 2 });
    await t.runUntil(() => t.saved()!.round === 2, 30_000);
    expect(t.hud.interstitials).toContain('Round 2');
    // A fresh row, everyone back with full hearts.
    expect(status(t, 'p2')).toMatchObject({ hearts: { filled: HEARTS, total: HEARTS } });
    expect(t.saved()!.points).toEqual({ p1: 2, p2: 0 });
  });

  it('crumbles the islands from volley 3, so a round never runs past volley 8', async () => {
    const t = start({ players: 3 });
    // Nobody touches anything: aims stay at 45° and 60%, and the timer fires them.
    await t.runUntil(() => t.hud.banners.includes('Crumbling'), 60_000);
    expect(t.saved()!.volley).toBe(CRUMBLE_FROM);
    await t.runUntil(() => t.saved()!.round === 2 || t.session.state === 'ended', 200_000);
    expect(t.sfx).toContain('crumble');
    expect(t.hud.banners.some((b) => b === 'Draw' || b.endsWith(' wins'))).toBe(true);
  });

  it('saves every aim with the islands as they are, and a refresh picks up at that aim', async () => {
    const t = start({ players: 3 });
    const first = t.saved()!;
    expect(first).toMatchObject({ round: 1, volley: 1, points: { p1: 0, p2: 0, p3: 0 } });
    expect(first.top).toHaveLength(COLS);
    flick(t, 'p1', 0, -1);
    for (const id of ids(3)) fire(t, id);
    await t.runUntil(() => t.saved()!.volley === 2, 30_000);
    const saved = t.saved()!;
    expect(saved.cannons.p1!.power).toBe(61);
    expect(saved.wind).not.toBe(first.wind);

    const back = start({ players: 3, resume: saved });
    expect(back.saved()).toEqual(saved);
    expect(status(back, 'p1')).toMatchObject({ text: '61%', hearts: { filled: saved.cannons.p1!.hearts, total: HEARTS } });
    expect(back.hud.timers.at(-1)).toMatchObject({ totalMs: AIM_MS });
  });

  it('brings back a player who was out with their place, not a cannon', () => {
    const saved = firstAim(3);
    Object.assign(saved.cannons.p3!, { out: true, hearts: 0, place: 3 });
    saved.volley = 2;
    const t = start({ players: 3, resume: saved });
    t.run(100);
    expect(t.avatarOf('p3')).toBeUndefined();
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p3')!.out).toBe(true);
    expect(t.screen('p3')?.template).not.toBe('gamepad');
  });

  it('takes a kicked player out at once, shot and all, and plays on', () => {
    const t = start({ players: 3 });
    for (const id of ids(3)) fire(t, id);
    t.run(READY_GRACE_MS + 500);
    t.link.remove('p3');
    t.run(100);
    expect(t.avatarOf('p3')).toBeUndefined();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p2']);
    expect(t.session.state).toBe('running');
  });

  it('ends the round when a kick leaves one cannon, and the game below two players', async () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p3');
    t.run(100);
    expect(t.session.state).toBe('running');
    t.link.remove('p2');
    t.run(100);
    await settle();
    expect(t.session.state).toBe('ended');
  });

  it('shows a disconnected player asleep; they hold fire and never hold up the volley', () => {
    const t = start({ players: 3 });
    const strips = t.hud.scores.length;
    t.link.disconnect('p3');
    t.run(100);
    expect(t.avatarOf('p3')!.options.expression).toBe('asleep');
    // The score strip is redrawn, so it shows them asleep too.
    expect(t.hud.scores.length).toBeGreaterThan(strips);
    fire(t, 'p1');
    fire(t, 'p2');
    t.run(READY_GRACE_MS + 800);
    expect(t.sfx.filter((s) => s === 'shoot')).toHaveLength(2);
    const before = t.hud.scores.length;
    t.link.reconnect('p3');
    t.run(100);
    expect(t.avatarOf('p3')!.options.expression).not.toBe('asleep');
    expect(t.hud.scores.length).toBeGreaterThan(before);
  });

  for (const n of [2, 12]) {
    it(`plays a whole game of ${n} with everyone nudging and firing at random`, async () => {
      const t = start({ players: n, seed: n });
      const random = createRandom(n * 31);
      let frame = 0;
      await t.runUntil(() => {
        frame += 1;
        for (const id of ids(n)) {
          const r = random.next();
          if (r < 0.04) t.link.axis(id, 'aim', random.float(-1, 1), random.float(-1, 1));
          else if (r < 0.1) t.link.axis(id, 'aim', 0, 0);
          else if (r < 0.11) fire(t, id);
        }
        return t.session.state === 'ended';
      }, ROUNDS * 150_000);
      await settle();
      const outcome = t.ended[0]!;
      expect(outcome.type).toBe('finished');
      if (outcome.type !== 'finished') return;
      expect(outcome.result.placements.flat().sort()).toEqual(ids(n).sort());
      for (const award of outcome.result.awards ?? []) expect(ids(n)).toContain(award.playerId);
      expect(t.hud.interstitials).toEqual(Array.from({ length: ROUNDS - 1 }, (_, i) => `Round ${i + 2}`));
      expect(t.sfx).toContain('shoot');
      expect(t.sfx).toContain('explode');
      expect(frame).toBeGreaterThan(0);
    }, 60_000);
  }
});

/** A canvas context that records every call and every property set, numbers rounded. */
function recorder(log: string[]): CanvasRenderingContext2D {
  const fmt = (v: unknown): string => (typeof v === 'number' ? v.toFixed(2) : typeof v === 'object' ? JSON.stringify(v) : String(v));
  return new Proxy({} as Record<string | symbol, unknown>, {
    get(_target, key) {
      if (key === 'measureText') return (s: string) => ({ width: String(s).length * 10 });
      if (key === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
      if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => ({ addColorStop: () => {} });
      return (...args: unknown[]) => void log.push(`${String(key)}(${args.map(fmt).join(',')})`);
    },
    set(_target, key, value) {
      log.push(`${String(key)}=${fmt(value)}`);
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}
