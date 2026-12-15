// Block Builders: the rules on their own (landings, hands, votes, ranking), then
// the whole game on the platform with fake phones: what the phones get, a full
// game at 2 and 12 players played by scripted bots, a checkpoint and resume,
// kicks and dropped phones.

import { afterEach, describe, expect, it } from 'vitest';
import { AVATAR_MIN_PX, AVATAR_SCALE, BODY_SIZE, PLAY_AREA, createCamera, getBody, playArea, teleport } from '../../client/src/games/_platform-kit/index.ts';
import type { Rect } from '../../client/src/sdk/helpers.ts';
import { BADGE_PX, chipHeight, layoutLabels } from '../../client/src/games/block-builders/art.ts';
import { KINDS, landing } from '../../client/src/games/block-builders/blocks.ts';
import type { KindId } from '../../client/src/games/block-builders/blocks.ts';
import { dealHands, heirOf, receive, votesNeeded } from '../../client/src/games/block-builders/crew.ts';
import type { Hand } from '../../client/src/games/block-builders/crew.ts';
import { createCopy, member, sleep, standingInDoor, startTry, stepCopy, wake } from '../../client/src/games/block-builders/copy.ts';
import type { CopyEvent } from '../../client/src/games/block-builders/copy.ts';
import game, { BUBBLE_R, CLOCK_SAVE_MS, GAME_MS, crewViews } from '../../client/src/games/block-builders/host.ts';
import type { Saved } from '../../client/src/games/block-builders/host.ts';
import { LEVELS, floodSeconds } from '../../client/src/games/block-builders/levels.ts';
import { RESET_HOLD_MS } from '../../client/src/games/block-builders/phone.ts';
import { awardsOf, placementsOf } from '../../client/src/games/block-builders/score.ts';
import { STEP_MS, worldToStage } from '../../client/src/sdk/helpers.ts';
import type { ButtonPart, GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

const T = 64;

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

describe('where a block lands', () => {
  // A floor at row 5; columns 3 and 4 open down to row 8.
  const free = (col: number, row: number): boolean => row >= 0 && row < 9 && col >= 0 && col < 10 && (row < 5 || ((col === 3 || col === 4) && row < 8));

  it('a brick drops into the column in front, onto whatever is below', () => {
    expect(landing('brick', 1, 1, 4, free)?.cells).toEqual([{ col: 2, row: 4 }]);
    expect(landing('brick', 1, 2, 4, free)).toEqual({ cells: [{ col: 3, row: 7 }], fell: 3 });
    expect(landing('brick', -1, 5, 4, free)?.cells).toEqual([{ col: 4, row: 7 }]);
  });

  it('a plank rests on the highest of its three columns, and turns with its placer', () => {
    expect(landing('plank', 1, 2, 4, free)?.cells).toEqual([
      { col: 3, row: 4 },
      { col: 4, row: 4 },
      { col: 5, row: 4 },
    ]);
    expect(landing('plank', -1, 6, 4, free)?.cells.map((c) => c.col)).toEqual([5, 4, 3]);
  });

  it('a post stands three high; steps rise away from their placer', () => {
    expect(landing('post', 1, 2, 4, free)?.cells).toEqual([
      { col: 3, row: 7 },
      { col: 3, row: 6 },
      { col: 3, row: 5 },
    ]);
    expect(landing('steps', 1, 0, 4, free)?.cells).toEqual([
      { col: 1, row: 4 },
      { col: 2, row: 4 },
      { col: 2, row: 3 },
    ]);
  });

  it('lifts up to two rows to get past a wall in front, and gives up above that', () => {
    const wall = (col: number, row: number): boolean => free(col, row) && !(col === 2 && row >= 3);
    expect(landing('brick', 1, 1, 4, wall)?.cells).toEqual([{ col: 2, row: 2 }]);
    const high = (col: number, row: number): boolean => free(col, row) && !(col === 2 && row >= 2);
    expect(landing('brick', 1, 1, 4, high)).toBeNull();
  });

  it('every kind is one to three cells, labelled in a word', () => {
    for (const k of Object.values(KINDS)) {
      expect(k.cells.length).toBeGreaterThanOrEqual(1);
      expect(k.cells.length).toBeLessThanOrEqual(3);
      expect(k.label.split(' ')).toHaveLength(1);
    }
  });
});

describe('who carries what', () => {
  const kinds: [KindId, KindId] = ['plank', 'brick'];
  const stock = { plank: 3, brick: 4 };
  const summary = (hands: Map<string, Hand[]>): string[] => [...hands].map(([id, h]) => `${id}:${h.map((x) => `${x.kind}${x.left}`).join('+')}`);

  it('a crew of 2: one kind each, the whole stock of it', () => {
    expect(summary(dealHands(['a', 'b'], kinds, stock, 0))).toEqual(['a:plank3', 'b:brick4']);
  });

  it('a crew of 3: A, B, A, the first kind split between two', () => {
    expect(summary(dealHands(['a', 'b', 'c'], kinds, stock, 0))).toEqual(['a:plank2', 'c:plank1', 'b:brick4']);
  });

  it('a crew of 4: A, B, A, B, each kind split', () => {
    expect(summary(dealHands(['a', 'b', 'c', 'd'], kinds, stock, 0))).toEqual(['a:plank2', 'c:plank1', 'b:brick2', 'd:brick2']);
  });

  it('the kinds swap round each level', () => {
    expect(summary(dealHands(['a', 'b'], kinds, stock, 1))).toEqual(['b:plank3', 'a:brick4']);
  });

  it('one awake member carries both kinds', () => {
    expect(summary(dealHands(['a'], kinds, stock, 0))).toEqual(['a:plank3+brick4']);
  });

  it('blocks pass to the crewmate holding the fewest, onto their own kind or as a second', () => {
    const hands = new Map<string, Hand[]>([
      ['a', [{ kind: 'plank', left: 2, total: 2 }]],
      ['b', [{ kind: 'brick', left: 1, total: 2 }]],
    ]);
    expect(heirOf(['a', 'b'], hands)).toBe('b');
    const got = receive(hands.get('b')!, [{ kind: 'plank', left: 2, total: 2 }]);
    expect(got).toEqual([
      { kind: 'brick', left: 1, total: 2 },
      { kind: 'plank', left: 2, total: 2 },
    ]);
    expect(receive(got, [{ kind: 'brick', left: 3, total: 3 }])[0]).toEqual({ kind: 'brick', left: 4, total: 5 });
    expect(heirOf([], hands)).toBeNull();
  });

  it('a reset needs more than half the awake crew', () => {
    expect([1, 2, 3, 4].map(votesNeeded)).toEqual([1, 2, 2, 3]);
  });
});

describe('ranking', () => {
  it('more levels first, then the earlier last clear; equal crews share', () => {
    const placements = placementsOf([
      { members: ['a', 'b'], cleared: [10, 20] },
      { members: ['c', 'd'], cleared: [5, 15, 30] },
      { members: ['e'], cleared: [12, 20] },
      { members: ['f'], cleared: [] },
    ]);
    expect(placements).toEqual([['c', 'd'], ['a', 'b', 'e'], ['f']]);
  });

  it('one crew shares first; awards only when earned, shared on a tie', () => {
    expect(placementsOf([{ members: ['a', 'b'], cleared: [] }])).toEqual([['a', 'b']]);
    expect(
      awardsOf([
        { id: 'a', placed: 4, lifts: 0 },
        { id: 'b', placed: 4, lifts: 2 },
      ]),
    ).toEqual([
      { playerId: 'a', title: 'Most blocks', value: '4' },
      { playerId: 'b', title: 'Most blocks', value: '4' },
      { playerId: 'b', title: 'Most lifts', value: '2' },
    ]);
  });

  it('the water takes longer on each retry, up to three', () => {
    const l = LEVELS[0]!;
    expect([0, 1, 2, 3, 4].map((n) => floodSeconds(l, n) / l.floodSec)).toEqual([1, 1.15, 1.3, 1.45, 1.45].map((x) => expect.closeTo(x, 6)));
  });
});

describe('the door and the water', () => {
  it('the door counts a crewmate standing in it, not one passing through the air', () => {
    const copy = createCopy(0, ['p1'], () => true, 0, 0);
    const e = copy.exit;
    const b = getBody(copy.world, 'p1')!;
    teleport(b, e.x + e.w / 2, e.y + e.h - b.h / 2);
    b.ground = true;
    expect(standingInDoor(copy, b)).toBe(true);
    b.ground = false;
    expect(standingInDoor(copy, b)).toBe(false);
    // Overlapping the door by a few units from the side, on the ground beside it: not in.
    teleport(b, e.x - b.w / 2 + 6, e.y + e.h - b.h / 2);
    b.ground = true;
    expect(standingInDoor(copy, b)).toBe(false);
  });

  it('a sleeper the water reaches floats in a bubble, not a flood; woken, they go to the crewmate nearest the door', () => {
    // The Cave: the two awake stand in the tunnel; the sleeper is down in its hole.
    const copy = createCopy(0, ['p1', 'p2', 'p3'], () => true, 2, 0);
    startTry(copy, 0);
    const world = copy.world;
    const body = (id: string) => getBody(world, id)!;
    teleport(body('p1'), 3.5 * T, 4 * T - body('p1').h / 2 - 0.5);
    teleport(body('p2'), 0.5 * T, 4 * T - body('p2').h / 2 - 0.5);
    teleport(body('p3'), 5.5 * T, 6 * T - body('p3').h / 2 - 0.5);
    expect(sleep(copy, 'p3')).not.toBeNull();
    const events: CopyEvent[] = [];
    let now = 0;
    while (!member(copy, 'p3')!.bubble && copy.phase === 'play' && now < 120_000) {
      now += STEP_MS;
      events.push(...stepCopy(copy, () => 0, STEP_MS, now));
    }
    expect(copy.phase).toBe('play');
    expect(events.map((e) => e.type)).toEqual(['bubble']);
    expect(member(copy, 'p3')!.bubble).toBe(true);
    // Floating: the water carries them up, and the try goes on.
    for (let i = 0; i < 60; i += 1) stepCopy(copy, () => 0, STEP_MS, (now += STEP_MS));
    expect(copy.phase).toBe('play');
    wake(copy, 'p3');
    expect(member(copy, 'p3')!.bubble).toBe(false);
    expect(body('p3').x).toBe(body('p1').x);
    expect(body('p3').y).toBe(body('p1').y);
    expect(body('p3').active).toBe(true);
  });
});

describe('the TV', () => {
  const clear = (players: number) => {
    const strip = playArea({ players }).y;
    const under = playArea({ players, clock: true }).y;
    const beside = playArea({ players, clock: true, aspect: 0.01 });
    return { strip, under, clockLeft: beside.x + beside.w };
  };
  const overlap = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  it('each crew\'s view, and the race board, stays clear of the score strip and the clock at every size', () => {
    for (let players = 2; players <= 12; players += 1) {
      const copies = Math.ceil(players / 4);
      const { views, board } = crewViews(players, copies);
      expect(views).toHaveLength(copies);
      const all = board ? [...views, board] : views;
      const c = clear(players);
      for (const v of all) {
        expect(v.y).toBeGreaterThanOrEqual(c.strip - 0.5);
        expect(v.x).toBeGreaterThanOrEqual(PLAY_AREA.x - 0.5);
        expect(v.x + v.w).toBeLessThanOrEqual(PLAY_AREA.x + PLAY_AREA.w + 0.5);
        expect(v.y + v.h).toBeLessThanOrEqual(PLAY_AREA.y + PLAY_AREA.h + 0.5);
        expect(v.x + v.w <= c.clockLeft + 0.5 || v.y >= c.under - 0.5).toBe(true);
      }
      for (let a = 0; a < all.length; a += 1) for (let b = a + 1; b < all.length; b += 1) expect(overlap(all[a]!, all[b]!)).toBe(false);
    }
  });

  it('each view shows its whole level, with an avatar or a bubble against either side wall whole inside it', () => {
    for (let players = 2; players <= 12; players += 1) {
      const copies = Math.ceil(players / 4);
      const { views } = crewViews(players, copies);
      for (const v of views) {
        for (let level = 0; level < LEVELS.length; level += 1) {
          const copy = createCopy(0, ['p1'], () => true, level, 0);
          const { width, height } = copy.world.level;
          const cam = createCamera(copy.world, { mode: 'fit', viewport: v });
          const at = (x: number, y: number) => worldToStage(cam, v, { x, y });
          // The whole level, top to bottom.
          expect(at(0, 0).y).toBeGreaterThanOrEqual(v.y - 0.5);
          expect(at(width, height).y).toBeLessThanOrEqual(v.y + v.h + 0.5);
          // A body against each wall: its avatar (never under the kit's floor) and its bubble.
          const avatar = Math.max(BODY_SIZE * AVATAR_SCALE * cam.zoom, AVATAR_MIN_PX) / 2;
          const bubble = BODY_SIZE * BUBBLE_R * 1.04 * cam.zoom;
          const half = Math.max(avatar, bubble);
          expect(at(BODY_SIZE / 2, 0).x - half).toBeGreaterThanOrEqual(v.x);
          expect(at(width - BODY_SIZE / 2, 0).x + half).toBeLessThanOrEqual(v.x + v.w);
        }
      }
    }
  });

  it('name tags and held counts stay whole inside a view, and crewmates together stack instead of hiding each other', () => {
    const view = { x: 100, y: 200, w: 800, h: 450 };
    const box = (x: number, head: number) => ({ x, head, w: 180, h: 44 });
    const rect = (at: { x: number; y: number }) => ({ x: at.x - 90, y: at.y, w: 180, h: 44 });
    // Three standing together in the middle: stacked, no two overlapping.
    const together = layoutLabels([box(500, 500), box(502, 500), box(498, 500)], view, 60).map(rect);
    for (let a = 0; a < 3; a += 1) for (let b = a + 1; b < 3; b += 1) expect(overlap(together[a]!, together[b]!)).toBe(false);
    // At the left edge, and with no room above the heads: still whole and inside.
    for (const at of layoutLabels([box(view.x + 4, 400), box(700, view.y + 10)], view, 60).map(rect)) {
      expect(at.x).toBeGreaterThanOrEqual(view.x);
      expect(at.x + at.w).toBeLessThanOrEqual(view.x + view.w);
      expect(at.y).toBeGreaterThanOrEqual(view.y);
      expect(at.y + at.h).toBeLessThanOrEqual(view.y + view.h);
    }
  });

  it('text on the TV is 28 px or more: the corner badge, and held counts at any zoom', () => {
    expect(BADGE_PX).toBeGreaterThanOrEqual(28);
    for (const zoom of [0.3, 0.5, 0.74, 1, 1.5]) expect(chipHeight(zoom) * 0.7).toBeGreaterThanOrEqual(28);
  });
});

// ---------------------------------------------------------------------------
// The game, on the platform
// ---------------------------------------------------------------------------

type Play = ReturnType<typeof playGame<Saved>>;
const running: Play[] = [];

function start(o: Parameters<typeof playGame<Saved>>[1] = {}): Play {
  const t = playGame(game, o);
  running.push(t);
  t.go();
  t.run(STEP_MS * 2);
  return t;
}

afterEach(() => {
  for (const t of running.splice(0)) t.session.destroy();
});

const pad = (t: Play, id: string): GamepadScreen => t.screen(id) as GamepadScreen;
const status = (t: Play, id: string): StatusPanelPart => {
  const s = t.screen(id)!;
  return s.template === 'gamepad' ? s.status! : (s as MessageScreen).status;
};
const buttons = (t: Play, id: string): ButtonPart[] => (pad(t, id).right ?? []) as ButtonPart[];
const kindButtons = (t: Play, id: string): ButtonPart[] => buttons(t, id).filter((b) => b.id !== 'reset');
const crewsOf = (t: Play): string[][] => t.saved()!.crews.map((c) => c.ids);

/** Where a player's avatar stands, from the last frame: world x, the row of its feet, and the way it faces. */
function look(t: Play, id: string): { x: number; row: number; facing: 1 | -1 } {
  const d = t.avatarOf(id)!;
  const feet = d.y + (d.size * (d.options.scaleY ?? 1)) / 2;
  return { x: d.x, row: Math.floor((feet - 1) / T), facing: d.options.flip ? -1 : 1 };
}

/** Walks these players to the middle of `col`, steering by stick each frame. */
function walkTo(t: Play, ids: readonly string[], col: number, limitMs = 15_000): void {
  const tx = (col + 0.5) * T;
  let still = 0;
  for (let ms = 0; ms < limitMs; ms += STEP_MS) {
    let there = true;
    for (const id of ids) {
      const dx = tx - look(t, id).x;
      if (Math.abs(dx) < 5) t.link.axis(id, 'move', 0, 0);
      else {
        there = false;
        t.link.axis(id, 'move', Math.sign(dx) * Math.min(1, Math.max(0.35, Math.abs(dx) / 40)), 0);
      }
    }
    still = there ? still + 1 : 0;
    if (still >= 6) return;
    t.run(STEP_MS);
  }
  throw new Error(`could not walk ${ids.join(',')} to column ${col}`);
}

/** Has `id` place a block of `kind`, from the button that holds it. */
function placeKind(t: Play, id: string, kind: KindId, facing: 1 | -1): void {
  if (look(t, id).facing !== facing) {
    t.link.axis(id, 'move', facing * 0.3, 0);
    t.run(STEP_MS);
    t.link.axis(id, 'move', 0, 0);
    t.run(STEP_MS * 4);
  }
  const b = kindButtons(t, id).find((x) => x.label === KINDS[kind].label && (x.pips?.filled ?? 0) > 0)!;
  t.link.event(id, b.id, { n: 'down' });
  t.link.event(id, b.id, { n: 'up', ms: 80 });
}

/** The crewmate whose phone shows the most blocks of `kind`. */
function holderOf(t: Play, crew: readonly string[], kind: KindId): string {
  let best = '';
  let most = 0;
  for (const id of crew) {
    for (const b of kindButtons(t, id)) {
      if (b.label === KINDS[kind].label && (b.pips?.filled ?? 0) > most) {
        most = b.pips!.filled;
        best = id;
      }
    }
  }
  if (!best) throw new Error(`nobody in ${crew.join(',')} holds a ${kind}`);
  return best;
}

/** Plays a level's scripted build with every crew in `crews` at once, then walks them through the door. */
async function playLevel(t: Play, crews: readonly string[][], level: number): Promise<void> {
  for (const s of LEVELS[level]!.plan) {
    walkTo(t, crews.flat(), s.col);
    for (const crew of crews) placeKind(t, holderOf(t, crew, s.kind), s.kind, s.facing);
    t.run(450);
  }
  await throughDoor(t, crews, level);
}

/** Walks every crew right until each has left level `level` (they stop once all are inside the door). */
async function throughDoor(t: Play, crews: readonly string[][], level: number): Promise<void> {
  const inLevel = (crew: readonly string[]): boolean => status(t, crew[0]!).title === `Level ${level + 1}`;
  for (let ms = 0; ms < 15_000 && crews.some(inLevel); ms += STEP_MS) {
    for (const crew of crews) for (const id of crew) t.link.axis(id, 'move', inLevel(crew) ? 1 : 0, 0);
    t.run(STEP_MS);
  }
  for (const id of crews.flat()) t.link.axis(id, 'move', 0, 0);
  await settle();
  if (crews.some(inLevel)) throw new Error(`level ${level + 1} not cleared`);
}

describe('Block Builders', () => {
  it('gives every phone a stick, its kind of block with pips, a held Reset, and the level', () => {
    const t = start({ players: 2 });
    for (const id of ['p1', 'p2']) {
      const screen = pad(t, id);
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move', mode: 'horizontal' });
      const [kind, reset] = buttons(t, id);
      expect(reset).toMatchObject({ id: 'reset', label: 'Reset', icon: 'undo', variant: 'secondary', chargeMs: RESET_HOLD_MS });
      expect(kind).toMatchObject({ id: 'place', disabled: false });
      expect(status(t, id)).toMatchObject({ title: 'Level 1' });
    }
    // Level 1 is planks and bricks: one each, the whole stock of their kind.
    const labels = ['p1', 'p2'].map((id) => kindButtons(t, id)[0]!);
    expect(labels.map((b) => b.label).sort()).toEqual(['Brick', 'Plank']);
    expect(labels.find((b) => b.label === 'Plank')!.pips).toEqual({ filled: 2, total: 2 });
    expect(labels.find((b) => b.label === 'Brick')!.pips).toEqual({ filled: 2, total: 2 });
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: GAME_MS });
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 0 },
      { playerId: 'p2', value: 0 },
    ]);
  });

  // The platform keeps presses before GO on the phone (it reacts, the game does not).
  it('before GO the phones show the real controls, live to try; a press places nothing', () => {
    const t = playGame(game, { players: 2 });
    running.push(t);
    for (const id of ['p1', 'p2']) expect(kindButtons(t, id)[0]!.disabled).toBe(false);
    const b = kindButtons(t, 'p1')[0]!;
    t.link.event('p1', b.id, { n: 'down' });
    t.link.event('p1', b.id, { n: 'up', ms: 80 });
    expect(t.sfx).not.toContain('bounce');
    expect(kindButtons(t, 'p1')[0]!.pips).toEqual(b.pips);
  });

  it('saves the clock every few seconds, so a host refresh loses at most that much', () => {
    const t = start({ players: 2 });
    t.run(10_000);
    const saved = t.saved()!;
    expect(saved.elapsed).toBeGreaterThan(10_000 - CLOCK_SAVE_MS - 100);
    t.session.destroy();
    const back = start({ players: 2, resume: saved });
    const timer = back.hud.timers.at(-1)!;
    expect(timer.endsAt! - back.ctx.time.now()).toBeCloseTo(GAME_MS - saved.elapsed, -2);
  });

  it('splits 12 players into three crews of four, each showing its crew number', () => {
    const t = start({ players: 12 });
    const crews = crewsOf(t);
    expect(crews.map((c) => c.length)).toEqual([4, 4, 4]);
    crews.forEach((crew, i) => {
      for (const id of crew) expect(status(t, id)).toMatchObject({ title: 'Level 1', text: `Crew ${i + 1}` });
      // A, B, A, B: two of each kind, each kind's stock split.
      const kinds = crew.map((id) => kindButtons(t, id)[0]!);
      expect(kinds.filter((b) => b.label === 'Plank').map((b) => b.pips!.filled)).toEqual([1, 1]);
      expect(kinds.filter((b) => b.label === 'Brick').map((b) => b.pips!.filled)).toEqual([1, 1]);
    });
  });

  it('places a block where the ghost shows: one pip fewer, a sound, and solid to walk on', () => {
    const t = start({ players: 2 });
    const planker = holderOf(t, ['p1', 'p2'], 'plank');
    walkTo(t, ['p1', 'p2'], 3);
    placeKind(t, planker, 'plank', 1);
    t.run(200);
    expect(kindButtons(t, planker)[0]!.pips).toEqual({ filled: 1, total: 2 });
    expect(t.sfx).toContain('bounce');
    // It rests on the bank beyond, so it bridges the puddle a step up: walk up onto it.
    walkTo(t, ['p1', 'p2'], 5);
    expect(look(t, 'p1').row).toBe(3);
  });

  it('a press with no room does nothing but say so', () => {
    const t = start({ players: 2 });
    const bricker = holderOf(t, ['p1', 'p2'], 'brick');
    walkTo(t, [bricker], 0);
    // Facing left at the level's edge: no column in front.
    placeKind(t, bricker, 'brick', -1);
    t.run(400);
    expect(kindButtons(t, bricker)[0]!.pips!.filled).toBe(2);
    expect(t.sfx).toContain('error');
  });

  it('plays a whole game at 2: six levels cleared, both share first, with awards', async () => {
    const t = start({ players: 2 });
    for (let level = 0; level < LEVELS.length; level++) {
      expect(status(t, 'p1')).toMatchObject({ title: `Level ${level + 1}` });
      await playLevel(t, [['p1', 'p2']], level);
      await t.runUntil(() => status(t, 'p1').title !== `Level ${level + 1}`, 5000);
      if (level < LEVELS.length - 1) {
        expect(status(t, 'p1').title).toBe('Cleared');
        await t.runUntil(() => status(t, 'p1').title === `Level ${level + 2}`, 4000);
      }
    }
    await t.runUntil(() => t.session.state === 'ended', 5000);
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements.map((g) => [...g].sort())).toEqual([['p1', 'p2']]);
    expect(outcome.result.awards?.map((a) => a.title)).toContain('Most blocks');
    expect(t.sfx).toContain('win');
    expect(t.hud.scores.at(-1)?.every((s) => s.value === 6)).toBe(true);
  }, 120_000);

  it('plays a whole game at 12: the first crew through all six wins, the rest by levels cleared', async () => {
    const t = start({ players: 12 });
    const crews = crewsOf(t);
    // Crews 1 and 2 build together; crew 2 dawdles before the last door; crew 3 never moves.
    for (let level = 0; level < LEVELS.length; level++) {
      const last = level === LEVELS.length - 1;
      const playing = last ? [crews[0]!] : [crews[0]!, crews[1]!];
      await playLevel(t, playing, level);
      if (last) break;
      await t.runUntil(() => status(t, crews[1]![0]!).title === `Level ${level + 2}` && status(t, crews[0]![0]!).title === `Level ${level + 2}`, 8000);
    }
    await t.runUntil(() => t.session.state === 'ended', 5000);
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    const sorted = (ids: readonly string[]) => [...ids].sort();
    expect(outcome.result.placements.map(sorted)).toEqual(crews.map(sorted));
    // The phones say where each crew came.
    expect(status(t, crews[0]![0]!)).toMatchObject({ place: 1, title: '6 levels' });
    expect(status(t, crews[1]![0]!)).toMatchObject({ place: 2, title: '5 levels' });
    expect(status(t, crews[2]![0]!)).toMatchObject({ place: 3, title: '0 levels' });
  }, 180_000);

  it('saves each clear, and a host refresh resumes on the next level with the clear kept', async () => {
    const t = start({ players: 3 });
    await playLevel(t, [['p1', 'p2', 'p3']], 0);
    await t.runUntil(() => status(t, 'p1').title === 'Cleared', 3000);
    const saved = t.saved()!;
    expect(saved.crews).toHaveLength(1);
    expect([...saved.crews[0]!.ids].sort()).toEqual(['p1', 'p2', 'p3']);
    expect(saved.crews[0]).toMatchObject({ level: 1, cleared: [expect.any(Number)], tries: 0 });
    // Level 1's build is six blocks.
    expect(Object.values(saved.stats).reduce((n, s) => n + s.placed, 0)).toBe(LEVELS[0]!.plan.length);
    t.session.destroy();

    const back = start({ players: 3, resume: saved });
    expect(status(back, 'p1')).toMatchObject({ title: 'Level 2' });
    expect(back.hud.scores.at(-1)?.map((s) => s.value)).toEqual([1, 1, 1]);
    // Level 2's kinds, freshly dealt; the kinds rotate, so this time bricks are the doubled kind.
    const labels = ['p1', 'p2', 'p3'].map((id) => kindButtons(back, id)[0]!.label);
    expect(labels.sort()).toEqual(['Brick', 'Brick', 'Post']);
    // And the clock carries on: the timer ends where it would have.
    const timer = back.hud.timers.at(-1)!;
    expect(timer.endsAt).toBeLessThan(GAME_MS);
  }, 60_000);

  it('a kicked player is gone at once: their blocks pass on, and they are not ranked', async () => {
    const t = start({ players: 3 });
    const crew = crewsOf(t)[0]!;
    // Level 1 with three: two plank holders (one each) and one brick holder (two).
    const brick = holderOf(t, crew, 'brick');
    const plankers = crew.filter((id) => id !== brick);
    const leaving = plankers[0]!;
    t.link.remove(leaving);
    t.run(100);
    // The one holding fewest gets them: the other plank holder (1 plank) over the brick holder (2).
    const heir = plankers[1]!;
    expect(kindButtons(t, heir)).toHaveLength(1);
    expect(kindButtons(t, heir)[0]).toMatchObject({ label: 'Plank', pips: { filled: 2, total: 2 } });
    // The two left can still clear the level.
    await playLevel(t, [[brick, heir]], 0);
    await t.runUntil(() => status(t, heir).title !== 'Level 1', 5000);
    expect(status(t, heir).title).toBe('Cleared');
    expect(t.saved()!.crews[0]!.ids).not.toContain(leaving);
  }, 60_000);

  it('a dropped phone sleeps: drawn asleep, blocks passed on, not needed at the door, and back next try', async () => {
    const t = start({ players: 3 });
    const crew = crewsOf(t)[0]!;
    const brick = holderOf(t, crew, 'brick');
    const sleeper = crew.find((id) => id !== brick)!;
    const others = crew.filter((id) => id !== sleeper);
    t.link.disconnect(sleeper);
    t.run(100);
    expect(t.avatarOf(sleeper)?.options.expression).toBe('asleep');
    // Their planks went to whoever held fewest of the two still here.
    const plankTotal = others.flatMap((id) => kindButtons(t, id)).filter((b) => b.label === 'Plank').reduce((n, b) => n + (b.pips?.filled ?? 0), 0);
    expect(plankTotal).toBe(2);
    // Sticks from a sleeping phone do nothing.
    const before = look(t, sleeper).x;
    t.link.axis(sleeper, 'move', 1, 0);
    t.run(500);
    expect(look(t, sleeper).x).toBe(before);
    // The other two clear it; the sleeper is not needed at the door.
    await playLevel(t, [others], 0);
    await t.runUntil(() => status(t, others[0]!).title !== 'Level 1', 5000);
    expect(status(t, others[0]!).title).toBe('Cleared');
    // Back: on the next level they are dealt in again.
    t.link.reconnect(sleeper);
    await t.runUntil(() => status(t, sleeper).title === 'Level 2', 5000);
    expect(kindButtons(t, sleeper)[0]!.pips!.filled).toBeGreaterThan(0);
  }, 60_000);

  it('the water floods a try that takes too long; the next try runs slower', async () => {
    const t = start({ players: 2 });
    // Standing still at the start, the water reaches them before the sill.
    const first = await t.runUntil(() => status(t, 'p1').title === 'Flooded', LEVELS[0]!.floodSec * 1000);
    expect(t.sfx).toContain('fall');
    // Saved at once: a refresh during the pause keeps this try's count.
    expect(t.saved()!.crews[0]!.tries).toBe(1);
    // Everyone's buttons are off until the next try.
    expect(kindButtons(t, 'p1')[0]!.disabled).toBe(true);
    await t.runUntil(() => status(t, 'p1').title === 'Level 1', 4000);
    expect(kindButtons(t, 'p1')[0]!.disabled).toBe(false);
    // The second try outlasts the first by the retry slowdown.
    const second = await t.runUntil(() => status(t, 'p1').title === 'Flooded', first * 1.3);
    expect(second / first).toBeCloseTo(1.15, 1);
    // A refresh keeps the retries: the third try's water is slower still.
    await t.runUntil(() => status(t, 'p1').title === 'Level 1', 4000);
    const saved = t.saved()!;
    expect(saved.crews[0]!.tries).toBe(2);
    t.session.destroy();
    const back = start({ players: 2, resume: saved });
    const third = await back.runUntil(() => status(back, 'p1').title === 'Flooded', first * 1.5);
    expect(third / first).toBeCloseTo(1.3, 1);
  }, 120_000);

  it('a held Reset is a vote; more than half the crew resets the try with fresh blocks', () => {
    const t = start({ players: 3 });
    const crew = crewsOf(t)[0]!;
    const brick = holderOf(t, crew, 'brick');
    walkTo(t, [brick], 2);
    placeKind(t, brick, 'brick', 1);
    t.run(300);
    expect(kindButtons(t, brick)[0]!.pips!.filled).toBe(1);
    // A short press is not a vote.
    t.link.event(crew[0]!, 'reset', { n: 'down' });
    t.link.event(crew[0]!, 'reset', { n: 'up', ms: 300 });
    t.run(100);
    expect(t.sfx).not.toContain('select');
    t.link.event(crew[0]!, 'reset', { n: 'down' });
    t.link.event(crew[0]!, 'reset', { n: 'up', ms: RESET_HOLD_MS });
    t.run(100);
    expect(t.sfx).toContain('select');
    expect(status(t, crew[0]!).title).toBe('Level 1');
    t.link.event(crew[1]!, 'reset', { n: 'down' });
    t.link.event(crew[1]!, 'reset', { n: 'up', ms: RESET_HOLD_MS + 50 });
    t.run(100);
    expect(status(t, crew[0]!)).toMatchObject({ title: 'Reset', tone: 'warn' });
    expect(t.sfx).toContain('crumble');
    t.run(2500);
    expect(status(t, crew[0]!).title).toBe('Level 1');
    expect(kindButtons(t, brick)[0]!.pips!.filled).toBe(2);
  });

  it('a crew whose members all leave drops out of the race; the rest play on', async () => {
    const t = start({ players: 6 });
    const [one, two] = crewsOf(t) as [string[], string[]];
    expect([one.length, two.length]).toEqual([3, 3]);
    for (const id of two) t.link.remove(id);
    t.run(200);
    expect(t.session.state).not.toBe('ended');
    await playLevel(t, [one], 0);
    await t.runUntil(() => status(t, one[0]!).title === 'Cleared', 3000);
    expect(t.saved()!.crews.map((c) => c.ids.length)).toEqual([3, 0]);
    await t.runUntil(() => t.session.state === 'ended', GAME_MS);
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error(outcome.type);
    expect(outcome.result.placements.map((g) => [...g].sort())).toEqual([[...one].sort()]);
  }, 120_000);

  it('ends after eight minutes, ranking by levels cleared', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => t.session.state === 'ended', GAME_MS + 5000);
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements.map((g) => [...g].sort())).toEqual([['p1', 'p2']]);
    expect(outcome.result.awards ?? []).toEqual([]);
    expect(t.sfx.filter((s) => s === 'tick').length).toBe(10);
  }, 120_000);
});
