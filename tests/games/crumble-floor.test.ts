// Crumble Floor on the platform: phones, rounds, scoring, checkpoints, players
// coming and going. The rules on their own are in crumble-floor-rules.test.ts.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { makeFloor } from '../../client/src/games/crumble-floor/floors.ts';
import type { FloorKind } from '../../client/src/games/crumble-floor/floors.ts';
import game, { FIRST_RING_S, LIFT, RING_EVERY_S, TAG_MIN, boardArea, tagScale, viewFor } from '../../client/src/games/crumble-floor/host.ts';
import { HOLE_CONTRAST, PIT_PAD, contrast, rimInk } from '../../client/src/games/crumble-floor/art.ts';
import { playArea } from '../../client/src/games/_platform-kit/camera.ts';
import type { Saved } from '../../client/src/games/crumble-floor/host.ts';
import { SHOVE_COOLDOWN_MS } from '../../client/src/games/crumble-floor/world.ts';
import { safeArea } from '../../client/src/sdk/helpers.ts';
import type { GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { THEME_IDS, readThemeTokens } from '../../shared/theme.ts';
import type { ThemeId, ThemeTokens } from '../../shared/theme.ts';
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

/** A game whose first floor is `kind`, found by trying seeds. */
function startOn(kind: FloorKind, o: Parameters<typeof playGame<Saved>>[1] = {}): Play {
  for (let seed = 1; seed < 60; seed++) {
    const t = start({ ...o, seed });
    if (t.saved()!.order[0] === kind) return t;
    t.session.destroy();
  }
  throw new Error(`no seed starts on ${kind}`);
}

/** The token values in a theme's own block, as the browser would read them. */
function tokensOf(id: ThemeId): ThemeTokens {
  const file = id === 'cute' ? 'tokens.css' : `themes/${id}.css`;
  const css = readFileSync(resolve(import.meta.dirname, `../../client/src/design/${file}`), 'utf8');
  const start = css.indexOf(id === 'cute' ? ":root,\n[data-theme='cute'] {" : `[data-theme='${id}'] {`);
  const block = css.slice(start, css.indexOf('\n}', start));
  const values = new Map([...block.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
  return readThemeTokens((cssVar) => values.get(cssVar) ?? '');
}

/** Arcade's world colours on its own branch (here it is still a copy of Cute's): a dark floor over a black void. */
const ARCADE_WORLD = {
  'world-ground': '#1b1840',
  'world-ground-2': '#252152',
  'world-wall': '#2a3488',
  'world-wall-edge': '#8f9bff',
  'world-void': '#000000',
  'world-line': '#6b4cc4',
  'world-item': '#f4f1ff',
} as const;

const FRAME = 1000 / 60;
const status = (t: Play, id: string): StatusPanelPart => {
  const screen = t.screen(id)!;
  return screen.template === 'gamepad' ? screen.status! : (screen as MessageScreen).status;
};

/** Where a player stands, in tiles, read back from where their avatar was drawn. */
function where(t: Play, id: string): { x: number; y: number } | null {
  const a = t.avatarOf(id);
  if (!a || a.options.expression === 'hit' && a.options.rotation !== undefined) return null;
  const v = viewFor(boardArea(t.ctx.players.length, Number(t.ctx.options.rounds), safeArea()), t.saved()!.size);
  return { x: (a.x - v.x) / v.px, y: (a.y - v.y) / v.px + LIFT };
}

/** Pushes a player's stick towards a point, easing off near it. Returns the distance left. */
function steer(t: Play, id: string, x: number, y: number): number {
  const at = where(t, id);
  if (!at) return 0;
  const dx = x - at.x;
  const dy = y - at.y;
  const d = Math.hypot(dx, dy);
  const k = d < 0.02 ? 0 : Math.min(1, d * 3) / d;
  t.link.axis(id, 'move', dx * k, dy * k);
  return d;
}

/** Walks a player to a point, frame by frame. */
function walkTo(t: Play, id: string, x: number, y: number, limitMs = 6000): void {
  for (let ms = 0; ms < limitMs; ms += FRAME) {
    if (steer(t, id, x, y) < 0.04) break;
    t.run(FRAME);
  }
  t.link.axis(id, 'move', 0, 0);
  t.run(FRAME * 6);
}

/** Tile centres from a player's tile to a goal, over the floor as it started. */
function path(t: Play, id: string, goal: { c: number; r: number }): { x: number; y: number }[] {
  const saved = t.saved()!;
  const f = makeFloor(saved.order[(saved.round - 1) % saved.order.length]!, saved.size);
  const at = where(t, id)!;
  const from = Math.floor(at.y) * f.cols + Math.floor(at.x);
  const to = goal.r * f.cols + goal.c;
  const prev = new Map<number, number>([[from, from]]);
  const queue = [from];
  while (queue.length > 0) {
    const k = queue.shift()!;
    if (k === to) break;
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
      const n = nr * f.cols + nc;
      if (nc < 0 || nc >= f.cols || nr < 0 || nr >= f.rows || !f.tiles[n] || prev.has(n)) continue;
      prev.set(n, k);
      queue.push(n);
    }
  }
  const steps: { x: number; y: number }[] = [];
  for (let k = to; k !== from; k = prev.get(k)!) steps.unshift({ x: (k % f.cols) + 0.5, y: Math.floor(k / f.cols) + 0.5 });
  return steps;
}

describe('Crumble Floor', () => {
  it('keeps the score strip off the how-to screen', () => {
    const t = playGame(game, { players: 2 });
    active.push(t);
    expect(t.hud.scores).toEqual([]);
    expect(t.screen('p1')!.template).toBe('gamepad');
  });

  it('gives every phone a stick, Shove with its cooldown, and their points', () => {
    const t = start({ players: 2 });
    for (const id of ['p1', 'p2']) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move' });
      expect(screen.right).toEqual([{ type: 'button', id: 'shove', label: 'Shove', icon: 'push', cooldownMs: SHOVE_COOLDOWN_MS }]);
      expect(screen.status).toMatchObject({ id: 'state', score: 0 });
    }
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 0, out: false },
      { playerId: 'p2', value: 0, out: false },
    ]);
  });

  it('runs the TV timer to the moment the floor is gone', () => {
    const t = start({ players: 2 });
    const lastRing = (FIRST_RING_S + 3 * RING_EVERY_S) * 1000;
    expect(t.hud.timers.at(-1)).toEqual({ endsAt: lastRing, totalMs: lastRing });
    const big = start({ players: 12 });
    expect(big.hud.timers.at(-1)!.totalMs).toBe((FIRST_RING_S + 6 * RING_EVERY_S) * 1000);
  });

  it('starts everyone apart, two players and twelve', () => {
    for (const n of [2, 12]) {
      const t = start({ players: n });
      t.run(50);
      const spots = Array.from({ length: n }, (_, i) => where(t, `p${i + 1}`)!);
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) expect(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y)).toBeGreaterThan(1.9);
    }
  });

  it('walks where the stick points', () => {
    const t = startOn('slab', { players: 2 });
    t.run(50);
    const before = where(t, 'p1')!;
    const dir = before.x < 6.5 ? 1 : -1;
    t.link.axis('p1', 'move', dir, 0);
    t.run(500);
    const after = where(t, 'p1')!;
    expect((after.x - before.x) * dir).toBeGreaterThan(1.3);
  });

  it('ends a round of statues at the edge: a draw, its words on the floor and not over it', async () => {
    const t = start({ players: 2, options: { rounds: 1 } });
    await t.runUntil(() => status(t, 'p1').title === 'Draw', 70_000);
    for (const id of ['p1', 'p2']) expect(status(t, id)).toMatchObject({ title: 'Draw', place: 1, score: 0 });
    expect(t.sfx).toContain('tick');
    // Closing in and Draw are drawn on the board, under the players: no banner covers its top row.
    expect(t.hud.banners).toEqual([]);
  });

  it('gives the last one standing the round, and a point for every rival who fell first', async () => {
    const t = start({ players: 3, options: { rounds: 1 } });
    t.run(50);
    for (const step of path(t, 'p1', { c: 6, r: 3 })) walkTo(t, 'p1', step.x, step.y);
    expect(status(t, 'p1').title).toBeUndefined();
    await t.runUntil(() => status(t, 'p1').title === 'Round win', 70_000);
    for (const id of ['p2', 'p3']) expect(status(t, id)).toMatchObject({ title: 'Out', text: 'Edge', tone: 'bad' });
    expect(status(t, 'p1')).toMatchObject({ icon: 'crown', score: 2 });
    expect(t.hud.banners).toEqual([]);
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.value).toBe(2);
  });

  it('scores a shove off the board as a knock-out', async () => {
    const t = startOn('slab', { players: 2, options: { rounds: 1 } });
    t.run(50);
    const me = where(t, 'p1')!;
    const them = where(t, 'p2')!;
    const dir = Math.sign(them.x - me.x);
    walkTo(t, 'p1', them.x - dir * 1.2, them.y);
    t.link.axis('p1', 'move', dir, 0);
    t.link.event('p1', 'shove', { n: 'down' });
    await t.runUntil(() => status(t, 'p2').title === 'Out', 3000);
    expect(t.sfx).toContain('push');
    expect(status(t, 'p2')).toMatchObject({ title: 'Out', place: 2, text: 'by P1', score: 0 });
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win', score: 2 });
  });

  it('springs the trap: two on one tile, the first one on steps off, the other goes down with it', async () => {
    const t = startOn('slab', { players: 2, options: { rounds: 1 } });
    t.run(50);
    const left = where(t, 'p1')!.x < 6.5 ? 'p1' : 'p2';
    const right = left === 'p1' ? 'p2' : 'p1';
    // Both onto the middle tile, in opposite corners of it: left gets there first.
    walkTo(t, left, 6.25, 3.3);
    walkTo(t, right, 6.75, 3.7);
    // Left steps off upwards; right stays put.
    const at = where(t, left)!;
    walkTo(t, left, at.x, 2.45);
    await t.runUntil(() => status(t, right).title === 'Out', 3000);
    expect(status(t, right)).toMatchObject({ title: 'Out', text: `by ${left.toUpperCase()}` });
    expect(status(t, left)).toMatchObject({ title: 'Round win', score: 2 });
  });

  it('saves each round with its floor, and a refresh mid-round replays it with the points kept', async () => {
    const t = start({ players: 2 });
    const first = t.saved()!;
    expect(first).toMatchObject({ round: 1, size: 2, points: { p1: 0, p2: 0 }, wins: { p1: 0, p2: 0 } });
    expect([...first.order].sort()).toEqual(['isles', 'pocked', 'slab']);
    t.run(3000);
    const back = start({ players: 2, resume: { ...first, points: { p1: 4, p2: 1 } } });
    expect(back.saved()).toMatchObject({ round: 1, order: first.order, seed: first.seed, points: { p1: 4, p2: 1 } });
    expect(status(back, 'p1').score).toBe(4);
    expect(back.hud.scores.at(-1)!.map((s) => s.value)).toEqual([4, 1]);
    // The same floor, everyone starting where they did (nobody has moved in the first).
    back.run(50);
    for (const id of ['p1', 'p2']) expect(where(back, id)).toEqual(where(t, id));
  });

  it('banks a round as it ends: a refresh in the break goes on to the next round, points kept', async () => {
    const t = start({ players: 3, options: { rounds: 2 } });
    t.run(50);
    for (const step of path(t, 'p1', { c: 6, r: 3 })) walkTo(t, 'p1', step.x, step.y);
    await t.runUntil(() => status(t, 'p1').title === 'Round win', 70_000);
    // In the break, before the Round 2 card: the save is round 2's, with round 1's points.
    const saved = t.saved()!;
    expect(t.hud.interstitials).toEqual([]);
    expect(saved).toMatchObject({ round: 2, size: 3, points: { p1: 2, p2: 0, p3: 0 }, wins: { p1: 1, p2: 0, p3: 0 } });
    expect(saved.eaten.p1).toBeGreaterThan(0);

    const back = start({ players: 3, options: { rounds: 2 }, resume: saved });
    back.run(50);
    expect(back.saved()).toMatchObject({ round: 2, seed: saved.seed, points: saved.points });
    expect(status(back, 'p1')).toMatchObject({ score: 2 });
    expect(back.screen('p1')!.template).toBe('gamepad');
    expect(back.hud.scores.at(-1)!.map((s) => s.value)).toEqual([2, 0, 0]);

    // Without the refresh, round 2 is the very same: its floor and everyone's start.
    await t.runUntil(() => t.hud.interstitials.includes('Round 2'), 5000);
    t.run(50);
    for (const id of ['p1', 'p2', 'p3']) expect(where(t, id)).toEqual(where(back, id));
    expect(t.saved()).toEqual(back.saved());
  });

  it('goes on to the results after a refresh in the last break', async () => {
    const t = start({ players: 3, options: { rounds: 1 } });
    t.run(50);
    for (const step of path(t, 'p1', { c: 6, r: 3 })) walkTo(t, 'p1', step.x, step.y);
    await t.runUntil(() => status(t, 'p1').title === 'Round win', 70_000);
    const saved = t.saved()!;
    expect(saved).toMatchObject({ round: 2, points: { p1: 2, p2: 0, p3: 0 } });

    const back = playGame(game, { players: 3, options: { rounds: 1 }, resume: saved });
    active.push(back);
    // Under the countdown the phones show where everyone stands, not a stick.
    expect(back.screen('p1')!.template).toBe('message');
    expect(status(back, 'p1')).toMatchObject({ place: 1, score: 2 });
    expect(status(back, 'p2')).toMatchObject({ place: 2, score: 0 });
    expect(status(back, 'p3')).toMatchObject({ place: 2, score: 0 });
    back.go();
    await settle();
    const outcome = back.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p1'], ['p2', 'p3']]);
    expect(outcome.result.awards).toEqual([{ playerId: 'p1', title: 'Floor eater', value: String(saved.eaten.p1) }]);
    expect(back.hud.interstitials).toEqual([]);
  });

  it('stands the tiles off the holes in every theme', () => {
    const themes: [string, ThemeTokens][] = THEME_IDS.map((id) => [id, tokensOf(id)]);
    themes.push(['arcade (its branch)', { ...tokensOf('arcade'), ...ARCADE_WORLD }]);
    for (const [id, t] of themes) {
      const rim = rimInk(t);
      // A tile's edge is its rim if it has one, else its top face, in either checker colour.
      const edge = rim ? contrast(rim, t['world-void']) : Math.min(contrast(t['world-ground'], t['world-void']), contrast(t['world-ground-2'], t['world-void']));
      expect(edge, id).toBeGreaterThanOrEqual(HOLE_CONTRAST);
    }
    // Dark floors get a rim; pale ones look as they always did.
    expect(rimInk(tokensOf('midnight'))).not.toBeNull();
    expect(rimInk({ ...tokensOf('arcade'), ...ARCADE_WORLD })).not.toBeNull();
    expect(rimInk(tokensOf('cute'))).toBeNull();
    expect(rimInk(tokensOf('sketchbook'))).toBeNull();
  });

  it('keeps the board clear of the score strip and the clock, the same all game, with name tags big enough', () => {
    const safe = safeArea();
    for (let n = 2; n <= 12; n++) {
      for (let rounds = 1; rounds <= 5; rounds++) {
        const area = boardArea(n, rounds, safe);
        const digits = String(rounds * 2 * (n - 1)).length;
        const kit = playArea({ players: n, clock: true, digits });
        expect(area.y).toBeGreaterThanOrEqual(kit.y);
        // Every board the game can play in that room (the count only falls), pit and all.
        for (let size = 2; size <= n; size++) {
          const v = viewFor(area, size);
          const pad = v.px * PIT_PAD;
          expect(v.y - pad).toBeGreaterThanOrEqual(kit.y);
          expect(v.x - pad).toBeGreaterThanOrEqual(kit.x);
          expect(v.x + v.cols * v.px + pad).toBeLessThanOrEqual(kit.x + kit.w);
          expect(v.y + v.rows * v.px + pad).toBeLessThanOrEqual(kit.y + kit.h);
          expect(tagScale(v.px)).toBeGreaterThanOrEqual(TAG_MIN);
        }
      }
    }
    expect(TAG_MIN).toBeGreaterThanOrEqual(0.72);
    // Full size where there is room.
    expect(tagScale(viewFor(boardArea(2, 3, safe), 2).px)).toBe(1);
  });

  it('plays the rounds asked for, then ranks by points with round wins to split ties', async () => {
    const t = start({ players: 3, options: { rounds: 2 } });
    t.run(50);
    let cards = 0;
    for (const step of path(t, 'p1', { c: 6, r: 3 })) walkTo(t, 'p1', step.x, step.y);
    await t.runUntil(() => {
      // Each Round N card: the next round has begun on a new floor.
      if (t.hud.interstitials.length !== cards && t.session.state === 'running') {
        cards = t.hud.interstitials.length;
        t.run(50);
        for (const step of path(t, 'p1', { c: 6, r: 3 })) walkTo(t, 'p1', step.x, step.y);
      }
      return t.session.state === 'ended';
    }, 200_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements[0]).toEqual(['p1']);
    expect(outcome.result.placements.flat().sort()).toEqual(['p1', 'p2', 'p3']);
    expect(outcome.result.awards).toEqual([{ playerId: 'p1', title: 'Floor eater', value: expect.any(String) }]);
  });

  it('runs a busy game for twelve to the end, with awards', async () => {
    const t = start({ players: 12, options: { rounds: 1 } });
    let frame = 0;
    await t.runUntil(() => {
      frame += 1;
      for (let i = 1; i <= 12; i++) {
        const a = (frame / 50 + i) * 1.7;
        if (frame % 20 === i) t.link.axis(`p${i}`, 'move', Math.cos(a) * 0.8, Math.sin(a) * 0.8);
        if (frame % 45 === i) t.link.event(`p${i}`, 'shove', { n: 'down' });
      }
      return t.session.state === 'ended';
    }, 120_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements.flat()).toHaveLength(12);
    expect((outcome.result.awards ?? []).map((a) => a.title)).toContain('Floor eater');
    expect(t.sfx).toContain('fall');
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

  it('gives the round to the last one left when the rest are kicked', async () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p3');
    t.run(100);
    expect(status(t, 'p1').title).toBeUndefined();
    t.link.remove('p2');
    t.run(100);
    // Below two players the platform stops the game itself.
    expect(t.session.state).toBe('ended');
  });

  it('shows a player whose phone has gone as asleep, standing safe', () => {
    const t = start({ players: 2 });
    t.link.disconnect('p2');
    t.run(5000);
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    expect(status(t, 'p2').title).toBeUndefined();
    t.link.reconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).toBe('idle');
  });
});
