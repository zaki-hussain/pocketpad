// Wall Hop as a whole game, on the real session with fake phones (harness.ts):
// the phones, hops, the lava, rounds, placements, checkpoints, kicks and
// sleepers.

import { afterEach, describe, expect, it } from 'vitest';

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
/** Where a player's avatar was last drawn where it shows (other copies draw it see-through). */
const seen = (t: Play, id: string) => {
  const color = t.link.players.find((p) => p.id === id)!.avatar.color;
  return t.drawn().find((d) => d.color === color && (d.options.alpha ?? 1) > 0);
};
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
    const t = start({ players: 2 });
    await tapping(t, { p1: 420 }, () => status(t, 'p2').title === 'Out', 60_000);
    expect(status(t, 'p2')).toMatchObject({ title: 'Out', text: 'Lava', tone: 'bad', place: 2 });
    expect(t.sfx).toContain('eliminated');
    expect(t.hud.banners.some((b) => b.endsWith('is out'))).toBe(true);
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
  });

  it('saves a checkpoint each round and resumes from it with the points kept', async () => {
    const t = start({ players: 2, seed: 11 });
    expect(t.saved()).toMatchObject({ round: 1, points: { p1: 0, p2: 0 } });
    await tapping(t, { p1: 420 }, () => t.saved()?.round === 2, 120_000);
    const saved = t.saved()!;
    expect(saved.points.p1).toBeGreaterThan(saved.points.p2);

    const again = start({ players: 2, resume: saved });
    expect(again.saved()).toMatchObject({ round: 2, seed: saved.seed, points: saved.points });
    expect(again.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.value).toBe(saved.points.p1);
    await again.runUntil(() => again.ended.length > 0, 200_000);
    expect(again.hud.interstitials).toEqual(['Round 3']);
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
