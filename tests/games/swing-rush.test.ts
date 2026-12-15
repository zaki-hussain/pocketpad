// Swing Rush as a whole game, through the test harness: phones, the score
// strip, rounds, checkpoints, kicks and sleeping phones.

import { afterEach, describe, expect, it } from 'vitest';

import game from '../../client/src/games/swing-rush/host.ts';
import type { Saved } from '../../client/src/games/swing-rush/host.ts';
import { HEARTS, ROUNDS, SAFE_MS } from '../../client/src/games/swing-rush/rules.ts';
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
const isOut = (t: Play, id: string): boolean => status(t, id).title === 'Out';
const hold = (t: Play, id: string): void => t.link.event(id, 'grab', { n: 'down' });
const letGo = (t: Play, id: string, ms = 300): void => t.link.event(id, 'grab', { n: 'up', ms });

describe('Swing Rush', () => {
  it('gives every phone the whole-screen Grab with three hearts', () => {
    const t = start();
    for (const id of ['p1', 'p2', 'p3']) {
      const screen = t.screen(id) as TapScreen;
      expect(screen.template).toBe('tap');
      expect(screen.zone).toMatchObject({ type: 'tap', id: 'grab', label: 'Grab' });
      expect(screen.status).toMatchObject({ hearts: { filled: HEARTS, total: HEARTS }, score: 0 });
    }
    expect(t.hud.scores.at(-1)).toHaveLength(3);
  });

  it('lines everyone up on the start pedestal, each at their own spot', () => {
    const t = start({ players: 6 });
    t.run(500);
    const spots = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((id) => t.avatarOf(id)!);
    expect(new Set(spots.map((a) => Math.round(a.x))).size).toBe(6);
    expect(new Set(spots.map((a) => Math.round(a.y))).size).toBe(1);
  });

  it('grabs on a hold, with a sound in the player’s note', () => {
    const t = start({ players: 1 });
    hold(t, 'p1');
    t.run(300);
    expect(t.sfx).toContain('tap');
    letGo(t, 'p1');
    t.run(100);
  });

  it('takes a heart in the net, then a moment of safety', async () => {
    const t = start({ players: 2 });
    const hearts = (): number => status(t, 'p1').hearts!.filled;
    await t.runUntil(() => hearts() < HEARTS, 15_000);
    expect(hearts()).toBe(HEARTS - 1);
    expect(t.sfx).toContain('fall');
    t.run(SAFE_MS - 200);
    expect(hearts()).toBe(HEARTS - 1);
  });

  it('shows a knocked-out phone what happened, and its place', async () => {
    const t = start({ players: 3 });
    await t.runUntil(() => isOut(t, 'p1'), 30_000);
    const s = status(t, 'p1');
    expect(s).toMatchObject({ title: 'Out', tone: 'bad' });
    expect(s.place).toBeGreaterThanOrEqual(1);
    expect(s.place).toBeLessThanOrEqual(3);
    expect(['Fell', 'Caught']).toContain(s.text);
    expect(t.sfx).toContain('eliminated');
  });

  it('tells a solo player they are out, with no place', async () => {
    const t = start({ players: 1 });
    await t.runUntil(() => isOut(t, 'p1'), 30_000);
    const s = status(t, 'p1');
    expect(s).toMatchObject({ title: 'Out', tone: 'bad' });
    expect(s.place).toBeUndefined();
  });

  for (const players of [1, 12]) {
    it(`plays three rounds to the end with ${players} player${players === 1 ? '' : 's'}`, async () => {
      const t = start({ players });
      await t.runUntil(() => t.ended.length > 0, 400_000);
      await settle();
      const outcome = t.ended[0]!;
      expect(outcome.type).toBe('finished');
      if (outcome.type !== 'finished') return;
      expect(outcome.result.placements.flat().sort()).toEqual(Array.from({ length: players }, (_, i) => `p${i + 1}`).sort());
      expect(t.hud.interstitials).toEqual(Array.from({ length: ROUNDS - 1 }, (_, i) => `Round ${i + 2}`));
    });
  }

  it('saves each round’s course seed and the points at every round start', async () => {
    const t = start({ players: 2 });
    const first = t.saved()!;
    expect(first).toMatchObject({ round: 1, points: { p1: 0, p2: 0 } });
    expect(first.seed).toBeGreaterThan(0);
    await t.runUntil(() => t.saved()!.round === 2, 200_000);
    expect(t.saved()!.seed).not.toBe(first.seed);
  });

  it('saves the round just played before the break, with the next round’s course, and a refresh plays that one', async () => {
    const t = start({ players: 2 });
    const first = t.saved()!;
    await t.runUntil(() => t.saved()!.round === 2, 200_000);
    const saved = t.saved()!;
    // Banked at once: the round's stars and the win, as the strip shows them.
    expect(t.hud.interstitials).toEqual([]);
    const strip = t.hud.scores.at(-1)!;
    expect(saved.points).toEqual(Object.fromEntries(strip.map((e) => [e.playerId, e.value])));
    expect(saved.points.p1! + saved.points.p2!).toBeGreaterThan(0);
    expect(saved.seed).not.toBe(first.seed);
    // The refresh: round 2 at once on the course saved for it, the points kept.
    const again = start({ players: 2, resume: saved });
    expect(again.saved()).toEqual(saved);
    expect(again.hud.scores.at(-1)!.map((e) => e.value)).toEqual(strip.map((e) => e.value));
    expect(again.screen('p1')?.template).toBe('tap');
    // And without one, round 2 is played on that same course.
    await t.runUntil(() => t.hud.interstitials.length > 0 && t.screen('p1')?.template === 'tap', 20_000);
    expect(t.saved()).toEqual(saved);
  });

  it('goes to the results on a refresh in the last break, points kept', async () => {
    const saved: Saved = { round: ROUNDS + 1, seed: 999, points: { p1: 4, p2: 11 }, greats: { p1: 6, p2: 2 }, longest: { p1: 300, p2: 720 } };
    const t = playGame(game, { players: 2, resume: saved });
    active.push(t);
    // Under the platform's countdown: the final points, and places on the phones, no Grab.
    expect(t.hud.scores.at(-1)!.map((e) => e.value)).toEqual([4, 11]);
    expect(t.screen('p1')?.template).toBe('message');
    expect(status(t, 'p2')).toMatchObject({ place: 1, icon: 'crown', score: 11 });
    expect(status(t, 'p1')).toMatchObject({ place: 2, score: 4 });
    t.go();
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p2'], ['p1']]);
    expect(outcome.result.awards).toEqual([
      expect.objectContaining({ title: 'Best timing', playerId: 'p1' }),
      expect.objectContaining({ title: 'Longest flight', playerId: 'p2', value: '12 m' }),
    ]);
    expect(t.hud.interstitials).toEqual([]);
  });

  it('resumes a round on the same course with the points kept', () => {
    const saved: Saved = { round: 2, seed: 12345, points: { p1: 5, p2: 1 }, greats: { p1: 2, p2: 0 }, longest: { p1: 600, p2: 0 } };
    const t = start({ players: 2, resume: saved });
    expect(t.saved()).toMatchObject({ round: 2, seed: 12345, points: { p1: 5, p2: 1 } });
    const strip = t.hud.scores.at(-1)!;
    expect(strip.find((e) => e.playerId === 'p1')?.value).toBe(5);
    expect(status(t, 'p1').score).toBe(5);
  });

  it('takes a kicked player out at once', () => {
    const t = start({ players: 3 });
    t.run(300);
    t.link.remove('p2');
    t.run(100);
    expect(t.hud.scores.at(-1)!.map((e) => e.playerId)).toEqual(['p1', 'p3']);
    expect(t.avatarOf('p2')).toBeUndefined();
  });

  it('gives the round to the one left when a kick leaves one swinging', () => {
    const t = start({ players: 2 });
    t.run(300);
    t.link.remove('p2');
    t.run(100);
    expect(t.hud.banners).toContain(`${t.ctx.player('p1')!.name} wins`);
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win', tone: 'good' });
  });

  it('draws a sleeping phone asleep, hanging on, and wakes it on return', () => {
    const t = start({ players: 2 });
    t.run(300);
    t.link.disconnect('p1');
    t.run(400);
    expect(t.avatarOf('p1')!.options.expression).toBe('asleep');
    expect(t.sfx).toContain('tap');
    t.link.reconnect('p1');
    t.run(100);
    expect(t.avatarOf('p1')!.options.expression).not.toBe('asleep');
  });
});
