// Balloon Drift's round as a world (drift.ts), stepped headlessly on the
// platform kit: floating with the view, ledges pushing balloons into the
// thorns, spikes, birds, stars, sections, the sky, Puff and bumps. Shafts are
// built from test sections, so each rule is checked on its own.

import { describe, expect, it } from 'vitest';
import { cameraBounds, makeTileset, overlapsSolid, parseLevel } from '../../client/src/games/_platform-kit/index.ts';
import {
  balloonBody,
  createDrift,
  paceOf,
  puff,
  removeBalloon,
  stepDrift,
  upIds,
} from '../../client/src/games/balloon-drift/drift.ts';
import type { Drift, DriftEvent } from '../../client/src/games/balloon-drift/drift.ts';
import { INNER_COLS, WALL_COLS, assembleShaft, planShaft } from '../../client/src/games/balloon-drift/levels.ts';
import type { Section } from '../../client/src/games/balloon-drift/levels.ts';
import { BODY_W, CRUISE_Y, LAST_ONE_PACE, PACE, PUFF_ACCEPT_MS } from '../../client/src/games/balloon-drift/rules.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';

/** The kit's bodies throw "not built yet" until its core lands. */
const KIT_READY = (() => {
  try {
    parseLevel({ grid: ['.'] }, makeTileset());
    return true;
  } catch {
    return false;
  }
})();

const EMPTY = '.'.repeat(INNER_COLS);
/** A test section: open, with some rows replaced. */
function section(name: string, rows: Record<number, string> = {}): Section {
  return { name, tier: 1, rows: Array.from({ length: 14 }, (_, r) => rows[r] ?? EMPTY) };
}
function shaft(...sections: Section[]) {
  return assembleShaft(sections.map((s) => ({ section: s, mirrored: false })));
}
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
const pops = (events: DriftEvent[]) => events.filter((e): e is Extract<DriftEvent, { type: 'pop' }> => e.type === 'pop');

describe.skipIf(!KIT_READY)('balloon drift world', () => {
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

  it('gives a star to the first balloon to touch it, once', () => {
    const d = createDrift(1, 3, ['p1'], shaft(section('Stars', { 9: EMPTY.slice(0, 11) + '**' + EMPTY.slice(13) })));
    const events = run(d, 12_000);
    expect(events.filter((e) => e.type === 'star')).toEqual([{ type: 'star', id: 'p1' }]);
    expect(d.stars.filter((s) => s.takenAt !== null)).toHaveLength(1);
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
});
