// Rope Pals on the platform: phones, crews, the level clock, points and
// placements, checkpoints and resuming, kicks and sleepers.

import { afterEach, describe, expect, it } from 'vitest';

import { BODY_SIZE, PLAY_AREA, playArea } from '../../client/src/games/_platform-kit/index.ts';
import game, { layoutFor } from '../../client/src/games/rope-pals/host.ts';
import type { Saved } from '../../client/src/games/rope-pals/host.ts';
import { AVATAR_SIZE, LEVEL_MS, MIN_AVATAR_PX, SAVE_EVERY_MS } from '../../client/src/games/rope-pals/tuning.ts';
import type { GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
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

const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const status = (t: Play, id: string): StatusPanelPart => {
  const screen = t.screen(id)!;
  return screen.template === 'gamepad' ? screen.status! : (screen as MessageScreen).status;
};

/** A checkpoint to resume from: level `level` of the game, crews as given, nobody up yet. */
function saved(crews: string[][], more: Partial<Saved> = {}): Saved {
  return {
    level: 0,
    solo: crews.length === 1,
    crews,
    camps: crews.map(() => -1),
    up: crews.map(() => null),
    leftMs: LEVEL_MS,
    hurry: false,
    tallies: {},
    ...more,
  };
}

/**
 * Sizes on the TV as the game draws: each avatar's size times the canvas scale
 * in force (the camera's zoom), biggest per player, and each name tag's text
 * (the shared tag's text is 28 px at scale 1).
 */
function measure(t: Play): { avatars: Map<string, number>; tags: number[] } {
  const g = t.stage.g as unknown as Record<string, unknown>;
  let k = 1;
  const stack: number[] = [];
  g.save = () => void stack.push(k);
  g.restore = () => void (k = stack.pop() ?? 1);
  g.scale = (sx: number) => void (k *= sx);
  g.setTransform = (a?: unknown) => void (k = typeof a === 'number' ? a : 1);
  g.resetTransform = () => void (k = 1);
  const avatars = new Map<string, number>();
  const tags: number[] = [];
  const ctx = t.ctx as { drawAvatar: Play['ctx']['drawAvatar']; hud: { nameTag: Play['ctx']['hud']['nameTag'] } };
  const draw = ctx.drawAvatar;
  ctx.drawAvatar = (g2, player, x, y, size, options) => {
    avatars.set(player.id, Math.max(avatars.get(player.id) ?? 0, size * k));
    draw(g2, player, x, y, size, options);
  };
  const tag = ctx.hud.nameTag;
  ctx.hud.nameTag = (g2, player, x, y, options) => {
    tags.push(28 * (options?.scale ?? 1) * k);
    tag(g2, player, x, y, options);
  };
  return { avatars, tags };
}

describe('Rope Pals', () => {
  it('gives every phone a stick, Grab and Reset, and the level count', () => {
    const t = start({ players: 2 });
    for (const id of ['p1', 'p2']) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move' });
      expect(screen.right.map((b) => b.id)).toEqual(['grab', 'reset']);
      expect(screen.status).toMatchObject({ score: 0, pips: { filled: 1, total: 6 } });
    }
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: LEVEL_MS });
    expect(t.hud.scores.at(-1)).toEqual([
      { playerId: 'p1', value: 0, out: false },
      { playerId: 'p2', value: 0, out: false },
    ]);
  });

  it('ties 2 to 4 players as one crew, and splits 5 to 12 into even crews', () => {
    const sizes = (n: number): number[] => start({ players: n }).saved()!.crews.map((c) => c.length);
    expect(sizes(2)).toEqual([2]);
    expect(sizes(4)).toEqual([4]);
    expect(sizes(5)).toEqual([3, 2]);
    expect(sizes(7)).toEqual([4, 3]);
    expect(sizes(10)).toEqual([4, 3, 3]);
    expect(sizes(12)).toEqual([4, 4, 4]);
    // Every player is in exactly one crew.
    expect(start({ players: 12 }).saved()!.crews.flat().sort()).toEqual(ids(12).sort());
  });

  it('draws every avatar at least 56 px tall on the TV, and name tags with 20 px text, at every crew count', () => {
    for (const n of [2, 4, 5, 8, 9, 12]) {
      const t = start({ players: n });
      const seen = measure(t);
      t.run(100);
      for (const id of ids(n)) {
        // The biggest drawing of each player is in its column (the race bar's faces are small on purpose).
        expect(seen.avatars.get(id), `${n} players: ${id}`).toBeGreaterThanOrEqual(56);
      }
      // Three columns: the camera zooms in just enough (64.8 world units at 0.864), so this measures the zoom.
      if (n >= 9) expect(Math.max(...seen.avatars.values())).toBeLessThan(57);
      expect(seen.tags.length, `${n} players`).toBeGreaterThan(0);
      expect(Math.min(...seen.tags), `${n} players`).toBeGreaterThanOrEqual(20);
    }
  });

  it('runs a whole game of one crew to the end: everyone shares first place', async () => {
    const t = start({ players: 2, options: { levels: 3 } });
    await t.runUntil(() => t.ended.length > 0, 3 * (LEVEL_MS + 10_000));
    expect(t.hud.interstitials).toEqual(['Level 2', 'Level 3']);
    expect(t.sfx).toContain('round-end');
    expect(t.ended[0]).toMatchObject({ type: 'finished', result: { placements: [['p1', 'p2']] } });
    // Phones at the end of a level that wasn't climbed say Time.
    expect(status(t, 'p1')).toMatchObject({ title: 'Time' });
  });

  it('scores a three-crew race 3, 2 and 1 in the order crews got up, and places by points', async () => {
    const crews = [
      ['p1', 'p2', 'p3', 'p4'],
      ['p5', 'p6', 'p7', 'p8'],
      ['p9', 'p10', 'p11', 'p12'],
    ];
    // The last level, with crew 3 already up and crew 1 up after it; crew 2 is still climbing.
    const resume = saved(crews, { level: 2, up: [40_000, null, 20_000], hurry: true, leftMs: 5_000 });
    const t = start({ players: 12, options: { levels: 3 }, resume });
    // Those up already see Top on their phones.
    expect(status(t, 'p9')).toMatchObject({ title: 'Top', place: 1 });
    expect(status(t, 'p1')).toMatchObject({ title: 'Top', place: 2 });
    expect((t.screen('p5') as GamepadScreen).template).toBe('gamepad');
    await t.runUntil(() => t.ended.length > 0, 20_000);
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    const groups = outcome.type === 'finished' ? outcome.result.placements : [];
    expect(groups).toEqual([crews[2]!, crews[0]!, crews[1]!].map((c) => [...c].sort((a, b) => ids(12).indexOf(a) - ids(12).indexOf(b))));
  });

  it('ends the level at once when every crew is up', () => {
    const crews = [
      ['p1', 'p2'],
      ['p3', 'p4'],
    ];
    const one = start({ players: 4, resume: saved(crews, { up: [10_000, null] }) });
    one.run(500);
    expect(one.sfx).not.toContain('round-end');
    const both = start({ players: 4, resume: saved(crews, { up: [10_000, 12_000] }) });
    both.run(100);
    expect(both.sfx).toContain('round-end');
  });

  it('checkpoints at the start of a level and resumes with the clock where it was', () => {
    const t = start({ players: 3 });
    t.run(1000);
    const first = t.saved()!;
    expect(first.level).toBe(0);
    expect(first.crews).toHaveLength(1);
    expect(first.camps).toEqual([-1]);
    expect(first.leftMs).toBeGreaterThan(LEVEL_MS - 1000);

    const again = start({ players: 3, resume: { ...first, level: 1, leftMs: 50_000, camps: [0] } });
    const timer = again.hud.timers.at(-1)!;
    expect(timer.endsAt - again.ctx.time.now()).toBeCloseTo(50_000, -2);
    expect(again.saved()!.level).toBe(1);
    expect(again.saved()!.camps).toEqual([0]);
    expect(status(again, 'p1')).toMatchObject({ pips: { filled: 2, total: 6 } });
  });

  it('saves the next level as soon as a level ends, so a refresh in the break neither repeats nor loses it', async () => {
    // One crew, up 10 s in: three stars, and the level ends at once.
    const t = start({ players: 2, options: { levels: 3 }, resume: saved([['p1', 'p2']], { up: [10_000] }) });
    t.run(100);
    expect(t.sfx).toContain('round-end');
    const inBreak = t.saved()!;
    expect(inBreak).toMatchObject({ level: 1, camps: [-1], up: [null], leftMs: LEVEL_MS, hurry: false });
    expect(inBreak.tallies.p1).toMatchObject({ points: 3, timeMs: 10_000 });
    // Refreshed then: the next level, points kept.
    const again = start({ players: 2, options: { levels: 3 }, resume: inBreak });
    again.run(100);
    expect(again.saved()!.level).toBe(1);
    expect(status(again, 'p1')).toMatchObject({ score: 3, pips: { filled: 2, total: 3 } });
    expect(again.sfx).not.toContain('round-end');
  });

  it('goes straight to the results after a refresh in the break after the last level', async () => {
    const tallies = { p1: { points: 5, timeMs: 200_000, catches: 1, anchorMs: 0, climbed: 0 }, p2: { points: 5, timeMs: 200_000, catches: 0, anchorMs: 0, climbed: 0 } };
    const t = start({ players: 2, options: { levels: 3 }, resume: saved([['p1', 'p2']], { level: 3, tallies }) });
    await t.runUntil(() => t.ended.length > 0, 2_000);
    expect(t.ended[0]).toMatchObject({ type: 'finished', result: { placements: [['p1', 'p2']], awards: [{ playerId: 'p1', title: 'Safe hands' }] } });
  });

  it('counts climb times from the level start after a refresh in the hurry', () => {
    const crews = [
      ['p1', 'p2'],
      ['p3', 'p4'],
    ];
    // Crew 1 up 30 s in; crew 2 on the 30 s hurry clock with 20 s of it left: 40 s into the level.
    const t = start({ players: 4, resume: saved(crews, { up: [30_000, null], hurry: true, leftMs: 20_000, elapsedMs: 40_000 }) });
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: 30_000 });
    t.run(10_500);
    // elapsedMs is the very reckoning a crew's climb time is taken from (now minus the level's start).
    const s = t.saved()!;
    expect(s.elapsedMs).toBeGreaterThanOrEqual(50_000);
    expect(s.elapsedMs).toBeLessThan(51_000);
    expect(s.leftMs).toBeGreaterThan(9_000);
    expect(s.leftMs).toBeLessThanOrEqual(10_000);
    // Out of time at 60 s: crew 1 keeps its 30 s, crew 2 counts the whole level.
    t.run(10_000);
    expect(t.sfx).toContain('round-end');
    expect(t.saved()!.tallies.p1).toMatchObject({ timeMs: 30_000, points: 3 });
    expect(t.saved()!.tallies.p3).toMatchObject({ timeMs: LEVEL_MS, points: 0 });
  });

  it('stands every copy still once a level ends: nobody drops while the phones say Time', () => {
    const t = start({ players: 2, resume: saved([['p1', 'p2']], { leftMs: 1_000, elapsedMs: LEVEL_MS - 1_000 }) });
    t.run(850);
    // A hop just before the clock runs out: in the air when the level ends.
    t.link.axis('p2', 'move', 0, -1);
    t.run(200);
    t.link.axis('p2', 'move', 0, 0);
    expect(t.sfx).toContain('round-end');
    const sounds = t.sfx.length;
    const before = { ...t.avatarOf('p2')! };
    t.run(1_500);
    const after = t.avatarOf('p2')!;
    expect(after.y).toBe(before.y);
    expect(after.x).toBe(before.x);
    expect(t.sfx.slice(sounds)).toEqual([]);
  });

  it('keeps every copy and its number after a refresh mid-level, even one a kick emptied', () => {
    // Crew 2 lost one of its two to a kick before the refresh.
    const crews = [['p1', 'p2'], ['p3'], ['p4', 'p5']];
    const t = start({ players: 5, resume: saved(crews, { leftMs: 60_000, elapsedMs: 60_000 }) });
    expect(t.saved()!.crews).toEqual([['p1', 'p2'], [], ['p4', 'p5']]);
    expect(status(t, 'p3')).toMatchObject({ title: 'Wait' });
    expect((t.screen('p4') as GamepadScreen).template).toBe('gamepad');
  });

  it('checkpoints every 10 s mid-level, so a refresh keeps the clock about right', () => {
    const t = start({ players: 2 });
    t.run(2.5 * SAVE_EVERY_MS);
    expect(t.saved()!.leftMs).toBeLessThanOrEqual(LEVEL_MS - 2 * SAVE_EVERY_MS);
    expect(t.saved()!.leftMs).toBeGreaterThan(LEVEL_MS - 2.5 * SAVE_EVERY_MS);
  });

  it('deals a player who was waiting into a crew when a level starts fresh, but not mid-level', () => {
    // Saved with p4 left over (their crew was broken by a kick).
    const fresh = start({ players: 4, resume: saved([['p1', 'p2', 'p3']]) });
    expect(fresh.saved()!.crews.map((c) => c.length)).toEqual([4]);
    expect((fresh.screen('p4') as GamepadScreen).template).toBe('gamepad');
    // 60 s in (an older save, without elapsedMs): p4 sits this level out, dimmed on the strip.
    const mid = start({ players: 4, resume: saved([['p1', 'p2', 'p3']], { camps: [0], leftMs: 60_000 }) });
    expect(mid.saved()!.crews).toEqual([['p1', 'p2', 'p3']]);
    expect(status(mid, 'p4')).toMatchObject({ title: 'Wait' });
    expect(mid.hud.scores.at(-1)!.find((s) => s.playerId === 'p4')).toMatchObject({ out: true });
    expect(mid.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')).toMatchObject({ out: false });
  });

  it('lays the columns out clear of the score strip and the clock, beside the race bar', () => {
    // Below the clock: playArea with the clock and a one-row strip.
    const underClock = playArea({ players: 2, clock: true }).y;
    const one = layoutFor(1, 4, 12 * 64, 64);
    expect(one.views[0]!.y).toBeGreaterThanOrEqual(PLAY_AREA.y);
    // One crew's column is centred, left of the clock (x 1682 on).
    expect(one.views[0]!.x + one.views[0]!.w).toBeLessThan(1682);
    expect(one.bar.y).toBeGreaterThan(underClock);
    for (const [count, players] of [
      [2, 5],
      [2, 8],
      [3, 9],
      [3, 12],
    ] as const) {
      const { views, zoom, bar } = layoutFor(count, players, 12 * 64, 64);
      // Twelve players wrap the strip to two rows of small cells (down to y 202).
      const top = Math.max(underClock, players > 8 ? 202 : 150);
      expect(views).toHaveLength(count);
      for (const v of views) {
        expect(v.y, `${players} players`).toBeGreaterThanOrEqual(top);
        expect(v.y + v.h).toBeLessThanOrEqual(1080 - 54);
        expect(v.x + v.w).toBeLessThan(bar.x);
      }
      expect(bar.y).toBeGreaterThan(top);
      // Each avatar drawn at least 56 px tall.
      expect(zoom * BODY_SIZE * AVATAR_SIZE).toBeGreaterThanOrEqual(MIN_AVATAR_PX - 0.01);
    }
  });

  it('takes a kicked player out at once and closes the rope; the crew plays on', () => {
    const t = start({ players: 3 });
    t.run(300);
    t.link.remove('p2');
    t.run(100);
    expect(t.avatarOf('p2')).toBeUndefined();
    expect(t.avatarOf('p1')).toBeDefined();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p3']);
    expect(t.session.state).toBe('running');
    expect(t.saved()!.crews.flat().sort()).toEqual(['p1', 'p3']);
  });

  it('sends a player left alone in a crew to wait, and deals fresh crews at the next level', async () => {
    const crews = [
      ['p1', 'p2', 'p3'],
      ['p4', 'p5'],
    ];
    const t = start({ players: 5, options: { levels: 3 }, resume: saved(crews, { leftMs: 2_000 }) });
    t.run(200);
    t.link.remove('p5');
    t.run(100);
    expect(status(t, 'p4')).toMatchObject({ title: 'Wait' });
    await t.runUntil(() => t.hud.interstitials.length > 0, 10_000);
    await settle();
    t.run(100);
    const next = t.saved()!;
    expect(next.level).toBe(1);
    expect(next.crews.map((c) => c.length)).toEqual([4]);
    expect((t.screen('p4') as GamepadScreen).template).toBe('gamepad');
  });

  it('stops when fewer than two players are left', () => {
    const t = start({ players: 3 });
    t.run(300);
    t.link.remove('p3');
    t.link.remove('p2');
    t.run(100);
    expect(t.session.state).toBe('ended');
  });

  it('shows a player whose phone has gone as asleep, and awake again when back', () => {
    const t = start({ players: 2 });
    t.link.disconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    t.link.reconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).not.toBe('asleep');
  });

  it('resets the crew to its camp when the awake majority holds Reset', () => {
    const t = start({ players: 3 });
    t.run(300);
    t.link.event('p1', 'reset', { n: 'down' });
    t.run(1100);
    expect(t.link.patchesTo('p2').some((p) => p.partId === 'reset')).toBe(true);
    expect(t.sfx).not.toContain('whoosh');
    t.link.event('p2', 'reset', { n: 'down' });
    t.run(1100);
    expect(t.sfx).toContain('whoosh');
  });
});
