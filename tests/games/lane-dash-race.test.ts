// Lane Dash's rules on their own: the race and the track, stepped with a fake clock.

import { describe, expect, it } from 'vitest';

import {
  BARGED,
  BARGE_COST,
  BODY,
  BOOST,
  BOOST_MS,
  CLASH,
  DRAFT,
  EASE,
  GRID_ROW,
  HALF,
  HOP_MS,
  IMMUNE_MS,
  LEASH,
  LEASH_RUNNERS,
  MAX_BOOSTS,
  MAX_GAP,
  PINNED,
  REPEAT_MS,
  ROLLER_SCREEN_X,
  RUN_SPEED,
  START_BOOSTS,
  TUMBLE,
  TUMBLE_MS,
  Race,
  cameraX,
  gridSpots,
  leashFor,
} from '../../client/src/games/lane-dash/race.ts';
import type { RaceEvents, Runner } from '../../client/src/games/lane-dash/race.ts';
import { CRATE_W, FINISH_X, FIRST_ROW_X, GRID_X, LAST_ROW_GAP, ROW_GAP_END, ROW_JITTER, makeTrack } from '../../client/src/games/lane-dash/track.ts';
import type { Track } from '../../client/src/games/lane-dash/track.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';

const DT = 1 / 60;
const STEP_MS = 1000 / 60;

const emptyTrack = (finishX = FINISH_X): Track => ({ finishX, crates: [], mud: [], boosts: [] });

/** A race with a game clock and a log of what it reported. */
function setUp(ids: string[], track: Track = emptyTrack()) {
  const log: string[] = [];
  const events: RaceEvents = {
    hop: (r) => log.push(`hop ${r.id}`),
    barge: (by, v, how) => log.push(`barge ${by.id} ${v.id} ${how}`),
    pinned: (v, by) => log.push(`pinned ${v.id} ${by.id}`),
    clash: (a, b) => log.push(`clash ${a.id} ${b.id}`),
    crash: (r, by) => log.push(`crash ${r.id}${by ? ` by ${by.id}` : ''}`),
    grab: (r) => log.push(`grab ${r.id}`),
    boost: (r) => log.push(`boost ${r.id}`),
    finish: (rs) => log.push(`finish ${rs.map((r) => r.id).join(',')}`),
    caught: (rs) => log.push(`caught ${rs.map((r) => r.id).join(',')}`),
  };
  const race = new Race(track, ids, events);
  let now = 0;
  const sticks = new Map<string, { x: number; y: number }>();
  const step = (): void => {
    for (const [id, s] of sticks) race.steer(id, s.x, s.y, now);
    race.step(DT, now);
    now += STEP_MS;
  };
  return {
    race,
    log,
    get now() {
      return now;
    },
    r: (id: string): Runner => race.runners.get(id)!,
    stick(id: string, x: number, y: number) {
      sticks.set(id, { x, y });
    },
    /** A flick: pushed for a couple of steps, then let go. */
    flick(id: string, dir: number) {
      race.steer(id, 0, dir, now);
      step();
      race.steer(id, 0, 0, now);
    },
    step,
    run(ms: number) {
      for (let i = 0; i < Math.round(ms / STEP_MS); i++) step();
    },
    /** Puts a runner somewhere and keeps the roller well out of the way. */
    put(id: string, lane: number, x: number) {
      const r = race.runners.get(id)!;
      r.lane = r.fromLane = lane;
      r.x = r.prevX = x;
      r.hopAt = -1e9;
      race.rollerX = Math.min(race.rollerX, x - 2000);
    },
  };
}

describe('Lane Dash: the grid', () => {
  it('fills the lanes across, row by row, with a short last row in the middle', () => {
    expect(gridSpots(1).map((s) => s.lane)).toEqual([1]);
    expect(gridSpots(2).map((s) => s.lane)).toEqual([0, 2]);
    expect(gridSpots(3).map((s) => s.lane)).toEqual([0, 1, 2]);
    expect(gridSpots(4).map((s) => s.lane)).toEqual([0, 1, 2, 1]);
    const twelve = gridSpots(12);
    expect(new Set(twelve.map((s) => s.x)).size).toBe(4);
    expect(GRID_ROW).toBeGreaterThanOrEqual(BODY);
    expect(Math.max(...twelve.map((s) => s.x))).toBe(GRID_X);
  });

  it('starts everyone with one boost, and the roller behind the back row', () => {
    const t = setUp(['a', 'b', 'c', 'd']);
    for (const id of ['a', 'b', 'c', 'd']) expect(t.r(id).boosts).toBe(START_BOOSTS);
    expect(t.race.rollerX).toBeLessThan(GRID_X - GRID_ROW - HALF);
  });

  it('runs every lane alike: three runners side by side stay side by side', () => {
    const t = setUp(['a', 'b', 'c']);
    t.run(5000);
    const xs = ['a', 'b', 'c'].map((id) => t.r(id).x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(1e-6);
    expect(xs[0]).toBeGreaterThan(GRID_X + RUN_SPEED * 4.9);
  });
});

describe('Lane Dash: lanes', () => {
  it('moves one lane per flick, with a hop', () => {
    const t = setUp(['a']);
    expect(t.r('a').lane).toBe(1);
    t.flick('a', -1);
    expect(t.r('a').lane).toBe(0);
    expect(t.log).toContain('hop a');
    t.run(HOP_MS + 20);
    t.flick('a', 1);
    expect(t.r('a').lane).toBe(1);
  });

  it('stops at the rail', () => {
    const t = setUp(['a']);
    t.flick('a', 1);
    t.run(200);
    t.flick('a', 1);
    t.run(200);
    expect(t.r('a').lane).toBe(2);
    expect(t.r('a').bounceDir).toBe(1);
  });

  it('repeats while the stick is held, and waits for a hop to land', () => {
    const t = setUp(['a']);
    t.stick('a', 0, -1);
    t.step();
    expect(t.r('a').lane).toBe(0);
    t.put('a', 2, t.r('a').x);
    t.stick('a', 0, 0);
    t.step();
    t.stick('a', 0, -1);
    t.step();
    expect(t.r('a').lane).toBe(1);
    t.run(REPEAT_MS - 50);
    expect(t.r('a').lane).toBe(1);
    t.run(100);
    expect(t.r('a').lane).toBe(0);
  });

  it('eases off with the stick pulled back', () => {
    const t = setUp(['a', 'b']);
    t.put('a', 0, 1000);
    t.put('b', 2, 1000);
    t.stick('a', -1, 0);
    t.run(1000);
    // Easing off, with a little catch-up for being behind.
    expect(t.r('a').speed).toBeGreaterThanOrEqual(RUN_SPEED * EASE);
    expect(t.r('a').speed).toBeLessThan(RUN_SPEED * EASE * 1.05);
    expect(t.r('b').x - t.r('a').x).toBeGreaterThan(RUN_SPEED * (1 - EASE) * 0.9);
  });

  it('never lets a runner through the one ahead in its lane, and drafts it closer', () => {
    const t = setUp(['a', 'b']);
    t.put('a', 1, 1000);
    t.put('b', 1, 1000 - 250);
    t.step();
    expect(t.r('b').drafting).toBe(true);
    expect(t.r('b').speed).toBeGreaterThan(RUN_SPEED * DRAFT * 0.99);
    t.run(3000);
    expect(t.r('a').x - t.r('b').x).toBeGreaterThanOrEqual(BODY - 1e-6);
    expect(t.r('a').x - t.r('b').x).toBeLessThan(BODY + 5);
  });
});

describe('Lane Dash: barging', () => {
  it('barges a rival alongside one lane further, and takes their spot', () => {
    const t = setUp(['a', 'b']);
    t.put('a', 0, 1000);
    t.put('b', 1, 1040);
    t.flick('a', 1);
    expect(t.r('a').lane).toBe(1);
    expect(t.r('b').lane).toBe(2);
    expect(t.log).toContain('barge a b side');
    expect(t.r('b').stumbleUntil).toBeGreaterThan(t.now);
    expect(t.r('b').stumbleSpeed).toBe(BARGED.speed);
    expect(t.r('a').barges).toBe(1);
  });

  it('pins a rival against the rail; the barger bounces back', () => {
    const t = setUp(['a', 'b']);
    t.put('a', 1, 1000);
    t.put('b', 2, 980);
    t.flick('a', 1);
    expect(t.r('a').lane).toBe(1);
    expect(t.r('b').lane).toBe(2);
    expect(t.r('b').stumbleSpeed).toBe(PINNED.speed);
    expect(t.log).toContain('pinned b a');
    expect(t.r('a').bounceDir).toBe(1);
  });

  it('pins a rival against another runner', () => {
    const t = setUp(['a', 'b', 'c']);
    t.put('a', 0, 1000);
    t.put('b', 1, 1000);
    t.put('c', 2, 1050);
    t.flick('a', 1);
    expect([t.r('a').lane, t.r('b').lane, t.r('c').lane]).toEqual([0, 1, 2]);
    expect(t.log).toContain('pinned b a');
  });

  it('leaves a rival a body length away alone: moving in behind is not a barge', () => {
    const t = setUp(['a', 'b']);
    t.put('a', 0, 1000);
    t.put('b', 1, 1000 + BODY + 10);
    t.flick('a', 1);
    expect(t.r('a').lane).toBe(1);
    expect(t.r('b').lane).toBe(1);
    expect(t.log.some((l) => l.startsWith('barge'))).toBe(false);
  });

  it('gives a barged runner a moment when they cannot be barged again', () => {
    const t = setUp(['a', 'b', 'c']);
    t.put('a', 0, 1000);
    t.put('b', 1, 1000);
    t.put('c', 0, 1000 - 400);
    t.flick('a', 1);
    expect(t.r('b').lane).toBe(2);
    // c catches up alongside b in lane 1 and tries to barge it straight away.
    t.put('c', 1, t.r('b').x);
    t.put('a', 0, t.r('b').x + 600);
    t.flick('c', 1);
    expect(t.r('c').lane).toBe(1);
    expect(t.r('b').lane).toBe(2);
    expect(t.log.filter((l) => l.startsWith('pinned') || l.startsWith('barge'))).toHaveLength(1);
    expect(t.r('b').immuneUntil - t.now).toBeLessThanOrEqual(IMMUNE_MS);
  });

  it('bounces two runners moving into the same spot off each other', () => {
    const t = setUp(['a', 'b']);
    t.put('a', 0, 1000);
    t.put('b', 2, 1030);
    t.race.steer('a', 0, 1, t.now);
    t.race.steer('b', 0, -1, t.now);
    t.step();
    expect([t.r('a').lane, t.r('b').lane]).toEqual([0, 2]);
    expect(t.log).toContain('clash a b');
    expect(t.r('a').stumbleSpeed).toBe(CLASH.speed);
  });

  it('bounces two runners swapping lanes into each other', () => {
    const t = setUp(['a', 'b']);
    t.put('a', 0, 1000);
    t.put('b', 1, 1000);
    t.race.steer('a', 0, 1, t.now);
    t.race.steer('b', 0, -1, t.now);
    t.step();
    expect([t.r('a').lane, t.r('b').lane]).toEqual([0, 1]);
    expect(t.log.filter((l) => l.startsWith('clash'))).toHaveLength(1);
  });

  it('costs the barger a moment of speed, whether the barge lands or pins', () => {
    const t = setUp(['a', 'b']);
    t.put('a', 0, 1040);
    t.put('b', 1, 1000);
    t.flick('a', 1);
    expect(t.log).toContain('barge a b side');
    expect(t.r('a').speed).toBeCloseTo(RUN_SPEED * BARGE_COST.speed, 6);
    t.run(BARGE_COST.ms + 20);
    expect(t.r('a').speed).toBeCloseTo(RUN_SPEED, 6);

    const u = setUp(['a', 'b']);
    u.put('a', 1, 1040);
    u.put('b', 2, 1000);
    u.flick('a', 1);
    expect(u.log).toContain('pinned b a');
    expect(u.r('a').speed).toBeCloseTo(RUN_SPEED * BARGE_COST.speed, 6);
  });

  it('lets a runner move out of the way of one moving in behind it, whatever order they joined in', () => {
    for (const dir of [1, -1]) {
      for (const order of [
        ['a', 'b'],
        ['b', 'a'],
      ]) {
        // Side by side: a moves into b's lane as b moves on, the same way.
        const t = setUp(order);
        const [la, lb] = dir === 1 ? [0, 1] : [2, 1];
        t.put('a', la, 1000);
        t.put('b', lb, 1000);
        t.race.steer('a', 0, dir, t.now);
        t.race.steer('b', 0, dir, t.now);
        t.step();
        expect([t.r('a').lane, t.r('b').lane]).toEqual([la + dir, lb + dir]);
        expect(t.log.filter((l) => !l.startsWith('hop'))).toEqual([]);
        expect(t.r('a').barges + t.r('b').barges).toBe(0);
      }
    }
  });

  it('settles a chain of moves into a full row the same, whatever order the runners joined in', () => {
    const outcomes = new Set<string>();
    for (const order of [
      ['a', 'b', 'c'],
      ['b', 'a', 'c'],
      ['c', 'b', 'a'],
      ['a', 'c', 'b'],
    ]) {
      const t = setUp(order);
      t.put('a', 0, 1000);
      t.put('b', 1, 1000);
      t.put('c', 2, 1000);
      t.race.steer('a', 0, 1, t.now);
      t.race.steer('b', 0, 1, t.now);
      t.step();
      outcomes.add(JSON.stringify({ lanes: ['a', 'b', 'c'].map((id) => t.r(id).lane), log: t.log.slice().sort(), barges: ['a', 'b'].map((id) => t.r(id).barges) }));
    }
    expect(outcomes.size).toBe(1);
  });

  it('resolves a barge the same whatever order the runners joined in', () => {
    for (const order of [
      ['a', 'b', 'c'],
      ['c', 'b', 'a'],
      ['b', 'c', 'a'],
    ]) {
      const t = setUp(order);
      t.put('a', 0, 1000);
      t.put('b', 1, 1000);
      t.put('c', 2, 1400);
      t.race.steer('a', 0, 1, t.now);
      t.race.steer('c', 0, -1, t.now);
      t.step();
      expect([t.r('a').lane, t.r('b').lane, t.r('c').lane]).toEqual([1, 2, 1]);
    }
  });

  it('credits a knock-in when a barged runner hits a crate', () => {
    const track = emptyTrack();
    track.crates.push({ lane: 2, x: 1100, w: CRATE_W, broken: false });
    const t = setUp(['a', 'b'], track);
    t.put('a', 0, 1000);
    t.put('b', 1, 1000);
    t.flick('a', 1);
    t.run(400);
    expect(t.log).toContain('crash b by a');
    expect(t.r('a').knockIns).toBe(1);
  });
});

describe('Lane Dash: crates, mud and boosts', () => {
  it('tumbles a runner who hits a crate, then lets them run on', () => {
    const track = emptyTrack();
    track.crates.push({ lane: 1, x: 1200, w: CRATE_W, broken: false });
    const t = setUp(['a', 'b'], track);
    t.put('a', 1, 1000);
    t.put('b', 0, 1000);
    t.run(600);
    expect(t.log).toContain('crash a');
    expect(t.r('a').speed).toBeCloseTo(RUN_SPEED * TUMBLE, 0);
    t.run(TUMBLE_MS + 700);
    expect(t.r('a').x).toBeGreaterThan(1200 + CRATE_W);
    expect(t.log.filter((l) => l === 'crash a')).toHaveLength(1);
    expect(t.r('b').x - t.r('a').x).toBeGreaterThan(RUN_SPEED * (TUMBLE_MS / 1000) * (1 - TUMBLE) * 0.8);
  });

  it('smashes the crate, so the runner behind has a clear lane', () => {
    const track = emptyTrack();
    track.crates.push({ lane: 1, x: 1200, w: CRATE_W, broken: false });
    const t = setUp(['a', 'b'], track);
    t.put('a', 1, 1000);
    t.put('b', 1, 1000 - BODY - 40);
    t.run(2000);
    expect(t.log.filter((l) => l.startsWith('crash'))).toEqual(['crash a']);
    expect(track.crates[0]!.broken).toBe(true);
  });

  it('never puts two runners on top of each other, even when one goes down in front of the other', () => {
    const track = emptyTrack();
    track.crates.push({ lane: 1, x: 1200, w: CRATE_W, broken: false });
    const t = setUp(['a', 'b'], track);
    t.put('a', 1, 1000);
    t.put('b', 1, 1000 - BODY);
    for (let i = 0; i < 60 * 4; i++) {
      t.step();
      expect(Math.abs(t.r('a').x - t.r('b').x)).toBeGreaterThanOrEqual(BODY - 1e-6);
    }
    expect(Math.abs(t.r('a').x - t.r('b').x)).toBeGreaterThanOrEqual(BODY - 1e-6);
  });

  it('dodges a crate with a hop in time', () => {
    const track = emptyTrack();
    track.crates.push({ lane: 1, x: 1200, w: CRATE_W, broken: false });
    const t = setUp(['a'], track);
    t.put('a', 1, 1000);
    t.run(200);
    t.flick('a', -1);
    t.run(1000);
    expect(t.log.some((l) => l.startsWith('crash'))).toBe(false);
  });

  it('slows a runner in mud', () => {
    const track = emptyTrack();
    track.mud.push({ lane: 1, x: 1000, w: 600 });
    const t = setUp(['a', 'b'], track);
    t.put('a', 1, 1050);
    t.put('b', 0, 1050);
    t.run(300);
    expect(t.r('a').inMud).toBe(true);
    expect(t.r('a').speed).toBeLessThan(RUN_SPEED * 0.6);
  });

  it('grabs a boost by running through it, up to three', () => {
    const track = emptyTrack();
    for (const x of [1200, 1400, 1600, 1800]) track.boosts.push({ lane: 1, x, taken: false });
    const t = setUp(['a'], track);
    t.put('a', 1, 1000);
    t.run(2000);
    expect(t.r('a').boosts).toBe(MAX_BOOSTS);
    expect(t.r('a').grabs).toBe(MAX_BOOSTS - START_BOOSTS);
    expect(track.boosts.filter((p) => p.taken)).toHaveLength(MAX_BOOSTS - START_BOOSTS);
  });

  it('surges on a boost, and a second tap while boosting wastes nothing', () => {
    const t = setUp(['a', 'b']);
    t.put('a', 0, 1000);
    t.put('b', 2, 1000);
    expect(t.race.useBoost('a', t.now)).toBe(true);
    expect(t.race.useBoost('a', t.now + 100)).toBe(false);
    t.run(BOOST_MS);
    expect(t.r('a').boosts).toBe(START_BOOSTS - 1);
    expect(t.r('a').x - t.r('b').x).toBeGreaterThan(RUN_SPEED * (BOOST - 1) * (BOOST_MS / 1000) * 0.85);
    expect(t.race.useBoost('a', t.now)).toBe(false);
  });

  it('knocks a runner aside when boosting into their back, to the side with more clear track', () => {
    const track = emptyTrack();
    track.crates.push({ lane: 0, x: 1500, w: CRATE_W, broken: false });
    const t = setUp(['a', 'b'], track);
    t.put('a', 1, 1000);
    t.put('b', 1, 1000 + BODY + 20);
    t.race.useBoost('a', t.now);
    t.run(600);
    expect(t.log).toContain('barge a b ram');
    expect(t.r('b').lane).toBe(2);
    expect(t.r('a').x).toBeGreaterThan(t.r('b').x);
  });

  it('boosts straight through someone with nowhere to go, who stumbles', () => {
    const t = setUp(['a', 'b', 'c', 'd']);
    t.put('a', 1, 1000);
    t.put('b', 1, 1000 + BODY + 10);
    t.put('c', 0, 1000 + BODY + 10);
    t.put('d', 2, 1000 + BODY + 10);
    t.race.useBoost('a', t.now);
    t.run(800);
    expect(t.log).toContain('pinned b a');
    expect(t.r('b').lane).toBe(1);
    expect(t.r('a').x).toBeGreaterThan(t.r('b').x + BODY);
  });
  it('knocks nobody else while going through someone, and never lands on the next runner', () => {
    // a boosts through b (boxed in), and comes up behind e, boxed in too.
    const t = setUp(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    const bx = 1000 + BODY + 10;
    const ex = bx + BODY + 5;
    t.put('a', 1, 1000);
    t.put('b', 1, bx);
    t.put('c', 0, bx);
    t.put('d', 2, bx);
    t.put('e', 1, ex);
    t.put('f', 0, ex);
    t.put('g', 2, ex);
    t.race.useBoost('a', t.now);
    const knocks = () => t.log.filter((l) => l.startsWith('pinned') || l.startsWith('barge'));
    let passed = false;
    for (let i = 0; i < 90; i++) {
      const going = t.r('a').passing;
      const before = knocks().length;
      t.step();
      // Nobody new is knocked while a is still going through b.
      if (going === 'b') expect(knocks().length).toBe(before);
      if (going === 'b' && t.r('a').passing === null) passed = true;
      const lane = [...t.race.runners.values()].filter((r) => r.lane === 1).sort((p, q) => p.x - q.x);
      for (let k = 1; k < lane.length; k++) {
        const [p, q] = [lane[k - 1]!, lane[k]!];
        if (p.passing === q.id || q.passing === p.id) continue;
        expect(q.x - p.x).toBeGreaterThanOrEqual(BODY - 1e-6);
      }
    }
    expect(knocks()[0]).toBe('pinned b a');
    expect(passed).toBe(true);
    expect(t.r('a').x).toBeGreaterThan(t.r('b').x + BODY - 1e-6);
  });

  it('never lets two boosters pass through each other at once', () => {
    const t = setUp(['a', 'b', 'c', 'd']);
    t.put('a', 1, 1000);
    t.put('b', 1, 1000 + BODY + 10);
    t.put('c', 0, 1000 + BODY + 10);
    t.put('d', 2, 1000 + BODY + 10);
    t.race.useBoost('a', t.now);
    t.run(150);
    expect(t.r('a').passing).toBe('b');
    t.race.useBoost('b', t.now);
    for (let i = 0; i < 90; i++) {
      t.step();
      expect(t.r('a').passing !== null && t.r('b').passing !== null).toBe(false);
    }
    expect(Math.abs(t.r('a').x - t.r('b').x)).toBeGreaterThanOrEqual(BODY - 1e-6);
  });
});

describe('Lane Dash: the roller and the finish', () => {
  it('catches a runner who falls a leash behind the leader, and places them last', () => {
    const t = setUp(['a', 'b', 'c']);
    t.put('a', 0, 3000);
    t.put('b', 1, 3000);
    t.put('c', 2, 3000 - t.race.leash + 200);
    t.race.rollerX = 3000 - t.race.leash;
    t.stick('c', -1, 0);
    t.run(3000);
    expect(t.log).toContain('caught c');
    expect(t.r('c').state).toBe('caught');
    expect(t.r('c').place).toBe(3);
  });

  it('gives a bigger field a longer leash', () => {
    expect(leashFor(1)).toBe(LEASH[0]);
    expect(leashFor(LEASH_RUNNERS[0])).toBe(LEASH[0]);
    expect(leashFor(8)).toBeGreaterThan(LEASH[0]);
    expect(leashFor(8)).toBeLessThan(LEASH[1]);
    expect(leashFor(LEASH_RUNNERS[1])).toBe(LEASH[1]);
    expect(new Race(emptyTrack(), ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l']).leash).toBe(LEASH[1]);
  });

  it('is dragged on by a boosting leader no faster than a runner runs', () => {
    const t = setUp(['a', 'b']);
    t.put('a', 1, 5000);
    t.put('b', 2, 5000);
    t.race.rollerX = 5000 - t.race.leash;
    t.r('a').boosts = MAX_BOOSTS;
    t.race.useBoost('a', t.now);
    const from = t.race.rollerX;
    t.run(BOOST_MS);
    expect(t.race.rollerX - from).toBeLessThanOrEqual(RUN_SPEED * (BOOST_MS / 1000) + 1);
    // The leader pulls clear of the leash, and b, a step behind, is not swept up.
    expect(t.r('a').x - t.race.rollerX).toBeGreaterThan(t.race.leash + 100);
    expect(t.r('b').state).toBe('running');
  });

  it('keeps the whole field on screen: the leader is never past the middle of the TV', () => {
    const t = setUp(['a', 'b']);
    t.r('a').boosts = MAX_BOOSTS;
    for (let i = 0; i < 600; i++) {
      t.race.useBoost('a', t.now);
      t.step();
      const leader = t.race.leader();
      if (leader) expect(leader.x - cameraX(t.race.rollerX, FINISH_X)).toBeLessThanOrEqual(ROLLER_SCREEN_X + MAX_GAP + 1e-6);
    }
  });

  it('places finishers in crossing order, sharing a place when they cross together', () => {
    const t = setUp(['a', 'b', 'c'], emptyTrack(3000));
    t.put('a', 0, 2800);
    t.put('b', 2, 2800);
    t.put('c', 1, 2600);
    t.run(1500);
    expect(t.log[t.log.findIndex((l) => l.startsWith('finish'))]).toBe('finish a,b');
    expect([t.r('a').place, t.r('b').place, t.r('c').place]).toEqual([1, 1, 3]);
    expect(t.race.over).toBe(true);
  });

  it('jogs finishers on off the screen a body apart, however close they crossed', () => {
    const t = setUp(['a', 'b'], emptyTrack(3000));
    // a crosses first and eases off; b, close behind, crosses at full speed.
    t.put('a', 1, 2900);
    t.put('b', 1, 2900 - BODY);
    for (let i = 0; i < 150; i++) {
      t.step();
      expect(t.r('a').lane).toBe(t.r('b').lane);
      expect(t.r('a').x - t.r('b').x).toBeGreaterThanOrEqual(BODY - 1e-6);
    }
    expect([t.r('a').state, t.r('b').state]).toEqual(['finished', 'finished']);
  });

  it('ends a heat with everyone placed, the caught behind every finisher', () => {
    const track = makeTrack(createRandom(5), 6);
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const t = setUp(ids, track);
    // Some never dodge, some dodge everything they can see.
    let steps = 0;
    while (!t.race.over && steps++ < 60 * 120) {
      for (const id of ids.slice(0, 3)) {
        const r = t.r(id);
        if (r.state !== 'running') continue;
        const crate = track.crates.find((c) => c.lane === r.lane && c.x > r.x && c.x - r.x < 400);
        const free = [0, 1, 2].filter((l) => !track.crates.some((c) => c.lane === l && c.x + c.w > r.x - HALF && c.x - r.x < 500));
        const to = free.sort((p, q) => Math.abs(p - r.lane) - Math.abs(q - r.lane))[0];
        t.race.steer(id, 0, crate && to !== undefined && to !== r.lane ? Math.sign(to - r.lane) : 0, t.now);
      }
      t.step();
    }
    expect(t.race.over).toBe(true);
    expect(t.now).toBeLessThan(70_000);
    const all = ids.map((id) => t.r(id));
    const finished = all.filter((r) => r.state === 'finished');
    const caught = all.filter((r) => r.state === 'caught');
    expect(finished.length + caught.length).toBe(ids.length);
    for (const f of finished) for (const c of caught) expect(f.place).toBeLessThan(c.place);
  });
});

describe('Lane Dash: the track', () => {
  it('builds the same track from the same seed', () => {
    expect(makeTrack(createRandom(9), 8)).toEqual(makeTrack(createRandom(9), 8));
    expect(makeTrack(createRandom(9), 8)).not.toEqual(makeTrack(createRandom(10), 8));
  });

  it('always leaves a lane open, never two single-lane rows back to back, and keeps the start clear', () => {
    for (let seed = 1; seed <= 40; seed++) {
      for (const n of [1, 6, 12]) {
        const track = makeTrack(createRandom(seed), n);
        const rows = new Map<number, number[]>();
        for (const c of track.crates) rows.set(c.x, [...(rows.get(c.x) ?? []), c.lane]);
        const xs = [...rows.keys()].sort((a, b) => a - b);
        expect(xs[0]).toBeGreaterThanOrEqual(FIRST_ROW_X);
        expect(xs.at(-1)!).toBeLessThan(FINISH_X - LAST_ROW_GAP);
        xs.forEach((x, i) => {
          expect(rows.get(x)!.length).toBeLessThan(3);
          if (i === 0) return;
          expect(x - xs[i - 1]!).toBeGreaterThanOrEqual(ROW_GAP_END - ROW_JITTER);
          expect(rows.get(x)!.length === 2 && rows.get(xs[i - 1]!)!.length === 2).toBe(false);
        });
        // A boost is never right in front of a crate in its lane.
        for (const p of track.boosts) expect(track.crates.some((c) => c.lane === p.lane && c.x + c.w > p.x - 150 && c.x < p.x + 150)).toBe(false);
      }
    }
  });
});
