// Paint Brawl fairness: uneven sides, played out by the same AI on every painter on the
// game's own World. The smaller side's bigger paint and faster walk (rules.ts, BOOST_CAP
// and SPEED_POW) should give it close to an even chance. Started as the checker's sim.

import { describe, expect, it } from 'vitest';

import { AMMO, BLOB_SPEED, FIRE_GAP_MS, LAYOUTS, OPEN, World, buildArena, homeSpots } from '../../client/src/games/paint-brawl/rules.ts';
import type { Painter, Side } from '../../client/src/games/paint-brawl/rules.ts';
import { createRandom } from '../../client/src/sdk/helpers.ts';
import type { Random } from '../../client/src/sdk/helpers.ts';

/** A middling player: aims with some error, reacts after a beat, fights rivals in range, races for buckets, paints the rest. */
const AI = { aimErr: 0.12, reactMs: 250, engage: 10.5 };
const ROUND_STEPS = 3600;
const DT = 1 / 60;
/** Rounds a pairing plays: enough that one lucky spell does not decide it. */
const ROUNDS = 240;

interface Brain {
  tx: number;
  ty: number;
  retarget: number;
  lastX: number;
  lastY: number;
  checkAt: number;
  seen: Painter | null;
  seenSince: number;
  vx: number;
  vy: number;
  px: number;
  py: number;
}

const gauss = (rnd: Random): number => Math.sqrt(-2 * Math.log(rnd.next() + 1e-12)) * Math.cos(2 * Math.PI * rnd.next());

function clearShot(w: World, a: Painter, b: Painter): boolean {
  const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.5);
  for (let i = 1; i < n; i++) if (w.solidAt(a.x + ((b.x - a.x) * i) / n, a.y + ((b.y - a.y) * i) / n)) return false;
  return true;
}

/** One 60 s round, `small` against `big`; true if the small side ends with more floor. */
function smallWins(small: number, big: number, seed: number, smallSide: Side): boolean {
  const rnd = createRandom(seed);
  const arena = buildArena(small + big, LAYOUTS[seed % LAYOUTS.length]!);
  const w = new World(arena, rnd.fork());
  const count: Record<Side, number> = smallSide === 1 ? { 1: small, 2: big } : { 1: big, 2: small };
  let seat = 1;
  for (const side of [1, 2] as const) for (const h of homeSpots(arena, side, count[side])) w.add(`p${seat}`, seat++, side, h);
  const brains = new Map<Painter, Brain>(
    w.painters.map((p) => [p, { tx: p.x, ty: p.y, retarget: 0, lastX: p.x, lastY: p.y, checkAt: 500, seen: null, seenSince: 0, vx: 0, vy: 0, px: p.x, py: p.y }]),
  );
  const f = w.floor;
  for (let step = 0; step < ROUND_STEPS; step++) {
    const now = ((step + 1) * 1000) / 60;
    for (const p of w.painters) {
      const b = brains.get(p)!;
      b.vx = (p.x - b.px) / DT;
      b.vy = (p.y - b.py) / DT;
      b.px = p.x;
      b.py = p.y;
    }
    for (const p of w.painters) {
      const b = brains.get(p)!;
      if (w.down(p)) {
        b.seen = null;
        w.steer(p, 0, 0);
        continue;
      }
      // The nearest rival in range and in sight: aim ahead of them and fire.
      let foe: Painter | null = null;
      let fd = Infinity;
      for (const q of w.painters) {
        if (q.side === p.side || w.down(q) || w.safe(q, now)) continue;
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d < AI.engage && d < fd && clearShot(w, p, q)) {
          foe = q;
          fd = d;
        }
      }
      if (foe !== b.seen) {
        b.seen = foe;
        b.seenSince = now;
      }
      if (foe && now - b.seenSince >= AI.reactMs) {
        const fb = brains.get(foe)!;
        const t = fd / BLOB_SPEED;
        const a = Math.atan2(foe.y + fb.vy * t - p.y, foe.x + fb.vx * t - p.x) + gauss(rnd) * AI.aimErr;
        w.steer(p, Math.cos(a), Math.sin(a));
        if (p.ammo >= 1 && now - p.lastShotAt >= FIRE_GAP_MS) w.fire(p, now);
        continue;
      }
      // A bucket: the nearest of each side goes for it.
      const bucket = w.bucket;
      if (bucket) {
        const dist = (q: Painter): number => Math.hypot(q.x - bucket.x, q.y - bucket.y);
        const mine = w.painters.filter((q) => q.side === p.side && !w.down(q));
        if (mine.reduce((m, q) => (dist(q) < dist(m) ? q : m), mine[0]!) === p) {
          const d = dist(p) || 1;
          w.steer(p, (bucket.x - p.x) / d, (bucket.y - p.y) / d);
          continue;
        }
      }
      // Paint: head for a nearby cell that is not ours yet, and pick another when stuck.
      const reached = Math.hypot(b.tx - p.x, b.ty - p.y) < 1.2;
      const ours = f.owner[Math.floor(b.ty) * f.cols + Math.floor(b.tx)] === p.side;
      if (now >= b.checkAt) {
        if (Math.hypot(p.x - b.lastX, p.y - b.lastY) < 1.5) b.retarget = 0;
        b.lastX = p.x;
        b.lastY = p.y;
        b.checkAt = now + 500;
      }
      if (reached || ours || now >= b.retarget) {
        let best: { x: number; y: number } | null = null;
        let score = Infinity;
        for (let i = 0; i < 40; i++) {
          const c = Math.floor(rnd.float(Math.max(0, p.x - 14), Math.min(f.cols, p.x + 14)));
          const r = Math.floor(rnd.float(Math.max(0, p.y - 14), Math.min(f.rows, p.y + 14)));
          if (f.kind[r * f.cols + c] !== OPEN || f.owner[r * f.cols + c] === p.side) continue;
          const s = Math.hypot(c + 0.5 - p.x, r + 0.5 - p.y) + (f.owner[r * f.cols + c] === 0 ? 1.5 : 0) + rnd.next() * 2;
          if (s < score) {
            score = s;
            best = { x: c + 0.5, y: r + 0.5 };
          }
        }
        best ??= { x: rnd.float(2, f.cols - 2), y: rnd.float(2, f.rows - 2) };
        b.tx = best.x;
        b.ty = best.y;
        b.retarget = now + 1500;
      }
      const d = Math.hypot(b.tx - p.x, b.ty - p.y) || 1;
      w.steer(p, (b.tx - p.x) / d, (b.ty - p.y) / d);
      // Loose shots on the move, now and then.
      if (p.ammo === AMMO && now - p.lastShotAt > 900) w.fire(p, now);
    }
    w.step(DT, now);
  }
  return f.counts[smallSide]! > f.counts[smallSide === 1 ? 2 : 1]!;
}

/** The small side's share of round wins over many rounds, on every layout and from both ends. */
function smallShare(small: number, big: number): number {
  let wins = 0;
  for (let i = 0; i < ROUNDS; i++) if (smallWins(small, big, 1000 + i * 7919, i % 2 === 0 ? 1 : 2)) wins += 1;
  return wins / ROUNDS;
}

describe('Paint Brawl fairness', () => {
  for (const [small, big] of [
    [1, 2],
    [2, 3],
    [3, 4],
    [5, 6],
  ] as const) {
    it(`gives a side of ${small} against ${big} a fair chance of the round`, () => {
      const share = smallShare(small, big);
      expect(share, `${small}v${big}: ${Math.round(share * 100)}%`).toBeGreaterThanOrEqual(0.35);
      expect(share, `${small}v${big}: ${Math.round(share * 100)}%`).toBeLessThanOrEqual(0.6);
    }, 120_000);
  }
});
