// Flip Run's sections in the platform kit's world: they parse, a whole course
// stitches, a runner moves as the game moves it, and a solver finds a clean
// way through every section (no gap, no spike, never held up by a wall) at the
// slowest and the fastest pace, coming in on the floor or on the ceiling.

import { writeFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { buildCourse, courseTiles, pickSource, stitchPicks } from '../../client/src/games/flip-run/course.ts';
import {
  CATCH_UP,
  CEILING_Y,
  FLOOR_Y,
  KNOCK_BACK,
  KNOCK_MS,
  ROUND_LIMIT_S,
  ROWS,
  RUNNER_SIZE,
  START_SPEED,
  TOP_SPEED,
  frontAt,
  knockSpeed,
  spacerAt,
} from '../../client/src/games/flip-run/rules.ts';
import { WORLD_TUNING, addRunner, flipRunner, knockRunner, paceRunner } from '../../client/src/games/flip-run/runner.ts';
import type { Surface } from '../../client/src/games/flip-run/runner.ts';
import { BOB_CLEAR, BOB_PERIOD_MS, SECTIONS, plainGrid } from '../../client/src/games/flip-run/sections.ts';
import type { Section } from '../../client/src/games/flip-run/sections.ts';
import { TILE, addBody, createWorld, removeBody, stepWorld, validateLevel } from '../../client/src/games/_platform-kit/index.ts';
import type { Body, World } from '../../client/src/games/_platform-kit/index.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';

const SLOW = START_SPEED;
const FAST = TOP_SPEED + CATCH_UP;
/** Plain corridor before the section: the least any section before it leaves. */
const LEAD_COLS = 3;
const TAIL_COLS = 6;
/** Taps on this grid of steps, at least this many steps apart (nobody taps faster). */
const TAP_GRID = 3;
const TAP_GAP = 9;
/** Taps in one stretch in the air: a flip, and one change of mind (or a save from a gap). */
const AIR_TAPS = 2;
/** Candidates kept at once; the ones with the fewest taps win. */
const MAX_CANDIDATES = 60;
/** Where a section's slabs are in their trip when the runner comes: four points a quarter of a trip apart. */
const PHASES = [0, 1, 2, 3].map((k) => Math.round((k * BOB_PERIOD_MS) / 4));
/** Every needed tap may come anywhere in a stretch at least this long (ms), at the top pace. */
const MIN_WINDOW_MS = 300;

const moving = (section: Section): boolean => section.grid.some((row) => /[UD]/.test(row));

const plain = (name: string, cols: number): Section => ({ name, tier: 0, grid: plainGrid(cols) });

/** A world of one section, with plain corridor before and after it. */
function sectionWorld(section: Section, mirrored = false, lead = LEAD_COLS): { world: World; endX: number } {
  const level = stitchPicks(
    [
      { section: plain('lead', lead), mirrored: false },
      { section, mirrored },
      { section: plain('tail', TAIL_COLS), mirrored: false },
    ],
    section.name,
  );
  const world = createWorld(level, { seed: 1, tuning: WORLD_TUNING });
  return { world, endX: (lead + section.grid[0]!.length) * TILE };
}

interface Plan {
  ok: boolean;
  /** Steps at which the plan taps. */
  taps: number[];
}

/**
 * Searches every way of tapping through a section at a fixed pace, all at
 * once: each candidate is a body in the same world (they pass through each
 * other), a tap adds a flipped copy, a body that falls, touches spikes or is
 * held up by a wall is dropped, and bodies in the same state are merged.
 * `phaseMs` runs the world (its slabs) on before the runner arrives.
 */
function solve(section: Section, speed: number, entry: Surface, phaseMs = 0, forcedTaps: readonly number[] = [], lead = LEAD_COLS): Plan {
  const lastForced = forcedTaps.length > 0 ? forcedTaps[forcedTaps.length - 1]! : -1;
  const { world, endX } = sectionWorld(section, false, lead);
  for (let ms = 0; ms < phaseMs; ms += STEP_MS) stepWorld(world, STEP_MS);
  const taps = new Map<string, number[]>();
  /** Taps since each candidate last stood on something. */
  const airTaps = new Map<string, number>();
  let next = 0;
  const first = addRunner(world, `c${next++}`, RUNNER_SIZE / 2 + 1, entry);
  paceRunner(first, speed);
  first.vx = speed;
  taps.set(first.id, []);
  airTaps.set(first.id, 0);
  const limit = Math.ceil(((endX + 4 * TILE) / speed) * 60 * 1.5);
  for (let step = 0; step < limit; step++) {
    const live = world.state.bodies.filter((b) => b.active);
    const forced = forcedTaps.includes(step);
    if (forced || (step % TAP_GRID === 0 && step > lastForced)) {
      for (const b of live) {
        const history = taps.get(b.id)!;
        if (!forced && history.length > 0 && step - history[history.length - 1]! < TAP_GAP) continue;
        if (!forced && airTaps.get(b.id)! >= AIR_TAPS) continue;
        const copy = addBody(world, { id: `c${next++}`, x: b.x, y: b.y, w: b.w, h: b.h, gravity: b.gravity, facing: 1 });
        copy.vx = b.vx;
        copy.vy = b.vy;
        paceRunner(copy, speed);
        flipRunner(copy);
        taps.set(copy.id, [...history, step]);
        airTaps.set(copy.id, airTaps.get(b.id)! + 1);
        // A forced tap is the only way on.
        if (forced) removeBody(world, b.id);
      }
    }
    const failed = new Set<string>();
    for (const e of stepWorld(world, STEP_MS)) {
      if (e.type === 'out' || e.type === 'hazard' || e.type === 'crush') failed.add(e.body);
    }
    const kept = new Map<string, Body>();
    let done: number[] | null = null;
    for (const b of world.state.bodies.slice()) {
      if (!b.active) continue;
      if (failed.has(b.id) || b.hazard || b.outside || b.wall === 1) {
        removeBody(world, b.id);
        continue;
      }
      if (b.x - b.w / 2 > endX) {
        // Everyone goes at one pace, so all who get through do so in this step: the fewest taps wins.
        const these = taps.get(b.id)!;
        if (!done || these.length < done.length) done = these;
        continue;
      }
      if (b.ground) airTaps.set(b.id, 0);
      const key = `${b.gravity}|${b.ground}|${Math.round(b.y / 4)}|${Math.round(b.vy / 80)}|${airTaps.get(b.id)}`;
      const same = kept.get(key);
      if (same && taps.get(same.id)!.length <= taps.get(b.id)!.length) removeBody(world, b.id);
      else {
        if (same) removeBody(world, same.id);
        kept.set(key, b);
      }
    }
    if (done) return { ok: true, taps: done };
    if (kept.size === 0) return { ok: false, taps: [] };
    if (kept.size > MAX_CANDIDATES) {
      const extra = [...kept.values()].sort((a, b) => taps.get(a.id)!.length - taps.get(b.id)!.length).slice(MAX_CANDIDATES);
      for (const b of extra) removeBody(world, b.id);
    }
  }
  return { ok: false, taps: [] };
}

/** Windows are looked for this many steps before the solver's tap and twice as many after; longer is plenty. */
const WINDOW_CAP = 60;

/**
 * Every step in [from, to] at which a tap, after the `prefix` taps, still
 * leads to a clean way through with at most `budget` taps in all. One search
 * for the whole range, the way `solve` searches: each candidate also carries
 * the steps its range tap may have come at, and candidates that meet in the
 * same state (so share a future) pool them.
 */
function tapRange(
  section: Section,
  speed: number,
  entry: Surface,
  phaseMs: number,
  prefix: readonly number[],
  from: number,
  to: number,
  budget: number,
  lead: number,
): Set<number> {
  const { world, endX } = sectionWorld(section, false, lead);
  for (let ms = 0; ms < phaseMs; ms += STEP_MS) stepWorld(world, STEP_MS);
  /** Taps so far, the last one's step, taps since it last stood on something, and its range taps (null: not yet). */
  interface Info {
    taps: number;
    last: number;
    air: number;
    origins: Set<number> | null;
  }
  const info = new Map<string, Info>();
  let next = 0;
  const first = addRunner(world, `c${next++}`, RUNNER_SIZE / 2 + 1, entry);
  paceRunner(first, speed);
  first.vx = speed;
  info.set(first.id, { taps: 0, last: -1, air: 0, origins: null });
  const flipped = (b: Body, step: number, origins: Set<number> | null): void => {
    const i = info.get(b.id)!;
    if (i.taps + 1 > budget) return;
    const copy = addBody(world, { id: `c${next++}`, x: b.x, y: b.y, w: b.w, h: b.h, gravity: b.gravity, facing: 1 });
    copy.vx = b.vx;
    copy.vy = b.vy;
    paceRunner(copy, speed);
    flipRunner(copy);
    info.set(copy.id, { taps: i.taps + 1, last: step, air: i.air + 1, origins });
  };
  const found = new Set<number>();
  const limit = Math.ceil(((endX + 4 * TILE) / speed) * 60 * 1.5);
  for (let step = 0; step < limit; step++) {
    const live = world.state.bodies.filter((b) => b.active);
    if (live.length === 0) break;
    for (const b of live) {
      const i = info.get(b.id)!;
      if (prefix.includes(step)) {
        // A forced tap is the only way on.
        flipped(b, step, null);
        removeBody(world, b.id);
      } else if (i.origins === null) {
        if (step >= from && step <= to) flipped(b, step, new Set([step]));
        // Past the range, still without its tap: no use.
        if (step >= to) removeBody(world, b.id);
      } else if (step % TAP_GRID === 0 && step > Math.max(...i.origins) && step - i.last >= TAP_GAP && i.air < AIR_TAPS) {
        flipped(b, step, i.origins);
      }
    }
    const failed = new Set<string>();
    for (const e of stepWorld(world, STEP_MS)) {
      if (e.type === 'out' || e.type === 'hazard' || e.type === 'crush') failed.add(e.body);
    }
    const kept = new Map<string, Body>();
    for (const b of world.state.bodies.slice()) {
      if (!b.active) continue;
      const i = info.get(b.id)!;
      if (failed.has(b.id) || b.hazard || b.outside || b.wall === 1) {
        removeBody(world, b.id);
        continue;
      }
      if (b.x - b.w / 2 > endX) {
        for (const o of i.origins ?? []) found.add(o);
        removeBody(world, b.id);
        continue;
      }
      if (b.ground) i.air = 0;
      const key = `${b.gravity}|${b.ground}|${Math.round(b.y / 4)}|${Math.round(b.vy / 80)}|${i.air}|${i.taps}|${i.origins === null}`;
      const same = kept.get(key);
      if (!same) {
        kept.set(key, b);
        continue;
      }
      const j = info.get(same.id)!;
      if (i.origins && j.origins) for (const o of i.origins) j.origins.add(o);
      j.last = Math.max(i.last, j.last);
      removeBody(world, b.id);
    }
    if (kept.size > MAX_CANDIDATES * 6) {
      const extra = [...kept.values()].sort((a, b) => info.get(a.id)!.taps - info.get(b.id)!.taps).slice(MAX_CANDIDATES * 6);
      for (const b of extra) removeBody(world, b.id);
    }
  }
  return found;
}

/**
 * How long each tap of a way through a section may come, in ms. The first
 * tap's window is the longest run of steps at which it still leads to a clean
 * way through; it is then fixed in the middle of that window, and the next tap
 * measured the same way, until no more taps are needed. The runner arrives with the least
 * corridor any section before leaves, so a first tap cannot come earlier.
 */
function tapWindows(section: Section, speed: number, entry: Surface, lead: number, phaseMs = 0): number[] {
  const best = solve(section, speed, entry, phaseMs, [], lead);
  if (!best.ok || best.taps.length === 0) return [];
  // With the fewest taps, or one more if that leaves more time for each.
  const a = windowsWithin(section, speed, entry, lead, best.taps.length, phaseMs);
  const b = windowsWithin(section, speed, entry, lead, best.taps.length + 1, phaseMs);
  return Math.min(...b) > Math.min(...a) ? b : a;
}

/** tapWindows, for ways through with at most `budget` taps. */
function windowsWithin(section: Section, speed: number, entry: Surface, lead: number, budget: number, phaseMs: number): number[] {
  const prefix: number[] = [];
  const windows: number[] = [];
  for (;;) {
    const plan = solve(section, speed, entry, phaseMs, prefix, lead);
    if (!plan.ok || plan.taps.length <= prefix.length) return windows;
    const first = plan.taps[prefix.length]!;
    const from = Math.max((prefix.at(-1) ?? -1) + 1, first - WINDOW_CAP);
    const works = tapRange(section, speed, entry, phaseMs, prefix, from, first + 2 * WINDOW_CAP, budget, lead);
    // A tap may have more than one window (before a slab, or after it): a player takes the longest.
    let lo = first;
    let hi = first;
    for (let step = from; step <= first + 2 * WINDOW_CAP; step++) {
      if (!works.has(step) || works.has(step - 1)) continue;
      let end = step;
      while (works.has(end + 1)) end += 1;
      if (end - step > hi - lo) [lo, hi] = [step, end];
    }
    windows.push((Math.min(hi - lo, 2 * WINDOW_CAP) + 1) * STEP_MS);
    prefix.push(Math.round((lo + hi) / 2));
  }
}

describe('Flip Run sections in the kit', () => {
  it('every section is a valid level, both ways up', () => {
    const tiles = courseTiles();
    for (const section of SECTIONS) {
      for (const mirrored of [false, true]) {
        expect(validateLevel(pickSource({ section, mirrored }), { tiles, types: ['platform'] }), section.name).toEqual([]);
      }
    }
  });

  it('a whole course stitches into one corridor with a gate at the end of each section', () => {
    for (const seed of [1, 2, 3]) {
      const course = buildCourse(seed);
      expect(course.level.rows).toBe(ROWS);
      expect(course.gates.at(-1)).toBe(course.level.width);
      expect(course.level.edges.top).toBe('open');
      expect(course.level.edges.bottom).toBe('open');
    }
  });

  it("slabs keep a runner's height and a margin from the floor and the ceiling all the way", () => {
    const slabbed = SECTIONS.filter(moving);
    expect(slabbed.length).toBeGreaterThanOrEqual(2);
    expect(BOB_CLEAR).toBeGreaterThan(RUNNER_SIZE + 32);
    for (const section of slabbed) {
      for (const mirrored of [false, true]) {
        const { world } = sectionWorld(section, mirrored);
        const slabs = world.state.platforms;
        expect(slabs.length, section.name).toBeGreaterThan(0);
        let travelled = 0;
        for (let ms = 0; ms < 2 * BOB_PERIOD_MS; ms += STEP_MS) {
          stepWorld(world, STEP_MS);
          for (const p of slabs) {
            expect(p.y - CEILING_Y, `${section.name} ${mirrored ? 'mirrored' : ''}`).toBeGreaterThanOrEqual(BOB_CLEAR);
            expect(FLOOR_Y - (p.y + p.h), `${section.name} ${mirrored ? 'mirrored' : ''}`).toBeGreaterThanOrEqual(BOB_CLEAR);
            travelled = Math.max(travelled, Math.abs(p.y - p.stops[0]!.y));
          }
        }
        // They do bob.
        expect(travelled).toBeCloseTo(slabs[0]!.stops.length > 1 ? Math.abs(slabs[0]!.stops[1]!.y - slabs[0]!.stops[0]!.y) : 0, 0);
        expect(travelled).toBeGreaterThan(0);
      }
    }
  });

  for (const section of SECTIONS) {
    const phases = moving(section) ? PHASES : [0];
    it(`${section.name} can be run through cleanly, slow and fast, from either surface`, { timeout: 60_000 }, () => {
      for (const speed of [SLOW, FAST]) {
        for (const entry of ['floor', 'ceiling'] as const) {
          for (const phase of phases) {
            const plan = solve(section, speed, entry, phase);
            expect(plan.ok, `${section.name} at ${speed}, from the ${entry}, phase ${phase}`).toBe(true);
          }
        }
      }
    });
  }
});

describe('Flip Run section solver', () => {
  it('cannot get through a wall from floor to ceiling', () => {
    const wall: Section = { name: 'Wall', tier: 1, grid: plainGrid(10).map((row, r) => (r >= 3 && r <= 10 ? '....HH....' : row)) };
    expect(solve(wall, SLOW, 'floor').ok).toBe(false);
  });

  // The design's promise: at the top pace, with the least corridor the course
  // puts before a section, every tap a way through needs may come anywhere in
  // a stretch of at least 0.3 s. Moving sections at each phase.
  // FLIP_RUN_WINDOWS=<file> also writes every window, for tuning.
  it('leaves at least 0.3 s for every tap, at the top pace', { timeout: 240_000 }, () => {
    const report: string[] = [];
    const short: string[] = [];
    const lead = LEAD_COLS + spacerAt(frontAt(ROUND_LIMIT_S));
    for (const section of SECTIONS) {
      for (const entry of ['floor', 'ceiling'] as const) {
        for (const phase of moving(section) ? PHASES : [0]) {
          const ms = tapWindows(section, TOP_SPEED, entry, lead, phase);
          const name = `${section.name} from the ${entry}${moving(section) ? ` at ${phase} ms` : ''}`;
          if (ms.length > 0) report.push(`${name}: ${ms.map((m) => Math.round(m)).join(', ')} ms`);
          if (ms.some((m) => m < MIN_WINDOW_MS)) short.push(`${name}: ${Math.round(Math.min(...ms))} ms`);
        }
      }
    }
    if (process.env.FLIP_RUN_WINDOWS) writeFileSync(process.env.FLIP_RUN_WINDOWS, report.join('\n') + '\n');
    expect(short).toEqual([]);
  });
});

describe('Flip Run runners in the kit', () => {
  it('flips from the floor to the ceiling in about half a second, and keeps its pace', () => {
    const { world } = sectionWorld(plain('open', 30));
    const b = addRunner(world, 'r', 200, 'floor');
    paceRunner(b, SLOW);
    for (let i = 0; i < 30; i++) stepWorld(world, STEP_MS);
    expect(b.ground).toBe(true);
    flipRunner(b);
    let steps = 0;
    while (!b.ground && steps < 120) {
      stepWorld(world, STEP_MS);
      steps += 1;
    }
    expect(b.gravity).toBe('up');
    expect(b.y - b.h / 2).toBeCloseTo(CEILING_Y, 0);
    expect(steps * STEP_MS).toBeGreaterThan(300);
    expect(steps * STEP_MS).toBeLessThan(600);
    expect(b.vx).toBeCloseTo(SLOW, 0);
  });

  it('falls out of the level through a gap in the floor', () => {
    const dip = SECTIONS.find((s) => s.name === 'Dip')!;
    const { world } = sectionWorld(dip);
    const b = addRunner(world, 'r', RUNNER_SIZE, 'floor');
    paceRunner(b, SLOW);
    let out = false;
    for (let i = 0; i < 300 && !out; i++) out = stepWorld(world, STEP_MS).some((e) => e.type === 'out' && e.body === 'r' && e.side === 'bottom');
    expect(out).toBe(true);
    expect(b.y).toBeGreaterThan(FLOOR_Y);
  });

  it('is held up by a pillar until it flips past', () => {
    const stub = SECTIONS.find((s) => s.name === 'Stub')!;
    const { world } = sectionWorld(stub);
    const b = addRunner(world, 'r', RUNNER_SIZE, 'floor');
    paceRunner(b, SLOW);
    for (let i = 0; i < 120; i++) stepWorld(world, STEP_MS);
    expect(b.wall).toBe(1);
    const held = b.x;
    flipRunner(b);
    for (let i = 0; i < 60; i++) stepWorld(world, STEP_MS);
    expect(b.x).toBeGreaterThan(held + 100);
  });

  it('touches spikes, and a knock sends it back against the screen', () => {
    const teeth = SECTIONS.find((s) => s.name === 'Teeth')!;
    const { world } = sectionWorld(teeth);
    const b = addRunner(world, 'r', RUNNER_SIZE, 'floor');
    paceRunner(b, SLOW);
    let hit = false;
    for (let i = 0; i < 200 && !hit; i++) hit = stepWorld(world, STEP_MS).some((e) => e.type === 'hazard' && e.body === 'r');
    expect(hit).toBe(true);
    const start = b.x;
    knockRunner(b, knockSpeed(SLOW));
    const steps = Math.round(KNOCK_MS / STEP_MS);
    for (let i = 0; i < steps; i++) stepWorld(world, STEP_MS);
    // Against a screen moving at SLOW, it lost about KNOCK_BACK.
    const lost = SLOW * (steps * STEP_MS) / 1000 - (b.x - start);
    expect(lost).toBeGreaterThan(KNOCK_BACK * 0.8);
    expect(lost).toBeLessThan(KNOCK_BACK * 1.2);
  });
});
