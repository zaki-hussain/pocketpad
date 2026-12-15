// Rooftop Rush on the real session: phones, hops and leaps, falls and the
// umbrella, scoring, the pack, checkpoints, players leaving and dozing off,
// and whole games at the smallest and largest player counts.

import { afterEach, describe, expect, it } from 'vitest';

import game, { DROP_MS, FALL_OUT_MS, UMBRELLA_REACH, topClear } from '../../client/src/games/rooftop-rush/host.ts';
import { TAG_STEPS, placeTags } from '../../client/src/games/rooftop-rush/tags.ts';
import type { Saved } from '../../client/src/games/rooftop-rush/host.ts';
import { RUNS, RUN_MS, STEPS, cameraSpeed } from '../../client/src/games/rooftop-rush/rules.ts';
import { TILE, buildSkyline } from '../../client/src/games/rooftop-rush/skyline.ts';
import type { Skyline } from '../../client/src/games/rooftop-rush/skyline.ts';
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

const tap = (t: Play, id: string): TapScreen | null => {
  const s = t.screen(id);
  return s?.template === 'tap' ? s : null;
};
const status = (t: Play, id: string): StatusPanelPart => {
  const s = t.screen(id)!;
  return s.template === 'tap' ? s.status! : (s as MessageScreen).status;
};
const down = (t: Play, id: string): void => t.link.event(id, 'jump', { n: 'down' });
const up = (t: Play, id: string, ms = 60): void => t.link.event(id, 'jump', { n: 'up', ms });
const press = (t: Play, id: string, holdMs: number): void => {
  down(t, id);
  t.run(holdMs);
  up(t, id, holdMs);
};
/** The highest point (smallest y) a player's avatar reaches over `ms`. */
const peak = (t: Play, id: string, ms: number): number => {
  let top = Infinity;
  for (let i = 0; i < ms / (1000 / 60); i++) {
    t.run(1000 / 60);
    top = Math.min(top, t.avatarOf(id)!.y);
  }
  return top;
};

/**
 * A fair test player: watches the skyline ahead of its runner and jumps at
 * the last good moment, leaping when a gap is wide or a step or tank is
 * tall, and only hopping under billboards.
 */
function bot(t: Play, sky: () => Skyline, ids: string[], speed: () => number): () => void {
  const next = new Map<string, number>();
  const releases: { id: string; at: number }[] = [];
  return () => {
    const now = t.ctx.time.now();
    for (const r of releases.splice(0)) {
      if (r.at <= now) up(t, r.id);
      else releases.push(r);
    }
    for (const id of ids) {
      if (!tap(t, id) || tap(t, id)!.zone.disabled) continue;
      if ((next.get(id) ?? 0) > now) continue;
      const a = t.avatarOf(id);
      if (!a) continue;
      const s = sky();
      const front = a.x + 22;
      const here = s.roof[Math.floor(a.x / TILE)] ?? -1;
      if (here < 0) continue;
      // The first column ahead that is not plain roof at this height.
      let c = Math.floor(front / TILE);
      while (c < s.cols && s.roof[c] === here && s.rows[here - 1]![c] === '.') c++;
      const dist = c * TILE - front;
      const v = speed();
      const rowAbove = s.rows[here - 1]![c];
      let leap = false;
      let trigger = v * 0.05 + 6;
      if (s.roof[c]! < 0) {
        let w = 0;
        while (s.roof[c + w]! < 0) w++;
        const rise = here - (s.roof[c + w] ?? here);
        leap = w >= 4 || rise >= 2;
        if (s.rows.some((row, r) => r < here && /s/.test(row.slice(c - 3, c + 1)))) leap = false;
        if (rise >= 1 || leap) trigger = v * 0.1 + 6;
      } else if (s.roof[c]! < here) {
        leap = here - s.roof[c]! >= 2;
        trigger = v * (leap ? 0.2 : 0.14);
      } else if (rowAbove === 'c' || rowAbove === 't') {
        leap = rowAbove === 't';
        trigger = v * (leap ? 0.2 : 0.14);
      } else continue;
      if (dist > trigger) continue;
      down(t, id);
      releases.push({ id, at: now + (leap ? 200 : 40) });
      next.set(id, now + 350);
    }
  };
}

describe('Rooftop Rush', () => {
  it('gives every phone the whole-screen Jump with its score', () => {
    const t = start();
    for (const id of ['p1', 'p2', 'p3']) {
      const s = tap(t, id)!;
      expect(s.zone).toMatchObject({ type: 'tap', id: 'jump', label: 'Jump' });
      expect(s.zone.disabled).toBeFalsy();
      expect(s.status).toMatchObject({ score: 0 });
    }
    expect(t.hud.scores.at(-1)).toHaveLength(3);
    expect(t.hud.timers.at(-1)).toMatchObject({ totalMs: RUN_MS });
  });

  it('leaves the score strip off how-to-play on a fresh start, and shows it from GO', () => {
    const t = playGame(game, { players: 12 });
    active.push(t);
    expect(t.hud.scores).toHaveLength(0);
    t.go();
    expect(t.hud.scores.at(-1)).toHaveLength(12);
  });

  it('saves a checkpoint with the skyline seed at the start of a run', () => {
    const t = start();
    expect(t.saved()).toMatchObject({ run: 1, points: { p1: 0, p2: 0, p3: 0 } });
    expect(t.saved()!.seed).toBeGreaterThan(0);
  });

  it('a tap hops, a hold leaps higher', () => {
    const t = start({ players: 2 });
    t.run(300);
    const ground = t.avatarOf('p1')!.y;
    down(t, 'p1');
    up(t, 'p1', 40);
    down(t, 'p2');
    const hop = peak(t, 'p1', 150);
    const leapStart = peak(t, 'p2', 0);
    void leapStart;
    let leap = Infinity;
    let hopTop = hop;
    for (let i = 0; i < 50; i++) {
      t.run(1000 / 60);
      hopTop = Math.min(hopTop, t.avatarOf('p1')!.y);
      leap = Math.min(leap, t.avatarOf('p2')!.y);
    }
    up(t, 'p2', 900);
    const hopRise = ground - hopTop;
    const leapRise = ground - leap;
    expect(hopRise).toBeGreaterThan(1.3 * TILE);
    expect(hopRise).toBeLessThan(2.1 * TILE);
    expect(leapRise).toBeGreaterThan(3 * TILE);
    expect(leapRise).toBeLessThan(4 * TILE);
    expect(t.sfx.filter((s) => s === 'jump').length).toBeGreaterThanOrEqual(3);
  });

  it('a runner who never jumps falls at the first gap, then floats back under an umbrella', async () => {
    const t = start({ players: 1 });
    await t.runUntil(() => t.sfx.includes('fall'), 12_000);
    expect(tap(t, 'p1')!.zone.disabled).toBe(true);
    expect(t.hud.scores.at(-1)![0]).toMatchObject({ out: true });
    const fellAt = t.ctx.time.now();
    await t.runUntil(() => !tap(t, 'p1')!.zone.disabled, 6_000);
    expect(t.ctx.time.now() - fellAt).toBeGreaterThanOrEqual(FALL_OUT_MS + DROP_MS - 20);
    expect(t.sfx).toContain('bounce');
    expect(t.hud.scores.at(-1)![0]).toMatchObject({ out: false });
    // Coming back is not a landing: still no points.
    expect(status(t, 'p1').score).toBe(0);
  });

  it('scores buildings for a runner who jumps well, and builds a streak', async () => {
    const t = start({ players: 1 });
    const seed = t.saved()!.seed;
    const sky = buildSkyline(seed);
    const play = bot(t, () => sky, ['p1'], () => cameraSpeed(t.ctx.time.now()));
    let best = 0;
    await t.runUntil(() => {
      play();
      best = Math.max(best, status(t, 'p1').score ?? 0);
      return t.ctx.time.now() >= 25_000;
    }, 30_000);
    expect(best).toBeGreaterThan(10);
    expect(t.sfx).toContain('score');
    expect(status(t, 'p1').text ?? '').toMatch(/^(x2|x3|)$/);
  });

  it('speeds up four times a run, with a banner each time', async () => {
    const t = start({ players: 1 });
    await t.runUntil(() => t.ctx.time.now() >= RUN_MS - 100, RUN_MS);
    expect(t.hud.banners.filter((b) => b === 'Faster')).toHaveLength(STEPS);
  });

  it('runs three runs and ends with placements, at one player', async () => {
    const t = start({ players: 1 });
    await t.runUntil(() => t.ended.length > 0, RUNS * (RUN_MS + 6000));
    await settle();
    expect(t.hud.interstitials).toEqual(['Run 2', 'Run 3']);
    const result = (t.ended[0] as { type: 'finished'; result: { placements: string[][] } }).result;
    expect(result.placements).toEqual([['p1']]);
  });

  it('plays a whole game with twelve and places everyone', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `p${i + 1}`);
    const t = start({ players: 12 });
    let seed = t.saved()!.seed;
    let sky = buildSkyline(seed);
    const play = bot(t, () => sky, ids.slice(0, 6), () => cameraSpeed((t.ctx.time.now() % (RUN_MS + 2600)) % RUN_MS));
    await t.runUntil(() => {
      if (t.ended.length > 0) return true;
      const s = t.saved();
      if (s && s.seed !== seed) {
        seed = s.seed;
        sky = buildSkyline(seed);
      }
      if (s?.run === 1) play();
      return false;
    }, RUNS * (RUN_MS + 6000));
    await settle();
    const result = (t.ended[0] as { type: 'finished'; result: { placements: string[][]; awards: { title: string }[] } }).result;
    expect(result.placements.flat().sort()).toEqual(ids.slice().sort());
    expect(result.awards.map((a) => a.title)).toContain('Longest streak');
  });

  it('puts the leader at the front of the pack', async () => {
    const t = start({ players: 3 });
    const sky = buildSkyline(t.saved()!.seed);
    const play = bot(t, () => sky, ['p3'], () => cameraSpeed(t.ctx.time.now()));
    const score = (id: string): number => status(t, id).score ?? 0;
    await t.runUntil(() => {
      play();
      return score('p3') >= Math.max(score('p1'), score('p2')) + 3;
    }, 40_000);
    // It slides to the front slot (and catches up there if a wall held it back).
    await t.runUntil(() => {
      play();
      const xs = ['p1', 'p2', 'p3'].map((id) => (tap(t, id)?.zone.disabled ? undefined : t.avatarOf(id)?.x));
      return xs.every((x) => x !== undefined) && xs[2]! > Math.max(xs[0]!, xs[1]!) + 40;
    }, 10_000);
  });

  it('resumes a run from its checkpoint with the earlier points', () => {
    const t = start({ players: 2, resume: { run: 2, seed: 4242, points: { p1: 30, p2: 12 }, best: { p1: 9, p2: 4 }, leaps: { p1: 2, p2: 1 }, falls: { p1: 1, p2: 3 }, order: ['p1', 'p2'] } });
    expect(status(t, 'p1').score).toBe(30);
    expect(status(t, 'p2').score).toBe(12);
    expect(t.saved()).toMatchObject({ run: 2, seed: 4242, points: { p1: 30, p2: 12 } });
    t.run(1000);
    expect(t.hud.scores.at(-1)!.map((s) => s.value)).toEqual([30, 12]);
  });

  it('saves the run just played before the break, with the next run\'s seed', async () => {
    const t = start({ players: 2 });
    const first = t.saved()!.seed;
    const sky = buildSkyline(first);
    const play = bot(t, () => sky, ['p2'], () => cameraSpeed(t.ctx.time.now()));
    await t.runUntil(() => {
      play();
      return t.screen('p1')?.template === 'message';
    }, RUN_MS + 1000);
    const saved = t.saved()!;
    expect(saved.run).toBe(2);
    expect(saved.seed).not.toBe(first);
    expect(saved.points).toEqual({ p1: status(t, 'p1').score, p2: status(t, 'p2').score });
    expect(saved.points.p2).toBeGreaterThan(0);
    // The next run is played on the skyline saved for it.
    await t.runUntil(() => tap(t, 'p1') !== null, 10_000);
    expect(t.saved()).toMatchObject({ run: 2, seed: saved.seed, points: saved.points });
  });

  it('a refresh in the last break comes back to the results, points kept, with no Jump on the phones', async () => {
    const t = playGame(game, { players: 2, resume: { run: RUNS + 1, seed: 99, points: { p1: 12, p2: 40 }, best: { p1: 5, p2: 9 }, leaps: { p1: 0, p2: 3 }, falls: { p1: 4, p2: 1 }, order: ['p2', 'p1'] } });
    active.push(t);
    // Under the platform's countdown: the strip with the final points, the phones with their places.
    expect(t.hud.scores.at(-1)!.map((s) => s.value)).toEqual([12, 40]);
    expect(t.hud.timers).toHaveLength(0);
    expect(t.screen('p1')?.template).toBe('message');
    expect(status(t, 'p2')).toMatchObject({ place: 1, icon: 'crown' });
    expect(status(t, 'p1')).toMatchObject({ place: 2, score: 12 });
    t.go();
    await settle();
    const result = (t.ended[0] as { type: 'finished'; result: { placements: string[][]; awards: { title: string; playerId: string }[] } }).result;
    expect(result.placements).toEqual([['p2'], ['p1']]);
    expect(result.awards).toEqual(expect.arrayContaining([expect.objectContaining({ title: 'Big leaper', playerId: 'p2' })]));
  });

  it('names a tie at the top after a run', async () => {
    const t = start({ players: 3, resume: { run: 1, seed: 77, points: { p1: 9, p2: 9, p3: 2 }, best: { p1: 0, p2: 0, p3: 0 }, leaps: { p1: 0, p2: 0, p3: 0 }, falls: { p1: 0, p2: 0, p3: 0 }, order: ['p1', 'p2', 'p3'] } });
    // Asleep runners score nothing: the top two stay tied through the run.
    for (const id of ['p1', 'p2', 'p3']) t.link.disconnect(id);
    await t.runUntil(() => t.hud.banners.some((b) => / lead$/.test(b)), RUN_MS + 1000);
    const [a, b] = t.ctx.players;
    expect(t.hud.banners.at(-1)).toBe(`${a!.name} and ${b!.name} lead`);
  });

  it('keeps every name tag near its runner in a tight pack, and under the strip', () => {
    // Twelve runners 47 px apart on one roof, tags about 100 px wide, the leader's placed first.
    const h = 40;
    const tags = Array.from({ length: 12 }, (_, i) => ({ rect: { x: 900 - 47 * i - 50, y: 560, w: 100, h }, up: true }));
    const placed = placeTags(tags, 218);
    placed.forEach((r, i) => {
      expect(r).not.toBeNull();
      expect(tags[i]!.rect.y - r!.y).toBeGreaterThanOrEqual(0);
      expect(tags[i]!.rect.y - r!.y).toBeLessThanOrEqual(TAG_STEPS * h);
    });
    // Neighbours are kept apart: no tag sits on the one placed just before it.
    for (let i = 1; i < placed.length; i++) expect(placed[i]!.y === placed[i - 1]!.y && Math.abs(placed[i]!.x - placed[i - 1]!.x) < 100).toBe(false);
    // Floaters' tags hang down, never far; a high leaper's stops at the strip; a floater's above it waits.
    const floaters = placeTags([{ rect: { x: 300, y: 450, w: 100, h }, up: false }, { rect: { x: 320, y: 450, w: 100, h }, up: false }], 218);
    expect(floaters[1]!.y - 450).toBeGreaterThan(0);
    expect(floaters[1]!.y - 450).toBeLessThanOrEqual(TAG_STEPS * h);
    expect(placeTags([{ rect: { x: 300, y: 150, w: 100, h }, up: true }], 218)[0]!.y).toBe(218);
    expect(placeTags([{ rect: { x: 300, y: 150, w: 100, h }, up: false }], 218)[0]).toBeNull();
  });

  it('removes a kicked player at once', () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.remove('p2');
    t.run(100);
    expect(t.hud.scores.at(-1)!.map((s) => s.playerId)).toEqual(['p1', 'p3']);
    expect(t.avatarOf('p2')).toBeUndefined();
  });

  it('floats a disconnected player asleep, then drops them back in', async () => {
    const t = start({ players: 3 });
    t.run(500);
    t.link.disconnect('p3');
    t.run(200);
    expect(t.avatarOf('p3')!.options.expression).toBe('asleep');
    expect(t.hud.scores.at(-1)!.find((s) => s.playerId === 'p3')).toMatchObject({ out: true });
    expect(tap(t, 'p3')!.zone.disabled).toBe(true);
    t.run(3000);
    expect(t.avatarOf('p3')!.options.expression).toBe('asleep');
    t.link.reconnect('p3');
    await t.runUntil(() => t.hud.scores.at(-1)!.find((s) => s.playerId === 'p3')!.out === false, 5000);
    expect(t.avatarOf('p3')!.options.expression).not.toBe('asleep');
    expect(tap(t, 'p3')!.zone.disabled).toBeFalsy();
  });

  it('keeps floaters and runners coming back under the score strip, at twelve', async () => {
    const t = start({ players: 12 });
    const clear = topClear(12);
    expect(clear).toBeGreaterThan(200);
    const umbrellaTop = (id: string): number => (t.avatarOf(id)?.y ?? Infinity) - UMBRELLA_REACH;
    t.run(500);
    t.link.disconnect('p12');
    let top = Infinity;
    for (let i = 0; i < 120; i++) {
      t.run(1000 / 60);
      top = Math.min(top, umbrellaTop('p12'));
    }
    expect(top).toBeLessThan(Infinity);
    expect(top).toBeGreaterThanOrEqual(clear);
    // p1 never jumps: it falls at the first gap and drops back in.
    let dropped = Infinity;
    await t.runUntil(() => t.sfx.includes('fall'), 12_000);
    await t.runUntil(() => {
      if (tap(t, 'p1')!.zone.disabled) dropped = Math.min(dropped, umbrellaTop('p1'));
      return t.sfx.includes('bounce');
    }, 6000);
    expect(dropped).toBeLessThan(Infinity);
    expect(dropped).toBeGreaterThanOrEqual(clear);
  });

  it('shows place and score between runs, with the crown for the leader', async () => {
    const t = start({ players: 2 });
    const sky = buildSkyline(t.saved()!.seed);
    const play = bot(t, () => sky, ['p2'], () => cameraSpeed(t.ctx.time.now()));
    await t.runUntil(() => {
      play();
      return t.screen('p1')?.template === 'message';
    }, RUN_MS + 1000);
    expect(status(t, 'p2')).toMatchObject({ place: 1, icon: 'crown', tone: 'good' });
    expect(t.hud.scores.at(-1)!.every((s) => !s.out)).toBe(true);
    expect(status(t, 'p1')).toMatchObject({ place: 2 });
    expect(t.hud.banners.at(-1)).toMatch(/leads$/);
  });
});
