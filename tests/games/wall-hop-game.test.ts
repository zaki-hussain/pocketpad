// Wall Hop as a whole game, on the real session with fake phones (harness.ts):
// the phones, hops, the lava, rounds, placements, checkpoints, kicks and
// sleepers.

import { afterEach, describe, expect, it } from 'vitest';

import { AVATAR_PX, LAVA_REACH, LAVA_WAIT_MS } from '../../client/src/games/wall-hop/climb.ts';
import game from '../../client/src/games/wall-hop/host.ts';
import type { Saved } from '../../client/src/games/wall-hop/host.ts';
import { ROUNDS, WIN_BONUS } from '../../client/src/games/wall-hop/score.ts';
import type { MessageScreen, StatusPanelPart, TapScreen } from '../../shared/controller.ts';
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

const status = (t: Play, id: string): StatusPanelPart => {
  const screen = t.screen(id)!;
  return screen.template === 'tap' ? screen.status! : (screen as MessageScreen).status;
};
const hop = (t: Play, id: string): void => t.link.event(id, 'hop', { n: 'down' });
/** Where a player's avatar was last drawn. */
const seen = (t: Play, id: string) => t.avatarOf(id);
const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);

/** Runs with each listed player tapping every `everyMs`, until `done` or the limit. */
async function tapping(t: Play, who: Record<string, number>, done: () => boolean, limitMs = 400_000): Promise<void> {
  const next = new Map(Object.entries(who).map(([id, every]) => [id, every]));
  let now = 0;
  await t.runUntil(() => {
    now += 1000 / 60;
    for (const [id, at] of next) {
      if (now >= at) {
        hop(t, id);
        next.set(id, at + who[id]!);
      }
    }
    return done();
  }, limitMs);
}

describe('Wall Hop', () => {
  it('gives every phone the whole-screen Hop with its points', () => {
    const t = start();
    for (const id of ids(3)) {
      const screen = t.screen(id) as TapScreen;
      expect(screen.template).toBe('tap');
      expect(screen.zone).toMatchObject({ type: 'tap', id: 'hop', label: 'Hop' });
      expect(screen.status).toMatchObject({ score: 0 });
    }
    expect(t.hud.scores.at(-1)).toHaveLength(3);
  });

  it('hops a climber up when its phone taps', () => {
    const t = start({ players: 2 });
    t.run(300);
    const before = seen(t, 'p1')!.y;
    hop(t, 'p1');
    t.run(350);
    expect(seen(t, 'p1')!.y).toBeLessThan(before - 60);
    expect(t.sfx).toContain('jump');
    // The other one has not moved.
    expect(Math.abs(seen(t, 'p2')!.y - before)).toBeLessThan(4);
  });

  it('lets the lava take a climber who never taps, and says so on the phone', async () => {
    const t = start({ players: 3 });
    await tapping(t, { p1: 420, p2: 420 }, () => status(t, 'p3').title === 'Out', 60_000);
    expect(status(t, 'p3')).toMatchObject({ title: 'Out', text: 'Lava', tone: 'bad', place: 3 });
    expect(t.sfx).toContain('eliminated');
    expect(t.hud.banners.filter((b) => b.endsWith(' out'))).toEqual([`${t.ctx.player('p3')!.name} is out`]);
  });

  it('shows one banner for climbers who go in together, and none for the one whose fall ends the round', async () => {
    const t = start({ players: 4 });
    // p3 and p4 stand on the floor side by side and go in on the same step; then p2 stops and goes in, leaving p1.
    await tapping(t, { p1: 420, p2: 420 }, () => status(t, 'p4').title === 'Out', 60_000);
    await tapping(t, { p1: 420 }, () => t.hud.banners.some((b) => b.endsWith('wins')), 60_000);
    expect(t.hud.banners.filter((b) => b.endsWith(' out'))).toEqual(['2 out']);
    expect(t.hud.banners.at(-1)).toBe(`${t.ctx.player('p1')!.name} wins`);
  });

  it('keeps the lava still for the wait after GO, however far ahead the leader races', async () => {
    const t = start({ players: 2 });
    // p1 hops as fast as the stick allows; p2 stands on the floor.
    for (let ms = 0; ms < LAVA_WAIT_MS - 20; ms += 1000 / 60) {
      hop(t, 'p1');
      t.run(1000 / 60);
    }
    // Avatars are drawn in world units: p1 is well past the lava's reach above p2 (and the lava's start below p2).
    expect(seen(t, 'p2')!.y - seen(t, 'p1')!.y).toBeGreaterThan(LAVA_REACH);
    expect(t.screen('p2')!.template).toBe('tap');
    expect(t.sfx).not.toContain('eliminated');
    expect(t.sfx).not.toContain('whoosh');
    // Then it comes, surging after the leader: the one on the floor goes soon after.
    await t.runUntil(() => status(t, 'p2').title === 'Out', 3000);
  });

  it('sinks a climber into the lava at the size it climbed at', async () => {
    const t = start({ players: 3 });
    t.run(200);
    expect(seen(t, 'p3')!.size).toBeCloseTo(AVATAR_PX, 1);
    await tapping(t, { p1: 420, p2: 420 }, () => status(t, 'p3').title === 'Out', 60_000);
    t.run(100);
    const sinking = seen(t, 'p3')!;
    expect(sinking.options.expression).toBe('hit');
    expect(sinking.size).toBeCloseTo(AVATAR_PX, 1);
  });

  it('gives the round to the last one climbing, with a bonus', async () => {
    const t = start({ players: 2 });
    await tapping(t, { p1: 420 }, () => t.hud.banners.some((b) => b.endsWith('wins')), 60_000);
    const win = t.screen('p1') as MessageScreen;
    expect(win.status).toMatchObject({ title: 'Round win', icon: 'crown', tone: 'good' });
    const scores = t.hud.scores.at(-1)!;
    const p1 = Number(scores.find((s) => s.playerId === 'p1')!.value);
    const p2 = Number(scores.find((s) => s.playerId === 'p2')!.value);
    expect(p1).toBeGreaterThanOrEqual(p2 + WIN_BONUS);
  });

  it('plays three rounds solo and places the one climber', async () => {
    const t = start({ players: 1 });
    await t.runUntil(() => t.ended.length > 0, 200_000);
    await settle();
    expect(t.ended[0]).toMatchObject({ type: 'finished', result: { placements: [['p1']] } });
    expect(t.hud.interstitials).toEqual(Array.from({ length: ROUNDS - 1 }, (_, i) => `Round ${i + 2}`));
    // Solo: the round's height as the banner, no place on the phone.
    expect(t.hud.banners.some((b) => / m$/.test(b))).toBe(true);
    expect(status(t, 'p1').place).toBeUndefined();
  });

  it('plays a whole game at twelve players and places everyone', async () => {
    const t = start({ players: 12 });
    const pace = Object.fromEntries(ids(12).map((id, i) => [id, 330 + i * 41]));
    await tapping(t, pace, () => t.ended.length > 0, 400_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements.flat().sort()).toEqual(ids(12).sort());
    expect(outcome.result.awards?.map((a) => a.title)).toContain('Highest climb');
    const points = t.hud.scores.at(-1)!;
    expect(Math.max(...points.map((s) => Number(s.value ?? 0)))).toBeGreaterThan(0);
    // Three to a copy: no "is out" banners over the climbing, the strip and the splash say it.
    expect(t.hud.banners.filter((b) => b.endsWith(' out'))).toEqual([]);
  });

  it('saves each round as it ends, win included: a refresh in the break goes on to the next round', async () => {
    const t = start({ players: 2, seed: 11 });
    expect(t.saved()).toMatchObject({ round: 1, points: { p1: 0, p2: 0 } });
    await tapping(t, { p1: 420 }, () => t.hud.banners.some((b) => b.endsWith('wins')), 120_000);
    // In the break, before the next round's card.
    expect(t.hud.interstitials).toEqual([]);
    const saved = t.saved()!;
    expect(saved.round).toBe(2);
    for (const s of t.hud.scores.at(-1)!) expect(saved.points[s.playerId]).toBe(s.value);
    expect(saved.points.p1).toBeGreaterThanOrEqual(saved.points.p2 + WIN_BONUS);

    const again = start({ players: 2, resume: saved });
    expect(again.saved()).toMatchObject({ round: 2, seed: saved.seed, points: saved.points });
    expect(again.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.value).toBe(saved.points.p1);
    await again.runUntil(() => again.ended.length > 0, 200_000);
    expect(again.hud.interstitials).toEqual(['Round 3']);
  });

  it('goes to the results after a refresh in the last break, the phones showing places until then', async () => {
    const t = start({ players: 2, seed: 3 });
    await tapping(t, { p1: 420 }, () => t.saved()?.round === ROUNDS + 1, 200_000);
    expect(t.ended).toHaveLength(0);
    const saved = t.saved()!;
    for (const s of t.hud.scores.at(-1)!) expect(saved.points[s.playerId]).toBe(s.value);

    const again = playGame(game, { players: 2, resume: saved });
    active.push(again);
    expect(status(again, 'p1')).toMatchObject({ place: 1, icon: 'crown', score: saved.points.p1 });
    expect(status(again, 'p2')).toMatchObject({ place: 2, score: saved.points.p2 });
    again.go();
    await settle();
    expect(again.ended[0]).toMatchObject({ type: 'finished', result: { placements: [['p1'], ['p2']] } });
    expect(again.hud.interstitials).toEqual([]);
  });

  it('lets a player leave before GO without a round win, a banner or the strip', async () => {
    const t = playGame(game, { players: 2 });
    active.push(t);
    t.link.remove('p2');
    await settle();
    expect(t.hud.banners).toEqual([]);
    expect(t.hud.scores).toEqual([]);
    expect(t.screen('p1')!.template).toBe('tap');
    t.go();
    expect(t.saved()).toMatchObject({ round: 1, points: { p1: 0 } });
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1']);
    // Climbing alone: a solo game, each round ending on its height, the cards in step.
    await t.runUntil(() => t.ended.length > 0, 200_000);
    await settle();
    expect(t.hud.banners.some((b) => b.endsWith('wins'))).toBe(false);
    expect(t.hud.interstitials).toEqual(['Round 2', 'Round 3']);
    expect(t.ended[0]).toMatchObject({ type: 'finished', result: { placements: [['p1']] } });
  });

  it('deals a leaver out at GO when others are left, with no free win', () => {
    const t = playGame(game, { players: 3 });
    active.push(t);
    t.link.remove('p3');
    t.go();
    t.run(1000);
    for (const id of ['p1', 'p2']) expect(t.screen(id)!.template).toBe('tap');
    expect(t.hud.banners).toEqual([]);
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p2']);
    expect(t.saved()).toMatchObject({ round: 1, points: { p1: 0, p2: 0 } });
  });

  it('takes a kicked climber out of the shaft and the score strip at once', () => {
    const t = start({ players: 3 });
    t.run(300);
    t.link.remove('p2');
    t.run(100);
    expect(seen(t, 'p2')).toBeUndefined();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p3']);
  });

  it('draws a disconnected climber asleep, and lets them hop again when back', () => {
    const t = start({ players: 2 });
    t.run(300);
    t.link.disconnect('p2');
    t.run(100);
    expect(seen(t, 'p2')!.options.expression).toBe('asleep');
    t.link.reconnect('p2');
    t.run(100);
    const before = seen(t, 'p2')!.y;
    hop(t, 'p2');
    t.run(350);
    expect(seen(t, 'p2')!.y).toBeLessThan(before - 60);
  });
});
