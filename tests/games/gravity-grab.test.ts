// Gravity Grab played from the outside, on the real session with fake phones,
// on the platform kit: phones, flips and grabs, drops and coming back, the end
// of a round, whole games at two and twelve players, checkpoints, kicks and
// sleepers. The rules themselves are tested in gravity-grab-rules.test.ts.
//
// Two players always start in Gap Yard's small arena on partner spots: one on
// the floor over column 13, one on the ceiling under column 10.

import { afterEach, describe, expect, it } from 'vitest';

import { addBody, createCamera, createWorld, makeTileset, parseLevel, stepWorld, tileAt, viewOf } from '../../client/src/games/_platform-kit/index.ts';
import { ARENA_TILES, CRACK_MS, DRIFT_DECK, GAP_YARD, MOVER_TILES, SPIKE_MILL, arenaFor } from '../../client/src/games/gravity-grab/arenas.ts';
import { drawCap } from '../../client/src/games/gravity-grab/art.ts';
import game, { BODY, GRAB_REACH, WORLD_TUNING, arenaCrumblePlan, arenaView, crackColumns, stripHearts } from '../../client/src/games/gravity-grab/host.ts';
import type { Saved } from '../../client/src/games/gravity-grab/host.ts';
import { BACK_MS, DIZZY_MS, FLIP_REST_MS, HEARTS, ROUNDS, WIN_POINTS } from '../../client/src/games/gravity-grab/rules.ts';
import type { ButtonPart, GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import type { ThemeTokens } from '../../shared/theme.ts';
import { TEST_THEME, playGame, settle } from './harness.ts';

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
const TEST_TOKENS = TEST_THEME as unknown as ThemeTokens;
const TEST_LINE = 3;

/**
 * The score strip's lowest edge (stage px, before its 5 px shadow) at its
 * widest, by player count, measured on the TV under the four themes, worst
 * of them: up to eight players with hearts at two digits (Arcade wraps five
 * to a second row), from nine without hearts and allowing three digits (two
 * rows of small cells).
 */
const STRIP_BOTTOM: Record<number, number> = { 2: 134, 5: 226, 6: 226, 8: 226, 9: 202, 12: 202 };
/** The round clock: its left edge and its bottom, shadow included. */
const CLOCK = { left: 1682, bottom: 198 };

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
    // Saved at once: the next round, with the points.
    expect(t.saved()).toMatchObject({ round: 2, points: { [winner]: WIN_POINTS, [loser]: 0 }, wins: { [winner]: 1 } });
    await t.runUntil(() => t.hud.interstitials.includes('Round 2') && status(t, loser).hearts?.filled === HEARTS, 20_000);
    expect(t.saved()).toMatchObject({ round: 2, points: { [winner]: WIN_POINTS } });
    expect(status(t, winner).score).toBe(WIN_POINTS);
  });

  it('goes on to the next round after a refresh in the break, and to the results after the last', async () => {
    const t = start({ players: 2 });
    const [loser, winner] = sides(t);
    for (let i = 0; i < HEARTS; i++) {
      walkIntoGap(t, loser);
      if (i < HEARTS - 1) t.run(BACK_MS + 300);
    }
    await settle();
    // The host refreshes in the break: a new session from the last checkpoint.
    const saved = t.saved()!;
    const again = start({ players: 2, resume: saved });
    expect(again.saved()).toMatchObject({ round: 2, points: { [winner]: WIN_POINTS } });
    expect(status(again, winner)).toMatchObject({ score: WIN_POINTS, hearts: { filled: HEARTS } });
    expect(again.hud.timers.at(-1)).not.toBeNull();

    // Saved after round 3: a refresh then shows the results, placed by the saved points.
    const done = start({ players: 2, resume: { ...saved, round: ROUNDS + 1, points: { [winner]: 9, [loser]: 2 }, wins: { [winner]: 3, [loser]: 0 } } });
    await settle();
    expect(done.ended).toHaveLength(1);
    const outcome = done.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([[winner], [loser]]);
    expect(done.hud.interstitials).toEqual([]);
  });

  it('keeps a grabbed player\'s Flip locked for the rest of their own flip when that runs longer', () => {
    const t = start({ players: 2 });
    const [a, b] = sides(t);
    // a flips up under the middle slab and hangs there.
    flip(t, a);
    t.run(1200);
    // b drops onto the slab, walks off its left end to the floor, and under a.
    flip(t, b);
    t.run(1200);
    walkTo(t, b, 7.4 * TILE, 0.6);
    t.run(800);
    walkTo(t, b, pos(t, a).x - BODY - 8, 0.4);
    expect(onFloor(t, b)).toBe(true);
    expect(pos(t, a).y).toBeLessThan(8 * TILE);
    expect(pos(t, a).y).toBeGreaterThan(7 * TILE);
    // b flips up beside a, and a flips back down at once, taking b along, 500 ms into b's rest.
    flip(t, b);
    t.run(500);
    expect(pos(t, b).y).toBeLessThan(8 * TILE);
    flip(t, a);
    t.run(1000 / 60);
    expect(t.sfx.filter((s) => s === 'push')).toHaveLength(1);
    const lock = flipButton(t, b).cooldownUntil! - t.link.now;
    expect(lock).toBeGreaterThan(DIZZY_MS + 50);
    expect(lock).toBeLessThanOrEqual(FLIP_REST_MS - 450);
    // Pressed while the button is locked: nothing, as the phone shows.
    flip(t, b);
    t.run(200);
    expect(t.sfx.filter((s) => s === 'whoosh')).toHaveLength(4);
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

/**
 * Records what a frame draws, in stage coordinates: the "+1"s (fillText), the
 * shared name tags, and the hearts drawn by the game (two curves each). Tracks
 * translate and scale, which is all the camera and the pops use.
 */
function record(t: Play): { log: { kind: 'text' | 'tag' | 'heart'; id?: string; text?: string; x: number; y: number; scale?: number }[] } {
  const g = t.stage.g as unknown as Record<string, unknown>;
  let m = { k: 1, x: 0, y: 0 };
  const stack: (typeof m)[] = [];
  const log: { kind: 'text' | 'tag' | 'heart'; id?: string; text?: string; x: number; y: number; scale?: number }[] = [];
  let curves = 0;
  let from = { x: 0, y: 0 };
  g.save = () => void stack.push({ ...m });
  g.restore = () => void (m = stack.pop() ?? { k: 1, x: 0, y: 0 });
  g.translate = (x: number, y: number) => void (m = { k: m.k, x: m.x + m.k * x, y: m.y + m.k * y });
  g.scale = (s: number) => void (m = { ...m, k: m.k * s });
  g.setTransform = (a?: unknown, _b?: number, _c?: number, _d?: number, e?: number, f?: number) =>
    void (m = typeof a === 'number' ? { k: a, x: e ?? 0, y: f ?? 0 } : { k: 1, x: 0, y: 0 });
  g.resetTransform = () => void (m = { k: 1, x: 0, y: 0 });
  g.fillText = (text: string, x: number, y: number) => void log.push({ kind: 'text', text, x: m.x + m.k * x, y: m.y + m.k * y });
  g.moveTo = (x: number, y: number) => {
    curves = 0;
    from = { x: m.x + m.k * x, y: m.y + m.k * y };
  };
  g.bezierCurveTo = () => void (curves += 1);
  // A path of just two curves from its moveTo is a heart.
  g.closePath = () => void (curves === 2 && log.push({ kind: 'heart', ...from }));
  const ctx = t.ctx as { hud: { nameTag: Play['ctx']['hud']['nameTag'] } };
  ctx.hud.nameTag = (_g, player, x, y, options) => void log.push({ kind: 'tag', id: player.id, x, y, scale: options?.scale ?? 1 });
  const begin = t.stage.onBegin;
  t.stage.onBegin = () => {
    begin?.();
    log.length = 0;
  };
  return { log };
}

describe('Gravity Grab on the TV', () => {
  it('pops the "+1" after the name tags and past them, for all of its life', () => {
    const t = start({ players: 2 });
    const [a, b] = sides(t);
    grabSetup(t, a, b);
    const { log } = record(t);
    flip(t, b);
    let frames = 0;
    for (let ms = 0; ms < 1500; ms += 1000 / 60) {
      t.run(1000 / 60);
      const pop = log.findIndex((e) => e.kind === 'text' && e.text === '+1');
      if (pop < 0) continue;
      frames += 1;
      const tag = log.findLast((e) => e.kind === 'tag' && e.id === b)!;
      expect(log.findLastIndex((e) => e.kind === 'tag')).toBeLessThan(pop);
      // b is the right way up on the slab: the tag is over the head and the "+1" over the tag.
      const half = 21 * tag.scale!;
      expect(log[pop]!.y).toBeLessThan(tag.y - half);
      expect(Math.abs(log[pop]!.x - tag.x)).toBeLessThan(4);
    }
    expect(frames).toBeGreaterThan(30);
    expect(hearts(t, a)).toBe(HEARTS - 1);
  });

  for (const players of [2, 5, 6, 8, 9, 12]) {
    it(`frames the whole arena clear of the score strip and the clock at ${players} players`, () => {
      const view = arenaView(players);
      // The strip's lowest edge with every score at two digits, measured on the TV under the four themes.
      expect(view.y).toBeGreaterThanOrEqual(STRIP_BOTTOM[players]! + 8);
      // The round clock: the arena is under it, or beside it.
      expect(view.y >= CLOCK.bottom || view.x + view.w <= CLOCK.left).toBe(true);
      expect(view.y + view.h).toBeLessThanOrEqual(1080 - 54);
      // Fitted whole, at the same size in every round.
      for (const round of [1, 2, 3]) {
        const source = arenaFor(round, players).source;
        const world = createWorld(parseLevel(source, makeTileset(ARENA_TILES)), { seed: 1 });
        const seen = viewOf(createCamera(world, { mode: 'fit', viewport: view }));
        expect(seen.camera.zoom * world.level.width).toBeLessThanOrEqual(view.w + 0.5);
        expect(seen.camera.zoom * world.level.height).toBeLessThanOrEqual(view.h + 0.5);
        expect(seen.camera.zoom * world.level.height).toBeGreaterThan(view.h - 0.5);
      }
      // Hearts in the strip up to eight players; past that, by each avatar.
      const t = start({ players });
      t.run(100);
      const { log } = record(t);
      t.run(1000 / 60);
      const withHearts = t.hud.scores.at(-1)!.filter((s) => s.hearts).length;
      expect(withHearts).toBe(stripHearts(players) ? players : 0);
      expect(log.filter((e) => e.kind === 'heart')).toHaveLength(stripHearts(players) ? 0 : players * HEARTS);
    });
  }

  it('shows the hearts each player has left by their avatar in a big game, past the name tag', () => {
    const t = start({ players: 12 });
    t.run(300);
    const { log } = record(t);
    t.run(1000 / 60);
    const tags = log.filter((e) => e.kind === 'tag');
    const marks = log.filter((e) => e.kind === 'heart');
    expect(tags).toHaveLength(12);
    for (const tag of tags) {
      // Three hearts in a row past this tag: up the screen from a tag over a head, down from one under a head.
      const upsideDown = Math.abs(t.avatarOf(tag.id!)!.options.rotation ?? 0) > Math.PI / 2;
      const half = 21 * tag.scale!;
      const mine = marks.filter((h) => Math.abs(h.x - tag.x) < 40 && (upsideDown ? h.y > tag.y + half && h.y < tag.y + half + 30 : h.y < tag.y - half && h.y > tag.y - half - 30));
      expect(mine).toHaveLength(HEARTS);
    }
    expect(tags.every((tag) => log.indexOf(tag) < log.indexOf(marks[0]!))).toBe(true);
  });
});

describe('Gravity Grab crumbling ends on the kit', () => {
  for (const size of ['small', 'large'] as const) {
    it(`takes Spike Mill's spikes with the ground that holds them, and shows the first step (${size})`, () => {
      const world = createWorld(parseLevel(SPIKE_MILL[size], makeTileset(ARENA_TILES)), { seed: 1, tuning: WORLD_TUNING });
      const { cols, rows } = world.level;
      const name = (col: number, row: number): string => tileAt(world, col, row).name;
      const plan = arenaCrumblePlan(world);
      // The ends start as gaps: the first step is the first one with ground.
      crackColumns(world, plan[0]!);
      expect(plan[0]!.some((col) => name(col, 0) === 'crack' || name(col, rows - 1) === 'crack')).toBe(true);
      const blocks: string[] = [];
      for (let row = 2; row < rows - 2; row++) for (let col = 0; col < cols; col++) blocks.push(name(col, row));
      let spikesWent = 0;
      for (const step of plan.slice(1)) crackColumns(world, step);
      for (const col of plan.flat()) {
        if (name(col, 1) === 'spikes-down-crack') spikesWent += 1;
        if (name(col, rows - 2) === 'spikes-crack') spikesWent += 1;
      }
      expect(spikesWent).toBeGreaterThanOrEqual(4);
      for (let ms = 0; ms < CRACK_MS + 200; ms += 1000 / 60) stepWorld(world, 1000 / 60);
      // Nothing floats: every spike on the ceiling or the floor row still has ground behind it.
      for (let col = 1; col < cols - 1; col++) {
        if (name(col, 1).startsWith('spikes')) expect(name(col, 0)).toBe('ground');
        if (name(col, rows - 2).startsWith('spikes')) expect(name(col, rows - 1)).toBe('ground');
      }
      for (const col of plan.flat()) {
        for (const row of [0, 1, rows - 2, rows - 1]) expect(['empty', 'ground']).toContain(name(col, row));
        expect(name(col, 0)).toBe('empty');
      }
      // The floating blocks and their spikes stay.
      const after: string[] = [];
      for (let row = 2; row < rows - 2; row++) for (let col = 0; col < cols; col++) after.push(name(col, row));
      expect(after).toEqual(blocks);
    });
  }
});

describe('Gravity Grab spiked caps', () => {
  it('are drawn to the edges of their hit box, and hit only what touches them', () => {
    const world = createWorld(parseLevel(DRIFT_DECK.small, makeTileset(ARENA_TILES)), { seed: 1, tuning: WORLD_TUNING });
    for (const cap of world.state.platforms.filter((p) => p.tag?.startsWith('cap'))) {
      const facing = cap.tag === 'cap-left' ? 'left' : 'right';
      // The drawing's extent, strokes included.
      const xs: number[] = [];
      const ys: number[] = [];
      const point = (x: number, y: number): void => {
        xs.push(x);
        ys.push(y);
      };
      const line = TEST_LINE;
      const g = {
        fillRect: (x: number, y: number, w: number, h: number) => {
          point(x, y);
          point(x + w, y + h);
        },
        moveTo: (x: number, y: number) => {
          point(x - line / 2, y - line / 2);
          point(x + line / 2, y + line / 2);
        },
        beginPath() {},
        closePath() {},
        fill() {},
        stroke() {},
      } as unknown as CanvasRenderingContext2D;
      (g as unknown as { lineTo: (x: number, y: number) => void }).lineTo = (g as unknown as { moveTo: (x: number, y: number) => void }).moveTo;
      drawCap(g, { ...TEST_TOKENS, 'outline-width': line }, cap.x, cap.y, cap.w, cap.h, facing);
      expect(Math.min(...xs)).toBeCloseTo(cap.x, 1);
      expect(Math.max(...xs)).toBeCloseTo(cap.x + cap.w, 1);
      expect(Math.min(...ys)).toBeCloseTo(cap.y, 1);
      expect(Math.max(...ys)).toBeCloseTo(cap.y + cap.h, 1);
    }
    // A body 1 px clear of a cap's top is safe; 1 px into it is hit.
    const cap = world.state.platforms.find((p) => p.tag?.startsWith('cap'))!;
    const hits = (gap: number): boolean => {
      const w = createWorld(parseLevel(DRIFT_DECK.small, makeTileset(ARENA_TILES)), { seed: 1, tuning: WORLD_TUNING });
      const c = w.state.platforms.find((p) => p.id === cap.id)!;
      const body = addBody(w, { id: 'me', x: c.x + c.w / 2, y: c.y - BODY / 2 - gap, w: BODY, h: BODY });
      body.pinned = true;
      return stepWorld(w, 1).some((e) => e.type === 'hazard');
    };
    expect(hits(1)).toBe(false);
    expect(hits(-1)).toBe(true);
  });
});
