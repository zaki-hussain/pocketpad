import { afterEach, describe, expect, it } from 'vitest';

import { playArea } from '../../client/src/games/_platform-kit/index.ts';
import game, { VIEWPORT } from '../../client/src/games/flip-run/host.ts';
import type { Saved } from '../../client/src/games/flip-run/host.ts';
import { CEILING_Y, EDGE_X, FLOOR_Y, ROUNDS, RUNNER_SIZE, WIN_BONUS } from '../../client/src/games/flip-run/rules.ts';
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
const flip = (t: Play, id: string): void => t.link.event(id, 'flip', { n: 'down' });
const ended = (t: Play): boolean => t.session.state === 'ended';
const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);

const saved = (round: number, points: Record<string, number>): Saved => ({
  round,
  seed: 99,
  points,
  gates: Object.fromEntries(Object.keys(points).map((id) => [id, 0])),
  flips: Object.fromEntries(Object.keys(points).map((id) => [id, 0])),
  closeCalls: Object.fromEntries(Object.keys(points).map((id) => [id, 0])),
});

describe('Flip Run', () => {
  it('gives every phone the whole-screen Flip zone with its points', () => {
    const t = start();
    for (const id of ids(3)) {
      const screen = t.screen(id) as TapScreen;
      expect(screen.template).toBe('tap');
      expect(screen.zone).toMatchObject({ type: 'tap', id: 'flip', label: 'Flip' });
      expect(screen.status).toMatchObject({ id: 'state', score: 0 });
    }
    expect(t.hud.scores.at(-1)).toHaveLength(3);
  });

  it('lines everyone up on the floor, apart, and closes the line up during the run-up', () => {
    const t = start({ players: 4 });
    t.run(50);
    const before = ids(4).map((id) => t.avatarOf(id)!);
    for (const a of before) expect(a.y).toBeGreaterThan(FLOOR_Y - RUNNER_SIZE * 1.5);
    const spread = (xs: number[]): number => Math.max(...xs) - Math.min(...xs);
    expect(spread(before.map((a) => a.x))).toBeGreaterThan(100);
    t.run(2500);
    // Close together now: only the drawing's small fan keeps them apart.
    expect(spread(ids(4).map((id) => t.avatarOf(id)!.x))).toBeLessThan(60);
  });

  it('flips a runner to the ceiling on a tap, and back down on the next', () => {
    const t = start({ players: 2 });
    t.run(300);
    flip(t, 'p1');
    t.run(700);
    expect(t.avatarOf('p1')!.y).toBeLessThan(CEILING_Y + RUNNER_SIZE * 1.2);
    expect(t.avatarOf('p2')!.y).toBeGreaterThan(FLOOR_Y - RUNNER_SIZE * 1.5);
    expect(t.sfx).toContain('jump');
    flip(t, 'p1');
    t.run(700);
    expect(t.avatarOf('p1')!.y).toBeGreaterThan(FLOOR_Y - RUNNER_SIZE * 1.5);
  });

  it('scores the run-up gate', () => {
    const t = start({ players: 1 });
    t.run(6000);
    expect(status(t, 'p1').score).toBeGreaterThanOrEqual(1);
  });

  it('puts a runner who never flips out, and says why on its phone', async () => {
    const t = start({ players: 2 });
    // One on the ceiling, one on the floor, so they meet different trouble.
    t.run(300);
    flip(t, 'p2');
    await t.runUntil(() => isOut(t, 'p1') || isOut(t, 'p2'), 90_000);
    const s = status(t, isOut(t, 'p1') ? 'p1' : 'p2');
    expect(s.tone).toBe('bad');
    expect(['Fell', 'Left behind']).toContain(s.text);
    expect(s.place).toBeGreaterThanOrEqual(1);
    expect(t.sfx.some((n) => n === 'fall' || n === 'eliminated')).toBe(true);
  });

  it('gives the round to the last runner in, with three points more', async () => {
    const t = start({ players: 2 });
    t.run(1000);
    t.link.remove('p2');
    await t.runUntil(() => t.screen('p1')?.template === 'message', 5000);
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win', tone: 'good' });
    expect(status(t, 'p1').score).toBeGreaterThanOrEqual(WIN_BONUS);
    expect(t.hud.banners).toContain('P1 wins');
  });

  it('plays a whole game alone and ends with that player first', async () => {
    const t = start({ players: 1 });
    await t.runUntil(() => ended(t), 400_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type === 'finished') expect(outcome.result.placements).toEqual([['p1']]);
    expect(t.hud.interstitials).toEqual(Array.from({ length: ROUNDS - 1 }, (_, i) => `Round ${i + 2}`));
  });

  it('plays a whole game at twelve and places everyone', async () => {
    const t = start({ players: 12 });
    await t.runUntil(() => ended(t), 400_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type === 'finished') expect(outcome.result.placements.flat().sort()).toEqual(ids(12).sort());
  });

  it('keeps the open corridor clear of the score strip and inside the TV-safe area, at any count', () => {
    // Totals pass 99 over three rounds, so cells may show three digits. No round clock.
    for (let n = 1; n <= 12; n++) {
      const area = playArea({ players: n, digits: 3 });
      expect(VIEWPORT.y + CEILING_Y, `${n} players`).toBeGreaterThanOrEqual(area.y);
      expect(VIEWPORT.y + FLOOR_Y, `${n} players`).toBeLessThanOrEqual(area.y + area.h);
      expect(EDGE_X).toBeGreaterThanOrEqual(area.x);
    }
  });

  it('checkpoints each round with its seed and the points so far', () => {
    const t = start();
    const s = t.saved()!;
    expect(s.round).toBe(1);
    expect(typeof s.seed).toBe('number');
    expect(s.points).toEqual({ p1: 0, p2: 0, p3: 0 });
  });

  it('resumes a refreshed round from its checkpoint, points kept', () => {
    const t = start({ resume: saved(2, { p1: 10, p2: 4, p3: 0 }) });
    const s = t.saved()!;
    expect(s.round).toBe(2);
    expect(s.seed).toBe(99);
    expect(t.hud.scores.at(-1)!.map((e) => e.value)).toEqual([10, 4, 0]);
    expect(status(t, 'p1').score).toBe(10);
  });

  it('banners only the closing outs of a big race', async () => {
    const t = start({ players: 6 });
    // Half on the ceiling, half on the floor, none flipping again.
    t.run(300);
    for (const id of ['p4', 'p5', 'p6']) flip(t, id);
    await t.runUntil(() => ids(6).some((id) => isOut(t, id)), 90_000);
    const outs = ids(6).filter((id) => isOut(t, id)).length;
    if (6 - outs > 3) expect(t.hud.banners.filter((b) => b.endsWith('is out'))).toEqual([]);
    await t.runUntil(() => ids(6).filter((id) => isOut(t, id)).length >= 3, 90_000);
    await t.runUntil(() => t.hud.banners.some((b) => b.endsWith('is out') || b.endsWith('wins')), 90_000);
  });

  it('saves the round just won before the break, so a refresh then goes on to the next round', async () => {
    const t = start({ players: 2 });
    t.run(1000);
    t.link.remove('p2');
    await t.runUntil(() => t.screen('p1')?.template === 'message', 5000);
    const s = t.saved()!;
    expect(s.round).toBe(2);
    expect(s.points.p1).toBeGreaterThanOrEqual(WIN_BONUS);
    // A refresh in that break: round 2 starts, the win kept.
    const again = start({ players: 1, resume: s });
    expect(again.saved()!.round).toBe(2);
    expect(status(again, 'p1').score).toBe(s.points.p1);
  });

  it('a refresh in the last break ends the game with the points kept', async () => {
    const t = start({ players: 2, resume: saved(ROUNDS + 1, { p1: 7, p2: 9 }) });
    await t.runUntil(() => ended(t), 5000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type === 'finished') expect(outcome.result.placements).toEqual([['p2'], ['p1']]);
  });

  it('replays the same course from the same seed', () => {
    const a = start({ resume: saved(1, { p1: 0, p2: 0 }) });
    const b = start({ resume: saved(1, { p1: 0, p2: 0 }) });
    a.run(12_000);
    b.run(12_000);
    expect(a.sfx).toEqual(b.sfx);
    expect(a.screen('p1')).toEqual(b.screen('p1'));
    expect(a.hud.scores.at(-1)).toEqual(b.hud.scores.at(-1));
  });

  it('removes a kicked runner at once', () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p2');
    t.run(50);
    expect(t.hud.scores.at(-1)!.map((e) => e.playerId)).toEqual(['p1', 'p3']);
    expect(t.avatarOf('p2')).toBeUndefined();
  });

  it('draws a disconnected runner asleep, and lets it carry on when back', () => {
    const t = start({ players: 3 });
    t.run(300);
    t.link.disconnect('p3');
    t.run(100);
    expect(t.avatarOf('p3')!.options.expression).toBe('asleep');
    t.link.reconnect('p3');
    t.run(100);
    expect(t.avatarOf('p3')!.options.expression).not.toBe('asleep');
    expect(t.screen('p3')!.template).toBe('tap');
    flip(t, 'p3');
    t.run(700);
    expect(t.avatarOf('p3')!.y).toBeLessThan(CEILING_Y + RUNNER_SIZE * 1.2);
  });
});
