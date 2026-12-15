import { afterEach, describe, expect, it } from 'vitest';

import { ARENA, COLS, CRATE, MAX_SPAWNS, OPEN, ROWS, TILE, VOID, WALL, index, isConnected, makeLayout, ringOf, tileOf } from '../../client/src/games/tank-tussle/arena.ts';
import type { Layout } from '../../client/src/games/tank-tussle/arena.ts';
import game, { WIN_ROUNDS } from '../../client/src/games/tank-tussle/host.ts';
import type { Saved } from '../../client/src/games/tank-tussle/host.ts';
import { AMMO, FIRE_GAP_MS, MAX_BOUNCES, REFILL_MS, RELOAD_DELAY_MS, SPEED_MS, TANK_RADIUS, World } from '../../client/src/games/tank-tussle/world.ts';
import type { KnockOut, WorldEvents } from '../../client/src/games/tank-tussle/world.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import type { GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

// ---------------------------------------------------------------------------
// The arena
// ---------------------------------------------------------------------------

describe('Tank Tussle arenas', () => {
  const layouts = Array.from({ length: 120 }, (_, i) => ({ seed: i + 1, layout: makeLayout(createRandom(i + 1)) }));

  it('makes the same arena from the same seed, and different ones from others', () => {
    expect(makeLayout(createRandom(42)).cells).toEqual(makeLayout(createRandom(42)).cells);
    const distinct = new Set(layouts.map(({ layout }) => layout.cells.join('')));
    expect(distinct.size).toBeGreaterThan(110);
  });

  it('mirrors every arena both ways, so every corner is the same', () => {
    for (const { layout } of layouts) {
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const v = layout.cells[index(c, r)];
          expect(layout.cells[index(COLS - 1 - c, r)]).toBe(v);
          expect(layout.cells[index(c, ROWS - 1 - r)]).toBe(v);
        }
      }
    }
  });

  it('keeps every arena fully connected, with crates counted as solid', () => {
    for (const { seed, layout } of layouts) {
      if (!isConnected(layout.cells)) throw new Error(`seed ${seed} is cut up`);
      const walls = layout.cells.filter((v) => v === WALL).length;
      const crates = layout.cells.filter((v) => v === CRATE).length;
      expect(walls).toBeGreaterThanOrEqual(8);
      expect(crates).toBeGreaterThanOrEqual(4);
    }
  });

  it('leaves room round every spawn', () => {
    for (const { layout } of layouts) {
      expect(layout.spawns).toHaveLength(MAX_SPAWNS);
      for (const spot of layout.spawns) {
        for (const [dx, dy] of [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ] as const) {
          const { c, r } = tileOf(spot.x + dx * TILE, spot.y + dy * TILE);
          expect(layout.cells[index(c, r)]).toBe(OPEN);
        }
      }
    }
  });

  it('counts rings from the edge in', () => {
    expect(ringOf(0, 5)).toBe(0);
    expect(ringOf(COLS - 1, 5)).toBe(0);
    expect(ringOf(3, 3)).toBe(3);
    expect(ringOf(COLS / 2, ROWS / 2)).toBe(ROWS / 2 - 1);
  });
});

// ---------------------------------------------------------------------------
// The world, on its own
// ---------------------------------------------------------------------------

const DT = 1 / 60;

function openArena(): Layout {
  return { cells: new Uint8Array(COLS * ROWS), spawns: [] };
}

function makeWorld(layout = openArena()) {
  const outs: { id: string; by: string | null; how: KnockOut }[] = [];
  const sounds: string[] = [];
  const ammo: string[] = [];
  const power: string[] = [];
  const events: WorldEvents = {
    knockOut: (tank, by, how) => outs.push({ id: tank.id, by: by?.id ?? null, how }),
    ammo: (tank) => ammo.push(tank.id),
    power: (tank) => power.push(tank.id),
    sound: (name) => sounds.push(name),
  };
  const world = new World(layout, events);
  let now = 0;
  const clock = {
    get now() {
      return now;
    },
    /** Steps the world, calling `each` first in every frame. */
    run(ms: number, each?: () => void): void {
      for (let t = 0; t < ms; t += 1000 / 60) {
        each?.();
        now += 1000 / 60;
        world.step(DT, now);
      }
    },
    wait(ms: number): void {
      now += ms;
    },
  };
  return { world, outs, sounds, ammo, power, clock };
}

const midY = ARENA.y + ARENA.h / 2;

describe('Tank Tussle world', () => {
  it('turns a tank to the stick and drives it there; at rest it stays put', () => {
    const { world, clock } = makeWorld();
    const a = world.addTank('a', 600, 600, 0);
    clock.run(1000, () => world.drive(a, 0, -1, DT, clock.now));
    expect(a.heading).toBeCloseTo(-Math.PI / 2, 2);
    expect(a.y).toBeLessThan(600 - 200);
    expect(Math.abs(a.x - 600)).toBeLessThan(30);
    const { x, y } = a;
    clock.run(500, () => world.drive(a, 0, 0, DT, clock.now));
    expect(a).toMatchObject({ x, y });
  });

  it('stops a tank at walls and at the edge', () => {
    const layout = openArena();
    layout.cells[index(10, 7)] = WALL;
    const { world, clock } = makeWorld(layout);
    const a = world.addTank('a', ARENA.x + 6 * TILE, ARENA.y + 7.5 * TILE, 0);
    clock.run(3000, () => world.drive(a, 1, 0, DT, clock.now));
    expect(a.x).toBeCloseTo(ARENA.x + 10 * TILE - TANK_RADIUS, 0);
    clock.run(4000, () => world.drive(a, 0, -1, DT, clock.now));
    expect(a.y).toBeCloseTo(ARENA.y + TANK_RADIUS, 0);
  });

  it('holds three shots; nothing comes back while it keeps firing, then they refill quickly', () => {
    const { world, ammo, clock } = makeWorld();
    const a = world.addTank('a', ARENA.x + 100, midY, 0);
    expect(world.ready(a)).toBe(AMMO);
    expect(world.fire(a, clock.now)).toBe(true);
    expect(world.fire(a, clock.now + FIRE_GAP_MS / 2)).toBe(false);
    for (let i = 1; i < AMMO; i++) {
      clock.run(FIRE_GAP_MS + 20);
      expect(world.fire(a, clock.now)).toBe(true);
    }
    const last = clock.now;
    expect(world.ready(a)).toBe(0);
    clock.run(FIRE_GAP_MS + 20);
    expect(world.fire(a, clock.now)).toBe(false);
    expect(world.charge(a, clock.now)).toBe(0);
    // Even with every shot gone from the air, nothing comes back early.
    world.shots = [];
    ammo.length = 0;
    clock.run(last + RELOAD_DELAY_MS - 50 - clock.now);
    expect(world.ready(a)).toBe(0);
    clock.run(100);
    expect(world.ready(a)).toBe(1);
    clock.run(REFILL_MS * (AMMO - 1));
    expect(world.ready(a)).toBe(AMMO);
    expect(ammo).toEqual(Array(AMMO).fill('a'));
    expect(world.charge(a, clock.now)).toBe(0);
  });

  it('starts the wait over with every shot, so firing steadily runs dry', () => {
    const { world, clock } = makeWorld();
    const a = world.addTank('a', ARENA.x + 100, midY, 0);
    // A shot just before any would come back: none ever does.
    for (let i = 0; i < AMMO; i++) {
      expect(world.fire(a, clock.now)).toBe(true);
      world.shots = [];
      clock.run(RELOAD_DELAY_MS - 100);
    }
    expect(world.ready(a)).toBe(0);
  });

  it('bounces a shot off three walls, and the next wall ends it', () => {
    const { world, sounds, ammo, clock } = makeWorld();
    const a = world.addTank('a', ARENA.x + 200, ARENA.y + 300, 0);
    world.fire(a, clock.now);
    // Out of the way of its own shot on the way back.
    a.y = ARENA.y + 700;
    let end = { x: 0, y: 0 };
    clock.run(12_000, () => {
      if (world.shots[0]) end = { x: world.shots[0].x, y: world.shots[0].y };
    });
    expect(world.shots).toHaveLength(0);
    expect(MAX_BOUNCES).toBe(3);
    expect(sounds.filter((s) => s === 'bounce')).toHaveLength(MAX_BOUNCES);
    // Right wall, left, right, and gone at the left wall.
    expect(end.x).toBeLessThan(ARENA.x + 40);
    expect(ammo).toEqual(['a', 'a']);
    expect(world.ready(a)).toBe(AMMO);
  });

  it('stops the outer shots of a triple at the first wall; the middle one bounces as usual', () => {
    const { world, sounds, clock } = makeWorld();
    const a = world.addTank('a', ARENA.x + 1000, midY, 0);
    world.addPickup('triple', a.x, a.y, clock.now);
    clock.run(20);
    world.fire(a, clock.now);
    // Out of the way of its own shots on the way back.
    a.y = ARENA.y + 60;
    expect(world.shots).toHaveLength(3);
    // Long enough for all three to reach the right wall, not for the middle one to come back.
    clock.run(1300);
    expect(world.shots).toHaveLength(1);
    expect(world.shots[0]!.vx).toBeLessThan(0);
    expect(sounds.filter((s) => s === 'bounce')).toHaveLength(1);
  });

  it('knocks a tank out with one hit', () => {
    const { world, outs, sounds, clock } = makeWorld();
    const a = world.addTank('a', ARENA.x + 200, midY, 0);
    const b = world.addTank('b', ARENA.x + 700, midY, Math.PI);
    world.fire(a, clock.now);
    clock.run(1000);
    expect(b.out).toBe(true);
    expect(outs).toEqual([{ id: 'b', by: 'a', how: 'shot' }]);
    expect(sounds).toContain('explode');
    expect(world.shots).toHaveLength(0);
  });

  it('counts a hit after a bounce as a trick shot, and a tank can be hit by its own bounced shot', () => {
    const { world, outs, clock } = makeWorld();
    const x = ARENA.x + 600;
    const a = world.addTank('a', x, ARENA.y + 300, -Math.PI / 2);
    const b = world.addTank('b', x, ARENA.y + 600, 0);
    world.fire(a, clock.now);
    a.x += 300;
    clock.run(2000);
    expect(outs).toEqual([{ id: 'b', by: 'a', how: 'bounce' }]);
    expect(b.out).toBe(true);

    const own = makeWorld();
    const c = own.world.addTank('c', x, ARENA.y + 300, -Math.PI / 2);
    own.world.fire(c, own.clock.now);
    own.clock.run(2000);
    expect(own.outs).toEqual([{ id: 'c', by: null, how: 'own' }]);
  });

  it('knocks a tank out with its own shot fired point blank into a wall', () => {
    const { world, outs, clock } = makeWorld();
    const a = world.addTank('a', ARENA.x + TANK_RADIUS, midY, Math.PI);
    world.fire(a, clock.now);
    clock.run(300);
    expect(outs).toEqual([{ id: 'a', by: null, how: 'own' }]);
  });

  it('lets a shot fired in the open leave its own tank, driving or turning', () => {
    const { world, outs, clock } = makeWorld();
    const a = world.addTank('a', ARENA.x + 300, midY, 0);
    world.fire(a, clock.now);
    clock.run(400, () => world.drive(a, 1, 0, DT, clock.now));
    const b = world.addTank('b', ARENA.x + 300, midY + 200, 0);
    world.fire(b, clock.now);
    clock.run(400, () => world.drive(b, 0, 1, DT, clock.now));
    expect(outs).toEqual([]);
  });

  it('takes a hit on a shield instead', () => {
    const { world, outs, power, sounds, clock } = makeWorld();
    const a = world.addTank('a', ARENA.x + 200, midY, 0);
    const b = world.addTank('b', ARENA.x + 700, midY, Math.PI);
    b.shield = true;
    world.fire(a, clock.now);
    clock.run(1000);
    expect(b.out).toBe(false);
    expect(b.shield).toBe(false);
    expect(outs).toEqual([]);
    expect(power).toEqual(['b']);
    expect(sounds).toContain('hit');
  });

  it('breaks a crate with one shot, which ends the shot', () => {
    const layout = openArena();
    const { c, r } = tileOf(ARENA.x + 600, midY);
    layout.cells[index(c, r)] = CRATE;
    const { world, sounds, clock } = makeWorld(layout);
    const a = world.addTank('a', ARENA.x + 200, midY, 0);
    world.fire(a, clock.now);
    clock.run(1000);
    expect(world.cell(c, r)).toBe(OPEN);
    expect(world.shots).toHaveLength(0);
    expect(sounds).toContain('crumble');
    expect(sounds).not.toContain('bounce');
  });

  it('lets two shots that meet knock each other out of the air', () => {
    const { world, outs, clock } = makeWorld();
    const a = world.addTank('a', ARENA.x + 200, midY, 0);
    const b = world.addTank('b', ARENA.x + 1200, midY, Math.PI);
    world.fire(a, clock.now);
    world.fire(b, clock.now);
    clock.run(1500);
    expect(outs).toEqual([]);
    expect(world.shots).toHaveLength(0);
    // A shot gone from the air does not come back any sooner.
    expect(world.ready(a)).toBe(AMMO - 1);
  });

  it('gives powers from pickups: triple shot fires three as one volley; speed runs out', () => {
    const { world, power, clock } = makeWorld();
    const a = world.addTank('a', ARENA.x + 300, midY, 0);
    world.addPickup('triple', a.x + 40, a.y, clock.now);
    world.addPickup('speed', a.x, a.y + 40, clock.now);
    clock.run(50);
    expect(world.pickups).toHaveLength(0);
    expect(power).toEqual(['a', 'a']);
    world.fire(a, clock.now);
    expect(world.shots).toHaveLength(3);
    expect(world.ready(a)).toBe(AMMO - 1);
    // Off the board, so they cannot bounce back into it.
    world.shots = [];

    const start = a.x;
    clock.run(500, () => world.drive(a, 1, 0, DT, clock.now));
    const fast = a.x - start;
    clock.run(SPEED_MS);
    expect(a.speedUntil).toBe(0);
    const again = a.x;
    clock.run(500, () => world.drive(a, 1, 0, DT, clock.now));
    expect(fast).toBeGreaterThan((a.x - again) * 1.3);
  });

  it('closes the arena ring by ring, and a tank caught on a closed tile is out', () => {
    const { world, outs, clock } = makeWorld();
    const a = world.addTank('a', ARENA.x + TILE / 2, ARENA.y + TILE * 3, 0);
    const b = world.addTank('b', ARENA.x + ARENA.w / 2, midY, 0);
    world.closeRing(clock.now);
    expect(world.closed).toBe(1);
    expect(world.cell(0, 0)).toBe(VOID);
    expect(world.cell(1, 1)).toBe(OPEN);
    expect(outs).toEqual([{ id: 'a', by: null, how: 'ring' }]);
    expect(b.out).toBe(false);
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
const fire = (t: Play, id: string): void => t.link.event(id, 'fire', { n: 'down' });
const centre = { x: ARENA.x + ARENA.w / 2, y: ARENA.y + ARENA.h / 2 };

/** Steers a player's tank at the middle of the arena, frame by frame. */
function headForMiddle(t: Play, id: string): void {
  const at = t.avatarOf(id);
  if (!at) return;
  const dx = centre.x - at.x;
  const dy = centre.y - at.y;
  const d = Math.hypot(dx, dy) || 1;
  t.link.axis(id, 'drive', dx / d, dy / d);
}

describe('Tank Tussle', () => {
  it('gives every phone a stick to drive, Fire with three shots, and its round wins', () => {
    const t = start({ players: 2 });
    for (const id of ['p1', 'p2']) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'drive' });
      expect(screen.right).toHaveLength(1);
      expect(screen.right[0]).toMatchObject({ id: 'fire', label: 'Fire', pips: { filled: AMMO, total: AMMO } });
      expect(screen.status).toMatchObject({ pips: { filled: 0, total: WIN_ROUNDS } });
    }
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 0, out: false },
      { playerId: 'p2', value: 0, out: false },
    ]);
  });

  it('starts tanks well apart, eight of them too', () => {
    const two = start({ players: 2 });
    two.run(50);
    const a = two.avatarOf('p1')!;
    const b = two.avatarOf('p2')!;
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(1200);

    const eight = start({ players: 8 });
    eight.run(50);
    const spots = Array.from({ length: 8 }, (_, i) => eight.avatarOf(`p${i + 1}`)!);
    for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) expect(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y)).toBeGreaterThan(4 * TILE);
  });

  it('drives where the stick points', () => {
    const t = start({ players: 2 });
    t.run(50);
    const before = t.avatarOf('p1')!;
    for (let i = 0; i < 30; i++) {
      headForMiddle(t, 'p1');
      t.run(1000 / 60);
    }
    const after = t.avatarOf('p1')!;
    expect(Math.hypot(centre.x - after.x, centre.y - after.y)).toBeLessThan(Math.hypot(centre.x - before.x, centre.y - before.y) - 60);
  });

  it('fires on Fire, and the button shows one shot fewer', () => {
    const t = start({ players: 2 });
    t.run(50);
    fire(t, 'p1');
    t.run(50);
    expect(t.sfx).toContain('shoot');
    expect((t.screen('p1') as GamepadScreen).right[0]!.pips).toEqual({ filled: AMMO - 1, total: AMMO });
  });

  it('closes the arena after a minute: a tank caught is out, and the last one running wins the round', async () => {
    const t = start({ players: 3 });
    await t.runUntil(() => {
      headForMiddle(t, 'p1');
      return status(t, 'p2').title === 'Out';
    }, 90_000);
    expect(t.hud.banners).toContain('Closing in');
    // The two left in their corners are caught together, and share the place.
    for (const id of ['p2', 'p3']) expect(status(t, id)).toMatchObject({ title: 'Out', text: 'Caught', place: 2, tone: 'bad' });
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win', pips: { filled: 1, total: WIN_ROUNDS } });
    expect(t.hud.banners.at(-1)).toMatch(/wins$/);
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.value).toBe(1);
  });

  it('calls a round where the last tanks go out together a draw', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => t.hud.banners.includes('Draw'), 90_000);
    expect(status(t, 'p1')).toMatchObject({ title: 'Out', place: 1 });
    expect(status(t, 'p2')).toMatchObject({ title: 'Out', place: 1 });
  });

  it('saves each round with its arena, and a refresh replays it with the wins kept', async () => {
    const t = start({ players: 2 });
    const first = t.saved()!;
    expect(first).toMatchObject({ round: 1, wins: { p1: 0, p2: 0 } });
    await t.runUntil(() => {
      headForMiddle(t, 'p1');
      return t.saved()?.round === 2;
    }, 100_000);
    const saved = t.saved()!;
    expect(saved.wins).toEqual({ p1: 1, p2: 0 });
    expect(saved.seed).not.toBe(first.seed);

    const back = start({ players: 2, resume: saved });
    expect(back.saved()).toEqual(saved);
    expect(status(back, 'p1').pips).toEqual({ filled: 1, total: WIN_ROUNDS });
  });

  it('saves the win and the next arena when a round ends, so a refresh in the break plays on from the next round', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => {
      headForMiddle(t, 'p1');
      return t.saved()?.round === 2;
    }, 100_000);
    // In the break: the round is won and saved, and no card has shown yet.
    const inBreak = t.saved()!;
    expect(inBreak.wins).toEqual({ p1: 1, p2: 0 });
    expect(t.hud.interstitials).toEqual([]);

    const back = start({ players: 2, resume: inBreak });
    expect(back.saved()).toEqual(inBreak);
    expect(status(back, 'p1').pips).toEqual({ filled: 1, total: WIN_ROUNDS });
    expect(back.session.state).toBe('running');

    // Played on without the refresh, round 2 is in the same arena.
    await t.runUntil(() => t.hud.interstitials.length === 1 && t.saved()?.round === 2 && t.screen('p1')!.template === 'gamepad', 20_000);
    expect(t.saved()).toEqual(inBreak);
  });

  it('goes straight to the results after a refresh in the break that follows the deciding round', async () => {
    const t = start({ players: 3 });
    let last: Saved | null = null;
    await t.runUntil(() => {
      headForMiddle(t, 'p1');
      const saved = t.saved();
      if (saved && saved.wins.p1 === WIN_ROUNDS) last = saved;
      return last !== null;
    }, 400_000);
    const deciding = last as unknown as Saved;

    // It ends as it is built: no GO, so no countdown before the results.
    const back = playGame(game, { players: 3, resume: deciding });
    active.push(back);
    expect(back.session.state).toBe('ended');
    expect(back.hud.timers).toEqual([]);
    await settle();
    const outcome = back.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p1'], ['p2', 'p3']]);
    expect(back.hud.interstitials).toEqual([]);
  });

  it('plays to three round wins, then ranks by wins', async () => {
    const t = start({ players: 3 });
    await t.runUntil(() => {
      headForMiddle(t, 'p1');
      return t.session.state === 'ended';
    }, 400_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p1'], ['p2', 'p3']]);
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
    // Below two players the platform stops the game itself.
    expect(t.session.state).toBe('ended');
  });

  it('shows a player whose phone has gone as asleep', () => {
    const t = start({ players: 2 });
    t.link.disconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
  });

  it('runs a busy round with eight players', async () => {
    const t = start({ players: 8 });
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      for (let i = 1; i <= 8; i++) {
        const a = (frame / 40 + i) * 1.3;
        if (frame % 10 === i % 10) t.link.axis(`p${i}`, 'drive', Math.cos(a), Math.sin(a));
        if (frame % 25 === i) fire(t, `p${i}`);
      }
      return t.saved()?.round === 2;
    }, 120_000);
    expect(t.sfx).toContain('shoot');
    expect(t.sfx).toContain('round-end');
  });
});
