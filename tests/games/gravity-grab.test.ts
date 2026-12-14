// Gravity Grab played from the outside, on the real session with fake phones,
// on the platform kit: phones, flips and grabs, drops and coming back, the end
// of a round, whole games at two and twelve players, checkpoints, kicks and
// sleepers. The rules themselves are tested in gravity-grab-rules.test.ts.
//
// Two players always start in Gap Yard's small arena on partner spots: one on
// the floor over column 13, one on the ceiling under column 10.

import { afterEach, describe, expect, it } from 'vitest';

import { addBody, createWorld, makeTileset, parseLevel, stepWorld } from '../../client/src/games/_platform-kit/index.ts';
import { ARENA_TILES, DRIFT_DECK, GAP_YARD, MOVER_TILES } from '../../client/src/games/gravity-grab/arenas.ts';
import game, { BODY, GRAB_REACH, WORLD_TUNING } from '../../client/src/games/gravity-grab/host.ts';
import type { Saved } from '../../client/src/games/gravity-grab/host.ts';
import { BACK_MS, DIZZY_MS, FLIP_REST_MS, HEARTS, ROUNDS, WIN_POINTS } from '../../client/src/games/gravity-grab/rules.ts';
import type { ButtonPart, GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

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

const TILE = 64;
const SMALL = { width: 24 * TILE, height: 12 * TILE };

const status = (t: Play, id: string): StatusPanelPart => {
  const screen = t.screen(id)!;
  return screen.template === 'gamepad' ? screen.status! : (screen as MessageScreen).status;
};
const flipButton = (t: Play, id: string): ButtonPart => (t.screen(id) as GamepadScreen).right[0] as ButtonPart;
const hearts = (t: Play, id: string): number => status(t, id).hearts?.filled ?? 0;
const flip = (t: Play, id: string): void => t.link.event(id, 'flip', { n: 'down' });
const pos = (t: Play, id: string): { x: number; y: number } => {
  const a = t.avatarOf(id);
  if (!a) throw new Error(`${id} is not drawn`);
  return { x: a.x, y: a.y };
};
const onFloor = (t: Play, id: string): boolean => pos(t, id).y > SMALL.height / 2;

/** Walks a player until their x passes `x` (at `speed` of the stick), then lets go of the stick. */
function walkTo(t: Play, id: string, x: number, speed = 1, limitMs = 4000): void {
  const dir = Math.sign(x - pos(t, id).x);
  t.link.axis(id, 'move', dir * speed, 0);
  for (let ms = 0; ms < limitMs && Math.sign(x - pos(t, id).x) === dir; ms += 1000 / 60) t.run(1000 / 60);
  t.link.axis(id, 'move', 0, 0);
  t.run(600);
}

/** Gap Yard (small): the middle of each gap in the floor and the ceiling, in world units. */
function gapsOf(row: string): number[] {
  const mids: number[] = [];
  const re = /\.+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(row.slice(1, -1)))) mids.push((m.index + 1 + m[0].length / 2) * TILE);
  return mids;
}
const FLOOR_GAPS = gapsOf(GAP_YARD.small.grid[11]!);
const CEILING_GAPS = gapsOf(GAP_YARD.small.grid[0]!);

/** Walks a player into the nearest gap on their side, until they lose a heart. */
function walkIntoGap(t: Play, id: string): void {
  const before = hearts(t, id);
  const p = pos(t, id);
  const gaps = onFloor(t, id) ? FLOOR_GAPS : CEILING_GAPS;
  const target = gaps.slice().sort((a, b) => Math.abs(a - p.x) - Math.abs(b - p.x))[0]!;
  t.link.axis(id, 'move', Math.sign(target - p.x), 0);
  for (let ms = 0; ms < 5000 && hearts(t, id) === before && status(t, id).title !== 'Out'; ms += 50) t.run(50);
  t.link.axis(id, 'move', 0, 0);
}

/**
 * Puts `a` on the ceiling just right of the middle slab, over the floor gap
 * at columns 15-16, and `b` on the ceiling beside it, over the slab: when `b`
 * flips, both fall, `b` onto the slab and `a` through the gap.
 */
function grabSetup(t: Play, a: string, b: string): void {
  // a: up onto the slab's underside, then off its right end and up to the ceiling.
  flip(t, a);
  t.run(1200);
  walkTo(t, a, 16.45 * TILE, 0.3);
  // b: along the ceiling until within reach of a, gently: bodies push apart, and a shove would
  // move a off the floor gap below.
  walkTo(t, b, pos(t, a).x - BODY - 12, 0.4);
  expect(pos(t, a).y).toBeLessThan(2 * TILE);
  expect(pos(t, b).y).toBeLessThan(2 * TILE);
  expect(pos(t, a).x).toBeGreaterThan(16.4 * TILE);
  expect(pos(t, a).x).toBeLessThan(16.6 * TILE);
  expect(pos(t, a).x - pos(t, b).x).toBeGreaterThanOrEqual(BODY);
  expect(pos(t, a).x - pos(t, b).x).toBeLessThan(BODY + GRAB_REACH);
}

/** The two players of a two-player game: the one starting on the floor, then the one on the ceiling. */
function sides(t: Play): [string, string] {
  t.run(500);
  return onFloor(t, 'p1') ? ['p1', 'p2'] : ['p2', 'p1'];
}

describe('Gravity Grab', () => {
  it('gives every phone a stick, Flip and three hearts', () => {
    const t = start({ players: 4 });
    for (const id of ['p1', 'p2', 'p3', 'p4']) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move', mode: 'horizontal' });
      expect(screen.right).toEqual([expect.objectContaining({ type: 'button', id: 'flip', label: 'Flip', icon: 'rotate', cooldownMs: FLIP_REST_MS })]);
      expect(screen.status).toMatchObject({ hearts: { filled: HEARTS, total: HEARTS }, score: 0 });
    }
    expect(t.hud.scores.at(-1)).toHaveLength(4);
    expect(t.hud.timers.at(-1)).not.toBeNull();
  });

  it('starts two players on partner spots, one on the floor and one upside down on the ceiling', () => {
    const t = start({ players: 2 });
    const [floor, ceiling] = sides(t);
    const f = pos(t, floor);
    const c = pos(t, ceiling);
    expect(f.x + c.x).toBeCloseTo(SMALL.width, -1);
    expect(f.y + c.y).toBeCloseTo(SMALL.height, -1);
    expect(Math.abs(t.avatarOf(ceiling)!.options.rotation ?? 0)).toBeCloseTo(Math.PI, 1);
  });

  it('sends a player to the other side on Flip, upside down, and rests the button', () => {
    const t = start({ players: 2 });
    const [floor] = sides(t);
    const before = pos(t, floor);
    flip(t, floor);
    t.run(300);
    // Pressed again while resting: nothing.
    flip(t, floor);
    t.run(900);
    // Column 13 has the middle slab above it: the flip lands on its underside.
    expect(pos(t, floor).y).toBeLessThan(before.y - 2 * TILE);
    expect(Math.abs(pos(t, floor).x - before.x)).toBeLessThan(TILE / 4);
    expect(Math.abs(t.avatarOf(floor)!.options.rotation ?? 0)).toBeCloseTo(Math.PI, 1);
    expect(t.sfx.filter((s) => s === 'whoosh')).toHaveLength(1);
  });

  it('costs a heart for walking into a gap, and brings the player back after a moment', () => {
    const t = start({ players: 2 });
    const [floor] = sides(t);
    walkIntoGap(t, floor);
    expect(hearts(t, floor)).toBe(HEARTS - 1);
    expect(t.sfx).toContain('fall');
    expect(flipButton(t, floor).cooldownUntil).toBeGreaterThan(0);
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === floor)!.hearts!.filled).toBe(HEARTS - 1);
    t.run(BACK_MS + 200);
    expect(t.avatarOf(floor)).toBeDefined();
    expect(flipButton(t, floor).cooldownUntil).toBeUndefined();
    // Nobody earned anything: it was their own fall.
    expect(t.hud.scores.at(-1)!.every((s) => s.value === 0)).toBe(true);
  });

  it('takes a touching rival along on a flip, and drops them through a gap for a point', () => {
    const t = start({ players: 2 });
    const [a, b] = sides(t);
    grabSetup(t, a, b);
    flip(t, b);
    t.run(50);
    expect(t.sfx).toContain('push');
    expect(flipButton(t, a).cooldownUntil).toBeGreaterThan(0);
    // a is dizzy, so a's press is ignored and a falls through the floor gap.
    flip(t, a);
    t.run(1500);
    expect(hearts(t, a)).toBe(HEARTS - 1);
    expect(status(t, b).score).toBe(1);
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === b)!.value).toBe(1);
    // b landed on top of the slab, right way up.
    expect(Math.abs(t.avatarOf(b)!.options.rotation ?? 0)).toBeCloseTo(0, 1);
    expect(pos(t, b).y).toBeLessThan(5 * TILE);
  });

  it('lets a grabbed player flip back once the dizziness passes', () => {
    const t = start({ players: 2 });
    const [a, b] = sides(t);
    grabSetup(t, a, b);
    flip(t, b);
    t.run(DIZZY_MS + 40);
    flip(t, a);
    t.run(1500);
    expect(hearts(t, a)).toBe(HEARTS);
    expect(pos(t, a).y).toBeLessThan(SMALL.height / 2);
  });

  it('puts a player out after three drops, and gives the round to the last one standing', async () => {
    const t = start({ players: 2 });
    const [loser, winner] = sides(t);
    for (let i = 0; i < HEARTS; i++) {
      walkIntoGap(t, loser);
      if (i < HEARTS - 1) t.run(BACK_MS + 300);
    }
    await settle();
    expect(status(t, loser)).toMatchObject({ title: 'Out', place: 2, text: 'Fell', tone: 'bad' });
    expect(status(t, winner)).toMatchObject({ title: 'Round win', icon: 'crown', score: WIN_POINTS });
    expect(t.hud.banners).toContain(`${t.ctx.player(winner)!.name} wins`);
    expect(t.sfx).toContain('round-end');
    // The next round starts from a checkpoint with the points kept.
    await t.runUntil(() => t.saved()?.round === 2, 20_000);
    expect(t.saved()!.points[winner]).toBe(WIN_POINTS);
    expect(t.hud.interstitials).toContain('Round 2');
    expect(status(t, winner).score).toBe(WIN_POINTS);
    expect(status(t, loser).hearts?.filled).toBe(HEARTS);
  });

  for (const players of [2, 12]) {
    it(`plays a whole game at ${players} players to sensible placements`, async () => {
      const t = start({ players, seed: players });
      const ids = Array.from({ length: players }, (_, i) => `p${i + 1}`);
      let n = 99;
      const rand = (): number => {
        n = (n * 1103515245 + 12345) % 2 ** 31;
        return n / 2 ** 31;
      };
      let since = 0;
      await t.runUntil(() => {
        since += 1;
        if (since % 15 === 0) {
          for (const id of ids) {
            t.link.axis(id, 'move', rand() < 0.3 ? 0 : rand() < 0.5 ? -1 : 1, 0);
            if (rand() < 0.25) flip(t, id);
          }
        }
        return t.ended.length > 0;
      }, ROUNDS * 110_000);
      await settle();
      const outcome = t.ended[0]!;
      expect(outcome.type).toBe('finished');
      if (outcome.type !== 'finished') return;
      expect(outcome.result.placements.flat().sort()).toEqual(ids.slice().sort());
      expect(t.hud.interstitials).toEqual(['Round 2', 'Round 3']);
      for (const award of outcome.result.awards ?? []) expect(Number(award.value)).toBeGreaterThan(0);
    }, 120_000);
  }

  it('resumes from a checkpoint in the saved round with the points kept', () => {
    const resume: Saved = {
      round: 3,
      points: { p1: 4, p2: 1, p3: 0 },
      wins: { p1: 1, p2: 0, p3: 0 },
      drops: { p1: 1, p2: 1, p3: 0 },
      saves: { p1: 0, p2: 0, p3: 0 },
      bestGrab: { p1: 1, p2: 1, p3: 0 },
    };
    const t = start({ players: 3, resume });
    expect(t.saved()).toEqual(resume);
    expect(status(t, 'p1').score).toBe(4);
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.value).toBe(4);
  });

  it('removes a kicked player at once', () => {
    const t = start({ players: 3 });
    t.run(300);
    expect(t.avatarOf('p3')).toBeDefined();
    t.link.remove('p3');
    t.run(100);
    expect(t.avatarOf('p3')).toBeUndefined();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p2']);
  });

  it('draws a disconnected player asleep, standing still', () => {
    const t = start({ players: 3 });
    t.run(300);
    t.link.axis('p2', 'move', 1, 0);
    t.link.disconnect('p2');
    const before = pos(t, 'p2');
    t.run(600);
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    expect(Math.abs(pos(t, 'p2').x - before.x)).toBeLessThan(4);
    t.link.reconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).not.toBe('asleep');
  });
});

describe('Gravity Grab on Drift Deck', () => {
  for (const size of ['small', 'large'] as const) {
    it(`slides the ${size} decks to and fro, their spiked caps in step, and the caps hit whoever is in the way`, () => {
      const world = createWorld(parseLevel(DRIFT_DECK[size], makeTileset(ARENA_TILES)), { seed: 1, tuning: WORLD_TUNING });
      const isCap = (tag?: string): boolean => !!tag?.startsWith('cap');
      const caps = world.state.platforms.filter((p) => isCap(p.tag));
      const pairs = caps.map((cap) => ({ cap, deck: world.state.platforms.find((d) => !isCap(d.tag) && d.y === cap.y)! }));
      expect(pairs).toHaveLength(2);
      const gaps = pairs.map(({ cap, deck }) => cap.x - deck.x);
      const starts = pairs.map(({ cap }) => ({ x: cap.x + cap.w / 2, y: cap.y + cap.h / 2 }));
      const reach = pairs.map(({ deck }) => ({ min: deck.x, max: deck.x }));
      const hits = new Set<string>();
      for (let ms = 0; ms < 12_000; ms += 1000 / 60) {
        // Once the caps have moved off, someone hangs where each one started (the spot only a cap sweeps).
        if (ms >= 1500 && world.state.bodies.length === 0) {
          starts.forEach((s, i) => {
            expect(Math.abs(pairs[i]!.cap.x + pairs[i]!.cap.w / 2 - s.x)).toBeGreaterThan(TILE);
            addBody(world, { id: `in-the-way-${i}`, x: s.x, y: s.y, w: BODY, h: BODY }).pinned = true;
          });
        }
        for (const e of stepWorld(world, 1000 / 60)) {
          if (e.type === 'hazard' && e.platform !== null) hits.add(`${e.body} by ${e.platform}`);
        }
        pairs.forEach(({ cap, deck }, i) => {
          expect(cap.x - deck.x).toBeCloseTo(gaps[i]!, 6);
          reach[i]!.min = Math.min(reach[i]!.min, deck.x);
          reach[i]!.max = Math.max(reach[i]!.max, deck.x);
        });
      }
      for (const r of reach) expect(r.max - r.min).toBeCloseTo(MOVER_TILES * TILE, 0);
      expect([...hits].sort()).toEqual(pairs.map(({ cap }, i) => `in-the-way-${i} by ${cap.id}`).sort());
    });
  }
});
