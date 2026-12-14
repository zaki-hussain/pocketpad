// Kart Dash's race and tracks on their own: no platform, a fake clock, and karts
// placed and driven directly. Every rule is checked on all three tracks.

import { describe, expect, it } from 'vitest';

import { pilot } from '../../client/src/games/kart-dash/pilot.ts';
import {
  BOX_RESPAWN_MS,
  ITEM_BOOST_MS,
  KART_RADIUS,
  MAX_BOOSTS,
  MISS_MARGIN,
  MAX_SPEED,
  OFF_ROAD_SPEED,
  PAD_BOOST_MS,
  Race,
  WRONG_WAY_MS,
} from '../../client/src/games/kart-dash/race.ts';
import type { Kart, RaceEvents } from '../../client/src/games/kart-dash/race.ts';
import { GRID_DEPTH, TRACK_IDS, curvature, deltaS, gridSpot, nearest, pointAt, trackById, wrapS } from '../../client/src/games/kart-dash/tracks.ts';
import type { Track, TrackId } from '../../client/src/games/kart-dash/tracks.ts';

const DT = 1 / 60;
const STEP_MS = 1000 / 60;

function makeRace(id: TrackId, laps = 3) {
  const log = {
    laps: [] as { id: string; lap: number; ms: number }[],
    finishes: [] as { id: string; place: number }[],
    boosts: [] as { id: string; from: string }[],
    pickups: [] as string[],
    bumps: [] as { a: string; b: string; by: string; force: number }[],
    crashes: [] as string[],
  };
  const events: RaceEvents = {
    lap: (k, lap, ms) => log.laps.push({ id: k.id, lap, ms }),
    finish: (k, place) => log.finishes.push({ id: k.id, place }),
    boost: (k, from) => log.boosts.push({ id: k.id, from }),
    pickup: (k) => log.pickups.push(k.id),
    bump: (a, b, force, by) => log.bumps.push({ a: a.id, b: b.id, by: by.id, force }),
    crash: (k) => log.crashes.push(k.id),
  };
  const race = new Race(trackById(id), laps, events);
  let now = 0;
  const clock = {
    get now() {
      return now;
    },
    /** Steps the race for `ms`, calling `each` before every step. */
    run(ms: number, each?: () => void): void {
      for (let t = 0; t < ms - 1e-6; t += STEP_MS) {
        each?.();
        now += STEP_MS;
        race.step(DT, now);
      }
    },
    /** Steps until `done`, at most `ms`. Returns the time it took. */
    until(done: () => boolean, ms: number, each?: () => void): number {
      const start = now;
      while (!done() && now - start < ms) {
        each?.();
        now += STEP_MS;
        race.step(DT, now);
      }
      return now - start;
    },
  };
  return { race, log, clock, track: race.track };
}

/** Puts a kart on the track `s` along and `side` across (-1 the left edge, 1 the right), facing along it at `speed`. */
function put(kart: Kart, track: Track, s: number, side = 0, speed = 0): void {
  const at = pointAt(track, s);
  kart.x = at.x - at.ty * side * track.halfWidth;
  kart.y = at.y + at.tx * side * track.halfWidth;
  kart.heading = Math.atan2(at.ty, at.tx);
  kart.vx = at.tx * speed;
  kart.vy = at.ty * speed;
  kart.s = wrapS(track, s);
}

const drive = (kart: Kart, steer = 0): void => {
  kart.controls = { steer, go: true, brake: false };
};

/** Puts a kart `back` short of where the line through (x, y) along (tx, ty) is, `across` to the right, heading along it. */
function lineUp(kart: Kart, at: { x: number; y: number; tx: number; ty: number }, back: number, across = 0, speed = 0): void {
  kart.x = at.x - at.tx * back - at.ty * across;
  kart.y = at.y - at.ty * back + at.tx * across;
  kart.heading = Math.atan2(at.ty, at.tx);
  kart.vx = at.tx * speed;
  kart.vy = at.ty * speed;
}

/** The straightest stretch of `length` on the track with no boost pad on it: where it starts. */
function straightest(track: Track, length: number): number {
  let best = 0;
  let bestBend = Infinity;
  for (let s = 0; s < track.length; s += 40) {
    if (track.pads.some((p) => deltaS(track, s - 150, p.s) > 0 && deltaS(track, s - 150, p.s) < length + 300)) continue;
    let bend = 0;
    for (let d = 0; d <= length; d += 40) bend = Math.max(bend, Math.abs(curvature(track, s + d, 40)));
    if (bend < bestBend) {
      bestBend = bend;
      best = s;
    }
  }
  return best;
}

const speedOf = (k: Kart): number => Math.hypot(k.vx, k.vy);

/**
 * A spot on the grass, and a heading, from which a kart can drive `length`
 * in a straight line without touching the road, a tyre stack or the fence.
 */
function grassRun(track: Track, length: number): { x: number; y: number; heading: number } {
  const b = track.bounds;
  const clear = (x: number, y: number): boolean =>
    nearest(track, x, y).d > track.halfWidth + KART_RADIUS + 20 &&
    x > b.x + 60 &&
    x < b.x + b.w - 60 &&
    y > b.y + 60 &&
    y < b.y + b.h - 60 &&
    track.tyres.every((t) => Math.hypot(t.x - x, t.y - y) > t.r + KART_RADIUS + 30);
  for (let y = b.y + 80; y < b.y + b.h; y += 40) {
    for (let x = b.x + 80; x < b.x + b.w; x += 40) {
      for (let a = 0; a < 8; a++) {
        const heading = (a * Math.PI) / 4;
        let ok = true;
        for (let d = 0; d <= length && ok; d += 20) ok = clear(x + Math.cos(heading) * d, y + Math.sin(heading) * d);
        if (ok) return { x, y, heading };
      }
    }
  }
  throw new Error('no clear run on the grass');
}

// ---------------------------------------------------------------------------
// The tracks
// ---------------------------------------------------------------------------

describe.each(TRACK_IDS)('Kart Dash track: %s', (id) => {
  const track = trackById(id);

  it('is a smooth closed loop of a sensible length, sampled evenly from the start line', () => {
    expect(track.length).toBeGreaterThan(5000);
    expect(track.length).toBeLessThan(9000);
    const n = track.xs.length;
    for (let i = 0; i < n; i++) {
      const k = (i + 1) % n;
      expect(Math.hypot(track.xs[k]! - track.xs[i]!, track.ys[k]! - track.ys[i]!)).toBeCloseTo(track.step, 0);
    }
    expect(trackById(id)).toBe(track);
  });

  it('never comes near itself: other stretches of road are well clear', () => {
    const n = track.xs.length;
    for (let i = 0; i < n; i += 3) {
      for (let j = i + 3; j < n; j += 3) {
        if (Math.abs(deltaS(track, i * track.step, j * track.step)) < 900) continue;
        expect(Math.hypot(track.xs[i]! - track.xs[j]!, track.ys[i]! - track.ys[j]!)).toBeGreaterThan(track.spec.width + 200);
      }
    }
  });

  it('has gates evenly round the lap, each across the road and clear of every other stretch of it', () => {
    const G = track.gates.length;
    expect(G).toBeGreaterThanOrEqual(10);
    expect(track.gates[0]!.s).toBe(0);
    track.gates.forEach((gate, g) => {
      expect(gate.s).toBeCloseTo((g * track.length) / G, 6);
      // Both ends past the edges of the road.
      for (const [x, y] of [
        [gate.ax, gate.ay],
        [gate.bx, gate.by],
      ] as const) {
        expect(Math.hypot(x - gate.x, y - gate.y)).toBeGreaterThanOrEqual(track.halfWidth);
        // Nothing further round the lap comes within the road's width of it.
        const n = track.xs.length;
        for (let i = 0; i < n; i++) {
          if (Math.abs(deltaS(track, gate.s, i * track.step)) < track.halfWidth + 80) continue;
          expect(Math.hypot(track.xs[i]! - x, track.ys[i]! - y)).toBeGreaterThan(track.halfWidth + 30);
        }
      }
    });
  });

  it('keeps pads and boxes on the road, tyre stacks off it, and everything inside the fence', () => {
    for (const pad of track.pads) expect(nearest(track, pad.x, pad.y).d).toBeLessThan(track.halfWidth - 30);
    for (const box of track.boxes) expect(nearest(track, box.x, box.y).d).toBeLessThan(track.halfWidth - 20);
    expect(track.boxes.length).toBeGreaterThanOrEqual(6);
    expect(track.pads.length).toBeGreaterThanOrEqual(3);
    const b = track.bounds;
    for (const tyre of track.tyres) {
      expect(nearest(track, tyre.x, tyre.y).d).toBeGreaterThan(track.halfWidth + tyre.r + 60);
      expect(tyre.x - tyre.r).toBeGreaterThan(b.x);
      expect(tyre.x + tyre.r).toBeLessThan(b.x + b.w);
      expect(tyre.y - tyre.r).toBeGreaterThan(b.y);
      expect(tyre.y + tyre.r).toBeLessThan(b.y + b.h);
    }
  });

  it('lines eight karts up on the road behind the start line, apart, within the first gap between gates', () => {
    const spots = Array.from({ length: 8 }, (_, i) => gridSpot(track, 0, i));
    const gap = track.length / track.gates.length;
    expect(GRID_DEPTH).toBeLessThan(gap);
    for (const spot of spots) {
      const near = nearest(track, spot.x, spot.y);
      expect(near.d).toBeLessThan(track.halfWidth - KART_RADIUS);
      const behind = -deltaS(track, 0, near.s);
      expect(behind).toBeGreaterThan(KART_RADIUS);
      expect(behind).toBeLessThan(GRID_DEPTH);
    }
    for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) expect(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y)).toBeGreaterThan(KART_RADIUS * 2 + 10);
  });
});

// ---------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------

describe.each(TRACK_IDS)('Kart Dash race on %s', (id) => {
  it('speeds up on Go to the top speed on the road, and turns with the steering', () => {
    const { race, clock, track } = makeRace(id);
    const k = race.addKart('a', 0);
    const s = straightest(track, 600);
    put(k, track, s);
    clock.run(1300, () => drive(k));
    expect(k.onRoad).toBe(true);
    expect(race.forwardSpeed(k)).toBeCloseTo(MAX_SPEED, 0);
    // Steering right turns clockwise on screen.
    const before = k.heading;
    clock.run(200, () => drive(k, 1));
    expect(Math.sin(k.heading - before)).toBeGreaterThan(0.2);
  });

  it('slows a kart off the road to a fraction of its speed', () => {
    const { race, clock, log, track } = makeRace(id);
    const k = race.addKart('a', 0);
    // On the grass at full speed, with a clear run ahead.
    const run = grassRun(track, 520);
    k.x = run.x;
    k.y = run.y;
    k.heading = run.heading;
    k.vx = Math.cos(run.heading) * MAX_SPEED;
    k.vy = Math.sin(run.heading) * MAX_SPEED;
    clock.run(1500, () => {
      drive(k);
    });
    expect(k.onRoad).toBe(false);
    expect(log.crashes).toEqual([]);
    expect(race.forwardSpeed(k)).toBeLessThanOrEqual(MAX_SPEED * OFF_ROAD_SPEED + 1);
    expect(race.forwardSpeed(k)).toBeGreaterThan(MAX_SPEED * OFF_ROAD_SPEED * 0.8);
  });

  it('bumps karts apart: the one that drove in is the bumper, the other is shoved on', () => {
    const { race, clock, log, track } = makeRace(id);
    const a = race.addKart('a', 0);
    const b = race.addKart('b', 1);
    const s = straightest(track, 900);
    put(b, track, s + 300);
    put(a, track, s + 150, 0, MAX_SPEED);
    clock.run(800, () => drive(a));
    expect(log.bumps.length).toBeGreaterThan(0);
    expect(log.bumps[0]).toMatchObject({ by: 'a' });
    expect(a.bumps).toBeGreaterThan(0);
    expect(b.bumps).toBe(0);
    // b was standing still and has been knocked forwards.
    expect(deltaS(track, s + 300, nearest(track, b.x, b.y).s)).toBeGreaterThan(60);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(KART_RADIUS * 2 - 1);
  });

  it('pushes karts side by side apart instead of through each other', () => {
    const { race, clock, track } = makeRace(id);
    const a = race.addKart('a', 0);
    const b = race.addKart('b', 1);
    const s = straightest(track, 900);
    put(a, track, s, -0.3, 300);
    put(b, track, s, 0.3, 300);
    clock.run(1000, () => {
      // Each steers towards the other.
      drive(a, 0.8);
      drive(b, -0.8);
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(KART_RADIUS * 2 - 4);
    });
  });

  it('boosts a kart over a pad past its top speed, for a while', () => {
    const { race, clock, log, track } = makeRace(id);
    const k = race.addKart('a', 0);
    const pad = track.pads[0]!;
    const near = nearest(track, pad.x, pad.y);
    put(k, track, pad.s - 200, near.side / track.halfWidth, 300);
    let top = 0;
    clock.run(900, () => {
      drive(k);
      top = Math.max(top, race.forwardSpeed(k));
    });
    expect(log.boosts).toEqual([{ id: 'a', from: 'pad' }]);
    expect(top).toBeGreaterThan(MAX_SPEED * 1.2);
    clock.run(PAD_BOOST_MS + 2500, () => drive(k, 0));
    expect(race.boosting(k, clock.now)).toBe(false);
  });

  it('gives a boost from a box, which comes back later; Boost spends it', () => {
    const { race, clock, log, track } = makeRace(id);
    const k = race.addKart('a', 0);
    const box = race.boxes[1]!; // the middle of the first row
    lineUp(k, { ...pointAt(track, nearest(track, box.x, box.y).s), x: box.x, y: box.y }, 150, 0, 250);
    clock.run(800, () => drive(k));
    expect(log.pickups).toEqual(['a']);
    expect(k.boosts).toBe(1);
    expect(box.backAt).toBeGreaterThan(0);
    clock.run(BOX_RESPAWN_MS);
    expect(box.backAt).toBe(0);

    // Spending it: a burst past the top speed, then gone.
    put(k, track, straightest(track, 600), 0, 200);
    expect(race.useBoost(k, clock.now)).toBe(true);
    expect(k.boosts).toBe(0);
    expect(k.boostsUsed).toBe(1);
    expect(log.boosts.at(-1)).toEqual({ id: 'a', from: 'item' });
    let top = 0;
    clock.run(ITEM_BOOST_MS * 0.8, () => {
      drive(k);
      top = Math.max(top, race.forwardSpeed(k));
    });
    expect(top).toBeGreaterThan(MAX_SPEED * 1.3);
    expect(race.useBoost(k, clock.now)).toBe(false);
  });

  it('carries at most two boosts: a full kart leaves the box', () => {
    const { race, clock, log, track } = makeRace(id);
    const k = race.addKart('a', 0);
    k.boosts = MAX_BOOSTS;
    const box = race.boxes[1]!;
    lineUp(k, { ...pointAt(track, nearest(track, box.x, box.y).s), x: box.x, y: box.y }, 150, 0, 250);
    clock.run(800, () => drive(k));
    expect(log.pickups).toEqual([]);
    expect(k.boosts).toBe(MAX_BOOSTS);
    expect(box.backAt).toBe(0);
  });

  it('counts gates only in order: a shortcut past gates does not count, and going back for them does', () => {
    const { race, clock, track } = makeRace(id);
    const k = race.addKart('a', 0);
    const gates = track.gates;
    // Past the start line and gate 1: next is gate 2.
    k.gates = 2;
    // A shortcut: it turns up just before gate 5, having skipped gates 2 to 4.
    put(k, track, gates[5]!.s - 100, 0, 300);
    clock.run(1000, () => drive(k));
    expect(nearest(track, k.x, k.y).s).toBeGreaterThan(gates[5]!.s);
    expect(k.gates).toBe(2);
    expect(k.missed).toBe(true);
    // Back to where it left the road: gate 2 counts, then 3.
    put(k, track, gates[2]!.s - 100, 0, 300);
    clock.run(400, () => drive(k));
    expect(k.missed).toBe(false);
    expect(k.gates).toBe(3);
    clock.until(() => k.gates === 4, 5000, () => drive(k, pilot(race, k).steer));
    expect(k.gates).toBe(4);
  });

  it('does not count a lap for a kart that skips round to the line, nor for rocking back and forth over it', () => {
    const { race, clock, log, track } = makeRace(id);
    const k = race.addKart('a', 0);
    // Over the line from the grid: lap 1 begins.
    clock.until(() => k.gates === 1, 3000, () => drive(k));
    expect(race.lapOf(k)).toBe(1);
    // Straight back to just short of the line, as if across the infield.
    put(k, track, -150, 0, 300);
    clock.run(800, () => drive(k));
    expect(k.gates).toBe(1);
    expect(log.laps).toEqual([]);
    // Backing over the line takes the gate back; driving over it again gives it again, but never a lap.
    put(k, track, 60, 0, 0);
    clock.run(1500, () => (k.controls = { steer: 0, go: false, brake: true }));
    expect(k.gates).toBe(0);
    clock.run(1500, () => drive(k));
    expect(k.gates).toBe(1);
    expect(log.laps).toEqual([]);
  });

  it('counts a lap once only: not again after backing over the line and driving over it', () => {
    const { race, clock, log, track } = makeRace(id, 3);
    const k = race.addKart('a', 0);
    const G = track.gates.length;
    clock.until(() => k.gates === 1, 3000, () => drive(k));
    // Round to the last gate before the line, then over it: lap 1 done.
    clock.run(12_000);
    k.gates = G;
    lineUp(k, track.gates[0]!, 160, 0, 300);
    clock.until(() => k.gates === G + 1, 2000, () => drive(k));
    expect(log.laps).toHaveLength(1);
    const best = k.bestLapMs;
    expect(best).toBeGreaterThan(10_000);
    // Back over the line, then forwards again, three times over.
    for (let i = 0; i < 3; i++) {
      clock.until(() => k.gates === G, 3000, () => (k.controls = { steer: 0, go: false, brake: true }));
      expect(k.gates).toBe(G);
      clock.until(() => k.gates === G + 1, 3000, () => drive(k));
      expect(k.gates).toBe(G + 1);
    }
    expect(log.laps).toHaveLength(1);
    expect(k.bestLapMs).toBe(best);
    expect(race.lapOf(k)).toBe(2);
  });

  it('counts a lap once only when a kart is bumped back over the line', () => {
    const { race, clock, log, track } = makeRace(id, 3);
    const a = race.addKart('a', 0);
    const b = race.addKart('b', 1);
    const G = track.gates.length;
    const line = track.gates[0]!;
    a.gates = G;
    b.gates = 1;
    clock.run(12_000);
    // a crosses the line to finish lap 1 and stops just past it.
    lineUp(a, line, 120, 0, 250);
    clock.until(() => a.gates === G + 1, 2000, () => drive(a));
    expect(log.laps.map((l) => l.id)).toEqual(['a']);
    clock.until(() => speedOf(a) < 5, 1500, () => (a.controls = { steer: 0, go: false, brake: true }));
    a.controls = { steer: 0, go: false, brake: false };
    a.vx = 0;
    a.vy = 0;
    // b comes the wrong way, hard, and shoves a back over the line.
    const ax = a.x;
    const ay = a.y;
    lineUp(b, { x: ax, y: ay, tx: -line.tx, ty: -line.ty }, 130, 0, 460);
    clock.until(() => a.gates === G, 2000, () => (b.controls = { steer: 0, go: true, brake: false }));
    expect(a.gates).toBe(G);
    // b out of the way; a drives over the line again.
    b.x = track.bounds.x + 60;
    b.y = track.bounds.y + 60;
    b.vx = 0;
    b.vy = 0;
    b.controls = { steer: 0, go: false, brake: false };
    lineUp(a, line, 120, 0, 0);
    clock.until(() => a.gates === G + 1, 3000, () => drive(a));
    expect(a.gates).toBe(G + 1);
    expect(log.laps.map((l) => l.id)).toEqual(['a']);
  });

  it('marks a missed gate until the kart goes back behind it, however far it goes on', () => {
    const { race, clock, track } = makeRace(id);
    const k = race.addKart('a', 0);
    const G = track.gates.length;
    k.gates = 3;
    const gate = track.gates[3]!;
    // Just short of gate 3: nothing missed.
    put(k, track, gate.s - 200, 0, 0);
    clock.run(200);
    expect(k.missed).toBe(false);
    // Turned up past it without going through it (as if across the grass).
    put(k, track, gate.s + MISS_MARGIN + 60, 0, 200);
    clock.run(100, () => drive(k));
    expect(k.missed).toBe(true);
    expect(k.gates).toBe(3);
    // Driving on round the lap, past later gates: still missed, nothing counts.
    const spacing = track.length / G;
    for (let d = 300; d < track.length - spacing * 2; d += 200) {
      put(k, track, gate.s + d, 0, 200);
      clock.run(50, () => drive(k));
      expect(k.missed).toBe(true);
    }
    expect(k.gates).toBe(3);
    // Heading back towards the gate is not the wrong way.
    put(k, track, gate.s + 600, 0, 0);
    clock.run(WRONG_WAY_MS + 600, () => {
      const at = pointAt(track, k.s);
      k.heading = Math.atan2(-at.ty, -at.tx);
      k.vx = -at.tx * 150;
      k.vy = -at.ty * 150;
      k.controls = { steer: 0, go: false, brake: false };
    });
    expect(k.missed).toBe(true);
    expect(race.wrongWay(k)).toBe(false);
    // Back behind it: cleared, and through it counts.
    put(k, track, gate.s - 150, 0, 300);
    clock.run(100, () => drive(k));
    expect(k.missed).toBe(false);
    clock.until(() => k.gates === 4, 2000, () => drive(k, pilot(race, k).steer));
    expect(k.gates).toBe(4);
    expect(k.missed).toBe(false);
    expect(G).toBeGreaterThan(4);
  });

  it('parks finished karts in bays past the line, in finishing order, clear of the road and of each other', () => {
    const { race, clock, track } = makeRace(id, 1);
    const last = race.finishGates - 1;
    const line = track.gates[0]!;
    const karts = Array.from({ length: 8 }, (_, i) => race.addKart(`k${i}`, i));
    // Two abreast before the line, a little apart, all on their last lap.
    karts.forEach((k, i) => {
      k.gates = last;
      lineUp(k, line, 80 + Math.floor(i / 2) * 110, (i % 2 === 0 ? -1 : 1) * track.halfWidth * 0.45, 320);
    });
    clock.run(2500, () => {
      for (const k of karts) if (!k.finished) k.controls = { steer: 0, go: true, brake: false };
    });
    expect(karts.every((k) => k.finished)).toBe(true);
    clock.run(9000);
    race.finishers.forEach((id, i) => {
      const k = race.karts.get(id)!;
      const bay = track.parking[i]!;
      expect(Math.hypot(k.x - bay.x, k.y - bay.y)).toBeLessThan(2);
      expect(speedOf(k)).toBeLessThan(1);
    });
    expect(track.parking).toHaveLength(8);
    for (const [i, bay] of track.parking.entries()) {
      expect(nearest(track, bay.x, bay.y).d).toBeGreaterThan(track.halfWidth + 30);
      // Just past the line, round the lap.
      const along = deltaS(track, 0, nearest(track, bay.x, bay.y).s);
      expect(along).toBeGreaterThan(0);
      expect(along).toBeLessThan(2200);
      for (const other of track.parking.slice(i + 1)) expect(Math.hypot(other.x - bay.x, other.y - bay.y)).toBeGreaterThan(100);
      for (const tyre of track.tyres) expect(Math.hypot(tyre.x - bay.x, tyre.y - bay.y)).toBeGreaterThan(tyre.r + KART_RADIUS);
    }
  });

  it('counts laps and times them, and finishes a kart after the last one', () => {
    const { race, clock, log } = makeRace(id, 3);
    const k = race.addKart('a', 0);
    let missed = false;
    const took = clock.until(() => k.finished, 120_000, () => {
      const c = pilot(race, k);
      k.controls = c;
      if (c.boost) race.useBoost(k, clock.now);
      missed ||= k.missed;
    });
    expect(k.finished).toBe(true);
    // A good driver never misses a gate.
    expect(missed).toBe(false);
    expect(log.laps.map((l) => l.lap)).toEqual([1, 2]);
    expect(log.finishes).toEqual([{ id: 'a', place: 1 }]);
    expect(race.lapsDone(k)).toBe(3);
    expect(race.lapOf(k)).toBe(3);
    expect(k.gates).toBe(race.finishGates);
    // A lap takes a good driver ten to twenty seconds.
    for (const lap of log.laps) {
      expect(lap.ms).toBeGreaterThan(10_000);
      expect(lap.ms).toBeLessThan(20_000);
    }
    expect(k.bestLapMs).toBe(Math.min(...log.laps.map((l) => l.ms), k.bestLapMs));
    expect(took).toBeLessThan(65_000);
    // A finished kart parks in the first bay and is out of everyone's way.
    clock.run(6000);
    expect(speedOf(k)).toBeLessThan(1);
    expect(Math.hypot(k.x - race.track.parking[0]!.x, k.y - race.track.parking[0]!.y)).toBeLessThan(2);
  });

  it('places karts in finishing order, sharing a place when they cross in the same step', () => {
    const { race, clock, log, track } = makeRace(id, 1);
    const last = race.finishGates - 1;
    const a = race.addKart('a', 0);
    const b = race.addKart('b', 1);
    const c = race.addKart('c', 2);
    const d = race.addKart('d', 3);
    for (const k of [a, b, c, d]) k.gates = last;
    // a in front; b and c level, side by side; d behind; all square to the line.
    const line = track.gates[0]!;
    lineUp(a, line, 60, 0, 300);
    lineUp(b, line, 160, -track.halfWidth * 0.5, 300);
    lineUp(c, line, 160, track.halfWidth * 0.5, 300);
    lineUp(d, line, 260, 0, 300);
    clock.run(1500, () => {
      for (const k of [a, b, c, d]) k.controls = { steer: 0, go: true, brake: false };
    });
    expect(log.finishes).toEqual([
      { id: 'a', place: 1 },
      { id: 'b', place: 2 },
      { id: 'c', place: 2 },
      { id: 'd', place: 4 },
    ]);
    expect(race.finishers).toEqual(['a', 'b', 'c', 'd']);
    expect(race.standings().map((k) => k.id)).toEqual(['a', 'b', 'c', 'd']);
    const places = race.places();
    expect([places.get('a'), places.get('b'), places.get('c'), places.get('d')]).toEqual([1, 2, 2, 4]);
  });

  it('ranks karts still racing by gates passed, then by how close they are to the next', () => {
    const { race, track } = makeRace(id);
    const a = race.addKart('a', 0);
    const b = race.addKart('b', 1);
    const c = race.addKart('c', 2);
    const gap = track.length / track.gates.length;
    a.gates = 4;
    put(a, track, track.gates[3]!.s + gap * 0.2);
    b.gates = 4;
    put(b, track, track.gates[3]!.s + gap * 0.7);
    c.gates = 5;
    put(c, track, track.gates[4]!.s + 20);
    expect(race.standings().map((k) => k.id)).toEqual(['c', 'b', 'a']);
    expect(race.progress(c)).toBeGreaterThan(race.progress(b));
  });

  it('warns a kart driving the wrong way', () => {
    const { race, clock, track } = makeRace(id);
    const k = race.addKart('a', 0);
    const s = straightest(track, 900) + 700;
    k.gates = 1;
    put(k, track, s);
    k.heading += Math.PI;
    clock.run(WRONG_WAY_MS + 600, () => drive(k));
    expect(race.wrongWay(k)).toBe(true);
    k.heading -= Math.PI;
    clock.run(1500, () => drive(k));
    expect(race.wrongWay(k)).toBe(false);
  });

  it('bounces karts off tyre stacks and the fence', () => {
    const { race, clock, log, track } = makeRace(id);
    const k = race.addKart('a', 0);
    const tyre = track.tyres[0]!;
    k.x = tyre.x - tyre.r - 120;
    k.y = tyre.y;
    k.heading = 0;
    k.vx = 400;
    k.vy = 0;
    clock.run(600, () => (k.controls = { steer: 0, go: true, brake: false }));
    expect(log.crashes).toContain('a');
    expect(Math.hypot(k.x - tyre.x, k.y - tyre.y)).toBeGreaterThanOrEqual(tyre.r + KART_RADIUS - 0.5);
    // The fence holds.
    const b = track.bounds;
    k.x = b.x + 100;
    k.y = b.y + b.h / 2;
    k.heading = Math.PI;
    k.vx = -400;
    k.vy = 0;
    clock.run(1500, () => (k.controls = { steer: 0, go: true, brake: false }));
    expect(k.x).toBeGreaterThanOrEqual(b.x + KART_RADIUS - 0.5);
  });

  it('runs a whole eight-kart race to the end with every kart finishing in order', () => {
    const { race, clock, log } = makeRace(id, 2);
    const lanes = [0, -0.5, 0.5, -0.25, 0.25, -0.6, 0.6, 0.1];
    for (let i = 0; i < 8; i++) race.addKart(`k${i}`, i);
    clock.until(() => race.finishers.length === 8, 120_000, () => {
      for (const k of race.karts.values()) {
        const c = pilot(race, k, { lane: lanes[Number(k.id.slice(1))] });
        k.controls = c;
        if (c.boost) race.useBoost(k, clock.now);
      }
    });
    expect(race.finishers).toHaveLength(8);
    const places = log.finishes.map((f) => f.place);
    expect(places).toEqual([...places].sort((x, y) => x - y));
    expect(log.bumps.length).toBeGreaterThan(0);
  });

  it('puts karts back after a refresh just past the last gate they passed, and a finished one past the line', () => {
    const { race, track } = makeRace(id);
    const G = track.gates.length;
    const a = race.addKart('a', 0, 7);
    const b = race.addKart('b', 1, 7);
    const c = race.addKart('c', 0, race.finishGates);
    for (const k of [a, b]) {
      const near = nearest(track, k.x, k.y);
      expect(near.d).toBeLessThan(track.halfWidth);
      const after = deltaS(track, track.gates[6 % G]!.s, near.s);
      expect(after).toBeGreaterThan(0);
      expect(deltaS(track, near.s, track.gates[7 % G]!.s)).toBeGreaterThan(0);
      expect(race.lapOf(k)).toBe(1);
      // The lap it is on has no known start: it will not be timed.
      expect(k.lapStartAt).toBe(-1);
    }
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(KART_RADIUS * 2);
    expect(c.finished).toBe(true);
    expect(deltaS(track, 0, nearest(track, c.x, c.y).s)).toBeGreaterThan(0);
  });
});
