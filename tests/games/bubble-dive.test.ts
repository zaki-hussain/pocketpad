import { afterEach, describe, expect, it } from 'vitest';

import game, { BREAK_MS, SWIM } from '../../client/src/games/bubble-dive/host.ts';
import type { Saved } from '../../client/src/games/bubble-dive/host.ts';
import { CAVES, HOVER_MS, SAFE_MS, WATER_BOTTOM, WATER_TOP } from '../../client/src/games/bubble-dive/rules.ts';
import type { StatusPanelPart, TapScreen } from '../../shared/controller.ts';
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

const screen = (t: Play, id: string): TapScreen => t.screen(id) as TapScreen;
const status = (t: Play, id: string): StatusPanelPart => screen(t, id).status!;
const hold = (t: Play, id: string): void => t.link.event(id, SWIM, { n: 'down' });
const letGo = (t: Play, id: string): void => t.link.event(id, SWIM, { n: 'up', ms: 0 });
const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);

describe('Bubble Dive', () => {
  it('gives every phone the whole-screen Hold zone and its pearls', () => {
    const t = start();
    for (const id of ids(3)) {
      const s = screen(t, id);
      expect(s.template).toBe('tap');
      expect(s.zone).toMatchObject({ type: 'tap', id: SWIM, label: 'Hold' });
      expect(s.zone.disabled).toBeUndefined();
      expect(s.status).toMatchObject({ id: 'state', score: 0 });
    }
    expect(t.hud.scores.at(-1)).toHaveLength(3);
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: expect.any(Number) });
  });

  it('starts everyone hovering at different heights in the water', () => {
    const t = start({ players: 6 });
    t.run(500);
    const ys = ids(6).map((id) => t.avatarOf(id)!.y);
    expect(new Set(ys.map((y) => Math.round(y / 60))).size).toBe(6);
    for (const y of ys) {
      expect(y).toBeGreaterThan(WATER_TOP);
      expect(y).toBeLessThan(WATER_BOTTOM);
    }
  });

  it('rises while held and sinks when let go', () => {
    // The middle diver of three, with room above and below.
    const t = start();
    t.run(300);
    const before = t.avatarOf('p2')!.y;
    hold(t, 'p2');
    t.run(600);
    const up = t.avatarOf('p2')!.y;
    expect(up).toBeLessThan(before - 60);
    expect(t.avatarOf('p2')!.options.expression).toBe('happy');
    letGo(t, 'p2');
    t.run(1300);
    expect(t.avatarOf('p2')!.y).toBeGreaterThan(up + 60);
  });

  it('counts a pearl on the phone, on the score strip, and with a sound', async () => {
    // The middle diver of three starts level with one of the opening's pearls.
    const t = start({ players: 3 });
    await t.runUntil(() => (status(t, 'p2').score ?? 0) > 0, 4000);
    expect(t.sfx).toContain('pickup');
    expect(t.link.to('p2')).toContainEqual(['b', 'tap']);
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p2')?.value).toBe(status(t, 'p2').score);
  });

  it('shows Popped on the phone after a pop, then clears it', async () => {
    const t = start({ players: 1 });
    // Never holding, the diver sinks onto the floor bump and the screen edge pins it.
    await t.runUntil(() => status(t, 'p1').text === 'Popped', 20_000);
    expect(status(t, 'p1').tone).toBe('bad');
    expect(t.sfx).toContain('hit');
    expect(t.link.to('p1')).toContainEqual(['b', 'hit']);
    t.run(SAFE_MS + 100);
    expect(status(t, 'p1').text).toBeUndefined();
  });

  it('ends a cave with the zone off and the next named, and saves the next cave then: a refresh in the break goes on to it with the pearls kept', async () => {
    const t = start({ players: 2 });
    expect(t.saved()).toMatchObject({ cave: 1, pearls: { p1: 0, p2: 0 } });
    // A refresh mid-cave replays it.
    t.run(5000);
    expect(t.saved()).toMatchObject({ cave: 1 });
    let step = 0;
    await t.runUntil(() => {
      step += 1;
      if (step % 90 === 0) hold(t, 'p1');
      if (step % 90 === 40) letGo(t, 'p1');
      return screen(t, 'p1').zone.disabled === true;
    }, 70_000);
    expect(status(t, 'p1').title).toBe('Cave 2');
    expect(t.sfx).toContain('round-end');
    // Saved as the break begins, before the card.
    const saved = t.saved()!;
    expect(saved.cave).toBe(2);
    expect(saved.pearls.p1! + saved.pearls.p2!).toBeGreaterThan(0);
    const strip = new Map(t.hud.scores.at(-1)!.map((e) => [e.playerId, Number(e.value)]));
    expect(saved.pearls).toEqual({ p1: strip.get('p1'), p2: strip.get('p2') });
    await t.runUntil(() => t.hud.interstitials.length > 0, BREAK_MS + 1000);
    expect(t.hud.interstitials).toEqual(['Cave 2']);
    await t.runUntil(() => screen(t, 'p1').zone.disabled !== true, 2000);
    expect(t.saved()).toEqual(saved);

    const back = start({ players: 2, resume: saved });
    expect(screen(back, 'p1').zone.disabled).toBeUndefined();
    expect(status(back, 'p1').score).toBe(saved.pearls.p1);
    expect(back.saved()).toMatchObject({ cave: 2, seed: saved.seed, pearls: saved.pearls });
    expect(back.hud.scores.at(-1)!.find((s) => s.playerId === 'p2')?.value).toBe(saved.pearls.p2);
    expect(back.hud.interstitials).toEqual([]);
  }, 30_000);

  it('keeps the zone off with no title after the last cave, saves the end, and a refresh then goes to the results', async () => {
    const pearls = { p1: 4, p2: 9 };
    const zero = { p1: 0, p2: 0 };
    const t = start({ players: 2, resume: { cave: CAVES, seed: 99, pearls, clams: zero, thefts: zero } });
    await t.runUntil(() => screen(t, 'p1').zone.disabled === true, 60_000);
    expect(status(t, 'p1').title).toBeUndefined();
    const saved = t.saved()!;
    expect(saved.cave).toBe(CAVES + 1);
    const strip = new Map(t.hud.scores.at(-1)!.map((e) => [e.playerId, Number(e.value)]));
    expect(saved.pearls).toEqual({ p1: strip.get('p1'), p2: strip.get('p2') });
    // The zone stays off all through the break.
    await t.runUntil(() => {
      for (const id of ['p1', 'p2']) {
        const s = screen(t, id);
        if (s?.template === 'tap') expect(s.zone.disabled).toBe(true);
      }
      return t.ended.length > 0;
    }, BREAK_MS + 1000);
    expect(t.hud.interstitials).toEqual([]);

    // Refreshed in that break: straight to the results, with the saved totals.
    const back = start({ players: 2, resume: saved });
    await settle();
    expect(back.hud.timers).toEqual([]);
    const outcome = back.ended[0]!;
    expect(outcome.type).toBe('finished');
    if (outcome.type !== 'finished') return;
    const first = saved.pearls.p1! > saved.pearls.p2! ? 'p1' : 'p2';
    if (saved.pearls.p1 === saved.pearls.p2) expect(outcome.result.placements).toEqual([['p1', 'p2']]);
    else expect(outcome.result.placements[0]).toEqual([first]);
  }, 30_000);

  it('takes no pearls in the break, so the totals shown at a cave\'s end are the ones the next cave starts from', async () => {
    // Eight divers holding at random, as the checker's probe did. (The cave tests put a diver right on a pearl and an urchin after the end.)
    const n = 8;
    const t = start({ players: n, seed: 1 });
    let r = 10;
    const rand = (): number => (r = (r * 16807) % 2147483647) / 2147483647;
    const held = new Map<string, boolean>();
    let step = 0;
    await t.runUntil(() => {
      step += 1;
      if (step % 20 === 0) {
        for (const id of ids(n)) {
          const h = rand() < 0.5;
          if (h !== held.get(id)) (h ? hold : letGo)(t, id);
          held.set(id, h);
        }
      }
      return screen(t, 'p1').zone.disabled === true;
    }, 70_000);
    const stripOf = (k: number): Map<string, number> => new Map(t.hud.scores[k]!.map((e) => [e.playerId, Number(e.value)]));
    const at = t.hud.scores.length - 1;
    const atBreak = stripOf(at);
    const phones = ids(n).map((id) => status(t, id).score);
    const sounds = t.sfx.length;
    await t.runUntil(() => screen(t, 'p1').zone.disabled !== true, BREAK_MS + 2000);
    expect(t.sfx.slice(sounds).filter((x) => x === 'pickup' || x === 'score' || x === 'hit')).toEqual([]);
    for (let k = at; k < t.hud.scores.length; k++) expect(stripOf(k)).toEqual(atBreak);
    expect(ids(n).map((id) => status(t, id).score)).toEqual(phones);
    expect(t.saved()!.pearls).toEqual(Object.fromEntries(atBreak));
  }, 30_000);

  it('wakes a phone that comes back in the break hovering with the rest', async () => {
    const zero = { p1: 0, p2: 0 };
    const t = start({ players: 2, resume: { cave: CAVES, seed: 5, pearls: zero, clams: zero, thefts: zero } });
    t.run(HOVER_MS + 1000);
    t.link.disconnect('p1');
    await t.runUntil(() => screen(t, 'p2').zone.disabled === true, 60_000);
    t.run(300);
    t.link.reconnect('p1');
    t.run(100);
    const y = t.avatarOf('p1')!.y;
    t.run(1500);
    expect(t.avatarOf('p1')!.options.expression).not.toBe('asleep');
    expect(Math.abs(t.avatarOf('p1')!.y - y)).toBeLessThan(15);
  }, 30_000);

  for (const n of [1, 12]) {
    it(`finishes the last cave with ${n} ${n === 1 ? 'diver' : 'divers'} and places everyone by pearls`, async () => {
      // From the last cave's checkpoint, with pearls from the first two.
      const pearls = Object.fromEntries(ids(n).map((id, i) => [id, (i * 7) % 11]));
      const zero = Object.fromEntries(ids(n).map((id) => [id, 0]));
      const t = start({ players: n, resume: { cave: CAVES, seed: 99, pearls, clams: zero, thefts: zero } });
      // Everyone holds and lets go on their own rhythm.
      let step = 0;
      await t.runUntil(() => {
        step += 1;
        for (const [i, id] of ids(n).entries()) {
          const phase = (step + i * 17) % 120;
          if (phase === 0) hold(t, id);
          if (phase === 55) letGo(t, id);
        }
        return t.session.state === 'ended';
      }, 60_000);
      await settle();
      expect(t.hud.interstitials).toEqual([]);
      const outcome = t.ended[0]!;
      expect(outcome.type).toBe('finished');
      if (outcome.type !== 'finished') return;
      expect(outcome.result.placements.flat().sort()).toEqual(ids(n).sort());
      // Places follow the pearls on the strip.
      const strip = new Map(t.hud.scores.at(-1)!.map((s) => [s.playerId, Number(s.value)]));
      const order = outcome.result.placements.map((group) => strip.get(group[0]!)!);
      expect([...order].sort((a, b) => b - a)).toEqual(order);
      expect(t.music).toContain('tense');
    }, 30_000);
  }

  it('removes a kicked player at once', () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p2');
    t.run(100);
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p3']);
    expect(t.avatarOf('p2')).toBeUndefined();
  });

  it('draws a disconnected diver asleep, and lets it carry on when back', () => {
    const t = start({ players: 2 });
    t.run(HOVER_MS + 200);
    t.link.disconnect('p1');
    t.run(1500);
    expect(t.avatarOf('p1')!.options.expression).toBe('asleep');
    const score = status(t, 'p1').score;
    t.link.reconnect('p1');
    t.run(300);
    expect(t.avatarOf('p1')!.options.expression).not.toBe('asleep');
    expect(status(t, 'p1').score).toBe(score);
    hold(t, 'p1');
    t.run(100);
    expect(t.avatarOf('p1')!.options.expression).toBe('happy');
  });
});
