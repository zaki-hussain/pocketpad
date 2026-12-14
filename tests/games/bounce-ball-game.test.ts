// Bounce Ball played on the real session with fake phones: controllers,
// leaps from the phone, hearts on the phone and the score strip, whole games
// at the smallest and largest counts, a checkpoint and a resume, kicks,
// dropped phones, and the timer for the round's last stretch.

import { afterEach, describe, expect, it } from 'vitest';

import game from '../../client/src/games/bounce-ball/host.ts';
import type { Saved } from '../../client/src/games/bounce-ball/host.ts';
import { HOLD_ID, STATE_ID } from '../../client/src/games/bounce-ball/scoring.ts';
import { FULL_CHARGE_MS, HEARTS, ROUNDS, START_CRUMBLE_MS, START_HOLD_MS, WIN_BONUS } from '../../client/src/games/bounce-ball/tuning.ts';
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
});
