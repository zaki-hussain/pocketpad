// Crumble Floor: what becomes of a shover after a shove lands. Many random
// shoves on an open floor (the victim anywhere within reach, the aim up to 15°
// off, from a standstill or a short run-up), then the shover stands still, or
// keeps the stick held a moment, steps aside or pulls back.

import { describe, expect, it } from 'vitest';

import { World } from '../../client/src/games/crumble-floor/world.ts';
import type { FallCause } from '../../client/src/games/crumble-floor/world.ts';

const COLS = 17;
const ROWS = 9;
const DT = 1 / 60;
const STEP_MS = 1000 / 60;

type After = 'stand' | 'side' | 'back';

interface Outcome {
  /** How the shover fell, or null if they are still up. */
  fell: FallCause | null;
  /** Who got the knock-out for the shover's fall. */
  by: string | null;
}

/** A seeded generator, so the numbers are the same every run. */
function random(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
}

/** One shove: null if the lunge missed. `hold` is how long the stick stays held after the hit. */
function shove(rnd: () => number, hold: number, after: After, runUp: boolean): Outcome | null {
  const falls: { id: string; cause: FallCause; by: string | null }[] = [];
  const world = new World(
    { kind: 'slab', cols: COLS, rows: ROWS, tiles: new Uint8Array(COLS * ROWS).fill(1), spawns: [] },
    { fall: (f) => void falls.push({ id: f.runner.id, cause: f.cause, by: f.by }), shoved: () => {}, sound: () => {} },
  );
  const ax = 8 + rnd();
  const ay = 4 + rnd();
  const angle = rnd() * Math.PI * 2;
  const d = runUp ? 1 + rnd() * 1.2 : 0.62 + rnd();
  const a = world.addRunner('a', ax, ay);
  const b = world.addRunner('b', ax + Math.cos(angle) * d, ay + Math.sin(angle) * d);
  const aim = angle + (rnd() - 0.5) * (Math.PI / 6);
  const sx = Math.cos(aim);
  const sy = Math.sin(aim);
  const runUpMs = runUp ? 150 : 0;
  let hitAt = -1;
  let lunged = false;
  for (let now = 0; now < 4000; now += STEP_MS) {
    let stick: [number, number] = [0, 0];
    if (hitAt < 0 || now - hitAt < hold) stick = [sx, sy];
    else if (after === 'side' && now - hitAt < hold + 400) stick = [-sy, sx];
    else if (after === 'back' && now - hitAt < hold + 400) stick = [-sx, -sy];
    if (!lunged && now >= runUpMs) lunged = world.shove(a, sx, sy, now);
    world.walk(a, stick[0], stick[1], DT, now);
    world.walk(b, 0, 0, DT, now);
    world.step(DT, now);
    if (hitAt < 0 && b.shovedBy === 'a') hitAt = now;
    if (hitAt < 0 && now > runUpMs + 200) return null;
  }
  const fall = falls.find((f) => f.id === 'a');
  return { fell: fall?.cause ?? null, by: fall?.by ?? null };
}

/** `n` shoves that landed. */
function landed(seed: number, n: number, hold: number, after: After, runUp: boolean): Outcome[] {
  const rnd = random(seed);
  const out: Outcome[] = [];
  while (out.length < n) {
    const o = shove(rnd, hold, after, runUp);
    if (o) out.push(o);
  }
  return out;
}

describe('Crumble Floor shove follow-through', () => {
  it('almost never drops a shover who stands still after a shove lands', () => {
    for (const runUp of [false, true]) {
      const all = landed(runUp ? 2 : 1, 1500, 0, 'stand', runUp);
      const fell = all.filter((o) => o.fell).length / all.length;
      // The few left are run-ups that stop short onto the shover's own crumbling trail.
      expect(fell, runUp ? 'after a run-up' : 'from a standstill').toBeLessThan(0.05);
    }
  });

  it('never gives the victim a knock-out for the shover falling on the tile they were flung off', () => {
    for (const runUp of [false, true]) {
      for (const after of ['stand', 'side', 'back'] as After[]) {
        for (const hold of [0, 150, 300]) {
          for (const o of landed(hold + (runUp ? 7 : 3), 300, hold, after, runUp)) {
            expect(o.by).toBeNull();
            if (o.fell) expect(o.fell).toBe('fell');
          }
        }
      }
    }
  });
});
