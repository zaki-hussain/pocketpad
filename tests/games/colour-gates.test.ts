import { describe, expect, it } from 'vitest';

import game, { GAME_CAP_MS, LAST_CALL_MS, RESET_HOLD_MS } from '../../client/src/games/colour-gates/host.ts';
import type { Saved } from '../../client/src/games/colour-gates/host.ts';
import { AVATAR_SCALE, layoutFor } from '../../client/src/games/colour-gates/layout.ts';
import { BODY_SIZE, TILE } from '../../client/src/games/_platform-kit/index.ts';
import type { GamepadScreen, MessageScreen } from '../../shared/controller.ts';
import { player } from '../sdk/fakes.ts';
import { playGame, settle } from './harness.ts';

type T = ReturnType<typeof playGame<Saved>>;

const pad = (t: T, id: string): GamepadScreen => t.screen(id) as GamepadScreen;

/** A save for `crews`, all on level `level`, with nothing else done, `elapsed` ms in. */
function saveFor(crews: string[][], o: Partial<Saved> = {}): Saved {
  return {
    crews,
    sizes: crews.map((c) => Math.min(4, Math.max(2, c.length)) as 2 | 3 | 4),
    levels: crews.map(() => 0),
    cleared: crews.map(() => 0),
    clearedAt: crews.map(() => -1),
    helps: {},
    firstHome: {},
    elapsed: 0,
    lastCallAt: null,
    ...o,
  };
}

describe('Colour Gates on the platform', () => {
  it('gives every phone a stick, Jump, a Reset to hold, and its mark', () => {
    const t = playGame(game, { players: 4 });
    t.go();
    t.run(100);
    const marks = ['star', 'heart', 'moon', 'bolt'];
    for (let i = 1; i <= 4; i += 1) {
      const s = pad(t, `p${i}`);
      expect(s.template).toBe('gamepad');
      expect(s.left).toMatchObject({ type: 'joystick', id: 'move', mode: 'horizontal' });
      expect(s.right.map((b) => b.id)).toEqual(['jump', 'reset']);
      expect(s.right[0]).toMatchObject({ label: 'Jump', icon: 'go' });
      expect(s.right[1]).toMatchObject({ label: 'Reset', variant: 'secondary', chargeMs: RESET_HOLD_MS, pips: { filled: 0, total: 3 } });
      expect(s.status?.icon).toBe(marks[i - 1]);
      expect(s.status?.pips).toEqual({ filled: 0, total: 5 });
    }
    expect(t.hud.scores.at(-1)).toHaveLength(4);
  });

  it('splits twelve players into three crews of four, each with all four marks', () => {
    const t = playGame(game, { players: 12, seed: 3 });
    t.go();
    t.run(100);
    const s = t.saved()!;
    expect(s.crews.map((c) => c.length)).toEqual([4, 4, 4]);
    expect(s.crews.flat().sort()).toEqual(Array.from({ length: 12 }, (_, i) => `p${i + 1}`).sort());
    for (const crew of s.crews) expect(crew.map((id) => pad(t, id).status?.icon)).toEqual(['star', 'heart', 'moon', 'bolt']);
    // Every avatar on the TV is at least 56 px across (drawn in world units, then zoomed).
    t.run(2000);
    // (The race board's faces are drawn on the stage itself, at their own size.)
    const zoom = Math.min(...layoutFor(3).copies.map((c) => c.zoom));
    const inWorld = t.drawn().filter((d) => Math.abs(d.size - BODY_SIZE * AVATAR_SCALE) < 1e-6);
    expect(inWorld).toHaveLength(12);
    for (const d of inWorld) expect(d.size * zoom).toBeGreaterThanOrEqual(56);
  });

  it('plays the first level through the phones, then moves on and saves', async () => {
    const t = playGame(game, { players: 2 });
    t.go();
    // Avatars are drawn in world units, centred on their body.
    const colOf = (id: string): number => t.avatarOf(id)!.x / TILE - 0.5;
    /** Walks a player to a column through their phone, pressing Jump when they stop short. */
    const walk = async (id: string, col: number): Promise<void> => {
      let last = colOf(id);
      let still = 0;
      await t.runUntil(() => {
        const at = colOf(id);
        const dx = col - at;
        if (Math.abs(dx) < 0.12) {
          t.link.axis(id, 'move', 0, 0);
          return true;
        }
        t.link.axis(id, 'move', Math.max(-1, Math.min(1, dx * 2)), 0);
        still = Math.abs(at - last) < 0.005 ? still + 1 : 0;
        last = at;
        if (still === 6) t.link.event(id, 'jump', { n: 'down' });
        if (still === 12) {
          t.link.event(id, 'jump', { n: 'up', ms: 200 });
          still = 0;
        }
        return false;
      }, 20_000);
    };
    t.run(1600); // the level card
    await walk('p2', 5);
    await walk('p1', 15);
    await walk('p2', 19);
    await walk('p1', 20);
    await t.runUntil(() => t.saved()!.cleared[0] === 1, 5000);
    expect(t.sfx).toContain('score');
    expect(pad(t, 'p1').status?.pips).toEqual({ filled: 1, total: 5 });
    expect(t.saved()!.helps['p1']).toBeGreaterThanOrEqual(1);
    expect(t.saved()!.helps['p2']).toBeGreaterThanOrEqual(1);
    await t.runUntil(() => t.saved()!.levels[0] === 1, 5000);
  });

  for (const players of [2, 12]) {
    it(`plays a whole game at ${players} players to the time cap`, async () => {
      const t = playGame(game, { players, seed: 5 });
      t.go();
      await t.runUntil(() => t.ended.length > 0, GAME_CAP_MS + 5000);
      await settle();
      const end = t.ended[0]!;
      if (end.type !== 'finished') throw new Error('not finished');
      // Nobody cleared anything, so everyone shares first place.
      expect(end.result.placements).toHaveLength(1);
      expect([...end.result.placements[0]!].sort()).toEqual(Array.from({ length: players }, (_, i) => `p${i + 1}`).sort());
      // No crew finished, so no last call: only the clock for the final minute.
      expect(t.hud.banners).not.toContain('Last call');
      expect(t.hud.timers.some((x) => x !== null)).toBe(true);
    }, 60_000);
  }

  it('saves a checkpoint the game can resume from', () => {
    const t = playGame(game, { players: 5, seed: 9 });
    t.go();
    t.run(4000);
    const saved = t.saved()!;
    const u = playGame(game, { players: 5, seed: 1, resume: saved });
    u.go();
    u.run(100);
    expect(u.saved()!.crews).toEqual(saved.crews);
    expect(u.saved()!.elapsed).toBeGreaterThanOrEqual(saved.elapsed);
    for (const id of saved.crews.flat()) expect((u.screen(id) as GamepadScreen).status?.icon).toBe((t.screen(id) as GamepadScreen).status?.icon);
  });

  it('leaves a late joiner out of the crews until the next game', () => {
    const t = playGame(game, { players: 2 });
    t.go();
    t.run(1000);
    t.link.join(player('p3'));
    t.run(500);
    expect(t.saved()!.crews.flat()).not.toContain('p3');
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p2']);
    expect(t.ended).toHaveLength(0);
  });

  it('resumes after a host refresh on the saved level, with the levels cleared kept', () => {
    const resume = saveFor([['p1', 'p2', 'p3']], { levels: [2], cleared: [2], clearedAt: [70_000], elapsed: 140_000, helps: { p1: 3 } });
    const t = playGame(game, { players: 3, resume });
    t.go();
    t.run(100);
    const s = t.saved()!;
    expect(s.levels).toEqual([2]);
    expect(s.cleared).toEqual([2]);
    expect(s.helps['p1']).toBe(3);
    expect(s.elapsed).toBeGreaterThanOrEqual(140_000);
    expect(pad(t, 'p2').status?.pips).toEqual({ filled: 2, total: 5 });
  });

  it('ends at the time cap: a lone crew shares first place', async () => {
    const t = playGame(game, { players: 2, resume: saveFor([['p1', 'p2']], { elapsed: GAME_CAP_MS - 3000, cleared: [1], clearedAt: [50_000], levels: [1] }) });
    t.go();
    await t.runUntil(() => t.ended.length > 0, 10_000);
    await settle();
    const end = t.ended[0]!;
    expect(end.type).toBe('finished');
    if (end.type === 'finished') expect(end.result.placements).toEqual([['p1', 'p2']]);
    expect(t.hud.timers.some((x) => x !== null)).toBe(true);
  });

  it('ends a race a minute after the first crew finishes, ranked by levels and time', async () => {
    const crews = [
      ['p1', 'p2', 'p3', 'p4'],
      ['p5', 'p6', 'p7', 'p8'],
      ['p9', 'p10', 'p11', 'p12'],
    ];
    const resume = saveFor(crews, {
      levels: [5, 2, 2],
      cleared: [5, 2, 2],
      clearedAt: [300_000, 200_000, 150_000],
      elapsed: 310_000,
      lastCallAt: 310_000 - LAST_CALL_MS + 2000,
      helps: { p5: 4, p2: 1 },
      firstHome: { p9: 2 },
    });
    const t = playGame(game, { players: 12, resume });
    t.go();
    t.run(100);
    const done = t.screen('p1') as MessageScreen;
    expect(done.template).toBe('message');
    expect(done.status).toMatchObject({ title: 'Done', place: 1 });
    await t.runUntil(() => t.ended.length > 0, 10_000);
    await settle();
    const end = t.ended[0]!;
    if (end.type !== 'finished') throw new Error('not finished');
    expect(end.result.placements).toEqual([crews[0], crews[2], crews[1]]);
    expect(end.result.awards).toEqual([
      { playerId: 'p5', title: 'Gatekeeper', value: '4' },
      { playerId: 'p9', title: 'First home', value: '2' },
    ]);
  });

  it('resets a crew when more than half of it hold Reset', () => {
    const t = playGame(game, { players: 3 });
    t.go();
    t.run(1700);
    t.link.event('p1', 'reset', { n: 'down' });
    t.link.event('p1', 'reset', { n: 'up', ms: 300 });
    t.run(50);
    expect(pad(t, 'p1').right[1]!.pips).toEqual({ filled: 0, total: 2 });
    t.link.event('p1', 'reset', { n: 'down' });
    t.link.event('p1', 'reset', { n: 'up', ms: RESET_HOLD_MS + 20 });
    t.run(50);
    expect(pad(t, 'p2').right[1]!.pips).toEqual({ filled: 1, total: 2 });
    const before = t.sfx.filter((s) => s === 'whoosh').length;
    t.link.event('p3', 'reset', { n: 'down' });
    t.link.event('p3', 'reset', { n: 'up', ms: RESET_HOLD_MS + 20 });
    t.run(50);
    expect(t.sfx.filter((s) => s === 'whoosh').length).toBe(before + 1);
    expect(pad(t, 'p2').right[1]!.pips).toEqual({ filled: 0, total: 2 });
  });

  it('removes a kicked player at once and plays on without them', () => {
    const t = playGame(game, { players: 3 });
    t.go();
    t.run(1700);
    const color = t.link.players.find((p) => p.id === 'p2')!.avatar.color;
    expect(t.drawn().some((d) => d.color === color)).toBe(true);
    t.link.remove('p2');
    t.run(100);
    expect(t.drawn().some((d) => d.color === color)).toBe(false);
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p3']);
    expect(t.ended).toHaveLength(0);
  });

  it('draws a disconnected player asleep, and awake again when back', () => {
    const t = playGame(game, { players: 2 });
    t.go();
    t.run(1700);
    t.link.disconnect('p1');
    t.run(100);
    expect(t.avatarOf('p1')!.options.expression).toBe('asleep');
    t.link.reconnect('p1');
    t.run(100);
    expect(t.avatarOf('p1')!.options.expression).not.toBe('asleep');
  });
});
