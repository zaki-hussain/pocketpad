// Bounce Ball played on the real session with fake phones: controllers,
// leaps from the phone, hearts on the phone and the score strip, whole games
// at the smallest and largest counts, a checkpoint and a resume, kicks,
// dropped phones, and the timer for the round's last stretch.

import { afterEach, describe, expect, it } from 'vitest';

import game from '../../client/src/games/bounce-ball/host.ts';
import type { Saved } from '../../client/src/games/bounce-ball/host.ts';
import { HOLD_ID, STATE_ID } from '../../client/src/games/bounce-ball/scoring.ts';
import { FULL_CHARGE_MS, HEARTS, ROUNDS, ROUND_CAP_MS, START_CRUMBLE_MS, START_HOLD_MS, WIN_BONUS } from '../../client/src/games/bounce-ball/tuning.ts';
import type { Player } from '../../client/src/sdk/types.ts';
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
const hold = (t: Play, id: string): void => t.link.event(id, HOLD_ID, { n: 'down' });
const letGo = (t: Play, id: string, ms: number): void => t.link.event(id, HOLD_ID, { n: 'up', ms });
const buzzes = (t: Play, id: string): string[] => t.link.to(id).filter((d) => d[0] === 'b').map((d) => String(d[1]));
/** Past the start ledges' drop and the fall that follows for anyone left on them. */
const LEDGE_FALL_MS = START_HOLD_MS + START_CRUMBLE_MS + 1600;
const STEP = 1000 / 60;

describe('Bounce Ball game', () => {
  it('gives every phone a Hold zone with three hearts, and the strip everyone', () => {
    const t = start({ players: 4 });
    for (const id of ['p1', 'p2', 'p3', 'p4']) {
      const screen = t.screen(id) as TapScreen;
      expect(screen.template).toBe('tap');
      expect(screen.zone).toMatchObject({ id: HOLD_ID, label: 'Hold' });
      expect(screen.status).toMatchObject({ id: STATE_ID, hearts: { filled: HEARTS, total: HEARTS }, score: 0 });
    }
    expect(t.hud.scores.at(-1)).toHaveLength(4);
    expect(t.saved()).toMatchObject({ round: 1 });
  });

  it('squashes while held, buzzes at full charge, and leaps on letting go', () => {
    const t = start({ players: 2 });
    t.run(200);
    const before = t.avatarOf('p1')!;
    hold(t, 'p1');
    t.run(FULL_CHARGE_MS + 200);
    const squashed = t.avatarOf('p1')!;
    expect(squashed.options.scaleY!).toBeLessThan(0.7);
    expect(squashed.options.scaleX!).toBeGreaterThan(1.1);
    expect(buzzes(t, 'p1')).toContain('tap');
    letGo(t, 'p1', FULL_CHARGE_MS + 200);
    t.run(300);
    expect(t.sfx).toContain('jump');
    const flying = t.avatarOf('p1')!;
    expect(flying.x).toBeGreaterThan(before.x + 100);
    expect(flying.y).toBeLessThan(before.y - 50);
    // The other ball never moved.
    expect(buzzes(t, 'p2')).not.toContain('tap');
  });

  it('takes a heart for a fall, on the phone and the strip, and drops the ball back in', () => {
    const t = start({ players: 2 });
    t.run(LEDGE_FALL_MS);
    expect(status(t, 'p1').hearts).toEqual({ filled: HEARTS - 1, total: HEARTS });
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.hearts).toEqual({ filled: HEARTS - 1, total: HEARTS });
    expect(t.sfx).toContain('fall');
    expect(buzzes(t, 'p1')).toContain('hit');
    t.run(1200);
    expect(t.avatarOf('p1')).toBeDefined();
  });

  it('plays a whole game alone: out on the last heart, three rounds, first place', async () => {
    const t = start({ players: 1 });
    await t.runUntil(() => t.ended.length > 0, ROUNDS * 120_000);
    await settle();
    expect(t.hud.interstitials).toEqual(['Round 2', 'Round 3']);
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type === 'finished') expect(outcome.result.placements).toEqual([['p1']]);
  });

  it('plays a whole game with twelve: a heart strip for each, everyone placed', async () => {
    const t = start({ players: 12 });
    expect(t.hud.scores.at(-1)).toHaveLength(12);
    t.run(LEDGE_FALL_MS + 500);
    for (let i = 1; i <= 12; i++) expect(status(t, `p${i}`).hearts!.filled, `p${i}`).toBe(HEARTS - 1);
    await t.runUntil(() => t.ended.length > 0, ROUNDS * 120_000);
    await settle();
    const outcome = t.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements.flat().sort()).toEqual(Array.from({ length: 12 }, (_, i) => `p${i + 1}`).sort());
  });

  it('shows an out phone with its place, and gives the round to the last ball in', async () => {
    const t = start({ players: 2 });
    // p2's phone drops at once: asleep it loses nothing, but cannot win.
    t.link.disconnect('p2');
    await t.runUntil(() => status(t, 'p1').title === 'Out' || t.screen('p1')?.template === 'message', 60_000);
    // p1 was the last one awake: it went out last, so it takes the round.
    await t.runUntil(() => (t.saved()?.round ?? 1) === 2, 30_000);
    expect(t.saved()!.points.p1).toBe(WIN_BONUS);
    expect(t.saved()!.points.p2).toBe(0);
  });

  it('checkpoints each round and resumes it on the same course with points kept', async () => {
    const t = start({ players: 2 });
    const first = t.saved()!;
    expect(first).toMatchObject({ round: 1, points: { p1: 0, p2: 0 } });
    await t.runUntil(() => (t.saved()?.round ?? 1) === 2, 60_000);
    const saved = t.saved()!;
    expect(saved.seed).not.toBe(first.seed);
    const t2 = start({ players: 2, resume: saved });
    expect(t2.saved()).toEqual(saved);
    await t2.runUntil(() => t2.ended.length > 0, ROUNDS * 120_000);
    // Two rounds left to play after the refresh.
    expect(t2.hud.interstitials).toEqual(['Round 3']);
  });

  it('takes a kicked player out at once', () => {
    const t = start({ players: 3 });
    t.run(300);
    t.link.remove('p2');
    t.run(100);
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p3']);
    expect(t.avatarOf('p2')).toBeUndefined();
  });

  it('floats a dropped phone in a sleep bubble, asleep, and brings it back with its hearts', () => {
    const t = start({ players: 3 });
    t.run(300);
    t.link.disconnect('p2');
    t.run(LEDGE_FALL_MS);
    expect(t.avatarOf('p2')!.options.expression).toBe('asleep');
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p2')!.hearts).toEqual({ filled: HEARTS, total: HEARTS });
    t.link.reconnect('p2');
    t.run(200);
    expect(t.avatarOf('p2')!.options.expression).not.toBe('asleep');
    expect(status(t, 'p2').hearts).toEqual({ filled: HEARTS, total: HEARTS });
  });

  it('saves the next round as soon as a round ends: a refresh in the break goes on with the points kept', async () => {
    const t = start({ players: 3, seed: 11 });
    const first = t.saved()!;
    await t.runUntil(() => t.hud.banners.some((b) => /wins|Shared win/.test(b)), 120_000);
    // Still in the break: no card yet.
    expect(t.hud.interstitials).toEqual([]);
    const saved = t.saved()!;
    expect(saved.round).toBe(2);
    expect(saved.seed).not.toBe(first.seed);
    const strip = Object.fromEntries(t.hud.scores.at(-1)!.map((s) => [s.playerId, s.value]));
    expect(saved.points).toEqual(strip);
    expect(Object.values(saved.points).some((v) => v > 0)).toBe(true);
    const t2 = start({ players: 3, seed: 12, resume: saved });
    expect(t2.saved()).toMatchObject({ round: 2, seed: saved.seed, points: saved.points });
    expect(Object.fromEntries(t2.hud.scores.at(-1)!.map((s) => [s.playerId, s.value]))).toEqual(strip);
    await t2.runUntil(() => t2.ended.length > 0, ROUNDS * 120_000);
    expect(t2.hud.interstitials).toEqual(['Round 3']);
  });

  it('goes to the results after a refresh once the last round is over, the phones keeping their places', async () => {
    const t = start({ players: 2, seed: 5 });
    await t.runUntil(() => (t.saved()?.round ?? 1) > ROUNDS, ROUNDS * 120_000);
    expect(t.ended).toHaveLength(0);
    const saved = t.saved()!;
    const t2 = start({ players: 2, seed: 6, resume: saved });
    for (const id of ['p1', 'p2']) {
      const screen = t2.screen(id)!;
      expect(screen.template).toBe('message');
      expect((screen as MessageScreen).status.score).toBe(saved.points[id]);
    }
    await t2.runUntil(() => t2.ended.length > 0, 5000);
    await settle();
    expect(t2.hud.interstitials).toEqual([]);
    const outcome = t2.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    const best = Math.max(saved.points.p1!, saved.points.p2!);
    expect(outcome.result.placements[0]).toEqual(['p1', 'p2'].filter((id) => saved.points[id] === best));
  });

  it('holds the round while every phone is away, and plays on when one is back', async () => {
    const t = start({ players: 2, seed: 3 });
    t.run(5000);
    t.link.disconnect('p1');
    t.link.disconnect('p2');
    t.run(20_000);
    await settle();
    expect(t.hud.banners).toEqual([]);
    expect(t.saved()!.round).toBe(1);
    t.link.reconnect('p2');
    t.run(300);
    expect(t.avatarOf('p2')!.options.expression).not.toBe('asleep');
    expect(t.hud.banners).toEqual([]);
    // p2, awake, plays on until out: the last one awake out takes the round.
    await t.runUntil(() => t.hud.banners.length > 0, 60_000);
    expect(t.hud.banners.at(-1)).toBe('P2 wins');
  });

  it('never ends a round with no winner because everyone is away: at the cap the sleepers share it', async () => {
    const t = start({ players: 3, seed: 4 });
    t.run(1000);
    for (const id of ['p1', 'p2', 'p3']) t.link.disconnect(id);
    await t.runUntil(() => t.hud.banners.length > 0, ROUND_CAP_MS);
    expect(t.hud.banners).toEqual(['Shared win']);
    expect(t.saved()).toMatchObject({ round: 2, points: { p1: WIN_BONUS, p2: WIN_BONUS, p3: WIN_BONUS } });
  });

  it('shows no place on a lone player\'s Out screen', async () => {
    const t = start({ players: 1 });
    await t.runUntil(() => t.screen('p1')?.template === 'message', 60_000);
    const s = status(t, 'p1');
    expect(s.title).toBe('Out');
    expect(s.place).toBeUndefined();
  });

  it('plays a hit with the fall for a lost heart, and pops a kicked ball', () => {
    const t = start({ players: 3 });
    t.run(LEDGE_FALL_MS);
    expect(t.sfx).toContain('hit');
    t.run(1500);
    expect(t.avatarOf('p2')).toBeDefined();
    const before = t.sfx.length;
    t.link.remove('p2');
    expect(t.sfx.slice(before)).toContain('tap');
  });

  it('draws the sleepers\' name tags after the balls\' so none covers them, all inside the course view', () => {
    const t = start({ players: 12 });
    t.run(300);
    t.link.disconnect('p5');
    t.run(1000);
    const tags: { name: string; x: number; y: number }[] = [];
    const hud = t.ctx.hud as { nameTag: (g: unknown, player: Player, x: number, y: number) => void };
    hud.nameTag = (_g, player, x, y) => void tags.push({ name: player.name, x, y });
    t.run(STEP);
    expect(tags.length).toBeGreaterThan(1);
    const p5 = t.link.players.find((p) => p.id === 'p5')!.name;
    expect(tags.at(-1)!.name).toBe(p5);
    for (const tag of tags) {
      expect(tag.x).toBeGreaterThan(96);
      expect(tag.x).toBeLessThan(1920 - 96);
      // Below the two-row strip.
      expect(tag.y).toBeGreaterThan(218 + 15);
    }
  });

  it('shows the new round\'s full hearts on the strip under the Round card', async () => {
    const t = start({ players: 3, seed: 11 });
    let under: { out: boolean; hearts: number }[] | null = null;
    const hud = t.ctx.hud as { interstitial: (title: string) => Promise<void> };
    const card = hud.interstitial.bind(hud);
    hud.interstitial = (title) => {
      under ??= t.hud.scores.at(-1)!.map((s) => ({ out: Boolean(s.out), hearts: s.hearts!.filled }));
      return card(title);
    };
    await t.runUntil(() => under !== null, 120_000);
    expect(under).toEqual([0, 1, 2].map(() => ({ out: false, hearts: HEARTS })));
  });
});
