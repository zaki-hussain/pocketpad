// Magnet Mates as a whole game, on the real session with fake phones: the
// controllers it sends, flips, teams, the level clock, whole games at the
// smallest and largest counts, checkpoints and resumes, kicks, sleepers and the
// reset vote.

import { describe, expect, it } from 'vitest';

import { parseLevel } from '../../client/src/games/_platform-kit/index.ts';
import game from '../../client/src/games/magnet-mates/host.ts';
import type { Saved } from '../../client/src/games/magnet-mates/host.ts';
import { LEVELS, LEVEL_COUNT, TILES } from '../../client/src/games/magnet-mates/levels.ts';
import { CLEARED_MS, LAST_CALL_MS, LEVEL_CARD_MS, LEVEL_MS, RESET_HOLD_MS, SAVE_EVERY_MS } from '../../client/src/games/magnet-mates/tuning.ts';
import type { ButtonPart, GamepadScreen, MessageScreen } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

/** The kit's core is merged: its levels parse. Until then these tests wait. */
const kitReady = (() => {
  try {
    parseLevel(LEVELS[0]!, TILES);
    return true;
  } catch {
    return false;
  }
})();

const button = (screen: unknown, id: string): ButtonPart | undefined => (screen as GamepadScreen | null)?.right?.find((b) => b.id === id);

describe.skipIf(!kitReady)('Magnet Mates', () => {
  it('gives every player a gamepad before GO, with poles alternating along the team', () => {
    const t = playGame(game, { players: 4 });
    const labels = ['p1', 'p2', 'p3', 'p4'].map((id) => {
      const s = t.screen(id) as GamepadScreen;
      expect(s.template).toBe('gamepad');
      expect(s.left).toMatchObject({ type: 'joystick', id: 'move' });
      expect(s.right.map((b) => b.id)).toEqual(['pole', 'reset']);
      return s.right[0]!.label;
    });
    expect(labels.filter((l) => l === 'Plus')).toHaveLength(2);
    expect(labels.filter((l) => l === 'Minus')).toHaveLength(2);
  });

  it('flips a pole from the phone once the level is under way', () => {
    const t = playGame(game, { players: 2 });
    t.go();
    t.run(LEVEL_CARD_MS + 100);
    const before = button(t.screen('p1'), 'pole')!.label;
    t.link.event('p1', 'pole', { n: 'down' });
    t.run(50);
    const after = button(t.screen('p1'), 'pole')!;
    expect(after.label).not.toBe(before);
    expect(after.variant).toBe(after.label === 'Plus' ? 'primary' : 'secondary');
    expect(t.sfx).toContain('select');
  });

  it('splits bigger groups into racing teams of two to four', () => {
    for (const [n, sizes] of [
      [2, [2]],
      [4, [4]],
      [5, [3, 2]],
      [8, [4, 4]],
      [12, [4, 4, 4]],
    ] as const) {
      const t = playGame(game, { players: n });
      t.go();
      const saved = t.saved() as Saved;
      expect(saved.teams.map((team) => team.members.length).sort((a, b) => b - a)).toEqual([...sizes]);
      expect(new Set(saved.teams.flatMap((team) => team.members)).size).toBe(n);
    }
  });

  it('moves a team on when the level clock runs out', () => {
    const t = playGame(game, { players: 2 });
    t.go();
    t.run(LEVEL_CARD_MS + LEVEL_MS + 100);
    expect((t.screen('p1') as MessageScreen).status.title).toBe('Time');
    expect(t.sfx).toContain('timer-end');
    t.run(CLEARED_MS + 100);
    expect((t.screen('p1') as GamepadScreen).template).toBe('gamepad');
    expect((t.saved() as Saved).teams[0]!.level).toBe(1);
  });

  it('checkpoints during a level, and as soon as a level is left', () => {
    const t = playGame(game, { players: 2 });
    t.go();
    t.run(LEVEL_CARD_MS + SAVE_EVERY_MS + 500);
    expect((t.saved() as Saved).elapsed).toBeGreaterThanOrEqual(SAVE_EVERY_MS);
    t.run(LEVEL_MS - SAVE_EVERY_MS + 100);
    // On the Time card, before the next level begins: a refresh now starts level 2.
    expect((t.screen('p1') as MessageScreen).status.title).toBe('Time');
    expect((t.saved() as Saved).teams[0]!.level).toBe(1);
  });

  it('gives a race down to one team the shared clock', () => {
    const t = playGame(game, { players: 5 });
    t.go();
    t.run(LEVEL_CARD_MS + 200);
    expect(t.hud.timers.at(-1) ?? null).toBeNull();
    const pair = (t.saved() as Saved).teams.find((team) => team.members.length === 2)!;
    t.link.remove(pair.members[0]!);
    t.run(50);
    expect((t.saved() as Saved).teams).toHaveLength(1);
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: LEVEL_MS });
  });

  for (const n of [2, 12]) {
    it(`plays a whole game with ${n} players and ends with placements`, async () => {
      const t = playGame(game, { players: n });
      t.go();
      await t.runUntil(() => t.ended.length > 0, LEVEL_COUNT * (LEVEL_CARD_MS + LEVEL_MS + CLEARED_MS) + 10_000);
      await settle();
      const outcome = t.ended[0]!;
      expect(outcome.type).toBe('finished');
      if (outcome.type !== 'finished') return;
      // Nobody cleared anything: every team shares first.
      expect(outcome.result.placements).toHaveLength(1);
      expect(outcome.result.placements[0]!.sort()).toEqual(Array.from({ length: n }, (_, i) => `p${i + 1}`).sort());
      expect(outcome.result.awards ?? []).toEqual([]);
    }, 120_000);
  }

  it('saves a checkpoint at GO and resumes at the saved level with the score kept', () => {
    const t = playGame(game, { players: 3 });
    t.go();
    const saved = t.saved() as Saved;
    expect(saved.teams).toHaveLength(1);
    expect(saved.teams[0]!.level).toBe(0);

    const resume: Saved = {
      teams: [{ members: ['p1', 'p2', 'p3'], level: 3, cleared: [true, true, false, false, false, false], lastClearAt: 50_000 }],
      stats: {
        p1: { launches: 2, tows: 0, flips: 9, levels: 2, lastClearAt: 50_000 },
        p2: { launches: 0, tows: 1, flips: 4, levels: 2, lastClearAt: 50_000 },
        p3: { launches: 0, tows: 0, flips: 0, levels: 2, lastClearAt: 50_000 },
      },
      elapsed: 200_000,
      lastCallEndsAt: null,
    };
    const r = playGame(game, { players: 3, resume });
    r.go();
    const again = r.saved() as Saved;
    expect(again.teams[0]!.level).toBe(3);
    expect(again.teams[0]!.cleared.filter(Boolean)).toHaveLength(2);
    expect(again.stats.p1!.launches).toBe(2);
    expect(again.elapsed).toBeGreaterThanOrEqual(200_000);
    expect(r.hud.scores.at(-1)!.map((s) => s.value)).toEqual([2, 2, 2]);
    const status = (r.screen('p1') as GamepadScreen).status!;
    expect(status.pips).toEqual({ filled: 2, total: LEVEL_COUNT });
  });

  it('gives the rest a last call when the first team is through, then ranks teams by levels cleared', async () => {
    const resume: Saved = {
      teams: [
        { members: ['p1', 'p2', 'p3'], level: LEVEL_COUNT - 1, cleared: [true, true, true, true, true, false], lastClearAt: 90_000 },
        { members: ['p4', 'p5'], level: 1, cleared: [true, false, false, false, false, false], lastClearAt: 60_000 },
      ],
      stats: {},
      elapsed: 100_000,
      lastCallEndsAt: null,
    };
    const t = playGame(game, { players: 5, resume });
    t.go();
    // The first team runs out of time on the last level: through, with five cleared.
    t.run(LEVEL_CARD_MS + LEVEL_MS + CLEARED_MS + 200);
    expect((t.screen('p1') as MessageScreen).status).toMatchObject({ icon: 'trophy', title: 'Done' });
    expect(t.hud.banners).toContain('Last call');
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: LAST_CALL_MS });
    expect((t.saved() as Saved).lastCallEndsAt).not.toBeNull();
    expect((t.screen('p4') as GamepadScreen).template).toBe('gamepad');
    await t.runUntil(() => t.ended.length > 0, LAST_CALL_MS + 5000);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([
      ['p1', 'p2', 'p3'],
      ['p4', 'p5'],
    ]);
  });

  it('gives no last call when the teams are through together', async () => {
    const team = (members: string[]) => ({ members, level: LEVEL_COUNT - 1, cleared: [true, false, false, false, false, false], lastClearAt: 50_000 });
    const resume: Saved = { teams: [team(['p1', 'p2', 'p3']), team(['p4', 'p5'])], stats: {}, elapsed: 100_000, lastCallEndsAt: null };
    const t = playGame(game, { players: 5, resume });
    t.go();
    await t.runUntil(() => t.ended.length > 0, LEVEL_CARD_MS + LEVEL_MS + 3 * CLEARED_MS);
    await settle();
    expect(t.hud.banners).not.toContain('Last call');
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toHaveLength(1);
  });

  it('takes a kicked player out at once', () => {
    const t = playGame(game, { players: 3 });
    t.go();
    t.run(LEVEL_CARD_MS + 200);
    expect(t.avatarOf('p3')).toBeDefined();
    t.link.remove('p3');
    t.run(50);
    expect(t.avatarOf('p3')).toBeUndefined();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p2']);
  });

  it('moves a lone player into another team when their mate is kicked in a race', () => {
    const t = playGame(game, { players: 5 });
    t.go();
    const teams = (t.saved() as Saved).teams;
    const pair = teams.find((team) => team.members.length === 2)!;
    const [gone, lone] = pair.members as [string, string];
    t.link.remove(gone);
    t.run(LEVEL_CARD_MS + LEVEL_MS + CLEARED_MS + 200);
    const after = (t.saved() as Saved).teams;
    expect(after).toHaveLength(1);
    expect(after[0]!.members).toContain(lone);
    expect(after[0]!.members).toHaveLength(4);
    expect((t.screen(lone) as GamepadScreen).template).toBe('gamepad');
  });

  it('never makes a team of five: a lone player waits, and two waiting make a team', () => {
    const team = (members: string[]) => ({ members, level: 1, cleared: [true, false, false, false, false, false], lastClearAt: 30_000 });
    const resume: Saved = {
      teams: [team(['p1', 'p2', 'p3', 'p4']), team(['p5', 'p6', 'p7', 'p8']), team(['p9', 'p10', 'p11', 'p12'])],
      stats: {},
      elapsed: 50_000,
      lastCallEndsAt: null,
    };
    const t = playGame(game, { players: 12, resume });
    t.go();
    t.run(LEVEL_CARD_MS + 200);
    for (const id of ['p1', 'p2', 'p3']) t.link.remove(id);
    t.run(50);
    let saved = t.saved() as Saved;
    expect(saved.teams.map((x) => x.members.length)).toEqual([4, 4]);
    expect(saved.waiting).toEqual([{ id: 'p4', level: 1 }]);
    expect((t.screen('p4') as MessageScreen).status).toMatchObject({ icon: 'zzz', title: 'Wait' });
    // The teams play on, full: p4 still waits after their next level starts.
    t.run(LEVEL_MS + CLEARED_MS + 200);
    expect((t.saved() as Saved).waiting).toEqual([{ id: 'p4', level: 1 }]);
    for (const id of ['p5', 'p6', 'p7']) t.link.remove(id);
    t.run(50);
    saved = t.saved() as Saved;
    expect(saved.waiting).toEqual([]);
    expect(saved.teams.map((x) => x.members.slice().sort())).toEqual([
      ['p10', 'p11', 'p12', 'p9'],
      ['p4', 'p8'],
    ]);
    expect((t.screen('p4') as GamepadScreen).template).toBe('gamepad');
    // Each keeps their own record: one level each.
    expect(t.hud.scores.at(-1)!.map((x) => x.value)).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it('gives a lone player no share of the place of a team that is through', async () => {
    const resume: Saved = {
      teams: [
        { members: ['p1', 'p2', 'p3'], level: LEVEL_COUNT, cleared: Array.from({ length: LEVEL_COUNT }, () => true), lastClearAt: 90_000 },
        { members: ['p4', 'p5'], level: 2, cleared: [true, true, false, false, false, false], lastClearAt: 60_000 },
      ],
      stats: {},
      elapsed: 100_000,
      lastCallEndsAt: 150_000,
    };
    const t = playGame(game, { players: 5, resume });
    t.go();
    t.run(LEVEL_CARD_MS + 200);
    t.link.remove('p5');
    t.run(50);
    expect((t.saved() as Saved).teams.map((x) => x.members)).toEqual([['p1', 'p2', 'p3']]);
    expect((t.screen('p4') as MessageScreen).status).toMatchObject({ title: 'Wait' });
    await t.runUntil(() => t.ended.length > 0, LAST_CALL_MS + 5000);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([['p1', 'p2', 'p3'], ['p4']]);
  });

  it('still shows a team through before a refresh: its faces over its Done card', () => {
    const resume: Saved = {
      teams: [
        { members: ['p1', 'p2', 'p3'], level: LEVEL_COUNT, cleared: Array.from({ length: LEVEL_COUNT }, () => true), lastClearAt: 90_000 },
        { members: ['p4', 'p5'], level: 2, cleared: [true, true, false, false, false, false], lastClearAt: 60_000 },
      ],
      stats: {},
      elapsed: 100_000,
      lastCallEndsAt: 150_000,
    };
    const t = playGame(game, { players: 5, resume });
    t.go();
    t.run(LEVEL_CARD_MS + 200);
    for (const id of ['p1', 'p2', 'p3', 'p4', 'p5']) expect(t.avatarOf(id), id).toBeDefined();
    expect((t.screen('p1') as MessageScreen).status).toMatchObject({ icon: 'trophy', title: 'Done' });
  });

  it('puts the last call clock back no more than a second after a refresh', () => {
    const resume: Saved = {
      teams: [
        { members: ['p1', 'p2', 'p3'], level: LEVEL_COUNT, cleared: Array.from({ length: LEVEL_COUNT }, () => true), lastClearAt: 90_000 },
        { members: ['p4', 'p5'], level: 2, cleared: [true, true, false, false, false, false], lastClearAt: 60_000 },
      ],
      stats: {},
      elapsed: 100_000,
      lastCallEndsAt: 150_000,
    };
    const t = playGame(game, { players: 5, resume });
    t.go();
    t.run(7300);
    const saved = t.saved() as Saved;
    expect(saved.lastCallEndsAt).toBe(150_000);
    expect(saved.elapsed).toBeGreaterThan(100_000 + 7300 - 1100);
  });

  it('draws a disconnected player asleep, and awake again on return', () => {
    const t = playGame(game, { players: 2 });
    t.go();
    t.run(LEVEL_CARD_MS + 200);
    t.link.disconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')?.options.expression).toBe('asleep');
    t.link.reconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')?.options.expression).not.toBe('asleep');
  });

  it('starts the level over when the whole team holds Reset', () => {
    const t = playGame(game, { players: 2 });
    t.go();
    t.run(LEVEL_CARD_MS + 200);
    t.link.event('p1', 'reset', { n: 'down' });
    t.link.event('p1', 'reset', { n: 'up', ms: RESET_HOLD_MS });
    t.run(50);
    expect(button(t.screen('p2'), 'reset')!.pips).toEqual({ filled: 1, total: 2 });
    expect(t.sfx).not.toContain('whoosh');
    t.link.event('p2', 'reset', { n: 'down' });
    t.link.event('p2', 'reset', { n: 'up', ms: RESET_HOLD_MS });
    t.run(50);
    expect(t.sfx).toContain('whoosh');
    expect(button(t.screen('p2'), 'reset')!.pips).toBeUndefined();
  });

  it("doesn't count a sleeper for the reset: a drop can carry the vote", () => {
    const t = playGame(game, { players: 4 });
    t.go();
    t.run(LEVEL_CARD_MS + 200);
    for (const id of ['p1', 'p2']) {
      t.link.event(id, 'reset', { n: 'down' });
      t.link.event(id, 'reset', { n: 'up', ms: RESET_HOLD_MS });
    }
    t.run(50);
    expect(button(t.screen('p3'), 'reset')!.pips).toEqual({ filled: 2, total: 3 });
    expect(t.sfx).not.toContain('whoosh');
    // p4 drops: three awake need two, and two have voted.
    t.link.disconnect('p4');
    t.run(50);
    expect(t.sfx).toContain('whoosh');
    expect(button(t.screen('p3'), 'reset')!.pips).toBeUndefined();
  });

  it('ignores a Reset that was only tapped', () => {
    const t = playGame(game, { players: 2 });
    t.go();
    t.run(LEVEL_CARD_MS + 200);
    t.link.event('p1', 'reset', { n: 'up', ms: 120 });
    t.run(50);
    expect(button(t.screen('p1'), 'reset')!.pips).toBeUndefined();
  });
});
