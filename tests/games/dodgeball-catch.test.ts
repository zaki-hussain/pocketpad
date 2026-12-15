// Dodgeball's catch as a skill: simulated players against single throws on the
// real rules module, with phone presses that reach the TV 50–150 ms late.
//
//   masher    never looks: presses Catch every time the phone's lock lets them.
//   reactor   presses on seeing the cue ring (or the throw, if the ring is already
//             up), after a reaction time ~N(270 ms, 50 ms).
//
// Presses are handled as on the host: between steps, stamped with the clock of
// the step before they arrive. Targets (the lead's balance call): a masher
// catches under 15% of throws; a reactor about 80% of taps and about half of
// full charges from 500 px, fewer closer in.

import { describe, expect, it } from 'vitest';

import { CATCH_LOCK_MS, CHARGE_MS, COURT, MID_X, TAP_MS, World } from '../../client/src/games/dodgeball/world.ts';
import type { WorldEvents } from '../../client/src/games/dodgeball/world.ts';
import { STEP_MS, STEP_SECONDS, createRandom } from '../../client/src/sdk/helpers.ts';
import type { Random } from '../../client/src/sdk/helpers.ts';

type Mode = 'mash' | 'react';
const THROW_AT = 2000;
const midY = COURT.y + COURT.h / 2;

/** A normal deviate (Box–Muller). */
const gauss = (r: Random): number => Math.sqrt(-2 * Math.log(r.next() + 1e-12)) * Math.cos(2 * Math.PI * r.next());

/**
 * One throw from `a` at `b`, about `range` px apart across the line (give or take
 * 25 px, so the moment of impact falls anywhere within a step). True if `b` caught it.
 */
function trial(range: number, heldMs: number, mode: Mode, r: Random): boolean {
  const dist = range + r.float(-25, 25);
  let result: 'caught' | 'hit' | null = null;
  const events: WorldEvents = {
    out: (d, _by, how) => {
      if (d.id === 'b' && how === 'hit') result = 'hit';
    },
    caught: (d) => {
      if (d.id === 'b') result = 'caught';
    },
    back() {},
    holding() {},
    miss() {},
    sound() {},
  };
  const world = new World(events);
  const a = world.addDodger('a', 0, MID_X - dist / 2, midY);
  const b = world.addDodger('b', 1, MID_X + dist / 2, midY);
  const ball = world.addBall(MID_X - dist / 2, midY);

  // Arrival times of b's presses at the TV.
  const arrivals: number[] = [];
  if (mode === 'mash') {
    let at = r.float(0, CATCH_LOCK_MS);
    for (; at < THROW_AT + 3000; at += CATCH_LOCK_MS) arrivals.push(at + r.float(50, 150));
  }
  let seen = false;
  let k = 0;
  const now = (): number => k * STEP_MS;
  while (now() < THROW_AT + 3000 && result === null) {
    while (arrivals.length > 0 && now() + STEP_MS > arrivals[0]!) {
      world.press(b, now());
      arrivals.shift();
    }
    if (k * STEP_MS <= THROW_AT && (k + 1) * STEP_MS > THROW_AT) {
      world.give(a, ball, now());
      world.throwBall(a, heldMs, now());
    }
    k += 1;
    world.step(STEP_SECONDS, now());
    // The reactor sees the ring in the frame drawn after this step.
    if (mode === 'react' && !seen && world.cues(now()).some((c) => c.dodger === b && !c.stuck)) {
      seen = true;
      arrivals.push(now() + 270 + 50 * gauss(r) + r.float(50, 150));
      arrivals.sort((x, y) => x - y);
    }
    if (now() > THROW_AT && ball.state === 'loose') break;
  }
  return result === 'caught';
}

/** How often `b` catches, 0 to 1. */
export function catchRate(dist: number, heldMs: number, mode: Mode, n: number, seed: number): number {
  const r = createRandom(seed);
  let caught = 0;
  for (let i = 0; i < n; i++) if (trial(dist, heldMs, mode, r)) caught += 1;
  return caught / n;
}

const N = 2000;
const DISTANCES = [300, 400, 500, 700, 900] as const;
const THROWS = { tap: 0, full: CHARGE_MS + TAP_MS } as const;

describe('Dodgeball catch balance (simulated players)', () => {
  const table = new Map<string, number>();
  for (const mode of ['mash', 'react'] as const) {
    for (const [name, held] of Object.entries(THROWS)) {
      for (const dist of DISTANCES) table.set(`${mode} ${name} ${dist}`, catchRate(dist, held, mode, N, dist * 7 + held + (mode === 'mash' ? 1 : 2)));
    }
  }
  const rate = (key: string): number => table.get(key)!;
  // eslint-disable-next-line no-console
  console.log(
    [...['mash', 'react'].flatMap((mode) => Object.keys(THROWS).map((name) => `${mode.padEnd(5)} ${name.padEnd(4)} ${DISTANCES.map((d) => `${d}px ${(100 * rate(`${mode} ${name} ${d}`)).toFixed(0).padStart(3)}%`).join('  ')}`))].join('\n'),
  );

  it('gives a blind masher under 15% of throws, at any range', () => {
    for (const name of Object.keys(THROWS)) for (const d of DISTANCES) expect(rate(`mash ${name} ${d}`), `${name} at ${d} px`).toBeLessThan(0.15);
  });

  it('lets a player reacting to the cue catch about 80% of taps from 500 px, fewer closer in', () => {
    for (const d of [500, 700, 900]) {
      expect(rate(`react tap ${d}`), `${d} px`).toBeGreaterThanOrEqual(0.75);
      expect(rate(`react tap ${d}`), `${d} px`).toBeLessThanOrEqual(0.85);
    }
    expect(rate('react tap 300')).toBeLessThan(rate('react tap 500') - 0.1);
    expect(rate('react tap 400')).toBeLessThanOrEqual(rate('react tap 500') + 0.03);
  });

  it('lets them catch about half of full charges from 500 px, fewer closer in', () => {
    for (const d of [500, 700, 900]) {
      expect(rate(`react full ${d}`), `${d} px`).toBeGreaterThanOrEqual(0.45);
      expect(rate(`react full ${d}`), `${d} px`).toBeLessThanOrEqual(0.6);
    }
    expect(rate('react full 300')).toBeLessThan(rate('react full 500') - 0.2);
    expect(rate('react full 400')).toBeLessThanOrEqual(rate('react full 500') + 0.03);
  });

  it('makes a full charge harder to catch than a tap, for both', () => {
    for (const d of DISTANCES) {
      expect(rate(`react full ${d}`), `react at ${d} px`).toBeLessThan(rate(`react tap ${d}`));
      expect(rate(`mash full ${d}`), `mash at ${d} px`).toBeLessThanOrEqual(rate(`mash tap ${d}`) + 0.02);
    }
  });
});
