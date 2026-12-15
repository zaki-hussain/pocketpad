// Lane Dash on the real session with a fake room: phones, heats, checkpoints,
// players leaving and dropping, and whole games at one and twelve players.

import { afterEach, describe, expect, it } from 'vitest';

import { laneY } from '../../client/src/games/lane-dash/art.ts';
import game, { DEFAULT_HEATS } from '../../client/src/games/lane-dash/host.ts';
import type { Saved } from '../../client/src/games/lane-dash/host.ts';
import { HALF, MAX_BOOSTS, Race, START_BOOSTS } from '../../client/src/games/lane-dash/race.ts';
import { makeTrack } from '../../client/src/games/lane-dash/track.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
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

/**
 * A copy of heat 1, fed the same sticks as the game, used to steer runners
 * round the crates the way a player watching the TV would.
 */
function autopilot(t: Play, dodgers: string[]) {
  const seed = t.saved()!.seed;
  const all = ids(t.link.players.length);
  const track = makeTrack(createRandom(seed), all.length);
  const race = new Race(track, createRandom(seed + 1).shuffle(all));
  let now = 0;
  return {
    race,
    /** One step: decides the dodgers' sticks, sends them, and steps the game and the copy. */
    step(): void {
      for (const id of dodgers) {
        const r = race.runners.get(id)!;
        let y = 0;
        if (r.state === 'running' && now - r.hopAt > 160) {
          const crate = track.crates.find((c) => c.lane === r.lane && c.x + c.w > r.x - HALF && c.x - r.x < 420);
          if (crate) {
            const free = [0, 1, 2].filter((l) => !track.crates.some((c) => c.lane === l && c.x + c.w > r.x - HALF && c.x - r.x < 520));
            const to = free.sort((a, b) => Math.abs(a - r.lane) - Math.abs(b - r.lane))[0];
            if (to !== undefined && to !== r.lane && r.armed) y = Math.sign(to - r.lane);
          }
        }
        t.link.axis(id, 'move', 0, y);
        race.steer(id, 0, y, now);
      }
      t.run(1000 / 60);
      race.step(1 / 60, now);
      now += 1000 / 60;
    },
  };
}

describe('Lane Dash', () => {
  it('gives every phone a stick, a Boost button with one boost, and its place', () => {
    const t = start({ players: 4 });
    for (const id of ids(4)) {
      const screen = t.screen(id) as GamepadScreen;
      expect(screen.template).toBe('gamepad');
      expect(screen.left).toMatchObject({ type: 'joystick', id: 'move' });
      expect(screen.right).toHaveLength(1);
      expect(screen.right[0]).toMatchObject({ id: 'boost', label: 'Boost', icon: 'boost', pips: { filled: START_BOOSTS, total: MAX_BOOSTS }, disabled: false });
      expect(screen.status).toMatchObject({ score: 0 });
      expect(screen.status!.place).toBeGreaterThanOrEqual(1);
    }
    expect(new Set(ids(4).map((id) => status(t, id).place)).size).toBe(4);
    expect(t.hud.scores.at(-1)).toHaveLength(4);
    expect(DEFAULT_HEATS).toBe(3);
  });

  it('moves a runner up a lane when its stick is flicked up', () => {
    const t = start({ players: 1 });
    t.run(200);
    const before = t.avatarOf('p1')!.y;
    t.link.axis('p1', 'move', 0, -1);
    t.run(50);
    t.link.axis('p1', 'move', 0, 0);
    t.run(400);
    const after = t.avatarOf('p1')!.y;
    expect(before - after).toBeGreaterThan(laneY(1) - laneY(0) - 30);
    expect(t.sfx).toContain('whoosh');
  });

  it('spends a boost on a tap of Boost', () => {
    const t = start({ players: 2 });
    t.run(300);
    t.link.event('p1', 'boost', { n: 'down' });
    t.run(50);
    const button = (t.screen('p1') as GamepadScreen).right[0]!;
    expect(button.pips).toEqual({ filled: START_BOOSTS - 1, total: MAX_BOOSTS });
    // None left: the button dims.
    expect(button).toMatchObject({ disabled: true });
    expect(t.sfx).toContain('boost');
    // Nothing left to spend: another tap does nothing.
    t.link.event('p1', 'boost', { n: 'down' });
    t.run(1500);
    expect(t.sfx.filter((s) => s === 'boost')).toHaveLength(1);
  });

  it('keeps the score strip off the how-to-play screen until GO', () => {
    const t = playGame(game, { players: 3 });
    active.push(t);
    expect(t.hud.scores).toHaveLength(0);
    expect(t.screen('p1')?.template).toBe('gamepad');
    t.link.remove('p3');
    expect(t.hud.scores).toHaveLength(0);
    t.go();
    expect(t.hud.scores.at(-1)).toHaveLength(2);
  });

  it('ignores Boost during the countdown', () => {
    const t = playGame(game, { players: 2 });
    active.push(t);
    t.link.event('p1', 'boost', { n: 'down' });
    t.go();
    t.run(100);
    expect(((t.screen('p1') as GamepadScreen).right[0]!.pips)!.filled).toBe(START_BOOSTS);
  });

  it('shows a caught runner what happened, and dims them on the strip', async () => {
    const t = start({ players: 3 });
    // Nobody steers: sooner or later the crates and the roller get someone.
    await t.runUntil(() => ids(3).some((id) => status(t, id).title === 'Caught'), 90_000);
    const caught = ids(3).find((id) => status(t, id).title === 'Caught')!;
    expect(status(t, caught)).toMatchObject({ title: 'Caught', icon: 'skull', tone: 'bad' });
    // No place with Caught: with nobody across the line, the last one caught would read "1st".
    expect(status(t, caught).place).toBeUndefined();
    expect(t.sfx).toContain('eliminated');
    expect(t.link.to(caught)).toContainEqual(['b', 'lose']);
    const strip = t.hud.scores.at(-1)!;
    if (ids(3).some((id) => status(t, id).title !== 'Caught')) expect(strip.find((s) => s.playerId === caught)?.out).toBe(true);
  });

  it('puts a runner who dodges everything across the line, first, with a point', async () => {
    const t = start({ players: 1, options: { heats: 1 } });
    const pilot = autopilot(t, ['p1']);
    let steps = 0;
    while (pilot.race.runners.get('p1')!.state === 'running' && steps++ < 60 * 80) pilot.step();
    expect(pilot.race.runners.get('p1')!.state).toBe('finished');
    t.run(100);
    expect(status(t, 'p1')).toMatchObject({ title: 'Finish', place: 1, icon: 'crown', tone: 'good' });
    expect(t.link.to('p1')).toContainEqual(['b', 'win']);
    expect(t.sfx).toContain('lap');
    expect(t.hud.banners).toContain('Finish');
    await t.runUntil(() => t.session.state === 'ended', 10_000);
    await settle();
    expect(t.ended[0]).toMatchObject({ type: 'finished', result: { placements: [['p1']] } });
    expect(t.hud.scores.at(-1)![0]!.value).toBe(1);
  });

  it('scores a heat: one point for each runner behind, one more for finishing', async () => {
    const t = start({ players: 3, options: { heats: 1 } });
    const pilot = autopilot(t, ['p1']);
    let steps = 0;
    while (!pilot.race.over && steps++ < 60 * 90) pilot.step();
    await t.runUntil(() => t.session.state === 'ended', 10_000);
    await settle();
    const p1 = pilot.race.runners.get('p1')!;
    const points = Number(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p1')!.value);
    const behind = [...pilot.race.runners.values()].filter((r) => r.place > p1.place).length;
    expect(points).toBe(behind + (p1.state === 'finished' ? 1 : 0));
    expect(p1.state).toBe('finished');
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type === 'finished') expect(outcome.result.placements[0]).toContain('p1');
  });

  it('runs the heats the host chose, then places everyone by points', async () => {
    const t = start({ players: 3, options: { heats: 2 } });
    await t.runUntil(() => t.session.state === 'ended', 300_000);
    await settle();
    expect(t.hud.interstitials).toEqual(['Heat 2']);
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements.flat().sort()).toEqual(ids(3));
    const points = new Map(t.hud.scores.at(-1)!.map((s) => [s.playerId, Number(s.value)]));
    const order = outcome.result.placements.map((group) => points.get(group[0]!)!);
    expect([...order].sort((a, b) => b - a)).toEqual(order);
  });

  it('saves each heat, and a refresh replays it on the same track with points kept', async () => {
    const t = start({ players: 2 });
    expect(t.saved()).toMatchObject({ heat: 1, points: { p1: 0, p2: 0 }, wins: { p1: 0, p2: 0 } });
    const seed = t.saved()!.seed;
    await t.runUntil(() => t.saved()?.heat === 2, 120_000);
    const saved = t.saved()!;
    expect(saved.seed).not.toBe(seed);
    expect(saved.points.p1! + saved.points.p2!).toBeGreaterThanOrEqual(1);

    const back = start({ players: 2, resume: saved });
    expect(back.saved()).toMatchObject({ heat: 2, seed: saved.seed, points: saved.points });
    expect(status(back, 'p1').score).toBe(saved.points.p1);
    expect(back.hud.scores.at(-1)!.find((s) => s.playerId === 'p2')!.value).toBe(saved.points.p2);
  });

  it('saves a heat as it ends, with the next heat’s track, so a refresh in the break plays that heat', async () => {
    const t = start({ players: 3 });
    const first = t.saved()!;
    await t.runUntil(() => t.saved()?.heat === 2, 120_000);
    // Saved as the heat ends, before the break's card: the points as the strip shows them.
    const saved = t.saved()!;
    expect(t.hud.interstitials).toEqual([]);
    expect(saved.seed).not.toBe(first.seed);
    const strip = t.hud.scores.at(-1)!;
    expect(saved.points).toEqual(Object.fromEntries(strip.map((e) => [e.playerId, e.value])));
    expect(Object.values(saved.points).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);

    // The refresh: heat 2 straight away, on the track saved for it, nothing replayed or lost.
    const back = start({ players: 3, resume: saved });
    expect(back.saved()).toEqual(saved);
    expect(back.hud.scores.at(-1)!.map((e) => e.value)).toEqual(strip.map((e) => e.value));
    expect(back.screen('p1')?.template).toBe('gamepad');
    // Without one, heat 2 is run on that same track, with the same points.
    await t.runUntil(() => t.hud.interstitials.length > 0 && t.screen('p1')?.template === 'gamepad', 20_000);
    expect(t.saved()).toEqual(saved);
  });

  it('goes to the results on a refresh after the last heat, points kept', async () => {
    const saved: Saved = {
      heat: DEFAULT_HEATS + 1,
      seed: 999,
      points: { p1: 4, p2: 9, p3: 4 },
      wins: { p1: 1, p2: 2, p3: 0 },
      barges: { p1: 5, p2: 1, p3: 0 },
      grabs: { p1: 0, p2: 3, p3: 2 },
    };
    const t = playGame(game, { players: 3, resume: saved });
    active.push(t);
    // Under the platform's countdown: the final points, and places on the phones, no stick.
    expect(t.hud.scores.at(-1)!.map((e) => e.value)).toEqual([4, 9, 4]);
    expect(t.screen('p1')?.template).toBe('message');
    expect(status(t, 'p2')).toMatchObject({ place: 1, icon: 'crown', score: 9 });
    expect(status(t, 'p1')).toMatchObject({ place: 2, score: 4 });
    expect(status(t, 'p3')).toMatchObject({ place: 3, score: 4 });
    t.go();
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements).toEqual([['p2'], ['p1'], ['p3']]);
    expect(outcome.result.awards).toEqual([
      expect.objectContaining({ title: 'Most barges', playerId: 'p1', value: '5' }),
      expect.objectContaining({ title: 'Most boosts', playerId: 'p2', value: '3' }),
    ]);
    expect(t.hud.interstitials).toEqual([]);
  });

  it('goes to the results when the last heat ends, with no refresh', async () => {
    const t = start({ players: 2, options: { heats: 1 } });
    await t.runUntil(() => t.saved()?.heat === 2, 120_000);
    expect(t.session.state).not.toBe('ended');
    await t.runUntil(() => t.session.state === 'ended', 10_000);
    await settle();
    expect(t.ended[0]?.type).toBe('finished');
    expect(t.hud.interstitials).toEqual([]);
  });

  it('takes a kicked runner off the track and the strip at once', () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p2');
    t.run(100);
    expect(t.avatarOf('p2')).toBeUndefined();
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p3']);
  });

  it('ends the heat when the last runner still going is kicked', async () => {
    const t = start({ players: 2, options: { heats: 1 } });
    await t.runUntil(() => ids(2).some((id) => status(t, id).title === 'Caught'), 90_000);
    const left = ids(2).find((id) => status(t, id).title !== 'Caught')!;
    if (left) t.link.remove(left);
    await t.runUntil(() => t.session.state === 'ended', 10_000);
    await settle();
    expect(t.ended[0]?.type).toBeDefined();
  });

  it('shows a runner whose phone has gone as asleep, still running', () => {
    const t = start({ players: 2 });
    t.run(300);
    t.link.disconnect('p2');
    t.run(300);
    const asleep = t.avatarOf('p2')!;
    expect(asleep.options.expression).toBe('asleep');
    t.link.reconnect('p2');
    t.run(100);
    expect(t.avatarOf('p2')!.options.expression).not.toBe('asleep');
  });

  it('runs a whole game with twelve runners, barging and all', async () => {
    const t = start({ players: 12 });
    let n = 0;
    // Everyone flicks now and then, so lanes get crowded and runners collide.
    await t.runUntil(() => {
      n += 1;
      if (n % 15 === 0) {
        for (let i = 1; i <= 12; i++) {
          const k = (n / 15 + i) % 4;
          t.link.axis(`p${i}`, 'move', 0, k === 0 ? -1 : k === 2 ? 1 : 0);
        }
      }
      return t.session.state === 'ended';
    }, 400_000);
    await settle();
    const outcome = t.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    expect(outcome.result.placements.flat().sort()).toEqual(ids(12).sort());
    expect(t.sfx.some((s) => s === 'push' || s === 'bounce')).toBe(true);
    expect(t.hud.interstitials).toEqual(['Heat 2', 'Heat 3']);
  }, 30_000);

  it('keeps the phone told of its place during a heat', () => {
    const t = start({ players: 4 });
    t.link.axis('p1', 'move', -1, 0);
    t.run(3000);
    const places = ids(4).map((id) => status(t, id).place);
    expect(places.every((p) => p !== undefined && p >= 1 && p <= 4)).toBe(true);
  });
});
