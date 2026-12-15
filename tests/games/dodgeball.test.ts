// Dodgeball on the platform: phones, teams, rounds, the score strip, catches
// with a late press, checkpoints, kicks and sleeping phones. The rules and the
// catch window on their own are in dodgeball-world.test.ts.

import { afterEach, describe, expect, it } from 'vitest';

import game, { CLOSE_FROM_MS, MAX_ROUNDS, ROUND_MS, WIN_ROUNDS } from '../../client/src/games/dodgeball/host.ts';
import type { Saved } from '../../client/src/games/dodgeball/host.ts';
import { CATCH_LOCK_MS, CHARGE_MS, COURT, MID_X } from '../../client/src/games/dodgeball/world.ts';
import type { ButtonPart, GamepadScreen, MessageScreen, StatusPanelPart } from '../../shared/controller.ts';
import { playGame, settle } from './harness.ts';

type Play = ReturnType<typeof playGame<Saved>>;
const active: Play[] = [];

function make(o: Parameters<typeof playGame<Saved>>[1] = {}): Play {
  const t = playGame(game, o);
  active.push(t);
  return t;
}
function start(o: Parameters<typeof playGame<Saved>>[1] = {}): Play {
  const t = make(o);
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
const button = (t: Play, id: string, part: string): ButtonPart | undefined => {
  const screen = t.screen(id);
  return screen?.template === 'gamepad' ? screen.right.find((b) => b.id === part) : undefined;
};
const hasBall = (t: Play, id: string): boolean => button(t, id, 'throw')?.disabled === false;
const onCourt = (x: number): boolean => x > COURT.x && x < COURT.x + COURT.w;

/**
 * A simple player: sweeps up and down by the centre line to pick up balls, and
 * when holding one turns to the nearest opponent on court and taps Throw.
 */
function makeBot(t: Play, id: string, seed: number) {
  let aiming = 0;
  let frame = seed * 37;
  return (): void => {
    frame += 1;
    const me = t.avatarOf(id);
    if (!me || !onCourt(me.x) || t.screen(id)?.template !== 'gamepad') return;
    const left = me.x < MID_X;
    if (hasBall(t, id)) {
      // Opponents on court, not blinking (just back from the bench, balls pass through them).
      const foes = t.drawn().filter((d) => d.size === 72 && onCourt(d.x) && (left ? d.x > MID_X : d.x < MID_X) && (d.options.alpha ?? 1) === 1);
      const foe = foes.sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y))[0];
      if (!foe) return;
      if (aiming < 2) {
        const dx = foe.x - me.x;
        const dy = foe.y - me.y;
        const d = Math.hypot(dx, dy) || 1;
        t.link.axis(id, 'move', dx / d, dy / d);
        aiming += 1;
      } else {
        t.link.axis(id, 'move', 0, 0);
        t.link.event(id, 'throw', { n: 'down' });
        t.link.event(id, 'throw', { n: 'up', ms: 0 });
        aiming = 0;
      }
      return;
    }
    aiming = 0;
    const tx = left ? MID_X - 40 : MID_X + 40;
    const ty = COURT.y + COURT.h * (0.5 + 0.45 * Math.sin(frame / 90));
    const dx = tx - me.x;
    const dy = ty - me.y;
    const d = Math.hypot(dx, dy);
    if (d < 6) t.link.axis(id, 'move', 0, 0);
    else t.link.axis(id, 'move', dx / d, dy / d);
  };
}

/** Plays until `done`, with these players' bots running every frame. */
async function playUntil(t: Play, ids: string[], done: () => boolean, limitMs: number): Promise<void> {
  const bots = ids.map((id, i) => makeBot(t, id, i));
  await t.runUntil(() => {
    for (const bot of bots) bot();
    return done();
  }, limitMs);
}

describe('Dodgeball', () => {
  it('gives every phone a stick, Throw to try before GO, Catch, its side and its round wins', () => {
    const t = make({ players: 2 });
    expect(button(t, 'p1', 'throw')).toMatchObject({ label: 'Throw', icon: 'throw', chargeMs: CHARGE_MS, disabled: false });
    // The how-to screen has the top of the TV until GO.
    expect(t.hud.scores).toEqual([]);
    t.go();
    expect(t.hud.scores).toHaveLength(1);
    for (const [id, side] of [
      ['p1', 'arrow-left'],
      ['p2', 'arrow-right'],
    ] as const) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move' });
      expect(screen.right.map((b) => b.id)).toEqual(['throw', 'catch']);
      expect(screen.right[0]).toMatchObject({ label: 'Throw', disabled: true });
      expect(screen.right[1]).toMatchObject({ label: 'Catch', icon: 'shield', variant: 'secondary', cooldownMs: CATCH_LOCK_MS });
      expect(screen.status).toMatchObject({ icon: side, pips: { filled: 0, total: WIN_ROUNDS } });
    }
  });

  it('deals teams by seat, left then right on the score strip, and lines them up on their own sides', () => {
    const t = start({ players: 12 });
    t.run(50);
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p3', 'p5', 'p7', 'p9', 'p11', 'p2', 'p4', 'p6', 'p8', 'p10', 'p12']);
    for (let i = 1; i <= 12; i++) {
      const at = t.avatarOf(`p${i}`)!;
      expect(at.x < MID_X).toBe(i % 2 === 1);
      expect(status(t, `p${i}`).icon).toBe(i % 2 === 1 ? 'arrow-left' : 'arrow-right');
    }
  });

  it('picks up a ball and hits: the phone says who did it, the spare brings the first one out back, and the last side standing wins', async () => {
    // Two on the left; p2 alone on the right, with the spare.
    const t = start({ players: 3 });
    t.run(50);
    expect(t.avatarOf('p2')!.x).toBeGreaterThan(MID_X);
    await playUntil(t, ['p1', 'p3'], () => status(t, 'p2').title === 'Out', 30_000);
    expect(status(t, 'p2')).toMatchObject({ title: 'Out', tone: 'bad' });
    expect(['by P1', 'by P3']).toContain(status(t, 'p2').text);
    expect(t.sfx).toContain('throw');
    expect(t.sfx).toContain('eliminated');
    await t.runUntil(() => t.screen('p2')!.template === 'gamepad', 3000);
    expect(t.sfx).toContain('jump');
    expect(t.hud.banners).not.toContain('Left wins');
    await playUntil(t, ['p1', 'p3'], () => t.hud.banners.includes('Left wins'), 60_000);
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win', icon: 'crown', tone: 'good', pips: { filled: 1, total: WIN_ROUNDS } });
    // The last one out sees who got them first.
    expect(status(t, 'p2')).toMatchObject({ title: 'Out', tone: 'bad' });
    t.run(1300);
    expect(status(t, 'p2')).toMatchObject({ title: 'Round lost', tone: 'bad' });
    const strip = t.hud.scores.at(-1)!;
    expect(Number(strip.find((s) => s.playerId === 'p1')!.value) + Number(strip.find((s) => s.playerId === 'p3')!.value)).toBe(2);
  });

  it('catches with a late press: the thrower is out, and the catcher is named', async () => {
    const t = start({ players: 3 });
    // p2 waits for the ball to land on them, then presses; the press takes 100 ms to arrive.
    await playUntil(t, ['p1'], () => t.avatarOf('p2')?.options.expression === 'hit', 30_000);
    t.run(100);
    t.link.event('p2', 'catch', { n: 'down' });
    t.run(50);
    expect(status(t, 'p1')).toMatchObject({ title: 'Caught', text: 'by P2', tone: 'bad' });
    expect(t.hud.banners).toContain('P2 catches');
    expect(t.sfx).toContain('score');
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.out).toBe(true);
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p2')!.value).toBe(1);
    expect(t.screen('p2')!.template).toBe('gamepad');
    expect(hasBall(t, 'p2')).toBe(true);
  });

  it('shows the last player out on a side who got them, then Round lost', async () => {
    // Hit.
    const t = start({ players: 2 });
    await playUntil(t, ['p1'], () => t.hud.banners.includes('Left wins'), 30_000);
    expect(status(t, 'p2')).toMatchObject({ title: 'Out', text: 'by P1', tone: 'bad' });
    t.run(1000);
    expect(status(t, 'p2').title).toBe('Out');
    t.run(300);
    expect(status(t, 'p2')).toMatchObject({ title: 'Round lost', tone: 'bad' });
    expect(status(t, 'p1')).toMatchObject({ title: 'Round win' });

    // Caught: the thrower was the last of their side.
    const c = start({ players: 2 });
    await playUntil(c, ['p1'], () => c.avatarOf('p2')?.options.expression === 'hit', 30_000);
    c.run(100);
    c.link.event('p2', 'catch', { n: 'down' });
    c.run(50);
    expect(c.hud.banners).toContain('Right wins');
    expect(status(c, 'p1')).toMatchObject({ title: 'Caught', text: 'by P2', tone: 'bad' });
    c.run(1300);
    expect(status(c, 'p1')).toMatchObject({ title: 'Round lost', tone: 'bad' });
  });

  it('calls a press that comes too late a hit', async () => {
    const t = start({ players: 3 });
    await playUntil(t, ['p1'], () => t.avatarOf('p2')?.options.expression === 'hit', 30_000);
    t.run(300);
    t.link.event('p2', 'catch', { n: 'down' });
    t.run(50);
    expect(status(t, 'p2')).toMatchObject({ title: 'Out', text: 'by P1' });
    expect(t.hud.banners).not.toContain('P2 catches');
  });

  it('closes the back walls from 50 s, ticks the last seconds, and calls a round still level at 90 s a draw', async () => {
    const t = start({ players: 2 });
    t.run(CLOSE_FROM_MS - 1000);
    expect(t.hud.banners).toContain('Closing in');
    await t.runUntil(() => t.hud.banners.includes('Draw'), ROUND_MS);
    expect(t.sfx.filter((s) => s === 'tick').length).toBe(10);
    expect(status(t, 'p1')).toMatchObject({ title: 'Draw' });
  });

  it('saves each round, and a refresh replays it with sides and wins kept', async () => {
    const t = start({ players: 3 });
    expect(t.saved()).toMatchObject({ round: 1, teams: { p1: 0, p2: 1, p3: 0 }, wins: [0, 0] });
    await playUntil(t, ['p1', 'p3'], () => t.saved()?.round === 2, 120_000);
    const saved = t.saved()!;
    expect(saved.wins).toEqual([1, 0]);
    expect(saved.hits.p1 + saved.hits.p3).toBeGreaterThanOrEqual(2);

    const back = start({ players: 3, resume: saved });
    expect(back.saved()).toEqual(saved);
    expect(status(back, 'p2')).toMatchObject({ icon: 'arrow-right', pips: { filled: 0, total: WIN_ROUNDS } });
    expect(status(back, 'p1').pips).toEqual({ filled: 1, total: WIN_ROUNDS });
  });

  it('saves the next round as a round ends, so a refresh in the break goes on to it with the score kept', async () => {
    const t = start({ players: 2 });
    await playUntil(t, ['p1'], () => t.hud.banners.includes('Left wins'), 120_000);
    // Still in the break: no card yet.
    expect(t.hud.interstitials).toEqual([]);
    const saved = t.saved()!;
    expect(saved).toMatchObject({ round: 2, wins: [1, 0], hits: { p1: 1, p2: 0 } });

    const back = start({ players: 2, resume: saved });
    expect(back.saved()).toEqual(saved);
    expect(status(back, 'p1').pips).toEqual({ filled: 1, total: WIN_ROUNDS });
    expect(back.screen('p1')!.template).toBe('gamepad');
    expect(back.session.state).not.toBe('ended');
  });

  it('goes straight to the results when refreshed after the deciding round', async () => {
    const t = start({ players: 2 });
    await playUntil(t, ['p1'], () => t.hud.banners.filter((b) => b === 'Left wins').length === WIN_ROUNDS, 600_000);
    const saved = t.saved()!;
    expect(saved).toMatchObject({ round: WIN_ROUNDS + 1, wins: [WIN_ROUNDS, 0] });

    const back = start({ players: 2, resume: saved });
    await settle();
    expect(back.session.state).toBe('ended');
    const outcome = back.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p1'], ['p2']]);
    expect(outcome.result.awards).toEqual([{ playerId: 'p1', title: 'Most hits', value: String(WIN_ROUNDS) }]);
    expect(back.hud.interstitials).toEqual([]);
  });

  it('goes straight to the results when refreshed after the last round, level: a draw', async () => {
    const saved: Saved = { round: MAX_ROUNDS + 1, teams: { p1: 0, p2: 1 }, wins: [2, 2], hits: { p1: 3, p2: 2 }, catches: { p1: 0, p2: 1 } };
    const back = start({ players: 2, resume: saved });
    await settle();
    expect(back.session.state).toBe('ended');
    const outcome = back.ended[0]!;
    if (outcome.type !== 'finished') throw new Error('not finished');
    expect(outcome.result.placements).toEqual([['p1', 'p2']]);
  });

  it('plays to three round wins with two players, then places the winning side first', async () => {
    const t = start({ players: 2 });
    await playUntil(t, ['p1'], () => t.session.state === 'ended', 600_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p1'], ['p2']]);
    expect(outcome.result.awards).toEqual([{ playerId: 'p1', title: 'Most hits', value: '3' }]);
    expect(t.hud.interstitials).toEqual(['Round 2', 'Round 3']);
  });

  it('plays a whole game with twelve players, six a side', async () => {
    const t = start({ players: 12 });
    const left = ['p1', 'p3', 'p5', 'p7', 'p9', 'p11'];
    await playUntil(t, left, () => t.session.state === 'ended', 900_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([left, ['p2', 'p4', 'p6', 'p8', 'p10', 'p12']]);
    expect(outcome.result.awards?.[0]).toMatchObject({ title: 'Most hits' });
    expect(t.sfx).toContain('round-end');
  });

  it('takes a kicked player off at once, and evens the sides at the next round', async () => {
    const t = start({ players: 5 });
    t.run(200);
    t.link.remove('p2');
    t.run(50);
    expect(t.avatarOf('p2')).toBeUndefined();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p3', 'p5', 'p4']);
    t.link.remove('p4');
    // The right side is empty: the left wins the round, and one of them crosses over.
    await t.runUntil(() => t.hud.interstitials.includes('Round 2'), 10_000);
    await settle();
    expect(t.hud.banners).toContain('Left wins');
    expect(t.saved()!.round).toBe(2);
    expect(t.saved()!.teams).toEqual({ p1: 0, p3: 0, p5: 1 });
    expect(status(t, 'p5').icon).toBe('arrow-right');
  });

  it('shows a player whose phone has gone as asleep, and drops their ball after a while', async () => {
    const t = start({ players: 2 });
    // p1 fetches a ball, then their phone goes.
    const bot = makeBot(t, 'p1', 0);
    await t.runUntil(() => {
      bot();
      return hasBall(t, 'p1');
    }, 10_000);
    t.link.axis('p1', 'move', 0, 0);
    t.link.disconnect('p1');
    t.run(100);
    expect(t.avatarOf('p1')!.options.expression).toBe('asleep');
    expect(hasBall(t, 'p1')).toBe(true);
    t.run(3100);
    expect(hasBall(t, 'p1')).toBe(false);
    // And it stays down: asleep, they never pick it up again.
    const pickups = t.sfx.filter((s) => s === 'pickup').length;
    t.run(5000);
    expect(hasBall(t, 'p1')).toBe(false);
    expect(t.sfx.filter((s) => s === 'pickup').length).toBe(pickups);
    t.link.reconnect('p1');
    t.run(100);
    expect(t.avatarOf('p1')!.options.expression).not.toBe('asleep');
  });

  it('stops when fewer than two players are left', () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p3');
    t.link.remove('p2');
    t.run(100);
    expect(t.session.state).toBe('ended');
  });
});
