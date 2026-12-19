// Every Rope Pals level climbed by a scripted crew of 2, of 3 and of 4, using only
// what a phone sends (the stick and Grab): proof each level can be done, and a
// check that the ropes stay steady the whole way (never past their hard stop,
// no runaway speeds, nobody on the spikes).
//
// The crew plays each swing stage the way levels.ts describes it: the second
// in the chain holds the peg (or rides the hook), the first swings over and
// braces on the next plank, then everyone else is hauled up: the holder by
// letting go, the rest by a hop from the plank below or a pumped swing. Nobody
// climbs a rope: they keep their length.

import { describe, expect, it } from 'vitest';

import { TILE, getBody, getLink, getPlatform, linkDistance, makeTileset, parseLevel, thingsOf } from '../../client/src/games/_platform-kit/index.ts';
import type { Body, Level } from '../../client/src/games/_platform-kit/index.ts';
import { createClimb, crewIsUp, hooks, stepClimb } from '../../client/src/games/rope-pals/climb.ts';
import type { Climb, ClimbEvent, Pad } from '../../client/src/games/rope-pals/climb.ts';
import { LEVELS, ROPE_TILES } from '../../client/src/games/rope-pals/levels.ts';
import { GRAVITY, ROPE_LIMIT, ROPE_REST } from '../../client/src/games/rope-pals/tuning.ts';
import { STEP_MS } from '../../client/src/sdk/helpers.ts';

const T = TILE;
const tiles = makeTileset(ROPE_TILES);

interface Plank {
  row: number;
  x0: number;
  x1: number;
}

interface Stage {
  /** The peg or hook: where to stand under it, and for a hook its id. */
  holdX: number;
  hook: string | null;
  from: Plank;
  to: Plank;
}

/** The planks of a level, by row. */
function planksOf(level: Level): Plank[] {
  const out: Plank[] = [];
  for (let row = 0; row < level.rows; row++) {
    let start = -1;
    for (let col = 0; col <= level.cols; col++) {
      const isPlank = col < level.cols && level.tiles.types[level.cells[row * level.cols + col]!]!.name === 'platform';
      if (isPlank && start < 0) start = col;
      if (!isPlank && start >= 0) {
        out.push({ row, x0: start * T, x1: col * T });
        start = -1;
      }
    }
  }
  return out;
}

/** The stages, bottom up: each hold (peg or hook) 3 rows above its plank, with the next plank 2 rows up. */
function stagesOf(climb: Climb): Stage[] {
  const level = climb.level;
  const planks = planksOf(level);
  const spawnRow = Math.max(...thingsOf(level, 'spawn').map((s) => s.row));
  let from = planks.find((p) => p.row === spawnRow + 1)!;
  const stages: Stage[] = [];
  for (;;) {
    const to = planks.find((p) => p.row === from.row - 2);
    if (!to) break;
    const peg = climb.pegs.find((p) => Math.floor(p.y / T) === from.row - 3);
    const hook = hooks(climb).find((h) => Math.floor((h.stops[0]!.y + h.h / 2) / T) === from.row - 3);
    stages.push({ holdX: peg ? peg.x : hook!.stops[0]!.x + hook!.w / 2, hook: hook?.id ?? null, from, to });
    from = to;
  }
  return stages;
}

const on = (b: Body, p: Plank): boolean => b.ground && Math.abs(b.y + b.h / 2 - p.row * T) < 4 && b.x > p.x0 - 4 && b.x < p.x1 + 4;
const mid = (p: Plank): number => (p.x0 + p.x1) / 2;

interface Run {
  ok: boolean;
  ms: number;
  stage: number;
  why: string;
  maxStretch: number;
  maxSpeed: number;
  events: ClimbEvent[];
}

/** Plays a level with a scripted crew; returns how it went. */
function solve(levelIndex: number, size: number, limitMs = 150_000): Run {
  const level = parseLevel(LEVELS[levelIndex]!, tiles);
  const ids = Array.from({ length: size }, (_, i) => `p${i + 1}`);
  const climb = createClimb(level, ids, { seed: 3 });
  const stages = stagesOf(climb);
  const body = (id: string): Body => getBody(climb.world, id)!;
  const events: ClimbEvent[] = [];
  let stage = 0;
  let phase: 'settle' | 'hold' | 'cross' | 'join' | 'release' = 'settle';
  let phaseMs = 0;
  let ms = 0;
  let maxStretch = 0;
  let maxSpeed = 0;
  let wasUp = new Set<string>();

  const fail = (why: string): Run => ({ ok: false, ms, stage, why, maxStretch, maxSpeed, events });

  while (ms < limitMs) {
    const s = stages[stage]!;
    const order = climb.order;
    const swinger = order[0]!;
    const holder = order[1]!;
    const anchor = s.hook ? holder : swinger;
    const pads = new Map<string, Pad>();
    const pad = (id: string): Pad => {
      let p = pads.get(id);
      if (!p) pads.set(id, (p = { x: 0, y: 0, grab: false }));
      return p;
    };
    for (const id of order) pad(id);
    const toward = (id: string, x: number, slack = 0.1 * T): number => {
      const dx = x - body(id).x;
      return Math.abs(dx) < slack ? 0 : Math.sign(dx);
    };
    const dir = Math.sign(mid(s.to) - s.holdX);

    if (phase === 'settle') {
      if (phaseMs > 300) phase = 'hold';
    } else if (phase === 'hold') {
      // Everyone gathers under the hold; the holder hops into it with Grab held.
      for (const id of order) pad(id).x = toward(id, s.holdX, 0.4 * T);
      const h = body(holder);
      const hp = pad(holder);
      hp.x = toward(holder, s.holdX, 0.08 * T);
      const hook = s.hook ? getPlatform(climb.world, s.hook)! : null;
      const hookHome = !hook || (Math.abs(hook.x - hook.stops[0]!.x) < 2 && Math.abs(hook.y - hook.stops[0]!.y) < 2);
      // For a peg, wait until no hook hangs beside it (High Wire's ends at one).
      const pegY = (s.from.row - 2.5) * T;
      const hookBy = !hook && hooks(climb).some((k) => Math.hypot(k.x + k.w / 2 - s.holdX, k.y + k.h / 2 - pegY) < 2 * T);
      hp.grab = !h.ground;
      if (h.ground && hp.x === 0 && hookHome && !hookBy) {
        hp.y = -1;
        hp.grab = false;
      }
      if (climb.climbers.get(holder)!.hold?.kind === (s.hook ? 'hook' : 'peg')) {
        phase = 'cross';
        phaseMs = 0;
      }
    } else if (phase === 'cross') {
      pad(holder).grab = true;
      if (s.hook) {
        // Ride over; let go above the plank, then brace on landing.
        const hook = getPlatform(climb.world, s.hook)!;
        const last = hook.stops[hook.stops.length - 1]!;
        const arrived = Math.abs(hook.x - last.x) < 2 && Math.abs(hook.y - last.y) < 2;
        const h = body(holder);
        const c = climb.climbers.get(holder)!;
        if (c.hold?.kind === 'hook') pad(holder).grab = !arrived;
        else pad(holder).grab = on(h, s.to);
        for (const id of order) if (id !== holder) pad(id).x = dir;
      } else {
        // Step off towards the next plank and pump the swing; brace on landing.
        const b = body(swinger);
        const a = body(holder);
        const sp = pad(swinger);
        if (b.ground && !on(b, s.to)) sp.x = dir;
        else if (!b.ground) {
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d = Math.hypot(dx, dy) || 1;
          const along = (b.vx * dy - b.vy * dx) / d;
          // Pump with the swing until it can carry you a little over the plank, then ride it.
          const reach = b.y - (b.vx * b.vx + b.vy * b.vy) / (2 * GRAVITY);
          const enough = reach < s.to.row * T - b.h / 2 - 0.4 * T;
          sp.x = enough ? 0 : along > 0 ? 1 : -1;
          // High on the plank's side: steer over it.
          if (b.y < a.y && Math.sign(dx) === dir) sp.x = dir;
        }
        sp.grab = on(b, s.to);
      }
      if (climb.climbers.get(anchor)!.hold?.kind === 'ground' && on(body(anchor), s.to)) {
        phase = 'join';
        phaseMs = 0;
      }
    } else if (phase === 'join') {
      // The one up there braces; everyone else is hauled up by a neighbour standing
      // above: a hop from the plank below, or a pumped swing when hanging. A holder
      // lets go once a neighbour stands up there.
      for (const id of order) {
        const b = body(id);
        const p = pad(id);
        const c = climb.climbers.get(id)!;
        if (on(b, s.to)) {
          p.grab = true;
          continue;
        }
        if (c.pullUp) continue;
        const i = order.indexOf(id);
        const mates = [order[i - 1], order[i + 1]].filter((m): m is string => !!m).map(body);
        const up = mates.find((m) => on(m, s.to));
        if (c.hold?.kind === 'peg' || c.hold?.kind === 'hook') {
          p.grab = !up;
          continue;
        }
        if (!up) {
          // Hanging under a teammate who hangs too: swing along with them.
          if (!b.ground) p.x = Math.abs(b.vx) < 0.5 * T ? 1 : Math.sign(b.vx);
          continue;
        }
        if (b.ground) {
          p.y = wasUp.has(id) ? 0 : -1;
        } else {
          const dx = b.x - up.x;
          const dy = b.y - up.y;
          const d = Math.hypot(dx, dy) || 1;
          const along = (b.vx * dy - b.vy * dx) / d;
          p.x = Math.abs(along) < 0.5 * T ? Math.sign(dx) || 1 : Math.sign(along);
        }
      }
      if (order.every((id) => on(body(id), s.to))) {
        phase = 'release';
        phaseMs = 0;
      }
    } else if (phase === 'release') {
      if (phaseMs > 100) {
        stage += 1;
        phase = 'hold';
        phaseMs = 0;
        if (stage >= stages.length) {
          // On the last plank: into the summit.
          return crewIsUp(climb) ? { ok: true, ms, stage, why: '', maxStretch, maxSpeed, events } : fail('on the top plank, but not in the summit');
        }
      }
    }

    wasUp = new Set([...pads].filter(([, p]) => p.y < -0.5).map(([id]) => id));
    const step = stepClimb(climb, pads, STEP_MS);
    events.push(...step);
    ms += STEP_MS;
    phaseMs += STEP_MS;
    if (step.some((e) => e.type === 'pit')) return fail(`spikes in ${phase}`);
    for (const r of climb.ropes) {
      const link = getLink(climb.world, r.id)!;
      const d = linkDistance(climb.world, link);
      if (!Number.isFinite(d)) return fail('a rope went NaN');
      if (link.length !== ROPE_REST) return fail('a rope changed its length');
      maxStretch = Math.max(maxStretch, d);
    }
    for (const id of order) {
      const b = body(id);
      maxSpeed = Math.max(maxSpeed, Math.hypot(b.vx, b.vy));
    }
    if (phaseMs > 40_000) return fail(`stuck in ${phase}`);
  }
  return fail('out of time');
}

describe('every level can be climbed', () => {
  for (let i = 0; i < LEVELS.length; i++) {
    for (const size of [2, 3, 4]) {
      it(`${LEVELS[i]!.name} by a crew of ${size}`, () => {
        const run = solve(i, size);
        if (process.env.ROPE_PALS_TIMES) console.log(`${LEVELS[i]!.name} x${size}: ${(run.ms / 1000).toFixed(1)} s, stretch ${(run.maxStretch / T).toFixed(2)}, speed ${(run.maxSpeed / T).toFixed(1)}`);
        expect(run.why, `${LEVELS[i]!.name}, crew of ${size}: stage ${run.stage + 1} at ${(run.ms / 1000).toFixed(1)} s`).toBe('');
        expect(run.ok).toBe(true);
        // Well inside the level clock, even for a script.
        expect(run.ms).toBeLessThan(110_000);
        // Steady ropes: never meaningfully past the hard stop, and nothing flung.
        expect(run.maxStretch).toBeLessThan(ROPE_LIMIT + 0.3 * T);
        expect(run.maxSpeed).toBeLessThan(20 * T);
      });
    }
  }
});
