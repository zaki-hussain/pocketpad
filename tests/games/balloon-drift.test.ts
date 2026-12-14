// Balloon Drift through the SDK: phones, Puff, pops, the score strip, whole
// games at the smallest and largest player counts, checkpoints and resuming,
// kicks and disconnects.

import { afterEach, describe, expect, it } from 'vitest';
import game from '../../client/src/games/balloon-drift/host.ts';
import type { Saved } from '../../client/src/games/balloon-drift/host.ts';
import { makeTileset, parseLevel } from '../../client/src/games/_platform-kit/index.ts';
import type { GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

/** The kit's bodies throw "not built yet" until its core lands. */
const KIT_READY = (() => {
  try {
    parseLevel({ grid: ['.'] }, makeTileset());
    return true;
  } catch {
    return false;
  }
})();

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
const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);

describe.skipIf(!KIT_READY)('Balloon Drift', () => {
  it('gives every phone a sideways stick and a Puff button, and lists everyone on the strip', () => {
    const t = start({ players: 3 });
    for (const id of ids(3)) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'steer', mode: 'horizontal' });
      expect(screen.right).toEqual([expect.objectContaining({ id: 'puff', label: 'Puff', cooldownMs: 2000 })]);
      expect(screen.status).toMatchObject({ score: 0 });
    }
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(ids(3));
    t.run(1000);
    for (const id of ids(3)) expect(t.avatarOf(id)?.options.expression).toBe('idle');
  });

  it('puffs with a sound, once per cooldown', () => {
    const t = start({ players: 2 });
    t.run(1000);
    t.link.event('p1', 'puff', { n: 'down' });
    t.run(50);
    t.link.event('p1', 'puff', { n: 'down' });
    t.run(50);
    expect(t.sfx.filter((s) => s === 'boost')).toHaveLength(1);
    expect(t.avatarOf('p1')?.options.expression).toBe('happy');
    t.run(2000);
    t.link.event('p1', 'puff', { n: 'down' });
    t.run(50);
    expect(t.sfx.filter((s) => s === 'boost')).toHaveLength(2);
  });

  it('tells a popped phone what popped it and where it placed, and dims it on the strip', async () => {
    const t = start({ players: 4 });
    await t.runUntil(() => ids(4).some((id) => status(t, id).title === 'Popped'), 60_000);
    const first = ids(4).find((id) => status(t, id).title === 'Popped')!;
    expect(status(t, first)).toMatchObject({ title: 'Popped', place: 4, tone: 'bad' });
    expect(['Spikes', 'Bird', 'Thorns']).toContain(status(t, first).text);
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === first)?.out).toBe(true);
    expect(t.hud.banners.some((b) => b.endsWith('popped'))).toBe(true);
    expect(t.sfx).toContain('hit');
    expect(t.link.to(first)).toContainEqual(['b', 'lose']);
  });

  for (const n of [1, 12]) {
    it(`plays three rounds with ${n} player${n === 1 ? '' : 's'}, then places everyone by points`, async () => {
      const t = start({ players: n });
      await t.runUntil(() => t.session.state === 'ended', 400_000);
      await settle();
      expect(t.hud.interstitials).toEqual(['Round 2', 'Round 3']);
      const outcome = t.ended[0]!;
      expect(outcome.type).toBe('finished');
      if (outcome.type !== 'finished') return;
      expect(outcome.result.placements.flat().sort()).toEqual(ids(n).sort());
      const strip = t.hud.scores.at(-1)!;
      // Best first: the first group holds the most points.
      const points = (id: string): number => Number(strip.find((s) => s.playerId === id)!.value);
      const firsts = outcome.result.placements[0]!.map(points);
      expect(Math.min(...firsts)).toBe(Math.max(...ids(n).map(points)));
    });
  }

  it('saves each round, and a refresh replays it with earlier points kept', async () => {
    const t = start({ players: 2 });
    expect(t.saved()).toMatchObject({ round: 1, points: { p1: 0, p2: 0 }, stars: { p1: 0, p2: 0 }, summits: { p1: 0, p2: 0 } });
    const seed = t.saved()!.seed;
    await t.runUntil(() => t.saved()?.round === 2, 120_000);
    const saved = t.saved()!;
    expect(saved.seed).toBe(seed);

    const back = start({ players: 2, resume: saved });
    expect(back.saved()).toMatchObject({ round: 2, seed, points: saved.points });
    expect(status(back, 'p1').score).toBe(saved.points.p1);
    expect((back.screen('p1') as GamepadScreen).template).toBe('gamepad');
  });

  it('takes a kicked player out at once', () => {
    const t = start({ players: 3 });
    t.run(1000);
    t.link.remove('p2');
    t.run(100);
    expect(t.avatarOf('p2')).toBeUndefined();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p3']);
  });

  it('draws a disconnected player asleep, floating on, and wakes them when back', () => {
    const t = start({ players: 2 });
    t.run(1000);
    t.link.disconnect('p2');
    t.run(1000);
    expect(t.avatarOf('p2')?.options.expression).toBe('asleep');
    t.link.reconnect('p2');
    t.run(200);
    expect(t.avatarOf('p2')?.options.expression).not.toBe('asleep');
  });
});
