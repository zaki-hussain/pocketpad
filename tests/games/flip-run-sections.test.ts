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
import { SECTIONS, plainGrid } from '../../client/src/games/flip-run/sections.ts';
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
 * `phaseMs` runs the world (its shutters) on before the runner arrives.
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

/** Windows are measured up to this long; longer is plenty. */
const WINDOW_CAP = 60;

/**
 * How long each tap of a way through a section may come, in ms. The first
 * tap's window is every step at which it still leads to a clean way through;
 * it is then fixed in the middle of that window, and the next tap measured the
 * same way, until no more taps are needed. The runner arrives with the least
 * corridor any section before leaves, so a first tap cannot come earlier.
 */
function tapWindows(section: Section, speed: number, entry: Surface, lead: number): number[] {
  const best = solve(section, speed, entry, 0, [], lead);
  if (!best.ok || best.taps.length === 0) return [];
  // With the fewest taps, or one more if that leaves more time for each.
  const a = windowsWithin(section, speed, entry, lead, best.taps.length);
  const b = windowsWithin(section, speed, entry, lead, best.taps.length + 1);
  return Math.min(...b) > Math.min(...a) ? b : a;
}

/** tapWindows, for ways through with at most `budget` taps. */
function windowsWithin(section: Section, speed: number, entry: Surface, lead: number, budget: number): number[] {
  const prefix: number[] = [];
  const windows: number[] = [];
  for (;;) {
    const plan = solve(section, speed, entry, 0, prefix, lead);
    if (!plan.ok || plan.taps.length <= prefix.length) return windows;
    // A tap counts as in the window if the way on keeps within the budget.
    const works = (step: number): boolean => {
      if (step <= (prefix.at(-1) ?? -1)) return false;
      const other = solve(section, speed, entry, 0, [...prefix, step], lead);
      return other.ok && other.taps.length <= budget;
    };
    const first = plan.taps[prefix.length]!;
    let lo = first;
    let hi = first;
    while (first - lo < WINDOW_CAP && works(lo - 1)) lo -= 1;
    while (hi - first < WINDOW_CAP && works(hi + 1)) hi += 1;
    windows.push((hi - lo + 1) * STEP_MS);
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

  for (const section of SECTIONS) {
    const shutters = section.grid.some((row) => /[Pp]/.test(row));
    const phases = shutters ? [0, 650, 1300, 1950] : [0];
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

  // A tuning tool, slow (about 20 s): FLIP_RUN_WINDOWS=<file> writes how long
  // each tap of each section may come at the top pace, with the spacer the
  // course puts before sections at that pace.
  it.runIf(process.env.FLIP_RUN_WINDOWS)('measures how long each tap may come', { timeout: 120_000 }, () => {
    const report: string[] = [];
    const lead = LEAD_COLS + spacerAt(frontAt(ROUND_LIMIT_S));
    for (const section of SECTIONS) {
      if (section.grid.some((row) => /[Pp]/.test(row))) continue;
      for (const entry of ['floor', 'ceiling'] as const) {
        const ms = tapWindows(section, TOP_SPEED, entry, lead);
        if (ms.length > 0) report.push(`${section.name} from the ${entry}: ${ms.map((m) => Math.round(m)).join(', ')} ms`);
      }
    }
    if (process.env.FLIP_RUN_WINDOWS) writeFileSync(process.env.FLIP_RUN_WINDOWS, report.join('\n') + '\n');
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
