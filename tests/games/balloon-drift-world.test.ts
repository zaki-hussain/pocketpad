// Balloon Drift's round as a world (drift.ts), stepped headlessly on the
// platform kit: floating with the view, ledges pushing balloons into the
// thorns, spikes, birds, stars, sections, the sky, Puff and bumps. Shafts are
// built from test sections, so each rule is checked on its own.

import { describe, expect, it } from 'vitest';
import game from '../../client/src/games/balloon-drift/host.ts';
import type { Saved } from '../../client/src/games/balloon-drift/host.ts';
import { cameraBounds, overlapsSolid, playArea, removePlatform, tileAt } from '../../client/src/games/_platform-kit/index.ts';
import {
  balloonBody,
  ceilingFor,
  createDrift,
  idleDrift,
  paceOf,
  puff,
  removeBalloon,
  stepDrift,
  upIds,
} from '../../client/src/games/balloon-drift/drift.ts';
import type { Drift, DriftEvent } from '../../client/src/games/balloon-drift/drift.ts';
import { COLS, INNER_COLS, SIGHT_TOP, WALL_COLS, assembleShaft, planShaft } from '../../client/src/games/balloon-drift/levels.ts';
import type { Section } from '../../client/src/games/balloon-drift/levels.ts';
import { BODY_H, BODY_W, CEILING, CRUISE_Y, LAST_ONE_PACE, PACE, PUFF_ACCEPT_MS } from '../../client/src/games/balloon-drift/rules.ts';
import { STEP_MS, clamp, rectsOverlap } from '../../client/src/sdk/helpers.ts';
import { playGame } from './harness.ts';

const EMPTY = '.'.repeat(INNER_COLS);
/** A test section: open, with some rows replaced. */
function section(name: string, rows: Record<number, string> = {}): Section {
  return { name, tier: 1, rows: Array.from({ length: 14 }, (_, r) => rows[r] ?? EMPTY) };
}
function shaft(...sections: Section[]) {
  return assembleShaft(sections.map((s) => ({ section: s, mirrored: false })));
}
/** Seeded shafts a round the test pilot climbs: 120 in all. */
const PILOT_SEEDS = 40;
const players = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);

function run(d: Drift, ms: number, stick: (id: string) => number = () => 0, until?: (e: DriftEvent[]) => boolean): DriftEvent[] {
  const events: DriftEvent[] = [];
  for (let t = 0; t < ms; t += STEP_MS) {
    events.push(...stepDrift(d, stick, STEP_MS));
    if (until?.(events)) break;
  }
  return events;
}
/** A balloon's centre in stage y. */
function screenY(d: Drift, id: string): number {
  const view = cameraBounds(d.cam);
  return ((balloonBody(d, id)!.y - view.y) * 1080) / view.h;
}
/**
 * A simple pilot: it finds the first thing above its balloon (rock, spikes,
 * a mover) and steers for a gap in it at least two cells wide, preferring
 * one it can line up with while still inside the gap it is in now, and the
 * side of it nearest a way through the next thing up. It never puffs.
 * Enough to show a shaft can be climbed with the stick alone.
 */
export function autopilotFor(d: Drift): (id: string) => number {
  const tile = d.level.tile;
  /** The highest row a player sees: SIGHT over a cruising envelope, under the score strip. Above it, the pilot knows nothing. */
  let seen = 0;
  const blocked = (col: number, row: number): boolean => {
    if (row < seen) return false;
    const kind = tileAt(d.world, col, row).kind;
    if (kind === 'solid' || kind === 'hazard') return true;
    const cell = { x: col * tile, y: row * tile, w: tile, h: tile };
    return d.world.state.platforms.some((p) => rectsOverlap(p, cell));
  };
  /** The gaps at least two cells wide through the thing at row `r`: their columns, and where a centre `half` wide fits. */
  const gapsAt = (r: number, half: number) => {
    const open = (c: number): boolean => [r - 1, r, r + 1].every((rr) => !blocked(c, rr));
    const gaps: { c0: number; c1: number; a: number; b: number }[] = [];
    for (let c = WALL_COLS; c < COLS - WALL_COLS; c++) {
      if (!open(c) || open(c - 1)) continue;
      let end = c;
      while (open(end + 1)) end++;
      if (end - c + 1 >= 2) gaps.push({ c0: c, c1: end, a: c * tile + half, b: Math.max(c * tile + half, (end + 1) * tile - half) });
      c = end;
    }
    return gaps;
  };
  return (id) => {
    const body = balloonBody(d, id);
    if (!body) return 0;
    seen = Math.ceil((cameraBounds(d.cam).y + SIGHT_TOP) / tile);
    const top = Math.floor((body.y - body.h / 2) / tile);
    const bottom = Math.floor((body.y + body.h / 2) / tile);
    const col = Math.floor(body.x / tile);
    const half = body.w / 2 + 4;

    // The gap it is in, or about to rise into: where its centre can go now.
    const clear = (c: number, from: number): boolean => {
      for (let r = from; r <= bottom; r++) if (blocked(c, r)) return false;
      return true;
    };
    // Under a ledge, only the rows it is in count: it has to slide out.
    const from = clear(col, top - 2) ? top - 2 : top;
    let lo = col;
    while (lo > 0 && clear(lo - 1, from)) lo--;
    let hi = col;
    while (hi < COLS - 1 && clear(hi + 1, from)) hi++;
    let runLo = lo * tile + half;
    let runHi = (hi + 1) * tile - half;
    if (runLo > runHi) runLo = runHi = ((lo + hi + 1) / 2) * tile;

    let target = clamp(body.x, runLo, runHi);
    const c0 = Math.floor((body.x - body.w / 2) / tile);
    const c1 = Math.floor((body.x + body.w / 2 - 1) / tile);
    // The first thing above, as far up as a player sees (the balloon cruises a little over halfway down).
    for (let r = top - 1; r >= top - 8; r--) {
      let hit = false;
      for (let c = c0; c <= c1; c++) if (blocked(c, r)) hit = true;
      if (!hit) continue;
      const gaps = gapsAt(r, half);
      // The next thing up over any of those gaps, and its gaps.
      let next: ReturnType<typeof gapsAt> = [];
      for (let r2 = r - 2; r2 >= r - 12 && next.length === 0; r2--) {
        if (gaps.some((g) => Array.from({ length: g.c1 - g.c0 + 1 }, (_, i) => g.c0 + i).some((c) => blocked(c, r2)))) next = gapsAt(r2, half);
      }
      // Something beside the top of the balloon makes a gap that way the long way round.
      const sideways = (x: number): boolean => {
        const to = Math.floor(x / tile);
        for (let c = Math.min(col, to); c <= Math.max(col, to); c++) if (blocked(c, top) || blocked(c, top + 1)) return true;
        return false;
      };
      let best = Infinity;
      for (const { a, b } of gaps) {
        // Where in this gap to be: nearest the next way through, else the middle.
        let aim = (a + b) / 2;
        let onward = 0;
        if (next.length > 0) {
          onward = Infinity;
          for (const n of next) {
            const lo2 = Math.max(a, n.a);
            const hi2 = Math.min(b, n.b);
            const here = lo2 <= hi2 ? (lo2 + hi2) / 2 : n.a > b ? b : a;
            const gap = lo2 <= hi2 ? 0 : Math.abs(clamp(here, n.a, n.b) - here);
            if (gap < onward) {
              onward = gap;
              aim = here;
            }
          }
          // Not right at the edge, where it gets caught.
          const inset = Math.min(32, (b - a) / 2);
          aim = clamp(aim, a + inset, b - inset);
        }
        // The point it can reach without leaving the gap it is in, if any.
        const meetLo = Math.max(a, runLo);
        const meetHi = Math.min(b, runHi);
        const inReach = meetLo <= meetHi;
        const point = inReach ? clamp(aim, meetLo, meetHi) : clamp(clamp(body.x, a, b), runLo, runHi);
        // What is left to cross after leaving this gap counts most: there is little time for it.
        const beyond = inReach ? 0 : 1000 + 3 * Math.abs(clamp(point, a, b) - point);
        const cost = Math.abs(point - body.x) + beyond + (sideways(point) ? 2000 : 0) + 0.5 * onward;
        if (cost < best) {
          best = cost;
          target = point;
        }
      }
      break;
    }
    // Where it would stop if it let go now: it brakes in time.
    const coast = body.x + body.vx * 0.3;
    return clamp((target - coast) / 3, -1, 1);
  };
}

const pops = (events: DriftEvent[]) => events.filter((e): e is Extract<DriftEvent, { type: 'pop' }> => e.type === 'pop');

describe('balloon drift world', () => {
  it('spreads the balloons across the pad at cruising height, clear of rock', () => {
    const d = createDrift(1, 3, players(5), shaft(section('A')));
    const xs = players(5).map((id) => balloonBody(d, id)!.x);
    expect(xs).toEqual(xs.slice().sort((a, b) => a - b));
    expect(xs[0]).toBeGreaterThan(WALL_COLS * 64);
    expect(xs.at(-1)).toBeLessThan((WALL_COLS + INNER_COLS) * 64);
    for (const id of players(5)) {
      expect(screenY(d, id)).toBeCloseTo(CRUISE_Y, 0);
      expect(overlapsSolid(d.world, balloonBody(d, id)!)).toBe(false);
    }
  });

  it('holds balloons left alone at cruising height while the view climbs', () => {
    const d = createDrift(1, 3, players(3), shaft(section('A'), section('B'), section('C')));
    const top = cameraBounds(d.cam).y;
    const events = run(d, 6000);
    expect(pops(events)).toEqual([]);
    expect(top - cameraBounds(d.cam).y).toBeGreaterThan(PACE[0] * 4.5);
    for (const id of players(3)) expect(Math.abs(screenY(d, id) - CRUISE_Y)).toBeLessThan(30);
  });

  it('lets a ledge overhead push a balloon down into the thorns', () => {
    const d = createDrift(1, 3, players(3), shaft(section('Lid', { 11: '#'.repeat(INNER_COLS) })));
    const events = run(d, 20_000, () => 0, (e) => pops(e).length === 3);
    expect(pops(events).map((e) => e.cause)).toEqual(['thorns', 'thorns', 'thorns']);
    expect(upIds(d)).toEqual([]);
  });

  it('saves a balloon that steers out from under the ledge', () => {
    const lid = section('Gap', { 11: '#'.repeat(INNER_COLS - 4) + '....' });
    const still = createDrift(1, 3, ['p1'], shaft(lid, section('A')));
    expect(pops(run(still, 15_000, () => 0, (e) => pops(e).length > 0)).map((e) => e.cause)).toEqual(['thorns']);
    const steered = createDrift(1, 3, ['p1'], shaft(lid, section('A')));
    const events = run(steered, 12_000, () => 1);
    expect(pops(events)).toEqual([]);
    expect(steered.sectionsDone).toBeGreaterThanOrEqual(1);
  });

  it('pops a balloon on spikes', () => {
    const d = createDrift(1, 3, players(2), shaft(section('Teeth', { 10: '#'.repeat(INNER_COLS), 11: 'v'.repeat(INNER_COLS) })));
    const events = run(d, 15_000, () => 0, (e) => pops(e).length === 2);
    expect(pops(events).map((e) => e.cause)).toEqual(['spikes', 'spikes']);
  });

  it('pops a balloon on a bird', () => {
    const d = createDrift(1, 3, players(12), shaft(section('Birds', { 11: 'b' + EMPTY.slice(1) })));
    expect(d.birds).toHaveLength(1);
    const events = run(d, 15_000, () => 0, (e) => pops(e).length > 0);
    expect(pops(events)[0]!.cause).toBe('bird');
  });

  it('keeps birds flying once the round is over, with the view standing still', () => {
    const d = createDrift(1, 3, players(1), shaft(section('Birds', { 11: 'b' + EMPTY.slice(1) })));
    const bird = (): number => d.world.state.platforms.find((p) => p.tag === 'bird')!.x;
    const top = cameraBounds(d.cam).y;
    const x0 = bird();
    for (let t = 0; t < 1000; t += STEP_MS) idleDrift(d, STEP_MS);
    expect(Math.abs(bird() - x0)).toBeGreaterThan(100);
    expect(cameraBounds(d.cam).y).toBe(top);
    expect(d.ms).toBeCloseTo(1000, -2);
  });

  it('gives a star to the first balloon to touch it, once', () => {
    // One star right above p1, one out of everyone's way.
    const d = createDrift(1, 3, ['p1'], shaft(section('Stars', { 9: '*' + EMPTY.slice(1, 12) + '*' + EMPTY.slice(13) })));
    const events = run(d, 12_000);
    expect(events.filter((e) => e.type === 'star')).toEqual([{ type: 'star', id: 'p1' }]);
    expect(d.stars.map((s) => s.takenAt !== null)).toEqual([false, true]);
  });

  it('scores each section for everyone still up, then reaches the sky', () => {
    const d = createDrift(1, 3, players(2), shaft(section('A'), section('B'), section('C')));
    const events = run(d, 60_000, () => 0, (e) => e.some((x) => x.type === 'sky'));
    expect(events.filter((e) => e.type === 'section')).toEqual([
      { type: 'section', ids: ['p1', 'p2'] },
      { type: 'section', ids: ['p1', 'p2'] },
      { type: 'section', ids: ['p1', 'p2'] },
    ]);
    expect(events.at(-1)).toEqual({ type: 'sky', ids: ['p1', 'p2'] });
    expect([...d.balloons.values()].map((b) => b.phase)).toEqual(['made', 'made']);
    expect(paceOf(d)).toBe(0);
  });

  it('puffs a balloon up above its neighbours, with a cooldown', () => {
    const d = createDrift(1, 3, players(2), shaft(section('A'), section('B')));
    run(d, 2000);
    expect(puff(d, 'p1')).toBe(true);
    expect(puff(d, 'p1')).toBe(false);
    run(d, 600);
    expect(screenY(d, 'p1')).toBeLessThan(screenY(d, 'p2') - 100);
    run(d, PUFF_ACCEPT_MS);
    expect(puff(d, 'p1')).toBe(true);
  });

  it('holds a balloon thrown upwards under the score strip, lower when it wraps to two rows', () => {
    for (const [n, ceiling] of [[2, CEILING], [12, playArea({ players: 12 }).y]] as const) {
      expect(ceilingFor(n)).toBe(ceiling);
      const d = createDrift(1, 3, players(n), shaft(section('A'), section('B'), section('C')));
      run(d, 2000);
      let top = Infinity;
      for (let t = 0; t < 1500; t += STEP_MS) {
        balloonBody(d, 'p1')!.vy = -1500;
        stepDrift(d, () => 0, STEP_MS);
        top = Math.min(top, screenY(d, 'p1') - (BODY_H / 2) * (1080 / cameraBounds(d.cam).h));
      }
      expect(top).toBeGreaterThanOrEqual(ceiling - 0.5);
      expect(top).toBeLessThan(ceiling + 1);
    }
    expect(playArea({ players: 12 }).y).toBeGreaterThan(CEILING);
  });

  it('bumps balloons that drift into each other apart', () => {
    const d = createDrift(1, 3, players(2), shaft(section('A'), section('B')));
    const events = run(d, 4000, (id) => (id === 'p1' ? 1 : -1), (e) => e.some((x) => x.type === 'bump'));
    expect(events.some((e) => e.type === 'bump')).toBe(true);
    run(d, 400);
    expect(Math.abs(balloonBody(d, 'p1')!.x - balloonBody(d, 'p2')!.x)).toBeGreaterThan(BODY_W * 0.5);
  });

  it('climbs faster once one balloon is left, and drops a kicked one at once', () => {
    const d = createDrift(1, 3, players(2), shaft(section('A'), section('B')));
    run(d, 3000);
    expect(paceOf(d)).toBe(PACE[0]);
    removeBalloon(d, 'p2');
    expect(balloonBody(d, 'p2')).toBeUndefined();
    expect(d.balloons.has('p2')).toBe(false);
    expect(paceOf(d)).toBeCloseTo(PACE[0] * LAST_ONE_PACE);
  });

  it('plays the same round for the same seed and sticks', () => {
    const play = (): number[] => {
      const d = createDrift(2, 41, players(4), planShaft(2, 41));
      run(d, 8000, (id) => Math.sin(Number(id.slice(1)) + d.ms / 700));
      return players(4).flatMap((id) => [balloonBody(d, id)!.x, balloonBody(d, id)!.y]);
    };
    expect(play()).toEqual(play());
  });

  it('through the host: reaching the sky is saved at once, so a refresh while the balloons float away keeps it', () => {
    // A seed this pilot climbs alone, then the same climb through the host, the pilot
    // flying a copy of the round in step with the game (the same seed, sticks and steps).
    const climbs = (seed: number): boolean => {
      const d = createDrift(1, seed, ['p1']);
      return run(d, 120_000, autopilotFor(d), (e) => e.some((x) => x.type === 'sky' || x.type === 'pop')).some((x) => x.type === 'sky');
    };
    let seed = 1;
    while (!climbs(seed)) seed++;
    const resume: Saved = { round: 1, seed, points: { p1: 4 }, stars: { p1: 1 }, summits: { p1: 0 } };
    const t = playGame<Saved>(game, { players: 1, resume });
    t.go();
    const copy = createDrift(1, seed, ['p1']);
    const pilot = autopilotFor(copy);
    let points = 4;
    let stars = 1;
    let sky = false;
    for (let ms = 0; ms < 120_000 && !sky; ms += STEP_MS) {
      t.link.axis('p1', 'steer', pilot('p1'), 0);
      const x = t.ctx.input.axis('p1', 'steer').x;
      t.run(STEP_MS);
      for (const e of stepDrift(copy, () => x, STEP_MS)) {
        if (e.type === 'section') points += 1;
        if (e.type === 'star') {
          points += 1;
          stars += 1;
        }
        if (e.type === 'sky') sky = true;
      }
    }
    expect(sky).toBe(true);
    expect(t.hud.banners).toContain('P1 made it');
    // Saved in the step it happened, long before the round's end at SKY_HOLD_MS.
    expect(t.saved()).toEqual({ round: 2, seed, points: { p1: points + 3 }, stars: { p1: stars }, summits: { p1: 1 } });
    t.session.destroy();
  });

  it('can be climbed to the sky by steering for the gaps seen under the score strip, in every round, even by the last one up', { timeout: 120_000 }, () => {
    const failed: string[] = [];
    for (const round of [1, 2, 3]) {
      for (let seed = 1; seed <= PILOT_SEEDS; seed++) {
        // Two balloons, one gone: the last one up climbs at the steepest pace.
        const d = createDrift(round, seed, ['p1', 'p2'], planShaft(round, seed));
        removeBalloon(d, 'p2');
        // Birds are dodged by timing, not by the shaft's shape: this pilot only steers.
        for (const bird of d.birds.splice(0)) removePlatform(d.world, bird.id);
        const events = run(d, 120_000, autopilotFor(d), (e) => e.some((x) => x.type === 'sky' || x.type === 'pop'));
        const end = events.find((x) => x.type === 'sky' || x.type === 'pop');
        if (end?.type === 'sky') continue;
        const at = d.plan.sections[d.sectionsDone];
        failed.push(`round ${round}, seed ${seed}, in ${at ? `${at.name}${at.mirrored ? ' (mirrored)' : ''}` : 'the sky'}: ${JSON.stringify(end)} at x ${Math.round(balloonBody(d, 'p1')?.x ?? 0)}`);
      }
    }
    expect(failed).toEqual([]);
  });
});
