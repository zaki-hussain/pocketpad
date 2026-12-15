import { describe, expect, it } from 'vitest';

import game, { CARD_MS, CLEAR_MS, FIRST_CARD_DELAY_MS, GAME_CAP_MS, LAST_CALL_MS, RESET_HOLD_MS } from '../../client/src/games/colour-gates/host.ts';
import type { Saved } from '../../client/src/games/colour-gates/host.ts';
import { AVATAR_SCALE, layoutFor } from '../../client/src/games/colour-gates/layout.ts';
import { BODY_SIZE, TILE } from '../../client/src/games/_platform-kit/index.ts';
import type { GamepadScreen, MessageScreen } from '../../shared/controller.ts';
import { player } from '../sdk/fakes.ts';
import { playGame, settle } from './harness.ts';

type T = ReturnType<typeof playGame<Saved>>;

const pad = (t: T, id: string): GamepadScreen => t.screen(id) as GamepadScreen;

/** From GO until the crew can move: the first card waits for the platform's GO, then plays. */
const FIRST_PLAY_MS = FIRST_CARD_DELAY_MS + CARD_MS + 100;

/** Walks a player to a column through their phone, pressing Jump when they stop short. */
async function walk(t: T, id: string, col: number, limitMs = 20_000): Promise<void> {
  // Avatars are drawn in world units, centred on their body.
  const colOf = (): number => t.avatarOf(id)!.x / TILE - 0.5;
  let last = colOf();
  let still = 0;
  await t.runUntil(() => {
    const at = colOf();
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
  }, limitMs);
}

/** As walk, but gives up after `limitMs`; true if they got there. */
async function tryWalk(t: T, id: string, col: number, limitMs: number): Promise<boolean> {
  try {
    await walk(t, id, col, limitMs);
    return true;
  } catch {
    t.link.axis(id, 'move', 0, 0);
    return false;
  }
}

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
    t.run(FIRST_PLAY_MS);
    await walk(t, 'p2', 5);
    await walk(t, 'p1', 15);
    await walk(t, 'p2', 19);
    await walk(t, 'p1', 20);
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
    t.run(FIRST_PLAY_MS);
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
    t.run(FIRST_PLAY_MS);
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
    t.run(FIRST_PLAY_MS);
    t.link.disconnect('p1');
    t.run(100);
    expect(t.avatarOf('p1')!.options.expression).toBe('asleep');
    t.link.reconnect('p1');
    t.run(100);
    expect(t.avatarOf('p1')!.options.expression).not.toBe('asleep');
  });

  it('keeps the crew still until the first card has played after GO', () => {
    const t = playGame(game, { players: 2 });
    t.go();
    const x0 = t.avatarOf('p1')!.x;
    t.link.axis('p1', 'move', 1, 0);
    t.run(FIRST_CARD_DELAY_MS + CARD_MS - 100);
    expect(t.avatarOf('p1')!.x).toBeCloseTo(x0, 5);
    t.run(400);
    expect(t.avatarOf('p1')!.x).toBeGreaterThan(x0 + TILE / 2);
  });

  it('saves the next level in the pause after a clear, so a refresh neither replays nor skips one', async () => {
    const t = playGame(game, { players: 2 });
    t.go();
    t.run(FIRST_PLAY_MS);
    await walk(t, 'p2', 5);
    await walk(t, 'p1', 15);
    await walk(t, 'p2', 19);
    await walk(t, 'p1', 20);
    await t.runUntil(() => t.saved()!.cleared[0] === 1, 5000);
    t.run(500); // inside the pause
    const during = JSON.parse(JSON.stringify(t.saved())) as Saved;
    expect(during.levels).toEqual([1]);
    expect(during.cleared).toEqual([1]);
    // The game itself goes on to the same level.
    t.run(CLEAR_MS);
    expect(t.saved()!.levels).toEqual([1]);
    expect(t.saved()!.cleared).toEqual([1]);
    // A refresh in the pause starts on level 2 with one cleared, and saves just that.
    const u = playGame(game, { players: 2, resume: during });
    u.go();
    u.run(300);
    expect(u.saved()!.levels).toEqual([1]);
    expect(u.saved()!.cleared).toEqual([1]);
    expect(pad(u, 'p1').status?.pips).toEqual({ filled: 1, total: 5 });
    expect(u.hud.scores.at(-1)!.map((e) => e.value)).toEqual([1, 1]);
  });

  it('treats a player already disconnected at a host refresh as asleep', () => {
    const resume = saveFor([['p1', 'p2', 'p3', 'p4']], { elapsed: 30_000 });
    const t = playGame(game, { players: [player('p1'), player('p2'), player('p3'), player('p4', { connected: false })], resume });
    t.go();
    t.run(FIRST_PLAY_MS);
    // Three awake: two votes reset, as when p4 drops during play.
    expect(pad(t, 'p1').right[1]!.pips).toEqual({ filled: 0, total: 2 });
    expect(t.avatarOf('p4')!.options.expression).toBe('asleep');
    t.link.reconnect('p4');
    t.run(100);
    expect(pad(t, 'p1').right[1]!.pips).toEqual({ filled: 0, total: 3 });
  });

  // The way one player alone would finish each level if the rest of the crew
  // counted for nothing (from the scripted solves): straight to the exit, or
  // up the lift by its rider.
  const ALONE: readonly (readonly [number, number])[][] = [
    [[20, 0]],
    [[2, 1900], [7, 0]],
    [[21, 1600], [17, 0]],
    [[7, 0]],
    [[3, 1500], [1, 1200], [5, 1200], [11, 0]],
  ];

  // Phones down are not a way through: a sleeper keeps their colour, so the
  // crew waits for them (the host can kick a sleeper who never comes back).
  for (const size of [2, 3, 4]) {
    it(`does not let one player finish any level while the rest of a crew of ${size} sleeps`, async () => {
      for (let level = 0; level < 5; level += 1) {
        const crew = ['p1', 'p2', 'p3', 'p4'].slice(0, size);
        const t = playGame(game, { players: size, resume: saveFor([crew], { levels: [level], cleared: [level], clearedAt: [level ? 10_000 : -1], elapsed: 20_000 }) });
        t.go();
        t.run(FIRST_PLAY_MS);
        for (const id of crew.slice(1)) t.link.disconnect(id);
        t.run(15_100);
        const plan = size === 4 && level === 0 ? [[21, 0] as const] : ALONE[level]!;
        for (const [col, wait] of plan) {
          await tryWalk(t, 'p1', col, 6000);
          t.run(wait);
        }
        t.run(3000);
        expect(t.ended.length, `level ${level + 1}, crew of ${size}: the game ended`).toBe(0);
        expect(t.saved()?.cleared[0], `level ${level + 1}, crew of ${size}`).toBe(level);
        expect(t.saved()?.levels[0]).toBe(level);
      }
    }, 120_000);
  }

  it('gives a sleeper their part back when they wake', async () => {
    const t = playGame(game, { players: 2 });
    t.go();
    t.run(FIRST_PLAY_MS);
    t.link.disconnect('p2');
    t.run(20_000);
    expect(await tryWalk(t, 'p1', 15, 4000)).toBe(false);
    t.link.reconnect('p2');
    t.run(100);
    // Leapfrog for 2, as scripted: p2 holds the way for p1, then p1 for p2.
    await walk(t, 'p2', 5);
    await walk(t, 'p1', 15);
    await walk(t, 'p2', 19);
    await walk(t, 'p1', 20);
    await t.runUntil(() => t.saved()!.cleared[0] === 1, 5000);
  }, 60_000);

  // A crew can be left short, or with one player, by kicks or leaves in a
  // race. The missing colours go neutral; the way out may be up a lift tied
  // to a plate nobody left can press, which now rises under a rider.
  it('lets a player left alone by a kick in a race finish Lift', async () => {
    const crews = [
      ['p1', 'p2', 'p3'],
      ['p4', 'p5'],
    ];
    const t = playGame(game, { players: 5, resume: saveFor(crews, { levels: [1, 1], cleared: [1, 1], clearedAt: [10_000, 11_000], elapsed: 20_000 }) });
    t.go();
    t.run(FIRST_PLAY_MS);
    t.link.remove('p5');
    t.run(100);
    await walk(t, 'p4', 14);
    t.run(2500);
    await walk(t, 'p4', 7);
    await t.runUntil(() => t.saved()!.cleared[1] === 2, 5000);
  }, 30_000);

  it('lets a crew of three left two by a kick finish Trapdoors', async () => {
    const crews = [
      ['p1', 'p2', 'p3'],
      ['p4', 'p5'],
    ];
    const t = playGame(game, { players: 5, resume: saveFor(crews, { levels: [2, 2], cleared: [2, 2], clearedAt: [10_000, 11_000], elapsed: 20_000 }) });
    t.go();
    t.run(FIRST_PLAY_MS);
    t.link.remove('p2');
    t.run(100);
    // p2's floor stands open, so p1 drops into the hall too; p1's plate is up
    // above, out of anyone's reach, so the lift rises under its rider.
    await walk(t, 'p1', 21);
    t.run(2500);
    await walk(t, 'p1', 17);
    t.run(2500);
    await walk(t, 'p3', 21);
    t.run(2500);
    await walk(t, 'p3', 18);
    await t.runUntil(() => t.saved()!.cleared[0] === 3, 5000);
  }, 30_000);

  it('lets a player left alone by a kick in a race finish Trapdoors', async () => {
    const crews = [
      ['p1', 'p2', 'p3'],
      ['p4', 'p5'],
    ];
    const t = playGame(game, { players: 5, resume: saveFor(crews, { levels: [2, 2], cleared: [2, 2], clearedAt: [10_000, 11_000], elapsed: 20_000 }) });
    t.go();
    t.run(FIRST_PLAY_MS);
    t.link.remove('p5');
    t.run(100);
    // p5's floor stands open: p4 drops into the hall, rides the lift up and walks to the exit.
    await walk(t, 'p4', 21);
    t.run(2500);
    await walk(t, 'p4', 17);
    await t.runUntil(() => t.saved()!.cleared[1] === 3, 5000);
  }, 30_000);
});
