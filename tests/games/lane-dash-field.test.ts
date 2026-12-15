// Lane Dash with a full field of bots, many heats over: how many the roller
// catches and when, and that no two runners are ever drawn on top of each other.
// The bots play like a busy room: they dodge most crates (each misses some),
// barge now and then and spend their boosts.

import { describe, expect, it } from 'vitest';

import { BODY, HALF, Race } from '../../client/src/games/lane-dash/race.ts';
import type { Runner } from '../../client/src/games/lane-dash/race.ts';
import { makeTrack } from '../../client/src/games/lane-dash/track.ts';
import type { Crate } from '../../client/src/games/lane-dash/track.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';

const DT = 1 / 60;
const STEP_MS = 1000 / 60;

interface Heat {
  /** When each caught runner was caught, ms into the heat. */
  caughtAt: number[];
  /** Steps where two runners in one lane were less than a body apart, neither going through the other. */
  overlaps: number;
}

/** One heat of `n` bots on the track from `seed`. */
function heat(seed: number, n: number): Heat {
  const rnd = createRandom(seed * 7 + 3);
  const track = makeTrack(createRandom(seed), n);
  const ids = Array.from({ length: n }, (_, i) => `p${i}`);
  const caughtAt: number[] = [];
  const race = new Race(track, createRandom(seed + 1).shuffle(ids), {
    caught: (rs) => {
      for (const r of rs) caughtAt.push(r.doneAt);
    },
  });
  const bots = ids.map((id) => ({
    id,
    /** How far ahead it reacts to a crate. */
    look: rnd.float(260, 480),
    /** The share of crates it never sees coming. */
    miss: rnd.float(0.05, 0.25),
    /** Its chance each step of barging a rival alongside. */
    aggro: rnd.float(0, 0.008),
    /** Boosts spent a second. */
    boostRate: rnd.float(0.15, 0.4),
    hold: 0,
    dir: 0,
    missed: new Map<Crate, boolean>(),
  }));
  let now = 0;
  let overlaps = 0;
  while (!race.over && now < 90_000) {
    for (const b of bots) {
      const me = race.runners.get(b.id)!;
      if (me.state !== 'running') continue;
      let y = 0;
      if (b.hold > 0) {
        // A flick: held a couple of steps, then let go.
        b.hold -= 1;
        y = b.hold > 0 ? b.dir : 0;
      } else if (now - me.hopAt > 160 && !race.tumbling(me, now)) {
        let want = 0;
        const crate = track.crates.find((c) => !c.broken && c.lane === me.lane && c.x + c.w > me.x - HALF && c.x - me.x < b.look);
        if (crate && !b.missed.has(crate)) b.missed.set(crate, rnd.chance(b.miss));
        if (crate && !b.missed.get(crate)) {
          const clear = [0, 1, 2].filter((l) => !track.crates.some((c) => !c.broken && c.lane === l && c.x + c.w > me.x - HALF && c.x - me.x < b.look + 200));
          const to = clear.sort((p, q) => Math.abs(p - me.lane) - Math.abs(q - me.lane))[0];
          if (to !== undefined && to !== me.lane) want = Math.sign(to - me.lane);
        } else if (rnd.chance(b.aggro)) {
          const rival = [...race.runners.values()].find((o) => o !== me && o.state === 'running' && Math.abs(o.lane - me.lane) === 1 && Math.abs(o.x - me.x) < BODY * 0.8);
          if (rival) want = rival.lane - me.lane;
        }
        if (want !== 0) {
          b.dir = want;
          b.hold = 3;
          y = want;
        }
      }
      race.steer(b.id, 0, y, now);
      if (me.boosts > 0 && (rnd.chance(b.boostRate * DT) || me.x - race.rollerX < 260)) race.useBoost(b.id, now);
    }
    race.step(DT, now);
    now += STEP_MS;
    if (onTop([...race.runners.values()])) overlaps += 1;
  }
  return { caughtAt, overlaps };
}

/** Two runners still racing in one lane, closer than a body, and neither leapfrogging the other. */
function onTop(runners: Runner[]): boolean {
  const going = runners.filter((r) => r.state === 'running');
  for (const a of going) {
    for (const b of going) {
      if (a === b || a.lane !== b.lane || a.passing === b.id || b.passing === a.id) continue;
      if (Math.abs(a.x - b.x) < BODY - 1e-6) return true;
    }
  }
  return false;
}

function field(n: number, heats: number) {
  const all: Heat[] = [];
  for (let s = 1; s <= heats; s++) all.push(heat(s * 1013, n));
  const times = all.flatMap((h) => h.caughtAt).sort((a, b) => a - b);
  return {
    caughtPerHeat: times.length / heats,
    /** Half of those caught were caught by then. */
    medianCatch: times.length > 0 ? times[Math.floor(times.length / 2)]! : Infinity,
    earlyPerHeat: times.filter((t) => t < 25_000).length / heats,
    overlaps: all.reduce((sum, h) => sum + h.overlaps, 0),
  };
}

/** Whole fields of heats take a moment on a busy machine. */
const SLOW = 30_000;

describe('Lane Dash: a full field of bots', () => {
  let twelve: ReturnType<typeof field> | null = null;
  const fieldOfTwelve = () => (twelve ??= field(12, 40));

  // Before the leash grew with the field, these bots lost 8.3 of 12 a heat,
  // half of them by 22 s, 5 of them before 25 s.
  it('lets most of a field of twelve run the heat out: the roller catches the back, late', () => {
    const f = fieldOfTwelve();
    expect(f.caughtPerHeat).toBeLessThan(5);
    expect(f.medianCatch).toBeGreaterThan(30_000);
    expect(f.earlyPerHeat).toBeLessThan(1.5);
  }, SLOW);

  it('catches few of a field of four, and hardly ever a lone runner', () => {
    expect(field(4, 30).caughtPerHeat).toBeLessThan(1);
    expect(field(1, 30).caughtPerHeat).toBeLessThan(0.1);
  }, SLOW);

  // Before boosting through someone ruled out a second victim, these bots put
  // two runners on top of each other in some 500 moments over 100 heats.
  it('never draws two runners on top of each other, in a field of twelve or eight', () => {
    expect(fieldOfTwelve().overlaps).toBe(0);
    expect(field(8, 30).overlaps).toBe(0);
  }, SLOW);
});
