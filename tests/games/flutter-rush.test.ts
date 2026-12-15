import { afterEach, describe, expect, it } from 'vitest';

import game, { BOUNCE_SPEED, FLAP_SPEED, GRAVITY, HEARTS, HIT_RADIUS, HOVER_MS, ROUNDS, SAFE_MS, WIN_BONUS, difficulty } from '../../client/src/games/flutter-rush/host.ts';
import type { Saved } from '../../client/src/games/flutter-rush/host.ts';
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
const flap = (t: Play, id: string): void => t.link.event(id, 'flap', { n: 'down' });

describe('Flutter Rush', () => {
  it('gives every phone the whole-screen tap with three hearts', () => {
    const t = start();
    for (const id of ['p1', 'p2', 'p3']) {
      const screen = t.screen(id) as TapScreen;
      expect(screen.template).toBe('tap');
      expect(screen.zone.id).toBe('flap');
      expect(screen.status).toMatchObject({ hearts: { filled: HEARTS, total: HEARTS }, score: 0 });
    }
    expect(t.hud.scores.at(-1)).toHaveLength(3);
  });

  it('starts everyone hovering at different heights, so each can find themselves', () => {
    const t = start({ players: 4 });
    t.run(500);
    const ys = ['p1', 'p2', 'p3', 'p4'].map((id) => t.avatarOf(id)!.y);
    expect(new Set(ys.map((y) => Math.round(y / 50))).size).toBe(4);
    t.run(500);
    ['p1', 'p2', 'p3', 'p4'].forEach((id, i) => expect(Math.abs(t.avatarOf(id)!.y - ys[i]!)).toBeLessThan(25));
  });

  it('lifts a flyer on a tap and lets gravity bring it down', () => {
    const t = start();
    t.run(300);
    const before = t.avatarOf('p1')!.y;
    flap(t, 'p1');
    t.run(200);
    const up = t.avatarOf('p1')!.y;
    expect(up).toBeLessThan(before - 100);
    t.run(800);
    expect(t.avatarOf('p1')!.y).toBeGreaterThan(up);
    expect(t.sfx).toContain('jump');
  });

  it('can reach the far edge of the sky in a few flaps', () => {
    // A flap's climb: enough to cross a gap, small enough to aim with.
    const climb = (FLAP_SPEED * FLAP_SPEED) / (2 * GRAVITY);
    expect(climb).toBeGreaterThan(120);
    expect(climb).toBeLessThan(180);
    expect((BOUNCE_SPEED * BOUNCE_SPEED) / (2 * GRAVITY)).toBeGreaterThan(climb);
  });

  it('gets faster with narrower gaps, but a gap always fits a flyer with room to spare', () => {
    expect(difficulty(60).speed).toBeGreaterThan(difficulty(0).speed);
    expect(difficulty(60).gap).toBeLessThan(difficulty(0).gap);
    expect(difficulty(1000).gap).toBeGreaterThanOrEqual(HIT_RADIUS * 2 + 100);
  });

  it('takes a heart for the ground, then a moment of safety', async () => {
    const t = start({ players: 1 });
    const hearts = (): number => status(t, 'p1').hearts!.filled;
    const took = await t.runUntil(() => hearts() < HEARTS, 10_000);
    expect(took).toBeGreaterThan(HOVER_MS);
    expect(t.sfx).toContain('hit');
    expect(t.link.to('p1')).toContainEqual(['b', 'hit']);
    t.run(SAFE_MS - 200);
    expect(hearts()).toBe(HEARTS - 1);
  });

  it('knocks a flyer out with its last heart, and its phone shows the place', async () => {
    const t = start({ players: 3 });
    await t.runUntil(() => ['p1', 'p2', 'p3'].some((id) => isOut(t, id)), 30_000);
    const first = ['p1', 'p2', 'p3'].find((id) => isOut(t, id))!;
    expect(status(t, first)).toMatchObject({ title: 'Out', place: 3, hearts: { filled: 0, total: HEARTS } });
    expect(t.sfx).toContain('eliminated');
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === first)?.out).toBe(true);
  });

  it('gives the last one flying the round, with the bonus', async () => {
    const t = start({ players: 3 });
    await t.runUntil(() => t.hud.banners.some((b) => b.endsWith('wins')), 40_000);
    const winner = ['p1', 'p2', 'p3'].find((id) => status(t, id).title === 'Round win')!;
    expect(winner).toBeDefined();
    expect(status(t, winner).score).toBeGreaterThanOrEqual(WIN_BONUS);
    expect(t.link.to(winner)).toContainEqual(['b', 'win']);
  });

  it('plays three rounds, then ranks everyone by points', async () => {
    const t = start({ players: 3 });
    await t.runUntil(() => t.session.state === 'ended', 200_000);
    await settle();
    expect(t.hud.interstitials).toEqual(['Round 2', 'Round 3']);
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements.flat().sort()).toEqual(['p1', 'p2', 'p3']);
    // Every round has a winner, so the top of the table has at least one bonus.
    const points = t.hud.scores.at(-1)!.map((s) => Number(s.value));
    expect(Math.max(...points)).toBeGreaterThanOrEqual(WIN_BONUS);
    expect(ROUNDS).toBe(3);
  });

  it('lets one player fly alone, with no winner to announce', async () => {
    const t = start({ players: 1 });
    await t.runUntil(() => t.session.state === 'ended', 200_000);
    await settle();
    expect(t.hud.banners.some((b) => b.endsWith('wins'))).toBe(false);
    expect(t.ended[0]).toMatchObject({ type: 'finished', result: { placements: [['p1']] } });
  });

  it('saves each round, and a refresh replays it with earlier points kept', async () => {
    const t = start({ players: 2 });
    expect(t.saved()).toMatchObject({ round: 1, points: { p1: 0, p2: 0 } });
    await t.runUntil(() => t.saved()?.round === 2, 60_000);
    const saved = t.saved()!;
    const sum = saved.points.p1! + saved.points.p2!;
    expect(sum).toBeGreaterThanOrEqual(WIN_BONUS);

    const back = start({ players: 2, resume: saved });
    expect(back.saved()).toMatchObject({ round: 2, points: saved.points });
    expect(status(back, 'p1').score).toBe(saved.points.p1);
    expect(status(back, 'p1').hearts!.filled).toBe(HEARTS);
  });

  it('saves the points when a round ends, so a refresh in the break plays on from the next round', async () => {
    const t = start({ players: 2 });
    await t.runUntil(() => t.saved()?.round === 2, 60_000);
    // In the break: the round's points are saved, and no card has shown yet.
    const inBreak = t.saved()!;
    expect(t.hud.interstitials).toEqual([]);
    expect(inBreak.points.p1! + inBreak.points.p2!).toBeGreaterThanOrEqual(WIN_BONUS);

    const back = start({ players: 2, resume: inBreak });
    expect(back.saved()).toEqual(inBreak);
    await back.runUntil(() => back.session.state === 'ended', 200_000);
    // Rounds 2 and 3 only: the round won before the refresh is not played again.
    expect(back.hud.interstitials).toEqual(['Round 3']);
  });

  it('goes straight to the results after a refresh in the last break', async () => {
    const t = start({ players: 2 });
    let last: Saved | null = null;
    await t.runUntil(() => {
      const saved = t.saved();
      if (saved?.round === ROUNDS + 1) last = saved;
      return last !== null;
    }, 200_000);
    const final = last as unknown as Saved;

    // It ends as it is built: no GO, so no countdown before the results.
    const back = playGame(game, { players: 2, resume: final });
    active.push(back);
    expect(back.session.state).toBe('ended');
    await settle();
    const outcome = back.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    const ranked = (['p1', 'p2'] as const).slice().sort((a, b) => final.points[b]! - final.points[a]!);
    expect(outcome.result.placements.flat()).toEqual(final.points.p1 === final.points.p2 ? expect.arrayContaining(ranked) : ranked);
    expect(back.hud.interstitials).toEqual([]);
  });

  it('takes a kicked player out at once, and the last one flying wins', () => {
    const t = start({ players: 2 });
    t.run(500);
    t.link.remove('p2');
    t.run(100);
    expect(t.avatarOf('p2')).toBeUndefined();
    expect(status(t, 'p1').title).toBe('Round win');
  });

  it('shows a player whose phone has gone as asleep', () => {
    const t = start({ players: 2 });
    t.link.disconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    t.link.reconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).not.toBe('asleep');
  });

  it('runs a full game with twelve players', async () => {
    const t = start({ players: 12 });
    let taps = 0;
    // Everyone taps now and then, so the game sees a crowd in the air.
    await t.runUntil(() => {
      if (++taps % 20 === 0) for (let i = 1; i <= 12; i++) if ((taps / 20 + i) % 3 === 0) flap(t, `p${i}`);
      return t.session.state === 'ended';
    }, 400_000);
    await settle();
    expect(t.ended[0]?.type).toBe('finished');
  });
});
