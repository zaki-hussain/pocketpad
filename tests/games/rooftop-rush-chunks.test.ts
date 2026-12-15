// Every chunk can be cleared, through the real kit, at every speed it is used
// at, with room to spare: a search over when to take off and whether to hop or
// leap must find a window of take-off times (not one lucky frame) that leads
// all the way across. Cradles are tried at several points of their ride.
// Runners do not always run at the camera's speed: one behind its slot catches
// up 25% faster, one ahead of it (its slot sliding back) runs SLIDE_SPEED
// slower; both extremes are tried too, held all the way across.
// And a leap from the highest thing a runner can stand on keeps its avatar
// under the score strip.

import { describe, expect, it } from 'vitest';

import { addBody, createWorld, makeTileset, parseLevel, saveWorld, stepWorld } from '../../client/src/games/_platform-kit/index.ts';
import type { Body, Level, World, WorldState } from '../../client/src/games/_platform-kit/index.ts';
import { CHUNKS, CRADLE, ROOF_LEGEND, ROOF_TILES } from '../../client/src/games/rooftop-rush/chunks.ts';
import type { Chunk } from '../../client/src/games/rooftop-rush/chunks.ts';
import { AVATAR_SCALE, CATCH_UP, topClear } from '../../client/src/games/rooftop-rush/host.ts';
import { SLIDE_SPEED, stepSpeed } from '../../client/src/games/rooftop-rush/rules.ts';
import { BODY_H, BODY_W, HOLD_MS, LEAP_HEIGHT, RUNNER_TUNING, maybeLeap, newJump, noteGround, press, tookOff } from '../../client/src/games/rooftop-rush/runner.ts';
import type { Jump } from '../../client/src/games/rooftop-rush/runner.ts';
import { ROWS, STAND_TOP, START_ROW, STREET_ROW, TIER_STEPS, TILE, chunkShape, fits, flatRoof, jointCols, placeChunk } from '../../client/src/games/rooftop-rush/skyline.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';

/** Take-off times are tried this many steps apart. */
const EVERY = 2;
/** A chunk needs this many take-off times in a row that work: 3 tries 2 steps apart, a 67 ms window. */
const WINDOW = 3;
/** Falling this far behind a steady run (a wall, a bonk) counts as failing. */
const LAG = 50;
const tiles = makeTileset(ROOF_TILES);

interface Sim {
  state: WorldState;
  jump: Jump;
  now: number;
}

interface Case {
  level: Level;
  speed: number;
  x0: number;
  t0: number;
  endX: number;
  memo: Map<string, boolean>;
  movers: boolean;
  /** Steps simulated so far; the search gives up (fails) past BUDGET. */
  ticks: number;
}

const BUDGET = 300_000;

/** The runner's speed against the camera's: steady, catching up, or drifting back to a slot behind. */
type Pace = 'steady' | 'catching up' | 'drifting back';
const paced = (speed: number, pace: Pace): number => (pace === 'catching up' ? speed * (1 + CATCH_UP) : pace === 'drifting back' ? speed - SLIDE_SPEED : speed);

function setUp(chunk: Chunk, step: number, phaseMs: number, pace: Pace = 'steady'): { c: Case; sim: Sim } {
  // The lowest row it fits at, as in a skyline (the controls below fit nowhere: any row will do).
  let row = START_ROW;
  while (row > 0 && !fits(chunk, row)) row--;
  if (row === 0) row = START_ROW;
  const shape = chunkShape(chunk);
  const lead = 6 + jointCols(step);
  const exit = row + shape.exit - shape.entry;
  const parts = [placeChunk(flatRoof('start', lead), row), placeChunk(chunk, row), placeChunk(flatRoof('finish', 14), exit)];
  const grid = Array.from({ length: ROWS }, (_, r) => parts.map((p) => p[r]!).join(''));
  const level = parseLevel({ name: chunk.name, tile: TILE, grid, legend: ROOF_LEGEND, edges: { left: 'solid', right: 'solid', top: 'open', bottom: 'open' } }, tiles);
  const world = createWorld(level, { seed: 1, tuning: RUNNER_TUNING });
  for (let t = 0; t < phaseMs; t += STEP_MS) stepWorld(world, STEP_MS);
  const speed = paced(stepSpeed(step), pace);
  const x0 = 1.5 * TILE;
  const body = addBody(world, { id: 'r', x: x0, y: row * TILE - BODY_H / 2, w: BODY_W, h: BODY_H, kind: 'player', control: 'run', facing: 1 });
  body.vx = speed;
  stepWorld(world, STEP_MS);
  const jump = newJump(body.y);
  noteGround(jump, body);
  return {
    c: { level, speed, x0, t0: phaseMs, endX: (lead + shape.cols + 2) * TILE, memo: new Map(), movers: level.things.some((t) => t.type === 'platform'), ticks: 0 },
    sim: { state: saveWorld(world), jump, now: phaseMs },
  };
}

function load(c: Case, sim: Sim): { world: World; body: Body; jump: Jump; now: number } {
  const world = createWorld(c.level, { seed: 1, tuning: RUNNER_TUNING, state: sim.state });
  return { world, body: world.state.bodies[0]!, jump: { ...sim.jump }, now: sim.now };
}

type Live = ReturnType<typeof load>;

/** One fixed step, as the game does it. False if the runner has fallen or been held back. */
function tick(c: Case, s: Live, pressNow: boolean, held: boolean): boolean {
  const b = s.body;
  c.ticks++;
  b.move = 1;
  b.jumpHeld = true;
  b.tune = { runSpeed: c.speed };
  if (pressNow) press(s.jump, b, s.now);
  maybeLeap(s.jump, b, held, s.now);
  for (const e of stepWorld(s.world, STEP_MS)) if (e.type === 'jump') tookOff(s.jump, s.now);
  noteGround(s.jump, b);
  s.now += STEP_MS;
  if (b.y > STREET_ROW * TILE) return false;
  return c.x0 + c.speed * ((s.now - c.t0) / 1000) - b.x <= LAG + 0.02 * c.speed;
}

const save = (s: Live): Sim => ({ state: saveWorld(s.world), jump: { ...s.jump }, now: s.now });

/** From standing on a roof: can the runner get to the end? */
function solve(c: Case, sim: Sim, depth = 0): boolean {
  if (c.ticks > BUDGET || depth > 10) return false;
  const live = load(c, sim);
  const y = Math.round(live.body.y);
  const key = `${Math.round(live.body.x / 12)}:${y}:${c.movers ? Math.floor(live.now / 100) : ''}`;
  const known = c.memo.get(key);
  if (known !== undefined) return known;
  c.memo.set(key, false);
  // Run on, noting each moment it could take off (on the roof, or just off its edge).
  const tries: Sim[] = [];
  let air = 0;
  let reach = live.body.x;
  let ranOn = true;
  for (let k = 0; k < 90; k++) {
    if (live.body.ground && live.body.x > c.endX) {
      c.memo.set(key, true);
      return true;
    }
    air = live.body.ground ? 0 : air + 1;
    if (air > 5) break;
    if (live.body.ground && Math.round(live.body.y) === y) reach = live.body.x;
    if (k % EVERY === 0) tries.push(save(live));
    if (!tick(c, live, false, false)) {
      ranOn = false;
      break;
    }
  }
  // A long roof: carry on from further along.
  if (ranOn && air === 0 && solve(c, save(live), depth + 1)) {
    c.memo.set(key, true);
    return true;
  }
  for (const holdMs of [STEP_MS * 2, HOLD_MS + STEP_MS * 4]) {
    let run = 0;
    for (const t of tries) {
      run = jumpFrom(c, t, holdMs, depth, y, reach) ? run + 1 : 0;
      if (run >= WINDOW) {
        c.memo.set(key, true);
        return true;
      }
    }
  }
  return false;
}

/** Take off from `sim` and see whether the landing leads to the end. */
function jumpFrom(c: Case, sim: Sim, holdMs: number, depth: number, y: number, reach: number): boolean {
  const s = load(c, sim);
  let left = false;
  for (let k = 0; k < 240; k++) {
    const held = k * STEP_MS < holdMs;
    if (!tick(c, s, k === 0, held)) return false;
    if (!s.body.ground) left = true;
    else if (left) {
      // Back down on the same roof where running would have got to anyway: nothing new (unless something moves).
      if (!c.movers && Math.round(s.body.y) === y && s.body.x <= reach) return false;
      return solve(c, save(s), depth + 1);
    } else if (k > 12) return false; // never took off
  }
  return false;
}

const hasCradle = (chunk: Chunk): boolean => chunk.grid.some((r) => r.includes('m'));
const ride = 2 * ((Math.abs(CRADLE.dy) * TILE) / CRADLE.speed) * 1000 + 2 * CRADLE.wait;

const cases: { chunk: Chunk; step: number; phase: number; pace: Pace }[] = [];
for (const chunk of CHUNKS) {
  const [from, to] = TIER_STEPS[chunk.tier];
  for (let step = from; step <= to; step++) {
    const phases = hasCradle(chunk) ? [0, 0.25, 0.5, 0.75].map((f) => Math.round((f * ride) / STEP_MS) * STEP_MS) : [0];
    for (const pace of ['steady', 'catching up', 'drifting back'] as const) for (const phase of phases) cases.push({ chunk, step, phase, pace });
  }
}

describe('Rooftop Rush chunks', () => {
  // The search must be able to say no.
  it.each([
    ['a gap of 20', ['RR....................RR', 'WW....................WW']],
    ['a wall 5 high', ['....RR', '....WW', '....WW', '....WW', '....WW', 'RR..WW', 'WW..WW']],
  ] as const)('%s cannot be cleared', (_, grid) => {
    const { c, sim } = setUp({ name: 'test', tier: 2, grid, legend: ROOF_LEGEND }, 2, 0);
    expect(solve(c, sim)).toBe(false);
    expect(c.ticks).toBeLessThan(BUDGET);
  });

  it.each(cases.map((k) => [`${k.chunk.name} (tier ${k.chunk.tier}) at step ${k.step}${k.phase ? `, cradle +${k.phase} ms` : ''}, ${k.pace}`, k] as const))(
    '%s can be cleared',
    (_, k) => {
      const { c, sim } = setUp(k.chunk, k.step, k.phase, k.pace);
      expect(solve(c, sim)).toBe(true);
    },
  );

  it('a leap from the highest thing a runner can stand on keeps its avatar under the score strip', () => {
    // How high a leap really rises through the kit, held all the way, at the slowest and fastest paces.
    let rise = 0;
    for (const speed of [paced(stepSpeed(0), 'drifting back'), paced(stepSpeed(4), 'catching up')]) {
      const { c, sim } = setUp(flatRoof('flat', 4), 0, 0);
      c.speed = speed;
      const s = load(c, sim);
      const floor = s.body.y;
      let top = floor;
      for (let k = 0; k < 90; k++) {
        tick(c, s, k === 0, true);
        top = Math.min(top, s.body.y);
      }
      expect(s.jump.leapt).toBe(true);
      rise = Math.max(rise, floor - top);
    }
    // A little under LEAP_HEIGHT: the step after the push already falls a little.
    expect(rise).toBeGreaterThan(LEAP_HEIGHT * 0.9);
    expect(rise).toBeLessThanOrEqual(LEAP_HEIGHT + 1);
    const strip = Math.max(...Array.from({ length: 12 }, (_, i) => topClear(i + 1)));
    expect(STAND_TOP * TILE - rise - BODY_H * AVATAR_SCALE).toBeGreaterThanOrEqual(strip);
  });
});
